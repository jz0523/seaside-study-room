import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { STILL_T } from "./clock";
import { FLAT } from "./palette";
import { SHORE } from "../layout";
import { SEA_LEVEL, beachHeight, washAt } from "./shore";
import {
  CLOUD_ASPECT,
  CLOUD_BASE_Y,
  CLOUD_FIELD,
  CLOUD_SEED,
  CLOUD_SHAPES,
  CLOUD_TEX,
  SAND_FRAG,
  SEA_FRAG,
  SKY_FRAG,
  cloudAt,
  cloudLayout,
  cloudPixels,
  cloudShape,
  createOutdoor,
  injectCloudFragment,
  sandGeometry,
} from "./outdoor";

describe("clouds", () => {
  it("lays out the same clouds for the same seed", () => {
    expect(cloudLayout(7)).toEqual(cloudLayout(7));
    expect(cloudLayout(7)).not.toEqual(cloudLayout(8));
  });
  it("keeps every cloud above the horizon band and south of the building", () => {
    for (const seed of [7, 8, 99, CLOUD_SEED]) {
      for (const c of cloudLayout(seed)) {
        expect(c.y).toBeGreaterThanOrEqual(CLOUD_FIELD.yMin);
        expect(c.y).toBeLessThanOrEqual(CLOUD_FIELD.yMax);
        expect(c.z).toBeGreaterThanOrEqual(CLOUD_FIELD.zMin);
        expect(c.z).toBeLessThanOrEqual(CLOUD_FIELD.zMax);
        expect(c.width).toBeGreaterThan(20);
        expect(c.speed).toBeGreaterThanOrEqual(0.25);
        expect(c.speed).toBeLessThanOrEqual(0.6);
        expect(c.x).toBeGreaterThanOrEqual(CLOUD_FIELD.xMin);
        expect(c.x).toBeLessThan(CLOUD_FIELD.xMax);
      }
    }
    expect(cloudLayout(7)).toHaveLength(CLOUD_FIELD.count);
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
    it(`shape ${s}: neighbouring circles overlap heavily and the flat base is derived from them`, () => {
      const sh = cloudShape(s);
      for (let i = 1; i < sh.blobs.length; i++) {
        const a = sh.blobs[i - 1]!;
        const b = sh.blobs[i]!;
        // 圆心在 x 方向上的步进 ≤ 0.78 个（较小的）半径；归一化是整体缩放，比值不变
        expect(b.cx - a.cx).toBeLessThanOrEqual(0.78 * Math.min(a.r, b.r) + 1e-9);
        expect(b.cx).toBeGreaterThan(a.cx);
      }
      // 下边 = 最高的圆底，上边 = 最低的圆心，左右 = 最外两个圆心：不是独立取值
      expect(sh.rect.y0).toBeCloseTo(Math.max(...sh.blobs.map((b) => b.cy - b.r)), 12);
      expect(sh.base).toBeCloseTo(CLOUD_BASE_Y, 9);
      expect(sh.rect.y1).toBeCloseTo(Math.min(...sh.blobs.map((b) => b.cy)), 12);
      expect(sh.rect.x0).toBeCloseTo(sh.blobs[0]!.cx, 12);
      expect(sh.rect.x1).toBeCloseTo(sh.blobs[sh.blobs.length - 1]!.cx, 12);
      expect(sh.rect.y1).toBeGreaterThan(sh.rect.y0);
      // 整朵云留在贴图里并有边距
      for (const b of sh.blobs) {
        expect(b.cx - b.r).toBeGreaterThan(0.02);
        expect(b.cx + b.r).toBeLessThan(0.98);
      }
      expect(sh.top).toBeLessThan(CLOUD_ASPECT - 0.03);
    });
    it(`shape ${s}: pixels are two palette values, the border is transparent (no rectangular edge) and the base is flat`, () => {
      const { w, h } = CLOUD_TEX;
      const px = cloudPixels(s);
      expect(px.length).toBe(w * h * 4);
      const a = (i: number, j: number) => px[(j * w + i) * 4 + 3]!;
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
      for (let k = 0; k < px.length; k += 4) {
        seen.add((px[k]! << 16) | (px[k + 1]! << 8) | px[k + 2]!);
        if (px[k + 3]! >= 128) opaque++;
      }
      expect([...seen].sort()).toEqual([FLAT.cloud, FLAT.cloudShade].sort());
      // 云占贴图的一大块，但不是全部
      expect(opaque / (w * h)).toBeGreaterThan(0.2);
      expect(opaque / (w * h)).toBeLessThan(0.7);
      // 平底：贴图最下面那一行不透明像素（略高于 base 的一行）的数量远多于 base 之下
      const rowOpaque = (j: number) => {
        let n = 0;
        for (let i = 0; i < w; i++) if (a(i, j) >= 128) n++;
        return n;
      };
      const baseRow = Math.round(CLOUD_BASE_Y * w);
      expect(rowOpaque(baseRow - 6)).toBe(0);
      expect(rowOpaque(baseRow + 6)).toBeGreaterThan(w * 0.3);
      // 暗部在下半部：最下面一行不透明像素里暗色占多数，最高处的不透明像素全是亮色
      const shadeShare = (j: number) => {
        let dim = 0;
        let n = 0;
        for (let i = 0; i < w; i++)
          if (a(i, j) >= 128) {
            n++;
            if (px[(j * w + i) * 4 + 2]! === (FLAT.cloudShade & 255)) dim++;
          }
        return n ? dim / n : 0;
      };
      expect(shadeShare(baseRow + 6)).toBeGreaterThan(0.7);
      expect(shadeShare(Math.round(cloudShape(s).top * w) - 8)).toBe(0);
    });
  }
  it("the cloud colours come from the palette and the shade is cooler (bluer relative to red) than the lit value", () => {
    const r = (c: number) => (c >> 16) & 255;
    const b = (c: number) => c & 255;
    expect(b(FLAT.cloudShade) - r(FLAT.cloudShade)).toBeGreaterThan(b(FLAT.cloud) - r(FLAT.cloud));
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
  it("the cloud injection adds the paint code before the opaque output and fails loudly when an anchor is missing", () => {
    const src = "#include <common>\nvoid main() {\n#include <opaque_fragment>\n}";
    const out = injectCloudFragment(src);
    expect(out.indexOf("paintGrain(gl_FragCoord.xy)")).toBeLessThan(out.indexOf("#include <opaque_fragment>"));
    expect(out).toContain("outgoingLight *= 1.0 + cloudMod * uPaint;");
    expect(() => injectCloudFragment("void main() {}")).toThrow(/anchor not found/);
  });
});

describe("createOutdoor", () => {
  it("adds one sky dome and one mesh per cloud, shares three textures, and moves the clouds with time", () => {
    const scene = new THREE.Scene();
    const outdoor = createOutdoor(scene);
    const sky = scene.children.filter((o) => o.name === "sky");
    const clouds = scene.children.filter((o): o is THREE.Mesh => o.name === "cloud" && o instanceof THREE.Mesh);
    expect(sky).toHaveLength(1);
    expect(clouds).toHaveLength(CLOUD_FIELD.count);
    expect(new Set(clouds.map((m) => (m.material as THREE.MeshBasicMaterial).map)).size).toBeLessThanOrEqual(CLOUD_SHAPES);
    const skyMesh = sky[0] as THREE.Mesh;
    expect(skyMesh.renderOrder).toBe(-1);
    expect(skyMesh.frustumCulled).toBe(false);
    expect((skyMesh.material as THREE.ShaderMaterial).depthWrite).toBe(false);
    expect((skyMesh.material as THREE.ShaderMaterial).side).toBe(THREE.BackSide);
    // 云朝北（法线 −z），平底在 c.y 之上
    for (const m of clouds) {
      const nz = m.geometry.getAttribute("normal");
      for (let i = 0; i < nz.count; i++) expect(nz.getZ(i)).toBeCloseTo(-1, 6); // 旋转烘进了几何：正面朝 −z（朝建筑）
      expect((m.material as THREE.MeshBasicMaterial).alphaTest).toBe(0.5);
      expect((m.material as THREE.MeshBasicMaterial).transparent).toBe(false);
    }
    const x0 = clouds.map((m) => m.position.x);
    outdoor.update(0);
    const at0 = clouds.map((m) => m.position.x);
    outdoor.update(STILL_T);
    const atStill = clouds.map((m) => m.position.x);
    expect(atStill).not.toEqual(at0);
    outdoor.update(STILL_T);
    expect(clouds.map((m) => m.position.x)).toEqual(atStill); // 同一个 t 同一个位置：冻结就是不变
    expect(x0).toHaveLength(CLOUD_FIELD.count);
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
  it("the sky below the horizon is the far-sea colour (no gap showing the background colour between the sea's far edge and the horizon)", () => {
    expect(SKY_FRAG).toContain("dir.y < 0.0 ? uSea");
    const scene = new THREE.Scene();
    createOutdoor(scene);
    const m = (find(scene, "sky") as THREE.Mesh).material as THREE.ShaderMaterial;
    expect((m.uniforms.uSea!.value as THREE.Color).getHex()).toBe(new THREE.Color(FLAT.seaFar).getHex());
  });
});
