// 用法：npm run shots（会先构建）
// 把每个固定机位截成 shots/<name>.png，外加灯光参考场景 shots/ref.png。
// node tools/capture.mjs --avatar：只截排排站里小人的那几张（avatar-turnaround、avatar-bends、avatar-bends-side；不重新构建，用现有的 dist）。
import fs from "node:fs";
import path from "node:path";
import { ROOT, serveDist, withPage } from "./lib/harness.mjs";

setTimeout(() => {
  console.error("tool timed out after 120 s");
  process.exit(2);
}, 120_000).unref();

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
