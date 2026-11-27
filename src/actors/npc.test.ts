import { describe, expect, it } from "vitest";
import { LAYOUT, seatById, type Vec2 } from "../layout";
import { buildNav, findPath } from "../nav/nav";
import { NPC_COUNT, NPC_COUNT_MAX, generateNpcProfiles } from "../game/npcs";
import { BREAK_MS, FIRST_PERSON_REST_SEATS, FIRST_PERSON_SEATS, FOCUS_MS, NPC_START, VIEW_CENTER_DEG, NPC_WALK_SPEED, SNAP_GAP_MS, TEA, createNpcSim, type NpcSim } from "./npc";
import { PLAYER_CLAIM_MS, createSeatTable, type SeatTable } from "./seats";
import { emptyActor, playerPose, writePlayerActor } from "./actor";
import { DEFAULT_AVATAR } from "../avatar/looks";

const nav = buildNav(LAYOUT);
const path = (a: Vec2, b: Vec2) => findPath(nav, a, b);
const isStudy = (id: string) => seatById(id).kind === "study";
const MIN = 60_000;
const T0 = Date.UTC(2026, 10, 26, 6, 0);

function make(count = NPC_COUNT, seats: SeatTable = createSeatTable(isStudy), now = T0): { sim: NpcSim; seats: SeatTable } {
  const sim = createNpcSim({ profiles: generateNpcProfiles(undefined, count), layout: LAYOUT, seats, path, now, lang: "zh" });
  return { sim, seats };
}

/** 座位表和 NPC 的一致性：每个 NPC 名下恰好一个学习座位（坐着 / 保留 / 前往中），休息位至多一个；没有两个人在同一个座位上。 */
function consistent(sim: NpcSim, seats: SeatTable, now: number) {
  const holds = seats.all(now);
  for (const n of sim.info()) {
    const mine = holds.filter((h) => h.occupantId === n.id);
    const study = mine.filter((h) => isStudy(h.seatId));
    expect(study.map((h) => h.seatId), `${n.id} (${n.phase}) study holds`).toEqual([n.home]);
    expect(mine.filter((h) => !isStudy(h.seatId)).length, `${n.id} rest holds`).toBeLessThanOrEqual(1);
    if (n.phase === "focus") expect(study[0]!.state).toBe("seated");
    else expect(study[0]!.state).not.toBe("seated");
    if (n.phase === "break" && n.stop !== TEA && n.stop !== null) expect(mine.find((h) => h.seatId === n.stop)?.state).toBe("seated");
  }
  const occupied = sim.info().filter((n) => n.seatId).map((n) => n.seatId);
  expect(new Set(occupied).size).toBe(occupied.length);
}

describe("NPC simulator: the opening (halfway through)", () => {
  it("6 NPCs: 4 focusing at study seats spread over long table B and the windows, 2 resting in the lounge (sofa + beanbag) with their study seats held", () => {
    const { sim, seats } = make();
    expect(sim.actors.length).toBe(6);
    const info = sim.info();
    const focus = info.filter((n) => n.phase === "focus");
    expect(focus.length).toBe(4);
    for (const n of focus) {
      expect(seatById(n.seatId!).kind).toBe("study");
      expect(n.pose).toBe("seated");
      expect(n.status).toBe("focus");
    }
    // 长桌 B（两侧都有人）和窗边；长桌 A 开局空着：第一人称的演示座位 tblA-n-2 在那张桌上（界面 critic 第 1 轮）
    expect(new Set(focus.map((n) => seatById(n.home).group))).toEqual(new Set(["tblB", "win"]));
    expect(focus.filter((n) => seatById(n.home).group === "tblB").length).toBeGreaterThanOrEqual(2);
    const rest = info.filter((n) => n.phase === "break");
    // 懒人沙发是 2 号（西边那只）：1 号在 seated-sofa 的视线正中（M5 最终验收，见下一条）
    expect(rest.map((n) => n.stop).sort()).toEqual(["bean-2", "sofaA-1"]);
    for (const n of rest) expect(n.pose).toBe("seated");
    for (const n of rest) {
      expect(n.status).toBe("rest");
      expect(seats.holder(n.home, T0)?.state).toBe("reserved");
    }
    // 出生点正前方的窗边 3、4、5 号空着（玩家第一眼最想坐的地方）
    for (const id of ["win-3", "win-4", "win-5"]) expect(seats.holder(id, T0)).toBeNull();
    consistent(sim, seats, T0);
  });

  it("nobody's head is in the view of a first-person demo seat at the opening (±40° horizontally, within 2.5 m), and nobody sits opposite or next to one", () => {
    const { sim } = make();
    const HALF_FOV = (40 * Math.PI) / 180;
    const RANGE = 2.5;
    const HEAD_R = 0.2; // 头的半径（米）：头的任何一部分进了视野都算
    const LEAN = 0.3; // 写字时头往前探（朝座位朝向）
    const wrapA = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    for (const id of FIRST_PERSON_SEATS) {
      const eye = seatById(id);
      for (const a of sim.actors) {
        const heads = [a.pos, { x: a.pos.x + Math.sin(a.yaw) * LEAN, z: a.pos.z + Math.cos(a.yaw) * LEAN }];
        for (const h of heads) {
          const dx = h.x - eye.pos.x;
          const dz = h.z - eye.pos.z;
          const d = Math.hypot(dx, dz);
          if (d - HEAD_R > RANGE) continue;
          const off = Math.abs(wrapA(Math.atan2(dx, dz) - eye.yaw));
          const half = Math.asin(Math.min(1, HEAD_R / Math.max(d, 1e-6)));
          expect(off - half, `${a.id} (${a.seatId}) is ${d.toFixed(2)} m from ${id}, ${((off * 180) / Math.PI).toFixed(0)}° off its line of sight`).toBeGreaterThan(HALF_FOV);
        }
      }
      // 正对面、同一张桌子 / 窗台上紧挨着的座位：开局不坐人（离演示座位 2 m 以内的座位）
      for (const n of sim.info()) {
        if (!n.seatId) continue;
        const s = seatById(n.seatId);
        expect(Math.hypot(s.pos.x - eye.pos.x, s.pos.z - eye.pos.z), `${n.id} sits at ${n.seatId}, next to / opposite ${id}`).toBeGreaterThan(2);
      }
    }
    // 这些座位本身开局空着
    for (const id of FIRST_PERSON_SEATS) expect(sim.info().some((n) => n.seatId === id || n.home === id)).toBe(false);
  });

  it(`nobody's head is in the middle of the seated-sofa view at the opening (±${VIEW_CENTER_DEG}° of where the rest seat faces), for every NPC count`, () => {
    const HEAD_R = 0.2;
    const LEAN = 0.3;
    const wrapA = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    const center = (VIEW_CENTER_DEG * Math.PI) / 180;
    for (const count of [NPC_COUNT, NPC_COUNT_MAX]) {
      const { sim } = make(count);
      for (const id of FIRST_PERSON_REST_SEATS) {
        const eye = seatById(id);
        expect(sim.info().some((n) => n.seatId === id), `${id} is free at the opening`).toBe(false);
        for (const a of sim.actors) {
          for (const h of [a.pos, { x: a.pos.x + Math.sin(a.yaw) * LEAN, z: a.pos.z + Math.cos(a.yaw) * LEAN }]) {
            const dx = h.x - eye.pos.x;
            const dz = h.z - eye.pos.z;
            const d = Math.hypot(dx, dz);
            const off = Math.abs(wrapA(Math.atan2(dx, dz) - eye.yaw));
            const half = Math.asin(Math.min(1, HEAD_R / Math.max(d, 1e-6)));
            expect(off - half, `${count} NPCs: ${a.id} (${a.seatId ?? "standing"}) is ${((off * 180) / Math.PI).toFixed(1)}° off ${id}'s line of sight, ${d.toFixed(2)} m away`).toBeGreaterThan(center);
          }
        }
      }
    }
    // 旧的开局（懒人沙发 1 号）会被这条规则拦下：它就在视线右前方 17°（头的大小算进去不到 15°）
    const eye = seatById(FIRST_PERSON_REST_SEATS[0]);
    const bean1 = seatById("bean-1");
    const off = Math.abs(wrapA(Math.atan2(bean1.pos.x - eye.pos.x, bean1.pos.z - eye.pos.z) - eye.yaw)) - Math.asin(HEAD_R / Math.hypot(bean1.pos.x - eye.pos.x, bean1.pos.z - eye.pos.z));
    expect(off).toBeLessThan(center);
  });

  it("focus timers start at a random offset (already 2+ minutes in) and end in the future; breaks are part-way through too", () => {
    const { sim } = make();
    for (const [i, a] of sim.actors.entries()) {
      const n = sim.info()[i]!;
      expect(n.endMs).toBeGreaterThan(T0);
      if (n.phase === "focus") {
        expect(T0 - a.focusStartMs!).toBeGreaterThanOrEqual(2 * MIN);
        expect(n.endMs - a.focusStartMs!).toBeLessThanOrEqual(FOCUS_MS.max);
        expect(a.focusText).toBeTruthy();
      } else {
        expect(a.focusStartMs).toBeNull();
        expect(a.focusText).toBeNull();
        expect(n.endMs - T0).toBeLessThan(BREAK_MS.max);
      }
    }
    const starts = sim.actors.filter((a) => a.focusStartMs !== null).map((a) => a.focusStartMs);
    expect(new Set(starts).size).toBe(starts.length);
  });

  it("the same seed gives the same opening; reset(now) goes back to it (relative to now)", () => {
    const a = make().sim;
    const b = make().sim;
    expect(b.info()).toEqual(a.info());
    a.update(T0 + 90 * MIN, 0);
    expect(a.info()).not.toEqual(b.info());
    a.reset(T0 + 90 * MIN);
    const c = make(NPC_COUNT, createSeatTable(isStudy), T0 + 90 * MIN).sim;
    expect(a.info()).toEqual(c.info());
    expect(a.actors.map((x) => x.focusStartMs)).toEqual(c.actors.map((x) => x.focusStartMs));
  });

  it("names and focus texts follow the language", () => {
    const { sim } = make();
    const zh = sim.actors.map((a) => [a.name, a.focusText]);
    sim.setLang("en");
    const en = sim.actors.map((a) => [a.name, a.focusText]);
    expect(en).not.toEqual(zh);
    for (const [name] of en) expect(name).toMatch(/^[A-Za-z]+ [A-Za-z]+$/);
  });

  it("a seat someone already holds is skipped at the opening (the next free one is used)", () => {
    const seats = createSeatTable(isStudy);
    seats.sit(NPC_START[0]!.seat, "player", T0);
    seats.claim("sofaA-1", "player2", T0, PLAYER_CLAIM_MS);
    const { sim } = make(NPC_COUNT, seats);
    expect(sim.info()[0]!.home).not.toBe(NPC_START[0]!.seat);
    expect(sim.info().every((n) => n.stop !== "sofaA-1")).toBe(true);
    expect(seats.holder(NPC_START[0]!.seat, T0)?.occupantId).toBe("player");
  });

  it("up to 14 NPCs fit", () => {
    const { sim, seats } = make(NPC_COUNT_MAX);
    expect(sim.actors.length).toBe(NPC_COUNT_MAX);
    consistent(sim, seats, T0);
  });
});

describe("NPC simulator: the loop", () => {
  /** 逐帧推进（dt 秒）到 until，返回途中每帧的 info。 */
  function run(sim: NpcSim, from: number, until: number, dtMs = 100) {
    const frames: ReturnType<NpcSim["info"]>[] = [];
    for (let t = from + dtMs; t <= until; t += dtMs) {
      sim.update(t, dtMs / 1000);
      frames.push(sim.info());
    }
    return frames;
  }

  it("focus ends → stand up, walk at NPC speed, sit on a rest seat or drink at the tea counter → walk back → sit and focus again", () => {
    const { sim, seats } = make();
    const first = sim.info().filter((n) => n.phase === "focus").sort((a, b) => a.endMs - b.endMs)[0]!;
    const i = sim.info().findIndex((n) => n.id === first.id);
    // 跳到它专注结束前 1 秒（一次大跳：在后台待过的情形），然后逐帧走
    sim.update(first.endMs - 1000, 0);
    consistent(sim, seats, first.endMs - 1000);
    const frames = run(sim, first.endMs - 1000, first.endMs + 3 * MIN);
    const mine = frames.map((f) => f[i]!);
    const poses = mine.map((n) => n.pose).filter((p, k, xs) => k === 0 || p !== xs[k - 1]);
    expect(poses.slice(0, 3)).toEqual(["seated", "standing", "walk"]);
    const arrived = mine.find((n) => n.phase === "break")!;
    expect(arrived).toBeTruthy();
    expect(["seated", "drinking"]).toContain(arrived.pose);
    // 走路的速度：相邻两帧的位移 ≈ NPC_WALK_SPEED × dt（拐角处略短）
    const steps = mine.slice(1).map((n, k) => (n.pose === "walk" && mine[k]!.pose === "walk" ? Math.hypot(n.x - mine[k]!.x, n.z - mine[k]!.z) : null)).filter((d): d is number => d !== null);
    expect(steps.length).toBeGreaterThan(10);
    expect(Math.max(...steps)).toBeLessThanOrEqual(NPC_WALK_SPEED * 0.1 + 1e-6);
    expect(steps.filter((d) => d > NPC_WALK_SPEED * 0.1 * 0.9).length).toBeGreaterThan(steps.length * 0.7);
    // 离座期间学习座位保留着，保留时长覆盖休息 + 走回来
    const hold = seats.holder(first.home, arrived.endMs - 1)!;
    expect(hold.state).toBe("reserved");
    expect(hold.untilMs!).toBeGreaterThan(arrived.endMs + 5000);
    consistent(sim, seats, arrived.endMs - 1);
    // 休息结束 → 走回去 → 坐下专注（计时重新开始）
    sim.update(arrived.endMs - 500, 0.1);
    const back = run(sim, arrived.endMs - 500, arrived.endMs + 2 * MIN).map((f) => f[i]!);
    const again = back.find((n) => n.phase === "focus")!;
    expect(again).toBeTruthy();
    expect(again.seatId).toBe(first.home);
    expect(back.some((n) => n.pose === "walk")).toBe(true);
    expect(back.some((n) => n.pose === "sitting")).toBe(true);
    expect(sim.actors[i]!.focusStartMs).toBeGreaterThan(arrived.endMs);
    expect(seats.holder(first.home, again.endMs - 1)?.state).toBe("seated");
  });

  it("a long jump (tab in the background for 3 hours) leaves nobody halfway down a path, and the seat table stays consistent", () => {
    const { sim, seats } = make();
    let t = T0;
    for (let k = 0; k < 30; k++) {
      t += 6 * MIN + 1234;
      sim.update(t, 0.016);
      for (const n of sim.info()) expect(["focus", "break"]).toContain(n.phase);
      consistent(sim, seats, t);
    }
    sim.update(t + 3 * 3600_000, 0.016);
    consistent(sim, seats, t + 3 * 3600_000);
    for (const n of sim.info()) expect(n.pose === "walk" || n.pose === "standing" || n.pose === "sitting").toBe(false);
  });

  it("short frame gaps keep the walk continuous (no snapping under SNAP_GAP_MS)", () => {
    const { sim } = make();
    const first = sim.info().filter((n) => n.phase === "focus").sort((a, b) => a.endMs - b.endMs)[0]!;
    const i = sim.info().findIndex((n) => n.id === first.id);
    sim.update(first.endMs - 10, 0);
    sim.update(first.endMs + 3000, 0.016); // < SNAP_GAP_MS? 3010 ms > 2000: snaps
    expect(SNAP_GAP_MS).toBe(2000);
    expect(sim.info()[i]!.phase).toBe("break");
    const b = make().sim;
    b.update(first.endMs - 10, 0);
    b.update(first.endMs + 1900, 0.016);
    expect(b.info()[i]!.phase).toBe("toBreak");
    expect(b.info()[i]!.pose).toBe("walk");
  });

  it("NPCs never pick a seat the player holds or is walking to (claim), and two NPCs never head for the same seat", () => {
    const seats = createSeatTable(isStudy);
    const { sim } = make(NPC_COUNT_MAX, seats);
    const rest = LAYOUT.seats.filter((s) => s.kind === "rest").map((s) => s.id);
    // 玩家坐着一个、正走向另一个（claim 每分钟续一次）
    seats.sit("lounger-3", "player", T0);
    seats.claim("stool-3", "player", T0, PLAYER_CLAIM_MS);
    let t = T0;
    for (let k = 0; k < 400; k++) {
      t += 20_000;
      if (k % 2 === 0) seats.claim("stool-3", "player", t, PLAYER_CLAIM_MS);
      sim.update(t, 0.016);
      for (const n of sim.info()) {
        expect(n.stop === "lounger-3" || n.stop === "stool-3", `${n.id} picked a player seat`).toBe(false);
      }
      const heading = sim.info().filter((n) => (n.phase === "toBreak" || n.phase === "break") && n.stop && rest.includes(n.stop)).map((n) => n.stop);
      expect(new Set(heading).size).toBe(heading.length);
      expect(sim.info().filter((n) => (n.phase === "toBreak" || n.phase === "break") && n.stop === TEA).length).toBeLessThanOrEqual(1);
    }
    expect(seats.holder("lounger-3", t)?.occupantId).toBe("player");
  });

  it("with no free rest seat and the tea counter taken, focus is extended instead", () => {
    const seats = createSeatTable(isStudy);
    const { sim } = make(NPC_COUNT, seats);
    const blocked = LAYOUT.seats.filter((s) => s.kind === "rest" && seats.canTake(s.id, "player", T0));
    for (const s of blocked) seats.sit(s.id, `blocker-${s.id}`, T0);
    const focus = sim.info().filter((n) => n.phase === "focus").sort((a, b) => a.endMs - b.endMs);
    // 第一个专注到点的去了茶水台（休息位全被占了）；它还在那儿时第二个到点：无处可去，专注延长
    const [f0, f1] = [focus[0]!, focus[1]!];
    sim.update(f0.endMs + 100, 0.016);
    const at0 = sim.info().find((n) => n.id === f0.id)!;
    expect(at0.stop).toBe(TEA);
    expect(at0.endMs).toBeGreaterThan(f1.endMs + 100); // 前提：f1 到点时 f0 还在喝茶（开局由种子决定）
    // 开局在沙发上的那个已经回去了：它让出的沙发也占上
    for (const s of LAYOUT.seats) if (s.kind === "rest" && seats.canTake(s.id, "player", f0.endMs + 100)) seats.sit(s.id, `blocker-${s.id}`, f0.endMs + 100);
    sim.update(f1.endMs + 100, 0.016);
    const at1 = sim.info().find((n) => n.id === f1.id)!;
    expect(at1.phase).toBe("focus");
    expect(at1.endMs).toBeGreaterThan(f1.endMs + 100);
  });
});

describe("Actor", () => {
  it("the player maps onto an Actor (spec 7.2 pose names)", () => {
    expect(playerPose({ phase: "free", moving: false })).toBe("idle");
    expect(playerPose({ phase: "path", moving: true })).toBe("walk");
    expect(playerPose({ phase: "sitting", moving: false })).toBe("sitting");
    expect(playerPose({ phase: "seated", moving: false })).toBe("seated");
    expect(playerPose({ phase: "standing", moving: false })).toBe("standing");
    const a = emptyActor("player", DEFAULT_AVATAR);
    const pos = a.pos;
    writePlayerActor(a, { pos: { x: 1, z: 2 }, yaw: 0.5, phase: "seated", moving: false, seatId: "win-1", sit: 1 }, { name: "困困松果", avatar: DEFAULT_AVATAR, focusText: "背单词", focusStartMs: 5, speed: 0 });
    expect(a).toMatchObject({ name: "困困松果", pos: { x: 1, z: 2 }, pose: "seated", seatId: "win-1", status: "focus", focusText: "背单词", focusStartMs: 5 });
    expect(a.pos).toBe(pos);
    writePlayerActor(a, { pos: { x: 1, z: 2 }, yaw: 0.5, phase: "free", moving: false, seatId: null, sit: 0 }, { name: "x", avatar: DEFAULT_AVATAR, focusText: "背单词", focusStartMs: null, speed: 0 });
    expect(a).toMatchObject({ status: "rest", focusText: null, focusStartMs: null, pose: "idle" });
  });
});
