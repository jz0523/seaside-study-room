/**
 * 一次性音效（规格 8、附录 B）：名字 → 文件的表。文件放在仓库根目录的 sfx/<名字>.mp3（或 .ogg），
 * tools/audio.mjs 把它们复制到 public/assets/audio/sfx/ 并写进 manifest.json 的 "sfx"。
 * 现在一个文件都没有：清单里没有的名字直接跳过、不发请求；清单里有但取不到（404、解码失败）的名字只请求一次，之后不再请求。
 */

/** 附录 B 的全部音效。值 = 相对音量（0–1，再乘音乐音量的感知 gain）。 */
export const SFX = Object.freeze({
  "page-turn": 0.6,
  footstep: 0.35,
  sit: 0.55,
  stand: 0.5,
  "tea-pour": 0.6,
  gull: 0.4,
  stamp: 0.7,
  "pomodoro-bell": 0.6,
  "note-pin": 0.55,
});
export type SfxName = keyof typeof SFX;
export const SFX_NAMES = Object.keys(SFX) as SfxName[];

export function isSfxName(s: string): s is SfxName {
  return Object.prototype.hasOwnProperty.call(SFX, s);
}

export type SfxState = "absent" | "loading" | "ready" | "missing";
export type SfxInfo = {
  /** 每个名字被要求播放了几次（不管有没有声音）。 */
  calls: Partial<Record<SfxName, number>>;
  /** 每个名字发过几次网络请求（一个名字最多一次）。 */
  requests: Partial<Record<SfxName, number>>;
  /** 每个名字现在的状态：absent = 清单里没有；missing = 请求过、没拿到。 */
  states: Record<SfxName, SfxState>;
};

/**
 * 音效库：load(url) 取一个文件并解码（失败返回 null，不抛），play(buffer, level) 播一次。
 * 两者都由混音器注入（单测里换成假的）；files = 清单里的 名字 → 相对路径。
 */
export type SfxBank<B> = {
  /** 播一次。清单里没有、取不到、还在加载：什么都不做（不报错）。 */
  play(name: string): void;
  /** 把清单里有、还没请求过的都请求一次（进入之后、清单到了的时候）。 */
  preload(): void;
  info(): SfxInfo;
};
export function createSfxBank<B>(files: Readonly<Record<string, string>>, load: (url: string) => Promise<B | null>, play: (buffer: B, level: number) => void): SfxBank<B> {
  const states = {} as Record<SfxName, SfxState>;
  const buffers = new Map<SfxName, B>();
  const calls: Partial<Record<SfxName, number>> = {};
  const requests: Partial<Record<SfxName, number>> = {};
  for (const n of SFX_NAMES) states[n] = typeof files[n] === "string" ? "loading" : "absent";
  // "loading" 的初值只表示"清单里有、还没请求"：真正请求在第一次 play 时
  const pending = new Set<SfxName>(SFX_NAMES.filter((n) => states[n] === "loading"));
  const request = (name: SfxName) => {
    if (!pending.delete(name)) return; // 每个名字只请求一次
    requests[name] = (requests[name] ?? 0) + 1;
    load(files[name]!).then(
      (b) => {
        if (b === null) states[name] = "missing";
        else {
          buffers.set(name, b);
          states[name] = "ready";
        }
      },
      () => {
        states[name] = "missing";
      },
    );
  };
  return {
    play(name) {
      if (!isSfxName(name)) return;
      calls[name] = (calls[name] ?? 0) + 1;
      if (states[name] === "ready") {
        try {
          play(buffers.get(name)!, SFX[name]);
        } catch {
          // 播放失败：静默（规格 11）
        }
        return;
      }
      request(name); // absent / missing / 已在加载：这一次不出声（还没请求过的，现在请求）
    },
    preload() {
      for (const n of [...pending]) request(n);
    },
    info() {
      return { calls: { ...calls }, requests: { ...requests }, states: { ...states } };
    },
  };
}
