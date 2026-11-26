// 用法：npm run shots（会先构建）
// 把每个固定机位截成 shots/<name>.png，外加灯光参考场景 shots/ref.png。
// node tools/capture.mjs --avatar：只截 M3 底模对比的那几张（lineup-avatar*、avatar-a/b-third、avatar-a/b-close；不重新构建，用现有的 dist）。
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
  // 排排站视图（?lineup=1）：自己的页面，机位名单也由该页面报告（lineup = 全部资产，lineup-detail = M2a 的六件小资产，其余几张 lineup-* = M2b 的各组）
  await withPage(server.url + "/?lineup=1", async ({ page }) => {
    for (const name of await page.evaluate(() => window.__shotNames())) {
      if (avatarOnly && !name.startsWith("lineup-avatar")) continue;
      if (!(await page.evaluate((n) => window.__shot(n), name))) throw new Error("lineup shot unavailable: " + name);
      await page.screenshot({ path: path.join(out, name + ".png") });
      console.log("shot", name);
    }
  });
  // M3 底模对比：?avatar=a / b 的页面上，带头发的候选站在出生点代替占位物。第三人称机位（和 third-person 同一个）和近景各一张
  for (const base of ["a", "b"]) {
    await withPage(server.url + "/?avatar=" + base, async ({ page }) => {
      for (const [shot, file] of [["third-person", `avatar-${base}-third`], ["avatar-close", `avatar-${base}-close`]]) {
        if (!(await page.evaluate((n) => window.__shot(n), shot))) throw new Error(`avatar shot unavailable: ${shot} (?avatar=${base})`);
        await page.screenshot({ path: path.join(out, file + ".png") });
        console.log("shot", file);
      }
    });
  }
} catch (e) {
  console.error(e);
  code = 1;
} finally {
  await server?.close();
}
process.exit(code);
