import { describe, expect, it, vi } from "vitest";
import { DEFAULT_AVATAR } from "../avatar/looks";
import { NAME_ADJECTIVES } from "./names";
import { createRng } from "./rng";
import { BACKUP_PREFIX, DEFAULT_SETTINGS, LIMITS, SAVE_KEY, type Save, createSave, createSaveWriter, loadSave, newId, validateSave } from "./save";
import { memStorage } from "./testkit";

const NOW = Date.UTC(2026, 10, 26, 4);
const opts = (browserLang = "zh-CN") => ({ now: NOW, random: createRng(42), browserLang });

/** 一份字段齐全、完全合法的存档。 */
function fullSave(): Save {
  return {
    schemaVersion: 1,
    profile: { name: "困困松果", avatar: { hair: 2, hairColor: 5, skin: 1, top: 3, bottom: 2, acc: ["glasses", "beanie"] }, lang: "zh" },
    settings: { pomodoro: "25/5", focusFps: 60, volumes: { music: 0.3, waves: 1, rain: 0.2 }, quality: "medium" },
    tasks: [
      { id: "t-1", text: "线性代数", createdMs: NOW - 9e6, doneMs: null, totalSeconds: 1800 },
      { id: "t-2", text: "背单词", createdMs: NOW - 8e6, doneMs: NOW - 7e6, totalSeconds: 600 },
    ],
    sessions: [
      { id: "s-1", taskId: "t-1", startMs: NOW - 9e6, endMs: NOW - 9e6 + 1.8e6, endReason: "rest" },
      { id: "s-2", taskId: null, startMs: NOW - 5e6, endMs: NOW - 4e6, endReason: "close" },
    ],
    daily: { "2026-11-25": { focusSeconds: 3600, checkedIn: true }, "2026-11-26": { focusSeconds: 600, checkedIn: false } },
    wallNotes: [{ id: "n-1", text: "加油！\n明天见", color: 3, createdMs: NOW - 1000 }],
    activeSession: { taskId: "t-1", startMs: NOW - 60_000, lastSeenMs: NOW - 15_000 },
  };
}

const raw = (s: unknown) => JSON.stringify(s);
const stored = (s: ReturnType<typeof memStorage>) => JSON.parse(s.data.get(SAVE_KEY)!) as Save;
const backups = (s: ReturnType<typeof memStorage>) => [...s.data.keys()].filter((k) => k.startsWith(BACKUP_PREFIX));

describe("createSave: first visit", () => {
  it("random adjective + noun name in the browser's language, default look, default settings, nothing recorded", () => {
    // 2026-11-28：原来用 zh-TW 测简体；五种语言后 zh-TW 是繁体，这里换成 zh-CN（繁体、日文、韩文见下面"five languages"）
    const zh = createSave({ random: createRng(1), browserLang: "zh-CN" });
    expect(zh.profile.lang).toBe("zh");
    expect(NAME_ADJECTIVES.zh.some((a) => zh.profile.name.startsWith(a))).toBe(true);
    expect(zh.profile.avatar).toEqual(DEFAULT_AVATAR);
    expect(zh.settings).toEqual(DEFAULT_SETTINGS);
    expect(zh.settings.volumes.rain).toBe(0);
    expect([zh.tasks, zh.sessions, zh.wallNotes, zh.daily, zh.activeSession]).toEqual([[], [], [], {}, null]);
    const en = createSave({ random: createRng(1), browserLang: "en-GB" });
    expect(en.profile.lang).toBe("en");
    expect(en.profile.name).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
  });
});

describe("loadSave", () => {
  it("empty storage → a new save, written straight away so the random name sticks on reload", () => {
    const s = memStorage();
    const first = loadSave(s, opts());
    expect(first).toMatchObject({ status: "new", volatile: false, backupKey: null });
    expect(stored(s)).toEqual(first.save);
    const again = loadSave(s, { ...opts(), random: createRng(999) });
    expect(again.status).toBe("loaded");
    expect(again.save.profile.name).toBe(first.save.profile.name);
  });

  it("a valid save loads unchanged, with no backup and no write", () => {
    const s = memStorage({ [SAVE_KEY]: raw(fullSave()) });
    const r = loadSave(s, opts());
    expect(r).toMatchObject({ status: "loaded", volatile: false, backupKey: null, problems: [] });
    expect(r.save).toEqual(fullSave());
    expect(s.writes).toBe(0);
  });

  it("not JSON, not an object, or an unknown schemaVersion (including a future one) → the whole save is reset and the raw text backed up", () => {
    const cases = ["{not json", "[]", "42", '"text"', "null", raw({ ...fullSave(), schemaVersion: 2 }), raw({ ...fullSave(), schemaVersion: "1" }), raw({ profile: {} })];
    for (const text of cases) {
      const s = memStorage({ [SAVE_KEY]: text });
      const r = loadSave(s, opts());
      expect(r.status, text).toBe("reset");
      expect(r.backupKey).toBe(`${BACKUP_PREFIX}${NOW}`);
      expect(s.data.get(r.backupKey!)).toBe(text);
      expect(r.save.tasks).toEqual([]);
      expect(stored(s)).toEqual(r.save);
    }
  });

  it("repairs field by field: one bad task / session / note is dropped and the rest kept; the raw text is backed up once", () => {
    const save = fullSave() as unknown as Record<string, unknown> & Save;
    const bad = {
      ...save,
      tasks: [...save.tasks, { id: "t-3", text: 42, createdMs: NOW, doneMs: null, totalSeconds: 0 }, { id: "t-1", text: "dup", createdMs: NOW, doneMs: null, totalSeconds: 0 }, "junk"],
      sessions: [...save.sessions, { id: "s-3", taskId: null, startMs: NOW, endMs: NOW - 1, endReason: "rest" }, { id: "s-4", taskId: null, startMs: NOW, endMs: NOW + 1, endReason: "nap" }],
      wallNotes: [...save.wallNotes, { id: "n-2", text: "", color: 0, createdMs: NOW }],
    };
    const s = memStorage({ [SAVE_KEY]: raw(bad) });
    const r = loadSave(s, opts());
    expect(r.status).toBe("repaired");
    expect(r.save).toEqual(fullSave());
    expect(r.problems.join(" ")).toMatch(/tasks: dropped 3.*sessions: dropped 2.*wallNotes: dropped 1/);
    expect(backups(s)).toEqual([`${BACKUP_PREFIX}${NOW}`]);
    expect(s.data.get(r.backupKey!)).toBe(raw(bad));
    // 写回的是干净的存档：再读一次是 loaded，不会再备份
    expect(loadSave(s, { ...opts(), now: NOW + 1 }).status).toBe("loaded");
    expect(backups(s).length).toBe(1);
  });

  it("repairs values: wrong-typed or out-of-range fields fall back; overlong text is cut; dangling task ids become null", () => {
    const save = fullSave();
    const bad = {
      ...save,
      profile: { name: "这个名字实在是太长了超过了十六个字的限制", avatar: { ...save.profile.avatar, hair: 9, top: -1 }, lang: "fr" },
      settings: { pomodoro: "15/3", focusFps: 144, volumes: { music: 7, waves: -1, rain: "loud" } },
      tasks: [{ ...save.tasks[0]!, text: "长".repeat(60), totalSeconds: -5 }, save.tasks[1]],
      sessions: [...save.sessions, { id: "s-9", taskId: "t-gone", startMs: NOW - 100, endMs: NOW, endReason: "afk" }],
      daily: { ...save.daily, "2026-02-30": { focusSeconds: 10, checkedIn: false }, "2026-11-20": { focusSeconds: 1e9, checkedIn: "yes" }, "2026-11-21": { focusSeconds: Number.NaN } },
      wallNotes: [{ ...save.wallNotes[0]!, color: 9, text: "字".repeat(150) }],
      activeSession: { taskId: "t-gone", startMs: NOW, lastSeenMs: NOW - 5 },
    };
    const r = loadSave(memStorage({ [SAVE_KEY]: JSON.stringify(bad) }), opts("en-US"));
    expect(r.status).toBe("repaired");
    expect(r.save.profile.lang).toBe("en");
    expect(r.save.profile.name).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
    expect(r.save.profile.avatar).toEqual({ ...save.profile.avatar, hair: 0, top: 0 });
    expect(r.save.settings).toEqual({ pomodoro: "off", focusFps: 30, volumes: { music: 1, waves: 0, rain: 0 }, quality: "auto" });
    expect(r.save.tasks[0]).toEqual({ ...save.tasks[0], text: "长".repeat(40), totalSeconds: 0 });
    expect(r.save.sessions.at(-1)!.taskId).toBeNull();
    expect(r.save.daily).toEqual({ ...save.daily, "2026-11-20": { focusSeconds: 90000, checkedIn: true } });
    expect(r.save.wallNotes[0]).toMatchObject({ color: 0, text: "字".repeat(100) });
    expect(r.save.activeSession).toEqual({ taskId: null, startMs: NOW, lastSeenMs: NOW });
  });

  it("an M4 save (settings without the M5 quality field) loads as is with quality auto: no repair, no backup, no write", () => {
    const old = fullSave() as unknown as { settings: Record<string, unknown> };
    delete old.settings.quality;
    const s = memStorage({ [SAVE_KEY]: raw(old) });
    const r = loadSave(s, opts());
    expect(r).toMatchObject({ status: "loaded", backupKey: null, problems: [] });
    expect(r.save.settings).toEqual({ ...fullSave().settings, quality: "auto" });
    expect(s.writes).toBe(0);
    expect(backups(s)).toEqual([]);
  });

  it("settings.fps (2026-11-28) is optional: absent stays absent (no repair), 30 / 60 load as is, anything else is dropped as a repair", () => {
    const none = loadSave(memStorage({ [SAVE_KEY]: raw(fullSave()) }), opts());
    expect(none.status).toBe("loaded");
    expect("fps" in none.save.settings).toBe(false);
    const with60 = fullSave() as unknown as { settings: Record<string, unknown> };
    with60.settings.fps = 60;
    const r60 = loadSave(memStorage({ [SAVE_KEY]: raw(with60) }), opts());
    expect(r60).toMatchObject({ status: "loaded", problems: [] });
    expect(r60.save.settings.fps).toBe(60);
    with60.settings.fps = 120;
    const bad = loadSave(memStorage({ [SAVE_KEY]: raw(with60) }), opts());
    expect(bad.status).toBe("repaired");
    expect(bad.problems).toContain("settings.fps");
    expect("fps" in bad.save.settings).toBe(false);
  });

  it("raw is the text on disk after loading: what was read (even an M4 save that differs from the in-memory save), or what was written back", () => {
    const old = fullSave() as unknown as { settings: Record<string, unknown> };
    delete old.settings.quality;
    const text = raw(old);
    const r = loadSave(memStorage({ [SAVE_KEY]: text }), opts());
    expect(r.raw).toBe(text);
    expect(JSON.stringify(r.save)).not.toBe(text); // 内存里补成了 auto：拿它和磁盘比会误报"别的标签页写过"
    const fresh = memStorage();
    const n = loadSave(fresh, opts());
    expect(n.status).toBe("new");
    expect(n.raw).toBe(fresh.data.get(SAVE_KEY));
    const bad = memStorage({ [SAVE_KEY]: "{bad" });
    expect(loadSave(bad, opts()).raw).toBe(bad.data.get(SAVE_KEY));
    const throwing = () => {
      throw new Error("no");
    };
    expect(loadSave({ getItem: () => null, setItem: throwing, removeItem: throwing }, opts()).raw).toBeNull();
    expect(loadSave(null, opts()).raw).toBeNull();
  });

  it("an unknown quality value is repaired to auto (and the raw text backed up)", () => {
    const bad = { ...fullSave(), settings: { ...fullSave().settings, quality: "ultra" } };
    const s = memStorage({ [SAVE_KEY]: raw(bad) });
    const r = loadSave(s, opts());
    expect(r.status).toBe("repaired");
    expect(r.problems).toContain("settings.quality");
    expect(r.save.settings.quality).toBe("auto");
    expect(backups(s).length).toBe(1);
  });

  it("missing sections are rebuilt instead of throwing the whole save away; extra unknown fields are ignored silently", () => {
    const r1 = loadSave(memStorage({ [SAVE_KEY]: raw({ schemaVersion: 1 }) }), opts());
    expect(r1.status).toBe("repaired");
    expect(r1.save.tasks).toEqual([]);
    expect(r1.save.profile.avatar).toEqual(DEFAULT_AVATAR);
    const r2 = loadSave(memStorage({ [SAVE_KEY]: raw({ ...fullSave(), futureThing: [1, 2], profile: { ...fullSave().profile, title: "x" } }) }), opts());
    expect(r2.status).toBe("loaded");
    expect(r2.save).toEqual(fullSave());
  });

  it("huge arrays are capped to the newest entries without throwing", () => {
    const save = fullSave();
    const sessions = Array.from({ length: 60_000 }, (_, i) => ({ id: `s-${i}`, taskId: null, startMs: i * 1000, endMs: i * 1000 + 500, endReason: "rest" }));
    const tasks = Array.from({ length: 3000 }, (_, i) => ({ id: `t-${i}`, text: `task ${i}`, createdMs: i, doneMs: null, totalSeconds: 0 }));
    const notes = Array.from({ length: 500 }, (_, i) => ({ id: `n-${i}`, text: "hi", color: 1, createdMs: i }));
    const r = loadSave(memStorage({ [SAVE_KEY]: raw({ ...save, sessions, tasks, wallNotes: notes, activeSession: null }) }), opts());
    expect(r.status).toBe("repaired");
    expect(r.save.sessions.length).toBe(LIMITS.sessions);
    expect(r.save.sessions[0]!.id).toBe(`s-${60_000 - LIMITS.sessions}`);
    expect(r.save.tasks.length).toBe(LIMITS.tasks);
    expect(r.save.tasks[0]!.id).toBe("t-1000");
    expect(r.save.wallNotes.length).toBe(LIMITS.wallNotes);
  });

  it("never throws, and whatever it returns is itself a clean save (validating it again finds nothing)", () => {
    const save = fullSave();
    const weird: unknown[] = [
      undefined, "", " ", "{}", "[1,2]", "true", raw({ schemaVersion: 1, profile: null, settings: [], tasks: {}, sessions: "x", daily: [], wallNotes: null, activeSession: 5 }),
      raw({ ...save, tasks: [null, [], { id: "" }, { id: "x".repeat(65), text: "a", createdMs: 1, doneMs: null, totalSeconds: 0 }] }),
      raw({ ...save, sessions: [{ id: "s", startMs: Infinity }, { id: "t", taskId: 5, startMs: 1, endMs: 2, endReason: "rest" }] }),
      raw({ ...save, daily: { "2026-01-01": null, "9999": 1, "2026-01-02": { focusSeconds: -3, checkedIn: true } } }),
      raw({ ...save, activeSession: { taskId: null, startMs: -1, lastSeenMs: 0 } }),
      raw({ ...save, tasks: [{ ...save.tasks[0], createdMs: 1e20 }] }),
    ];
    for (const text of weird) {
      const s = memStorage(text === undefined ? {} : { [SAVE_KEY]: text as string });
      const r = loadSave(s, opts());
      expect(validateSave(JSON.parse(JSON.stringify(r.save)), opts()).problems, String(text)).toEqual([]);
    }
  });

  it("storage that cannot be used → an in-memory save with volatile: true (getter throws, getItem throws, write-back throws, null)", () => {
    const throwing = () => {
      throw new Error("SecurityError");
    };
    expect(loadSave(throwing, opts())).toMatchObject({ volatile: true, status: "new" });
    expect(loadSave(null, opts())).toMatchObject({ volatile: true });
    expect(loadSave({ getItem: throwing, setItem: throwing, removeItem: throwing }, opts())).toMatchObject({ volatile: true });
    const readOnly = { getItem: () => null, setItem: throwing, removeItem: () => undefined };
    const r = loadSave(readOnly, opts());
    expect(r.volatile).toBe(true);
    expect(r.save.profile.name.length).toBeGreaterThan(0);
    // 一个能读的好存档，写不进去也不影响读到它
    expect(loadSave({ getItem: () => raw(fullSave()), setItem: throwing, removeItem: throwing }, opts())).toMatchObject({ status: "loaded", volatile: false });
  });

  it("a backup that cannot be written does not stop the reset; only the newest 3 backups are kept", () => {
    const quota = { getItem: () => "{bad", setItem: (k: string) => { if (k.startsWith(BACKUP_PREFIX)) throw new Error("quota"); }, removeItem: () => undefined };
    expect(loadSave(quota, opts())).toMatchObject({ status: "reset", backupKey: null, volatile: false });
    const s = memStorage({ [`${BACKUP_PREFIX}100`]: "a", [`${BACKUP_PREFIX}200`]: "b", [`${BACKUP_PREFIX}300`]: "c", [SAVE_KEY]: "{bad" });
    loadSave(s, opts());
    expect(backups(s).sort()).toEqual([`${BACKUP_PREFIX}200`, `${BACKUP_PREFIX}300`, `${BACKUP_PREFIX}${NOW}`].sort());
  });
});

describe("createSaveWriter: throttled writes", () => {
  const fakeTimers = () => {
    const pending: Array<() => void> = [];
    return { pending, setTimer: (fn: () => void) => pending.push(fn), clearTimer: () => pending.splice(0), run: () => pending.splice(0).forEach((f) => f()) };
  };

  it("many save() calls in one round write once (the latest); flush() writes right away", () => {
    const s = memStorage();
    const t = fakeTimers();
    const w = createSaveWriter(s, { setTimer: t.setTimer, clearTimer: t.clearTimer });
    const a = fullSave();
    const b = { ...a, profile: { ...a.profile, name: "B" } };
    w.save(a);
    w.save(b);
    expect(s.writes).toBe(0);
    expect(w.pending).toBe(true);
    expect(t.pending.length).toBe(1);
    t.run();
    expect(s.writes).toBe(1);
    expect(stored(s).profile.name).toBe("B");
    w.save(a);
    w.flush();
    expect(s.writes).toBe(2);
    expect(w.pending).toBe(false);
    w.flush();
    expect(s.writes).toBe(2);
  });

  it("uses real timers by default and merges calls inside the delay", async () => {
    vi.useFakeTimers();
    try {
      const s = memStorage();
      const w = createSaveWriter(s, { delayMs: 100 });
      w.save(fullSave());
      w.save(fullSave());
      vi.advanceTimersByTime(99);
      expect(s.writes).toBe(0);
      vi.advanceTimersByTime(1);
      expect(s.writes).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a failing write sets failed and calls onError, without throwing; null storage writes nothing; dispose drops the pending write", () => {
    const onError = vi.fn();
    const w = createSaveWriter({ getItem: () => null, setItem: () => { throw new Error("quota"); }, removeItem: () => undefined }, { onError });
    w.save(fullSave());
    expect(() => w.flush()).not.toThrow();
    expect(w.failed).toBe(true);
    expect(onError).toHaveBeenCalledTimes(1);
    const none = createSaveWriter(null);
    none.save(fullSave());
    expect(none.pending).toBe(false);
    const s = memStorage();
    const t = fakeTimers();
    const w2 = createSaveWriter(s, { setTimer: t.setTimer, clearTimer: t.clearTimer });
    w2.save(fullSave());
    w2.dispose();
    w2.flush();
    expect(s.writes).toBe(0);
    // dispose 之后再 save / flush 也不写（页面要按磁盘上的新存档重新加载时，旧的内存存档不能写回去）
    w2.save(fullSave());
    w2.flush();
    expect(s.writes).toBe(0);
    expect(w2.pending).toBe(false);
  });

  it("lastText is the last text read (initialText) or written successfully, so it can be compared with the disk", () => {
    const s = memStorage();
    const t = fakeTimers();
    const w = createSaveWriter(s, { initialText: "OLD", setTimer: t.setTimer, clearTimer: t.clearTimer });
    expect(w.lastText).toBe("OLD");
    w.save(fullSave());
    expect(w.lastText).toBe("OLD"); // 还没写
    w.flush();
    expect(w.lastText).toBe(s.data.get(SAVE_KEY));
    expect(createSaveWriter(s).lastText).toBeNull();
    const failing = createSaveWriter({ getItem: () => null, setItem: () => { throw new Error("quota"); }, removeItem: () => undefined }, { initialText: "OLD" });
    failing.save(fullSave());
    failing.flush();
    expect(failing.lastText).toBe("OLD"); // 写失败：磁盘上还是原来那份
  });
});

it("newId is deterministic and avoids taken ids", () => {
  const taken = new Set(["t-1", "t-1-2"]);
  expect(newId("t", 1, (id) => taken.has(id))).toBe("t-1-3");
  expect(newId("s", 36, () => false)).toBe("s-10");
});

describe("five languages (2026-11-28)", () => {
  it("a first visit picks the language from the browser and spells the generated name in it", () => {
    const cases = [
      ["zh-TW", "zh-Hant", /^\p{Script=Han}{4}$/u],
      ["zh-HK", "zh-Hant", /^\p{Script=Han}{4}$/u],
      ["ja-JP", "ja", /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u],
      ["ko-KR", "ko", /^\p{Script=Hangul}+ \p{Script=Hangul}+$/u],
      ["zh-CN", "zh", /^\p{Script=Han}{4}$/u],
      ["de-DE", "en", /^[A-Z][a-z]+ [A-Z][a-z]+$/],
    ] as const;
    for (const [browserLang, lang, name] of cases) {
      const s = createSave({ random: createRng(1), browserLang });
      expect(s.profile.lang, browserLang).toBe(lang);
      expect(s.profile.name, browserLang).toMatch(name);
    }
  });

  it("each of the five language codes loads as is: no repair, no backup, no write; old zh / en saves are not damaged", () => {
    for (const lang of ["zh", "zh-Hant", "ja", "ko", "en"] as const) {
      const save = { ...fullSave(), profile: { ...fullSave().profile, lang } };
      // 浏览器语言和存档不同：存档说了算
      const s = memStorage({ [SAVE_KEY]: raw(save) });
      const r = loadSave(s, opts("ko-KR"));
      expect(r, lang).toMatchObject({ status: "loaded", backupKey: null, problems: [] });
      expect(r.save.profile.lang).toBe(lang);
      expect(s.writes).toBe(0);
      expect(backups(s)).toEqual([]);
    }
  });

  it("an unknown language is repaired to the browser's language, backed up and written back", () => {
    for (const [bad, browserLang, want] of [
      ["zh-TW", "zh-TW", "zh-Hant"], // 存档里只认 "zh-Hant"，不认 locale 写法
      ["jp", "ja-JP", "ja"],
      ["kr", "ko-KR", "ko"],
      ["fr", "zh-HK", "zh-Hant"],
      [7, "zh-CN", "zh"],
    ] as const) {
      const save = { ...fullSave(), profile: { ...fullSave().profile, lang: bad } };
      const s = memStorage({ [SAVE_KEY]: raw(save) });
      const r = loadSave(s, opts(browserLang));
      expect(r.status, String(bad)).toBe("repaired");
      expect(r.problems).toEqual(["profile.lang"]);
      expect(r.save.profile.lang).toBe(want);
      expect(backups(s)).toHaveLength(1);
      expect(stored(s).profile.lang).toBe(want);
      // 名字是合法的旧名字：不动
      expect(r.save.profile.name).toBe("困困松果");
    }
  });
});
