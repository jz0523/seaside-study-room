/**
 * 混音器（M5 批次 A；规格 8、11）。点"进入"之前什么都不做、不发任何请求；进入时（用户手势）创建 AudioContext、读清单、开始播放。
 *
 *   音乐 deck A <audio> → MediaElementSource → gain A ┐
 *   音乐 deck B <audio> → MediaElementSource → gain B ┴→ music（音量）────────────────────────┐
 *   海浪 deck A / B     → … → gain A / B ───────────────→ waves（音量）→ wavesRoom（房间倍数）→ lowpass ─┼→ bus → destination
 *   雨声 deck A / B     → … → gain A / B ───────────────→ rain（音量）─────────────────────────┤
 *   一次性音效 AudioBufferSource → gain（表里的相对音量 × 音乐音量）──────────────────────────┘
 *
 * 音乐和环境音都是流式的 <audio>（preload = "none"，不整首解码进内存）；每个元素只建一次 MediaElementSource，元素一直复用。
 * 每一层两个 deck：音乐曲间提前 4 s 开下一首、等功率交叉；海浪和雨声在文件末尾前 2 s 用另一个元素从头接上（避开原生 loop 的接缝空白）。
 * 时刻都由 plan.ts 的纯函数算，这里每 CHECK_MS 读一次 currentTime / duration 和玩家位置（不每帧）。
 * 音量为 0 的层暂停元素、不加载（雨声默认 0：默认不下载雨声）。标签页隐藏时照常播放。
 * 任何失败（没有 AudioContext、清单或文件取不到、play() 被拒）都静默，控制台最多一条 warning；play() 因为没有用户手势被拒时等下一次点击 / 按键再试。
 * 文件出错：音乐跳过失败过的曲目（全部失败过才停这一层），海浪 / 雨声退避重试最多 3 次；元素真的播起来时计数清零（plan.ts 的 nextPlayable / loopRetryMs）。
 * AudioContext 被浏览器挂起（statechange、pageshow、回到前台时发现）：resume，不行就等下一次手势。
 */
import { type Room, type RoomId, type Vec2 } from "../layout";
import { CHECK_MS, LOOP_FADE_S, LOOP_MAX_TRIES, MUSIC_FADE_S, ROOM_FADE_S, WAVES_BY_ROOM, createPlaylist, equalPowerFrom, loopRetryMs, nextPlayable, seamStep, trackRoom, volumeGain } from "./plan";
import { createSfxBank, type SfxBank, type SfxInfo } from "./sfx";

export type Volumes = { music: number; waves: number; rain: number };
export type LayerName = keyof Volumes;
export type Manifest = {
  version: number;
  music: Array<{ id: string; file: string; title: { zh: string; en: string } }>;
  ambience: { waves: string | null; rain: string | null };
  sfx: Record<string, string>;
};

export type MixerDeps = {
  /** 音频目录的 URL 前缀（以 / 结尾），例如 BASE_URL + "assets/audio/"。 */
  base: string;
  rooms: readonly Room[];
  /** 房间矩形往里缩多少米才算"在房间里"（墙厚的一半）。 */
  inset: number;
  position(): Vec2;
  volumes(): Volumes;
  /** 起始房间（玩家出生在哪）。 */
  startRoom: RoomId;
  /** ?audio=fail：假装 AudioContext 不可用（降级路径的测试）。 */
  fail?: boolean;
  random?: () => number;
};

/** 一层的出错状态：disabled = 关掉了（音乐：全部曲目都失败过；循环层：连续失败 3 次）；errors = 循环层连续失败的次数；failed = 音乐失败过的曲目数。 */
export type LayerStatus = { disabled: boolean; errors: number; failed: number };
export type AudioElementInfo = { layer: LayerName; deck: 0 | 1; active: boolean; src: string | null; paused: boolean; time: number; duration: number | null; gain: number };
export type AudioInfo = {
  /** idle = 还没进入；waiting = 进入了、等第一次用户手势（?enter=1 自动进入时）；loading = 在读清单；running；failed = 不可用（静默）。 */
  state: "idle" | "waiting" | "loading" | "running" | "failed";
  context: AudioContextState | null;
  room: RoomId;
  /** 当前（交叉时是新的那首）的曲目 id；放过的曲目按顺序。 */
  track: string | null;
  played: string[];
  /** 清单里有几首音乐、有没有海浪 / 雨声文件（没有文件的环境：都是 0 / false）。 */
  available: { music: number; waves: boolean; rain: boolean };
  /** 各 gain 的目标值（音量的感知曲线之后；wavesRoom = 房间倍数）和此刻的实际值。 */
  gains: { music: number; waves: number; rain: number; wavesRoom: number };
  values: { music: number; waves: number; rain: number; wavesRoom: number };
  /** 海浪低通的目标截止频率和此刻的值（Hz）。 */
  filterHz: number;
  filterValue: number;
  elements: AudioElementInfo[];
  /** 建好了的层（清单里有文件的）各自的出错状态。 */
  layers: Partial<Record<LayerName, LayerStatus>>;
  sfx: SfxInfo | null;
  warnings: number;
};

export type Mixer = {
  /** 点"进入"时调（在用户手势里）。重复调没有作用。 */
  start(): void;
  setVolumes(v: Volumes): void;
  playSfx(name: string): void;
  info(): AudioInfo;
  /** 测试钩子：把某一层正在播的元素拨到离结尾 secondsBeforeEnd 秒（时长还不知道时返回 false）。 */
  seekNearEnd(layer: LayerName, secondsBeforeEnd: number): boolean;
  dispose(): void;
};

type Deck = { el: HTMLAudioElement; gain: GainNode; url: string | null };

/** 一层第一次开始（进入时）淡入多久（秒）。 */
const START_FADE_S = 1.5;

/** 把 gain 立刻设成 v（先清掉排着的自动化：有自动化时直接写 .value 不生效）。 */
function setNow(p: AudioParam, v: number): void {
  p.cancelScheduledValues(0);
  p.value = v;
}

/**
 * 等功率淡入 / 淡出 fadeS 秒，从 gain 此刻的值出发（M5 合并前审查：原来淡出曲线固定从 1 开始，deck 还在起始淡入中途时会跳一下）。
 * 读 .value 拿到的是正在走的自动化此刻的值；先 setValueAtTime 钉住它，再接曲线。
 */
function curve(ctx: AudioContext, p: AudioParam, dir: "in" | "out", fadeS: number): void {
  const t = ctx.currentTime;
  const cur = p.value;
  p.cancelScheduledValues(0);
  try {
    p.setValueAtTime(cur, t);
    p.setValueCurveAtTime(equalPowerFrom(dir, cur), t, Math.max(0.01, fadeS));
  } catch {
    p.cancelScheduledValues(0);
    p.value = dir === "in" ? 1 : 0;
  }
}

/** 音量调到 0 之后，音量节点的 gain 降到这个值以下才暂停元素（立刻暂停会在声音还没降下去时"啪"一下）。 */
const PAUSE_BELOW_GAIN = 1e-3;

type LayerEnv = {
  play(el: HTMLAudioElement): void;
  warn(msg: string): void;
  onStart(url: string): void;
  /** true = 循环层（海浪、雨声：一个文件，出错后退避重试 LOOP_MAX_TRIES 次）；false = 音乐（失败过的曲目跳过）。 */
  loop: boolean;
  /** 全部候选文件（音乐：全部曲目）。 */
  urls: readonly string[];
};

/** 一层（音乐 / 海浪 / 雨声）：两个 deck 轮流，接缝处交叉。 */
class Layer {
  readonly decks: [Deck, Deck];
  active: 0 | 1 = 0;
  wanted = false;
  disabled = false;
  private fading = false;
  /** 交叉淡化在 AudioContext 的时间轴上哪一刻结束（秒；gain 的自动化走的是 ctx.currentTime，不是 performance.now）。 */
  private fadeEndCtx = 0;
  private primed = false;
  /** 循环层连续失败的次数（元素真的开始播放时清零）。 */
  private errors = 0;
  /** 循环层：失败后这一刻（performance.now）之前不再试。 */
  private retryAtMs = 0;
  /** 音乐：失败过的文件（真的播起来了就拿掉）。 */
  private readonly failed = new Set<string>();

  constructor(
    readonly name: LayerName,
    private readonly ctx: AudioContext,
    private readonly out: GainNode,
    private readonly fadeS: number,
    /** 下一个要播的文件（音乐：播放列表的下一首；循环层：同一个文件）。null = 没有可播的。 */
    private readonly nextUrl: () => string | null,
    private readonly env: LayerEnv,
  ) {
    const make = (i: 0 | 1): Deck => {
      const el = document.createElement("audio");
      el.preload = "none";
      const gain = ctx.createGain();
      gain.gain.value = 0;
      ctx.createMediaElementSource(el).connect(gain);
      gain.connect(out);
      const deck: Deck = { el, gain, url: null };
      el.addEventListener("ended", () => this.onEnded(i));
      el.addEventListener("error", () => this.onError(i));
      el.addEventListener("playing", () => this.onPlaying(i));
      return deck;
    };
    this.decks = [make(0), make(1)];
  }

  /** 下一个要试的文件：音乐跳过失败过的（全部失败过 → 关掉这一层）。 */
  private pick(): string | null {
    if (this.env.loop) return this.nextUrl();
    const u = nextPlayable(this.env.urls, this.failed, this.nextUrl);
    if (u === null && this.env.urls.length > 0 && this.env.urls.every((x) => this.failed.has(x))) this.disable();
    return u;
  }

  private disable(): void {
    this.disabled = true;
    for (const x of this.decks) x.el.pause();
  }

  private onPlaying(i: 0 | 1): void {
    this.errors = 0;
    const u = this.decks[i].url;
    if (u) this.failed.delete(u);
  }

  private load(d: Deck, url: string): void {
    if (d.url === url) return;
    d.url = url;
    d.el.src = url;
  }

  /** 每 CHECK_MS 一次。 */
  check(nowMs: number, blocked: boolean): void {
    if (this.disabled) return;
    const cur = this.decks[this.active];
    if (!this.wanted) {
      // 音量调到 0：等音量节点的 gain 真的降下去了再暂停（下一次检查，250 ms 后；时间常数 50 ms）。AudioContext 没在跑时 gain 不动，直接停
      if (this.out.gain.value > PAUSE_BELOW_GAIN && this.ctx.state === "running") return;
      for (const d of this.decks) if (!d.el.paused) d.el.pause();
      return;
    }
    if (this.fading && this.ctx.currentTime >= this.fadeEndCtx) {
      this.fading = false;
      const old = this.decks[1 - this.active as 0 | 1];
      old.el.pause();
      setNow(old.gain.gain, 0);
    }
    if (blocked) return;
    if (!cur.url) {
      if (nowMs < this.retryAtMs) return; // 循环层出错后的退避
      const u = this.pick();
      if (!u) return;
      this.load(cur, u);
      setNow(cur.gain.gain, 0); // 新文件从静音开始（这个 deck 上一个文件可能是播到一半出错的）
      curve(this.ctx, cur.gain.gain, "in", START_FADE_S); // 第一首 / 出错后换的那首：淡入，不突然响起
      this.primed = false;
      this.env.onStart(u);
      this.env.play(cur.el);
      return;
    }
    // 音量从 0 调回来、或者手势之后：接着放（音量为 0 时放完了的：接下一个）
    if (cur.el.paused && !cur.el.ended) this.env.play(cur.el);
    if (this.fading) return;
    if (cur.el.ended) {
      this.crossfade(0.05);
      return;
    }
    const s = seamStep(cur.el.currentTime, cur.el.duration, this.fadeS);
    if (s.kind === "prime" && !this.primed) this.prime();
    else if (s.kind === "fade") this.crossfade(s.fadeS);
  }

  /** 下一个文件先开始缓冲。 */
  private prime(): void {
    if (this.env.loop && performance.now() < this.retryAtMs) return; // 出错后的退避（接缝处也不提前重试）
    const u = this.pick();
    if (!u) return;
    const nx = this.decks[1 - this.active as 0 | 1];
    nx.el.preload = "auto";
    if (nx.url === u) nx.el.load();
    this.load(nx, u);
    this.primed = true;
  }

  private crossfade(fadeS: number): void {
    if (!this.primed) this.prime();
    if (!this.primed) return;
    const out = this.decks[this.active];
    const inn = this.decks[1 - this.active as 0 | 1];
    try {
      inn.el.currentTime = 0;
    } catch {
      // 元数据还没到：从头播本来就是 0
    }
    curve(this.ctx, out.gain.gain, "out", fadeS); // 从此刻的值淡出（可能还在起始淡入的中途）
    setNow(inn.gain.gain, 0); // 进来的是从头开始的文件：从静音淡入
    curve(this.ctx, inn.gain.gain, "in", fadeS);
    this.active = (1 - this.active) as 0 | 1;
    this.fading = true;
    this.fadeEndCtx = this.ctx.currentTime + fadeS + 0.1;
    this.primed = false;
    if (inn.url) this.env.onStart(inn.url);
    this.env.play(inn.el);
  }

  /** 检查间隔里文件已经放完了（标签页在后台、定时器被放慢）：马上接下一个。 */
  private onEnded(i: 0 | 1): void {
    if (i !== this.active || this.fading || !this.wanted || this.disabled) return;
    this.crossfade(0.05);
  }

  private onError(i: 0 | 1): void {
    const d = this.decks[i];
    if (!d.url) return;
    const url = d.url;
    this.env.warn(`${this.name}: could not load ${url}`);
    d.url = null;
    if (i === this.active && this.fading) {
      // 正在交叉进来的那个失败了：本该淡出的旧那一边不会再有"淡化结束"来暂停它——现在就停、gain 归零
      const old = this.decks[1 - i as 0 | 1];
      old.el.pause();
      setNow(old.gain.gain, 0);
    }
    this.fading = false;
    this.primed = false;
    if (this.env.loop) {
      if (++this.errors >= LOOP_MAX_TRIES) {
        this.disable();
        return;
      }
      this.retryAtMs = performance.now() + loopRetryMs(this.errors);
      return;
    }
    // 音乐：记下这首，下一次检查换下一首没失败过的；全部失败过才关掉这一层
    this.failed.add(url);
    if (this.env.urls.every((x) => this.failed.has(x))) this.disable();
  }

  pauseAll(): void {
    for (const d of this.decks) d.el.pause();
  }

  seekNearEnd(s: number): boolean {
    const el = this.decks[this.active].el;
    if (!Number.isFinite(el.duration) || el.duration <= 0) return false;
    el.currentTime = Math.max(0, el.duration - s);
    return true;
  }

  status(): LayerStatus {
    return { disabled: this.disabled, errors: this.errors, failed: this.failed.size };
  }

  info(base: string): AudioElementInfo[] {
    return this.decks.map((d, i) => ({
      layer: this.name,
      deck: i as 0 | 1,
      active: i === this.active,
      src: d.url ? d.url.slice(base.length) : null,
      paused: d.el.paused,
      time: d.el.currentTime,
      duration: Number.isFinite(d.el.duration) ? d.el.duration : null,
      gain: d.gain.gain.value,
    }));
  }
}

/**
 * 等"下一次手势"时听的事件。pointerdown 在触屏上不算用户激活（浏览器只认抬起：pointerup / touchend / click），
 * 所以手机上第一次点按要靠后三个才能解锁音频（2026-11-28）；桌面上 pointerdown 和 keydown 照旧先到。
 */
const GESTURE_EVENTS = ["pointerdown", "keydown", "pointerup", "touchend", "click"] as const;

export function createMixer(deps: MixerDeps): Mixer {
  type State = AudioInfo["state"];
  let state: State = "idle";
  let ctx: AudioContext | null = null;
  let warnings = 0;
  const warn = (msg: string) => {
    if (warnings++ === 0) console.warn(`[audio] ${msg} (audio is off; everything else works)`);
  };
  let room: RoomId = deps.startRoom;
  let volumes: Volumes = { ...deps.volumes() };
  const targets = { music: 0, waves: 0, rain: 0, wavesRoom: WAVES_BY_ROOM[room].gain };
  let filterHz = WAVES_BY_ROOM[room].cutoffHz;
  let nodes: { music: GainNode; waves: GainNode; rain: GainNode; wavesRoom: GainNode; lowpass: BiquadFilterNode; bus: GainNode } | null = null;
  const layers: Partial<Record<LayerName, Layer>> = {};
  let available = { music: 0, waves: false, rain: false };
  let bank: SfxBank<AudioBuffer> | null = null;
  const trackOf = new Map<string, string>();
  let track: string | null = null;
  const played: string[] = [];
  let timer = 0;
  /** play() 因为没有用户手势被拒：等下一次点击 / 按键。 */
  let blocked = false;
  let gestureFn: ((e: Event) => void) | null = null;
  let disposed = false;

  const onGesture = (fn: () => void) => {
    if (gestureFn) return;
    gestureFn = (e: Event) => {
      // 手指按下还不算激活（这时 resume / play 照样被拒）：等它抬起
      if (e.type === "pointerdown" && (e as PointerEvent).pointerType !== "mouse" && (e as PointerEvent).pointerType !== "pen") return;
      removeGesture();
      fn();
    };
    for (const type of GESTURE_EVENTS) window.addEventListener(type, gestureFn, true);
  };
  const removeGesture = () => {
    if (!gestureFn) return;
    for (const type of GESTURE_EVENTS) window.removeEventListener(type, gestureFn, true);
    gestureFn = null;
  };
  const unblock = () => {
    blocked = false;
    ctx?.resume().catch(() => {});
    check();
  };
  /**
   * AudioContext 不在跑（浏览器挂起了它：从往返缓存回来、系统音频设备变了、iOS 的 interrupted）：试着 resume，不行就等下一次手势
   * （M5 合并前审查：原来只在 play() 被拒为 NotAllowedError 时恢复）。statechange、pageshow、回到前台时都看一眼。
   */
  const ensureRunning = () => {
    const c = ctx;
    if (!c || disposed || state === "failed" || c.state === "running" || c.state === "closed") return;
    c.resume().then(
      () => {
        if (!disposed && c.state !== "running") onGesture(unblock);
      },
      () => {
        if (!disposed) onGesture(unblock);
      },
    );
  };
  const onVisible = () => {
    if (!document.hidden) ensureRunning();
  };
  const play = (el: HTMLAudioElement) => {
    el.play().catch((e: unknown) => {
      if (e instanceof DOMException && e.name === "NotAllowedError") {
        blocked = true;
        onGesture(unblock);
      }
      // AbortError（换了 src）、NotSupportedError（文件坏了：error 事件里处理）：不管
    });
  };

  const stopTimer = () => {
    if (timer) window.clearInterval(timer);
    timer = 0;
  };
  const fail = (msg: string) => {
    state = "failed";
    warn(msg);
    stopTimer();
    for (const l of Object.values(layers)) l?.pauseAll();
  };

  const applyVolumes = () => {
    if (!ctx || !nodes) return;
    const t = ctx.currentTime;
    for (const k of ["music", "waves", "rain"] as const) {
      const g = volumeGain(volumes[k]);
      if (g === targets[k]) continue;
      targets[k] = g;
      nodes[k].gain.setTargetAtTime(g, t, 0.05);
    }
    for (const k of ["music", "waves", "rain"] as const) {
      const l = layers[k];
      if (l) l.wanted = volumes[k] > 0;
    }
  };

  const applyRoom = (immediate: boolean) => {
    if (!ctx || !nodes) return;
    const p = WAVES_BY_ROOM[room];
    targets.wavesRoom = p.gain;
    filterHz = p.cutoffHz;
    if (immediate) {
      setNow(nodes.wavesRoom.gain, p.gain);
      setNow(nodes.lowpass.frequency, p.cutoffHz);
    } else {
      // 时间常数 = 过渡时长 / 3：1.5 s 时走完 95 %
      const t = ctx.currentTime;
      nodes.wavesRoom.gain.setTargetAtTime(p.gain, t, ROOM_FADE_S / 3);
      nodes.lowpass.frequency.setTargetAtTime(p.cutoffHz, t, ROOM_FADE_S / 3);
    }
  };

  const check = () => {
    if (state !== "running" || disposed) return;
    const next = trackRoom(room, deps.rooms, deps.position(), deps.inset);
    if (next !== room) {
      room = next;
      applyRoom(false);
    }
    const now = performance.now();
    for (const l of Object.values(layers)) l?.check(now, blocked);
  };

  const boot = (m: Manifest) => {
    if (!ctx || !nodes || disposed) return;
    const base = deps.base;
    const music = Array.isArray(m.music) ? m.music.filter((x) => x && typeof x.file === "string" && typeof x.id === "string") : [];
    for (const x of music) trackOf.set(base + x.file, x.id);
    const waves = typeof m.ambience?.waves === "string" ? m.ambience.waves : null;
    const rain = typeof m.ambience?.rain === "string" ? m.ambience.rain : null;
    available = { music: music.length, waves: waves !== null, rain: rain !== null };
    const env = (loop: boolean, urls: readonly string[]): LayerEnv => ({
      play,
      warn,
      loop,
      urls,
      onStart: (url: string) => {
        const id = trackOf.get(url);
        if (!id) return;
        track = id;
        played.push(id);
        if (played.length > 50) played.shift();
      },
    });
    if (music.length) {
      const list = createPlaylist(music, deps.random ?? Math.random);
      const urls = [...new Set(music.map((x) => base + x.file))];
      layers.music = new Layer("music", ctx, nodes.music, MUSIC_FADE_S, () => base + list.next()!.file, env(false, urls));
    }
    if (waves) layers.waves = new Layer("waves", ctx, nodes.waves, LOOP_FADE_S, () => base + waves, env(true, [base + waves]));
    if (rain) layers.rain = new Layer("rain", ctx, nodes.rain, LOOP_FADE_S, () => base + rain, env(true, [base + rain]));
    const files: Record<string, string> = {};
    if (m.sfx && typeof m.sfx === "object") for (const [k, v] of Object.entries(m.sfx)) if (typeof v === "string") files[k] = base + v;
    const c = ctx;
    const bus = nodes.bus;
    bank = createSfxBank<AudioBuffer>(
      files,
      async (url) => {
        try {
          const r = await fetch(url);
          if (!r.ok) return null;
          return await c.decodeAudioData(await r.arrayBuffer());
        } catch {
          return null;
        }
      },
      (buffer, level) => {
        const src = c.createBufferSource();
        src.buffer = buffer;
        const g = c.createGain();
        g.gain.value = level * volumeGain(volumes.music);
        src.connect(g).connect(bus);
        src.start();
      },
    );
    state = "running";
    applyVolumes();
    bank.preload();
    check();
    timer = window.setInterval(check, CHECK_MS);
  };

  const begin = () => {
    if (deps.fail) throw new Error("AudioContext unavailable (?audio=fail)");
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error("AudioContext unavailable");
    ctx = new Ctor({ latencyHint: "playback" });
    const c = ctx;
    const gain = (v: number) => {
      const g = c.createGain();
      g.gain.value = v;
      return g;
    };
    const bus = gain(1);
    bus.connect(c.destination);
    const lowpass = c.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.Q.value = 0.5;
    lowpass.connect(bus);
    const wavesRoom = gain(1);
    wavesRoom.connect(lowpass);
    nodes = { music: gain(0), waves: gain(0), rain: gain(0), wavesRoom, lowpass, bus };
    nodes.music.connect(bus);
    nodes.waves.connect(wavesRoom);
    nodes.rain.connect(bus);
    room = trackRoom(room, deps.rooms, deps.position(), deps.inset);
    applyRoom(true);
    c.onstatechange = ensureRunning;
    window.addEventListener("pageshow", ensureRunning);
    document.addEventListener("visibilitychange", onVisible);
    if (c.state === "suspended") {
      c.resume().catch(() => {});
      if (c.state === "suspended") onGesture(unblock);
    }
    state = "loading";
    fetch(deps.base + "manifest.json", { cache: "no-cache" })
      .then((r) => {
        if (!r.ok) throw new Error(`manifest ${r.status}`);
        return r.json() as Promise<Manifest>;
      })
      .then(boot)
      .catch((e: unknown) => {
        if (!disposed) fail(`could not read the audio manifest (${e instanceof Error ? e.message : String(e)})`);
      });
  };

  const start = () => {
    if (state !== "idle" || disposed) return;
    // ?enter=1 自动进入（测试、截图）不是用户手势：没有过手势就等第一次点击 / 按键（否则浏览器拒绝 AudioContext 并打一条警告）
    const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
    if (!deps.fail && ua && !ua.hasBeenActive) {
      state = "waiting";
      onGesture(() => {
        state = "idle";
        start();
      });
      return;
    }
    try {
      begin();
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
  };

  return {
    start,
    setVolumes(v) {
      if (v.music === volumes.music && v.waves === volumes.waves && v.rain === volumes.rain) return;
      volumes = { ...v };
      if (state !== "running") return;
      applyVolumes();
      check();
    },
    playSfx(name) {
      if (state !== "running" || !bank) return;
      try {
        bank.play(name);
      } catch {
        // 静默
      }
    },
    info() {
      const elements: AudioElementInfo[] = [];
      for (const k of ["music", "waves", "rain"] as const) elements.push(...(layers[k]?.info(deps.base) ?? []));
      return {
        state,
        context: ctx?.state ?? null,
        room,
        track,
        played: [...played],
        available: { ...available },
        gains: { ...targets },
        values: nodes
          ? { music: nodes.music.gain.value, waves: nodes.waves.gain.value, rain: nodes.rain.gain.value, wavesRoom: nodes.wavesRoom.gain.value }
          : { music: 0, waves: 0, rain: 0, wavesRoom: 0 },
        filterHz,
        filterValue: nodes ? nodes.lowpass.frequency.value : filterHz,
        elements,
        layers: Object.fromEntries((["music", "waves", "rain"] as const).filter((k) => layers[k]).map((k) => [k, layers[k]!.status()])),
        sfx: bank?.info() ?? null,
        warnings,
      };
    },
    seekNearEnd(layer, s) {
      return layers[layer]?.seekNearEnd(s) ?? false;
    },
    dispose() {
      disposed = true;
      stopTimer();
      removeGesture();
      window.removeEventListener("pageshow", ensureRunning);
      document.removeEventListener("visibilitychange", onVisible);
      if (ctx) ctx.onstatechange = null;
      for (const l of Object.values(layers)) {
        if (!l) continue;
        l.pauseAll();
        for (const d of l.decks) {
          d.el.removeAttribute("src");
          d.el.load();
        }
      }
      ctx?.close().catch(() => {});
    },
  };
}
