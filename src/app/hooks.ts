import * as THREE from "three";
import { DIMS, LAYOUT, seatById } from "../layout";
import { type Nav } from "../nav/nav";
import { type Phase, type PlayerController } from "../player/controller";
import { type CamMode, type CameraRig } from "../camera/rig";
import { type Pose } from "../camera/math";
import { type LightName, type Lights } from "../env/lights";
import { STILL_T, type Animated } from "../env/clock";
import { sunDir } from "../env/sun";
import { FLAT, SLOTS } from "../env/palette";
import { setPaint } from "../env/cel";
import { type Pick } from "../world/picking";
import { t, type StringKey } from "../i18n/strings";
import { type RuntimeClip } from "../avatar/assets";
import { type AvatarLook } from "../avatar/material";
import { type AvatarSpec } from "../avatar/looks";
import { type PlayerAvatar, type PoseStage } from "../avatar/player";
import { sceneProbes, seaProbes, sphereProbes, type RefPlacement } from "./probes";
import { type Store, type UiState } from "./store";
import { POSE_SHOTS, SEATED_THIRD_SHOTS, SHOT_NAMES, isPoseShot, isSeatedThirdShot, isShotName, shotPose } from "./shots";
import { FRAME_COST, PICK_GRID, frameSync, measurePickCost, median, p95, pickGridPoints, type FrameSync, type PickCost } from "./cost";

type Sample = { r: number; g: number; b: number; luma: number; sd: number; onScreen: boolean };
type Point = [number, number, number];

declare global {
  interface Window {
    /** 启动完成（第一帧已渲染）后 resolve；启动抛错则 reject。 */
    __ready: Promise<void>;
    /** WebGL 2 能不能用（不能用时页面是说明页，别的钩子都不装）；forced = ?webgl=fail。M5 批次 C。 */
    __webgl?: () => { available: boolean; forced: boolean; lang: string };
    /**
     * 手机与平板（2026-11-28，main.ts）：touch = 触屏设备（input/device.ts）；fov / hfov = 主相机现在的垂直 / 水平视野（度）；
     * fpsCap = 整体帧率上限（设置的"画面帧率"，没设过跟着设备）；capped = 这一帧在不在 30 fps 限帧下；insets = 安全区（px）；
     * zone = 摇杆区；stick = 摇杆画在哪、在不在用；axis = 现在的移动输入（键盘或摇杆）；dist = 第三人称镜头距离；bubbles = 小屏的气泡预算（桌面 null）。
     */
    __device?: () => {
      touch: boolean;
      fov: number;
      hfov: number;
      aspect: number;
      fpsCap: 30 | 60;
      capped: boolean;
      insets: { top: number; right: number; bottom: number; left: number };
      zone: { x0: number; y0: number; x1: number; y1: number };
      stick: { shown: boolean; active: boolean; base: { x: number; y: number }; thumb: { x: number; y: number } };
      axis: { x: number; z: number };
      dist: number;
      bubbles: { maxShown: number | null; extraSteps: number | null };
    };
    /** 切到命名机位并冻结模拟。返回 false 表示机位名无效。 */
    __shot(name: string): boolean;
    /** 和 __shot 一样冻结（NPC 回到开局、定在代表帧），但相机放在给定的位置、看向给定的点（M5 最终验收：测"镜头贴着 NPC 的头"）。 */
    __shotAt(pos: Point, target: Point): void;
    /** 在当前机位渲染一帧，读取各世界点投影处半径 radius 像素圆盘内的平均颜色。 */
    __measure(points: Record<string, Point>, radius?: number): Record<string, Sample>;
    /** 场景背景色（画布上没画东西的地方显示的清屏色），sRGB 字节 0–255。 */
    __background(): [number, number, number];
    /** 当前机位一帧的统计：平均亮度、亮度 ≥ 253 / < 40 的像素百分比、任一通道（R、G 或 B）≥ 253 的像素百分比。 */
    __frameStats(): { mean: number; pctOver253: number; pctUnder40: number; pctAnyChannelOver253: number };
    /** 全部命名机位（来自 shots.ts 的 SHOT_NAMES），截图工具据此遍历，新机位不会被漏掉。 */
    __shotNames(): string[];
    __info(): { calls: number; triangles: number };
    /** yaw：玩家朝向；camYaw：镜头 yaw（rig.yaw）。 */
    __state(): {
      phase: Phase;
      seatId: string | null;
      mode: CamMode;
      x: number;
      z: number;
      yaw: number;
      camYaw: number;
      /** 坐着时第三人称镜头所在的"身后"方向（视线 yaw，CameraRig.seatViewYaw）；没坐着是 null。 */
      seatViewYaw: number | null;
      /** 真实 THREE 相机的世界坐标，以及镜头当前的 pitch；dir / right = 真实相机的视线方向和屏幕右方（世界坐标，单位向量，取自 matrixWorld）。 */
      cam: { x: number; y: number; z: number; pitch: number; dir: { x: number; y: number; z: number }; right: { x: number; y: number; z: number } };
      /** 玩家的小人当前是否可见（第一人称、或第三人称镜头被墙推到眼前时为 false）。 */
      avatarVisible: boolean;
    };
    /** 玩家的小人：real = 真角色（false = 模型没加载出来，是占位小人）；clip / time = 正在播的片段和它的时刻；look = 外观（占位小人为 null）。 */
    /** spec = 外观数据（发型、色板索引、配饰）；cup = 手里的茶杯现在是否显示（只在 drink 片段里）；drinking = 在茶水台喝茶（M4 批次 D）。 */
    __avatar(): { real: boolean; clip: RuntimeClip | null; time: number; look: AvatarLook | null; spec: AvatarSpec | null; cup: boolean; drinking: boolean };
    /** 头顶气泡（M3 批次 C）：某个角色（缺省 = 玩家 "player"）现在挂着的文字、是否显示、尖角在页面上的坐标、气泡相对尖角水平推了多少（dx，M5）；没挂 = null。 */
    __bubble(avatarId?: string): { text: string; title: string | null; visible: boolean; x: number; y: number; dx: number } | null;
    /** 给一个角色挂上 / 换掉 / 拿掉（null）头顶气泡：应用层 setBubble(avatarId, text | null) 的调试入口。 */
    __setBubble(text: string | null, avatarId?: string): void;
    __setLight(name: LightName, k: number): void;
    /** 调色板（sRGB 字节，直接从十六进制拆出来）：每个槽位的 lit / shade / deep，以及不受光的 FLAT 颜色。灯光门据此精确匹配探针读数。 */
    __palette(): { slots: Record<string, { lit: [number, number, number]; shade: [number, number, number]; deep: [number, number, number] }>; flat: Record<string, [number, number, number]> };
    /** 渲染一帧，对 readPixels 的字节做 FNV-1a，返回 8 位十六进制串（确定性检查用）。 */
    __frameHash(): string;
    /** 开关水彩层（晕染 / 纸纹 / 木纹）。 */
    __paint(on: boolean): void;
    /** 仅 ?ref=1：灯光探针的世界坐标（球面探针按参考相机位置计算）。 */
    __refProbes(): Record<string, Point>;
    /** library-overview 机位的场景探针（天花板、中墙、窗边台面的影子）的世界坐标，见 probes.ts 的 sceneProbes。 */
    __sceneProbes(): Record<string, Point>;
    /** sea 机位的探针（干沙、远海）的世界坐标，见 probes.ts 的 seaProbes。 */
    __seaProbes(): Record<string, Point>;
    /** 座位（椅面中心）在页面上的坐标（CSS 像素），给端到端测试点击用。 */
    __seatScreen(seatId: string): { x: number; y: number };
    /** 页面坐标处会拾取到什么："seat:<id>" / "floor" / "spot:<tea|wall>"（M4 批次 D）/ "none"。 */
    __pickAt(x: number, y: number): string;
    /** 静态布局事实（只读，给测试用）。 */
    __world(): {
      spawn: { x: number; z: number; yaw: number };
      /** 坐姿眼睛比座面高多少（DIMS.eyeSeatOffset）：座位眼高 = seatHeight + eyeSeatOffset。 */
      eyeSeatOffset: number;
      seats: Array<{ id: string; kind: string; group: string; fixture: string; pos: { x: number; z: number }; approach: { x: number; z: number }; yaw: number; seatHeight: number }>;
      /** 站位点（茶水台 tea、分享墙 wall）：玩家走到 stand 才算到了那个点。 */
      spots: Array<{ id: string; stand: { x: number; z: number }; yaw: number }>;
    };
    /** 世界点在页面上的坐标（CSS 像素，当前相机）；onScreen 表示在画面内且在相机前方。 */
    __project(p: Point): { x: number; y: number; onScreen: boolean };
    /** 页面坐标处若拾取到地面，返回落点；否则 null。 */
    __pickPoint(x: number, y: number): { x: number; z: number } | null;
    /** 当前语言下的界面文字。 */
    __uiText(key: string): string;
    /**
     * 家具库：是否加载成功（失败 = 全部灰盒），以及库里有哪些资产 id。
     * covered = 被真模型取代的布局 id（座位 / 障碍物）；graybox = 灰盒实际画了占位盒的布局 id。两者不能有交集（端到端测试核对）。
     */
    __assets(): { loaded: boolean; ids: string[]; covered: string[]; graybox: string[] };
    /**
     * 悬停拾取（pickAt）一次多少毫秒（悬停每 HOVER_EVERY 帧做一次，这是它的开销），在当前机位的 16 × 9 屏幕网格上量（cost.ts 的 PICK_GRID）：
     * 每格中心量 3 批、每批 10 次，取三批的中位数作为这一格的读数；读数最高的 8 格各再量 9 批复测，去掉最慢的 1 批取均值
     * （为什么不是中位数、这个统计量挡得住和挡不住什么，见 PICK_GRID；算法在 cost.ts 的 measurePickCost）；
     * 返回各格读数的均值、第 95 百分位和最大值，以及最大值在哪一格。
     * 只量画面中心会低估约一半（中心常常落在地板上；打到家具批次包围盒多的地方更贵）。灯光门的 pickCostMaxMs 看 maxMs。
     */
    __pickCost(): PickCost;
    /**
     * 帧代价：在当前机位连续渲染 n 帧（默认 90，必须 > 10），每帧渲染后强制同步、用 performance.now() 计时，丢掉前 10 帧，返回中位数和 p95（毫秒）。
     * 这是"这一帧的 CPU 提交 + GPU 执行"的近似，不含合成和垂直同步（rAF 的帧间隔量到的是显示器的刷新周期，不是开销）。
     * sync = 计时终点（cost.ts 的 FRAME_SYNCS；别的值抛错）。默认 "readPixels"：读回 1×1 像素，GPU 必须先把这一帧画完才有像素可读。
     * "finish" = gl.finish()，只留着做对照：在 Chrome（ANGLE / D3D11）上它不等 GPU——实测（2026-11-25，Intel Arc）library-overview 0.1–0.3 ms、
     * 连 ?ref=1 的参考场景也是 0.0–0.1 ms，读数与场景无关，量到的只是 CPU 提交；同样的两处用 readPixels 是 3.8 / 1.4 ms。
     * 灯光门拿同一页上两种终点的读数相比：默认终点的读数若不明显高于 "finish" 的，就是没等 GPU。
     * meanMs = 计入的那些帧的总时长 / 帧数：performance.now() 在这里的分辨率是 0.1 ms，单帧读数（和它们的中位数）只有 0.05–0.1 ms 的精度，
     * 均值的精度是 0.1 ms / 帧数，两个很小的读数相比时用它。frames / warmup / sync / 缓冲区尺寸原样报回，灯光门的消息里用的是这些实际值。
     * 只读：不动模拟、不动环境时钟，画的就是当前这一帧。灯光门的 frameCostMaxMs / frameCostHiResMaxMs 读它。
     */
    __frameCost(n?: number, sync?: FrameSync): { medianMs: number; p95Ms: number; meanMs: number; frames: number; warmup: number; sync: FrameSync; bufferWidth: number; bufferHeight: number };
  }
}

/** 模拟是否被 `__shot` 冻结。主循环和输入处理都读它，所以放在共享对象里。 */
export type Sim = { frozen: boolean };

export type HookContext = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
  lights: Lights;
  player: PlayerController;
  rig: CameraRig;
  avatar: PlayerAvatar;
  stage: PoseStage | null;
  ring: THREE.Mesh;
  /** 天空和云；__shot 把它冻结在 STILL_T。 */
  outdoor: Animated;
  uiRoot: HTMLElement;
  ref: RefPlacement;
  refMode: boolean;
  wallNav: Nav;
  sim: Sim;
  render(): void;
  applyPose(pose: Pose): void;
  eyeY(): number;
  pickAt(clientX: number, clientY: number): Pick;
  store: Store<UiState>;
  /** 头顶气泡：set = setBubble(avatarId, text | null)；place = 按当前相机把每个气泡摆到位；state = 现在的文字和位置。 */
  bubbles: { set(avatarId: string, text: string | null): void; place(): void; state(avatarId: string): { text: string; title: string | null; visible: boolean; x: number; y: number; dx: number } | null };
  /** __shot 冻结画面时调（M4：拿掉玩法驱动的头顶气泡——名字是随机的，截图要确定；批次 C：NPC 回到开局、定在代表帧）。name = 机位名。 */
  onFreeze?(name: string): void;
  assets: { loaded: boolean; ids: string[]; covered: string[]; graybox: string[] };
};

const HOOK_NAMES = [
  "__shot",
  "__shotAt",
  "__measure",
  "__background",
  "__frameStats",
  "__info",
  "__shotNames",
  "__state",
  "__avatar",
  "__bubble",
  "__setBubble",
  "__setLight",
  "__palette",
  "__frameHash",
  "__paint",
  "__refProbes",
  "__sceneProbes",
  "__seaProbes",
  "__seatScreen",
  "__pickAt",
  "__world",
  "__project",
  "__pickPoint",
  "__uiText",
  "__assets",
  "__pickCost",
  "__frameCost",
] as const;

const toPoints = (o: Record<string, { x: number; y: number; z: number }>): Record<string, Point> =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [v.x, v.y, v.z] as Point]));

const bytes = (hex: number): [number, number, number] => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** 安装全部 window.__* 测量 / 测试钩子（`__ready` 除外），返回卸载函数。 */
export function installHooks(ctx: HookContext): () => void {
  const { renderer, camera, canvas, player, rig, sim, store } = ctx;

  const readFrame = () => {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const buf = new Uint8Array(w * h * 4);
    ctx.render();
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf); // 必须紧跟 render，同一个任务内缓冲区还在
    return { buf, w, h };
  };

  window.__shot = (name) => {
    const pose = name === "ref" && ctx.refMode ? ctx.ref.camera : isShotName(name) ? shotPose(name, LAYOUT, ctx.wallNav) : null;
    if (!pose) return false;
    freezeAt(name, pose);
    return true;
  };
  window.__shotAt = (pos, target) => {
    freezeAt("custom", { pos: { x: pos[0], y: pos[1], z: pos[2] }, target: { x: target[0], y: target[1], z: target[2] } });
  };
  const freezeAt = (name: string, pose: Pose) => {
    sim.frozen = true;
    ctx.uiRoot.style.display = "none";
    ctx.ring.visible = false;
    // 小人的动画冻结在当前状态对应片段的固定时刻（和环境冻结在 STILL_T 是一回事）。第一人称里自己的小人是隐藏的；
    // avatar-pose-* 机位里场上换成摆好姿势的那几个，玩家自己的也隐藏。seated-third-* 机位：自己的小人坐在那个座位上（只是画面，玩家的状态不动）
    const posing = isShotName(name) && isPoseShot(name);
    const seatedThird = isSeatedThirdShot(name) ? seatById(SEATED_THIRD_SHOTS[name]) : null;
    if (seatedThird) ctx.avatar.freeze({ pos: { ...seatedThird.pos }, yaw: seatedThird.yaw, sit: 1, phase: "seated", seatId: seatedThird.id, moving: false }, seatedThird.seatHeight + DIMS.eyeSeatOffset, true);
    else ctx.avatar.freeze(player.state, ctx.eyeY(), !name.startsWith("seated-") && !posing);
    ctx.stage?.show(posing ? POSE_SHOTS[name].figures : null);
    ctx.applyPose(pose);
    ctx.outdoor.update(STILL_T); // 云冻结在固定时刻：截图和确定性检查都依赖它
    ctx.onFreeze?.(name);
    ctx.render();
    ctx.bubbles.place(); // 气泡（DOM）跟着冻结后的相机和小人摆一次：位置只由它们决定
  };
  window.__measure = (points, radius = 3) => {
    const { buf, w, h } = readFrame();
    const out: Record<string, Sample> = {};
    for (const [name, p] of Object.entries(points)) {
      const v = new THREE.Vector3(p[0], p[1], p[2]).project(camera);
      const onScreen = Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && v.z > -1 && v.z < 1;
      const cx = Math.round((v.x * 0.5 + 0.5) * w);
      const cy = Math.round((v.y * 0.5 + 0.5) * h);
      let n = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      let l1 = 0;
      let l2 = 0;
      for (let dy = -radius; dy <= radius; dy++)
        for (let dx = -radius; dx <= radius; dx++) {
          const px = cx + dx;
          const py = cy + dy;
          if (dx * dx + dy * dy > radius * radius || px < 0 || py < 0 || px >= w || py >= h) continue;
          const i = (py * w + px) * 4;
          const l = luma(buf[i]!, buf[i + 1]!, buf[i + 2]!);
          r += buf[i]!;
          g += buf[i + 1]!;
          b += buf[i + 2]!;
          l1 += l;
          l2 += l * l;
          n++;
        }
      const m = n ? l1 / n : 0;
      out[name] = n
        ? { r: r / n, g: g / n, b: b / n, luma: m, sd: Math.sqrt(Math.max(0, l2 / n - m * m)), onScreen }
        : { r: 0, g: 0, b: 0, luma: 0, sd: 0, onScreen: false };
    }
    return out;
  };
  window.__background = () => {
    const bg = ctx.scene.background;
    if (!(bg instanceof THREE.Color)) throw new Error("scene background is not a plain colour");
    const c = bg.getRGB(new THREE.Color(), THREE.SRGBColorSpace);
    return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)];
  };
  window.__frameStats = () => {
    const { buf, w, h } = readFrame();
    let sum = 0;
    let over = 0;
    let under = 0;
    let channelOver = 0; // 暖色表面先顶格的是 R：亮度门槛看不到它
    for (let i = 0; i < buf.length; i += 4) {
      const r = buf[i]!;
      const g = buf[i + 1]!;
      const b = buf[i + 2]!;
      const l = luma(r, g, b);
      sum += l;
      if (l >= 253) over++;
      if (l < 40) under++;
      if (r >= 253 || g >= 253 || b >= 253) channelOver++;
    }
    const n = w * h;
    return { mean: sum / n, pctOver253: (over / n) * 100, pctUnder40: (under / n) * 100, pctAnyChannelOver253: (channelOver / n) * 100 };
  };
  window.__shotNames = () => [...SHOT_NAMES];
  window.__info = () => {
    ctx.render();
    return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
  };
  window.__state = () => ({
    phase: player.state.phase,
    seatId: player.state.seatId,
    mode: rig.mode,
    x: player.state.pos.x,
    z: player.state.pos.z,
    yaw: player.state.yaw,
    camYaw: rig.yaw,
    seatViewYaw: rig.seatViewYaw,
    cam: (() => {
      const e = camera.matrixWorld.elements; // 列 0 = 相机的 +x（屏幕右方），列 2 = +z（视线的反方向）
      const r = Math.hypot(e[0]!, e[1]!, e[2]!) || 1;
      const f = Math.hypot(e[8]!, e[9]!, e[10]!) || 1;
      return {
        x: camera.position.x,
        y: camera.position.y,
        z: camera.position.z,
        pitch: rig.pitch,
        dir: { x: -e[8]! / f, y: -e[9]! / f, z: -e[10]! / f },
        right: { x: e[0]! / r, y: e[1]! / r, z: e[2]! / r },
      };
    })(),
    avatarVisible: ctx.avatar.group.visible,
  });
  window.__avatar = () => ctx.avatar.info();
  window.__bubble = (avatarId = "player") => ctx.bubbles.state(avatarId);
  window.__setBubble = (text, avatarId = "player") => ctx.bubbles.set(avatarId, text);
  window.__setLight = (name, k) => ctx.lights.scale(name, k);
  window.__palette = () => ({
    slots: Object.fromEntries(Object.entries(SLOTS).map(([k, c]) => [k, { lit: bytes(c.lit), shade: bytes(c.shade), deep: bytes(c.deep) }])),
    flat: Object.fromEntries(Object.entries(FLAT).map(([k, c]) => [k, bytes(c)])),
  });
  window.__frameHash = () => {
    const { buf } = readFrame();
    let h = 2166136261 /* FNV 偏移基数 */;
    for (let i = 0; i < buf.length; i++) h = Math.imul(h ^ buf[i]!, 16777619 /* FNV 质数 */) >>> 0;
    return h.toString(16).padStart(8, "0");
  };
  window.__paint = (on) => setPaint(on);
  window.__refProbes = () => {
    // 球面探针只对参考相机有意义：用参考相机位置，而不是当前相机。
    const sp = sphereProbes(ctx.ref.sphere.center, ctx.ref.sphere.radius, ctx.ref.camera.pos, sunDir());
    return toPoints({ ...ctx.ref.probes, ...sp });
  };
  window.__sceneProbes = () => toPoints(sceneProbes(LAYOUT));
  window.__seaProbes = () => toPoints(seaProbes(LAYOUT));
  window.__seatScreen = (seatId) => {
    const s = seatById(seatId);
    const v = new THREE.Vector3(s.pos.x, s.seatHeight, s.pos.z).project(camera);
    const r = canvas.getBoundingClientRect();
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
  };
  window.__pickAt = (x, y) => {
    const p = ctx.pickAt(x, y);
    return !p ? "none" : p.kind === "seat" ? `seat:${p.seatId}` : p.kind === "spot" ? `spot:${p.spotId}` : "floor";
  };
  window.__world = () => ({
    spawn: { x: LAYOUT.spawn.pos.x, z: LAYOUT.spawn.pos.z, yaw: LAYOUT.spawn.yaw },
    eyeSeatOffset: DIMS.eyeSeatOffset,
    seats: LAYOUT.seats.map((s) => ({
      id: s.id,
      kind: s.kind,
      group: s.group,
      fixture: s.fixture,
      pos: { x: s.pos.x, z: s.pos.z },
      approach: { x: s.approach.x, z: s.approach.z },
      yaw: s.yaw,
      seatHeight: s.seatHeight,
    })),
    spots: LAYOUT.spots.map((s) => ({ id: s.id, stand: { x: s.stand.x, z: s.stand.z }, yaw: s.yaw })),
  });
  window.__project = (p) => {
    const v = new THREE.Vector3(p[0], p[1], p[2]).project(camera);
    const r = canvas.getBoundingClientRect();
    return {
      x: r.left + (v.x * 0.5 + 0.5) * r.width,
      y: r.top + (-v.y * 0.5 + 0.5) * r.height,
      onScreen: Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && v.z > -1 && v.z < 1,
    };
  };
  window.__pickPoint = (x, y) => {
    const p = ctx.pickAt(x, y);
    return p?.kind === "floor" ? { x: p.point.x, z: p.point.z } : null;
  };
  window.__uiText = (key) => t(store.get().lang, key as StringKey);
  window.__assets = () => ({ loaded: ctx.assets.loaded, ids: [...ctx.assets.ids], covered: [...ctx.assets.covered], graybox: [...ctx.assets.graybox] });
  window.__pickCost = () => {
    const cells = pickGridPoints(canvas.getBoundingClientRect(), PICK_GRID.cols, PICK_GRID.rows);
    for (const c of cells) ctx.pickAt(c.x, c.y); // 预热：第一次要算包围球，各条代码路径也先跑热
    // 取样、复测、汇总都在 cost.ts 的 measurePickCost（有单测）；这里只提供"做一次拾取"和时钟，结果原样返回
    return measurePickCost(cells, (c) => void ctx.pickAt(c.x, c.y), () => performance.now());
  };
  window.__frameCost = (n = FRAME_COST.frames, sync = FRAME_COST.sync) => {
    const mode = frameSync(sync); // 不认识的值抛错，不悄悄按 readPixels 量
    const WARMUP = FRAME_COST.warmup; // 头几帧里有着色器编译、缓冲区上传和上一帧没画完的排队
    if (!(n > WARMUP)) throw new Error(`__frameCost: n must be > ${WARMUP}`);
    const gl = renderer.getContext();
    const px = new Uint8Array(4);
    const ms: number[] = [];
    let start = 0;
    let end = 0;
    for (let i = 0; i < n; i++) {
      const t0 = performance.now();
      if (i === WARMUP) start = t0;
      ctx.render();
      if (mode === "finish") gl.finish();
      else gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // 紧跟 render：同一个任务内绘图缓冲区还在
      end = performance.now();
      if (i >= WARMUP) ms.push(end - t0);
    }
    // "finish" 不等 GPU：量完之后队列里还压着没画完的帧。读回一个像素把它排空，下一次测量才不会替这一次还账。
    if (mode === "finish") gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return { medianMs: median(ms), p95Ms: p95(ms), meanMs: (end - start) / ms.length, frames: ms.length, warmup: WARMUP, sync: mode, bufferWidth: gl.drawingBufferWidth, bufferHeight: gl.drawingBufferHeight };
  };

  return () => {
    for (const name of HOOK_NAMES) delete (window as unknown as Record<string, unknown>)[name];
  };
}
