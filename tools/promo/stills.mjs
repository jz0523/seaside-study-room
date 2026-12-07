// 宣传片选机位：node tools/promo/stills.mjs <poses.json> <outDir>  → 每个机位一张 640×360 小图
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { startStaticServer } from "../serve-dist.mjs";
const [posesFile, outDir] = process.argv.slice(2);
const poses = JSON.parse(fs.readFileSync(posesFile, "utf8"));
fs.mkdirSync(outDir, { recursive: true });
const s = await startStaticServer({ root: path.resolve("dist"), base: "/" });
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=default", "--enable-gpu", "--ignore-gpu-blocklist", "--force-color-profile=srgb"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 0.5, locale: "en-US" });
page.on("pageerror", (e) => console.log("ERR", e.message));
await page.clock.install({ time: new Date("2026-12-07T09:30:00") });
await page.goto(s.url + "?enter=1");
await page.evaluate(() => window.__ready);
await page.clock.pauseAt(new Date("2026-12-07T09:31:00"));
await page.addStyleTag({ content: "#ui{display:none!important}" });
for (let i = 0; i < 30; i++) await page.clock.runFor(1000 / 30);
for (const [name, p] of Object.entries(poses)) {
  await page.evaluate((p) => window.__cine({ pose: { pos: { x: p.pos[0], y: p.pos[1], z: p.pos[2] }, target: { x: p.target[0], y: p.target[1], z: p.target[2] } }, fov: p.fov ?? null, avatar: p.avatar ?? null }), p);
  await page.clock.runFor(1000 / 15);
  await page.screenshot({ path: path.join(outDir, name + ".png") });
}
await browser.close();
await s.close();
