// 宣传片剪辑：把 record.mjs 录的帧序列和 cards.mjs 的卡片剪成一支给 X 用的 MP4（1920×1080、30 fps、H.264 + AAC）。
// node tools/promo/edit.mjs <recDir> <cardsDir> <out.mp4>
// 转场的中点对齐音乐的拍子（Seaside Morning Study：约 69.8 BPM，第一拍在 0.72 s；用 onset 自相关量的）。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [recDir, cardsDir, out] = process.argv.slice(2);
const FPS = 30;
const BEAT = 60 / 69.8;
const FIRST_BEAT = 0.72;
const XF = 0.5; // 镜头之间的交叉淡化（秒）
const MUSIC = "bgm/Seaside Morning Study.mp3";
const WAVES = "sound/海浪.mp3";

const count = (seg) => fs.readdirSync(path.join(recDir, seg)).filter((f) => f.endsWith(".jpg")).length;
/** 不晚于 t 的最后一拍。 */
const beatAtOrBefore = (t) => FIRST_BEAT + Math.floor((t - FIRST_BEAT) / BEAT) * BEAT;

// 镜头顺序。kind: rec = 录的帧，card = 静态卡片（缓慢推近）。xf = 进入下一个镜头的转场。
const SHOTS = [
  { name: "open", kind: "rec", xf: "fade" },
  { name: "beach", kind: "rec", xf: "fade" },
  { name: "library", kind: "rec", xf: "fade" },
  { name: "play", kind: "rec", xf: "fade" },
  { name: "tea", kind: "rec", xf: "fade" },
  { name: "lounger", kind: "rec", xf: "fade" },
  { name: "m-avatars", kind: "card", beats: 2.5, xf: "smoothleft" },
  { name: "m-profile", kind: "card", beats: 2.5, xf: "smoothleft" },
  { name: "m-phone", kind: "card", beats: 2.5, xf: "smoothleft" },
  { name: "m-langs", kind: "card", beats: 2.5, xf: "fade" },
  { name: "end", kind: "end", beats: 6 },
];

// ── 时间线：每个转场的中点落在拍子上 ──
let t = 0; // 当前镜头在成片里的起点
const plan = [];
for (let i = 0; i < SHOTS.length; i++) {
  const s = SHOTS[i];
  const avail = s.kind === "rec" ? count(s.name) / FPS : s.beats * BEAT + XF;
  let used;
  if (i === SHOTS.length - 1) used = avail;
  else {
    const mid = beatAtOrBefore(t + avail - XF / 2);
    used = mid + XF / 2 - t;
  }
  plan.push({ ...s, start: t, dur: used });
  t += used - (i === SHOTS.length - 1 ? 0 : XF);
}
const total = t;
for (const p of plan) console.log(`${p.name.padEnd(10)} ${p.start.toFixed(2).padStart(6)} s  +${p.dur.toFixed(2)} s`);
console.log(`total ${total.toFixed(2)} s`);

// ── ffmpeg ──
const args = ["-y", "-v", "error", "-stats"];
const filters = [];
plan.forEach((p, i) => {
  const frames = Math.round(p.dur * FPS);
  if (p.kind === "rec") {
    args.push("-framerate", String(FPS), "-i", path.join(recDir, p.name, "%05d.jpg"));
    filters.push(`[${i}:v]trim=end_frame=${frames},setpts=PTS-STARTPTS,format=yuv420p,setsar=1[v${i}]`);
  } else {
    const img = p.kind === "end" ? "docs/cover.jpg" : path.join(cardsDir, p.name + ".png");
    args.push("-loop", "1", "-framerate", String(FPS), "-t", (frames / FPS).toFixed(3), "-i", img);
    // 先放大到 4K 再 zoompan（避免推近时的整数抖动），推近 4%（片尾 6%）
    const zoom = p.kind === "end" ? 0.06 : 0.04;
    filters.push(
      `[${i}:v]scale=3840:2160,zoompan=z='1+${zoom}*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=1920x1080:fps=${FPS},trim=end_frame=${frames},setpts=PTS-STARTPTS,format=yuv420p,setsar=1[z${i}]`,
    );
    if (p.kind === "end") {
      args.push("-loop", "1", "-framerate", String(FPS), "-t", (frames / FPS).toFixed(3), "-i", path.join(cardsDir, "end.png"));
      const o = plan.length; // 片尾字幕层的输入序号
      filters.push(`[${o}:v]format=rgba,fade=in:st=${(BEAT * 1).toFixed(2)}:d=0.8:alpha=1,setpts=PTS-STARTPTS[eo]`);
      filters.push(`[z${i}][eo]overlay=0:0:shortest=1,format=yuv420p[v${i}]`);
    } else filters.push(`[z${i}]null[v${i}]`);
  }
});
let prev = "v0";
for (let i = 1; i < plan.length; i++) {
  const offset = plan[i].start;
  const lbl = i === plan.length - 1 ? "vout" : `x${i}`;
  filters.push(`[${prev}][v${i}]xfade=transition=${plan[i - 1].xf}:duration=${XF}:offset=${offset.toFixed(3)}[${lbl}]`);
  prev = lbl;
}

// 音频：音乐从头开始（0.4 s 起有声），结尾 3 s 淡出；海浪按镜头起落（海景、海滩、躺椅大声，室内小声，拼贴最小）
const ai = plan.length + 1;
args.push("-i", MUSIC, "-stream_loop", "-1", "-i", WAVES);
const at = (name) => plan.find((p) => p.name === name).start;
const keys = [
  [0, 0.5],
  [at("beach") + 0.3, 0.6],
  [at("library") + 0.3, 0.2],
  [at("lounger"), 0.2],
  [at("lounger") + 0.6, 0.5],
  [at("m-avatars") + 0.3, 0.1],
  [at("end"), 0.1],
  [at("end") + 1.0, 0.3],
  [total, 0.3],
];
let expr = String(keys[keys.length - 1][1]);
for (let k = keys.length - 2; k >= 0; k--) {
  const [t0, v0] = keys[k];
  const [t1, v1] = keys[k + 1];
  expr = `if(lt(t,${t1.toFixed(3)}),${v0}+(${v1}-${v0})*(t-${t0.toFixed(3)})/${Math.max(0.001, t1 - t0).toFixed(3)},${expr})`;
}
filters.push(`[${ai}:a]atrim=0:${total.toFixed(3)},afade=in:d=0.3,afade=out:st=${(total - 3).toFixed(3)}:d=3,volume=0.9[mus]`);
filters.push(`[${ai + 1}:a]atrim=0:${total.toFixed(3)},volume='${expr}':eval=frame,afade=out:st=${(total - 3).toFixed(3)}:d=3[wav]`);
filters.push(`[mus][wav]amix=inputs=2:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]`);

args.push("-filter_complex", filters.join(";\n"), "-map", "[vout]", "-map", "[aout]");
args.push("-t", total.toFixed(3), "-r", String(FPS));
args.push("-c:v", "libx264", "-preset", "slow", "-crf", "19", "-profile:v", "high", "-pix_fmt", "yuv420p", "-g", "60");
args.push("-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out);
const r = spawnSync("ffmpeg", args, { stdio: "inherit" });
process.exit(r.status ?? 1);
