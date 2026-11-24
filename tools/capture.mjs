// 用法：npm run build && npm run shots
// 把每个固定机位截成 shots/<name>.png，外加灯光参考场景 shots/ref.png。
import fs from "node:fs";
import path from "node:path";
import { openPage, serveDist } from "./lib/harness.mjs";

const SHOTS = ["library-overview", "seated-window", "seated-longtable", "reading-corner", "lounge-window", "terrace", "wall", "third-person"];
const out = path.resolve("shots");
fs.mkdirSync(out, { recursive: true });

const server = await serveDist();
let code = 0;
try {
  const main = await openPage(server.url + "/");
  console.log("GPU:", main.gpu);
  if (/swiftshader/i.test(main.gpu)) console.warn("WARNING: software rendering; shots are still valid but slow");
  for (const name of SHOTS) {
    const ok = await main.page.evaluate((n) => window.__shot(n), name);
    if (!ok) throw new Error("unknown shot: " + name);
    await main.page.screenshot({ path: path.join(out, name + ".png") });
    console.log("shot", name);
  }
  if (main.errors.length) throw new Error("page reported errors:\n" + main.errors.join("\n"));
  await main.browser.close();

  const ref = await openPage(server.url + "/?ref=1");
  if (!(await ref.page.evaluate(() => window.__shot("ref")))) throw new Error("ref shot unavailable");
  await ref.page.screenshot({ path: path.join(out, "ref.png") });
  console.log("shot ref");
  if (ref.errors.length) throw new Error("ref page reported errors:\n" + ref.errors.join("\n"));
  await ref.browser.close();
} catch (e) {
  console.error(e);
  code = 1;
}
await server.close();
process.exit(code);
