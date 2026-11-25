// 用法：
//   node tools/patch.mjs <shot> <x> <y> [size=24]      打印 shots/<shot>.png 里一个方块的平均色与亮度标准差
//   node tools/patch.mjs <shot> --grid [size=24]       把整幅图切成方块，列出"单一表面"候选（sd 小的块）
//   node tools/patch.mjs <shot> --crop <x> <y> <w> <h> <out.png> [scale=4]   最近邻放大裁剪，用来看纸纹
// 读的是 npm run shots 产出的 PNG（先跑 shots）；亮度 = 0.2126R + 0.7152G + 0.0722B，和 stats / gate 一致。
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { ROOT } from "./lib/harness.mjs";

setTimeout(() => {
  console.error("tool timed out after 120 s");
  process.exit(2);
}, 120_000).unref();

const [shot, ...rest] = process.argv.slice(2);
if (!shot) {
  console.error("usage: node tools/patch.mjs <shot> <x> <y> [size] | --grid [size] | --crop x y w h out [scale]");
  process.exit(1);
}
const file = path.join(ROOT, "shots", shot + ".png");
if (!fs.existsSync(file)) {
  console.error("missing " + file + " (run npm run shots first)");
  process.exit(1);
}
const b64 = fs.readFileSync(file).toString("base64");
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  await page.setContent("<!doctype html><title>patch</title>");
  const out = await page.evaluate(
    async ({ b64, rest }) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bin], { type: "image/png" }));
      const w = bmp.width;
      const h = bmp.height;
      const cv = document.createElement("canvas");
      cv.width = w;
      cv.height = h;
      const ctx = cv.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      const d = ctx.getImageData(0, 0, w, h).data;
      const stat = (x0, y0, s) => {
        let r = 0, g = 0, b = 0, l = 0, l2 = 0;
        const n = s * s;
        for (let y = y0; y < y0 + s; y++)
          for (let x = x0; x < x0 + s; x++) {
            const i = (y * w + x) * 4;
            const L = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
            r += d[i]; g += d[i + 1]; b += d[i + 2]; l += L; l2 += L * L;
          }
        const m = l / n;
        return { x: x0, y: y0, r: r / n, g: g / n, b: b / n, luma: m, sd: Math.sqrt(Math.max(0, l2 / n - m * m)) };
      };
      if (rest[0] === "--grid") {
        const s = Number(rest[1] ?? 24);
        const rows = [];
        for (let y = 0; y + s <= h; y += s) for (let x = 0; x + s <= w; x += s) rows.push(stat(x, y, s));
        return { kind: "grid", w, h, rows };
      }
      if (rest[0] === "--crop") {
        const [x, y, cw, ch] = rest.slice(1, 5).map(Number);
        const scale = Number(rest[6] ?? 4);
        const o = document.createElement("canvas");
        o.width = cw * scale;
        o.height = ch * scale;
        const octx = o.getContext("2d");
        octx.imageSmoothingEnabled = false;
        octx.drawImage(cv, x, y, cw, ch, 0, 0, cw * scale, ch * scale);
        return { kind: "crop", data: o.toDataURL("image/png").split(",")[1] };
      }
      const [x, y, s] = [Number(rest[0]), Number(rest[1]), Number(rest[2] ?? 24)];
      return { kind: "patch", w, h, row: stat(x, y, s), s };
    },
    { b64, rest },
  );
  const f = (r) => `(${r.x},${r.y})  rgb(${r.r.toFixed(0)},${r.g.toFixed(0)},${r.b.toFixed(0)})  luma ${r.luma.toFixed(1)}  sd ${r.sd.toFixed(2)}`;
  if (out.kind === "crop") {
    fs.writeFileSync(path.resolve(ROOT, rest[5]), Buffer.from(out.data, "base64"));
    console.log("wrote " + rest[5]);
  } else if (out.kind === "grid") {
    // 只列出"大块平整区域"：自己和四邻都在 sd 区间内、亮度相近的块，便于挑样本
    const s = Number(rest[1] ?? 24);
    const cols = Math.floor(out.w / s);
    const at = (cx, cy) => out.rows[cy * cols + cx];
    for (const r of out.rows) {
      const cx = r.x / s, cy = r.y / s;
      const nb = [at(cx - 1, cy), at(cx + 1, cy), at(cx, cy - 1), at(cx, cy + 1)].filter(Boolean);
      if (r.sd < 9 && nb.length === 4 && nb.every((q) => q.sd < 9 && Math.abs(q.luma - r.luma) < 8)) console.log(f(r));
    }
  } else console.log(`${shot} ${out.s}px  ` + f(out.row));
} finally {
  await browser.close();
}
