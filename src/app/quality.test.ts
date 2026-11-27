import { describe, expect, it } from "vitest";
import { ADAPT, QUALITY, QUALITY_TIERS, createQualityController, tierPixelRatio, type QualityController, type QualityTier } from "./quality";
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

  it("a cooldown keeps it on the new tier for 5 s; still slow after that → one more tier, then it stays on low", () => {
    const q = createQualityController();
    const changes = feed(q, 40, 30_000);
    expect(changes.map((c) => c.to)).toEqual(["medium", "low"]);
    expect(changes[1]!.at - changes[0]!.at).toBeGreaterThanOrEqual(ADAPT.cooldownMs);
    expect(changes[1]!.at - changes[0]!.at).toBeLessThan(ADAPT.cooldownMs + 100);
    expect(q.tier).toBe("low");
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
    feed(q, 40, 4000); // → medium
    expect(q.tier).toBe("medium");
    let c = feed(q, 16.7, ADAPT.riseForMs - 500);
    expect(c).toEqual([]);
    c = feed(q, 16.7, 2000);
    expect(c.map((x) => x.to)).toEqual(["high"]);
    // 回到 high 又卡 → medium；再升回 high 要 40 s
    feed(q, 40, 6000);
    expect(q.tier).toBe("medium");
    expect(q.info().needRiseMs).toBe(2 * ADAPT.riseForMs);
    expect(feed(q, 16.7, 2 * ADAPT.riseForMs - 500)).toEqual([]);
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
