/**
 * 玩家的专注流程（M4 批次 B；规格 3.1–3.5、6.1–6.2）：把 src/game/ 的纯逻辑接到玩家控制器、座位占用表和存档写入上。
 * 不碰 three.js 和 DOM（界面只读 view()、调动作方法），所以可以单测：时钟、控制器、写入器都是注入的。
 *
 * ── 状态从哪来（规格 3.2："游戏逻辑是主"）──
 * 专注 = 存档里有进行中的段（save.activeSession）。它只在"坐在学习座位上、点了专注卡片的开始 / 跳过"时开始，
 * 在"点休息 / '还在吗'超时 / 离开座位"时结束——所以有进行中的段 ⇔ 坐在学习座位上且已开始专注；其余都是休息。
 * 移动、入座、起身一律调控制器现有的接口（sitAt / stand），这里不另起一套移动逻辑。
 *
 * ── 流程 ──
 *   坐到学习座位（控制器进入 seated）→ 弹专注卡片（预填最近的进行中事项）→ 开始 / 跳过 → 专注，计时。
 *   坐到休息位 → 休息，不弹卡片。
 *   点"休息" → 先 endFocus（结束时刻 = 点击的时刻）；这段关联了事项就问"完成了吗？"，答完再起身；没有事项直接起身。
 *   起身离开学习座位 → 座位保留 15 分钟（座位占用表），桌上摆占座道具；"回到座位"→ 寻路 → 坐下 → 卡片预填，一键继续。
 *   专注中每秒 tick：打卡（justCheckedIn → 盖章）、番茄钟提醒、"还在吗"（3 小时弹窗，10 分钟无响应以弹窗时刻结束）、
 *   每 15 秒心跳写盘、占座到期释放。关页面（pagehide / 隐藏）时 flush：心跳 + 立刻写盘。
 */
import { type SeatTable, PLAYER_CLAIM_MS, PLAYER_HOLD_MS } from "../actors/seats";
import { type Calendar } from "../game/calendar";
import { updateCheckIn } from "../game/checkin";
import { endIfAfk, pomodoroCue, stillThere } from "../game/pomodoro";
import { type Save, type SaveWriter } from "../game/save";
import { beginFocus, completeTask, prefillTask } from "../game/tasks";
import { type FocusEnd, HEARTBEAT_MS, endFocus, heartbeat } from "../game/timer";
import { type Phase } from "../player/controller";

/** 玩家在座位表、气泡层里的 id。 */
export const PLAYER_ID = "player";

export type Panel = "card" | "doneAsk" | "stillThere";
export type ToastKey = "pomoBreak" | "pomoBack" | "afkEnded" | "seatTaken";

/** 控制器里流程要用的那一点（PlayerController 满足它）。 */
export type FlowPlayer = { readonly state: { phase: Phase; seatId: string | null }; sitAt(seatId: string): boolean; stand(): boolean };

export type FlowDeps = {
  now(): number;
  cal: Calendar;
  player: FlowPlayer;
  seats: SeatTable;
  isStudy(seatId: string): boolean;
  writer: SaveWriter;
  /**
   * 真实的墙钟（缺省 Date.now）：只用来发现"页面被冻结过"（往返缓存、睡眠、浏览器冻结后台标签页）。不能用游戏时钟——
   * 端到端测试用钩子把游戏时钟一下拨几十分钟（快进打卡），那不是冻结。
   */
  wall?: () => number;
};

/**
 * 两次 tick / flush 之间的真实时间超过这么久 = 页面被冻结过（定时器每秒一次；Chrome 对隐藏太久的标签页最多把定时器放慢到每分钟一次，
 * 所以门槛取 8 个心跳间隔 = 2 分钟，不取 4 个 = 正好 1 分钟）。这时以 lastSeenMs 结束进行中的段，和 visibilitychange / pageshow 的先后无关。
 */
export const FROZEN_GAP_MS = 8 * HEARTBEAT_MS;

/** 界面要显示的全部东西（只有原始值：放进 store 时逐项比较，不变就不重画）。 */
export type FlowView = {
  panel: Panel | null;
  /** 每次打开专注卡片加 1（界面据此重新挂载卡片、填入预填）。 */
  cardSeq: number;
  cardPrefill: string;
  focusing: boolean;
  focusText: string | null;
  focusStartMs: number | null;
  /** 完成询问：问的是哪个事项、这段记了多少秒。 */
  doneText: string | null;
  doneSeconds: number;
  /** "还在吗"弹窗的截止时刻（倒计时到这一刻）。 */
  askExpireMs: number | null;
  reservedSeat: string | null;
  reservedUntilMs: number | null;
  /** 盖章 / 提示：每出现一次加 1（界面据此播一次动画）。 */
  stampSeq: number;
  toastSeq: number;
  toastKey: ToastKey | null;
};

export class FocusFlow {
  private save_: Save;
  private panel: Panel | null = null;
  private cardSeq = 0;
  private cardPrefill = "";
  private doneTaskId: string | null = null;
  private doneSeconds = 0;
  /** 上一次点"还在"的时刻（运行时变量，不进存档）。 */
  private ackMs: number | null = null;
  private askExpireMs: number | null = null;
  /** 番茄钟已经提醒过几次（pomodoroCue 的 shown）。 */
  private pomoShown = 0;
  /** 这次休息从什么时候开始（结束一段专注的时刻）；这次打开页面还没专注过时 null（不提醒"该回来了"）。 */
  private restSinceMs: number | null = null;
  private lastBeatMs = 0;
  /** 上一次 tick / flush / 开始专注的真实时刻（deps.wall）；null = 还没有过。 */
  private lastAliveWall: number | null = null;
  private readonly stamped = new Set<string>();
  private stampSeq = 0;
  private toastSeq = 0;
  private toastKey: ToastKey | null = null;
  private prevPhase: Phase;
  private prevSeat: string | null;
  /** 坐在休息位上点了"回到座位"：先起身，回到 free 后再去这个座位。 */
  private pendingSeat: string | null = null;
  private readonly subs = new Set<() => void>();

  constructor(
    save: Save,
    private readonly deps: FlowDeps,
  ) {
    this.save_ = save;
    this.prevPhase = deps.player.state.phase;
    this.prevSeat = deps.player.state.seatId;
  }

  get save(): Save {
    return this.save_;
  }

  /** 存档在流程之外被改了（批次 D 的主页：改名、换装、设置）：换上新的并写盘。 */
  replaceSave(save: Save): void {
    if (save === this.save_) return;
    this.save_ = save;
    this.deps.writer.save(save);
    this.emit();
  }

  get focusing(): boolean {
    return this.save_.activeSession !== null;
  }

  status(): "focus" | "rest" {
    return this.focusing ? "focus" : "rest";
  }

  onChange(fn: () => void): () => void {
    this.subs.add(fn);
    return () => {
      this.subs.delete(fn);
    };
  }

  private emit(): void {
    for (const fn of [...this.subs]) fn();
  }

  private commit(save: Save): void {
    if (save === this.save_) return;
    this.save_ = save;
    this.deps.writer.save(save);
  }

  private taskText(id: string | null): string | null {
    return id === null ? null : (this.save_.tasks.find((t) => t.id === id)?.text ?? null);
  }

  private stamp(day: string): void {
    if (this.stamped.has(day)) return;
    this.stamped.add(day);
    this.stampSeq++;
  }

  private toast(key: ToastKey): void {
    this.toastKey = key;
    this.toastSeq++;
  }

  /** 结束这一段之后的共同收尾：盖章（今天刚打卡时）、休息开始、番茄钟计数清零。 */
  private ended(r: FocusEnd, restFrom: number): void {
    this.commit(r.save);
    const today = this.deps.cal.dayKey(this.deps.now());
    if (r.newlyCheckedIn.includes(today)) this.stamp(today);
    this.restSinceMs = restFrom;
    this.pomoShown = 0;
    this.ackMs = null;
    this.askExpireMs = null;
  }

  view(): FlowView {
    const a = this.save_.activeSession;
    const r = this.deps.seats.reservedBy(PLAYER_ID, this.deps.now());
    return {
      panel: this.panel,
      cardSeq: this.cardSeq,
      cardPrefill: this.cardPrefill,
      focusing: a !== null,
      focusText: a ? this.taskText(a.taskId) : null,
      focusStartMs: a ? a.startMs : null,
      doneText: this.taskText(this.doneTaskId),
      doneSeconds: this.doneSeconds,
      askExpireMs: this.panel === "stillThere" ? this.askExpireMs : null,
      reservedSeat: r?.seatId ?? null,
      reservedUntilMs: r?.untilMs ?? null,
      stampSeq: this.stampSeq,
      toastSeq: this.toastSeq,
      toastKey: this.toastKey,
    };
  }

  /** 每帧在 player.update 之后调：看控制器的阶段变化（坐下了、起身了、回到 free 了）。 */
  observe(): void {
    const { phase, seatId } = this.deps.player.state;
    if (phase === this.prevPhase) {
      if (seatId) this.prevSeat = seatId;
      return;
    }
    const was = this.prevPhase;
    const left = this.prevSeat;
    this.prevPhase = phase;
    if (seatId) this.prevSeat = seatId;
    if (phase === "seated" && seatId) this.onSat(seatId);
    else if (was === "seated" && left) this.onLeft(left);
    if (phase === "free") {
      this.prevSeat = null;
      if (this.pendingSeat) {
        const id = this.pendingSeat;
        this.pendingSeat = null;
        const t = this.deps.now();
        if (this.deps.seats.canTake(id, PLAYER_ID, t) && this.deps.player.sitAt(id)) this.deps.seats.claim(id, PLAYER_ID, t, PLAYER_CLAIM_MS);
      }
    }
    this.emit();
  }

  private onSat(seatId: string): void {
    const now = this.deps.now();
    // 走过去的路上座位被别人坐了（"前往中"过期、或标签页在后台时 NPC 选了它）：不叠坐，站起来并提示"有人"（M4 合并前审查）
    if (!this.deps.seats.sit(seatId, PLAYER_ID, now)) {
      this.deps.player.stand();
      this.toast("seatTaken");
      return;
    }
    if (!this.deps.isStudy(seatId)) return;
    this.panel = "card";
    this.cardSeq++;
    this.cardPrefill = prefillTask(this.save_)?.text ?? "";
  }

  private onLeft(seatId: string): void {
    const now = this.deps.now();
    // 叠坐被拒后起身：这个座位不是玩家的，不留保留、不动别人的记录
    if (this.deps.seats.holder(seatId, now)?.occupantId !== PLAYER_ID) return;
    // 正常情况下离座前已经结束了专注（点"休息"）；别的路径起身时也不能留着一段没结束的专注
    if (this.save_.activeSession) this.ended(endFocus(this.save_, now, "rest", this.deps.cal), now);
    if (this.panel === "card" || this.panel === "doneAsk") this.panel = null;
    this.deps.seats.leave(seatId, PLAYER_ID, now, this.deps.isStudy(seatId) ? PLAYER_HOLD_MS : 0);
  }

  /** 专注卡片"开始"。内容超过 40 字时不开始，返回 false（界面已经挡住了，这里再兜一次）。 */
  start(raw: string): boolean {
    if (this.panel !== "card") return false;
    const now = this.deps.now();
    const r = beginFocus(this.save_, raw, now, this.deps.cal);
    if (!r.ok) return false;
    this.commit(r.save);
    this.panel = null;
    this.ackMs = null;
    this.askExpireMs = null;
    this.pomoShown = 0;
    this.restSinceMs = null;
    this.lastBeatMs = now;
    this.lastAliveWall = this.wall();
    this.emit();
    return true;
  }

  private wall(): number {
    return (this.deps.wall ?? Date.now)();
  }

  /** 专注卡片"跳过"：照样进入专注，只是不写内容（规格 3.1 第 3 条）。 */
  skip(): void {
    this.start("");
  }

  /** 点"休息"。 */
  rest(): void {
    if (!this.save_.activeSession || this.panel !== null) return;
    const now = this.deps.now();
    const r = endFocus(this.save_, now, "rest", this.deps.cal);
    this.ended(r, now);
    if (r.taskId !== null) {
      this.panel = "doneAsk";
      this.doneTaskId = r.taskId;
      this.doneSeconds = r.seconds;
    } else {
      this.deps.player.stand();
    }
    this.emit();
  }

  /** 完成询问的回答：true = 完成了，false = 还没，稍后继续。答完起身。 */
  answerDone(done: boolean): void {
    if (this.panel !== "doneAsk") return;
    if (done && this.doneTaskId) this.commit(completeTask(this.save_, this.doneTaskId, this.deps.now()));
    this.panel = null;
    this.doneTaskId = null;
    this.deps.player.stand();
    this.emit();
  }

  /** "还在吗？"点"还在"。 */
  stillHere(): void {
    if (this.panel !== "stillThere") return;
    this.ackMs = this.deps.now();
    this.askExpireMs = null;
    this.panel = null;
    this.emit();
  }

  /** "回到座位"：自动寻路过去坐下（坐在休息位上时先起身）。没有保留的座位时返回 false。 */
  returnToSeat(): boolean {
    const now = this.deps.now();
    const r = this.deps.seats.reservedBy(PLAYER_ID, now);
    if (!r || this.panel !== null) return false;
    const { phase } = this.deps.player.state;
    if (phase === "free" || phase === "path") {
      // 走过去的路上也"前往中"：保留在路上到期时 NPC 不会抢先坐下（到了由 onSat 的 seats.sit 变成"坐着"）
      if (!this.deps.player.sitAt(r.seatId)) return false;
      this.deps.seats.claim(r.seatId, PLAYER_ID, now, PLAYER_CLAIM_MS);
      return true;
    }
    if (phase === "seated" && !this.focusing) {
      this.pendingSeat = r.seatId;
      return this.deps.player.stand();
    }
    return false;
  }

  /** Esc：关最上层的面板（卡片 = 跳过；完成询问 = 还没；"还在吗" = 还在）。关了返回 true。 */
  escape(): boolean {
    if (this.panel === "card") this.skip();
    else if (this.panel === "doneAsk") this.answerDone(false);
    else if (this.panel === "stillThere") this.stillHere();
    else return false;
    return true;
  }

  /** 大约每秒调一次（按时间戳算，调得稀一点也不会算错）。 */
  tick(): void {
    const { now: clock, cal, seats } = this.deps;
    const now = clock();
    const wall = this.wall();
    const frozen = this.lastAliveWall !== null && wall - this.lastAliveWall > FROZEN_GAP_MS;
    this.lastAliveWall = wall;
    // 兜底（M5 合并前审查）：页面被冻结过——以最后在线的时刻结束这一段，离开的时间不算（和关页面再打开一样）。
    // 正常情况下往返缓存由 main.ts 的 pageshow 先处理（resumeAfterCache）；这里不依赖事件的先后
    let changed = false;
    if (this.save_.activeSession && frozen) {
      this.endAtLastSeen();
      changed = true;
    }
    if (seats.expire(now).length > 0) changed = true;
    const a = this.save_.activeSession;
    const mode = this.save_.settings.pomodoro;
    if (a) {
      const st = stillThere(a.startMs, this.ackMs, now);
      if (st.state === "expired") {
        this.endAfk(now, st.askMs);
        this.emit();
        return;
      }
      // "还在吗"弹着的时候，专注只算到弹窗那一刻：心跳和打卡都不越过它（否则弹窗后直接关页面会多算最多 10 分钟）
      const upTo = st.state === "ask" ? st.askMs : now;
      if (st.state === "ask" && this.panel !== "stillThere") {
        this.panel = "stillThere";
        this.askExpireMs = st.expireMs;
        changed = true;
      }
      const c = updateCheckIn(this.save_, upTo, cal);
      if (c.save !== this.save_) {
        this.commit(c.save);
        if (c.justCheckedIn) this.stamp(c.day);
        this.lastBeatMs = now; // updateCheckIn 顺带推了 lastSeenMs（到 upTo）
        changed = true;
      }
      const p = pomodoroCue({ mode, phase: "focus", sinceMs: a.startMs, now, shown: this.pomoShown });
      if (p.cue) {
        this.toast("pomoBreak");
        changed = true;
      }
      this.pomoShown = p.due;
      if (now - this.lastBeatMs >= HEARTBEAT_MS) {
        this.lastBeatMs = now;
        this.commit(heartbeat(this.save_, upTo));
      }
    } else if (this.restSinceMs !== null) {
      const p = pomodoroCue({ mode, phase: "rest", sinceMs: this.restSinceMs, now, shown: this.pomoShown });
      if (p.cue) {
        this.toast("pomoBack");
        changed = true;
      }
      this.pomoShown = p.due;
    }
    if (changed) this.emit();
  }

  /** 关页面 / 切到后台：心跳一次并立刻写盘（下次打开时 recoverOnLoad 以这个时刻补记）。 */
  flush(): void {
    const now = this.deps.now();
    this.lastAliveWall = this.wall();
    const a = this.save_.activeSession;
    if (a) {
      // 和 tick 同一条边界（M4 合并前审查）："还在吗"已经超时（例如合盖睡了几小时、醒来还没轮到 tick 就关页面）→ 以弹窗时刻结束这一段；
      // 正弹着 → 心跳只写到弹窗时刻；其余 → 写到现在
      const st = stillThere(a.startMs, this.ackMs, now);
      if (st.state === "expired") {
        this.endAfk(now, st.askMs);
        this.emit();
      } else {
        this.lastBeatMs = now;
        this.commit(heartbeat(this.save_, st.state === "ask" ? st.askMs : now));
      }
    }
    this.deps.writer.flush();
  }

  /**
   * 页面从往返缓存（bfcache）里恢复（pageshow 且 persisted；M4 合并前审查）：离开就是"关闭页面"（规格 3.1 第 9 条），
   * 离开时的 flush 已经把心跳写到了离开的那一刻——以 lastSeenMs 结束进行中的段（endReason "close"，和下次打开时 recoverOnLoad 补记的一样），
   * 关掉卡片 / 询问 / "还在吗"，起身（学习座位照常保留 15 分钟）。没有进行中的段时什么都不做。返回有没有结束一段。
   */
  resumeAfterCache(): boolean {
    this.lastAliveWall = this.wall();
    if (!this.save_.activeSession) return false;
    this.endAtLastSeen();
    this.emit();
    return true;
  }

  /** 以 lastSeenMs 结束进行中的段（endReason "close"），关掉卡片 / 询问 / "还在吗"，起身。 */
  private endAtLastSeen(): void {
    const a = this.save_.activeSession;
    if (!a) return;
    this.ended(endFocus(this.save_, a.lastSeenMs, "close", this.deps.cal), this.deps.now());
    this.panel = null;
    this.doneTaskId = null;
    this.deps.player.stand();
  }

  /** "还在吗"超时：以弹窗时刻结束这一段，起身，提示。 */
  private endAfk(now: number, askMs: number): void {
    const r = endIfAfk(this.save_, now, this.ackMs, this.deps.cal)!;
    this.ended(r, askMs);
    this.panel = null;
    this.toast("afkEnded");
    this.deps.player.stand();
  }
}
