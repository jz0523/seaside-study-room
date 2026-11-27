// 用法：node tools/serve-dist.mjs [--base /some/sub/path/] [--port 4173] [--dir dist]
// 零依赖的静态服务器：把构建产物（默认 dist/）挂在任意子路径下（默认 /），用来确认静态站点放在子路径下也能打开（M5 批次 C2）。
// 端到端测试和截图工具（tools/lib/harness.mjs 的 serveDist）用的也是这里的 startStaticServer。
// 只支持 GET / HEAD；支持单个 Range（<audio> 流式播放要用）；子路径不带结尾斜杠时 301 到带斜杠的地址（否则页面里的相对路径会错一层）。
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pipeline } from "node:stream";
import { fileURLToPath } from "node:url";

export const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".map": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ktx2": "image/ktx2",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".txt": "text/plain",
};

/**
 * 解析单个 Range 头。返回 {start,end}、"invalid"（忽略，按整文件发 200）或 "unsatisfiable"（416）。
 * 首大于尾（bytes=5-2）是写错了的区间，按 RFC 9110 忽略 Range（原来回 416）。
 */
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!m || (m[1] === "" && m[2] === "")) return "invalid";
  let start;
  let end;
  if (m[1] === "") {
    const n = Number(m[2]); // 后缀区间：最后 n 字节
    if (n === 0) return "unsatisfiable";
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    if (m[2] !== "" && Number(m[2]) < start) return "invalid";
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size) return "unsatisfiable";
  return { start, end };
}

/** base 规范成 "/" 或 "/a/b/"（前后都有斜杠）。 */
export function normalizeBase(base = "/") {
  const parts = String(base).split("/").filter(Boolean);
  return parts.length ? `/${parts.join("/")}/` : "/";
}

/**
 * 在 host:port（port 0 = 随机）上把 root 目录挂在 base 子路径下。base 以外的路径一律 404。
 * 返回 { url（= http://host:port + base）, origin, base, server, close() }。
 */
export function startStaticServer({ root, base = "/", host = "127.0.0.1", port = 0 } = {}) {
  const dir = path.resolve(root);
  const prefix = normalizeBase(base);
  const server = http.createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { allow: "GET, HEAD" }).end();
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (prefix !== "/" && pathname === prefix.slice(0, -1)) {
      const q = new URL(req.url, "http://x").search;
      res.writeHead(301, { location: prefix + q }).end();
      return;
    }
    if (!pathname.startsWith(prefix)) {
      res.writeHead(404).end();
      return;
    }
    const rel = pathname.slice(prefix.length);
    const file = path.resolve(dir, "./" + (rel === "" ? "index.html" : rel));
    const inside = file === dir || file.startsWith(dir + path.sep);
    if (!inside || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    const size = fs.statSync(file).size;
    const headers = {
      "content-type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
      "accept-ranges": "bytes",
    };
    let status = 200;
    let opts;
    if (req.headers.range) {
      const r = parseRange(req.headers.range, size);
      if (r === "unsatisfiable") {
        res.writeHead(416, { "content-range": `bytes */${size}` }).end();
        return;
      }
      if (r !== "invalid") {
        status = 206;
        opts = r;
        headers["content-range"] = `bytes ${r.start}-${r.end}/${size}`;
        headers["content-length"] = r.end - r.start + 1;
      }
    }
    if (status === 200) headers["content-length"] = size;
    res.writeHead(status, headers);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    // pipeline：客户端中途断开（<audio> 换曲、拖进度、关页面）时读流也跟着销毁，文件句柄不留着（原来 stream.pipe(res) 不会）
    const stream = fs.createReadStream(file, opts);
    open.add(stream);
    stream.once("close", () => open.delete(stream));
    pipeline(stream, res, () => {
      /* 出错或中断：pipeline 已经把两边都销毁了 */
    });
  });
  const open = new Set();
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, host, () => {
      const origin = `http://${host}:${server.address().port}`;
      resolve({
        url: origin + prefix,
        origin,
        base: prefix,
        server,
        /** 现在还开着的文件读流有几个（只数路径以 suffix 结尾的；测试用：客户端断开后应回到 0）。 */
        openStreams: (suffix = "") => [...open].filter((s) => String(s.path).replaceAll("\\", "/").endsWith(suffix)).length,
        close: () => new Promise((r) => (server.closeAllConnections?.(), server.close(r))),
      });
    });
  });
}

// ── 命令行 ──
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
  };
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const dir = path.resolve(root, arg("--dir", "dist"));
  if (!fs.existsSync(path.join(dir, "index.html"))) {
    console.error(`${dir}${path.sep}index.html is missing: run \`npm run build\` first`);
    process.exit(1);
  }
  const s = await startStaticServer({ root: dir, base: arg("--base", "/"), port: Number(arg("--port", "4173")) });
  console.log(`serving ${dir} at ${s.url}  (Ctrl+C to stop)`);
}
