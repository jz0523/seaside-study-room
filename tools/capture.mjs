// 用法：npm run shots（会先构建）
// 把每个固定机位截成 shots/<name>.png，外加灯光参考场景 shots/ref.png。
import fs from "node:fs";
import path from "node:path";
import { ROOT, serveDist, withPage } from "./lib/harness.mjs";

setTimeout(() => {
  console.error("tool timed out after 120 s");
  process.exit(2);
}, 120_000).unref();

const SHOTS = ["library-overview", "seated-window", "seated-longtable", "seated-sofa", "seated-lounger", "reading-corner", "lounge-window", "terrace", "wall", "third-person"];
const out = path.join(ROOT, "shots");
fs.mkdirSync(out, { recursive: true });

let code = 0;
let server;
try {
  server = await serveDist();
  await withPage(server.url + "/", async ({ page, gpu }) => {
    console.log("GPU:", gpu);
    if (/swiftshader|llvmpipe|software/i.test(gpu)) console.warn("WARNING: software rendering; shots are still valid but slow");
    for (const name of SHOTS) {
      if (!(await page.evaluate((n) => window.__shot(n), name))) throw new Error("unknown shot: " + name);
      await page.screenshot({ path: path.join(out, name + ".png") });
      console.log("shot", name);
    }
  });
  await withPage(server.url + "/?ref=1", async ({ page }) => {
    if (!(await page.evaluate(() => window.__shot("ref")))) throw new Error("ref shot unavailable");
    await page.screenshot({ path: path.join(out, "ref.png") });
    console.log("shot ref");
  });
} catch (e) {
  console.error(e);
  code = 1;
} finally {
  await server?.close();
}
process.exit(code);
