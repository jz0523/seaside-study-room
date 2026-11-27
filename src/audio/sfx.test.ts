import { describe, expect, it } from "vitest";
import { SFX, SFX_NAMES, createSfxBank } from "./sfx";

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("one-shot sound effects", () => {
  it("the table has every name from the spec's appendix B", () => {
    expect([...SFX_NAMES].sort()).toEqual(["footstep", "gull", "note-pin", "page-turn", "pomodoro-bell", "sit", "stamp", "stand", "tea-pour"]);
    for (const n of SFX_NAMES) expect(SFX[n]).toBeGreaterThan(0);
  });

  it("names the manifest does not list are skipped without any request", async () => {
    const urls: string[] = [];
    const bank = createSfxBank<string>({}, async (u) => (urls.push(u), u), () => {});
    bank.preload();
    for (let i = 0; i < 5; i++) for (const n of SFX_NAMES) bank.play(n);
    bank.play("not-a-sound");
    await flush();
    expect(urls).toEqual([]);
    const info = bank.info();
    expect(info.calls.sit).toBe(5);
    expect(info.requests).toEqual({});
    expect(Object.values(info.states).every((s) => s === "absent")).toBe(true);
  });

  it("a listed file that cannot be fetched (404) is requested once, then never again, and stays silent", async () => {
    const urls: string[] = [];
    const played: string[] = [];
    const bank = createSfxBank<string>({ sit: "sfx/sit.mp3", stamp: "sfx/stamp.mp3" }, async (u) => (urls.push(u), u.includes("sit") ? null : u), (b) => played.push(b));
    bank.play("sit");
    bank.play("sit");
    await flush();
    for (let i = 0; i < 10; i++) bank.play("sit");
    bank.preload();
    await flush();
    expect(urls.filter((u) => u.includes("sit"))).toEqual(["sfx/sit.mp3"]);
    expect(bank.info().states.sit).toBe("missing");
    expect(bank.info().requests.sit).toBe(1);
    expect(played.filter((b) => b.includes("sit"))).toEqual([]);
    // 取得到的那个：预加载请求一次，之后每次都播
    bank.play("stamp");
    bank.play("stamp");
    expect(urls.filter((u) => u.includes("stamp"))).toEqual(["sfx/stamp.mp3"]);
    expect(played).toEqual(["sfx/stamp.mp3", "sfx/stamp.mp3"]);
  });

  it("a loader that throws counts as missing; a player that throws is swallowed", async () => {
    const bank = createSfxBank<string>(
      { gull: "sfx/gull.mp3", stand: "sfx/stand.ogg" },
      async (u) => {
        if (u.includes("gull")) throw new Error("network");
        return u;
      },
      () => {
        throw new Error("decode");
      },
    );
    bank.preload();
    await flush();
    expect(bank.info().states.gull).toBe("missing");
    expect(() => bank.play("stand")).not.toThrow();
  });
});
