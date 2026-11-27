// 音频复制（M5 批次 A1）：把根目录的 bgm/、sound/、sfx/ 里的源文件复制到 public/assets/audio/（英文文件名），并写 manifest.json。
// 用法：npm run audio（predev / prebuild 也会跑它）。原始文件只读不动；public/assets/audio/ 不入库（.gitignore）。
// 文件没变（大小相同、修改时间相同：复制后把目标的修改时间设成源文件的）就跳过，所以 gate / e2e / shots 前的每次构建几乎不花时间。
// 源目录都不存在（别人克隆的仓库里没有这些文件）：打印一行提示，照常写一份空清单，退出码 0——游戏照样运行，只是没有声音。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public", "assets", "audio");

/** 音乐：源文件名 → 曲目 id（= 目标文件名去掉 .mp3）和中英标题。顺序就是编号。 */
const MUSIC = [
  { src: "FocusMusic1_Deep Focus Tide.mp3", id: "music-1-deep-focus-tide", zh: "专注之潮", en: "Deep Focus Tide" },
  { src: "FocusMusic2_Simple Tide.mp3", id: "music-2-simple-tide", zh: "浅浅的潮", en: "Simple Tide" },
  { src: "FocusMusic3_窗外的雨声.mp3", id: "music-3-rain-outside", zh: "窗外的雨声", en: "Rain Outside the Window" },
  { src: "FocusMusic4_Coastal Drone.mp3", id: "music-4-coastal-drone", zh: "海岸低吟", en: "Coastal Drone" },
  { src: "Library Afternoon.mp3", id: "music-5-library-afternoon", zh: "图书馆的午后", en: "Library Afternoon" },
  { src: "Seaside Morning Study.mp3", id: "music-6-seaside-morning-study", zh: "海边晨读", en: "Seaside Morning Study" },
  { src: "Tea Break.mp3", id: "music-7-tea-break", zh: "茶歇", en: "Tea Break" },
];
/** 环境音：源文件名 → 目标文件名。 */
const AMBIENCE = { waves: { src: "海浪.mp3", file: "ambience-waves.mp3" }, rain: { src: "下雨声-淅沥淅沥.mp3", file: "ambience-rain.mp3" } };
/** 一次性音效：sfx/<名字>.mp3 或 .ogg（名字见 src/audio/sfx.ts 的 SFX；这里不认名字，合法的文件名都复制，播放时只认表里有的）。 */
const SFX_NAME = /^[a-z][a-z0-9-]*\.(mp3|ogg)$/;

const t0 = performance.now();
let copied = 0;
let copiedBytes = 0;
let unchanged = 0;
const missing = [];

/** 复制一个文件（目标没有或和源不一样时）；返回目标是否存在。 */
function sync(src, dest) {
  let s;
  try {
    s = fs.statSync(src);
  } catch {
    missing.push(path.relative(ROOT, src));
    return fs.existsSync(dest);
  }
  try {
    const d = fs.statSync(dest);
    if (d.size === s.size && Math.abs(d.mtimeMs - s.mtimeMs) < 1000) {
      unchanged++;
      return true;
    }
  } catch {
    // 目标还没有
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  fs.utimesSync(dest, s.atime, s.mtime);
  copied++;
  copiedBytes += s.size;
  return true;
}

const dirs = { bgm: path.join(ROOT, "bgm"), sound: path.join(ROOT, "sound"), sfx: path.join(ROOT, "sfx") };
const have = Object.fromEntries(Object.entries(dirs).map(([k, d]) => [k, fs.existsSync(d) && fs.statSync(d).isDirectory()]));
fs.mkdirSync(OUT, { recursive: true });

const music = [];
for (const m of MUSIC) {
  const file = `${m.id}.mp3`;
  const dest = path.join(OUT, file);
  const ok = have.bgm ? sync(path.join(dirs.bgm, m.src), dest) : fs.existsSync(dest);
  if (ok) music.push({ id: m.id, file, title: { zh: m.zh, en: m.en } });
}
const ambience = {};
for (const [k, a] of Object.entries(AMBIENCE)) {
  const dest = path.join(OUT, a.file);
  const ok = have.sound ? sync(path.join(dirs.sound, a.src), dest) : fs.existsSync(dest);
  ambience[k] = ok ? a.file : null;
}
const sfx = {};
if (have.sfx) for (const f of fs.readdirSync(dirs.sfx)) if (SFX_NAME.test(f)) sync(path.join(dirs.sfx, f), path.join(OUT, "sfx", f));
const sfxOut = path.join(OUT, "sfx");
if (fs.existsSync(sfxOut)) for (const f of fs.readdirSync(sfxOut).sort()) if (SFX_NAME.test(f)) sfx[f.replace(/\.(mp3|ogg)$/, "")] ??= `sfx/${f}`;

const manifest = JSON.stringify({ version: 1, music, ambience, sfx }, null, 2) + "\n";
const manifestPath = path.join(OUT, "manifest.json");
let old = null;
try {
  old = fs.readFileSync(manifestPath, "utf8");
} catch {
  // 第一次
}
if (old !== manifest) fs.writeFileSync(manifestPath, manifest);

const ms = Math.round(performance.now() - t0);
const n = music.length + Object.values(ambience).filter(Boolean).length + Object.keys(sfx).length;
if (!have.bgm && !have.sound && !have.sfx && n === 0) {
  console.log("audio: no bgm/, sound/ or sfx/ folder: the game runs silently (see README, section Audio)");
} else {
  const parts = [`${music.length} music`, `${Object.values(ambience).filter(Boolean).length} ambience`, `${Object.keys(sfx).length} sfx`];
  const what = copied ? `copied ${copied} file(s), ${(copiedBytes / 1048576).toFixed(1)} MB, ${unchanged} unchanged` : `${unchanged} file(s) up to date`;
  console.log(`audio: ${parts.join(", ")} -> public/assets/audio (${what}, ${ms} ms)${missing.length ? `; missing: ${missing.join(", ")}` : ""}`);
}
