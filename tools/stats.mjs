// 用法：npm run stats [文件…]（默认 docs/reference/*.webp shots/*.png；通配符在这里自己展开）
// 把图片逐个画到 canvas 上读回像素，打印平均亮度、亮度标准差、平均 R−B、亮度 ≥ 253 / < 40 的像素百分比，
// 以及分块内亮度标准差的中位数（"表面有多不平"，8 像素和 24 像素两种块）。只打印，不判定：取景不同，整幅统计不能直接卡死。
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { ROOT } from "./lib/harness.mjs";

setTimeout(() => {
  console.error("tool timed out after 120 s");
  process.exit(2);
}, 120_000).unref();

/** 展开一个只在最后一段含 * 的路径（Windows 的 shell 不展开通配符）。 */
function expand(pattern) {
  const abs = path.resolve(ROOT, pattern);
  if (!abs.includes("*")) return fs.existsSync(abs) ? [abs] : [];
  const dir = path.dirname(abs);
  const esc = path.basename(abs).replace(/[.+^$()|{}]/g, (c) => "\\" + c);
  const re = new RegExp("^" + esc.replace(/\*/g, ".*") + "$");
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => re.test(n)).sort().map((n) => path.join(dir, n)) : [];
}

const args = process.argv.slice(2);
const files = (args.length ? args : ["docs/reference/*.webp", "shots/*.png"]).flatMap(expand);
if (!files.length) {
  console.error("stats: no input images found");
  process.exit(1);
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  await page.setContent("<!doctype html><title>stats</title>");
  const rows = [];
  for (const file of files) {
    const ext = path.extname(file).slice(1).toLowerCase();
    const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
    const b64 = fs.readFileSync(file).toString("base64");
    const r = await page.evaluate(
      async ({ b64, mime }) => {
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
        const L = new Float32Array(w * h);
        let sum = 0, sum2 = 0, rb = 0, over = 0, under = 0;
        for (let i = 0, p = 0; i < d.length; i += 4, p++) {
          const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
          L[p] = l;
          sum += l;
          sum2 += l * l;
          rb += d[i] - d[i + 2];
          if (l >= 253) over++;
          if (l < 40) under++;
        }
        const n = w * h;
        const mean = sum / n;
        const blockMedian = (bs) => {
          const sds = [];
          for (let by = 0; by + bs <= h; by += bs)
            for (let bx = 0; bx + bs <= w; bx += bs) {
              let s = 0, s2 = 0;
              for (let y = by; y < by + bs; y++)
                for (let x = bx; x < bx + bs; x++) {
                  const v = L[y * w + x];
                  s += v;
                  s2 += v * v;
                }
              const m = s / (bs * bs);
              sds.push(Math.sqrt(Math.max(0, s2 / (bs * bs) - m * m)));
            }
          sds.sort((a, b) => a - b);
          return sds[Math.floor(sds.length / 2)] ?? 0;
        };
        return { w, h, mean, sd: Math.sqrt(Math.max(0, sum2 / n - mean * mean)), rb: rb / n, over: (over / n) * 100, under: (under / n) * 100, blk8: blockMedian(8), blk24: blockMedian(24) };
      },
      { b64, mime },
    );
    rows.push({ name: path.relative(ROOT, file).split(path.sep).join("/"), ...r });
  }
  const pad = Math.max(...rows.map((r) => r.name.length));
  console.log(`${"image".padEnd(pad)}  ${"size".padStart(9)}  ${"mean".padStart(6)}  ${"sd".padStart(5)}  ${"R-B".padStart(5)}  ${">=253%".padStart(7)}  ${"<40%".padStart(6)}  ${"blk8".padStart(5)}  ${"blk24".padStart(5)}`);
  for (const r of rows)
    console.log(
      `${r.name.padEnd(pad)}  ${`${r.w}x${r.h}`.padStart(9)}  ${r.mean.toFixed(1).padStart(6)}  ${r.sd.toFixed(1).padStart(5)}  ${((r.rb >= 0 ? "+" : "") + r.rb.toFixed(1)).padStart(5)}  ${r.over.toFixed(2).padStart(7)}  ${r.under.toFixed(2).padStart(6)}  ${r.blk8.toFixed(1).padStart(5)}  ${r.blk24.toFixed(1).padStart(5)}`,
    );
} finally {
  await browser.close();
}
