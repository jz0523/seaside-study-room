// 用法：
//   node tools/patch.mjs <shot> <x> <y> [size=24]      打印 shots/<shot>.png 里一个方块的平均色与亮度标准差
//   node tools/patch.mjs <shot> --grid [size=24]       把整幅图切成方块，列出"单一表面"候选（sd 小的块）
//   node tools/patch.mjs <shot> --split <x> <y> [size=48]   平均色、总 sd、细 sd（减去 sigma=2 像素高斯模糊）、粗 sd（模糊后的方块）
//   node tools/patch.mjs <shot> --crop <x> <y> <w> <h> <out.png> [scale=4]   最近邻放大裁剪，用来看纸纹
// <shot> 可以是截图名，也可以是任意图片路径（png / webp / jpg，如 docs/reference/ref-2-window-counter.webp）。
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
const asPath = path.resolve(ROOT, shot);
const file = /\.(png|webp|jpe?g)$/i.test(shot) && fs.existsSync(asPath) ? asPath : path.join(ROOT, "shots", shot + ".png");
const mime = /\.webp$/i.test(file) ? "image/webp" : /\.jpe?g$/i.test(file) ? "image/jpeg" : "image/png";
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
    async ({ b64, rest, mime }) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bin], { type: mime }));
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
      if (rest[0] === "--split") {
        // 细 / 粗分离：sigma = 2 像素的高斯模糊（可分离，核半径 6），在图像边缘钳位
        const [x0, y0] = [Number(rest[1]), Number(rest[2])];
        const s = Number(rest[3] ?? 48);
        const R = 6;
        const k = [];
        let ks = 0;
        for (let i = -R; i <= R; i++) {
          const v = Math.exp(-(i * i) / 8);
          k.push(v);
          ks += v;
        }
        for (let i = 0; i < k.length; i++) k[i] /= ks;
        const E = s + 2 * R;
        const lum = new Float64Array(E * E);
        for (let j = 0; j < E; j++)
          for (let i = 0; i < E; i++) {
            const px = Math.min(w - 1, Math.max(0, x0 - R + i));
            const py = Math.min(h - 1, Math.max(0, y0 - R + j));
            const q = (py * w + px) * 4;
            lum[j * E + i] = 0.2126 * d[q] + 0.7152 * d[q + 1] + 0.0722 * d[q + 2];
          }
        const tmp = new Float64Array(E * E);
        const bl = new Float64Array(E * E);
        const cl = (v) => Math.min(E - 1, Math.max(0, v));
        for (let j = 0; j < E; j++)
          for (let i = 0; i < E; i++) {
            let a = 0;
            for (let t = -R; t <= R; t++) a += k[t + R] * lum[j * E + cl(i + t)];
            tmp[j * E + i] = a;
          }
        for (let j = 0; j < E; j++)
          for (let i = 0; i < E; i++) {
            let a = 0;
            for (let t = -R; t <= R; t++) a += k[t + R] * tmp[cl(j + t) * E + i];
            bl[j * E + i] = a;
          }
        let m = 0, m2 = 0, bm = 0, bm2 = 0, fm = 0, fm2 = 0;
        for (let j = R; j < R + s; j++)
          for (let i = R; i < R + s; i++) {
            const L = lum[j * E + i], B = bl[j * E + i], F = L - B;
            m += L; m2 += L * L; bm += B; bm2 += B * B; fm += F; fm2 += F * F;
          }
        const n = s * s;
        const sd = (a, a2) => Math.sqrt(Math.max(0, a2 / n - (a / n) * (a / n)));
        return { kind: "split", x: x0, y: y0, s, mean: m / n, sd: sd(m, m2), fine: sd(fm, fm2), coarse: sd(bm, bm2) };
      }
      const [x, y, s] = [Number(rest[0]), Number(rest[1]), Number(rest[2] ?? 24)];
      return { kind: "patch", w, h, row: stat(x, y, s), s };
    },
    { b64, rest, mime },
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
  } else if (out.kind === "split") {
    console.log(`${shot} ${out.s}px (${out.x},${out.y})  mean ${out.mean.toFixed(1)}  sd ${out.sd.toFixed(2)}  fine ${out.fine.toFixed(2)}  coarse ${out.coarse.toFixed(2)}`);
  } else console.log(`${shot} ${out.s}px  ` + f(out.row));
} finally {
  await browser.close();
}
