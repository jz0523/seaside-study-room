import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startStaticServer } from "../serve-dist.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIST = path.join(ROOT, "dist");

/**
 * 把 dist/ 当静态站点服务在随机端口上（服务器在 tools/serve-dist.mjs），并确认服务的确实是这个项目的构建产物。
 * base：挂在哪个子路径下（默认 "/"；M5 批次 C2 的端到端测试用 "/some/sub/path/" 确认相对路径的构建在子路径下也能打开）。
 * 返回的 url 不带结尾斜杠（调用方写 server.url + "/?enter=1"），所以子路径下也是 url + "/…"。
 */
export async function serveDist({ base = "/" } = {}) {
  if (!fs.existsSync(path.join(DIST, "index.html"))) throw new Error("dist/index.html missing: run `npm run build` first");
  const s = await startStaticServer({ root: DIST, base });
  const url = s.url.slice(0, -1);
  try {
    const html = await (await fetch(url + "/")).text();
    if (!html.includes("<title>Seaside Study Room</title>")) throw new Error("served page is not this project");
    // 负面探针：dist/ 里不该有 package.json；如果有，说明服务的是仓库根目录。
    if ((await fetch(url + "/package.json")).status !== 404) throw new Error("serving the repo root, not dist/");
  } catch (e) {
    await s.close();
    throw e;
  }
  return { url, origin: s.origin, base: s.base, close: s.close, openStreams: s.openStreams };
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
 * args：额外的 Chrome 启动参数（M5 批次 C：--disable-webgl 真的关掉 WebGL）。
 * route：async (page) => {…}，在 goto 之前调，用来挂 page.route（M5 批次 C：让某个模型 / 音频文件真的 404）。
 * locale：浏览器语言（navigator.language 和 Accept-Language；2026-11-28 五种界面语言的检测用 zh-TW / ja-JP / ko-KR 打开）。不给 = Chrome 的默认（en-US）。
 * 返回值里的 messages 是页面的全部控制台消息 { type, text, url }（url = 消息来源，例如浏览器自己报的"Failed to load resource"指向哪个文件）。
 * device：Playwright 的设备描述（2026-11-28 手机与平板：devices["iPhone 13"] 之类，带 isMobile / hasTouch / userAgent / deviceScaleFactor），
 * 给了就按它建上下文；width / height 仍是视口（不给就用设备自己的视口）。safeArea：{ top, right, bottom, left }（px），用 CDP 的
 * Emulation.setSafeAreaInsetsOverride 模拟刘海和底部手势条（页面的 env(safe-area-inset-*) 读到它），在 goto 之前设。
 */
export async function openPage(url, { width, height, deviceScaleFactor, init = null, bfcache = false, args = [], route = null, locale = undefined, device = null, safeArea = null } = {}) {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--use-angle=default", "--enable-gpu", "--ignore-gpu-blocklist", "--force-color-profile=srgb", ...GPU_ARGS, ...args],
    ...(bfcache ? { ignoreDefaultArgs: ["--disable-back-forward-cache"] } : {}),
  });
  // bfcache 的那一页还要在同一个上下文里开第二个标签页（同一份 localStorage）：browser.newPage() 的上下文不让再开页，所以显式建上下文
  const viewport = { width: width ?? device?.viewport?.width ?? 1280, height: height ?? device?.viewport?.height ?? 720 };
  const scale = deviceScaleFactor ?? device?.deviceScaleFactor ?? 1;
  const ctxOpts = device ? { ...device, viewport, screen: viewport, deviceScaleFactor: scale, locale } : { viewport, deviceScaleFactor: scale, locale };
  delete ctxOpts.defaultBrowserType;
  const page = bfcache || device ? await (await browser.newContext(ctxOpts)).newPage() : await browser.newPage(ctxOpts);
  if (safeArea) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: safeArea });
    page.__cdp = cdp;
  }
  if (init) await page.addInitScript(init);
  if (route) await route(page);
  const errors = [];
  const messages = [];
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
    messages.push({ type: m.type(), text: m.text(), url: m.location()?.url ?? "" });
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
  return { browser, page, errors, gpu, requests, messages };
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
