import { expect, test } from "vitest";
import { DIMS, LAYOUT } from "../layout";
import { SUN, sunDir, sunlit } from "./sun";

// 太阳的两个角是整幅画面的前提：光斑的位置、每一条影子、灯光门的探针位置（probes.ts 全部由它推出）都跟着它走。
// 要改它：重跑 npm run gate 并在 tools/gate.json 的 changelog 里记一条（改动前后的读数）、重看全部截图（npm run shots）、
// 重跑 npm run exports（blender/layout.json 等导出物）。只改这里的数字而不做这些，就是这条测试要拦的事。
test("the sun is pinned: azimuth 25 deg (from south toward east), elevation 32 deg", () => {
  expect(SUN).toEqual({ azimuthDeg: 25, elevationDeg: 32 });
  const d = sunDir();
  const rad = Math.PI / 180;
  expect(d.x).toBeCloseTo(Math.sin(25 * rad) * Math.cos(32 * rad), 12);
  expect(d.y).toBeCloseTo(Math.sin(32 * rad), 12);
  expect(d.z).toBeCloseTo(Math.cos(25 * rad) * Math.cos(32 * rad), 12);
});

test("sunDir is a unit vector pointing up, towards the sea and a little east", () => {
  const d = sunDir();
  expect(Math.hypot(d.x, d.y, d.z)).toBeCloseTo(1);
  expect(d.y).toBeGreaterThan(0.5);
  expect(d.z).toBeGreaterThan(d.x);
  expect(d.x).toBeGreaterThan(0);
});

test("the floor behind a south window is sunlit", () => {
  expect(sunlit(LAYOUT, { x: 7.75, y: 0, z: 8.0 })).toBe(true); // 窗 3 的光斑在 z 5.75–8.88 一带（仰角 32°）
});

test("deep in the room, and behind a pier between windows, is in shade", () => {
  expect(sunlit(LAYOUT, { x: 7.5, y: 0, z: 5.0 })).toBe(false);
  expect(sunlit(LAYOUT, { x: 6.2, y: 0, z: 7.6 })).toBe(false);
});

test("the open terrace is sunlit; the low rail does not shade it", () => {
  expect(sunlit(LAYOUT, { x: 18, y: 0, z: 8.5 })).toBe(true);
});

test("sunlit agrees with the exact two-face formula for the 3rd south window (3 cm inside / outside)", () => {
  const wall = LAYOUT.walls.find((w) => w.id === "lib-s")!;
  const o = wall.openings[2]!;
  const az = (SUN.azimuthDeg * Math.PI) / 180;
  const el = (SUN.elevationDeg * Math.PI) / 180;
  const T = Math.tan(az); // x drift per metre of z travelled
  const K = Math.tan(el) / Math.cos(az); // height gained per metre of z travelled
  const faces = [wall.at - DIMS.wallThickness / 2, wall.at + DIMS.wallThickness / 2];
  const xLimits = (z: number) => ({
    lo: Math.max(...faces.map((f) => o.from - (f - z) * T)),
    hi: Math.min(...faces.map((f) => o.to - (f - z) * T)),
  });
  const zLo = Math.max(...faces.map((f) => f - o.head / K)); // north edge of the patch (lintel)
  const zHi = Math.min(...faces.map((f) => f - o.sill / K)); // south edge of the patch (sill)

  // 沿窗洞边缘扫描多个位置（3 cm 和 1 cm），避免恰好落在采样步长的"好相位"上。
  for (const d of [0.03, 0.01]) {
  for (let z = 7.6; z <= 8.61; z += 0.1) {
    const { lo, hi } = xLimits(z);
    expect(sunlit(LAYOUT, { x: lo + d, y: 0, z }), `west inside d=${d} z=${z.toFixed(2)}`).toBe(true);
    expect(sunlit(LAYOUT, { x: lo - d, y: 0, z }), `west outside d=${d} z=${z.toFixed(2)}`).toBe(false);
    expect(sunlit(LAYOUT, { x: hi - d, y: 0, z }), `east inside d=${d} z=${z.toFixed(2)}`).toBe(true);
    expect(sunlit(LAYOUT, { x: hi + d, y: 0, z }), `east outside d=${d} z=${z.toFixed(2)}`).toBe(false);
  }

  // 光斑随 z 向西 / 东漂移（每米 tan 方位角），南北两缘各取自己那一行的中点：高度角越低，两缘离得越远，用同一个 x 会扫出光斑
  const centreAt = (z: number) => {
    const m = xLimits(z);
    return (m.lo + m.hi) / 2;
  };
  for (const edge of ["sill", "lintel"] as const) {
    const ze = edge === "sill" ? zHi : zLo;
    const xc = centreAt(ze);
    for (let x = xc - 0.5; x <= xc + 0.51; x += 0.1) {
      const at = `x=${x.toFixed(2)}`;
      if (edge === "sill") {
        expect(sunlit(LAYOUT, { x, y: 0, z: zHi - d }), `sill inside d=${d} ${at}`).toBe(true);
        expect(sunlit(LAYOUT, { x, y: 0, z: zHi + d }), `sill outside d=${d} ${at}`).toBe(false);
      } else {
        expect(sunlit(LAYOUT, { x, y: 0, z: zLo + d }), `lintel inside d=${d} ${at}`).toBe(true);
        expect(sunlit(LAYOUT, { x, y: 0, z: zLo - d }), `lintel outside d=${d} ${at}`).toBe(false);
      }
    }
  }
  }
});
