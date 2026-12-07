// 宣传片录制：node tools/promo/record.mjs <outDir> [segment…]
// 用 Playwright 的假时钟一帧一帧推进真实的游戏（NPC、玩家、气泡、界面都在跑），每帧截一张 1920×1080 的 JPEG：outDir/<segment>/00000.jpg …
// 镜头由 window.__cine 覆盖（src/app/cine.ts）；字幕、标题、假鼠标是注入页面的 DOM（和游戏界面同一个 Nunito 字体）。
// CSS 动画（卡片弹出、盖章）跟着假时钟走：每帧把 document.getAnimations() 暂停并按虚拟时间拨到位置。
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { startStaticServer } from "../serve-dist.mjs";

const FPS = 30;
const DT = 1000 / FPS;
const [outRoot, ...only] = process.argv.slice(2);
if (!outRoot) throw new Error("usage: node tools/promo/record.mjs <outDir> [segment…]");

// ── 缓动和插值 ──
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const smooth = (t) => ((t = clamp01(t)), t * t * (3 - 2 * t));
const inOut = (t) => ((t = clamp01(t)), t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const outCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
const lerp = (a, b, t) => a + (b - a) * t;
const lerp3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
/** 两个关键帧之间的一段运镜：t ∈ [0, 1]，缓动 ease。 */
const move = (from, to, ease = inOut) => (t) => {
  const k = ease(t);
  return { pos: lerp3(from.pos, to.pos, k), target: lerp3(from.target, to.target, k), fov: lerp(from.fov ?? 60, to.fov ?? 60, k) };
};

// ── 注入页面的叠加层 ──
const OVERLAY_CSS = `
#promo{position:fixed;inset:0;pointer-events:none;z-index:2147483000;font-family:"Nunito","Segoe UI",sans-serif}
#p-title{position:absolute;left:0;right:0;top:14%;text-align:center;color:#fffaf0;opacity:0}
#p-title::before{content:"";position:absolute;left:50%;top:50%;width:820px;height:270px;transform:translate(-50%,-50%);z-index:-1;
  background:radial-gradient(ellipse closest-side,rgba(78,46,14,.30),rgba(78,46,14,.12) 60%,transparent)}
#p-title .k{font-size:21px;font-weight:700;letter-spacing:.32em;text-shadow:0 2px 12px rgba(70,40,10,.5)}
#p-title .t{font-size:66px;font-weight:700;line-height:1.05;margin-top:5px;text-shadow:0 3px 0 rgba(120,70,25,.35),0 5px 24px rgba(70,40,10,.5)}
#p-title .s{font-size:22px;font-weight:700;margin-top:12px;text-shadow:0 1px 2px rgba(70,40,10,.6),0 2px 12px rgba(70,40,10,.6)}
#p-cap{position:absolute;left:50%;bottom:9%;transform:translateX(-50%);white-space:nowrap;opacity:0;
  padding:11px 25px 12px;border-radius:999px;background:rgba(255,249,238,.94);color:#5a3a22;font-size:27px;font-weight:700;
  box-shadow:0 7px 24px rgba(92,48,12,.22),0 0 0 1.2px rgba(92,48,12,.16)}
#p-cap.top{bottom:auto;top:6%}
#p-cur{position:absolute;left:0;top:0;width:28px;height:28px;opacity:0;filter:drop-shadow(0 3px 5px rgba(60,30,5,.35))}
#p-ring{position:absolute;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;border:3px solid #fff7e8;opacity:0;box-shadow:0 0 10px rgba(92,48,12,.3)}
`;
const OVERLAY_HTML = `
<div id="p-title"><div class="k">海景自习室</div><div class="t">Seaside Study Room</div><div class="s"></div></div>
<div id="p-cap"></div>
<div id="p-ring"></div>
<svg id="p-cur" viewBox="0 0 24 24"><path d="M4 2.5 L4 19.5 L8.6 15.3 L11.6 21.8 L14.6 20.4 L11.7 14.1 L17.8 13.8 Z" fill="#fffdf8" stroke="#5a3a22" stroke-width="1.6" stroke-linejoin="round"/></svg>
`;

async function setupPage(browser, server, { hud = "hidden" } = {}) {
  const page = await browser.newPage({ viewport: { width: 1024, height: 576 }, deviceScaleFactor: 1.875, locale: "en-US" });
  page.on("pageerror", (e) => console.log("  page error:", e.message));
  await page.clock.install({ time: new Date("2026-12-07T09:30:00") });
  await page.goto(server.url + "?enter=1");
  await page.evaluate(() => window.__ready);
  await page.clock.pauseAt(new Date("2026-12-07T09:30:30"));
  const hideCss =
    hud === "hidden"
      ? ".corner-tl,.btn.view,.hint,.dock,.btn.stand,.toast{visibility:hidden!important}"
      : ".hint{visibility:hidden!important}";
  await page.addStyleTag({ content: OVERLAY_CSS + hideCss });
  await page.evaluate((html) => {
    const d = document.createElement("div");
    d.id = "promo";
    d.innerHTML = html;
    document.body.appendChild(d);
    // CSS 动画按假时钟走：新出现的动画记下虚拟起点并暂停，之后每帧把 currentTime 设成"虚拟时间 − 起点"
    const seen = new WeakMap();
    window.__promoAnim = () => {
      const now = performance.now();
      for (const a of document.getAnimations()) {
        if (a.playState === "finished") continue;
        if (!seen.has(a)) {
          seen.set(a, now);
          a.pause();
        }
        a.currentTime = now - seen.get(a);
      }
    };
  }, OVERLAY_HTML);
  await page.evaluate(() => window.__cine({ pixelRatio: 2 }));
  return page;
}

/** 一个镜头的录制器：每调一次 shot() 推进一帧并截图。 */
function recorder(page, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  let n = 0;
  return {
    get n() {
      return n;
    },
    async shot({ cam = null, overlay = {}, stepMs = DT, before = null } = {}) {
      if (cam) await setCam(page, cam);
      if (before) await before();
      await page.clock.runFor(stepMs);
      await page.evaluate(applyOverlay, overlay);
      await page.screenshot({ path: path.join(dir, String(n).padStart(5, "0") + ".jpg"), type: "jpeg", quality: 93 });
      n++;
    },
  };
}

async function setCam(page, c) {
  await page.evaluate(
    (c) =>
      window.__cine({
        pose: c.pos ? { pos: { x: c.pos[0], y: c.pos[1], z: c.pos[2] }, target: { x: c.target[0], y: c.target[1], z: c.target[2] } } : null,
        fov: c.fov ?? null,
        avatar: c.avatar ?? null,
      }),
    c,
  );
}

/** 页面里执行：按 overlay 状态摆叠加层（每帧调一次），然后让 CSS 动画跟上虚拟时间。 */
function applyOverlay(o) {
  const $ = (id) => document.getElementById(id);
  const title = $("p-title");
  title.style.opacity = String(o.title ?? 0);
  title.style.transform = `translateY(${(1 - (o.title ?? 0)) * 14}px)`;
  if (o.titleSub !== undefined) title.querySelector(".s").textContent = o.titleSub;
  const cap = $("p-cap");
  if (o.cap) cap.textContent = o.cap;
  cap.className = o.capTop ? "top" : "";
  cap.style.opacity = String(o.capA ?? 0);
  cap.style.transform = `translateX(-50%) translateY(${(1 - (o.capA ?? 0)) * 16}px)`;
  const cur = $("p-cur");
  cur.style.opacity = String(o.curA ?? 0);
  if (o.cur) cur.style.transform = `translate(${o.cur[0] - 6}px, ${o.cur[1] - 3}px) scale(${o.curDown ? 0.86 : 1})`;
  const ring = $("p-ring");
  const r = o.ring ?? 0; // 0…1：点击后的涟漪
  ring.style.opacity = r > 0 && r < 1 ? String(1 - r) : "0";
  if (o.ringAt) {
    ring.style.left = o.ringAt[0] + "px";
    ring.style.top = o.ringAt[1] + "px";
  }
  ring.style.transform = `scale(${0.4 + r * 1.1})`;
  window.__promoAnim();
}

/** 字幕在 [a, b] 帧之间显示，淡入淡出 fade 帧。 */
const capAlpha = (i, a, b, fade = 9) => (i < a || i > b ? 0 : smooth(Math.min((i - a) / fade, (b - i) / fade)));

// ── 镜头 ──
const SEGMENTS = {
  /** 1. 开场：窗前看海（帆船、海浪、常春藤），往后拉、转向，露出整间图书馆和靠窗学习的同学；标题。 */
  async open(page, rec) {
    const N = 165;
    const path1 = move(
      { pos: [5.45, 1.5, 8.55], target: [5.7, 1.28, 22], fov: 50 },
      { pos: [2.4, 2.25, 5.6], target: [9.6, 0.95, 9.1], fov: 62 },
      (t) => inOut(t),
    );
    for (let i = 0; i < N; i++) {
      const t = Math.max(0, (i - 25) / (N - 25)); // 先在海景上停 25 帧
      await rec.shot({
        cam: { ...path1(t), avatar: false },
        overlay: { title: capAlpha(i, 14, 118, 16), titleSub: "a cozy study room by the sea · in your browser" },
      });
    }
  },
  /** 2. 海滩上横移：没有屋顶的"娃娃屋"立面，窗里的同学和气泡、阳台、椰子树。 */
  async beach(page, rec) {
    const N = 120;
    const p = move({ pos: [3.2, 2.0, 17.2], target: [8.2, 1.45, 8.0], fov: 52 }, { pos: [11.8, 2.35, 16.4], target: [16.2, 1.25, 7.4], fov: 54 }, (t) => t);
    for (let i = 0; i < N; i++) await rec.shot({ cam: { ...p(i / (N - 1)), avatar: false }, overlay: { cap: "Study with the sound of the waves", capA: capAlpha(i, 10, 108) } });
  },
  /** 3. 图书馆里升降臂：长桌、书架、写字的同学和他们的专注气泡。 */
  async library(page, rec) {
    const N = 120;
    const p = move({ pos: [1.1, 3.25, 9.3], target: [7.6, 0.55, 3.8], fov: 60 }, { pos: [4.4, 2.15, 9.35], target: [10.8, 0.8, 4.6], fov: 58 });
    for (let i = 0; i < N; i++) await rec.shot({ cam: { ...p(i / (N - 1)), avatar: false }, overlay: { cap: "…alongside quiet classmates", capA: capAlpha(i, 10, 108) } });
  },
  /** 4 + 5. 真的玩：鼠标点靠窗的座位 → 走过去坐下 → 写下专注内容 → 开始；然后越过肩膀推向海，计时延时摄影到 25 分钟，盖章。 */
  async play(page, rec) {
    const seat = "win-5";
    let cur = [560, 470];
    let ring = { at: [0, 0], f: -99 };
    let cap = { text: "", a: -99, b: -99 };
    const ov = (extra = {}) => ({
      cur,
      curA: 1,
      ring: (rec.n - ring.f) / 12,
      ringAt: ring.at,
      cap: cap.text,
      capA: capAlpha(rec.n, cap.a, cap.b),
      ...extra,
    });
    // 鼠标从 from 滑到 to（frames 帧）
    const glide = async (to, frames, extra = {}) => {
      const from = cur;
      for (let k = 1; k <= frames; k++) {
        const e = inOut(k / frames);
        cur = [lerp(from[0], to[0], e), lerp(from[1], to[1], e)];
        await rec.shot({ overlay: ov(extra) });
      }
    };
    const click = async (at) => {
      await page.mouse.move(at[0], at[1]);
      await page.mouse.down();
      await rec.shot({ overlay: ov({ curDown: true }) });
      await page.mouse.up();
      ring = { at, f: rec.n };
    };
    await setCam(page, { pos: null });
    cap = { text: "Pick a seat by the window", a: 6, b: 100 };
    for (let i = 0; i < 12; i++) await rec.shot({ overlay: ov({ curA: smooth(i / 8) }) });
    const s = await page.evaluate((id) => window.__seatScreen(id), seat);
    await glide([s.x, s.y], 22);
    await click([s.x, s.y]);
    // 走过去、坐下：等专注卡片出来
    for (let i = 0; i < 150; i++) {
      await rec.shot({ overlay: ov() });
      if (await page.evaluate(() => !!document.querySelector('[data-testid="focus-input"]'))) break;
    }
    for (let i = 0; i < 14; i++) await rec.shot({ overlay: ov() });
    cap = { text: "Write down what you're working on", a: rec.n, b: rec.n + 78 };
    const input = await page.evaluate(() => {
      const r = document.querySelector('[data-testid="focus-input"]').getBoundingClientRect();
      return [r.left + r.width * 0.6, r.top + r.height / 2];
    });
    await glide([input[0] + 60, input[1] + 30], 10);
    for (const ch of "Finish chapter 3 notes") {
      await page.keyboard.type(ch);
      await rec.shot({ overlay: ov() });
      await rec.shot({ overlay: ov() });
    }
    for (let i = 0; i < 8; i++) await rec.shot({ overlay: ov() });
    const start = await page.evaluate(() => {
      const r = document.querySelector('[data-testid="focus-start"]').getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    });
    await glide(start, 16);
    for (let i = 0; i < 4; i++) await rec.shot({ overlay: ov() });
    await click(start);
    for (let i = 0; i < 26; i++) await rec.shot({ overlay: ov({ curA: 1 - smooth(i / 14) }) });
    // 越过肩膀推向窗外的海；游戏时钟延时到 25 分钟（每帧拨 ~17 s），云和同学也快进 3 倍
    cap = { text: "Focus — and earn today's stamp", a: rec.n + 4, b: rec.n + 150 };
    const N = 165;
    const p = move({ pos: [7.35, 1.9, 6.3], target: [8.55, 0.95, 13.5], fov: 56 }, { pos: [7.7, 1.62, 7.05], target: [8.3, 1.1, 14], fov: 50 }, (t) => outCubic(t));
    const lapse = 25 * 60 * 1000 + 3000;
    for (let i = 0; i < N; i++) {
      const k = Math.min(1, i / 96);
      const before = i <= 96 ? () => page.evaluate((ms) => (window.__advanceClock(ms), window.__tick()), lapse / 97) : null;
      await rec.shot({ cam: { ...p(i / (N - 1)), avatar: true }, before, stepMs: DT * (1 + 2 * smooth(k) * (1 - smooth((i - 90) / 10))), overlay: ov({ curA: 0 }) });
    }
  },
  /** 6. 休息室：走到茶水台喝一口茶。 */
  async tea(page, rec) {
    // 镜头在茶水台后面（贴着墙）看过来：茶壶在前景，玩家走过来端起杯子喝一口，后面是休息室和海
    const look = { pos: [18.9, 1.5, 3.1], target: [16.55, 0.95, 0.55] };
    await setCam(page, look);
    await page.clock.runFor(DT * 2);
    const c = await page.evaluate(() => window.__project([16.9, 0.55, 0.72]));
    await page.mouse.click(c.x, c.y);
    // 预跑（不截）：走到离站位点 ~2.6 m
    for (let i = 0; i < 2000; i++) {
      await page.clock.runFor(DT);
      const d = await page.evaluate(() => Math.hypot(window.__state().x - 16.5, window.__state().z - 1.25));
      if (d < 2.6) break;
    }
    const N = 130;
    const p = move({ pos: [17.7, 1.52, 0.32], target: [16.35, 0.98, 1.75], fov: 58, avatar: true }, { pos: [17.45, 1.38, 0.36], target: [16.5, 1.08, 1.3], fov: 54, avatar: true }, (t) => outCubic(t));
    for (let i = 0; i < N; i++) await rec.shot({ cam: p(i / (N - 1)), overlay: { cap: "Take a tea break", capA: capAlpha(i, 14, 118) } });
  },
  /** 7. 露台：躺在躺椅上看帆船。 */
  async lounger(page, rec) {
    const see = { pos: [18.8, 2.4, 5.4], target: [16.9, 0.4, 8.3], fov: 60, avatar: true };
    await setCam(page, see);
    await page.clock.runFor(DT * 2);
    const s = await page.evaluate(() => window.__seatScreen("lounger-2"));
    await page.mouse.click(s.x, s.y);
    for (let i = 0; i < 3000; i++) {
      await page.clock.runFor(DT);
      if ((await page.evaluate(() => window.__state().phase)) === "seated") break;
    }
    for (let i = 0; i < 60; i++) await page.clock.runFor(DT);
    const N = 120;
    // 绕着躺着的人转：从正前方偏右（背后是休息室）转到侧面（左边是海和帆船）
    const p = move({ pos: [17.95, 1.32, 10.55], target: [16.9, 0.62, 8.35], fov: 54, avatar: true }, { pos: [18.5, 1.05, 9.2], target: [16.2, 0.62, 8.75], fov: 54, avatar: true }, (t) => inOut(t));
    for (let i = 0; i < N; i++) await rec.shot({ cam: p(i / (N - 1)), overlay: { cap: "…or lounge by the sea", capA: capAlpha(i, 10, 108) } });
  },
};

const names = only.length ? only : Object.keys(SEGMENTS);
const server = await startStaticServer({ root: path.resolve("dist"), base: "/" });
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=default", "--enable-gpu", "--ignore-gpu-blocklist", "--force-color-profile=srgb"] });
try {
  for (const name of names) {
    const t0 = Date.now();
    const page = await setupPage(browser, server, { hud: name === "play" ? "shown" : "hidden" });
    // 开局先跑 2 秒（NPC 动起来、气泡就位），不截
    for (let i = 0; i < 60; i++) await page.clock.runFor(DT);
    const rec = recorder(page, path.join(outRoot, name));
    await SEGMENTS[name](page, rec);
    console.log(`${name}: ${rec.n} frames in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
