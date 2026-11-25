import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { STILL_T } from "./clock";
import { RENDER_ORDER } from "./renderOrder";
import { FLAT } from "./palette";
import { LAYOUT, SHORE } from "../layout";
import { shotPose } from "../app/shots";
import { rayThroughFrame } from "../app/probes";
import { SEA_FAR, SEA_GAP_CENTER_DEG, SEA_LEVEL, SEA_PX_DEG, beachHeight, washAt } from "./shore";
import {
  CLOUD_ASPECT,
  CLOUD_ATLAS,
  CLOUD_BASE_FADE,
  CLOUD_BASE_FADE_TO,
  CLOUD_BASE_SWELL,
  CLOUD_BASE_Y,
  CLOUD_BOTTOM_WAVE,
  CLOUD_EDGE_NOISE,
  CLOUD_ISLAND_MIN,
  CLOUD_FIELD,
  CLOUD_FRAG,
  CLOUD_MAX_ELEVATION,
  CLOUD_MIN_ELEVATION,
  CLOUD_SEED,
  CLOUD_SHADE_PEAK,
  CLOUD_SHAPES,
  CLOUD_SHRED_ALPHA,
  SHADE_FIT,
  shadeMargin,
  CLOUD_SWELL_CENTER,
  CLOUD_TEX,
  CLOUD_VERT,
  CLOUD_EYE_Y,
  LARGE_SHAPES,
  SAND_FRAG,
  SEA_FAR_GLSL,
  SEA_FRAG,
  SPARK_AZ,
  SKY_FRAG,
  TOWER_SHAPE,
  cloudAt,
  cloudAtlasPixels,
  cloudFloor,
  cloudGeometry,
  cloudLayout,
  cloudPixels,
  cloudShape,
  cloudSwell,
  createOutdoor,
  sandGeometry,
} from "./outdoor";

describe("clouds", () => {
  const spawn = { x: LAYOUT.spawn.pos.x, y: CLOUD_EYE_Y, z: LAYOUT.spawn.pos.z };
  /** 云平底中心从出生点附近（眼高 1.2 m）看的仰角（度）。 */
  const baseElevation = (c: ReturnType<typeof cloudLayout>[number], t: number) => {
    const d = Math.hypot(cloudAt(c, t) - spawn.x, c.z - spawn.z);
    return (Math.atan2(c.y - spawn.y, d) * 180) / Math.PI;
  };
  const SEEDS = [7, 8, 99, CLOUD_SEED];

  it("lays out the same clouds for the same seed, and the layout is sorted far to near (the merged mesh draws far clouds first)", () => {
    expect(cloudLayout(7)).toEqual(cloudLayout(7));
    expect(cloudLayout(7)).not.toEqual(cloudLayout(8));
    for (const seed of SEEDS) {
      const zs = cloudLayout(seed).map((c) => c.z);
      expect(zs).toEqual([...zs].sort((a, b) => b - a));
    }
  });
  it("is 3 loose groups of 3–4 clouds, ONE towering cumulus and a few loners — 14 clouds", () => {
    for (const seed of SEEDS) {
      const all = cloudLayout(seed);
      expect(all).toHaveLength(CLOUD_FIELD.count);
      expect(all.filter((c) => c.kind === "tower")).toHaveLength(1);
      expect(all.find((c) => c.kind === "tower")!.shape).toBe(TOWER_SHAPE);
      const groups = [0, 1, 2].map((g) => all.filter((c) => c.group === g));
      for (const g of groups) {
        expect(g.length).toBeGreaterThanOrEqual(3);
        expect(g.length).toBeLessThanOrEqual(4);
        // 松散的一群：STILL_T 时 x 跨度不超过 200 m，漂速相差不超过 0.05（会一起走）
        const xs = g.map((c) => cloudAt(c, STILL_T));
        expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(200);
        expect(Math.max(...g.map((c) => c.speed)) - Math.min(...g.map((c) => c.speed))).toBeLessThanOrEqual(0.05);
      }
      const loners = all.filter((c) => c.group === -1 && c.kind !== "tower");
      expect(loners.length).toBeGreaterThanOrEqual(2);
      expect(loners.length).toBeLessThanOrEqual(3);
      for (const c of all) {
        expect(c.speed).toBeGreaterThanOrEqual(0.15);
        expect(c.speed).toBeLessThanOrEqual(0.6);
        expect(c.x).toBeGreaterThanOrEqual(CLOUD_FIELD.xMin);
        expect(c.x).toBeLessThan(CLOUD_FIELD.xMax);
      }
    }
  });
  it("the towering cumulus is about 2.5 times the height of a normal large cloud (measured in metres of drawn cloud)", () => {
    const height = (c: { width: number; shape: number }) => {
      const sh = cloudShape(c.shape);
      return c.width * (sh.top - sh.base);
    };
    for (const seed of SEEDS) {
      const all = cloudLayout(seed);
      const t = all.find((c) => c.kind === "tower")!;
      const larges = all.filter((c) => c.kind === "large" && c.width >= 90);
      expect(larges.length).toBeGreaterThanOrEqual(3);
      const mean = larges.reduce((a, c) => a + height(c), 0) / larges.length;
      expect(height(t) / mean).toBeGreaterThan(2.2);
      expect(height(t) / mean).toBeLessThan(3.2);
    }
  });
  it("elevations seen from the spawn point (at the still time) spread over 2°–25°, no more than two clouds within ±1° of each other, none below 2°", () => {
    for (const seed of SEEDS) {
      const e = cloudLayout(seed).map((c) => baseElevation(c, STILL_T));
      for (const v of e) {
        expect(v).toBeGreaterThanOrEqual(CLOUD_MIN_ELEVATION);
        expect(v).toBeLessThanOrEqual(CLOUD_MAX_ELEVATION + 0.5);
      }
      expect(Math.min(...e)).toBeLessThan(4.5);
      expect(Math.max(...e)).toBeGreaterThan(20);
      for (const v of e) expect(e.filter((w) => Math.abs(w - v) <= 1).length, `seed ${seed} elevation ${v.toFixed(2)}`).toBeLessThanOrEqual(2);
      // 不是两排：把仰角排序，相邻的差都不小于 0.5°，而且最大的空档不超过 3°（均匀铺开，没有整段断层）
      const sorted = [...e].sort((a, b) => a - b);
      for (let i = 1; i < sorted.length; i++) {
        expect(sorted[i]! - sorted[i - 1]!).toBeGreaterThanOrEqual(0.5);
        expect(sorted[i]! - sorted[i - 1]!).toBeLessThanOrEqual(3);
      }
    }
  });
  it("no cloud's base is ever below 2° elevation seen from the spawn point, over the whole drift (the horizon is never touched)", () => {
    for (const seed of SEEDS) {
      for (const c of cloudLayout(seed)) {
        for (let t = 0; t < 4000; t += 37) expect(baseElevation(c, t), `seed ${seed} t ${t}`).toBeGreaterThanOrEqual(CLOUD_MIN_ELEVATION);
      }
    }
  });
  it("uses at least 6 distinct shapes, and no two neighbouring clouds of a class share one", () => {
    for (const seed of SEEDS) {
      const all = cloudLayout(seed);
      expect(new Set(all.map((c) => c.shape)).size).toBeGreaterThanOrEqual(6);
      for (const kind of ["large", "small"] as const) {
        const sorted = all.filter((c) => c.kind === kind).sort((a, b) => cloudAt(a, STILL_T) - cloudAt(b, STILL_T));
        for (let i = 1; i < sorted.length; i++) expect(sorted[i]!.shape).not.toBe(sorted[i - 1]!.shape);
        for (const c of sorted) expect(c.shape < LARGE_SHAPES).toBe(kind === "large");
      }
    }
  });
  it("drifts east and wraps inside the field", () => {
    const c = cloudLayout(7)[0]!;
    const span = CLOUD_FIELD.xMax - CLOUD_FIELD.xMin;
    for (const t of [0, 100, 10_000]) {
      const x = cloudAt(c, t);
      expect(x).toBeGreaterThanOrEqual(CLOUD_FIELD.xMin);
      expect(x).toBeLessThan(CLOUD_FIELD.xMax);
    }
    expect(cloudAt(c, 10)).toBeCloseTo(((c.x - CLOUD_FIELD.xMin + 10 * c.speed) % span) + CLOUD_FIELD.xMin, 6);
  });
  it("at least a third of the sky seen through the library's sea windows from the long-table seat is free of cloud (at the still time)", () => {
    const pose = shotPose("seated-longtable", LAYOUT, null as never);
    const south = LAYOUT.walls.find((w) => w.id === "lib-s")!;
    const clouds = cloudLayout(CLOUD_SEED);
    const { w, h } = CLOUD_TEX;
    let sky = 0;
    let covered = 0;
    for (let iy = 0; iy < 90; iy++)
      for (let ix = 0; ix < 160; ix++) {
        const { origin, dir } = rayThroughFrame(pose, ((ix + 0.5) / 160) * 2 - 1, 1 - ((iy + 0.5) / 90) * 2);
        if (dir.y <= 0.002 || dir.z <= 0) continue;
        const k = (south.at - origin.z) / dir.z;
        const wx = origin.x + dir.x * k;
        const wy = origin.y + dir.y * k;
        if (!south.openings.some((o) => o.kind === "window" && wx > o.from && wx < o.to && wy > o.sill && wy < o.head)) continue;
        sky++;
        for (const c of clouds) {
          const kk = (c.z - origin.z) / dir.z;
          const X = origin.x + dir.x * kk;
          const Y = origin.y + dir.y * kk;
          const u = (c.width / 2 - (X - cloudAt(c, STILL_T))) / c.width;
          const v = (Y - (c.y - CLOUD_BASE_Y * c.width)) / (c.width * CLOUD_ASPECT);
          if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
          if (cloudPixels(c.shape)[(Math.floor(v * h) * w + Math.floor(u * w)) * 4 + 3]! >= 128) {
            covered++;
            break;
          }
        }
      }
    expect(sky).toBeGreaterThan(2000);
    expect(1 - covered / sky).toBeGreaterThanOrEqual(1 / 3);
  });
});

describe("cloud shapes", () => {
  const mask = (s: number) => {
    const { w, h } = CLOUD_TEX;
    const px = cloudPixels(s);
    return { w, h, a: (i: number, j: number) => px[(j * w + i) * 4 + 3]! >= 128, px };
  };
  // 每列最低 / 最高的不透明行（没有云的列是 −1）
  const columns = (s: number) => {
    const { w, h, a } = mask(s);
    const top = new Int32Array(w).fill(-1);
    const bot = new Int32Array(w).fill(-1);
    for (let i = 0; i < w; i++)
      for (let j = 0; j < h; j++)
        if (a(i, j)) {
          if (bot[i]! < 0) bot[i] = j;
          top[i] = j;
        }
    return { top, bot };
  };
  for (let s = 0; s < CLOUD_SHAPES; s++) {
    const tower = s === TOWER_SHAPE;
    it(`shape ${s}: ${tower ? "a stack of lobes in 3 tiers" : "5–7 lobes of clearly different sizes that overlap"}, with small bumps on top, no wisps, and the base derived from the bottom row`, () => {
      const sh = cloudShape(s);
      expect(sh).not.toHaveProperty("wisps");
      expect(sh.bumps.length).toBeGreaterThanOrEqual(3);
      const rs = sh.blobs.map((b) => b.r);
      expect(Math.max(...rs) / Math.min(...rs)).toBeGreaterThanOrEqual(1.5);
      if (!tower) {
        expect(sh.blobs.length).toBeGreaterThanOrEqual(5);
        expect(sh.blobs.length).toBeLessThanOrEqual(7);
        expect(sh.ground).toBe(sh.blobs.length);
        for (let i = 1; i < sh.blobs.length; i++) {
          const a = sh.blobs[i - 1]!;
          const b = sh.blobs[i]!;
          // 圆心在 x 方向上的步进 ≤ 1.3 个（较小的）半径（一定叠住）；归一化是整体缩放，比值不变
          expect(b.cx - a.cx).toBeLessThanOrEqual(1.3 * Math.min(a.r, b.r) + 1e-9);
          expect(b.cx - a.cx).toBeLessThan(a.r + b.r);
          expect(b.cx).toBeGreaterThan(a.cx);
        }
      } else {
        expect(sh.ground).toBe(4);
        expect(sh.blobs.length).toBe(9);
      }
      const g = sh.blobs.slice(0, sh.ground);
      expect(sh.base).toBeCloseTo(Math.max(...g.map((b) => b.cy - b.r)), 12);
      expect(sh.base).toBeCloseTo(CLOUD_BASE_Y, 9);
      expect(sh.rect.y0).toBeCloseTo(sh.base, 12);
      expect(sh.rect.y1).toBeCloseTo(Math.min(...g.map((b) => b.cy)), 12);
      expect(sh.rect.x0).toBeCloseTo(Math.min(...g.map((b) => b.cx)), 12);
      expect(sh.rect.x1).toBeCloseTo(Math.max(...g.map((b) => b.cx)), 12);
      expect(sh.rect.y1).toBeGreaterThan(sh.rect.y0);
      for (const b of [...sh.blobs, ...sh.bumps]) {
        expect(b.cx - b.r).toBeGreaterThan(0.02);
        expect(b.cx + b.r).toBeLessThan(0.98);
      }
      expect(sh.top).toBeLessThan(CLOUD_ASPECT - 0.03);
    });
    it(`shape ${s}: the atlas cell has a transparent border, an opaque body, and R holds a continuous shade amount (not a tone index)`, () => {
      const { w, h, a, px } = mask(s);
      expect(px.length).toBe(w * h * 4);
      for (let i = 0; i < w; i++) {
        expect(a(i, 0)).toBe(false);
        expect(a(i, h - 1)).toBe(false);
      }
      for (let j = 0; j < h; j++) {
        expect(a(0, j)).toBe(false);
        expect(a(w - 1, j)).toBe(false);
      }
      let opaque = 0;
      const levels = new Set<number>();
      for (let k = 0; k < px.length; k += 4) {
        expect(px[k + 2]).toBe(px[k]); // B 同 R；G 是云身里蓝灰色块的浓度（见下面的色块测试），数据通道，不带颜色
        expect(px[k + 1]).toBeLessThanOrEqual(Math.round(CLOUD_SHADE_PEAK * 255));
        if (px[k + 3]! >= 128) {
          opaque++;
          levels.add(px[k]!);
        }
      }
      expect(opaque / (w * h)).toBeGreaterThan(tower ? 0.06 : 0.12);
      expect(opaque / (w * h)).toBeLessThan(0.7);
      expect(levels.size, "distinct shade levels inside the cloud (a gradient, not 3 tones)").toBeGreaterThan(60);
    });
    it(`shape ${s}: tone by height — the upper 45 % of the body is warm white, cool white only lower down, blue-grey only in the bottom ~17 %`, () => {
      const { w, h, a, px } = mask(s);
      const { top, bot } = columns(s);
      // 每个不透明像素在"本列从云底到云顶"里的相对高度 hh
      const stat = { upper: [0, 0], mid: [0, 0], shadeAll: 0, shadeLow: 0, opaque: 0, warmExact: 0 };
      for (let i = 0; i < w; i++) {
        if (bot[i]! < 0) continue;
        const colH = top[i]! - bot[i]! + 1;
        if (colH < 20) continue; // 两端的尖
        for (let j = bot[i]!; j <= top[i]!; j++) {
          if (!a(i, j)) continue;
          const hh = (j + 0.5 - bot[i]!) / colH;
          const amount = px[(j * w + i) * 4]! / 255;
          stat.opaque++;
          if (amount === 0) stat.warmExact++;
          if (hh > 0.55) {
            stat.upper[0]!++;
            if (amount > 0.2) stat.upper[1]!++;
          } else if (hh < 0.25) {
            stat.mid[0]!++;
            if (amount > 0.3) stat.mid[1]!++;
          }
          if (amount > 0.75) {
            stat.shadeAll++;
            if (hh < 0.2) stat.shadeLow++;
          }
        }
      }
      expect(stat.upper[1]! / stat.upper[0]!, "share of the upper 45 % that is not essentially warm white").toBeLessThan(0.12);
      expect(stat.mid[1]! / stat.mid[0]!, "share of the bottom quarter that is cooler than warm").toBeGreaterThan(0.6);
      expect(stat.shadeAll, "blue-grey exists").toBeGreaterThan(0);
      expect(stat.shadeLow / stat.shadeAll, "blue-grey texels in the bottom 20 % of their column").toBeGreaterThan(0.95);
      expect(stat.warmExact / stat.opaque, "texels whose shade amount is exactly 0 (uPaint = 0 shows exactly FLAT.cloud there)").toBeGreaterThan(tower ? 0.12 : 0.2);
    });
    it(`shape ${s}: the tones bleed into each other — the shade amount changes by at most 7 / 255 between neighbouring texels (a 0.5 tone step as a smoothstep at least ~27 texels wide: 5–7 px on screen for a large cloud)`, () => {
      const { w, h, a, px } = mask(s);
      let worst = 0;
      for (let j = 1; j < h - 1; j++)
        for (let i = 1; i < w - 1; i++) {
          if (!a(i, j)) continue;
          const r = px[(j * w + i) * 4]!;
          worst = Math.max(worst, Math.abs(r - px[(j * w + i + 1) * 4]!), Math.abs(r - px[((j + 1) * w + i) * 4]!));
        }
      expect(worst).toBeLessThanOrEqual(7);
    });
    it(`shape ${s}: the top edge is a union of circular arcs with only fine raggedness, the bottom edge's FINE-scale roughness (after detrending the broad swell) is at most a third of the top's`, () => {
      const { w } = mask(s);
      const sh = cloudShape(s);
      const { top, bot } = columns(s);
      const rMean = sh.blobs.reduce((p, b) => p + b.r, 0) / sh.blobs.length;
      const circles = [...sh.blobs, ...sh.bumps];
      // 顶缘：每一列的云顶行与"无噪声的圆弧并集"的竖向偏差（只看圆弧并集覆盖到的列，去掉两端各 25 列）
      let n = 0;
      let sTop = 0;
      const bots: number[] = [];
      const bxs: number[] = [];
      const first = bot.findIndex((v) => v >= 0);
      const last = bot.length - 1 - [...bot].reverse().findIndex((v) => v >= 0);
      for (let i = first + 25; i <= last - 25; i++) {
        const x = (i + 0.5) / w;
        if (x < sh.rect.x0 + 0.15 * (sh.rect.x1 - sh.rect.x0) || x > sh.rect.x1 - 0.15 * (sh.rect.x1 - sh.rect.x0)) continue; // 云底线只管两端主瓣圆心之间的中段；两端是圆角（平滑相交）
        let T = -Infinity;
        for (const b of circles) if (Math.abs(x - b.cx) < b.r) T = Math.max(T, b.cy + Math.sqrt(b.r * b.r - (x - b.cx) ** 2));
        if (x >= sh.rect.x0 && x <= sh.rect.x1) T = Math.max(T, sh.rect.y1);
        if (!isFinite(T)) continue;
        const dTop = (top[i]! + 0.5) / w - T;
        bots.push((bot[i]! + 0.5) / w);
        bxs.push(x);
        sTop += dTop * dTop;
        n++;
      }
      // 底缘现在有宽缓的起伏（CLOUD_BASE_SWELL，波长 ≥ 1/3 云宽，下面单独有测试管它）：这里只量细碎的毛糙度——先减去宽缓的起伏（cloudSwell，本身是解析的），再取相对自己均值的均方根
      const flat = bots.map((v, k) => v - cloudSwell(sh, bxs[k]!, s * 13.7));
      const meanBot = flat.reduce((p, v) => p + v, 0) / flat.length;
      const rmsBot = Math.sqrt(flat.reduce((p, v) => p + (v - meanBot) ** 2, 0) / flat.length);
      const rmsTop = Math.sqrt(sTop / n);
      expect(CLOUD_BOTTOM_WAVE).toBeLessThanOrEqual(CLOUD_EDGE_NOISE / 3);
      expect(rmsTop / rMean, "top edge deviation from the arcs / lobe radius (rms)").toBeGreaterThan(0.02); // 有毛边，不是尺子圆
      expect(rmsTop / rMean).toBeLessThan(0.15); // 但只是细碎的
      expect(rmsBot, "bottom edge fine-scale rms deviation (cloud widths, swell removed) vs a third of the top's").toBeLessThanOrEqual(rmsTop / 3);
    });
    it(`shape ${s}: no downward spikes or tails on the bottom edge (a column that dips below the columns 6, 12 and 20 px either side by more than 2, 4 and 6 px)`, () => {
      const { bot } = columns(s);
      const worst = (half: number) => {
        let m = 0;
        for (let i = half; i < bot.length - half; i++) {
          if (bot[i - half]! < 0 || bot[i + half]! < 0 || bot[i]! < 0) continue;
          m = Math.max(m, Math.min(bot[i - half]!, bot[i + half]!) - bot[i]!);
        }
        return m;
      };
      expect(worst(6), "dip at ±6 px").toBeLessThanOrEqual(2);
      expect(worst(12), "dip at ±12 px").toBeLessThanOrEqual(4);
      expect(worst(20), "dip at ±20 px").toBeLessThanOrEqual(6);
    });
    it(`shape ${s}: no islands — exactly one connected component of the alpha mask, and no component below 3 % of the cloud's area`, () => {
      const { w, h, a } = mask(s);
      const seen = new Uint8Array(w * h);
      const areas: number[] = [];
      for (let k = 0; k < w * h; k++) {
        const x0 = k % w;
        const y0 = (k - x0) / w;
        if (seen[k] || !a(x0, y0)) continue;
        let n = 0;
        const st = [k];
        seen[k] = 1;
        while (st.length) {
          const q = st.pop()!;
          n++;
          const x = q % w;
          const y = (q - x) / w;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h || seen[yy * w + xx] || !a(xx, yy)) continue;
            seen[yy * w + xx] = 1;
            st.push(yy * w + xx);
          }
        }
        areas.push(n);
      }
      const total = areas.reduce((p, v) => p + v, 0);
      expect(areas.length, "connected components").toBe(1);
      for (const ar of areas) expect(ar / total).toBeGreaterThanOrEqual(CLOUD_ISLAND_MIN);
    });
    it(`shape ${s}: the base is a broad swell of 15–25 % of the cloud's height as one broad bowl — half a wavelength of at least a third of the cloud's width (not fine raggedness, no downward spikes)`, () => {
      const sh = cloudShape(s);
      const H = sh.top - sh.base;
      const sw: number[] = [];
      const N = 600;
      for (let i = 0; i <= N; i++) sw.push(cloudSwell(sh, sh.left + ((sh.right - sh.left) * i) / N, s * 13.7));
      const p2p = (Math.max(...sw) - Math.min(...sw)) / H;
      expect(p2p, `swell peak-to-peak / cloud height`).toBeGreaterThanOrEqual(0.15);
      expect(p2p).toBeLessThanOrEqual(0.25);
      expect(Math.min(...sw)).toBeGreaterThanOrEqual(0); // 只往上抬：最低处就是 base
      expect(Math.max(...sw)).toBeLessThanOrEqual(CLOUD_BASE_SWELL * H + 1e-9);
      // 宽缓：只有一个内部极值（碗底），两端都是从壁脚往里下降的（单调）；碗底到远端 ≥ 半个云宽，即半波长 ≥ 1/2 云宽（要求是 ≥ 1/3）
      const ext: number[] = [];
      for (let i = 1; i < N; i++) if ((sw[i]! - sw[i - 1]!) * (sw[i + 1]! - sw[i]!) < 0) ext.push(i / N);
      expect(ext.length, `interior extrema ${ext.join(',')}`).toBeLessThanOrEqual(1);
      const lowAt = sw.indexOf(Math.min(...sw)) / N;
      expect(Math.max(lowAt, 1 - lowAt), 'half wavelength / cloud width').toBeGreaterThanOrEqual(1 / 3);
      expect(CLOUD_SWELL_CENTER[0]).toBeGreaterThanOrEqual(0.3);
      expect(CLOUD_SWELL_CENTER[1]).toBeLessThanOrEqual(0.7);
    });
    it(`shape ${s}: no straight horizontal run on the base — within ±1 texel the base never stays level for more than 80 texels (a cloud is ~690 texels wide)`, () => {
      const { bot } = columns(s);
      const first = bot.findIndex((v) => v >= 0);
      const last = bot.length - 1 - [...bot].reverse().findIndex((v) => v >= 0);
      let best = 0;
      let start = first + 40;
      for (let i = first + 40; i <= last - 40; i++) {
        if (Math.abs(bot[i]! - bot[start]!) <= 1) best = Math.max(best, i - start + 1);
        else start = i;
      }
      expect(best, `longest level run (texels)`).toBeLessThanOrEqual(80);
    });
    it(`shape ${s}: the lowest ~20 % of the body fades toward the sky (opacity 1 → about ${CLOUD_BASE_FADE_TO}), and the shreds under the base stay under the 0.5 mask threshold`, () => {
      const { w, h, px } = mask(s);
      const { top, bot } = columns(s);
      let lowSum = 0;
      let lowN = 0;
      let midSum = 0;
      let midN = 0;
      let shreds = 0;
      let maxShred = 0;
      const rc = cloudShape(s).rect;
      for (let i = Math.ceil((rc.x0 + 0.15 * (rc.x1 - rc.x0)) * w); i < (rc.x1 - 0.15 * (rc.x1 - rc.x0)) * w; i++) {
        if (bot[i]! < 0) continue;
        const colH = top[i]! - bot[i]! + 1;
        if (colH < 40) continue;
        // 云底线外面（低于 bot，隔开软边和淡出的 8 行）的像素：碎絮
        for (let j = Math.max(0, bot[i]! - 30); j < bot[i]! - 8; j++) {
          const a = px[(j * w + i) * 4 + 3]!;
          maxShred = Math.max(maxShred, a);
          if (a >= 25) shreds++;
        }
        for (let j = bot[i]! + 3; j < bot[i]! + 0.06 * colH; j++) {
          lowSum += px[(j * w + i) * 4 + 3]!;
          lowN++;
        }
        for (let j = Math.round(bot[i]! + 0.45 * colH); j < bot[i]! + 0.55 * colH; j++) {
          midSum += px[(j * w + i) * 4 + 3]!;
          midN++;
        }
      }
      expect(midSum / midN, 'mid-body is opaque').toBeGreaterThan(245);
      expect(lowSum / lowN / 255, 'opacity right at the base').toBeLessThan(0.85);
      expect(lowSum / lowN / 255).toBeGreaterThan(CLOUD_BASE_FADE_TO - 0.1);
      expect(maxShred / 255, 'shreds are fainter than the mask threshold').toBeLessThan(0.5);
      expect(maxShred / 255).toBeLessThanOrEqual(CLOUD_SHRED_ALPHA + 0.01);
      expect(CLOUD_BASE_FADE).toBeLessThanOrEqual(0.2);
      if (s !== TOWER_SHAPE) expect(shreds, 'texels of shred under the base').toBeGreaterThan(40);
    });
    it(`shape ${s}: the body holds 2–3 distinct blue-grey shapes (G channel) with soft edges, away from the cloud's outer edge, outside the lowest fade band`, () => {
      const { w, h, a, px } = mask(s);
      const sh = cloudShape(s);
      expect(sh.shades.length).toBeGreaterThanOrEqual(2);
      expect(sh.shades.length).toBeLessThanOrEqual(3);
      // 每块椭圆（放大 SHADE_FIT 倍）整个落在云体里，离外缘 ≥ SHADE_MARGIN
      const mg = shadeMargin(sh.blobs.reduce((p, b) => p + b.r, 0) / sh.blobs.length);
      for (const e of sh.shades)
        for (let q = 0; q < 16; q++) {
          const x = e.cx + Math.cos((q * Math.PI) / 8) * SHADE_FIT * e.rx;
          const y = e.cy + Math.sin((q * Math.PI) / 8) * SHADE_FIT * e.ry;
          const inRect = x > sh.rect.x0 + mg && x < sh.rect.x1 - mg && y > sh.base + mg && y < sh.rect.y1 - mg;
          expect(inRect || sh.blobs.some((b) => Math.hypot(x - b.cx, y - b.cy) < b.r - mg), `shade at (${e.cx.toFixed(3)}, ${e.cy.toFixed(3)}) boundary point ${q}`).toBe(true);
        }
      const on = (i: number, j: number) => px[(j * w + i) * 4 + 1]! >= 128;
      const seen = new Uint8Array(w * h);
      const areas: number[] = [];
      let outside = 0;
      let worstStep = 0;
      for (let j = 1; j < h - 1; j++)
        for (let i = 1; i < w - 1; i++) {
          const g = px[(j * w + i) * 4 + 1]!;
          if (g > 0 && !a(i, j)) outside++;
          worstStep = Math.max(worstStep, Math.abs(g - px[(j * w + i + 1) * 4 + 1]!), Math.abs(g - px[((j + 1) * w + i) * 4 + 1]!));
        }
      for (let k = 0; k < w * h; k++) {
        const x0 = k % w;
        const y0 = (k - x0) / w;
        if (seen[k] || !on(x0, y0)) continue;
        let n = 0;
        const st = [k];
        seen[k] = 1;
        while (st.length) {
          const q = st.pop()!;
          n++;
          const x = q % w;
          const y = (q - x) / w;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h || seen[yy * w + xx] || !on(xx, yy)) continue;
            seen[yy * w + xx] = 1;
            st.push(yy * w + xx);
          }
        }
        areas.push(n);
      }
      const big = areas.filter((n) => n >= (s === TOWER_SHAPE ? 150 : 500)); // 高耸积云在图集里又窄又高，色块的像素面积小
      expect(big.length, `blue-grey shapes (areas ${areas.join(',')})`).toBeGreaterThanOrEqual(2);
      expect(big.length).toBeLessThanOrEqual(3);
      expect(areas.length, 'no stray fragments next to the real shapes').toBe(big.length);
      expect(outside, 'blue-grey texels outside the cloud body').toBe(0);
      expect(worstStep, 'soft edges: the amount changes by at most 18 / 255 between neighbouring texels').toBeLessThanOrEqual(18);
    });
    it(`shape ${s}: no horizontal spikes — every column that has cloud in it is at least 6 px high except a handful at the two tips`, () => {
      const { w, h, a } = mask(s);
      let thin = 0;
      let drawn = 0;
      for (let i = 0; i < w; i++) {
        let lo = -1;
        let hi = -1;
        for (let j = 0; j < h; j++)
          if (a(i, j)) {
            if (lo < 0) lo = j;
            hi = j;
          }
        if (lo < 0) continue;
        drawn++;
        if (hi - lo + 1 < 6) thin++;
      }
      expect(drawn).toBeGreaterThan(w * (tower ? 0.2 : 0.4));
      expect(thin, "columns thinner than 6 px").toBeLessThanOrEqual(12);
    });
    it(`shape ${s}: cloudFloor = base + broad swell + a fine wobble — without the swell it stays within ±CLOUD_BOTTOM_WAVE × lobe radius of the base, never flat-ruled`, () => {
      const sh = cloudShape(s);
      const rMean = sh.blobs.reduce((p, b) => p + b.r, 0) / sh.blobs.length;
      const ys: number[] = [];
      for (let i = 0; i < 400; i++) ys.push(cloudFloor(sh, i / 400, s * 13.7) - cloudSwell(sh, i / 400, s * 13.7));
      expect(Math.max(...ys) - sh.base).toBeLessThanOrEqual(CLOUD_BOTTOM_WAVE * rMean + 1e-9);
      expect(sh.base - Math.min(...ys)).toBeLessThanOrEqual(CLOUD_BOTTOM_WAVE * rMean + 1e-9);
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.2 * CLOUD_BOTTOM_WAVE * rMean);
    });
  }
  it("the shapes are all different from each other", () => {
    const keys = Array.from({ length: CLOUD_SHAPES }, (_, s) => JSON.stringify(cloudShape(s)));
    expect(new Set(keys).size).toBe(CLOUD_SHAPES);
  });
  it("the lit colour is white enough (≥ #faf7f2); the cool white and the shade get progressively bluer relative to red and darker", () => {
    const r = (c: number) => (c >> 16) & 255;
    const b = (c: number) => c & 255;
    const luma = (c: number) => 0.2126 * r(c) + 0.7152 * ((c >> 8) & 255) + 0.0722 * b(c);
    expect(r(FLAT.cloud)).toBeGreaterThanOrEqual(0xfa);
    expect(b(FLAT.cloudCool) - r(FLAT.cloudCool)).toBeGreaterThan(b(FLAT.cloud) - r(FLAT.cloud));
    expect(b(FLAT.cloudShade) - r(FLAT.cloudShade)).toBeGreaterThan(b(FLAT.cloudCool) - r(FLAT.cloudCool));
    expect(luma(FLAT.cloudCool)).toBeLessThan(luma(FLAT.cloud));
    expect(luma(FLAT.cloudShade)).toBeLessThan(luma(FLAT.cloudCool));
    for (const c of [FLAT.cloud, FLAT.cloudCool, FLAT.cloudShade, FLAT.cloudShape]) expect(Math.max(r(c), (c >> 8) & 255, b(c))).toBeLessThanOrEqual(250);
    // 云身里的蓝灰色块：比阴影色再深一档，仍是蓝灰（B − R 大），而且明显比云白暗、与天空色拉开（不能读成云上的洞）
    expect(luma(FLAT.cloudShape)).toBeLessThan(luma(FLAT.cloudShade));
    expect(b(FLAT.cloudShape) - r(FLAT.cloudShape)).toBeGreaterThanOrEqual(b(FLAT.cloudShade) - r(FLAT.cloudShade));
    expect(luma(FLAT.cloud) - luma(FLAT.cloudShape)).toBeGreaterThanOrEqual(30); // 对白云身清楚可见
    const ch = (c: number) => [r(c), (c >> 8) & 255, b(c)] as const;
    const dist = (x: number, y: number) => Math.max(...ch(x).map((v, i) => Math.abs(v - ch(y)[i]!)));
    expect(dist(FLAT.cloudShape, FLAT.skyHorizon)).toBeGreaterThanOrEqual(8); // 不是天空色（最浅的天空是地平线色）
    expect(dist(FLAT.cloudShape, FLAT.skyTop)).toBeGreaterThanOrEqual(60);
  });
});

describe("cloud geometry (one merged mesh)", () => {
  const clouds = cloudLayout(CLOUD_SEED);
  const g = cloudGeometry(clouds);
  it("has four vertices and two triangles per cloud, with a per-vertex anchor, speed and shape", () => {
    expect(g.getAttribute("position").count).toBe(clouds.length * 4);
    expect(g.getIndex()!.count).toBe(clouds.length * 6);
    const anchor = g.getAttribute("aAnchor");
    const shape = g.getAttribute("aShape");
    clouds.forEach((c, i) => {
      for (let k = 0; k < 4; k++) {
        expect(anchor.getX(i * 4 + k)).toBeCloseTo(c.x, 3);
        expect(anchor.getY(i * 4 + k)).toBeCloseTo(c.y, 3);
        expect(anchor.getZ(i * 4 + k)).toBeCloseTo(c.z, 3);
        expect(anchor.getW(i * 4 + k)).toBeCloseTo(c.speed, 5);
        expect(shape.getX(i * 4 + k)).toBe(c.shape);
      }
    });
  });
  it("every triangle faces north (−z, toward the building) and the quads have the cloud's width and the cell's aspect", () => {
    const p = g.getAttribute("position");
    const idx = g.getIndex()!;
    for (let i = 0; i < idx.count; i += 3) {
      const a = new THREE.Vector3().fromBufferAttribute(p, idx.getX(i));
      const b = new THREE.Vector3().fromBufferAttribute(p, idx.getX(i + 1));
      const c = new THREE.Vector3().fromBufferAttribute(p, idx.getX(i + 2));
      expect(b.sub(a).cross(c.sub(a)).z).toBeLessThan(0);
    }
    clouds.forEach((c, i) => {
      const xs = [0, 1, 2, 3].map((k) => p.getX(i * 4 + k));
      const ys = [0, 1, 2, 3].map((k) => p.getY(i * 4 + k));
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(c.width, 4);
      expect((Math.max(...ys) - Math.min(...ys)) / c.width).toBeCloseTo(CLOUD_ASPECT, 5);
      expect(Math.min(...ys)).toBeCloseTo(-CLOUD_BASE_Y * c.width, 4); // 锚点高度 = 云底基准
    });
  });
  it("the cell's u runs from the +x side to the −x side (screen left to right, seen from the building)", () => {
    const uv = g.getAttribute("uv");
    clouds.forEach((_, i) => {
      expect(uv.getX(i * 4)).toBe(0);
      expect(uv.getX(i * 4 + 1)).toBe(1);
    });
  });
  it("the atlas holds every shape's cell exactly (cell pixels land at their column / row)", () => {
    const { w, h } = CLOUD_TEX;
    const atlas = cloudAtlasPixels();
    expect(atlas.length).toBe(w * CLOUD_ATLAS.cols * h * CLOUD_ATLAS.rows * 4);
    for (const s of [0, 5, CLOUD_SHAPES - 1]) {
      const cell = cloudPixels(s);
      const c0 = (s % CLOUD_ATLAS.cols) * w;
      const r0 = Math.floor(s / CLOUD_ATLAS.cols) * h;
      for (const [i, j] of [[w >> 1, h >> 2], [w >> 2, h >> 1], [w - 40, 30]] as const) {
        const o = ((r0 + j) * w * CLOUD_ATLAS.cols + c0 + i) * 4;
        const q = (j * w + i) * 4;
        expect([...atlas.subarray(o, o + 4)]).toEqual([...cell.subarray(q, q + 4)]);
      }
    }
    expect(CLOUD_ATLAS.cols * CLOUD_ATLAS.rows).toBeGreaterThanOrEqual(CLOUD_SHAPES);
  });
});

describe("sky and cloud shaders", () => {
  it("the sky fragment ends in the colour-space conversion and gates every paint term by uPaint", () => {
    expect(SKY_FRAG.startsWith("\n#include <common>")).toBe(true);
    expect(SKY_FRAG).toContain("#include <colorspace_fragment>");
    expect(SKY_FRAG).toContain("col * (1.0 + skyMod * uPaint)");
    expect(SKY_FRAG).toContain("float paintWashM(vec2 q, float mpp)"); // 拼接了共用的 PAINT_GLSL
    // 渐变在窗里能看到的仰角范围里走完（坐在长桌位量到窗上沿是 12.8°）：k 在 2° 约 0.18（近地平线仍然很浅），6° 约 0.47，12° 约 0.84，13° 起 0.88
    expect(SKY_FRAG).toContain("* pow(clamp(dir.y / 0.22, 0.0, 1.0), 0.85)");
    const k = (deg: number) => 0.88 * Math.pow(Math.min(1, Math.sin((deg * Math.PI) / 180) / 0.22), 0.85);
    expect(k(2)).toBeLessThan(0.25);
    expect(k(60)).toBeLessThan(0.97); // 高天不饱和
    expect(k(6)).toBeGreaterThan(0.4);
    expect(k(12)).toBeGreaterThan(0.8);
    expect(k(13)).toBeGreaterThanOrEqual(0.87);
    expect(k(17)).toBeGreaterThan(0.87);
    // 晕染坐标来自视线方向，不是屏幕坐标；解析坐标、不用屏幕导数（导数在球的三角形边上有折角）
    // 横向是方位角（沿 x 周期回绕，北边无接缝）、竖向是体视投影的径向距离：横向的格子比竖向宽约 2 倍，读成横向笔触
    expect(SKY_FRAG).toContain("float azim = atan(dir.x, dir.z);");
    expect(SKY_FRAG).toContain("float rad = 5.0 * length(dir.xz) / (1.0 + max(dir.y, -0.3));");
    expect(SKY_FRAG).toContain("float skyHashP(vec2 i, float period)");
    expect(SKY_FRAG).toContain("skyHash(vec2(mod(i.x, period), i.y))");
    expect(SKY_FRAG).toContain("k = clamp(k + skyWash * uPaintAmt.x");
    expect(SKY_FRAG).toContain("float k = 0.88 * pow("); // 渐变上限留余量，高天的晕染两个方向都能起伏
    const main = SKY_FRAG.slice(SKY_FRAG.indexOf("void main"));
    expect(main).not.toContain("dFdx");
    expect(main).not.toContain("paintWash(");
    // 晕染的噪声用整数哈希（uint 运算，格点值处处精确一致）：共用的 fract 型哈希在回绕点上会让同一个格点从相邻两个格子里算出相差 1.0 的值，天上出现直边
    expect(main).not.toContain("paintNoise(");
    expect(SKY_FRAG).toContain("uvec2 u = uvec2(ivec2(p));");
    // 最低频的一层（竖向 4.0）：每弧度横向约 10 格 vs 竖向约 20 格 = 2:1；幅度 0.65（原 1.3 的一半）
    expect(SKY_FRAG).toContain("skyNoiseP(vec2(azim * 10.0268, rad * 4.0 + 7.0), 63.0)");
    expect(SKY_FRAG).toContain("* 0.65 + (skyNoiseP(");
    expect(Math.round(10.0268 * 2 * Math.PI)).toBe(63); // 周期是整数格，正好绕一圈
    expect(Math.round(16.2338 * 2 * Math.PI)).toBe(102);
    expect(SKY_FRAG).not.toMatch(/sin\s*\(dot/);
  });
  it("the cloud shaders drift from a shared time uniform and per-vertex speed, discard the transparent texels, and gate paint by uPaint", () => {
    const span = (CLOUD_FIELD.xMax - CLOUD_FIELD.xMin).toFixed(1);
    expect(CLOUD_VERT).toContain(`mod(aAnchor.x - ${CLOUD_FIELD.xMin.toFixed(1)} + uTime * aAnchor.w, ${span})`);
    // 边缘抗锯齿：图集 alpha 本身就是覆盖率（软边约 2 像素，mipmap 过滤后是面积覆盖率），真混合，不用屏幕导数
    expect(CLOUD_FRAG).toContain("float cover = t.a;");
    expect(CLOUD_FRAG).not.toMatch(/(fwidth|dFdx|dFdy)/);
    expect(CLOUD_FRAG).toContain("gl_FragColor = vec4(outgoingLight, cover);");
    // 三个色板色按图集 R 通道的连续阴影量混：暖白 → 冷白（a 0–0.5）→ 蓝灰（a 0.5–1）；纯暖白处不扰动
    expect(CLOUD_FRAG).toContain("vec3 outgoingLight = mix(mix(uWarm, uCool, min(a * 2.0, 1.0)), uShade, max(a * 2.0 - 1.0, 0.0));");
    expect(CLOUD_FRAG).toContain("outgoingLight = mix(outgoingLight, uShape, t.g);"); // 蓝灰色块：t.g = 0 处一位不差
    expect(CLOUD_FRAG).toContain("uniform vec3 uShape;");
    expect(CLOUD_FRAG).toContain("float live = smoothstep(0.0, 0.06, t.r) * uPaint;");
    expect(CLOUD_FRAG).not.toContain("t.a < 0.5");
    expect(CLOUD_FRAG).toContain("outgoingLight *= 1.0 + cloudMod * uPaint;");
    expect(CLOUD_FRAG).toContain("outgoingLight *= 1.0 - 0.04 * uPaint;");
    expect(CLOUD_FRAG).toContain("#include <colorspace_fragment>");
    expect(CLOUD_FRAG.indexOf("paintGrain(gl_FragCoord.xy)")).toBeLessThan(CLOUD_FRAG.indexOf("#include <colorspace_fragment>"));
  });
});

describe("createOutdoor", () => {
  it("adds one sky dome and ONE merged cloud mesh (the clouds cost one draw call), and moves the clouds with time through the shared uniform", () => {
    const scene = new THREE.Scene();
    const outdoor = createOutdoor(scene);
    const sky = scene.children.filter((o) => o.name === "sky");
    const clouds = scene.children.filter((o): o is THREE.Mesh => o.name === "clouds" && o instanceof THREE.Mesh);
    expect(sky).toHaveLength(1);
    expect(clouds).toHaveLength(1);
    const skyMesh = sky[0] as THREE.Mesh;
    expect(skyMesh.renderOrder).toBe(RENDER_ORDER.sky); // 不透明队列的最后（深度在远平面上；见 renderOrder.test.ts）
    expect(skyMesh.frustumCulled).toBe(false);
    expect((skyMesh.material as THREE.ShaderMaterial).depthWrite).toBe(false);
    expect((skyMesh.material as THREE.ShaderMaterial).side).toBe(THREE.BackSide);
    const cm = clouds[0]!.material as THREE.ShaderMaterial;
    expect(clouds[0]!.frustumCulled).toBe(false);
    // 抗锯齿混合：透明、不写深度；不透明队列（天空球是其中最后一个）画完之后，云排在透明队列最前，其余透明物都在它之后
    expect(cm.transparent).toBe(true);
    expect(cm.depthWrite).toBe(false);
    expect(cm.depthTest).toBe(true);
    expect(clouds[0]!.renderOrder).toBe(RENDER_ORDER.clouds);
    expect(RENDER_ORDER.clouds).toBeLessThan(0);
    expect((skyMesh.material as THREE.ShaderMaterial).transparent).toBe(false);
    expect(clouds[0]!.geometry.getAttribute("position").count).toBe(CLOUD_FIELD.count * 4);
    // 整个场景里云只有一个网格、一个材质
    expect(scene.children.filter((o) => o.name.startsWith("cloud"))).toHaveLength(1);
    expect((cm.uniforms.uShape!.value as THREE.Color).getHex()).toBe(new THREE.Color(FLAT.cloudShape).getHex());
    expect(cm.uniforms.uTime!.value).toBe(0);
    outdoor.update(STILL_T);
    expect(cm.uniforms.uTime!.value).toBe(STILL_T);
    outdoor.update(STILL_T);
    expect(cm.uniforms.uTime!.value).toBe(STILL_T); // 同一个 t 同一个位置：冻结就是不变
  });
  it("the sky follows the camera so it has no parallax", () => {
    const scene = new THREE.Scene();
    createOutdoor(scene);
    const sky = scene.children.find((o) => o.name === "sky") as THREE.Mesh;
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(3, 4, 5);
    sky.onBeforeRender({} as never, scene, cam, sky.geometry, sky.material as THREE.Material, {} as never);
    expect(sky.position.toArray()).toEqual([3, 4, 5]);
    expect(sky.matrixWorld.elements[12]).toBe(3);
  });
});

describe("sand and sea", () => {
  const find = (scene: THREE.Scene, name: string) => scene.children.find((o) => o.name === name) as THREE.Mesh;

  it("the sand mesh vertices sit exactly on beachHeight, and its strip covers the building and the sea out to z = 430", () => {
    const pos = sandGeometry().getAttribute("position");
    let zMin = Infinity;
    let zMax = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      expect(pos.getY(i), `vertex ${i}`).toBeCloseTo(beachHeight(pos.getZ(i)), 6);
      zMin = Math.min(zMin, pos.getZ(i));
      zMax = Math.max(zMax, pos.getZ(i));
    }
    expect(zMin).toBeLessThan(0);
    expect(zMax).toBe(430);
    // 折点：平沙地南缘和坡到海床最深处各有一排顶点，两段之间剖面是直线，网格不会削掉坡面
    const zs = new Set(Array.from({ length: pos.count }, (_, i) => pos.getZ(i)));
    const has = (z: number) => [...zs].some((v) => Math.abs(v - z) < 1e-4); // Float32
    expect(has(SHORE.apronZ)).toBe(true);
    expect(has(SHORE.apronZ + (SHORE.apronY - SHORE.floorMin) / SHORE.slope)).toBe(true);
  });
  it("the sand faces up (every triangle's normal has y > 0)", () => {
    const g = sandGeometry();
    const p = g.getAttribute("position");
    const idx = g.getIndex()!;
    for (let i = 0; i < idx.count; i += 3) {
      const a = new THREE.Vector3().fromBufferAttribute(p, idx.getX(i));
      const b = new THREE.Vector3().fromBufferAttribute(p, idx.getX(i + 1));
      const c = new THREE.Vector3().fromBufferAttribute(p, idx.getX(i + 2));
      expect(b.sub(a).cross(c.sub(a)).y).toBeGreaterThan(0);
    }
  });
  it("sea and sand share ONE level and ONE time uniform object, written once per update; the sea plane rides the level", () => {
    const scene = new THREE.Scene();
    const outdoor = createOutdoor(scene);
    const sea = find(scene, "sea");
    const sand = find(scene, "sand");
    const su = (sea.material as THREE.ShaderMaterial).uniforms;
    const nu = (sand.material as THREE.ShaderMaterial).uniforms;
    expect(nu.uLevel).toBe(su.uLevel); // 同一个对象，不是两份拷贝
    outdoor.update(5);
    expect(su.uLevel!.value).toBeCloseTo(SEA_LEVEL + washAt(5), 12);
    expect(nu.uLevel!.value).toBeCloseTo(SEA_LEVEL + washAt(5), 12);
    expect(su.uTime!.value).toBe(5);
    expect(sea.position.y).toBeCloseTo(SEA_LEVEL + washAt(5), 12);
    outdoor.update(STILL_T);
    expect(nu.uLevel!.value).toBeCloseTo(SEA_LEVEL + washAt(STILL_T), 12);
  });
  it("the sea starts at the apron, ends at z = 430 and is centred on the building", () => {
    const scene = new THREE.Scene();
    createOutdoor(scene);
    const sea = find(scene, "sea");
    sea.geometry.computeBoundingBox();
    const bb = sea.geometry.boundingBox!;
    expect(sea.position.z + bb.min.z).toBeCloseTo(SHORE.apronZ, 4);
    expect(sea.position.z + bb.max.z).toBeCloseTo(430, 4);
    expect(sea.position.x).toBe(SHORE.centerX);
  });
  it("both shaders use the shared shoreline, end in the colour-space conversion, gate paint by uPaint and have no sin() hash", () => {
    for (const src of [SAND_FRAG, SEA_FRAG]) {
      expect(src).toContain("float shoreFloor(vec2 xz)");
      expect(src).toContain("float paintWashM(vec2 q, float mpp)");
      expect(src).toContain("paintMpp(vWorld, vec3(0.0, 1.0, 0.0))"); // 晕染的淡出用解析的像素足迹
      expect(src).toContain("#include <colorspace_fragment>");
      expect(src).not.toMatch(/sin\s*\(dot/);
    }
    // 湿沙到干沙是 0.5 m 宽的柔和过渡（smoothstep），不是 step 的硬线
    expect(SAND_FRAG).toContain("1.0 - smoothstep(SHORE_WET_MARGIN, SHORE_WET_MARGIN + SHORE_WET_SOFT, shoreFloor(vWorld.xz) - uLevel)");
    expect(SAND_FRAG).not.toMatch(/step\(shoreFloor/);
    expect(SEA_FRAG).toContain("float depth = uLevel - shoreFloorF(vWorld.xz, dxPx);"); // 沿岸的两个倍频按 x 足迹淡出（正着看和 shoreFloor 一位不差）
    // 水线外侧多留一个像素，和湿沙做抗锯齿混合（不再是硬 discard 的 1 像素台阶）
    expect(SEA_FRAG).toContain("if (depth < -fwD) discard;");
    expect(SEA_FRAG).toContain("smoothstep(-fwD * 0.5, fwD * 0.5, depth)");
    expect(SEA_FRAG.match(/float fwD = /g)).toHaveLength(1);
  });
  it("sand and sea use no screen-space derivatives at all (their last bit jitters between two renders of the same frozen frame and flipped single pixels in the gate's determinism check)", () => {
    for (const src of [SAND_FRAG, SEA_FRAG]) {
      const code = src.replace(/\/\/.*$/gm, ""); // 注释里可以提到 fwidth
      expect(code).not.toMatch(/\b(fwidth|dFdx|dFdy)\b/);
      expect(src).not.toContain("paintWash(");
    }
  });
  it("the sea edges are anti-aliased with an analytic pixel footprint: foam bands, crests, dark strokes and glints have no hard step()", () => {
    // 水边的两条沫带：smoothstep over fwD（水深的像素足迹，解析式）；宽度 = 原宽（0.045 / 0.018）× 0 到 1.5 的沿岸噪声，有断口，比一像素窄时淡出
    expect(SEA_FRAG).toContain("float fwD = max(0.045 * 1.3 * dzPx, 0.00001);");
    expect(SEA_FRAG).toContain("float wSoft = 0.045 * 1.5 * smoothstep(0.22, 0.75, foamNS);");
    expect(SEA_FRAG).toContain("float wFoam = 0.018 * 1.5 * smoothstep(0.3, 0.8, foamNF);");
    expect(SEA_FRAG).toContain("(1.0 - smoothstep(wSoft - fwD * 0.5, wSoft + fwD * 0.5, depth)) * clamp(wSoft / fwD, 0.0, 1.0)");
    expect(SEA_FRAG).toContain("(1.0 - smoothstep(wFoam - fwD * 0.5, wFoam + fwD * 0.5, depth)) * clamp(wFoam / fwD, 0.0, 1.0)");
    expect(SEA_FRAG).not.toMatch(/step\(depth/);
    // 浪线：以浪峰为中心、宽 wPx 像素的盒子覆盖率，距离用 fw（每像素的周期数，解析式）换算成像素；宽度 < 1 像素时整体淡出
    expect(SEA_FRAG).toContain("float fw = max(1.9863 * dqyPx, 0.0001);");
    expect(SEA_FRAG).toContain("clamp(wPx * 0.5 + 0.5 - abs(dpx), 0.0, 1.0) * smoothstep(0.0, 1.0, wPx)");
    expect(SEA_FRAG).not.toMatch(/broken/); // 旧的 step(0.45, noise) 断线
    // 反光：格子里的软边小椭圆，边缘宽度来自解析的像素足迹（并限幅）
    expect(SEA_FRAG).toContain("float gaa = min((0.5 *");
    expect(SEA_FRAG).toContain("1.0 - smoothstep(1.0 - gaa, 1.0 + gaa, gl)");
    // 反光仍然只在朝太阳的扇形里，且仍是格子噪声的稀疏取样
    expect(SEA_FRAG).toContain("step(shoreHash(gi), 0.40 * path)");
  });
  it("the wave lines undulate (high-frequency along-shore phase noise), break into segments, thin out with distance, and have a dark stroke behind the crest", () => {
    expect(SEA_FRAG).toContain("float und = ");
    expect(SEA_FRAG).toContain("n * 4.0 + und");
    // 浪线数量约两倍（空间频率 5.2 → 10.4），时间项同比缩放：传播速度不变
    expect(SEA_FRAG).toContain("float cyc = (qy * 10.4 - uTime * 1.00 + n * 4.0 + und) / 6.2832;");
    expect(SEA_FRAG).toContain("float seg = smoothstep(0.33, 0.58, segN);");
    expect(SEA_FRAG).toContain("float keep = step(shoreHash(vec2(waveId, 7.0)), mix(0.45, 1.0, thick));");
    expect(SEA_FRAG).toContain("float wPx = mix(1.4, 5.0, thick) * seg");
    expect(SEA_FRAG).toContain("* horizon;"); // 靠近地平线时在混叠之前就消失
    expect(SEA_FRAG).toContain("col = mix(col, uStroke, dark * 0.70);");
    // 深色一笔：同一个段噪声的更高门槛（落在白线之内、更短），紧贴白线（从白线边缘起，没有缝），软边（smoothstep，不是 clamp 的盒子）
    expect(SEA_FRAG).toContain("float segDark = smoothstep(0.50, 0.64, segN);");
    expect(SEA_FRAG).toContain("float dark = smoothstep(-0.5, 0.9, behind) * (1.0 - smoothstep(2.0, 4.5, behind))");
    // 深色一笔画在白线之前（白线盖在它上面）
    expect(SEA_FRAG.indexOf("uStroke, dark")).toBeLessThan(SEA_FRAG.indexOf("crest * 0.9"));
    // 深色一笔在海一侧（dpx 为负的一侧）
    expect(SEA_FRAG).toContain("float behind = -dpx - wPx * 0.5;");
  });
  it("grazing angles: every along-shore noise in the sea shader (qx, world x) is faded to its mean by the pixel footprint along the shore, so lines and foam do not crumble into 1–2 px dots", () => {
    const code = SEA_FRAG.replace(/\/\/.*$/gm, "");
    expect(code).toContain("float seaFade(float rate) { return 1.0 - smoothstep(0.25, 0.75, rate); }");
    expect(code).toContain("float qxPx = qy * dxPx + abs(vWorld.x - ");
    let checked = 0;
    for (const line of code.split("\n")) {
      if (!line.includes("shoreNoise(") || !/(qx \*|vWorld\.x \*|xz \* vec2)/.test(line)) continue;
      if (line.includes("return shoreBeach(xz.y) + (shoreNoise(")) continue; // SHORE_GLSL 里和沙共用的 shoreFloor（海用的是 shoreFloorF）
      const noises = line.match(/shoreNoise\(/g)!.length;
      const fades = line.match(/seaFade\(/g)?.length ?? 0;
      expect(fades, `every along-shore shoreNoise on this line is paired with a seaFade: ${line.trim()}`).toBe(noises);
      checked++;
    }
    expect(checked, "n, stroke, stroke2, und, segN, fine, foamNS, foamNF and the floor").toBeGreaterThanOrEqual(9);
    // 海床（判水线）同样：沿岸两个倍频按 x 足迹淡出
    expect(code).toContain("float shoreFloorF(vec2 xz, float dxp)");
    expect(code).toContain("float depth = uLevel - shoreFloorF(vWorld.xz, dxPx);");
    // 反光点：每格在屏幕上不到几个像素时整体淡出
    expect(code).toContain("* seaFade(2.5 * qxPx);");
    // 噪声被平均掉之后（沿岸看）浪段的明暗取平均（0.46），不是 0 也不是 1
    expect(code).toContain("float segN = mix(0.46, shoreNoise(");
  });
  it("grazing angles: a wave line narrower than 1.5 px is tinted toward the half-transparent average (foamSoft) and fades to nothing under 1 px, instead of being thresholded", () => {
    expect(SEA_FRAG).toContain("col = mix(col, mix(uFoamSoft, uFoam, smoothstep(0.8, 1.5, wPx)), crest * 0.9);");
    expect(SEA_FRAG).toContain("clamp(wPx * 0.5 + 0.5 - abs(dpx), 0.0, 1.0) * smoothstep(0.0, 1.0, wPx)");
    // 横跨线的足迹用 z 方向的像素足迹（dzPx：横向足迹和沿视线足迹各自在 z 上的分量），沿线的足迹是 dxPx
    expect(SEA_FRAG).toContain("float dzPx = (pxLat * abs(sv.x) + pxAlong * abs(sv.z)) / shd;");
    expect(SEA_FRAG).toContain("float dxPx = (pxLat * abs(sv.z) + pxAlong * abs(sv.x)) / shd;");
  });
  it("the sea mixes toward the green-turquoise colour 3–15 m from the shore, from palette uniforms", () => {
    expect(SEA_FRAG).toContain("uGreen, 0.50 * smoothstep(2.0, 4.0, off) * (1.0 - smoothstep(12.0, 18.0, off))");
    const scene = new THREE.Scene();
    createOutdoor(scene);
    const u = (find(scene, "sea").material as THREE.ShaderMaterial).uniforms;
    expect((u.uGreen!.value as THREE.Color).getHex()).toBe(new THREE.Color(FLAT.seaGreen).getHex());
    expect((u.uStroke!.value as THREE.Color).getHex()).toBe(new THREE.Color(FLAT.seaStroke).getHex());
    expect((u.uFar!.value as THREE.Color).getHex()).toBe(new THREE.Color(FLAT.seaFar).getHex()); // 远水还是 seaFar
  });
  it("the sky below the horizon is the colour of the sea's horizon band — far sea mixed toward seaDeep (no gap showing the background colour or a lighter strip between the sea's far edge and the horizon)", () => {
    expect(SKY_FRAG).toContain("dir.y < 0.0 ? uSea");
    const scene = new THREE.Scene();
    createOutdoor(scene);
    const m = (find(scene, "sky") as THREE.Mesh).material as THREE.ShaderMaterial;
    const horizon = new THREE.Color(FLAT.seaFar).lerp(new THREE.Color(FLAT.seaDeep), SEA_FAR.horizonMix);
    expect((m.uniforms.uSea!.value as THREE.Color).getHex()).toBe(horizon.getHex());
    // 海面着色器在地平线处（俯角 0）读到的是同一个混色：暗带在 0 到 horizonDeg[0] 之间满强度
    expect(SEA_FAR.horizonDeg[0]).toBeGreaterThan(0.5);
    expect(SEA_FAR_GLSL).toContain(`col = mix(col, uDeep, ${SEA_FAR.horizonMix.toFixed(3)} * (1.0 - smoothstep(`);
  });
});

describe("the far sea (dark horizon band, tone bands, ripples, sparkle field)", () => {
  const luma = (c: number) => 0.2126 * ((c >> 16) & 255) + 0.7152 * ((c >> 8) & 255) + 0.0722 * (c & 255);
  const mixed = (toward: number, k: number) => new THREE.Color(FLAT.seaFar).lerp(new THREE.Color(toward), k).getHex();
  it("is defined in view-angle space with analytic pixel footprints only: no screen derivatives, no sin() hash", () => {
    const code = SEA_FAR_GLSL.replace(/\/\/.*$/gm, "");
    expect(code).not.toMatch(/\b(fwidth|dFdx|dFdy)\b/);
    expect(code).not.toMatch(/sin\s*\(/);
    expect(SEA_FAR_GLSL).toContain("float fsTan = max(cameraPosition.y - vWorld.y, 0.0) / shd;");
    expect(SEA_FAR_GLSL).toContain("float fsX = atan(sv.x, sv.z) /");
    expect(SEA_FRAG).toContain("float fsTan = max(cameraPosition.y - vWorld.y, 0.0) / shd;"); // 拼进了海面着色器
    // 1 像素 ≈ 0.092°（720 p、60°）
    expect(SEA_PX_DEG).toBeCloseTo(0.0919, 3);
  });
  it("the horizon band: about 40–50 % toward a deeper blue, over the first ~1.5° below the horizon, and it darkens the colour by 6–10 luma", () => {
    expect(SEA_FAR.horizonMix).toBeGreaterThanOrEqual(0.4);
    expect(SEA_FAR.horizonMix).toBeLessThanOrEqual(0.5);
    expect(SEA_FAR.horizonDeg[1]).toBeLessThanOrEqual(1.5);
    expect(SEA_FAR.horizonDeg[1]).toBeGreaterThan(SEA_FAR.horizonDeg[0]);
    const d = luma(FLAT.seaFar) - luma(mixed(FLAT.seaDeep, SEA_FAR.horizonMix));
    expect(d).toBeGreaterThanOrEqual(6);
    expect(d).toBeLessThanOrEqual(10);
    expect(luma(FLAT.seaDeep)).toBeLessThan(luma(FLAT.seaFar));
  });
  it("3–4 tone bands, each 0.3–0.8° high, 8–12 luma lighter or darker than the water around them, bottom-up and not overlapping, with a soft edge of at least a pixel and a wavy (but not band-high) wobble", () => {
    expect(SEA_FAR.bands.length).toBeGreaterThanOrEqual(3);
    expect(SEA_FAR.bands.length).toBeLessThanOrEqual(4);
    const dark = luma(FLAT.seaFar) - luma(mixed(FLAT.seaDeep, SEA_FAR.bandMix));
    const light = luma(mixed(FLAT.seaMid, SEA_FAR.bandMix)) - luma(FLAT.seaFar);
    expect(dark).toBeGreaterThanOrEqual(8);
    expect(dark).toBeLessThanOrEqual(12);
    expect(light).toBeGreaterThanOrEqual(8);
    expect(light).toBeLessThanOrEqual(12);
    expect(SEA_FAR.bands.some((b) => b.dark)).toBe(true);
    expect(SEA_FAR.bands.some((b) => !b.dark)).toBe(true);
    SEA_FAR.bands.forEach((b, i) => {
      expect(b.h).toBeGreaterThanOrEqual(0.3);
      expect(b.h).toBeLessThanOrEqual(0.8);
      if (i > 0) expect(b.c - b.h / 2).toBeGreaterThan(SEA_FAR.bands[i - 1]!.c + SEA_FAR.bands[i - 1]!.h / 2);
    });
    expect(SEA_FAR.bandSoft).toBeGreaterThanOrEqual(SEA_PX_DEG);
    expect(SEA_FAR.wobble).toBeGreaterThan(0.03); // 边缘不是尺子线
    expect(SEA_FAR.wobble * 1.4).toBeLessThan(Math.min(...SEA_FAR.bands.map((b) => b.h)));
    expect(SEA_FAR_GLSL.match(/float bc = /g)).toHaveLength(SEA_FAR.bands.length); // 着色器里每条带一个块
  });
  it("the plain-water gap between the horizon band and the first tone band is at least 0.8° high — room for the gate's 7 px probe — and has no ripples (the gate's seaFar probe sits in it)", () => {
    const [g0, g1] = SEA_FAR.gap;
    expect(g1 - g0).toBeGreaterThanOrEqual(0.8);
    expect(SEA_FAR_GLSL).toContain(`(1.0 - smoothstep(${(g0 - 0.12).toFixed(3)}, ${g0.toFixed(3)}, fsDeg) * (1.0 - smoothstep(${g1.toFixed(3)}, ${(g1 + 0.12).toFixed(3)}, fsDeg)))`); // 涟漪在平水段里淡出
    expect(SEA_FAR.horizonDeg[1] + 0.05).toBeLessThanOrEqual(g0); // 暗带（含边缘起伏）收在平水段之前
    const first = SEA_FAR.bands[0]!;
    expect(first.c - first.h / 2 - SEA_FAR.bandSoft - 1.4 * SEA_FAR.wobble).toBeGreaterThanOrEqual(g1 - 0.01); // 第一条带（含软边和起伏）从平水段之后才开始
    expect(SEA_GAP_CENTER_DEG).toBeCloseTo((g0 + g1) / 2, 9);
  });
  it("ripples: short horizontal dashes about 1.8 px thick on rows a few pixels apart, half lighter and half darker, clean in the first few pixels under the horizon", () => {
    expect(SEA_FAR.rowPx).toBeGreaterThanOrEqual(3.5);
    expect(SEA_FAR.rowPx).toBeLessThanOrEqual(6);
    expect(SEA_FAR.rippleW).toBeGreaterThanOrEqual(1.2);
    expect(SEA_FAR.rippleW).toBeLessThanOrEqual(2.2);
    expect(SEA_FAR_GLSL).toContain("smoothstep(2.0, 7.0, fsY)");
    expect(SEA_FAR_GLSL).toContain("mix(uDeep * 0.9, uNear, step(0.5, shoreHash(vec2(rr, 9.0))))");
    expect(SEA_FAR_GLSL).toContain("clamp(" + (SEA_FAR.rippleW * 0.5 + 0.5).toFixed(3) + " - abs(ry), 0.0, 1.0)"); // 盒子与像素的覆盖率
  });
  it("sparkle field: 6–10° wide on the sun side, dashes 4–10 px long, sparse (at most 40 % of cells), in FLAT.glint, not per-pixel noise", () => {
    const width = SEA_FAR.sparkAz[0] + SEA_FAR.sparkAz[1]; // 核心和外缘半宽之和 = 全宽
    expect(width).toBeGreaterThanOrEqual(6);
    expect(width).toBeLessThanOrEqual(10);
    expect(SEA_FAR.sparkDensity).toBeLessThanOrEqual(0.4);
    expect(SEA_FAR.sparkCellW).toBeGreaterThanOrEqual(24); // 一格宽 ≥ 24 px、至多一道 ≤ 10 px 的短划
    expect(SEA_FAR_GLSL).toContain("float spLen = 4.0 + 6.0 * shoreHash(spId + 7.7);");
    expect(SEA_FAR_GLSL).toContain("col = mix(col, uGlint, ");
    expect(SEA_FAR_GLSL).toContain("floor(fsX / " + SEA_FAR.sparkCellW.toFixed(3) + ")"); // 格子在像素单位的方位坐标里，不是逐像素
    const sunAz = (25 * Math.PI) / 180;
    expect(SPARK_AZ).toBeGreaterThan(0); // 场心在太阳和正南之间
    expect(SPARK_AZ).toBeLessThan(sunAz);
    expect(SEA_FAR_GLSL).toContain(SPARK_AZ.toFixed(5));
    const scene = new THREE.Scene();
    createOutdoor(scene);
    const u = ((scene.children.find((o) => o.name === "sea") as THREE.Mesh).material as THREE.ShaderMaterial).uniforms;
    expect((u.uGlint!.value as THREE.Color).getHex()).toBe(new THREE.Color(FLAT.glint).getHex());
    expect((u.uDeep!.value as THREE.Color).getHex()).toBe(new THREE.Color(FLAT.seaDeep).getHex());
  });
  it("only fades in beyond the near-shore water, so the near-shore sea is unchanged", () => {
    expect(SEA_FAR.fadeOff[0]).toBeGreaterThanOrEqual(8); // 青绿过渡（离岸 2–18 m）里只有淡淡的一点
    expect(SEA_FAR.fadeOff[1]).toBeLessThanOrEqual(30);
    expect(SEA_FAR_GLSL).toContain("smoothstep(" + SEA_FAR.fadeOff[0].toFixed(3) + ", " + SEA_FAR.fadeOff[1].toFixed(3) + ", off)");
  });
});
