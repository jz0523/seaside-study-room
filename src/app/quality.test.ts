import { describe, expect, it } from "vitest";
import { ADAPT, QUALITY, QUALITY_TIERS, TOUCH_QUALITY, createQualityController, qualityTable, tierPixelRatio, type QualityController, type QualityTier } from "./quality";
import { PIXEL_RATIO_CAP } from "../env/renderer";

/** 喂 ms 毫秒的帧，每帧间隔 frameMs；返回期间发生的换档（第几毫秒换到哪一档）。 */
function feed(q: QualityController, frameMs: number, ms: number, capped = false, t0 = 0): Array<{ at: number; to: QualityTier }> {
  const out: Array<{ at: number; to: QualityTier }> = [];
  let t = 0;
  while (t < ms) {
    t += frameMs;
    const to = q.observe(frameMs, capped);
    if (to) out.push({ at: t0 + t, to });
  }
  return out;
}

/** 喂间隔 frameMs 的帧，直到第一次换档就停（最多 maxMs）；返回换档时已经喂了多少毫秒、换到哪一档。 */
function untilChange(q: QualityController, frameMs: number, maxMs: number, capped = false): { at: number; to: QualityTier } | null {
  let t = 0;
  while (t < maxMs) {
    t += frameMs;
    const to = q.observe(frameMs, capped);
    if (to) return { at: t, to };
  }
  return null;
}

describe("quality tiers", () => {
  it("each tier is an object; high keeps the old pixel-ratio cap and draws everything", () => {
    expect(QUALITY_TIERS).toEqual(["high", "medium", "low"]);
    for (const t of QUALITY_TIERS) expect(QUALITY[t].id).toBe(t);
    expect(QUALITY.high.pixelCap).toBe(PIXEL_RATIO_CAP);
    expect(QUALITY.high).toMatchObject({ pixelScale: 1, npcOutlineM: Infinity, npcAnimFullM: Infinity, npcAnimEvery: 1 });
    expect(QUALITY.medium).toMatchObject({ npcOutlineM: 10, npcAnimFullM: 15, npcAnimEvery: 3 });
  });

  it("the pixel ratio goes down tier by tier on every screen (scale and cap)", () => {
    for (const dpr of [1, 1.25, 1.5, 2, 3]) {
      const [h, m, l] = QUALITY_TIERS.map((t) => tierPixelRatio(t, dpr));
      expect(h, `dpr ${dpr}`).toBeGreaterThan(m!);
      expect(m, `dpr ${dpr}`).toBeGreaterThan(l!);
      expect(h).toBe(Math.min(dpr, PIXEL_RATIO_CAP));
    }
    expect(QUALITY_TIERS.map((t) => tierPixelRatio(t, 1))).toEqual([1, 0.85, 0.7]);
    expect(QUALITY_TIERS.map((t) => tierPixelRatio(t, 1.5))).toEqual([1.25, 1, 0.8]);
    expect(tierPixelRatio("high", Number.NaN)).toBe(1);
  });
});

describe("the auto quality controller", () => {
  it("stays on high at a steady 60 fps, and on a steady 30 fps cap while focusing", () => {
    const q = createQualityController();
    expect(feed(q, 16.7, 60_000)).toEqual([]);
    expect(feed(q, 33.3, 60_000, true)).toEqual([]);
    expect(q.tier).toBe("high");
  });

  it("drops one tier after 3 s of frames slower than 25 ms, not before", () => {
    const q = createQualityController();
    const changes = feed(q, 40, 10_000);
    expect(changes[0]!.to).toBe("medium");
    // 平滑值要先爬过 25 ms（约 0.1 s），之后连续 3 s
    expect(changes[0]!.at).toBeGreaterThanOrEqual(ADAPT.slowForMs);
    expect(changes[0]!.at).toBeLessThan(ADAPT.slowForMs + 400);
  });

  it("a cooldown keeps it on the new tier for 5 s without counting; faster but still slow after that → one more tier 3 s later, then it stays on low", () => {
    const q = createQualityController();
    const first = untilChange(q, 40, 5000);
    expect(first?.to).toBe("medium");
    // 降档真的让帧变快了（40 → 34 ms，约 15 %），但仍然比 25 ms 慢：冷却（不累计）结束后再连续 3 s → low
    const second = untilChange(q, 34, 20_000);
    expect(second?.to).toBe("low");
    expect(second!.at).toBeGreaterThanOrEqual(ADAPT.cooldownMs + ADAPT.slowForMs);
    expect(second!.at).toBeLessThan(ADAPT.cooldownMs + ADAPT.slowForMs + 100);
    // 低档上又快了一点（34 → 29 ms），仍然卡：停在 low（没有更低的一档）
    expect(feed(q, 29, 30_000)).toEqual([]);
    expect(q.tier).toBe("low");
  });

  it("nothing is counted during the cooldown: slow frames right after a drop do not shorten the next 3 s", () => {
    const q = createQualityController();
    expect(untilChange(q, 40, 5000)?.to).toBe("medium");
    feed(q, 34, ADAPT.cooldownMs - 100);
    expect(q.info().slowMs).toBe(0);
    expect(q.info().fastMs).toBe(0);
  });

  it("a browser capping rAF at 30 fps (Chrome's power saver): at most one brief drop, then back to high and no more drops", () => {
    const q = createQualityController();
    const c = feed(q, 1000 / 30, 120_000);
    expect(c.map((x) => x.to)).toEqual(["medium", "high"]);
    expect(c[0]!.at).toBeLessThan(ADAPT.slowForMs + 400);
    expect(c[1]!.at - c[0]!.at).toBeGreaterThanOrEqual(ADAPT.cooldownMs);
    expect(c[1]!.at - c[0]!.at).toBeLessThan(ADAPT.cooldownMs + 100);
    expect(q.tier).toBe("high");
    expect(q.info().holdMs).toBeCloseTo(1000 / 30, 1);
    expect(q.info().drops.high).toBe(0); // 没用的那次降档不算"掉下来过"（不加退避）
  });

  it("a drop that made frames faster is kept; one that changed them by less than 10 % is undone", () => {
    const kept = createQualityController();
    expect(untilChange(kept, 40, 5000)?.to).toBe("medium");
    expect(feed(kept, 22, 30_000)).toEqual([]); // 40 → 22 ms：变快了，22 ms 不卡也不算"顺"，停在 medium
    expect(kept.tier).toBe("medium");
    expect(kept.info().holdMs).toBeNull();

    const undone = createQualityController();
    expect(untilChange(undone, 40, 5000)?.to).toBe("medium");
    const back = untilChange(undone, 37, 20_000); // 40 → 37 ms：只差 7.5 %
    expect(back?.to).toBe("high");
    expect(back!.at).toBeGreaterThanOrEqual(ADAPT.cooldownMs); // 冷却一结束就判断
    expect(back!.at).toBeLessThan(ADAPT.cooldownMs + 100);
    expect(undone.info().holdMs).not.toBeNull();
    expect(feed(undone, 37, 60_000)).toEqual([]);
  });

  it("the hold lifts when the frame interval changes clearly (then 3 s of new stutter drops a tier) or the target changes", () => {
    const q = createQualityController();
    feed(q, 1000 / 30, 30_000);
    expect(q.info().holdMs).not.toBeNull();
    const d = untilChange(q, 45, 10_000); // 33 → 45 ms：明显更慢了
    expect(d?.to).toBe("medium");
    expect(d!.at).toBeGreaterThanOrEqual(ADAPT.slowForMs);
    expect(q.info().holdMs).toBeNull();

    const r = createQualityController();
    feed(r, 1000 / 30, 30_000);
    expect(r.info().holdMs).not.toBeNull();
    feed(r, 1000 / 30, 1000, true); // 开始入座限帧：目标间隔变了
    expect(r.info().holdMs).toBeNull();
  });

  it("single hitches and short bursts do not count: 25 ms frames are not 'slower than 25 ms', a 2 s burst is not 3 s", () => {
    const q = createQualityController();
    expect(feed(q, 25, 20_000)).toEqual([]);
    for (let i = 0; i < 20; i++) {
      q.observe(200, false); // 一帧卡 200 ms
      feed(q, 16.7, 1000);
    }
    feed(q, 40, 2000);
    expect(feed(q, 16.7, 1000)).toEqual([]);
    expect(q.tier).toBe("high");
  });

  it("does not take the 30 fps focus cap for stutter, but stutter under the cap (below 20 fps) still counts", () => {
    const q = createQualityController();
    expect(feed(q, 33.3, 30_000, true)).toEqual([]);
    const c = feed(q, 60, 10_000, true);
    expect(c[0]?.to).toBe("medium");
  });

  it("switching the cap on or off restarts the judgement (the 33 ms average is not carried into the 60 fps target)", () => {
    const q = createQualityController();
    feed(q, 33.3, 10_000, true);
    expect(feed(q, 16.7, 10_000, false)).toEqual([]);
    expect(q.info().smoothedMs).toBeLessThan(18);
  });

  it("ignores the giant first interval after the tab comes back from the background", () => {
    const q = createQualityController();
    feed(q, 16.7, 2000);
    expect(q.observe(45_000, false)).toBeNull();
    expect(q.info().smoothedMs).toBeLessThan(18);
    expect(feed(q, 16.7, 10_000)).toEqual([]);
  });

  it("rises one tier after 20 s on time; a tier it fell from again needs twice as long (no 3 s stutter every 23 s)", () => {
    const q = createQualityController();
    expect(untilChange(q, 40, 5000)?.to).toBe("medium");
    // 降档后的冷却（5 s）里不累计，之后按时到的帧连续 20 s
    let c = feed(q, 16.7, ADAPT.cooldownMs + ADAPT.riseForMs - 500);
    expect(c).toEqual([]);
    c = feed(q, 16.7, 2000);
    expect(c.map((x) => x.to)).toEqual(["high"]);
    // 回到 high 又卡 → medium；再升回 high 要 40 s
    expect(untilChange(q, 40, 15_000)?.to).toBe("medium");
    expect(q.info().needRiseMs).toBe(2 * ADAPT.riseForMs);
    expect(feed(q, 16.7, ADAPT.cooldownMs + 2 * ADAPT.riseForMs - 500)).toEqual([]);
    expect(feed(q, 16.7, 2000).map((x) => x.to)).toEqual(["high"]);
  });

  it("frames that are neither slow nor on time (20–25 ms) hold the tier", () => {
    const q = createQualityController("auto", "low");
    expect(feed(q, 22, 60_000)).toEqual([]);
    expect(q.tier).toBe("low");
  });

  it("a fixed setting never changes on its own; switching back to auto starts from the current tier", () => {
    const q = createQualityController("medium");
    expect(q.tier).toBe("medium");
    expect(feed(q, 80, 20_000)).toEqual([]);
    expect(feed(q, 16.7, 60_000)).toEqual([]);
    expect(q.setSetting("low")).toBe("low");
    expect(q.setSetting("auto")).toBe("low");
    expect(feed(q, 16.7, 21_000).map((x) => x.to)).toEqual(["medium"]);
    expect(q.setSetting("high")).toBe("high");
  });
});

describe("touch-device tiers (2026-11-28)", () => {
  it("phones (DPR 3) render at 1.25 / 1.0 / 0.75; the desktop table is untouched", () => {
    expect(QUALITY_TIERS.map((t) => tierPixelRatio(t, 3, TOUCH_QUALITY))).toEqual([1.25, 1.0, 0.75]);
    expect(QUALITY_TIERS.map((t) => tierPixelRatio(t, 3))).toEqual([1.25, 1.0, 0.8]);
    expect(qualityTable(false)).toBe(QUALITY);
    expect(qualityTable(true)).toBe(TOUCH_QUALITY);
    // a DPR 1 touch screen still scales like the desktop one
    expect(tierPixelRatio("medium", 1, TOUCH_QUALITY)).toBeCloseTo(0.85);
  });
  it("never sharper than the desktop tier, low draws fewer NPC outlines", () => {
    for (const t of QUALITY_TIERS) expect(TOUCH_QUALITY[t].pixelCap).toBeLessThanOrEqual(QUALITY[t].pixelCap);
    expect(TOUCH_QUALITY.low.npcOutlineM).toBeLessThan(QUALITY.low.npcOutlineM);
    expect(TOUCH_QUALITY.high.npcOutlineM).toBe(Infinity);
  });
  it("the auto controller can start on medium and judges against 30 fps when capped", () => {
    const q = createQualityController("auto", "medium");
    expect(q.tier).toBe("medium");
    // 30 fps frames under a 30 fps cap are on time: rises after 20 s
    expect(untilChange(q, 1000 / 30, 25_000, true)).toEqual({ at: expect.any(Number), to: "high" });
    const q2 = createQualityController("auto", "medium");
    // 60 ms frames under the 30 fps cap are slow (> 50 ms): drops after 3 s
    const d = untilChange(q2, 60, 10_000, true);
    expect(d?.to).toBe("low");
  });
});
