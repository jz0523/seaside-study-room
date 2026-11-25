import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { STILL_T } from "./clock";
import { FLAT } from "./palette";
import { LAYOUT, SHORE } from "../layout";
import { SEA_LEVEL, beachHeight, washAt } from "./shore";
import {
  CLOUD_ASPECT,
  CLOUD_ATLAS,
  CLOUD_BASE_WAVE,
  CLOUD_BASE_Y,
  CLOUD_FIELD,
  CLOUD_FRAG,
  CLOUD_LARGE,
  CLOUD_MIN_ELEVATION,
  CLOUD_SEED,
  CLOUD_SHAPES,
  CLOUD_SMALL,
  CLOUD_TEX,
  CLOUD_VERT,
  LARGE_SHAPES,
  SAND_FRAG,
  SEA_FRAG,
  SKY_FRAG,
  cloudAt,
  cloudAtlasPixels,
  cloudGeometry,
  cloudLayout,
  cloudPixels,
  cloudShape,
  createOutdoor,
  sandGeometry,
} from "./outdoor";

describe("clouds", () => {
  const spawn = { x: LAYOUT.spawn.pos.x, y: 1.2, z: LAYOUT.spawn.pos.z };
  /** 云平底中心从出生点附近（眼高 1.2 m）看的仰角（度）。 */
  const baseElevation = (c: ReturnType<typeof cloudLayout>[number], t: number) => {
    const d = Math.hypot(cloudAt(c, t) - spawn.x, c.z - spawn.z);
    return (Math.atan2(c.y - spawn.y, d) * 180) / Math.PI;
  };
  const isSmall = (c: { shape: number }) => c.shape >= LARGE_SHAPES;
  const SEEDS = [7, 8, 99, CLOUD_SEED];

  it("lays out the same clouds for the same seed", () => {
    expect(cloudLayout(7)).toEqual(cloudLayout(7));
    expect(cloudLayout(7)).not.toEqual(cloudLayout(8));
  });
  it("has 14–18 clouds in two size classes: a few large ones and a band of small ones about a third as wide", () => {
    expect(CLOUD_FIELD.count).toBeGreaterThanOrEqual(14);
    expect(CLOUD_FIELD.count).toBeLessThanOrEqual(18);
    for (const seed of SEEDS) {
      const all = cloudLayout(seed);
      expect(all).toHaveLength(CLOUD_FIELD.count);
      const small = all.filter(isSmall);
      const large = all.filter((c) => !isSmall(c));
      expect(large).toHaveLength(CLOUD_FIELD.large);
      expect(small.length).toBeGreaterThan(large.length);
      const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
      const ratio = mean(small.map((c) => c.width)) / mean(large.map((c) => c.width));
      expect(ratio).toBeGreaterThan(0.25);
      expect(ratio).toBeLessThan(0.42);
      for (const c of large) {
        expect(c.width).toBeGreaterThanOrEqual(CLOUD_LARGE.wMin);
        expect(c.width).toBeLessThanOrEqual(CLOUD_LARGE.wMax);
        expect(c.y).toBeGreaterThanOrEqual(CLOUD_LARGE.yMin);
        expect(c.y).toBeLessThanOrEqual(CLOUD_LARGE.yMax);
        expect(c.z).toBeGreaterThanOrEqual(CLOUD_LARGE.zMin);
        expect(c.z).toBeLessThanOrEqual(CLOUD_LARGE.zMax);
      }
      for (const c of small) {
        expect(c.width).toBeGreaterThanOrEqual(CLOUD_SMALL.wMin);
        expect(c.width).toBeLessThanOrEqual(CLOUD_SMALL.wMax);
        expect(c.y).toBeGreaterThanOrEqual(CLOUD_SMALL.yMin);
        expect(c.y).toBeLessThanOrEqual(CLOUD_SMALL.yMax);
        expect(c.z).toBeGreaterThanOrEqual(CLOUD_SMALL.zMin);
        expect(c.z).toBeLessThanOrEqual(CLOUD_SMALL.zMax);
      }
      for (const c of all) {
        expect(c.speed).toBeGreaterThanOrEqual(0.25);
        expect(c.speed).toBeLessThanOrEqual(0.6);
        expect(c.x).toBeGreaterThanOrEqual(CLOUD_FIELD.xMin);
        expect(c.x).toBeLessThan(CLOUD_FIELD.xMax);
      }
    }
  });
  it("uses at least 6 distinct shapes, and no two neighbouring clouds of a class share one", () => {
    for (const seed of SEEDS) {
      const all = cloudLayout(seed);
      expect(new Set(all.map((c) => c.shape)).size).toBeGreaterThanOrEqual(6);
      for (const group of [all.filter(isSmall), all.filter((c) => !isSmall(c))]) {
        const sorted = [...group].sort((a, b) => a.x - b.x);
        for (let i = 1; i < sorted.length; i++) expect(sorted[i]!.shape).not.toBe(sorted[i - 1]!.shape);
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
  it("the small clouds form a band 2°–8° above the horizon as seen from the spawn point, at every time", () => {
    for (const seed of SEEDS) {
      for (const c of cloudLayout(seed).filter(isSmall)) {
        for (let t = 0; t < 4000; t += 37) {
          expect(baseElevation(c, t)).toBeGreaterThanOrEqual(2);
          expect(baseElevation(c, t)).toBeLessThanOrEqual(8);
        }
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
});

describe("cloud shapes", () => {
  for (let s = 0; s < CLOUD_SHAPES; s++) {
    it(`shape ${s}: 5–7 lobes of clearly different sizes that overlap, and the flat base is derived from them`, () => {
      const sh = cloudShape(s);
      expect(sh.blobs.length).toBeGreaterThanOrEqual(5);
      expect(sh.blobs.length).toBeLessThanOrEqual(7);
      const rs = sh.blobs.map((b) => b.r);
      expect(Math.max(...rs) / Math.min(...rs)).toBeGreaterThanOrEqual(1.6);
      for (let i = 1; i < sh.blobs.length; i++) {
        const a = sh.blobs[i - 1]!;
        const b = sh.blobs[i]!;
        // 圆心在 x 方向上的步进 ≤ 1.3 个（较小的）半径（一定叠住：< 两个半径之和）；归一化是整体缩放，比值不变
        expect(b.cx - a.cx).toBeLessThanOrEqual(1.3 * Math.min(a.r, b.r) + 1e-9);
        expect(b.cx - a.cx).toBeLessThan(a.r + b.r);
        expect(b.cx).toBeGreaterThan(a.cx);
      }
      // 下边 = 最高的圆底，上边 = 最低的圆心，左右 = 最外两个圆心：不是独立取值
      expect(sh.rect.y0).toBeCloseTo(Math.max(...sh.blobs.map((b) => b.cy - b.r)), 12);
      expect(sh.base).toBeCloseTo(CLOUD_BASE_Y, 9);
      expect(sh.rect.y1).toBeCloseTo(Math.min(...sh.blobs.map((b) => b.cy)), 12);
      expect(sh.rect.x0).toBeCloseTo(sh.blobs[0]!.cx, 12);
      expect(sh.rect.x1).toBeCloseTo(sh.blobs[sh.blobs.length - 1]!.cx, 12);
      expect(sh.rect.y1).toBeGreaterThan(sh.rect.y0);
      // 整朵云（含絮）留在格子里并有边距
      for (const b of sh.blobs) {
        expect(b.cx - b.r).toBeGreaterThan(0.02);
        expect(b.cx + b.r).toBeLessThan(0.98);
      }
      expect(sh.wisps).toHaveLength(s % 3);
      for (const w of sh.wisps) {
        expect(w.cx - w.rx).toBeGreaterThan(0.02);
        expect(w.cx + w.rx).toBeLessThan(0.98);
        expect(w.rx).toBeGreaterThan(1.8 * w.ry); // 扁长
        expect(w.cy - w.ry).toBeGreaterThan(sh.base); // 絮在平底之上
      }
      expect(sh.top).toBeLessThan(CLOUD_ASPECT - 0.03);
    });
    it(`shape ${s}: pixels are two palette values, the border is transparent (no rectangular edge), the base is wavy and the shade is only the underside`, () => {
      const { w, h } = CLOUD_TEX;
      const sh = cloudShape(s);
      const px = cloudPixels(s);
      expect(px.length).toBe(w * h * 4);
      const a = (i: number, j: number) => px[(j * w + i) * 4 + 3]!;
      const dimAt = (i: number, j: number) => px[(j * w + i) * 4 + 2]! === (FLAT.cloudShade & 255);
      for (let i = 0; i < w; i++) {
        expect(a(i, 0)).toBe(0);
        expect(a(i, h - 1)).toBe(0);
      }
      for (let j = 0; j < h; j++) {
        expect(a(0, j)).toBe(0);
        expect(a(w - 1, j)).toBe(0);
      }
      // 颜色只有两个值（FLAT.cloud / FLAT.cloudShade），透明处也是——采样不会混进黑边
      const seen = new Set<number>();
      let opaque = 0;
      let dim = 0;
      for (let k = 0; k < px.length; k += 4) {
        seen.add((px[k]! << 16) | (px[k + 1]! << 8) | px[k + 2]!);
        if (px[k + 3]! >= 128) {
          opaque++;
          if (px[k + 2]! === (FLAT.cloudShade & 255)) dim++;
        }
      }
      expect([...seen].sort()).toEqual([FLAT.cloud, FLAT.cloudShade].sort());
      // 云占格子的一大块，但不是全部
      expect(opaque / (w * h)).toBeGreaterThan(0.15);
      expect(opaque / (w * h)).toBeLessThan(0.7);
      // 阴影只在下面约四分之一（按面积：一成多到不到三成；下面的行更宽，所以面积占比比高度占比略大）
      expect(dim / opaque).toBeGreaterThan(0.12);
      expect(dim / opaque).toBeLessThan(0.28);
      // 平底：每一列最低的不透明像素的高度不是一个常数（起伏），幅度不超过 CLOUD_BASE_WAVE 加外缘噪声
      const bottoms: number[] = [];
      for (let i = 0; i < w; i++) {
        let j = 0;
        while (j < h && a(i, j) < 128) j++;
        const x = (i + 0.5) / w;
        if (j < h && sh.blobs.some((b) => Math.abs(x - b.cx) < b.r * 0.6)) bottoms.push((j + 0.5) / w);
      }
      expect(bottoms.length).toBeGreaterThan(w * 0.3);
      const lo = Math.min(...bottoms);
      const hi = Math.max(...bottoms);
      expect(hi - lo).toBeGreaterThan(0.006); // 不是尺子线
      expect(hi - lo).toBeLessThan(CLOUD_BASE_WAVE + 0.026 + 2 / w); // 起伏本身 + 外缘噪声把填缝矩形下沿抬起的最多 0.013 的两倍
      expect(lo).toBeGreaterThan(sh.base - CLOUD_BASE_WAVE / 2 - 2 / w);
      // 阴影在下面：平底之上一小段的不透明像素里暗色占多数；阴影的最高点不超过云高的 45 %；云的最高处的不透明像素全是亮色
      const row = Math.round((sh.base + CLOUD_BASE_WAVE) * w);
      let low = 0;
      let lowDim = 0;
      let maxDimRow = 0;
      for (let i = 0; i < w; i++) {
        if (a(i, row) >= 128) {
          low++;
          if (dimAt(i, row)) lowDim++;
        }
        for (let j = 0; j < h; j++) if (a(i, j) >= 128 && dimAt(i, j)) maxDimRow = Math.max(maxDimRow, j);
      }
      expect(low).toBeGreaterThan(w * 0.2);
      expect(lowDim / low).toBeGreaterThan(0.4);
      expect(maxDimRow / w).toBeLessThan(sh.base + 0.45 * (sh.top - sh.base));
      const topRow = Math.round(sh.top * w) - 6;
      for (let i = 0; i < w; i++) if (a(i, topRow) >= 128) expect(dimAt(i, topRow)).toBe(false);
    });
  }
  it("the shapes are all different from each other", () => {
    const keys = Array.from({ length: CLOUD_SHAPES }, (_, s) => JSON.stringify(cloudShape(s)));
    expect(new Set(keys).size).toBe(CLOUD_SHAPES);
  });
  it("the lit colour is white enough (≥ #faf7f2) and the shade is cooler (bluer relative to red) than the lit value", () => {
    const r = (c: number) => (c >> 16) & 255;
    const b = (c: number) => c & 255;
    expect(r(FLAT.cloud)).toBeGreaterThanOrEqual(0xfa);
    expect(b(FLAT.cloudShade) - r(FLAT.cloudShade)).toBeGreaterThan(b(FLAT.cloud) - r(FLAT.cloud));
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
      expect(Math.min(...ys)).toBeCloseTo(-CLOUD_BASE_Y * c.width, 4); // 锚点高度 = 平底
    });
  });
  it("flipped clouds are mirrored in u", () => {
    const uv = g.getAttribute("uv");
    clouds.forEach((c, i) => {
      expect(uv.getX(i * 4)).toBe(c.flip ? 1 : 0);
      expect(uv.getX(i * 4 + 1)).toBe(c.flip ? 0 : 1);
    });
    expect(clouds.some((c) => c.flip)).toBe(true);
    expect(clouds.some((c) => !c.flip)).toBe(true);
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
    expect(SKY_FRAG).toContain("float paintWash(vec2 q)"); // 拼接了共用的 PAINT_GLSL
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
    expect(SKY_FRAG).toContain("vec2 q = 5.0 * dir.xz / (1.0 + max(dir.y, -0.3))");
    expect(SKY_FRAG).toContain("k = clamp(k + skyWash * uPaintAmt.x");
    expect(SKY_FRAG).toContain("float k = 0.88 * pow("); // 渐变上限留余量，高天的晕染两个方向都能起伏
    const main = SKY_FRAG.slice(SKY_FRAG.indexOf("void main"));
    expect(main).not.toContain("dFdx");
    expect(main).not.toContain("paintWash(");
    // 晕染的噪声用整数哈希（uint 运算，格点值处处精确一致）：共用的 fract 型哈希在回绕点上会让同一个格点从相邻两个格子里算出相差 1.0 的值，天上出现直边
    expect(main).not.toContain("paintNoise(");
    expect(SKY_FRAG).toContain("uvec2 u = uvec2(ivec2(p));");
    expect(SKY_FRAG).toContain("skyNoise(r2 * q * 4.0 + 7.0)");
    expect(SKY_FRAG).not.toMatch(/sin\s*\(dot/);
  });
  it("the cloud shaders drift from a shared time uniform and per-vertex speed, discard the transparent texels, and gate paint by uPaint", () => {
    const span = (CLOUD_FIELD.xMax - CLOUD_FIELD.xMin).toFixed(1);
    expect(CLOUD_VERT).toContain(`mod(aAnchor.x - ${CLOUD_FIELD.xMin.toFixed(1)} + uTime * aAnchor.w, ${span})`);
    expect(CLOUD_FRAG).toContain("if (t.a < 0.5) discard;");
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
    expect(skyMesh.renderOrder).toBe(-1);
    expect(skyMesh.frustumCulled).toBe(false);
    expect((skyMesh.material as THREE.ShaderMaterial).depthWrite).toBe(false);
    expect((skyMesh.material as THREE.ShaderMaterial).side).toBe(THREE.BackSide);
    const cm = clouds[0]!.material as THREE.ShaderMaterial;
    expect(clouds[0]!.frustumCulled).toBe(false);
    expect(cm.transparent).toBe(false);
    expect(clouds[0]!.geometry.getAttribute("position").count).toBe(CLOUD_FIELD.count * 4);
    // 整个场景里云只有一个网格、一个材质
    expect(scene.children.filter((o) => o.name.startsWith("cloud"))).toHaveLength(1);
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
      expect(src).toContain("float paintWash(vec2 q)");
      expect(src).toContain("#include <colorspace_fragment>");
      expect(src).not.toMatch(/sin\s*\(dot/);
    }
    expect(SAND_FRAG).toContain("step(shoreFloor(vWorld.xz), uLevel + SHORE_WET_MARGIN)");
    expect(SEA_FRAG).toContain("float depth = uLevel - shoreFloor(vWorld.xz);");
    expect(SEA_FRAG).toContain("if (depth < 0.0) discard;");
  });
  it("the sea edges are anti-aliased with screen-space derivatives: foam bands, crests, dark strokes and glints have no hard step()", () => {
    // 水边的两条沫带：smoothstep over fwidth(depth)，宽度是原来的 1.5 倍（0.03 → 0.045、0.012 → 0.018）
    expect(SEA_FRAG).toContain("float fwD = max(fwidth(depth), 0.00001);");
    expect(SEA_FRAG).toContain("1.0 - smoothstep(0.045 - fwD * 0.5, 0.045 + fwD * 0.5, depth)");
    expect(SEA_FRAG).toContain("1.0 - smoothstep(0.018 - fwD * 0.5, 0.018 + fwD * 0.5, depth)");
    expect(SEA_FRAG).not.toMatch(/step\(depth/);
    // 浪线：以浪峰为中心、宽 wPx 像素的盒子覆盖率，距离用 fwidth(cyc) 换算成像素；宽度 < 1 像素时整体淡出
    expect(SEA_FRAG).toContain("float fw = max(fwidth(cyc), 0.0001);");
    expect(SEA_FRAG).toContain("clamp(wPx * 0.5 + 0.5 - abs(dpx), 0.0, 1.0) * smoothstep(0.0, 1.0, wPx)");
    expect(SEA_FRAG).not.toMatch(/broken/); // 旧的 step(0.45, noise) 断线
    // 反光：格子里的软边小椭圆，边缘宽度来自 fwidth（并限幅，格子边上的导数跳变不会放大）
    expect(SEA_FRAG).toContain("float gaa = min(fwidth(gl), 0.6);");
    expect(SEA_FRAG).toContain("1.0 - smoothstep(1.0 - gaa, 1.0 + gaa, gl)");
    // 反光仍然只在朝太阳的扇形里，且仍是格子噪声的稀疏取样
    expect(SEA_FRAG).toContain("step(shoreHash(gi), 0.40 * path)");
  });
  it("the wave lines undulate (high-frequency along-shore phase noise), break into segments, thin out with distance, and have a dark stroke behind the crest", () => {
    expect(SEA_FRAG).toContain("float und = ");
    expect(SEA_FRAG).toContain("n * 4.0 + und");
    expect(SEA_FRAG).toContain("float seg = smoothstep(0.33, 0.58, shoreNoise(");
    expect(SEA_FRAG).toContain("float keep = step(shoreHash(vec2(waveId, 7.0)), mix(0.45, 1.0, thick));");
    expect(SEA_FRAG).toContain("float wPx = mix(1.4, 5.0, thick) * seg");
    expect(SEA_FRAG).toContain("* horizon;"); // 靠近地平线时在混叠之前就消失
    expect(SEA_FRAG).toContain("col = mix(col, uStroke, dark * 0.55);");
    // 深色一笔画在白线之前（白线盖在它上面）
    expect(SEA_FRAG.indexOf("uStroke, dark")).toBeLessThan(SEA_FRAG.indexOf("uFoam, crest"));
    // 深色一笔在海一侧（dpx 为负的一侧）
    expect(SEA_FRAG).toContain("float behind = -dpx - (wPx * 0.5 + 0.5);");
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
  it("the sky below the horizon is the far-sea colour (no gap showing the background colour between the sea's far edge and the horizon)", () => {
    expect(SKY_FRAG).toContain("dir.y < 0.0 ? uSea");
    const scene = new THREE.Scene();
    createOutdoor(scene);
    const m = (find(scene, "sky") as THREE.Mesh).material as THREE.ShaderMaterial;
    expect((m.uniforms.uSea!.value as THREE.Color).getHex()).toBe(new THREE.Color(FLAT.seaFar).getHex());
  });
});
