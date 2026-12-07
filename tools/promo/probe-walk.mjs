// 调试：点茶水台 / 躺椅后玩家怎么走，并在到位后按候选机位截小图。node tools/promo/probe-walk.mjs <tea|lounger> <poses.json> <outDir>
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { startStaticServer } from "../serve-dist.mjs";
const [what, posesFile, outDir] = process.argv.slice(2);
const poses = posesFile ? JSON.parse(fs.readFileSync(posesFile, "utf8")) : {};
fs.mkdirSync(outDir ?? ".", { recursive: true });
const DT = 1000 / 30;
const s = await startStaticServer({ root: path.resolve("dist"), base: "/" });
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=default", "--enable-gpu", "--ignore-gpu-blocklist", "--force-color-profile=srgb"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 0.5, locale: "en-US" });
page.on("pageerror", (e) => console.log("ERR", e.message));
await page.clock.install({ time: new Date("2026-12-07T09:30:00") });
await page.goto(s.url + "?enter=1");
await page.evaluate(() => window.__ready);
await page.clock.pauseAt(new Date("2026-12-07T09:30:30"));
for (let i = 0; i < 60; i++) await page.clock.runFor(DT);
const cine = (p) => page.evaluate((p) => window.__cine({ pose: { pos: { x: p.pos[0], y: p.pos[1], z: p.pos[2] }, target: { x: p.target[0], y: p.target[1], z: p.target[2] } }, fov: p.fov ?? null, avatar: true }), p);
if (what === "tea") {
  await cine({ pos: [18.9, 1.5, 3.1], target: [16.55, 0.95, 0.55] });
  await page.clock.runFor(DT * 2);
  const c = await page.evaluate(() => window.__project([16.9, 0.55, 0.72]));
  console.log("proj", c, await page.evaluate((c) => window.__pickAt(c.x, c.y), c));
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.clock.runFor(DT);
  await page.mouse.up();
} else {
  await cine({ pos: [18.8, 2.4, 5.4], target: [16.9, 0.4, 8.3], fov: 60 });
  await page.clock.runFor(DT * 2);
  const c = await page.evaluate(() => window.__seatScreen("lounger-2"));
  await page.mouse.click(c.x, c.y);
}
for (let i = 0; i < 1500; i++) {
  await page.clock.runFor(DT);
  if (process.env.STOP && (await page.evaluate(() => window.__avatar().drinking))) { console.log("drinking at", i); for (let k = 0; k < Number(process.env.STOP); k++) await page.clock.runFor(DT); break; }
  if (i % 60 === 0) console.log(i, JSON.stringify(await page.evaluate(() => { const s = window.__state(); const a = window.__avatar(); return { ph: s.phase, x: +s.x.toFixed(2), z: +s.z.toFixed(2), clip: a.clip, drinking: a.drinking, cup: a.cup }; })));
}
for (const [name, p] of Object.entries(poses)) {
  await cine(p);
  await page.clock.runFor(DT);
  await page.screenshot({ path: path.join(outDir, name + ".png") });
}
await browser.close();
await s.close();
