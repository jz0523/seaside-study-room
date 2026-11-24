import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIST = path.join(ROOT, "dist");
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".glb": "model/gltf-binary",
  ".mp3": "audio/mpeg",
};

/** 把 dist/ 当静态站点服务在随机端口上，并确认服务的确实是这个项目的构建产物。 */
export function serveDist() {
  if (!fs.existsSync(path.join(DIST, "index.html"))) throw new Error("dist/index.html missing: run `npm run build` first");
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
      const file = path.join(DIST, rel === "/" ? "index.html" : rel);
      if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", async () => {
      const url = `http://127.0.0.1:${server.address().port}`;
      try {
        const html = await (await fetch(url + "/")).text();
        if (!html.includes("<title>Seaside Study Room</title>")) throw new Error("served page is not this project");
        // 负面探针：dist/ 里不该有 package.json；如果有，说明服务的是仓库根目录。
        if ((await fetch(url + "/package.json")).status !== 404) throw new Error("serving the repo root, not dist/");
        resolve({ url, close: () => new Promise((r) => server.close(r)) });
      } catch (e) {
        server.close();
        reject(e);
      }
    });
  });
}

/** 打开页面并等它启动完成。页面抛错会立刻让这个函数 reject，并带上堆栈。 */
export async function openPage(url, { width = 1280, height = 720 } = {}) {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--use-angle=default", "--enable-gpu", "--ignore-gpu-blocklist"],
  });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const errors = [];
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
  return { browser, page, errors, gpu };
}
