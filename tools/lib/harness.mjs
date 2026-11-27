import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIST = path.join(ROOT, "dist");
const TYPES = {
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

/** 解析单个 Range 头。返回 {start,end}、"invalid"（忽略，按整文件发）或 "unsatisfiable"。 */
function parseRange(header, size) {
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
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return "unsatisfiable";
  return { start, end };
}

/** 把 dist/ 当静态站点服务在随机端口上，并确认服务的确实是这个项目的构建产物。 */
export function serveDist() {
  if (!fs.existsSync(path.join(DIST, "index.html"))) throw new Error("dist/index.html missing: run `npm run build` first");
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let rel;
      try {
        rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
      } catch {
        res.writeHead(400).end();
        return;
      }
      const file = path.resolve(DIST, "." + (rel === "/" ? "/index.html" : rel));
      const inside = file === DIST || file.startsWith(DIST + path.sep);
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
      const stream = fs.createReadStream(file, opts);
      stream.on("error", () => {
        if (!res.headersSent) res.writeHead(500).end();
        else res.destroy();
      });
      stream.pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", async () => {
      const url = `http://127.0.0.1:${server.address().port}`;
      try {
        const html = await (await fetch(url + "/")).text();
        if (!html.includes("<title>Seaside Study Room</title>")) throw new Error("served page is not this project");
        // 负面探针：dist/ 里不该有 package.json；如果有，说明服务的是仓库根目录。
        if ((await fetch(url + "/package.json")).status !== 404) throw new Error("serving the repo root, not dist/");
        resolve({ url, close: () => new Promise((r) => (server.closeAllConnections?.(), server.close(r))) });
      } catch (e) {
        server.close();
        reject(e);
      }
    });
  });
}

// 测试用的显卡：默认钉在集显（--force_low_power_gpu）。
// 原因（2026-11-25 最终审查实测）：开发机是混合显卡（NVIDIA RTX 4070 Laptop + Intel Arc）。Chrome 走独显 + DirectComposition 时，
// GPU 进程的 DXGI Present 每 1–2 s 阻塞约 490 ms——空白页也一样，与本项目的代码无关——e2e 里依赖墙钟时间窗的检查因此偶发失败；
// 而且 tools/gate.json 的 changelog 读数当初就是在 Intel Arc 上记的：读数的基准显卡是集显。
// 只有单显卡的机器上这个开关没有效果。要在独显上对比读数时设环境变量 GATE_GPU=default 关掉它（那时帧哈希和读数可能与基线不同）。
const GPU_ARGS = process.env.GATE_GPU === "default" ? [] : ["--force_low_power_gpu"];

/**
 * 打开页面并等它启动完成。页面抛错会立刻让这个函数 reject，并带上堆栈。
 * width / height 是视口（CSS 像素）；deviceScaleFactor 是设备像素比（默认 1；灯光门的高分辨率帧代价检查用 1.5，让页面走真实的像素比路径）。
 * init：在页面自己的脚本之前运行的脚本（page.addInitScript 的参数：函数或 { content }），每次导航（含刷新）都会再运行一次。
 * M4 的端到端测试用它在启动前注入存档（损坏的存档、localStorage 不可用）。
 * bfcache：true = 打开往返缓存（Playwright 默认用 --disable-back-forward-cache 把它关了；M5 批次 B 的端到端测试要真的从缓存里恢复页面）。
 */
export async function openPage(url, { width = 1280, height = 720, deviceScaleFactor = 1, init = null, bfcache = false } = {}) {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--use-angle=default", "--enable-gpu", "--ignore-gpu-blocklist", "--force-color-profile=srgb", ...GPU_ARGS],
    ...(bfcache ? { ignoreDefaultArgs: ["--disable-back-forward-cache"] } : {}),
  });
  // bfcache 的那一页还要在同一个上下文里开第二个标签页（同一份 localStorage）：browser.newPage() 的上下文不让再开页，所以显式建上下文
  const page = bfcache ? await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor })).newPage() : await browser.newPage({ viewport: { width, height }, deviceScaleFactor });
  if (init) await page.addInitScript(init);
  const errors = [];
  // 页面发过的全部请求的 URL（M5 批次 A：点"进入"之前不许有音频请求；音效缺文件时不许反复请求）。和 pageerror 一样在 goto 之前挂
  const requests = [];
  page.on("request", (r) => requests.push(r.url()));
  let fail;
  const failed = new Promise((_, rej) => (fail = rej));
  failed.catch(() => {});
  // 必须在 goto 之前挂：module script 在 load 事件之前就执行了。
  page.on("pageerror", (e) => {
    errors.push(String(e.stack ?? e));
    fail(new Error("page error: " + String(e.stack ?? e)));
  });
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") errors.push(`[console.${m.type()}] ${m.text()}`);
  });
  let timer;
  const timeout = new Promise((_, rej) => (timer = setTimeout(() => rej(new Error("page not ready after 20s")), 20000)));
  try {
    await Promise.race([page.goto(url), failed, timeout]);
    await Promise.race([
      page.evaluate(() => {
        if (!window.__ready) throw new Error("window.__ready is missing: boot threw before the hooks were installed");
        return window.__ready;
      }),
      failed,
      timeout,
    ]);
  } catch (e) {
    await browser.close();
    throw e;
  } finally {
    clearTimeout(timer);
  }
  const gpu = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "unknown";
  });
  return { browser, page, errors, gpu, requests };
}

/** 打开页面、运行 fn，无论成败都关浏览器；fn 之后若页面报过错就抛出收集到的全部消息。 */
export async function withPage(url, fn, opts) {
  const p = await openPage(url, opts);
  try {
    const result = await fn({ page: p.page, errors: p.errors, gpu: p.gpu, requests: p.requests });
    if (p.errors.length) throw new Error("page reported errors:\n" + p.errors.join("\n"));
    return result;
  } finally {
    await p.browser.close();
  }
}
