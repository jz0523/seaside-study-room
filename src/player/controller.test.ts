import { describe, expect, test } from "vitest";
import { LAYOUT, seatById } from "../layout";
import { buildNav } from "../nav/nav";
import { PlayerController, WALK_SPEED, type PlayerEvent } from "./controller";

const nav = buildNav(LAYOUT);
const make = () => new PlayerController(nav, LAYOUT);

/** 以 60 fps 推进，直到 done 为真或超时；返回期间收到的全部事件。 */
function run(p: PlayerController, done: () => boolean, maxSeconds = 60): PlayerEvent[] {
  const events: PlayerEvent[] = [];
  for (let t = 0; t < maxSeconds && !done(); t += 1 / 60) events.push(...p.update(1 / 60));
  return events;
}

describe("PlayerController", () => {
  test("starts free at the spawn point", () => {
    const p = make();
    expect(p.state.phase).toBe("free");
    expect(p.state.pos).toEqual(LAYOUT.spawn.pos);
    expect(p.state.yaw).toBe(LAYOUT.spawn.yaw);
    expect(p.state.sit).toBe(0);
  });

  test("keyboard input moves at walk speed and turns to face the motion", () => {
    const p = make();
    p.setMoveInput(0, 1); // 朝 +z
    for (let i = 0; i < 30; i++) p.update(1 / 60);
    expect(p.state.pos.z - LAYOUT.spawn.pos.z).toBeCloseTo(WALK_SPEED * 0.5, 2);
    expect(p.state.moving).toBe(true);
    expect(p.state.yaw).toBeCloseTo(0, 1);
    p.setMoveInput(0, 0);
    p.update(1 / 60);
    expect(p.state.moving).toBe(false);
  });

  test("diagonal input is not faster than straight input", () => {
    const p = make();
    p.setMoveInput(1, 1);
    p.update(0.1);
    const d = Math.hypot(p.state.pos.x - LAYOUT.spawn.pos.x, p.state.pos.z - LAYOUT.spawn.pos.z);
    expect(d).toBeCloseTo(WALK_SPEED * 0.1, 2);
  });

  test("walkTo follows a path and emits arrived", () => {
    const p = make();
    expect(p.walkTo({ x: 18, z: 3 })).toBe(true);
    expect(p.state.phase).toBe("path");
    const events = run(p, () => p.state.phase === "free");
    expect(events).toEqual([{ type: "arrived" }]);
    expect(p.state.pos).toEqual({ x: 18, z: 3 });
  });

  test("walkTo an unreachable point is refused", () => {
    const p = make();
    expect(p.walkTo({ x: -5, z: -5 })).toBe(false);
    expect(p.state.phase).toBe("free");
  });

  test("every seat can be sat in and ends exactly on the seat", () => {
    for (const seat of LAYOUT.seats) {
      const p = make();
      expect(p.sitAt(seat.id), seat.id).toBe(true);
      const events = run(p, () => p.state.phase === "seated");
      expect(events, seat.id).toEqual([{ type: "sat", seatId: seat.id }]);
      expect(p.state.pos, seat.id).toEqual(seat.pos);
      expect(p.state.yaw, seat.id).toBe(seat.yaw);
      expect(p.state.sit, seat.id).toBe(1);
      expect(p.state.seatId, seat.id).toBe(seat.id);
    }
  });

  test("sitAt an unknown seat is refused", () => {
    expect(make().sitAt("nope")).toBe(false);
  });

  test("keyboard input cancels a path and a pending seat", () => {
    const p = make();
    p.sitAt("win-8");
    for (let i = 0; i < 10; i++) p.update(1 / 60);
    p.setMoveInput(1, 0);
    p.update(1 / 60);
    expect(p.state.phase).toBe("free");
    p.setMoveInput(0, 0);
    run(p, () => false, 10);
    expect(p.state.phase).toBe("free");
    expect(p.state.seatId).toBeNull();
  });

  test("while seated, movement and new targets are ignored", () => {
    const p = make();
    p.sitAt("read-w");
    run(p, () => p.state.phase === "seated");
    p.setMoveInput(1, 0);
    p.update(0.5);
    expect(p.state.phase).toBe("seated");
    expect(p.state.pos).toEqual(seatById("read-w").pos);
    expect(p.walkTo({ x: 5, z: 7 })).toBe(false);
    expect(p.sitAt("win-1")).toBe(false);
  });

  test("stand returns to the approach point and frees the seat", () => {
    const p = make();
    expect(p.stand()).toBe(false); // 没坐着不能起身
    p.sitAt("tblA-s-2");
    run(p, () => p.state.phase === "seated");
    expect(p.stand()).toBe(true);
    expect(p.state.phase).toBe("standing");
    const events = run(p, () => p.state.phase === "free");
    expect(events).toEqual([{ type: "stood", seatId: "tblA-s-2" }]);
    expect(p.state.pos).toEqual(seatById("tblA-s-2").approach);
    expect(p.state.sit).toBe(0);
    expect(p.state.seatId).toBeNull();
  });
});
