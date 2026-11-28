// 用法：npm run shots（会先构建）
// 把每个固定机位截成 shots/<name>.png，外加灯光参考场景 shots/ref.png。
// node tools/capture.mjs --avatar：只截排排站里小人的那几张（avatar-turnaround、avatar-bends、avatar-bends-side；不重新构建，用现有的 dist）。
import fs from "node:fs";
import path from "node:path";
import { devices } from "playwright";
import { ROOT, openPage, serveDist, withPage } from "./lib/harness.mjs";

// 120 → 180 s（M4 批次 B）：多了 20 张界面截图（10 个机位 × 中英）。180 → 360 s（2026-11-28）：界面截图从两种语言变成五种（13 × 5），外加五张 WebGL 说明页
// 360 → 540 s（2026-11-28）：多了手机的两组（竖屏、横屏各约 30 张，每组一页）
setTimeout(() => {
  console.error("tool timed out after 540 s");
  process.exit(2);
}, 540_000).unref();

// 界面截图的语言和文件名后缀（简体没有后缀，和以前一样）；locale = 打开 WebGL 说明页时的浏览器语言（页面按它检测界面语言）
const LANG_SHOTS = [
  { lang: "zh", suffix: "", locale: "zh-CN" },
  { lang: "en", suffix: "-en", locale: "en-US" },
  { lang: "zh-Hant", suffix: "-zht", locale: "zh-TW" },
  { lang: "ja", suffix: "-ja", locale: "ja-JP" },
  { lang: "ko", suffix: "-ko", locale: "ko-KR" },
];

// 手机截图（2026-11-28）：两种方向；[界面截图机位, 文件名, 竖屏时滚到主页的标签页]
const MOBILE = [
  { tag: "portrait", width: 390, height: 844, safeArea: { top: 47, right: 0, bottom: 34, left: 0 } },
  { tag: "landscape", width: 844, height: 390, safeArea: { top: 0, right: 47, bottom: 21, left: 47 } },
];
const MOBILE_SHOTS = [
  ["ui-entry", "entry", false],
  ["ui-spawn", "spawn", false],
  ["ui-seated-window", "seated-window", false],
  ["ui-focus-card", "focus-card", false],
  ["ui-focus-hud", "focus-hud", false],
  ["ui-stamp", "stamp", false],
  ["ui-done-ask", "done-ask", false],
  ["ui-profile", "profile", false],
  ["ui-profile", "profile-records", true],
  ["ui-profile-settings", "profile-settings", true],
  ["ui-wall", "wall", false],
  ["ui-return-seat", "return-seat", false],
  ["ui-toast", "toast", false],
];

const out = path.join(ROOT, "shots");
fs.mkdirSync(out, { recursive: true });

const avatarOnly = process.argv.includes("--avatar");
// node tools/capture.mjs --mobile：只截手机的两组（不重新构建，用现有的 dist）
const mobileOnly = process.argv.includes("--mobile");
const desktop = !avatarOnly && !mobileOnly;
let code = 0;
let server;
try {
  server = await serveDist();
  if (desktop) await withPage(server.url + "/", async ({ page, gpu }) => {
    console.log("GPU:", gpu);
    if (/swiftshader|llvmpipe|software/i.test(gpu)) console.warn("WARNING: software rendering; shots are still valid but slow");
    const names = await page.evaluate(() => window.__shotNames()); // 机位名单只在 src/app/shots.ts 定义一份
    if (names.length === 0) throw new Error("no shot names reported by the page");
    for (const name of names) {
      if (!(await page.evaluate((n) => window.__shot(n), name))) throw new Error("unknown shot: " + name);
      await page.screenshot({ path: path.join(out, name + ".png") });
      console.log("shot", name);
    }
  });
  if (desktop) await withPage(server.url + "/?ref=1", async ({ page }) => {
    if (!(await page.evaluate(() => window.__shot("ref")))) throw new Error("ref shot unavailable");
    await page.screenshot({ path: path.join(out, "ref.png") });
    console.log("shot ref");
  });
  // 头顶气泡（M3 批次 C）：调试入口 ?bubble= 给玩家挂一个，第三人称机位冻结后截一张 third-person-bubble（气泡是 DOM，HUD 隐藏时它留着）
  if (desktop) await withPage(server.url + "/?bubble=" + encodeURIComponent("专注中 · 背单词"), async ({ page }) => {
    if (!(await page.evaluate(() => window.__shot("third-person")))) throw new Error("third-person shot unavailable");
    const b = await page.evaluate(() => window.__bubble());
    if (!b || !b.visible) throw new Error("the bubble is not shown: " + JSON.stringify(b));
    await page.screenshot({ path: path.join(out, "third-person-bubble.png") });
    console.log("shot third-person-bubble");
  });
  // M4 批次 B：界面截图机位（src/app/uiShots.ts 的 UI_SHOT_NAMES）：3D 冻在固定机位，界面用固定的假数据（名字、事项、时钟），
  // 截图确定；简体一张 ui-<name>.png、英文 ui-<name>-en.png、繁体 -zht、日文 -ja、韩文 -ko（2026-11-28）。计划批次 E2 要的 ui-focus-card / ui-focus-hud / ui-done-ask 在里面
  if (desktop) await withPage(server.url + "/?enter=1", async ({ page }) => {
    const names = await page.evaluate(() => window.__uiShotNames());
    for (const { lang, suffix } of LANG_SHOTS) {
      for (const name of names) {
        if (!(await page.evaluate(([n, l]) => window.__uiShot(n, l), [name, lang]))) throw new Error("ui shot unavailable: " + name);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        // M5 批次 C3：英文界面用自托管的 Nunito（font-display: swap）。等三个字重都加载完再截，否则可能截到系统字体。
        // 别的语言用系统字体，不下载；也等 document.fonts.ready（换语言后系统字体的回退在下一帧才排好版）
        if (lang === "en") await page.evaluate(() => Promise.all(["400", "600", "700"].map((w) => document.fonts.load(`${w} 16px Nunito`))).then(() => document.fonts.ready));
        else await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
        await page.screenshot({ path: path.join(out, `${name}${suffix}.png`) });
        console.log("shot", name, lang);
      }
    }
  });
  // WebGL 不可用的说明页（?webgl=fail），五种语言：浏览器语言用 locale 给，页面自己检测（不读存档：每次都是新的浏览器）。
  // 卡片有弹出动画：等字体和每个动画都放完再截（和 e2e 的 checkWebglNotice 一样）
  if (desktop)
    for (const { lang, suffix, locale } of LANG_SHOTS) {
      // openPage 而不是 withPage：说明页照例往控制台写一条 warning（"WebGL 2 is not available"），withPage 会把它当错
      const p = await openPage(server.url + "/?webgl=fail", { locale });
      try {
        {
          const page = p.page;          const got = await page.evaluate(() => window.__webgl?.()?.lang ?? null);
          if (got !== lang) throw new Error(`webgl notice: locale ${locale} gave ${got}, want ${lang}`);
          await page.waitForSelector('[data-testid="webgl-notice"] .entry-card');
          await page.evaluate(() => document.fonts.ready);
          await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          await page.screenshot({ path: path.join(out, `webgl-notice${suffix}.png`) });
          console.log("shot webgl-notice", lang);
        }
        const bad = p.errors.filter((e) => !/WebGL 2 is not available \(\?webgl=fail\)/.test(e));
        if (bad.length) throw new Error("webgl notice page reported errors:\n" + bad.join("\n"));
      } finally {
        await p.browser.close();
      }
    }
  // 手机（2026-11-28）：iPhone 13 的设备描述（触屏、isMobile、设备像素比 3），竖屏 390 × 844、横屏 844 × 390，刘海和底部手势条用
  // CDP 的安全区覆盖模拟（竖屏上 47 / 下 34，横屏左右 47、下 21）。和桌面的界面截图同一套假数据（__uiShot），外加两张手机专用的
  // （ui-spawn：出生点第三人称带摇杆；ui-seated-window：坐窗边第一人称）。主页一张顶部，记录 / 设置各一张滚到标签页处。
  // 文件名 m-portrait-<名字>[-en|-ja|-ko].png / m-landscape-…；中文、英文全套，日文、韩文各截设置页（长文字）。
  if (!avatarOnly) for (const m of MOBILE) await captureMobile(server, m);
  // 排排站视图（?lineup=1）：自己的页面，机位名单也由该页面报告（lineup = 全部资产，lineup-detail = M2a 的六件小资产，其余几张 lineup-* = M2b / M2c 的各组，avatar-* = M3 的小人）
  if (!mobileOnly) await withPage(server.url + "/?lineup=1", async ({ page }) => {
    for (const name of await page.evaluate(() => window.__shotNames())) {
      if (avatarOnly && !name.startsWith("avatar-")) continue;
      if (!(await page.evaluate((n) => window.__shot(n), name))) throw new Error("lineup shot unavailable: " + name);
      await page.screenshot({ path: path.join(out, name + ".png") });
      console.log("shot", name);
    }
  });
} catch (e) {
  console.error(e);
  code = 1;
} finally {
  await server?.close();
}
process.exit(code);

async function captureMobile(server, { tag, width, height, safeArea }) {
  const p = await openPage(server.url + "/?enter=1", { device: devices["iPhone 13"], width, height, deviceScaleFactor: 3, safeArea, locale: "zh-CN" });
  try {
    const page = p.page;
    const dev = await page.evaluate(() => window.__device());
    if (!dev.touch) throw new Error(`${tag}: the page did not detect a touch device`);
    console.log(`mobile ${tag}: ${width}x${height}, fov ${dev.fov.toFixed(1)} (horizontal ${dev.hfov.toFixed(1)}), insets ${JSON.stringify(dev.insets)}`);
    const shoot = async (name, lang, file, scroll = false) => {
      if (!(await page.evaluate(([n, l]) => window.__uiShot(n, l), [name, lang]))) throw new Error("ui shot unavailable: " + name);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      if (lang === "en") await page.evaluate(() => Promise.all(["400", "600", "700"].map((w) => document.fonts.load(`${w} 16px Nunito`))).then(() => document.fonts.ready));
      else await page.evaluate(() => document.fonts.ready);
      // 主页的记录 / 设置：竖屏是一栏的整页，滚到标签页那里（横屏两栏，不用滚）
      // （标签页停在关闭按钮旁边：安全区下面 10 px，和关闭按钮同一行）
      if (scroll)
        await page.evaluate(() => {
          const sheet = document.querySelector('[data-testid="profile"]');
          const tabs = sheet?.querySelector(".tabs");
          const close = sheet?.querySelector(".sheet-close");
          if (sheet && tabs && close) sheet.scrollTop += tabs.getBoundingClientRect().top - close.getBoundingClientRect().top;
        });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.screenshot({ path: path.join(out, `m-${tag}-${file}.png`) });
      console.log("shot", `m-${tag}-${file}`);
    };
    for (const { lang, suffix } of LANG_SHOTS.filter((l) => l.lang === "zh" || l.lang === "en"))
      for (const [name, file, scroll] of MOBILE_SHOTS) await shoot(name, lang, file + suffix, scroll);
    for (const { lang, suffix } of LANG_SHOTS.filter((l) => l.lang === "ja" || l.lang === "ko")) await shoot("ui-profile-settings", lang, "profile-settings" + suffix, tag === "portrait");
    // 2026-11-28 坐下保持当前视角：竖屏里第三人称坐在窗边（冻结的开局状态，和桌面的 seated-third-window 同一个机位；放在最后，前面的截图不受影响）
    if (tag === "portrait") {
      if (!(await page.evaluate(() => window.__shot("seated-third-window")))) throw new Error("shot unavailable: seated-third-window");
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.screenshot({ path: path.join(out, `m-${tag}-seated-third.png`) });
      console.log("shot", `m-${tag}-seated-third`);
    }
    const bad = p.errors;
    if (bad.length) throw new Error(`mobile ${tag} page reported errors:\n` + bad.join("\n"));
  } finally {
    await p.browser.close();
  }
}
