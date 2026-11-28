import { describe, expect, test } from "vitest";
import { LAYOUT } from "../layout";
import { buildNav, isFree } from "../nav/nav";
import { CEILING_CLEARANCE, MIN_CAMERA_DISTANCE, SEATED_YAW_RANGE, distance, firstPersonPose, lookDir, thirdPersonPose, wrapAngle } from "./math";
import { BLEND_TIME, CameraRig, FIRST_DEFAULT_PITCH, FOCUS_DROP, SEATED_DEFAULT_PITCH, THIRD_DEFAULT_PITCH } from "./rig";

const wallNav = buildNav(LAYOUT, { radius: 0.2, wallsOnly: true });
const player = { pos: { x: 7, z: 7 }, eyeY: 1.25 };

describe("CameraRig", () => {
  test("starts in third person; toggle flips the mode and resets pitch", () => {
    const rig = new CameraRig();
    expect(rig.mode).toBe("third");
    expect(rig.toggle()).toBe("first");
    expect(rig.pitch).toBeCloseTo(-0.1);
    expect(rig.toggle()).toBe("third");
    expect(rig.pitch).toBeCloseTo(THIRD_DEFAULT_PITCH);
  });

  test("third person: dragging right orbits so the view turns right (yaw decreases)", () => {
    const rig = new CameraRig();
    rig.drag(100, 0);
    expect(rig.yaw).toBeCloseTo(-0.5);
    rig.drag(0, 100);
    expect(rig.pitch).toBeCloseTo(THIRD_DEFAULT_PITCH - 0.5);
    rig.drag(0, 10000);
    expect(rig.pitch).toBeCloseTo(-1.1);
    rig.drag(0, -10000);
    expect(rig.pitch).toBeCloseTo(-0.05);
  });

  test("first person: the view follows the mouse (drag right turns right, drag down looks down)", () => {
    const rig = new CameraRig();
    rig.toggle();
    const before = lookDir(rig.yaw, rig.pitch);
    // 屏幕右方 = 视线 × 上（three.js 右手系，y 向上）= (-d.z, 0, d.x)，即视线绕竖直轴从上往下看顺时针转 90°。
    const right = { x: -before.z, z: before.x };
    rig.drag(100, 0);
    expect(rig.yaw).toBeCloseTo(-0.5);
    const after = lookDir(rig.yaw, rig.pitch);
    expect(after.x * right.x + after.z * right.z).toBeGreaterThan(0.4); // sin 0.5 ≈ 0.48
    const p0 = rig.pitch;
    rig.drag(0, 100);
    expect(rig.pitch).toBeCloseTo(p0 - 0.5);
    expect(lookDir(rig.yaw, rig.pitch).y).toBeLessThan(after.y);
  });

  test("seated in first person: the view follows the mouse too, within the seat clamp", () => {
    const rig = new CameraRig();
    rig.toggle(); // 2026-11-28 起入座保持视角：这一条测的是第一人称的座位视线，先切到第一人称再坐
    rig.enterSeat(0);
    const right = { x: -1, z: 0 }; // 座位朝 +z 时，屏幕右方是 -x
    rig.drag(100, 0);
    const d = lookDir(rig.yaw, rig.pitch);
    expect(d.x * right.x + d.z * right.z).toBeGreaterThan(0.4);
    const y0 = d.y;
    rig.drag(0, 100);
    expect(rig.pitch).toBeLessThan(-0.12);
    expect(lookDir(rig.yaw, rig.pitch).y).toBeLessThan(y0);
  });

  test("zoom is clamped", () => {
    const rig = new CameraRig();
    rig.zoom(100000);
    expect(rig.dist).toBe(5);
    rig.zoom(-100000);
    expect(rig.dist).toBe(1.6);
  });

  test("entering a seat in first person faces the seat and limits the look; standing up stays in first person", () => {
    const rig = new CameraRig();
    rig.toggle();
    rig.enterSeat(Math.PI);
    expect(rig.mode).toBe("first");
    expect(rig.yaw).toBe(Math.PI);
    rig.drag(500, 0);
    expect(rig.yaw).toBeCloseTo(Math.PI - 1.75);
    rig.leaveSeat();
    expect(rig.mode).toBe("first");
    expect(rig.pitch).toBeCloseTo(FIRST_DEFAULT_PITCH);
  });

  test("the first update snaps; later updates ease towards the target", () => {
    const rig = new CameraRig();
    const target = thirdPersonPose({ x: 7, y: 1.1, z: 7 }, rig.yaw, rig.pitch, rig.dist, wallNav);
    const first = rig.update(1 / 60, player, wallNav);
    expect(first.pose.pos.x).toBeCloseTo(target.pos.x);
    expect(first.pose.pos.z).toBeCloseTo(target.pos.z);
    expect(first.hideAvatar).toBe(false);

    rig.toggle();
    const mid = rig.update(1 / 60, player, wallNav);
    expect(mid.hideAvatar).toBe(false); // 还在过渡途中
    let last = mid;
    for (let i = 0; i < 180; i++) last = rig.update(1 / 60, player, wallNav);
    expect(last.pose.pos.x).toBeCloseTo(7, 2);
    expect(last.pose.pos.y).toBeCloseTo(1.25, 2);
    expect(last.pose.pos.z).toBeCloseTo(7, 2);
    expect(last.hideAvatar).toBe(true);
  });
});

const at = (x: number, z: number) => ({ pos: { x, z }, eyeY: 1.25 });
const focusOf = (x: number, z: number) => ({ x, y: 1.25 - 0.15, z });
const finite = (p: { pos: object; target: object }) =>
  [...Object.values(p.pos), ...Object.values(p.target)].every((v) => Number.isFinite(v as number));

function settled(mode: "third" | "first" = "third", x = 7, z = 7): CameraRig {
  const rig = new CameraRig();
  if (mode === "first") rig.toggle();
  rig.snap();
  for (let i = 0; i < 240; i++) rig.update(1 / 60, at(x, z), wallNav);
  return rig;
}

describe("CameraRig robustness", () => {
  test("bad time steps leave the pose untouched and finite", () => {
    const rig = new CameraRig();
    const base = rig.update(1 / 60, player, wallNav).pose;
    for (const dt of [NaN, -1, 0, Infinity]) {
      const r = rig.update(dt, player, wallNav);
      expect(finite(r.pose)).toBe(true);
      expect(r.pose).toEqual(base);
    }
    const next = rig.update(1 / 60, player, wallNav);
    expect(finite(next.pose)).toBe(true);
  });

  test("first-person look follows the drag immediately", () => {
    const rig = settled("first");
    rig.drag(300, 40);
    const { pose } = rig.update(1 / 60, player, wallNav);
    const d = lookDir(rig.yaw, rig.pitch);
    expect(Math.abs(pose.target.x - pose.pos.x - d.x)).toBeLessThan(1e-9);
    expect(Math.abs(pose.target.y - pose.pos.y - d.y)).toBeLessThan(1e-9);
    expect(Math.abs(pose.target.z - pose.pos.z - d.z)).toBeLessThan(1e-9);
  });

  test("third person follows the player rigidly", () => {
    const rig = settled("third");
    const a = rig.update(1 / 60, at(7, 7), wallNav).pose;
    const f0 = focusOf(7, 7);
    const b = rig.update(1 / 60, at(7, 7.5), wallNav).pose;
    const f1 = focusOf(7, 7.5);
    expect(Math.abs(b.pos.x - f1.x - (a.pos.x - f0.x))).toBeLessThan(1e-9);
    expect(Math.abs(b.pos.y - f1.y - (a.pos.y - f0.y))).toBeLessThan(1e-9);
    expect(Math.abs(b.pos.z - f1.z - (a.pos.z - f0.z))).toBeLessThan(1e-9);
  });

  test("a wall pulls the camera in at once; leaving it releases gradually", () => {
    const rig = settled("third");
    const pulled = rig.update(1 / 60, at(7, 0.6), wallNav).pose;
    const dPulled = distance(pulled.pos, focusOf(7, 0.6));
    expect(isFree(wallNav, pulled.pos.x, pulled.pos.z) || Math.abs(dPulled - MIN_CAMERA_DISTANCE) < 1e-9).toBe(true);
    expect(dPulled).toBeLessThan(1);

    let prev = distance(rig.update(1 / 60, at(7, 7), wallNav).pose.pos, focusOf(7, 7));
    expect(prev).toBeLessThan(3.6);
    expect(prev).toBeGreaterThan(dPulled);
    for (let i = 0; i < 180; i++) {
      const d = distance(rig.update(1 / 60, at(7, 7), wallNav).pose.pos, focusOf(7, 7));
      expect(d).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = d;
    }
    expect(Math.abs(prev - 3.6)).toBeLessThan(0.01);
  });

  test("transitions are frame-rate independent", () => {
    const run = (n: number, dt: number) => {
      const rig = settled("third");
      rig.toggle();
      let r = rig.update(0, player, wallNav);
      for (let i = 0; i < n; i++) r = rig.update(dt, player, wallNav);
      return r.pose;
    };
    const a = run(9, 1 / 30);
    const b = run(36, 1 / 120);
    for (const k of ["x", "y", "z"] as const) {
      expect(Math.abs(a.pos[k] - b.pos[k])).toBeLessThan(1e-6);
      expect(Math.abs(a.target[k] - b.target[k])).toBeLessThan(1e-6);
    }
  });

  test("hideAvatar has hysteresis between 0.9 and 1.05", () => {
    const eye = { x: 7, y: 1.25, z: 7 };
    const rig = settled("third");
    rig.toggle();
    let inBandDown = 0;
    for (let i = 0; i < 4000; i++) {
      const r = rig.update(0.002, player, wallNav);
      const d = distance(r.pose.pos, eye);
      if (d < 0.9) expect(r.hideAvatar).toBe(true);
      if (d > 1.05) expect(r.hideAvatar).toBe(false);
      if (d >= 0.9 && d <= 1.05) {
        inBandDown++;
        expect(r.hideAvatar).toBe(false); // 还没越过 0.9，保持显示
      }
    }
    expect(inBandDown).toBeGreaterThan(0);
    expect(rig.update(0.002, player, wallNav).hideAvatar).toBe(true);

    rig.toggle();
    let inBandUp = 0;
    for (let i = 0; i < 4000; i++) {
      const r = rig.update(0.002, player, wallNav);
      const d = distance(r.pose.pos, eye);
      if (d < 0.9) expect(r.hideAvatar).toBe(true);
      if (d >= 0.9 && d <= 1.05) {
        inBandUp++;
        expect(r.hideAvatar).toBe(true); // 回程在带内保持隐藏
      }
      if (d > 1.05) expect(r.hideAvatar).toBe(false);
    }
    expect(inBandUp).toBeGreaterThan(0);
  });

  test("seated: free orbit then toggle back to first re-clamps the look", () => {
    const rig = new CameraRig();
    rig.enterSeat(0);
    expect(rig.mode).toBe("third"); // 第三人称坐下仍是第三人称（原来是先坐成第一人称、再切到第三人称）
    rig.drag(2000, 0);
    expect(Math.abs(wrapAngle(rig.yaw))).toBeGreaterThan(SEATED_YAW_RANGE);
    expect(rig.toggle()).toBe("first");
    expect(Math.abs(wrapAngle(rig.yaw))).toBeLessThanOrEqual(SEATED_YAW_RANGE + 1e-9);
    expect(rig.pitch).toBeCloseTo(-0.12);
  });

  test("leaveSeat clears the seat clamp", () => {
    const rig = new CameraRig();
    rig.toggle(); // 第一人称坐下、起身（仍是第一人称），然后拖：不再受座位视线限制
    rig.enterSeat(0);
    rig.leaveSeat();
    expect(rig.mode).toBe("first");
    const before = rig.yaw;
    rig.drag(1000, 0);
    expect(rig.yaw - before).toBeCloseTo(-5);
  });

  test("toggling does not make the camera pop", () => {
    const rig = settled("third");
    rig.drag(0, 90);
    expect(rig.pitch).toBeCloseTo(THIRD_DEFAULT_PITCH - 0.45);
    const before = rig.update(1 / 60, player, wallNav).pose.pos;
    rig.toggle();
    const after = rig.update(1 / 60, player, wallNav).pose.pos;
    expect(distance(before, after)).toBeLessThan(0.7);
  });

  test("sweep: the third-person camera stays inside the building, under the ceiling, and off the walls", () => {
    const grid = buildNav(LAYOUT);
    let n = 0;
    let checked = 0;
    for (let j = 0; j < grid.rows; j++) {
      for (let i = 0; i < grid.cols; i++) {
        if (grid.blocked[j * grid.cols + i]) continue;
        if (n++ % 7 !== 0) continue;
        const x = (i + 0.5) * grid.cell;
        const z = (j + 0.5) * grid.cell;
        for (let k = 0; k < 8; k++) {
          for (const pitch of [THIRD_DEFAULT_PITCH, -1.0]) {
            const rig = new CameraRig();
            rig.yaw = (k / 8) * Math.PI * 2;
            rig.pitch = pitch;
            const { pose } = rig.update(1 / 60, at(x, z), wallNav);
            checked++;
            const inside = LAYOUT.rooms.some(
              (r) => pose.pos.x >= r.rect.x0 && pose.pos.x <= r.rect.x1 && pose.pos.z >= r.rect.z0 && pose.pos.z <= r.rect.z1,
            );
            if (!inside) throw new Error(`outside rooms: ${x},${z} yaw${k} pitch${pitch} -> ${pose.pos.x},${pose.pos.z}`);
            expect(pose.pos.y).toBeLessThanOrEqual(CEILING_CLEARANCE + 1e-9);
            const f = focusOf(x, z);
            const len = Math.hypot(pose.pos.x - f.x, pose.pos.z - f.z);
            const steps = Math.ceil(len / 0.05);
            for (let s = 1; s <= steps; s++) {
              const dd = Math.min(s * 0.05, len);
              if (dd <= MIN_CAMERA_DISTANCE) continue;
              const px = f.x + ((pose.pos.x - f.x) * dd) / len;
              const pz = f.z + ((pose.pos.z - f.z) * dd) / len;
              if (!isFree(wallNav, px, pz)) throw new Error(`blocked sample: ${x},${z} yaw${k} pitch${pitch} at ${dd}`);
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

describe("CameraRig seat transitions", () => {
  const eyeAt = (x: number, z: number, eyeY: number) => ({ x, y: eyeY, z });
  const viewDir = (p: { pos: { x: number; y: number; z: number }; target: { x: number; y: number; z: number } }) => {
    const v = [p.target.x - p.pos.x, p.target.y - p.pos.y, p.target.z - p.pos.z];
    const n = Math.hypot(v[0]!, v[1]!, v[2]!);
    return { v: v.map((c) => c / n), n };
  };
  const angleBetween = (a: number[], b: number[]) => Math.acos(Math.min(1, Math.max(-1, a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!)));
  const pl = at(7, 7);
  const player12 = { pos: { x: 7, z: 7 }, eyeY: 1.2 };

  for (const seatYaw of [Math.PI, Math.PI / 2, -Math.PI / 2]) {
    test(`sitting from third person never teleports or degenerates (seat yaw ${seatYaw.toFixed(2)})`, () => {
      const rig = new CameraRig();
      rig.snap();
      let prev = rig.update(1 / 60, player12, wallNav).pose;
      for (let i = 0; i < 120; i++) prev = rig.update(1 / 60, player12, wallNav).pose;
      rig.enterSeat(seatYaw);
      for (let i = 0; i < 120; i++) {
        const { pose } = rig.update(1 / 60, player12, wallNav);
        expect(distance(prev.pos, pose.pos)).toBeLessThan(0.6);
        expect(angleBetween(viewDir(prev).v, viewDir(pose).v)).toBeLessThan(0.35);
        expect(Math.abs(viewDir(pose).n - 1)).toBeLessThan(1e-9);
        prev = pose;
      }
      // 2026-11-28：第三人称坐下仍是第三人称，镜头停在身后（朝座位方向、第三人称默认俯仰、原来的距离，遇墙推近）
      expect(rig.mode).toBe("third");
      for (let i = 0; i < 240; i++) prev = rig.update(1 / 60, player12, wallNav).pose;
      const want = thirdPersonPose({ x: 7, y: 1.2 - FOCUS_DROP, z: 7 }, seatYaw, THIRD_DEFAULT_PITCH, 3.6, wallNav);
      for (const k of ["x", "y", "z"] as const) expect(Math.abs(prev.pos[k] - want.pos[k])).toBeLessThan(1e-3);
      const wantDir = lookDir(seatYaw, THIRD_DEFAULT_PITCH);
      expect(angleBetween(viewDir(prev).v, [wantDir.x, wantDir.y, wantDir.z])).toBeLessThan(1e-6);
    });

    test(`sitting from first person ends at the seat's first-person view (seat yaw ${seatYaw.toFixed(2)})`, () => {
      const rig = new CameraRig();
      rig.toggle();
      rig.snap();
      let prev = rig.update(1 / 60, player12, wallNav).pose;
      rig.enterSeat(seatYaw);
      for (let i = 0; i < 120; i++) {
        const { pose } = rig.update(1 / 60, player12, wallNav);
        expect(distance(prev.pos, pose.pos)).toBeLessThan(0.6);
        expect(angleBetween(viewDir(prev).v, viewDir(pose).v)).toBeLessThan(0.35);
        prev = pose;
      }
      const want = firstPersonPose(eyeAt(7, 7, 1.2), seatYaw, SEATED_DEFAULT_PITCH);
      for (const k of ["x", "y", "z"] as const) {
        expect(Math.abs(prev.pos[k] - want.pos[k])).toBeLessThan(1e-3);
        expect(Math.abs(prev.target[k] - want.target[k])).toBeLessThan(1e-3);
      }
    });
  }

  test("sitting from first person turns the view smoothly", () => {
    const rig = settled("first");
    const old = rig.update(1 / 60, pl, wallNav).pose;
    expect(rig.pitch).toBeCloseTo(-0.1);
    rig.enterSeat(1.5);
    expect(rig.yaw).toBe(1.5);
    let prev = viewDir(old).v;
    let p = rig.update(1 / 60, pl, wallNav).pose;
    expect(angleBetween(prev, viewDir(p).v)).toBeLessThan(0.3);
    prev = viewDir(p).v;
    for (let i = 0; i < 120; i++) {
      p = rig.update(1 / 60, pl, wallNav).pose;
      const v = viewDir(p).v;
      expect(angleBetween(prev, v)).toBeLessThan(0.3);
      prev = v;
    }
    const d = lookDir(1.5, -0.12);
    expect(angleBetween(prev, [d.x, d.y, d.z])).toBeLessThan(1e-6);
  });

  test("entering a seat turns the short way round", () => {
    const rig = new CameraRig();
    rig.yaw = 3.0;
    rig.snap();
    let prev = rig.update(1 / 60, pl, wallNav).pose;
    for (let i = 0; i < 60; i++) prev = rig.update(1 / 60, pl, wallNav).pose;
    rig.enterSeat(-3.0);
    let total = 0;
    for (let i = 0; i < 120; i++) {
      const { pose } = rig.update(1 / 60, pl, wallNav);
      total += angleBetween(viewDir(prev).v, viewDir(pose).v);
      prev = pose;
    }
    expect(total).toBeLessThan(1);
  });

  test("blending stays inside the building, under the ceiling, and off the walls", () => {
    const grid = buildNav(LAYOUT);
    let n = 0;
    let checked = 0;
    for (let j = 0; j < grid.rows; j++) {
      for (let i = 0; i < grid.cols; i++) {
        if (grid.blocked[j * grid.cols + i]) continue;
        if (n++ % 5 !== 0) continue;
        const x = (i + 0.5) * grid.cell;
        const z = (j + 0.5) * grid.cell;
        for (let k = 0; k < 8; k++) {
          const yaw = (k / 8) * Math.PI * 2;
          const rig = new CameraRig();
          rig.yaw = yaw;
          rig.update(1 / 60, at(x, z), wallNav);
          rig.enterSeat(yaw + Math.PI);
          if (k % 2 === 1) rig.toggle(); // 一半坐下后立刻切到第一人称：第三 → 第一人称的过渡也要在墙内
          for (let f = 0; f < 40; f++) {
            const { pose } = rig.update(1 / 60, at(x, z), wallNav);
            checked++;
            const inside = LAYOUT.rooms.some(
              (r) => pose.pos.x >= r.rect.x0 && pose.pos.x <= r.rect.x1 && pose.pos.z >= r.rect.z0 && pose.pos.z <= r.rect.z1,
            );
            if (!inside) throw new Error(`outside rooms: ${x},${z} yaw${k} frame${f} -> ${pose.pos.x},${pose.pos.z}`);
            expect(pose.pos.y).toBeLessThanOrEqual(CEILING_CLEARANCE + 1e-9);
            const near = Math.hypot(pose.pos.x - x, pose.pos.z - z) <= MIN_CAMERA_DISTANCE + 1e-9;
            if (!near && !isFree(wallNav, pose.pos.x, pose.pos.z)) throw new Error(`in a wall: ${x},${z} yaw${k} frame${f} -> ${pose.pos.x},${pose.pos.z}`);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(10000);
  }, 30000);

  test("setting yaw directly in third person moves the camera", () => {
    const rig = new CameraRig();
    rig.yaw = Math.PI / 2;
    const { pose } = rig.update(1 / 60, pl, wallNav);
    const want = thirdPersonPose(focusOf(7, 7), Math.PI / 2, THIRD_DEFAULT_PITCH, 3.6, wallNav).pos;
    expect(distance(pose.pos, want)).toBeLessThan(1e-9);
  });

  test("the mode blend takes BLEND_TIME", () => {
    const rig = settled("third");
    rig.toggle();
    const want = firstPersonPose(eyeAt(7, 7, 1.25), rig.yaw, rig.pitch);
    let p = rig.update(0, pl, wallNav).pose;
    for (let i = 0; i < 30; i++) p = rig.update(1 / 60, pl, wallNav).pose;
    expect(distance(p.pos, want.pos)).toBeGreaterThan(0.1);
    for (let i = 0; i < 15; i++) p = rig.update(1 / 60, pl, wallNav).pose;
    for (const k of ["x", "y", "z"] as const) {
      expect(Math.abs(p.pos[k] - want.pos[k])).toBeLessThan(1e-9);
      expect(Math.abs(p.target[k] - want.target[k])).toBeLessThan(1e-9);
    }
    expect(BLEND_TIME).toBe(0.7);
  });

  test("reversing mid-transition is continuous", () => {
    const rig = settled("third");
    const home = rig.update(1 / 60, pl, wallNav).pose.pos;
    rig.toggle();
    let last = home;
    for (let i = 0; i < 12; i++) last = rig.update(1 / 60, pl, wallNav).pose.pos;
    rig.toggle();
    const next = rig.update(1 / 60, pl, wallNav).pose.pos;
    expect(distance(last, next)).toBeLessThan(0.6);
    let p = next;
    for (let i = 0; i < 60; i++) p = rig.update(1 / 60, pl, wallNav).pose.pos;
    expect(distance(p, home)).toBeLessThan(1e-6);
  });
});

describe("CameraRig keeps the view when sitting down and standing up (2026-11-28)", () => {
  const pl = at(7, 7);
  const run = (rig: CameraRig, n = 240) => {
    let r = rig.update(1 / 60, pl, wallNav);
    for (let i = 0; i < n; i++) r = rig.update(1 / 60, pl, wallNav);
    return r;
  };
  const near = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, eps = 1e-3) =>
    (["x", "y", "z"] as const).every((k) => Math.abs(a[k] - b[k]) < eps);
  const dirOf = (p: { pos: { x: number; y: number; z: number }; target: { x: number; y: number; z: number } }) => ({
    x: p.target.x - p.pos.x,
    y: p.target.y - p.pos.y,
    z: p.target.z - p.pos.z,
  });
  const angle = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
    Math.acos(Math.min(1, Math.max(-1, (a.x * b.x + a.y * b.y + a.z * b.z) / (Math.hypot(a.x, a.y, a.z) * Math.hypot(b.x, b.y, b.z)))));

  test("third person: sitting stays third, ends behind facing the seat at the player's own zoom, avatar visible", () => {
    const rig = settled("third");
    rig.zoom(-300); // 3.6 × 0.7 = 2.52 m
    const dist = rig.dist;
    expect(dist).toBeCloseTo(2.52);
    rig.drag(0, 80); // 坐下前俯仰不是默认值：坐下后回到默认
    rig.enterSeat(Math.PI / 2);
    expect(rig.mode).toBe("third");
    expect(rig.seatViewYaw).toBe(Math.PI / 2);
    expect(rig.pitch).toBeCloseTo(THIRD_DEFAULT_PITCH);
    const r = run(rig);
    const want = thirdPersonPose(focusOf(7, 7), Math.PI / 2, THIRD_DEFAULT_PITCH, dist, wallNav);
    expect(want.dist).toBeCloseTo(dist); // 这里身后没有墙：距离就是玩家的缩放
    expect(near(r.pose.pos, want.pos)).toBe(true);
    expect(angle(dirOf(r.pose), lookDir(Math.PI / 2, THIRD_DEFAULT_PITCH))).toBeLessThan(1e-6);
    expect(r.hideAvatar).toBe(false);
    expect(rig.dist).toBe(dist);
  });

  test("third person: the view the caller picks (off to one side, higher) is where the camera settles, and toggling back returns there", () => {
    const rig = settled("third");
    rig.enterSeat(0, { yaw: 0.7, pitch: -0.5 });
    const want = thirdPersonPose(focusOf(7, 7), 0.7, -0.5, 3.6, wallNav);
    expect(near(run(rig).pose.pos, want.pos)).toBe(true);
    rig.toggle();
    run(rig);
    rig.toggle();
    expect(rig.yaw).toBeCloseTo(0.7);
    expect(rig.pitch).toBeCloseTo(-0.5);
    expect(near(run(rig).pose.pos, want.pos)).toBe(true);
  });

  test("seated in third person the seat clamp does not apply; the pitch range is the third-person one", () => {
    const rig = new CameraRig();
    rig.enterSeat(0);
    rig.drag(1000, 0);
    expect(rig.yaw).toBeCloseTo(-5); // 不夹在 ±SEATED_YAW_RANGE 里
    rig.drag(0, 10000);
    expect(rig.pitch).toBeCloseTo(-1.1);
    rig.drag(0, -10000);
    expect(rig.pitch).toBeCloseTo(-0.05);
  });

  test("seated in first person the seat clamp still applies", () => {
    const rig = new CameraRig();
    rig.enterSeat(0);
    expect(rig.toggle()).toBe("first");
    rig.drag(-400, 0); // 想往左转 2.0 rad
    expect(rig.yaw).toBeCloseTo(SEATED_YAW_RANGE);
    rig.drag(0, -10000);
    expect(rig.pitch).toBeLessThanOrEqual(0.6 + 1e-9);
  });

  test("seated: toggling both ways is smooth and lands on the seat's first-person view / behind the player", () => {
    const rig = settled("third");
    rig.enterSeat(Math.PI / 2);
    let prev = run(rig).pose;
    const behind = prev;
    // 第三 → 第一：视线朝座位方向、座位默认俯仰、在眼睛的位置；一路不跳
    expect(rig.toggle()).toBe("first");
    for (let i = 0; i < 60; i++) {
      const { pose } = rig.update(1 / 60, pl, wallNav);
      expect(distance(prev.pos, pose.pos)).toBeLessThan(0.6);
      expect(angle(dirOf(prev), dirOf(pose))).toBeLessThan(0.35);
      prev = pose;
    }
    const fp = firstPersonPose({ x: 7, y: 1.25, z: 7 }, Math.PI / 2, SEATED_DEFAULT_PITCH);
    expect(near(prev.pos, fp.pos) && near(prev.target, fp.target)).toBe(true);
    // 第一人称里转头看一边，再切回第三人称：回到身后（不是转头后的方向），一路不跳
    rig.drag(200, 0);
    prev = rig.update(1 / 60, pl, wallNav).pose;
    expect(rig.toggle()).toBe("third");
    let hidden = true;
    for (let i = 0; i < 120; i++) {
      const r = rig.update(1 / 60, pl, wallNav);
      expect(distance(prev.pos, r.pose.pos)).toBeLessThan(0.6);
      expect(angle(dirOf(prev), dirOf(r.pose))).toBeLessThan(0.35);
      prev = r.pose;
      hidden = r.hideAvatar;
    }
    expect(rig.yaw).toBeCloseTo(Math.PI / 2);
    expect(near(prev.pos, behind.pos)).toBe(true);
    expect(hidden).toBe(false);
  });

  test("standing up keeps the view: third stays third where it was; first stays first, unclamped, pitch eased back to the first-person default", () => {
    const third = settled("third");
    third.enterSeat(Math.PI / 2);
    run(third);
    third.drag(100, 0);
    const yaw = third.yaw;
    third.leaveSeat();
    expect(third.mode).toBe("third");
    expect(third.yaw).toBe(yaw);
    expect(third.seatViewYaw).toBeNull();

    const first = settled("first");
    first.enterSeat(Math.PI / 2);
    first.drag(0, 100);
    let prev = run(first).pose;
    first.leaveSeat();
    expect(first.mode).toBe("first");
    expect(first.pitch).toBeCloseTo(FIRST_DEFAULT_PITCH);
    for (let i = 0; i < 60; i++) {
      const { pose } = first.update(1 / 60, pl, wallNav);
      expect(angle(dirOf(prev), dirOf(pose))).toBeLessThan(0.1); // 俯仰缓动回去，不跳
      prev = pose;
    }
    expect(angle(dirOf(prev), lookDir(Math.PI / 2, FIRST_DEFAULT_PITCH))).toBeLessThan(1e-6);
    first.drag(2000, 0);
    expect(Math.abs(wrapAngle(first.yaw - Math.PI / 2))).toBeGreaterThan(SEATED_YAW_RANGE);
  });

  test("while seated the camera keeps clear of the seat nav (a stricter map); after standing it eases back out", () => {
    // seatNav：z = 5.5 那一行整行挡上（身后 1.5 m 处像一排书架）
    const seatNav = { ...wallNav, blocked: wallNav.blocked.slice() };
    const row = Math.floor(5.5 / seatNav.cell);
    for (let i = 0; i < seatNav.cols; i++) seatNav.blocked[row * seatNav.cols + i] = 1;
    const rig = settled("third");
    rig.enterSeat(0); // 镜头在 −z 一侧
    let r = rig.update(1 / 60, pl, wallNav, seatNav);
    for (let i = 0; i < 240; i++) r = rig.update(1 / 60, pl, wallNav, seatNav);
    expect(r.pose.pos.z).toBeGreaterThan(5.6);
    expect(r.hideAvatar).toBe(false);
    rig.leaveSeat();
    const a = rig.update(1 / 60, pl, wallNav, seatNav).pose;
    expect(Math.abs(a.pos.z - r.pose.pos.z)).toBeLessThan(0.2); // 不跳：按 RELEASE_RATE 退回（第一帧约 0.14 m，和走离墙边一样）
    for (let i = 0; i < 240; i++) r = rig.update(1 / 60, pl, wallNav, seatNav);
    expect(r.pose.pos.z).toBeLessThan(5.5);
  });
});
