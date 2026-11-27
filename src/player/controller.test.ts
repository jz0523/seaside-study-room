import { describe, expect, test } from "vitest";
import { LAYOUT, seatById } from "../layout";
import { buildNav, isFree } from "../nav/nav";
import { MAX_DT, PlayerController, TURN_RATE, WALK_SPEED, type PlayerEvent } from "./controller";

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

  describe("time step guard", () => {
    test("NaN, negative and zero steps are ignored while sitting", () => {
      const p = make();
      p.sitAt("tblA-s-2");
      run(p, () => p.state.phase === "sitting");
      p.update(1 / 60);
      const before = structuredClone(p.state);
      for (const dt of [Number.NaN, -1, 0]) {
        expect(p.update(dt)).toEqual([]);
        expect(p.state).toEqual(before);
      }
      const events = run(p, () => p.state.phase === "seated");
      expect(events).toEqual([{ type: "sat", seatId: "tblA-s-2" }]);
      expect(p.state.pos).toEqual(seatById("tblA-s-2").pos);
    });

    test("a huge step cannot tunnel through a wall or table while walking", () => {
      // 显式起点：出生点已搬到过道，这里要从桌 A 西侧朝东走。
      const p = new PlayerController(nav, { ...LAYOUT, spawn: { pos: { x: 1.2, z: 5 }, yaw: Math.PI / 2 } });
      p.setMoveInput(1, 0);
      for (let i = 0; i < 40; i++) {
        p.update(5);
        expect(isFree(nav, p.state.pos.x, p.state.pos.z), `step ${i}`).toBe(true);
        expect(p.state.pos.x, `step ${i}`).toBeLessThan(2.8);
      }
    });

    test("one giant step along a path moves at most WALK_SPEED * MAX_DT", () => {
      const p = make();
      const start = { ...p.state.pos };
      expect(p.walkTo({ x: 18, z: 3 })).toBe(true);
      p.update(1000);
      const d = Math.hypot(p.state.pos.x - start.x, p.state.pos.z - start.z);
      expect(d).toBeLessThanOrEqual(WALK_SPEED * MAX_DT + 1e-9);
    });
  });

  test("path following turns at most TURN_RATE * dt per frame, even when a frame crosses several waypoints", () => {
    const targets: Array<{ x: number; z: number }> = [];
    for (let x = 1; x < 22; x += 1.7) for (let z = 1; z < 12; z += 1.3) targets.push({ x, z });
    let crossed = 0;
    for (const dt of [1 / 60, 0.1]) {
      for (const target of targets) {
        const p = make();
        if (!p.walkTo(target)) continue;
        let prev = p.state.yaw;
        for (let i = 0; i < 2000 && p.state.phase === "path"; i++) {
          p.update(dt);
          const step = Math.abs(Math.atan2(Math.sin(p.state.yaw - prev), Math.cos(p.state.yaw - prev)));
          expect(step, `target ${JSON.stringify(target)} dt ${dt}`).toBeLessThanOrEqual(TURN_RATE * dt + 1e-9);
          prev = p.state.yaw;
          crossed++;
        }
      }
    }
    expect(crossed).toBeGreaterThan(100);
  });

  test("a frame that consumes several short waypoints still turns only once", () => {
    const p = make();
    // 路径 [(14.45, 3.95), (14.41, 3.88)]：两段都很短，且都需要同向大转弯。
    expect(p.walkTo({ x: 14.41, z: 3.88 })).toBe(true);
    for (let i = 0; i < 1000 && p.state.pos.x < 14.38; i++) p.update(1 / 60); // 走到拐角前不到 0.07 m
    expect(p.state.phase).toBe("path");
    p.state.yaw = 0; // 测试布景：让两段转弯都朝同一方向
    p.update(0.1); // 步长 0.22 m，一帧走完两段
    const step = Math.abs(Math.atan2(Math.sin(p.state.yaw), Math.cos(p.state.yaw)));
    expect(step).toBeLessThanOrEqual(TURN_RATE * 0.1 + 1e-9);
  });

  test("pushing into the west wall: not moving, position unchanged", () => {
    const p = make();
    p.setMoveInput(-1, 0);
    let last = { ...p.state.pos };
    for (let i = 0; i < 600; i++) {
      p.update(1 / 60);
      if (p.state.pos.x === last.x && p.state.pos.z === last.z) break;
      last = { ...p.state.pos };
    }
    const stuck = { ...p.state.pos };
    expect(stuck.x).toBeLessThan(1.2);
    for (let i = 0; i < 10; i++) {
      p.update(1 / 60);
      expect(p.state.moving).toBe(false);
      expect(p.state.pos).toEqual(stuck);
    }
  });

  test("re-targeting mid-path replaces the seat", () => {
    const p = make();
    expect(p.sitAt("win-8")).toBe(true);
    for (let i = 0; i < 20; i++) p.update(1 / 60);
    expect(p.state.phase).toBe("path");
    expect(p.sitAt("read-w")).toBe(true);
    const events = run(p, () => p.state.phase === "seated");
    expect(events).toEqual([{ type: "sat", seatId: "read-w" }]);
    expect(p.state.seatId).toBe("read-w");
    expect(p.state.pos).toEqual(seatById("read-w").pos);
  });

  test("stand is refused during path and sitting", () => {
    const p = make();
    p.sitAt("tblA-s-2");
    p.update(1 / 60);
    expect(p.state.phase).toBe("path");
    expect(p.stand()).toBe(false);
    expect(p.state.phase).toBe("path");
    run(p, () => p.state.phase === "sitting");
    expect(p.stand()).toBe(false);
    expect(p.state.phase).toBe("sitting");
  });

  test("sit is monotone and moving is false during sitting, seated and standing", () => {
    const p = make();
    p.sitAt("tblA-s-2");
    run(p, () => p.state.phase === "sitting");
    let prev = p.state.sit;
    for (let i = 0; i < 200 && p.state.phase === "sitting"; i++) {
      p.update(1 / 60);
      expect(p.state.sit).toBeGreaterThanOrEqual(prev);
      expect(p.state.moving).toBe(false);
      prev = p.state.sit;
    }
    expect(p.state.phase).toBe("seated");
    expect(p.state.sit).toBe(1);
    p.update(1 / 60);
    expect(p.state.moving).toBe(false);
    p.stand();
    for (let i = 0; i < 200 && p.state.phase === "standing"; i++) {
      expect(p.state.moving).toBe(false);
      p.update(1 / 60);
      expect(p.state.sit).toBeLessThanOrEqual(prev);
      prev = p.state.sit;
    }
    expect(p.state.phase).toBe("free");
    expect(p.state.sit).toBe(0);
  });

  test("seating never sweeps the long way round in yaw (including seats at yaw PI)", () => {
    for (const seat of LAYOUT.seats) {
      const p = make();
      p.sitAt(seat.id);
      let prev = p.state.yaw;
      for (let i = 0; i < 4000 && p.state.phase !== "seated"; i++) {
        p.update(1 / 60);
        const step = Math.abs(Math.atan2(Math.sin(p.state.yaw - prev), Math.cos(p.state.yaw - prev)));
        expect(step, seat.id).toBeLessThan(0.3);
        prev = p.state.yaw;
      }
      expect(p.state.phase, seat.id).toBe("seated");
    }
  });

  test("face turns a standing player in place; keyboard input cancels it (M4 batch D)", () => {
    const p = make();
    const target = LAYOUT.spawn.yaw + 2;
    expect(p.face(target)).toBe(true);
    run(p, () => false, 1);
    expect(Math.atan2(Math.sin(p.state.yaw - target), Math.cos(p.state.yaw - target))).toBeCloseTo(0, 6);
    expect(p.state.pos).toEqual(LAYOUT.spawn.pos);
    p.face(target + 1.5);
    p.setMoveInput(0, 1);
    for (let i = 0; i < 30; i++) p.update(1 / 60);
    p.setMoveInput(0, 0);
    run(p, () => false, 1);
    expect(p.state.yaw).toBeCloseTo(0, 1); // 朝着走过的方向，没再转回 face 的目标
  });

  test("stop cancels a walk without an event; it does nothing in other phases", () => {
    const p = make();
    expect(p.stop()).toBe(false);
    p.sitAt(LAYOUT.seats[0]!.id);
    p.update(1 / 60);
    expect(p.stop()).toBe(true);
    expect(p.state.phase).toBe("free");
    expect(run(p, () => false, 0.5)).toEqual([]);
    expect(p.state.seatId).toBeNull();
  });
});
