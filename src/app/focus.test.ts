import { describe, expect, it } from "vitest";
import { PLAYER_HOLD_MS, createSeatTable } from "../actors/seats";
import { seatById } from "../layout";
import { type Save, type SaveWriter } from "../game/save";
import { SHANGHAI, blankSave, sh } from "../game/testkit";
import { type Phase } from "../player/controller";
import { FROZEN_GAP_MS, FocusFlow, PLAYER_ID } from "./focus";

const MIN = 60_000;

/** 只记最后一次写入的假写入器。 */
function fakeWriter() {
  const w = { last: null as Save | null, writes: 0, flushes: 0 };
  const writer: SaveWriter = {
    save(s) {
      w.last = s;
      w.writes++;
    },
    flush() {
      w.flushes++;
    },
    pending: false,
    failed: false,
    lastText: null,
    dispose() {},
  };
  return { w, writer };
}

/** 假控制器：sitAt → path；arrive() → seated；stand() → standing；up() → free。 */
function fakePlayer() {
  const state: { phase: Phase; seatId: string | null } = { phase: "free", seatId: null };
  let target: string | null = null;
  return {
    state,
    sitAt(id: string) {
      if (state.phase !== "free" && state.phase !== "path") return false;
      target = id;
      state.phase = "path";
      return true;
    },
    stand() {
      if (state.phase !== "seated") return false;
      state.phase = "standing";
      return true;
    },
    arrive() {
      state.phase = "seated";
      state.seatId = target;
    },
    up() {
      state.phase = "free";
      state.seatId = null;
    },
  };
}

function setup(save: Save = blankSave(), start = sh(2026, 11, 26, 9)) {
  let now = start;
  // 真实墙钟（只用来发现页面被冻结过）：和游戏时钟分开走，go 只拨游戏时钟（像端到端测试的 __advanceClock）
  let wall = 0;
  const player = fakePlayer();
  const seats = createSeatTable((id) => seatById(id).kind === "study");
  const { w, writer } = fakeWriter();
  const flow = new FocusFlow(save, { now: () => now, wall: () => wall, cal: SHANGHAI, player, seats, isStudy: (id) => seatById(id).kind === "study", writer });
  const go = (ms: number) => {
    now += ms;
  };
  /** 游戏时钟和墙钟一起走（真实地过了这么久）。 */
  const live = (ms: number) => {
    now += ms;
    wall += ms;
  };
  /** 走过去坐下（每一步都让流程看一眼控制器）。 */
  const sit = (id: string) => {
    player.sitAt(id);
    flow.observe();
    player.arrive();
    flow.observe();
  };
  const finishStand = () => {
    flow.observe();
    player.up();
    flow.observe();
  };
  return { flow, player, seats, w, go, live, sit, finishStand, now: () => now };
}

describe("focus flow: sit -> card -> focus -> rest", () => {
  it("sitting at a study seat opens the card (empty prefill on a new save); a rest seat does not", () => {
    const t = setup();
    t.sit("sofaA-1");
    expect(t.flow.view().panel).toBeNull();
    expect(t.flow.status()).toBe("rest");
    t.player.stand();
    t.finishStand();
    expect(t.seats.holder("sofaA-1", t.now())).toBeNull(); // 休息位不保留
    t.sit("win-3");
    const v = t.flow.view();
    expect(v.panel).toBe("card");
    expect(v.cardPrefill).toBe("");
    expect(v.focusing).toBe(false);
    expect(t.seats.holder("win-3", t.now())?.occupantId).toBe(PLAYER_ID);
  });

  it("start: a task is created and the timer runs; rest asks 'done?' because there is a task; 'done' completes it and stands up", () => {
    const t = setup();
    t.sit("win-3");
    expect(t.flow.start("线性代数")).toBe(true);
    let v = t.flow.view();
    expect(v.panel).toBeNull();
    expect(v.focusing).toBe(true);
    expect(v.focusText).toBe("线性代数");
    expect(t.flow.status()).toBe("focus");
    t.go(26 * MIN);
    t.flow.tick();
    expect(t.flow.view().stampSeq).toBe(1); // 25 分钟：打卡、盖章一次
    t.flow.tick();
    expect(t.flow.view().stampSeq).toBe(1);
    t.flow.rest();
    v = t.flow.view();
    expect(v.panel).toBe("doneAsk");
    expect(v.doneText).toBe("线性代数");
    expect(v.doneSeconds).toBe(26 * 60);
    expect(v.focusing).toBe(false);
    expect(t.player.state.phase).toBe("seated"); // 答完才起身
    t.flow.answerDone(true);
    expect(t.player.state.phase).toBe("standing");
    t.finishStand();
    const s = t.w.last!;
    expect(s.tasks).toHaveLength(1);
    expect(s.tasks[0]!.doneMs).not.toBeNull();
    expect(s.tasks[0]!.totalSeconds).toBe(26 * 60);
    expect(s.sessions).toHaveLength(1);
    expect(s.sessions[0]!.endReason).toBe("rest");
    expect(s.daily["2026-11-26"]).toEqual({ focusSeconds: 26 * 60, checkedIn: true });
    expect(s.activeSession).toBeNull();
  });

  it("skip still focuses (no task); rest then stands up straight away without asking", () => {
    const t = setup();
    t.sit("tblA-n-2");
    t.flow.skip();
    expect(t.flow.view().focusing).toBe(true);
    expect(t.flow.view().focusText).toBeNull();
    t.go(5 * MIN);
    t.flow.rest();
    expect(t.flow.view().panel).toBeNull();
    expect(t.player.state.phase).toBe("standing");
    expect(t.w.last!.sessions[0]!.taskId).toBeNull();
  });

  it("Esc closes the topmost panel: card = skip, done-ask = not yet", () => {
    const t = setup();
    t.sit("win-1");
    expect(t.flow.escape()).toBe(true);
    expect(t.flow.view().focusing).toBe(true);
    t.flow.rest(); // 没有事项：直接起身
    t.finishStand();
    t.sit("win-1");
    t.flow.start("背单词");
    t.go(MIN);
    t.flow.rest();
    expect(t.flow.view().panel).toBe("doneAsk");
    expect(t.flow.escape()).toBe(true);
    expect(t.w.last!.tasks[0]!.doneMs).toBeNull();
    expect(t.flow.escape()).toBe(false);
  });

  it("a session shorter than 10 s is dropped but still asks about its task (the task exists)", () => {
    const t = setup();
    t.sit("win-2");
    t.flow.start("短");
    t.go(3_000);
    t.flow.rest();
    expect(t.flow.view().panel).toBe("doneAsk");
    expect(t.flow.view().doneSeconds).toBe(0);
    expect(t.w.last!.sessions).toHaveLength(0);
  });
});

describe("focus flow: a seat taken while walking to it", () => {
  it("someone else sat down first: no double seating - the player stands up, sees 'someone's here', no card, the other record stays", () => {
    const t = setup();
    t.player.sitAt("sofaA-2");
    t.flow.observe();
    expect(t.seats.sit("sofaA-2", "npc-3", t.now())).toBe(true); // 前往中过期后 NPC 坐了上去
    t.player.arrive();
    t.flow.observe();
    expect(t.player.state.phase).toBe("standing");
    expect(t.flow.view()).toMatchObject({ panel: null, toastKey: "seatTaken" });
    t.finishStand();
    expect(t.seats.holder("sofaA-2", t.now())?.occupantId).toBe("npc-3");
    expect(t.seats.reservedBy(PLAYER_ID, t.now())).toBeFalsy();
  });

  it("the same at a study seat: no card, no focus, no hold left behind", () => {
    const t = setup();
    t.player.sitAt("tblB-n-1");
    t.flow.observe();
    t.seats.sit("tblB-n-1", "npc-0", t.now());
    t.player.arrive();
    t.flow.observe();
    expect(t.flow.view().panel).toBeNull();
    expect(t.flow.view().focusing).toBe(false);
    t.finishStand();
    expect(t.seats.holder("tblB-n-1", t.now())?.occupantId).toBe("npc-0");
    expect(t.seats.reservedBy(PLAYER_ID, t.now())).toBeFalsy();
  });

  it("'back to my seat' claims the held seat for the walk, so it cannot be taken on the way", () => {
    const t = setup();
    t.sit("win-2");
    t.flow.skip();
    t.flow.rest();
    t.finishStand();
    t.go(14 * MIN + 59_000);
    expect(t.flow.returnToSeat()).toBe(true);
    t.go(2_000); // 保留在路上到期
    t.flow.tick();
    expect(t.seats.canTake("win-2", "npc-0", t.now())).toBe(false);
    t.player.arrive();
    t.flow.observe();
    expect(t.flow.view().panel).toBe("card");
  });
});

describe("focus flow: seat hold and returning", () => {
  it("leaving a study seat holds it 15 minutes; returning sits back down and prefills the unfinished task", () => {
    const t = setup();
    t.sit("tblB-s-1");
    t.flow.start("线性代数");
    t.go(2 * MIN);
    t.flow.rest();
    t.flow.answerDone(false);
    t.finishStand();
    let v = t.flow.view();
    expect(v.reservedSeat).toBe("tblB-s-1");
    expect(v.reservedUntilMs).toBe(t.now() + PLAYER_HOLD_MS);
    expect(t.flow.returnToSeat()).toBe(true);
    expect(t.player.state.phase).toBe("path");
    t.flow.observe();
    t.player.arrive();
    t.flow.observe();
    v = t.flow.view();
    expect(v.panel).toBe("card");
    expect(v.cardPrefill).toBe("线性代数");
    expect(v.reservedSeat).toBeNull(); // 坐回去了：不再是"保留"
    t.flow.start(v.cardPrefill);
    t.go(3 * MIN);
    t.flow.rest();
    t.flow.answerDone(true);
    const s = t.w.last!;
    expect(s.tasks).toHaveLength(1);
    expect(s.tasks[0]!.totalSeconds).toBe(5 * 60); // 续接同一个事项
    expect(s.sessions).toHaveLength(2);
  });

  it("the hold expires after 15 minutes (tick releases it); sitting at another study seat releases it at once", () => {
    const t = setup();
    t.sit("win-5");
    t.flow.skip();
    t.go(MIN);
    t.flow.rest();
    t.finishStand();
    t.go(PLAYER_HOLD_MS - 1);
    t.flow.tick();
    expect(t.flow.view().reservedSeat).toBe("win-5");
    t.go(1);
    t.flow.tick();
    expect(t.flow.view().reservedSeat).toBeNull();
    expect(t.flow.returnToSeat()).toBe(false);
    t.sit("win-5");
    t.flow.skip();
    t.flow.rest();
    t.finishStand();
    t.sit("win-6");
    expect(t.seats.holder("win-5", t.now())).toBeNull();
  });

  it("from a rest seat, 'back to my seat' stands up first and then walks to the held seat", () => {
    const t = setup();
    t.sit("win-7");
    t.flow.skip();
    t.go(MIN);
    t.flow.rest();
    t.finishStand();
    t.sit("bean-1");
    expect(t.flow.view().reservedSeat).toBe("win-7");
    expect(t.flow.returnToSeat()).toBe(true);
    expect(t.player.state.phase).toBe("standing");
    t.flow.observe();
    t.player.up();
    t.flow.observe(); // 回到 free：流程接着去保留的座位
    expect(t.player.state.phase).toBe("path");
  });
});

describe("focus flow: still there, pomodoro, heartbeat", () => {
  it("after 3 h the 'still there?' panel opens; 'I'm here' restarts the 3 h; no answer for 10 min ends at the popup time and stands up", () => {
    const t = setup();
    t.sit("read-n");
    t.flow.skip();
    const start = t.now();
    t.go(3 * 60 * MIN);
    t.flow.tick();
    expect(t.flow.view().panel).toBe("stillThere");
    expect(t.flow.view().askExpireMs).toBe(start + 3 * 60 * MIN + 10 * MIN);
    t.go(MIN);
    t.flow.stillHere();
    const ack = t.now();
    expect(t.flow.view().panel).toBeNull();
    t.go(3 * 60 * MIN - 1);
    t.flow.tick();
    expect(t.flow.view().panel).toBeNull();
    t.go(1);
    t.flow.tick();
    expect(t.flow.view().panel).toBe("stillThere");
    t.go(10 * MIN);
    t.flow.tick();
    const s = t.w.last!;
    expect(s.activeSession).toBeNull();
    const last = s.sessions.at(-1)!;
    expect(last.endReason).toBe("afk");
    expect(last.endMs).toBe(ack + 3 * 60 * MIN);
    expect(t.flow.view().panel).toBeNull();
    expect(t.flow.view().toastKey).toBe("afkEnded");
    expect(t.player.state.phase).toBe("standing");
  });

  it("pomodoro 25/5: one gentle 'break' cue per 25 minutes of focus, then a 'back' cue after 5 minutes of rest; off = never", () => {
    const base = blankSave();
    const t = setup({ ...base, settings: { ...base.settings, pomodoro: "25/5" } });
    t.sit("win-4");
    t.flow.skip();
    t.go(24 * MIN);
    t.flow.tick();
    expect(t.flow.view().toastSeq).toBe(0);
    t.go(MIN);
    t.flow.tick();
    expect(t.flow.view()).toMatchObject({ toastSeq: 1, toastKey: "pomoBreak" });
    t.flow.tick();
    expect(t.flow.view().toastSeq).toBe(1);
    expect(t.flow.view().focusing).toBe(true); // 只提醒，不切换
    t.flow.rest();
    t.finishStand();
    t.go(5 * MIN);
    t.flow.tick();
    expect(t.flow.view()).toMatchObject({ toastSeq: 2, toastKey: "pomoBack" });
    const off = setup();
    off.sit("win-4");
    off.flow.skip();
    off.go(60 * MIN);
    off.flow.tick();
    expect(off.flow.view().toastSeq).toBe(0);
  });

  it("while 'still there?' is up, ticks and flush stop the session clock at the popup time (closing the page then does not add the wait)", () => {
    const t = setup();
    t.sit("win-8");
    t.flow.skip();
    const start = t.now();
    const ask = start + 3 * 60 * MIN;
    t.go(3 * 60 * MIN);
    t.flow.tick();
    expect(t.flow.view().panel).toBe("stillThere");
    t.go(5 * MIN);
    t.flow.tick();
    expect(t.flow.save.activeSession!.lastSeenMs).toBe(ask);
    t.flow.flush();
    expect(t.w.last!.activeSession!.lastSeenMs).toBe(ask);
    expect(t.w.flushes).toBe(1);
  });

  it("flush after a long gap with no ticks (laptop asleep) ends the session at the popup time instead of beating to now", () => {
    const t = setup();
    t.sit("win-8");
    t.flow.skip();
    const start = t.now();
    t.go(8 * 60 * MIN); // 定时器挂起：中间一次 tick 都没有
    t.flow.flush();
    const s = t.w.last!;
    expect(s.activeSession).toBeNull();
    const last = s.sessions.at(-1)!;
    expect(last.endReason).toBe("afk");
    expect(last.endMs).toBe(start + 3 * 60 * MIN);
    expect(t.player.state.phase).toBe("standing");
  });

  it("heartbeat: lastSeenMs moves forward every 15 s of ticks; flush beats once more and writes immediately", () => {
    const t = setup();
    t.sit("win-8");
    t.flow.skip();
    const start = t.now();
    t.go(14_000);
    t.flow.tick();
    expect(t.flow.save.activeSession!.lastSeenMs).toBe(start);
    t.go(1_000);
    t.flow.tick();
    expect(t.flow.save.activeSession!.lastSeenMs).toBe(start + 15_000);
    expect(t.w.last!.activeSession!.lastSeenMs).toBe(start + 15_000);
    t.go(4_000);
    t.flow.flush();
    expect(t.w.last!.activeSession!.lastSeenMs).toBe(start + 19_000);
    expect(t.w.flushes).toBe(1);
  });
});

describe("focus flow: the page comes back from the back/forward cache", () => {
  it("pagehide beats to the moment of leaving; pageshow ends the session there (endReason close), the time away is not counted, the player stands", () => {
    const t = setup();
    t.sit("win-8");
    expect(t.flow.start("背单词")).toBe(true);
    const start = t.now();
    t.go(20 * MIN);
    t.flow.flush(); // pagehide
    const left = t.now();
    t.go(2 * 60 * MIN); // 离开两小时，再按"后退"回来
    expect(t.flow.resumeAfterCache()).toBe(true);
    const s = t.w.last!;
    expect(s.activeSession).toBeNull();
    const last = s.sessions.at(-1)!;
    expect(last).toMatchObject({ startMs: start, endMs: left, endReason: "close" });
    expect(s.tasks[0]!.totalSeconds).toBe(20 * 60);
    expect(s.daily["2026-11-26"]!.focusSeconds).toBe(20 * 60);
    expect(t.player.state.phase).toBe("standing");
    expect(t.flow.view().panel).toBeNull();
    t.finishStand();
    expect(t.seats.reservedBy(PLAYER_ID, t.now())?.seatId).toBe("win-8"); // 学习座位照常保留
  });

  it("an open 'still there?' or card is closed; without an open session nothing happens", () => {
    const t = setup();
    expect(t.flow.resumeAfterCache()).toBe(false);
    t.sit("win-8");
    expect(t.flow.view().panel).toBe("card");
    expect(t.flow.resumeAfterCache()).toBe(false); // 卡片开着、还没开始专注：没有段要结束，卡片留着
    t.flow.skip();
    t.go(3 * 60 * MIN);
    t.flow.tick();
    expect(t.flow.view().panel).toBe("stillThere");
    t.flow.flush();
    t.go(5 * MIN);
    expect(t.flow.resumeAfterCache()).toBe(true);
    expect(t.flow.view().panel).toBeNull();
    expect(t.w.last!.sessions.at(-1)!.endReason).toBe("close");
  });
});

describe("focus flow: fallback when the page was frozen (whatever order the events come in)", () => {
  /** 专注 minutes 分钟，每秒 tick 一次（真实时间），然后 pagehide。返回开始和离开的时刻。 */
  const focusThenLeave = (t: ReturnType<typeof setup>, minutes: number) => {
    t.sit("win-8");
    expect(t.flow.start("背单词")).toBe(true);
    const start = t.now();
    for (let i = 0; i < minutes * 60; i++) {
      t.live(1000);
      t.flow.tick();
    }
    t.flow.flush(); // pagehide
    return { start, left: t.now() };
  };

  it("a tick after a long real-time gap (bfcache restored with visibilitychange before pageshow, sleep) ends the session at lastSeenMs", () => {
    const t = setup();
    const { start, left } = focusThenLeave(t, 20);
    t.live(30 * MIN); // 冻结了 30 分钟
    t.flow.tick(); // visibilitychange(visible) 先到：tick 先于 pageshow
    const s = t.w.last!;
    expect(s.activeSession).toBeNull();
    expect(s.sessions.at(-1)).toMatchObject({ startMs: start, endMs: left, endReason: "close" });
    expect(s.tasks[0]!.totalSeconds).toBe(20 * 60);
    expect(t.player.state.phase).toBe("standing");
    // 之后 pageshow 的 resumeAfterCache：没有段了，什么都不做
    expect(t.flow.resumeAfterCache()).toBe(false);
    expect(t.w.last!.sessions).toHaveLength(1);
  });

  it(`the threshold is ${FROZEN_GAP_MS / 1000} s of real time: a hidden tab throttled to one tick a minute keeps focusing`, () => {
    expect(FROZEN_GAP_MS).toBe(8 * 15_000);
    const t = setup();
    focusThenLeave(t, 1);
    for (let i = 0; i < 10; i++) {
      t.live(61_000);
      t.flow.tick();
    }
    expect(t.flow.focusing).toBe(true);
    t.live(FROZEN_GAP_MS + 1);
    t.flow.tick();
    expect(t.flow.focusing).toBe(false);
  });

  it("jumping the game clock alone (the test hook) is not a freeze", () => {
    const t = setup();
    t.sit("win-8");
    t.flow.start("");
    t.go(2 * 60 * MIN);
    t.flow.tick();
    expect(t.flow.focusing).toBe(true);
  });

  it("a long gap without an open session does nothing", () => {
    const t = setup();
    t.flow.tick();
    t.live(60 * MIN);
    t.flow.tick();
    expect(t.w.writes).toBe(0);
  });
});
