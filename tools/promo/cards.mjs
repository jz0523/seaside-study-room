// 宣传片结尾的拼贴卡片和片尾字幕：HTML 渲染成 1920×1080 的 PNG。node tools/promo/cards.mjs <outDir>
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const [outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const shot = (f) => "data:image/jpeg;base64," + fs.readFileSync(path.join("docs/screenshots", f)).toString("base64");
const font = (w) => "data:font/woff2;base64," + fs.readFileSync(`node_modules/@fontsource/nunito/files/nunito-latin-${w}-normal.woff2`).toString("base64");

const BASE = `
@font-face{font-family:Nunito;font-weight:600;src:url(${font(600)}) format("woff2")}
@font-face{font-family:Nunito;font-weight:700;src:url(${font(700)}) format("woff2")}
*{box-sizing:border-box;margin:0}
html,body{width:1920px;height:1080px;overflow:hidden}
body{font-family:Nunito,"Segoe UI","Microsoft YaHei","Yu Gothic UI","Malgun Gothic",sans-serif;color:#5a3a22;
  background:radial-gradient(ellipse at 50% 40%,#fdf6ea 0%,#f4e5cc 70%,#ecd8b8 100%)}
.cap{position:absolute;left:50%;bottom:72px;transform:translateX(-50%);white-space:nowrap;padding:20px 46px 22px;border-radius:999px;
  background:rgba(255,249,238,.96);font-size:50px;font-weight:700;box-shadow:0 12px 44px rgba(92,48,12,.22),0 0 0 2px rgba(92,48,12,.16)}
.frame{position:absolute;border-radius:30px;overflow:hidden;box-shadow:0 26px 70px rgba(92,48,12,.28),0 0 0 3px rgba(255,250,240,.9)}
.frame img{display:block;width:100%;height:100%;object-fit:cover}
.phone{position:absolute;border-radius:54px;padding:16px;background:#3b2a1c;box-shadow:0 30px 70px rgba(60,30,8,.35)}
.phone img{display:block;border-radius:40px;width:100%;height:100%;object-fit:cover}
`;

const CARDS = {
  "m-avatars": `<div class="frame" style="left:150px;top:70px;width:1620px;height:820px"><img src="${shot("avatars.jpg")}" style="object-position:50% 45%"></div>
    <div class="cap">Dress up your little scholar</div>`,
  "m-profile": `<div class="frame" style="left:170px;top:50px;width:1580px;height:889px"><img src="${shot("profile.jpg")}"></div>
    <div class="cap">Streaks, a study calendar &amp; your records</div>`,
  "m-phone": `<div class="phone" style="left:270px;top:110px;width:330px;height:700px"><img src="${shot("phone-spawn.jpg")}"></div>
    <div class="phone" style="left:650px;top:70px;width:330px;height:700px;transform:rotate(2deg)"><img src="${shot("phone-window.jpg")}"></div>
    <div class="phone" style="left:1050px;top:250px;width:760px;height:370px;transform:rotate(-1.5deg)"><img src="${shot("phone-landscape.jpg")}"></div>
    <div class="cap">Plays on your phone too</div>`,
  "m-langs": `<div class="frame" style="left:120px;top:150px;width:900px;height:506px;transform:rotate(-4deg)"><img src="${shot("settings-ja.jpg")}"></div>
    <div class="frame" style="left:900px;top:120px;width:900px;height:506px;transform:rotate(3.5deg)"><img src="${shot("profile-zht.jpg")}"></div>
    <div class="frame" style="left:510px;top:300px;width:900px;height:506px;transform:rotate(-0.5deg)"><img src="${shot("return-seat-ko.jpg")}"></div>
    <div class="cap">简体中文 · 繁體中文 · 日本語 · 한국어 · English</div>`,
  // 片尾：叠在封面图上（透明背景）
  end: `<style>body{background:transparent}</style>
    <div style="position:absolute;left:0;right:0;bottom:0;height:420px;background:linear-gradient(to bottom,rgba(250,240,222,0),rgba(250,240,222,.88) 55%,rgba(250,240,222,.96))"></div>
    <div style="position:absolute;left:0;right:0;bottom:150px;text-align:center;font-size:60px;font-weight:700;color:#4a2f1a">Free &amp; open source · play it in your browser</div>
    <div style="position:absolute;left:0;right:0;bottom:78px;text-align:center;font-size:40px;font-weight:600;color:#2f6f74">github.com/jz0523/seaside-study-room</div>`,
};

const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
for (const [name, html] of Object.entries(CARDS)) {
  await page.setContent(`<!doctype html><html><head><style>${BASE}</style></head><body>${html}</body></html>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(outDir, name + ".png"), omitBackground: name === "end" });
}
await browser.close();
