/**
 * 全局座位占用表（规格 3.1 第 6 条"占座"；批次 C 的 NPC 往同一张表里登记，所以按"占用者 id"设计，不写死成玩家）。
 * 纯逻辑：不依赖 three.js 和 DOM，时间由调用方传进来。
 *
 * 每个座位最多一条记录：谁（occupantId）、坐着（"seated"）还是保留着（"reserved"，到 untilMs 为止）。
 * 规则：
 * - sit：座位空着、或本来就是这个占用者的 → 记成坐着；别人坐着 / 保留着（未到期）→ 返回 false，什么都不改。
 *   坐到一个**学习座位**上 = 换座：这个占用者在别的学习座位上的记录（坐着或保留着）一起释放（规格："坐到别的学习座位则释放"）。
 *   坐到一个**休息位**上：只释放他在别的休息位上的记录，学习座位的保留不动（休息完还能回去）。
 * - leave：离开座位。holdMs > 0 → 改成保留到 now + holdMs（玩家离开学习座位时 15 分钟）；否则直接释放。
 * - expire：到期的保留删掉，返回被删的那些（调用方据此收起桌上的占座道具）。查询函数也把到期的当作空座，不必先 expire。
 * - claim（M4 批次 C）："前往中"：某人已经选定这个座位、正在走过去。到期（untilMs）前别人不能坐、不能选（canTake = false），
 *   占座道具不摆（只有 reserved 才摆）。同一个占用者同时只有一个 claim（新的 claim 替掉旧的）。到了 → sit 把它变成 seated；
 *   放弃 → unclaim；忘了放弃 → 到期自动失效。玩家点了座位之后 NPC 就不会再选它；NPC 选座也先 claim，避免两个人走向同一个座位。
 * - 每次有变化通知订阅者（占座道具、批次 C 的 NPC 选座）。
 */

export type SeatHoldState = "seated" | "reserved" | "claimed";
export type SeatHold = { seatId: string; occupantId: string; state: SeatHoldState; /** 保留 / 前往到这一刻（坐着时为 null）。 */ untilMs: number | null };

/** 玩家离开学习座位后座位保留多久。 */
export const PLAYER_HOLD_MS = 15 * 60_000;
/** 玩家点了座位、走过去的路上，座位"前往中"最多保留多久（走得再远也用不了这么久；放弃时立刻释放）。 */
export const PLAYER_CLAIM_MS = 60_000;

export type SeatTable = {
  /** 坐下（见文件顶部的规则）。 */
  sit(seatId: string, occupantId: string, now: number): boolean;
  /** 离开：holdMs > 0 时保留到 now + holdMs，否则释放。不是这个占用者的座位时什么都不做。 */
  leave(seatId: string, occupantId: string, now: number, holdMs: number): void;
  /** 前往中：座位空着（或本来就是他的）时记成 claimed 到 now + ttlMs，返回 true；别人的 → false。他别的 claim 一起释放。 */
  claim(seatId: string, occupantId: string, now: number, ttlMs: number): boolean;
  /** 放弃这个占用者的 claim（有的话）。 */
  unclaim(occupantId: string): void;
  /** 这个占用者现在 claim 着的座位。 */
  claimedBy(occupantId: string, now: number): SeatHold | null;
  /** 释放某个座位（给了 occupantId 时只在是他的记录时释放）。 */
  release(seatId: string, occupantId?: string): void;
  /** 座位现在的记录（到期的保留当作没有）。 */
  holder(seatId: string, now: number): SeatHold | null;
  /** 这个占用者现在能不能坐这个座位（空着，或本来就是他的）。 */
  canTake(seatId: string, occupantId: string, now: number): boolean;
  /** 这个占用者保留着（离开了、没到期）的那个学习座位。 */
  reservedBy(occupantId: string, now: number): SeatHold | null;
  /** 删掉到期的保留，返回被删的记录。 */
  expire(now: number): SeatHold[];
  /** 全部有效记录（按座位 id 排序）。 */
  all(now: number): SeatHold[];
  subscribe(fn: () => void): () => void;
};

/** isStudy：座位是不是学习座位（布局里 kind === "study"）。 */
export function createSeatTable(isStudy: (seatId: string) => boolean): SeatTable {
  const holds = new Map<string, SeatHold>();
  const subs = new Set<() => void>();
  const notify = () => {
    for (const fn of [...subs]) fn();
  };
  const live = (h: SeatHold | undefined, now: number): SeatHold | null => (!h ? null : h.state !== "seated" && h.untilMs !== null && h.untilMs <= now ? null : h);

  const table: SeatTable = {
    sit(seatId, occupantId, now) {
      const cur = live(holds.get(seatId), now);
      if (cur && cur.occupantId !== occupantId) return false;
      const study = isStudy(seatId);
      for (const [id, h] of [...holds]) {
        if (id === seatId || h.occupantId !== occupantId) continue;
        if (study ? isStudy(id) : !isStudy(id)) holds.delete(id);
      }
      holds.set(seatId, { seatId, occupantId, state: "seated", untilMs: null });
      notify();
      return true;
    },
    leave(seatId, occupantId, now, holdMs) {
      const cur = holds.get(seatId);
      if (!cur || cur.occupantId !== occupantId) return;
      if (holdMs > 0) holds.set(seatId, { seatId, occupantId, state: "reserved", untilMs: now + holdMs });
      else holds.delete(seatId);
      notify();
    },
    claim(seatId, occupantId, now, ttlMs) {
      const cur = live(holds.get(seatId), now);
      if (cur && cur.occupantId !== occupantId) return false;
      for (const [id, h] of [...holds]) if (id !== seatId && h.occupantId === occupantId && h.state === "claimed") holds.delete(id);
      // 自己坐着 / 保留着的座位再 claim：不降级（走回自己保留的座位时记录仍是 reserved），但保留至少延到这次 claim 的期限，
      // 免得保留在走回去的路上到期、被别人抢先坐下（M4 合并前审查）
      if (!cur || cur.state === "claimed") holds.set(seatId, { seatId, occupantId, state: "claimed", untilMs: now + Math.max(0, ttlMs) });
      else if (cur.state === "reserved" && cur.untilMs !== null) holds.set(seatId, { ...cur, untilMs: Math.max(cur.untilMs, now + Math.max(0, ttlMs)) });
      notify();
      return true;
    },
    unclaim(occupantId) {
      let changed = false;
      for (const [id, h] of [...holds]) {
        if (h.occupantId === occupantId && h.state === "claimed") {
          holds.delete(id);
          changed = true;
        }
      }
      if (changed) notify();
    },
    claimedBy(occupantId, now) {
      for (const h of holds.values()) if (h.occupantId === occupantId && h.state === "claimed" && live(h, now)) return h;
      return null;
    },
    release(seatId, occupantId) {
      const cur = holds.get(seatId);
      if (!cur || (occupantId !== undefined && cur.occupantId !== occupantId)) return;
      holds.delete(seatId);
      notify();
    },
    holder: (seatId, now) => live(holds.get(seatId), now),
    canTake(seatId, occupantId, now) {
      const cur = live(holds.get(seatId), now);
      return !cur || cur.occupantId === occupantId;
    },
    reservedBy(occupantId, now) {
      for (const h of holds.values()) if (h.occupantId === occupantId && h.state === "reserved" && live(h, now)) return h;
      return null;
    },
    expire(now) {
      const gone: SeatHold[] = [];
      for (const [id, h] of [...holds]) {
        if (!live(h, now)) {
          holds.delete(id);
          gone.push(h);
        }
      }
      if (gone.length) notify();
      return gone;
    },
    all(now) {
      return [...holds.values()].filter((h) => live(h, now)).sort((a, b) => (a.seatId < b.seatId ? -1 : a.seatId > b.seatId ? 1 : 0));
    },
    subscribe(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
  };
  return table;
}
