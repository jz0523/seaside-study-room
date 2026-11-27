import { describe, expect, it } from "vitest";
import { DIMS, LAYOUT } from "../layout";
import { LOOP_FADE_S, LOOP_MAX_TRIES, MUSIC_FADE_S, loopRetryMs, nextPlayable, PRIME_S, ROOM_FADE_S, WAVES_BY_ROOM, createPlaylist, equalPower, equalPowerCurve, equalPowerFrom, roomAt, seamStep, shuffleRound, trackRoom, volumeGain } from "./plan";

/** 可复现的伪随机（mulberry32）。 */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("music order", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g"];
  it("a round is a permutation of all tracks", () => {
    for (let s = 1; s < 50; s++) expect([...shuffleRound(ids, null, rng(s))].sort()).toEqual(ids);
  });
  it("a new round never starts with the track that ended the last one", () => {
    for (let s = 1; s < 500; s++) {
      for (const last of ids) expect(shuffleRound(ids, last, rng(s))[0]).not.toBe(last);
    }
  });
  it("the playlist plays every track once per round, reshuffles, and never repeats a track back to back", () => {
    for (let s = 1; s < 40; s++) {
      const p = createPlaylist(ids, rng(s));
      const seq = Array.from({ length: ids.length * 6 }, () => p.next()!);
      for (let r = 0; r < 6; r++) expect(seq.slice(r * 7, r * 7 + 7).sort()).toEqual(ids);
      for (let i = 1; i < seq.length; i++) expect(seq[i]).not.toBe(seq[i - 1]);
    }
  });
  it("rounds differ (it really shuffles) and one track or none still works", () => {
    const p = createPlaylist(ids, rng(7));
    const r1 = Array.from({ length: 7 }, () => p.next());
    const r2 = Array.from({ length: 7 }, () => p.next());
    expect(r1).not.toEqual(r2);
    const one = createPlaylist(["x"], rng(1));
    expect([one.next(), one.next()]).toEqual(["x", "x"]);
    expect(createPlaylist([], rng(1)).next()).toBeNull();
  });
});

describe("crossfade timing", () => {
  it("music: prime 8 s before the fade, fade 4 s before the end", () => {
    expect(MUSIC_FADE_S).toBe(4);
    expect(PRIME_S).toBe(8);
    const d = 300;
    expect(seamStep(0, d, MUSIC_FADE_S)).toEqual({ kind: "wait" });
    expect(seamStep(d - 4 - 8 - 0.01, d, MUSIC_FADE_S)).toEqual({ kind: "wait" });
    expect(seamStep(d - 4 - 8, d, MUSIC_FADE_S)).toEqual({ kind: "prime" });
    expect(seamStep(d - 4.01, d, MUSIC_FADE_S)).toEqual({ kind: "prime" });
    expect(seamStep(d - 4, d, MUSIC_FADE_S)).toEqual({ kind: "fade", fadeS: 4 });
  });
  it("loops: the second element takes over 2 s before the end of the file", () => {
    expect(LOOP_FADE_S).toBe(2);
    expect(seamStep(117.99, 120, LOOP_FADE_S).kind).toBe("prime");
    expect(seamStep(118, 120, LOOP_FADE_S)).toEqual({ kind: "fade", fadeS: 2 });
  });
  it("a late check (the 250 ms timer) shortens the fade so the old side reaches 0 at the end of its file", () => {
    expect(seamStep(296.25, 300, 4)).toEqual({ kind: "fade", fadeS: 3.75 });
    expect(seamStep(300, 300, 4)).toEqual({ kind: "fade", fadeS: 0.05 });
  });
  it("unknown duration (no metadata yet, a live stream) waits; a very short file fades over half its length", () => {
    expect(seamStep(10, Number.NaN, 4).kind).toBe("wait");
    expect(seamStep(10, Infinity, 4).kind).toBe("wait");
    expect(seamStep(10, 0, 4).kind).toBe("wait");
    expect(seamStep(3, 6, 4)).toEqual({ kind: "fade", fadeS: 3 });
  });
  it("equal-power: the squares add up to 1 all the way across; the curves go 0 → 1 and 1 → 0", () => {
    for (let p = 0; p <= 1.0001; p += 0.05) {
      const g = equalPower(p);
      expect(g.out ** 2 + g.in ** 2).toBeCloseTo(1, 9);
    }
    expect(equalPower(0)).toEqual({ out: 1, in: 0 });
    expect(equalPower(1).in).toBe(1);
    expect(equalPower(1).out).toBeCloseTo(0, 12);
    const up = equalPowerCurve("in", 16);
    const down = equalPowerCurve("out", 16);
    expect(up.length).toBe(16);
    expect(up[0]).toBe(0);
    expect(up[15]).toBe(1);
    expect(down[0]).toBe(1);
    expect(down[15]).toBeCloseTo(0, 6);
    for (let i = 1; i < 16; i++) expect(up[i]!).toBeGreaterThan(up[i - 1]!);
  });

  it("a fade starts from the gain's current value (a deck still fading in does not jump to 1 before fading out)", () => {
    const out = equalPowerFrom("out", 0.4, 16);
    expect(out[0]).toBeCloseTo(0.4, 6);
    expect(out[15]).toBeCloseTo(0, 6);
    for (let i = 1; i < 16; i++) expect(out[i]!).toBeLessThanOrEqual(out[i - 1]! + 1e-7);
    const inn = equalPowerFrom("in", 0.25, 16);
    expect(inn[0]).toBeCloseTo(0.25, 6);
    expect(inn[15]).toBeCloseTo(1, 6);
    expect([...equalPowerFrom("out", 1, 16)]).toEqual([...equalPowerCurve("out", 16)]);
    expect([...equalPowerFrom("in", 0, 16)]).toEqual([...equalPowerCurve("in", 16)]);
    expect(equalPowerFrom("out", Number.NaN, 4)[0]).toBe(1);
    expect(equalPowerFrom("out", 3, 4)[0]).toBe(1);
  });
});

describe("after an error", () => {
  it("music skips the files that failed and gives up only when every track has failed", () => {
    const all = ["a", "b", "c"];
    let i = 0;
    const next = () => all[i++ % all.length]!;
    expect(nextPlayable(all, new Set(), next)).toBe("a");
    expect(nextPlayable(all, new Set(["b"]), next)).toBe("c"); // 轮到 b：跳过
    expect(nextPlayable(all, new Set(["a", "c"]), next)).toBe("b");
    expect(nextPlayable(all, new Set(all), next)).toBeNull();
    expect(nextPlayable([], new Set(), next)).toBeNull();
    // 播放列表给出的东西一直是失败过的（不该发生）：也不会无限循环
    let calls = 0;
    expect(nextPlayable(all, new Set(["a"]), () => (calls++, "a"))).toBeNull();
    expect(calls).toBe(all.length * 2 + 2);
  });

  it("a loop layer gets 3 tries with a growing back-off", () => {
    expect(LOOP_MAX_TRIES).toBe(3);
    expect([1, 2].map(loopRetryMs)).toEqual([2000, 4000]);
  });
});

describe("waves by room", () => {
  it("library muffled and quiet, lounge clearer, terrace unfiltered; a 1.5 s transition", () => {
    expect(WAVES_BY_ROOM).toEqual({ library: { cutoffHz: 900, gain: 0.45 }, lounge: { cutoffHz: 2800, gain: 0.7 }, terrace: { cutoffHz: 20000, gain: 1 } });
    expect(ROOM_FADE_S).toBe(1.5);
    for (const r of LAYOUT.rooms) expect(WAVES_BY_ROOM[r.id]).toBeDefined();
  });
  const inset = DIMS.wallThickness / 2;
  it("rooms come from LAYOUT.rooms: the spawn is in the library, each room's centre is in that room", () => {
    expect(roomAt(LAYOUT.rooms, LAYOUT.spawn.pos, inset)).toBe("library");
    for (const r of LAYOUT.rooms) expect(roomAt(LAYOUT.rooms, { x: (r.rect.x0 + r.rect.x1) / 2, z: (r.rect.z0 + r.rect.z1) / 2 }, inset)).toBe(r.id);
  });
  it("in a doorway (on the shared wall line) the player is in no room, and keeps the last room's sound", () => {
    const lib = LAYOUT.rooms.find((r) => r.id === "library")!.rect;
    const door = { x: lib.x1, z: 3 };
    expect(roomAt(LAYOUT.rooms, door, inset)).toBeNull();
    expect(trackRoom("library", LAYOUT.rooms, door, inset)).toBe("library");
    expect(trackRoom("lounge", LAYOUT.rooms, door, inset)).toBe("lounge");
    expect(trackRoom("library", LAYOUT.rooms, { x: lib.x1 + 1, z: 3 }, inset)).toBe("lounge");
    expect(trackRoom("lounge", LAYOUT.rooms, { x: 18, z: 8.5 }, inset)).toBe("terrace");
    expect(trackRoom("terrace", LAYOUT.rooms, { x: 40, z: 40 }, inset)).toBe("terrace");
  });
});

describe("volume curve", () => {
  it("perceptual v²: 0 → 0, 1 → 1, half way → a quarter; out of range and NaN are clamped", () => {
    expect(volumeGain(0)).toBe(0);
    expect(volumeGain(1)).toBe(1);
    expect(volumeGain(0.5)).toBeCloseTo(0.25, 12);
    expect(volumeGain(0.7)).toBeCloseTo(0.49, 12);
    expect(volumeGain(2)).toBe(1);
    expect(volumeGain(-1)).toBe(0);
    expect(volumeGain(Number.NaN)).toBe(0);
    for (let v = 0.05; v <= 1; v += 0.05) expect(volumeGain(v)).toBeGreaterThan(volumeGain(v - 0.05));
  });
});
