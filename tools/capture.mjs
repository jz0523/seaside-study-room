// 用法：npm run shots（会先构建）
// 把每个固定机位截成 shots/<name>.png，外加灯光参考场景 shots/ref.png。
// node tools/capture.mjs --avatar：只截排排站里小人的那几张（avatar-turnaround、avatar-bends、avatar-bends-side；不重新构建，用现有的 dist）。
import fs from "node:fs";
import path from "node:path";
import { ROOT, openPage, serveDist, withPage } from "./lib/harness.mjs";

// 120 → 180 s（M4 批次 B）：多了 20 张界面截图（10 个机位 × 中英）。180 → 360 s（2026-11-28）：界面截图从两种语言变成五种（13 × 5），外加五张 WebGL 说明页
setTimeout(() => {
  console.error("tool timed out after 360 s");
  process.exit(2);
}, 360_000).unref();

// 界面截图的语言和文件名后缀（简体没有后缀，和以前一样）；locale = 打开 WebGL 说明页时的浏览器语言（页面按它检测界面语言）
const LANG_SHOTS = [
  { lang: "zh", suffix: "", locale: "zh-CN" },
  { lang: "en", suffix: "-en", locale: "en-US" },
  { lang: "zh-Hant", suffix: "-zht", locale: "zh-TW" },
  { lang: "ja", suffix: "-ja", locale: "ja-JP" },
  { lang: "ko", suffix: "-ko", locale: "ko-KR" },
];

const out = path.join(ROOT, "shots");
fs.mkdirSync(out, { recursive: true });

const avatarOnly = process.argv.includes("--avatar");
let code = 0;
let server;
try {
  server = await serveDist();
  if (!avatarOnly) await withPage(server.url + "/", async ({ page, gpu }) => {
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
  if (!avatarOnly) await withPage(server.url + "/?ref=1", async ({ page }) => {
    if (!(await page.evaluate(() => window.__shot("ref")))) throw new Error("ref shot unavailable");
    await page.screenshot({ path: path.join(out, "ref.png") });
    console.log("shot ref");
  });
  // 头顶气泡（M3 批次 C）：调试入口 ?bubble= 给玩家挂一个，第三人称机位冻结后截一张 third-person-bubble（气泡是 DOM，HUD 隐藏时它留着）
  if (!avatarOnly) await withPage(server.url + "/?bubble=" + encodeURIComponent("专注中 · 背单词"), async ({ page }) => {
    if (!(await page.evaluate(() => window.__shot("third-person")))) throw new Error("third-person shot unavailable");
    const b = await page.evaluate(() => window.__bubble());
    if (!b || !b.visible) throw new Error("the bubble is not shown: " + JSON.stringify(b));
    await page.screenshot({ path: path.join(out, "third-person-bubble.png") });
    console.log("shot third-person-bubble");
  });
  // M4 批次 B：界面截图机位（src/app/uiShots.ts 的 UI_SHOT_NAMES）：3D 冻在固定机位，界面用固定的假数据（名字、事项、时钟），
  // 截图确定；简体一张 ui-<name>.png、英文 ui-<name>-en.png、繁体 -zht、日文 -ja、韩文 -ko（2026-11-28）。计划批次 E2 要的 ui-focus-card / ui-focus-hud / ui-done-ask 在里面
  if (!avatarOnly) await withPage(server.url + "/?enter=1", async ({ page }) => {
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
  if (!avatarOnly)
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
  // 排排站视图（?lineup=1）：自己的页面，机位名单也由该页面报告（lineup = 全部资产，lineup-detail = M2a 的六件小资产，其余几张 lineup-* = M2b / M2c 的各组，avatar-* = M3 的小人）
  await withPage(server.url + "/?lineup=1", async ({ page }) => {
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
