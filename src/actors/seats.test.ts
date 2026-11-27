import { describe, expect, it, vi } from "vitest";
import { LAYOUT, seatById } from "../layout";
import { PLAYER_CLAIM_MS, PLAYER_HOLD_MS, createSeatTable } from "./seats";

const isStudy = (id: string) => seatById(id).kind === "study";
const MIN = 60_000;

describe("seat table", () => {
  it("a free seat can be taken; someone else's seat (seated or reserved, not expired) cannot", () => {
    const t = createSeatTable(isStudy);
    expect(t.canTake("win-1", "player", 0)).toBe(true);
    expect(t.sit("win-1", "player", 0)).toBe(true);
    expect(t.holder("win-1", 0)).toEqual({ seatId: "win-1", occupantId: "player", state: "seated", untilMs: null });
    expect(t.sit("win-1", "npc-3", 0)).toBe(false);
    expect(t.canTake("win-1", "npc-3", 0)).toBe(false);
    expect(t.canTake("win-1", "player", 0)).toBe(true);
    t.leave("win-1", "player", 1000, PLAYER_HOLD_MS);
    expect(t.holder("win-1", 1000)).toEqual({ seatId: "win-1", occupantId: "player", state: "reserved", untilMs: 1000 + 15 * MIN });
    expect(t.sit("win-1", "npc-3", 2000)).toBe(false);
    expect(t.holder("win-1", 2000)?.occupantId).toBe("player");
  });

  it("a reservation lasts 15 minutes; after that the seat is free and expire() reports it once", () => {
    const t = createSeatTable(isStudy);
    t.sit("tblA-n-2", "player", 0);
    t.leave("tblA-n-2", "player", 0, PLAYER_HOLD_MS);
    expect(PLAYER_HOLD_MS).toBe(15 * MIN);
    expect(t.reservedBy("player", 15 * MIN - 1)?.seatId).toBe("tblA-n-2");
    expect(t.reservedBy("player", 15 * MIN)).toBeNull();
    expect(t.canTake("tblA-n-2", "npc-1", 15 * MIN)).toBe(true);
    const gone = t.expire(15 * MIN);
    expect(gone.map((h) => h.seatId)).toEqual(["tblA-n-2"]);
    expect(t.expire(16 * MIN)).toEqual([]);
    expect(t.all(16 * MIN)).toEqual([]);
  });

  it("sitting down at another study seat releases the old reservation; sitting on a rest seat keeps it", () => {
    const t = createSeatTable(isStudy);
    t.sit("win-2", "player", 0);
    t.leave("win-2", "player", 0, PLAYER_HOLD_MS);
    t.sit("sofaA-1", "player", MIN);
    expect(t.reservedBy("player", MIN)?.seatId).toBe("win-2");
    expect(t.holder("sofaA-1", MIN)?.state).toBe("seated");
    t.leave("sofaA-1", "player", 2 * MIN, 0);
    expect(t.holder("sofaA-1", 2 * MIN)).toBeNull();
    t.sit("tblB-s-3", "player", 3 * MIN);
    expect(t.reservedBy("player", 3 * MIN)).toBeNull();
    expect(t.holder("win-2", 3 * MIN)).toBeNull();
    expect(t.all(3 * MIN).map((h) => h.seatId)).toEqual(["tblB-s-3"]);
  });

  it("occupants are independent: an NPC's reservation is untouched by the player changing seats", () => {
    const t = createSeatTable(isStudy);
    t.sit("win-3", "npc-1", 0);
    t.leave("win-3", "npc-1", 0, 5 * MIN);
    t.sit("win-4", "player", 0);
    t.sit("win-5", "player", MIN);
    expect(t.holder("win-3", MIN)?.occupantId).toBe("npc-1");
    expect(t.holder("win-4", MIN)).toBeNull();
    t.release("win-3", "player"); // 不是他的：不动
    expect(t.holder("win-3", MIN)?.occupantId).toBe("npc-1");
    t.release("win-3");
    expect(t.holder("win-3", MIN)).toBeNull();
  });

  it("leave by someone who is not the holder does nothing; subscribers hear every change", () => {
    const t = createSeatTable(isStudy);
    const fn = vi.fn();
    t.subscribe(fn);
    t.sit("read-n", "player", 0);
    t.leave("read-n", "npc-2", 0, PLAYER_HOLD_MS);
    expect(t.holder("read-n", 0)?.state).toBe("seated");
    expect(fn).toHaveBeenCalledTimes(1);
    t.leave("read-n", "player", 0, PLAYER_HOLD_MS);
    t.expire(PLAYER_HOLD_MS);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("claim (on the way to a seat): others cannot take or claim it; the claimant sits; one claim per occupant; unclaim and expiry free it", () => {
    const t = createSeatTable(isStudy);
    expect(t.claim("win-2", "player", 0, PLAYER_CLAIM_MS)).toBe(true);
    expect(t.holder("win-2", 0)).toEqual({ seatId: "win-2", occupantId: "player", state: "claimed", untilMs: PLAYER_CLAIM_MS });
    expect(t.canTake("win-2", "npc-0", 10)).toBe(false);
    expect(t.claim("win-2", "npc-0", 10, 5000)).toBe(false);
    expect(t.sit("win-2", "npc-0", 10)).toBe(false);
    expect(t.claimedBy("player", 10)?.seatId).toBe("win-2");
    // 换一个座位 claim：旧的那个放开
    expect(t.claim("win-3", "player", 20, PLAYER_CLAIM_MS)).toBe(true);
    expect(t.holder("win-2", 20)).toBeNull();
    expect(t.claimedBy("player", 20)?.seatId).toBe("win-3");
    // 到了：sit 把 claim 变成坐着
    expect(t.sit("win-3", "player", 30)).toBe(true);
    expect(t.holder("win-3", 30)?.state).toBe("seated");
    expect(t.claimedBy("player", 30)).toBeNull();
    // 放弃
    t.claim("sofaA-1", "npc-1", 40, 5000);
    t.unclaim("npc-1");
    expect(t.canTake("sofaA-1", "player", 41)).toBe(true);
    // 到期
    t.claim("sofaA-2", "npc-2", 100, 5000);
    expect(t.canTake("sofaA-2", "player", 5099)).toBe(false);
    expect(t.canTake("sofaA-2", "player", 5100)).toBe(true);
    expect(t.expire(5100).map((h) => h.seatId)).toEqual(["sofaA-2"]);
  });

  it("claiming one's own reserved seat keeps the reservation (walking back to it); claims never show up as reserved", () => {
    const t = createSeatTable(isStudy);
    t.sit("tblB-n-2", "npc-3", 0);
    t.leave("tblB-n-2", "npc-3", 0, 10 * MIN);
    expect(t.claim("tblB-n-2", "npc-3", MIN, 30_000)).toBe(true);
    expect(t.holder("tblB-n-2", MIN)).toEqual({ seatId: "tblB-n-2", occupantId: "npc-3", state: "reserved", untilMs: 10 * MIN });
    t.claim("bean-1", "player", 0, PLAYER_CLAIM_MS);
    expect(t.reservedBy("player", 0)).toBeNull();
    expect(t.all(0).filter((h) => h.state === "reserved").map((h) => h.seatId)).toEqual(["tblB-n-2"]);
  });

  it("every layout seat is either study or rest", () => {
    for (const s of LAYOUT.seats) expect(["study", "rest"]).toContain(s.kind);
  });
});
