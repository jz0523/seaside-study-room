import { describe, expect, test } from "vitest";
import { LAYOUT } from "../layout";
import { buildNav } from "../nav/nav";
import { thirdPersonPose } from "./math";
import { CameraRig } from "./rig";

const wallNav = buildNav(LAYOUT, { radius: 0.2, wallsOnly: true });
const player = { pos: { x: 7, z: 7 }, eyeY: 1.25 };

describe("CameraRig", () => {
  test("starts in third person; toggle flips the mode and resets pitch", () => {
    const rig = new CameraRig();
    expect(rig.mode).toBe("third");
    expect(rig.toggle()).toBe("first");
    expect(rig.pitch).toBeCloseTo(-0.1);
    expect(rig.toggle()).toBe("third");
    expect(rig.pitch).toBeCloseTo(-0.35);
  });

  test("third person: dragging right orbits so the view turns right (yaw decreases)", () => {
    const rig = new CameraRig();
    rig.drag(100, 0);
    expect(rig.yaw).toBeCloseTo(-0.5);
    rig.drag(0, 100);
    expect(rig.pitch).toBeCloseTo(-0.85);
    rig.drag(0, 10000);
    expect(rig.pitch).toBeCloseTo(-1.1);
    rig.drag(0, -10000);
    expect(rig.pitch).toBeCloseTo(-0.05);
  });

  test("first person: dragging grabs the world (yaw increases, drag down looks up)", () => {
    const rig = new CameraRig();
    rig.toggle();
    rig.drag(100, 0);
    expect(rig.yaw).toBeCloseTo(0.5);
    rig.drag(0, 100);
    expect(rig.pitch).toBeCloseTo(0.4);
  });

  test("zoom is clamped", () => {
    const rig = new CameraRig();
    rig.zoom(100000);
    expect(rig.dist).toBe(5);
    rig.zoom(-100000);
    expect(rig.dist).toBe(1.6);
  });

  test("entering a seat forces first person facing the seat and limits the look", () => {
    const rig = new CameraRig();
    rig.enterSeat(Math.PI);
    expect(rig.mode).toBe("first");
    expect(rig.yaw).toBe(Math.PI);
    rig.drag(500, 0);
    expect(rig.yaw).toBeCloseTo(Math.PI + 1.75);
    rig.leaveSeat();
    expect(rig.mode).toBe("third");
    expect(rig.pitch).toBeCloseTo(-0.35);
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
