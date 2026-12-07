import { DIMS, LAYOUT, forward, seatById } from "../layout";
import { buildNav, findPath } from "../nav/nav";
import { PlayerController, type Phase } from "../player/controller";
import { CameraRig } from "../camera/rig";
import { type Pose } from "../camera/math";
import { Input } from "../input/input";
import { isTouchDevice } from "../input/device";
import { NO_INSETS, TOUCH, stickRest, stickZone, type Insets, type Rect, type StickState } from "../input/touch";
import { createJoystick } from "../ui/joystick";
import { verticalFovFor } from "../camera/math";
import { HOVER_RING_Y, hoverRingAnchor } from "../world/hover";
import { Picker, seatFurnitureIds } from "../world/picking";
import { createSeatProps } from "../world/seatProps";
import { HTML_LANG, detectLang, t, type Lang } from "../i18n/strings";
import { mountUi, unmountUi } from "../ui/mount";
import { mountWebglNotice, unmountWebglNotice } from "../ui/WebglNotice";
import { hasWebGL2 } from "../env/webgl";
import { type UiActions } from "../ui/App";
import { installHooks, type Sim } from "./hooks";
import { installGameHooks } from "./gameHooks";
import { setPaint } from "../env/cel";
import { setOutlineAspect } from "../env/outline";
import { buildScene, type LoadKind } from "./scene";
import { bootLineup } from "./lineup";
import * as THREE from "three";
import { isClipName } from "../avatar/clips";
import { parseLook } from "../avatar/looks";
import { BUBBLE, bubbleMax, focusLine, placeBubble, restLine } from "../ui/bubble";
import { mountBubbles } from "../ui/Bubbles";
import { createStore, type UiState } from "./store";
import { clock } from "./clock";
import { onEnter as registerEnter, runEnterHooks } from "./enter";
import { createMixer } from "../audio/mixer";
import { roomAt } from "../audio/plan";
import { installAudioHooks } from "./audioHooks";
import { FocusFlow, PLAYER_ID, type FlowView } from "./focus";
import { createSeatTable, PLAYER_CLAIM_MS, PLAYER_HOLD_MS } from "../actors/seats";
import { createNpcSim, type NpcSim } from "../actors/npc";
import { wallBetween } from "../actors/sight";
import { generateNpcProfiles } from "../game/npcs";
import { localCalendar } from "../game/calendar";
import { SAVE_KEY, createSaveWriter, loadSave, type StorageLike } from "../game/save";
import { createQualityController, qualityTable, tierPixelRatio, type QualityTier } from "./quality";
import { installQualityHooks } from "./qualityHooks";
import { recoverOnLoad } from "../game/timer";
import { isUiShotName, uiShotSpec } from "./uiShots";
import { isPoseShot, isShotName, seatCameraNav, seatedThirdView } from "./shots";
import { type UiServices } from "../ui/App";
import { escapeTop } from "../ui/common";
import { declutterBubbles, declutterBudget, type BubbleBox, type BubbleShift, type DeclutterView, type ScreenRect } from "../ui/declutter";
import { displayName } from "../game/names";
import { createAvatarPreview } from "../avatar/preview";
import { setLang, setLook, setName, setSettings } from "../game/profile";
import { completeTask, deleteTask } from "../game/tasks";
import { addWallNote, deleteWallNote, wallItems } from "../game/wall";
import { createWallNotes } from "../world/wallNotes";
import { spotRects, type SpotId } from "../world/picking";
import { cine } from "./cine";

let resolveReady!: () => void;
let rejectReady!: (e: unknown) => void;
window.__ready = new Promise<void>((res, rej) => {
  resolveReady = res;
  rejectReady = rej;
});

type App = { dispose(): void };
export { PLAYER_ID };

/** 专注流程还没给出任何东西时界面的样子。 */
const EMPTY_VIEW: FlowView = {
  panel: null,
  cardSeq: 0,
  cardPrefill: "",
  focusing: false,
  focusText: null,
  focusStartMs: null,
  doneText: null,
  doneSeconds: 0,
  askExpireMs: null,
  reservedSeat: null,
  reservedUntilMs: null,
  stampSeq: 0,
  toastSeq: 0,
  toastKey: null,
};
/** 专注流程的 tick 间隔（真实时间）。时长按时间戳算，间隔只决定界面多久刷新一次。 */
const TICK_MS = 1000;
/** 入座专注、设置为 30 fps 时两次渲染之间至少隔多久（比 1000 / 30 少一点：60 Hz 的显示器上正好隔一帧画一帧）。 */
const FOCUS_FRAME_MS = 1000 / 30 - 1.5;
/** 视口的短边不到这么多（CSS px）算小屏：头顶气泡少一点、不往上叠太高（ui/declutter.ts 的 declutterBudget；style.css 里同一条线把气泡的字缩小）。 */
const SMALL_VIEW_PX = 600;

async function boot(): Promise<App> {
  const params = new URLSearchParams(location.search);
  const refMode = params.get("ref") === "1";
  // ?now=<毫秒时间戳>：游戏时钟从这一刻开始走（端到端测试和截图用固定的"现在"）
  const nowParam = Number(params.get("now"));
  if (params.has("now") && Number.isFinite(nowParam) && nowParam > 0) clock.set(nowParam);
  // 水彩层：参考场景里关掉（颜色精确等于调色板，灯光门才能逐通道比对）；正常页面 ?paint=0 也关掉（对比用）
  if (refMode || params.get("paint") === "0") setPaint(false);
  const canvas = document.getElementById("scene") as HTMLCanvasElement;
  const uiRoot = document.getElementById("ui") as HTMLElement;
  // 触屏设备（2026-11-28；input/device.ts）：<html class="touch"> 让 style.css 换成触屏的尺寸（触控目标 ≥ 44 px），界面换触屏版的提示，
  // 再加摇杆、整体限帧 30 fps、画质从"中"起步、更低的像素比封顶和小一档的阴影贴图。桌面（鼠标）什么都不变
  const touch = isTouchDevice(params);
  document.documentElement.classList.toggle("touch", touch);

  // ── 存档（规格 7.3）：读取（损坏 → 备份并重来；存储不可用 → 内存存档）→ 补记上次没结束的专注段 → 交给节流写入 ──
  const cal = localCalendar();
  const loaded = loadSave(() => window.localStorage, { now: clock.now(), random: Math.random, browserLang: navigator.language });
  let storage: StorageLike | null = null;
  if (!loaded.volatile) {
    try {
      storage = window.localStorage;
    } catch {
      storage = null;
    }
  }
  // 存不下来（不可用、隐私模式、配额满）：界面上一行提示（store.volatile），控制台一条说明，只说一次（M5 批次 C）
  let storageWarned = false;
  const warnStorage = (why: string) => {
    if (storageWarned) return;
    storageWarned = true;
    console.warn(`[save] ${why}; this session keeps its records in memory only (the page shows a notice)`);
  };
  if (loaded.volatile) warnStorage(`localStorage is not usable (${loaded.problems.join(", ")})`);
  const writer = createSaveWriter(storage, {
    initialText: loaded.raw, // 本页读到的那份原始文本：从往返缓存回来时拿它和磁盘比（不拿内存存档比：M4 存档读进来补了 quality 而没回写）
    onError: (e) => warnStorage(`could not write the save to localStorage (${e instanceof DOMException ? e.name : e instanceof Error ? e.message : String(e)})`),
  });
  const recovered = recoverOnLoad(loaded.save, cal); // loadSave 不补记：必须在这里调
  if (recovered.save !== loaded.save) writer.save(recovered.save);
  const save0 = recovered.save;

  // ── WebGL 不可用（规格 11；M5 批次 C）：不建场景，换成说明页（画风同进入画面），控制台一条说明。?webgl=fail：假装不可用（降级路径的测试）
  const webglForced = params.get("webgl") === "fail";
  const lang0 = save0.profile.lang ?? detectLang(navigator.language);
  if (webglForced || !hasWebGL2()) {
    document.documentElement.lang = HTML_LANG[lang0];
    canvas.style.display = "none";
    mountWebglNotice(uiRoot, lang0);
    console.warn(`WebGL 2 is not available${webglForced ? " (?webgl=fail)" : ""}; showing the notice page instead of the 3D room`);
    window.__webgl = () => ({ available: false, forced: webglForced, lang: lang0 });
    return {
      dispose() {
        unmountWebglNotice(uiRoot);
        canvas.style.display = "";
        writer.dispose();
        delete window.__webgl;
      },
    };
  }
  window.__webgl = () => ({ available: true, forced: false, lang: lang0 });

  // ── 界面先挂上：加载期间显示进入画面和进度条 ──
  const store = createStore<UiState>({
    lang: lang0,
    mode: "third",
    phase: "free",
    hover: false,
    entered: false,
    ready: false,
    progress: 0,
    nowMs: clock.now(),
    volatile: loaded.volatile,
    playerName: save0.profile.name,
    still: false,
    hoverTaken: false,
    hoverSpot: null,
    overlay: null,
    overlaySeq: 0,
    profileTab: "records",
    save: save0,
    qualityTier: "high",
    renderScale: 1,
    otherTab: false,
    touch,
    ...EMPTY_VIEW,
  });
  // 语言变了（批次 D 的设置）：NPC 的名字和专注内容跟着变。场景建好之前是空实现
  let onLangChange = () => {};
  const offLang = (() => {
    document.documentElement.lang = HTML_LANG[store.get().lang];
    let lang = store.get().lang;
    return store.subscribe((s) => {
      if (s.lang !== lang) {
        lang = s.lang;
        document.documentElement.lang = HTML_LANG[lang];
        onLangChange();
      }
    });
  })();
  // 动作在场景建好之前就要能挂到按钮上：先指向一个空实现，建好之后换成真的
  let act: UiActions | null = null;
  const actions: UiActions = {
    onStand: () => act?.onStand(),
    onToggleView: () => act?.onToggleView(),
    onEnter: () => act?.onEnter(),
    onStart: (text) => act?.onStart(text),
    onSkip: () => act?.onSkip(),
    onRest: () => act?.onRest(),
    onDone: (d) => act?.onDone(d),
    onStillHere: () => act?.onStillHere(),
    onReturn: () => act?.onReturn(),
    onOpenProfile: () => act?.onOpenProfile(),
    onCloseOverlay: () => act?.onCloseOverlay(),
    onRename: (name) => act?.onRename(name) ?? null,
    onLook: (spec) => act?.onLook(spec),
    onLang: (lang) => act?.onLang(lang),
    onSettings: (patch) => act?.onSettings(patch),
    onCompleteTask: (id) => act?.onCompleteTask(id),
    onDeleteTask: (id) => act?.onDeleteTask(id),
    onPost: (text, color) => act?.onPost(text, color) ?? null,
    onDeleteNote: (id) => act?.onDeleteNote(id),
  };
  // 主页的 3D 预览要角色的 GLB：场景建好之后才填上（主页只能在进入之后打开，那时一定已经填好）
  const services: UiServices = { preview: null };
  mountUi(uiRoot, store, actions, services);
  if (refMode) uiRoot.style.display = "none";

  // ?assets=fail：强制家具和小人加载失败；?avatar=fail：只有小人失败——只供降级路径的端到端测试。?pose=<片段名>：玩家的小人原地循环播这个片段（调试 / 截图）
  // ?look=<发型>.<发色>.<肤色>.<上衣>.<裤子>[.<配饰首字母>]：玩家的外观（调试；不给就用存档里的）。?bubble=<文字>：给玩家头顶挂一个固定的气泡（调试；这时玩法不再改玩家的气泡）
  const pose = params.get("pose");
  const progress: Record<LoadKind, number> = { furniture: 0, avatar: 0 };
  const { renderer, scene, camera, lights, shell, architecture, graybox, avatar, stage, crowd, avatarAssets, ring, ref, outdoor, batch, assetsLoaded, library, assetIds, coveredIds, grayboxIds } = await buildScene(canvas, {
    refMode,
    forceAssetFail: params.get("assets") === "fail",
    forceAvatarFail: params.get("avatar") === "fail",
    avatarPose: pose && isClipName(pose) ? pose : null,
    avatarSpec: params.get("look") ? parseLook(params.get("look")) : save0.profile.avatar,
    shadowMapMax: touch ? 2048 : 4096,
    onProgress: (kind, f) => {
      progress[kind] = Math.max(progress[kind], f);
      store.set({ progress: (progress.furniture + progress.avatar) / 2 });
    },
  });

  // ── 应用层 ──
  const nav = buildNav(LAYOUT);
  const wallNav = buildNav(LAYOUT, { radius: 0.2, wallsOnly: true });
  const seatNav = seatCameraNav(LAYOUT); // 坐着的第三人称镜头：墙、门洞、高家具都避让
  const player = new PlayerController(nav, LAYOUT);
  const rig = new CameraRig();
  rig.yaw = LAYOUT.spawn.yaw;
  store.set({ mode: rig.mode });
  const isStudy = (id: string) => seatById(id).kind === "study";
  const seats = createSeatTable(isStudy);
  const flow = new FocusFlow(save0, { now: clock.now, cal, player, seats, isStudy, writer });
  // ── 音频（M5 批次 A；src/audio/）：点"进入"之前什么都不做、不发请求；进入时（用户手势）开始。参考场景没有声音。
  // 设置里的三项音量实时生效（流程每次变化都把存档里的音量交给混音器，没变就什么都不做）。?audio=fail：假装音频不可用（降级路径）
  const audio = createMixer({
    base: import.meta.env.BASE_URL + "assets/audio/",
    rooms: LAYOUT.rooms,
    inset: DIMS.wallThickness / 2,
    position: () => player.state.pos,
    volumes: () => flow.save.settings.volumes,
    startRoom: roomAt(LAYOUT.rooms, LAYOUT.spawn.pos) ?? "library",
    fail: params.get("audio") === "fail",
  });
  const offAudioEnter = refMode ? () => {} : registerEnter(() => audio.start());
  const offAudioVolumes = flow.onChange(() => audio.setVolumes(flow.save.settings.volumes));
  // 占座道具：保留着的学习座位面前摆本子和杯子（一个单独的小批次；家具没加载时不摆）
  const props = createSeatProps(library, LAYOUT);
  scene.add(props.group);
  const offSeats = seats.subscribe(() => props.show(seats.all(clock.now()).filter((h) => h.state === "reserved").map((h) => h.seatId)));
  // NPC（M4 批次 C；规格 6.3）：模拟器是纯逻辑（actors/npc.ts），和玩家共用座位表和寻路网格；角色池（avatar/crowd.ts）只消费它的 Actor 列表。
  // 参考模式没有 NPC。降级路径（模型没加载出来）上 NPC 是淡紫色的占位小人，照样占座、走动。
  const npcs: NpcSim | null = crowd
    ? createNpcSim({ profiles: generateNpcProfiles(), layout: LAYOUT, seats, path: (a, b) => findPath(nav, a, b), now: clock.now(), lang: store.get().lang })
    : null;

  services.preview = avatarAssets ? (el, spec) => createAvatarPreview(avatarAssets, el, spec) : null;
  // 分享墙的贴片（M4 批次 D）：软木板上一个网格、一次绘制调用；存档里玩家的便利贴变了就重建（新的在前，最多 20 张）。参考模式没有
  const wallNotes = refMode ? null : createWallNotes(LAYOUT, wallItems(save0, store.get().lang));
  if (wallNotes) scene.add(wallNotes.mesh);
  let notesShown = save0.wallNotes;

  const input = new Input(window, canvas);
  input.blocked = () => !store.get().entered || store.get().panel !== null || store.get().overlay !== null;
  const cork = architecture.find((m) => m.name === "arch-cork");
  const picker = new Picker(camera, {
    floors: shell.floors,
    walls: [...shell.walls, shell.ceilings, ...architecture],
    // 家具目标：剩下的灰盒交给 Raycaster；真模型（批次）走拾取索引，批次网格和描边外壳都不进 Raycaster
    furniture: graybox ? [graybox] : [],
    batch: batch?.pick ?? null,
    seatFurniture: seatFurnitureIds(LAYOUT),
    seats: refMode ? [] : LAYOUT.seats,
    // 茶水台（台面、台上的茶具、上方的搁板）和分享墙（软木板、上面的贴片）
    spots: refMode
      ? null
      : {
          objects: [...(cork ? [{ object: cork, id: "wall" as const }] : []), ...(wallNotes ? [{ object: wallNotes.mesh, id: "wall" as const }] : [])],
          rects: spotRects(LAYOUT),
        },
  });
  // 画布能拿焦点（不进 Tab 顺序）：关掉主页 / 便利贴面板之后焦点回到这里（D4）
  canvas.tabIndex = -1;
  // 阴影贴图只在 scene.ts 里手动更新过一次（autoUpdate = false）。WebGL 上下文丢失再恢复后贴图是空的，
  // 不再画一次的话阴影永远消失（three.js 会重建 GL 资源，但不会替我们重画静态阴影）。
  const onContextRestored = () => {
    renderer.shadowMap.needsUpdate = true;
  };
  canvas.addEventListener("webglcontextrestored", onContextRestored);
  const sim: Sim = { frozen: false };
  const hover = { active: false, x: 0, y: 0 };
  let rect = canvas.getBoundingClientRect(); // 画布铺满窗口：只在缩放时重新量

  const applyPose = (pose: Pose) => {
    camera.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
    camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
    camera.updateMatrixWorld(true);
  };
  let renders = 0;
  const render = () => {
    renderer.info.reset();
    renderer.render(scene, camera);
    renders++;
  };
  // ── 画质自适应（M5 批次 B，app/quality.ts）：控制器只在设置为"自动"时换档；截图 / gate 冻结时固定在 high（帧哈希不变）。
  // 换档 = 改像素比（resize 里的 setPixelRatio；描边宽度按画面高度的比例定义，只依赖宽高比，像素比变了 setOutlineAspect 照旧）
  // + NPC 的描边距离和动画频率（crowd.setDetail；view 每帧按镜头开关）。
  // 触屏设备：自动从"中"起步，用触屏的档表（像素比封顶更低，low 档少画远处 NPC 的描边；app/quality.ts 的 TOUCH_QUALITY）
  const QUALITY = qualityTable(touch);
  const quality = createQualityController(save0.settings.quality, touch ? "medium" : "high");
  /** 测试钩子：喂假帧间隔时真实的不再交给控制器（?qfake=1 从启动起就这样：端到端测试要一个确定的起点）；量帧代价时强制某一档。 */
  let qualityFake = params.get("qfake") === "1";
  let forcedTier: QualityTier | null = null;
  // 冻结（截图 / gate）：桌面固定 high（帧哈希不变）；触屏设备固定 medium（手机截图里看到的就是手机默认的样子）
  const frozenTier: QualityTier = touch ? "medium" : "high";
  const currentTier = (): QualityTier => forcedTier ?? (sim.frozen ? frozenTier : quality.tier);
  let appliedTier: QualityTier | null = null;
  const applyQuality = () => {
    const tier = currentTier();
    const q = QUALITY[tier];
    crowd?.setDetail({ outlineM: q.npcOutlineM, animFullM: q.npcAnimFullM, animEvery: q.npcAnimEvery });
    if (tier !== appliedTier) {
      appliedTier = tier;
      resize();
    }
    crowd?.view(camera);
    publishQuality();
  };
  /** 设置页显示的"现在"：档和内部分辨率比例（窗口拖到另一块屏幕时设备像素比变了，比例也跟着变：resize 里也调）。 */
  const publishQuality = () => {
    const tier = currentTier();
    if (!uiShotMode) store.set({ qualityTier: tier, renderScale: tierPixelRatio(tier, window.devicePixelRatio, QUALITY) / (window.devicePixelRatio || 1) });
  };
  const onResize = () => {
    resize();
    publishQuality();
  };
  const resize = () => {
    renderer.setPixelRatio(cine.pixelRatio ?? tierPixelRatio(currentTier(), window.devicePixelRatio, QUALITY)); // 窗口拖到另一块屏幕时 devicePixelRatio 会变
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight;
    // 竖屏时放大垂直视野，保证水平视野不小于下限（camera/math.ts 的 verticalFovFor）；桌面和横屏还是 60°
    camera.fov = verticalFovFor(camera.aspect);
    camera.updateProjectionMatrix();
    setOutlineAspect(camera.aspect); // 描边宽度按画面高度定义，只需要宽高比
    rect = canvas.getBoundingClientRect();
    hudDirty = true;
    // 小屏的气泡预算（2026-11-28）：桌面（短边 ≥ 600 px）不给，和以前完全一样
    if (Math.min(rect.width, rect.height) < SMALL_VIEW_PX) Object.assign(screen, declutterBudget(rect.width, rect.height));
    else {
      delete screen.maxShown;
      delete screen.extraSteps;
    }
    measureInsets();
  };
  const pickAt = (clientX: number, clientY: number) =>
    picker.pick(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  const canChooseSeat = () => (player.state.phase === "free" || player.state.phase === "path") && !input.blocked();

  // 悬停：事件只记下指针位置，拾取每帧做一次（相机或玩家在静止的鼠标下移动时也会刷新）。
  input.onHover = (x, y) => {
    hover.active = true;
    hover.x = x;
    hover.y = y;
  };
  input.onHoverEnd = () => {
    hover.active = false;
  };
  /** 玩家点了座位、正走过去（座位表里有他的 claim）。 */
  let playerClaim = false;
  /** 那个座位（走的路上续 claim 用）。 */
  let playerClaimSeat: string | null = null;
  input.onClick = (x, y) => {
    if (sim.frozen || input.blocked()) return;
    const p = pickAt(x, y);
    if (!p) return;
    // 别人坐着或保留着的座位不能坐（批次 C 的 NPC 往同一张座位表里登记）
    // 点了的座位"前往中"（claim）：走过去的路上 NPC 不会再选它；到了 → 坐下（流程里 seats.sit），放弃 → 释放（step 里）
    if (p.kind === "seat") {
      const now = clock.now();
      // 坐着（专注中或休息位上）点了别的座位（M4 合并前审查）：和点茶水台一样先走"休息"的流程（完成询问 → 起身），再走过去坐下
      if (player.state.phase === "seated") {
        if (p.seatId !== player.state.seatId && seats.canTake(p.seatId, PLAYER_ID, now)) goToSeat(p.seatId);
        return;
      }
      if (seats.canTake(p.seatId, PLAYER_ID, now) && player.sitAt(p.seatId)) {
        playerClaim = seats.claim(p.seatId, PLAYER_ID, now, PLAYER_CLAIM_MS);
        playerClaimSeat = p.seatId;
        goal = null;
      }
    } else if (p.kind === "spot") {
      goToSpot(p.spotId);
    } else {
      seats.unclaim(PLAYER_ID);
      playerClaim = false;
      goal = null;
      player.walkTo(p.point);
    }
  };

  // ── 茶水台和分享墙（M4 批次 D；规格 3.1 第 7 条）：点了 → （坐着的话先起身：专注中走"休息"的流程，会问完成了吗）→ 走到站位点 →
  // 面朝它 → 茶水台播一遍喝茶、分享墙打开便利贴面板。状态一直是休息（只有学习座位上才有专注）。茶水台不登记：可以和喝茶的 NPC 站在一起。
  /**
   * 正要去的站位点（walking = 已经在路上；之前是在等起身 / 等完成询问答完），或者坐着时点了的另一个座位（kind "seat"：等起身完，
   * 再交给 sitAt 和上面"前往中"的那套；等的时候这个座位一直 claim 着，NPC 不会抢先坐下）。
   */
  let goal: { kind: "spot"; id: SpotId; walking: boolean } | { kind: "seat"; seatId: string } | null = null;
  const spotById = (id: SpotId) => LAYOUT.spots.find((s) => s.id === id)!;
  const ARRIVE_M = 0.3;
  const goToSpot = (id: SpotId) => {
    seats.unclaim(PLAYER_ID);
    playerClaim = false;
    goal = { kind: "spot", id, walking: false };
    leaveSeatForGoal();
    stepGoal();
  };
  /** 去茶水台 / 分享墙 / 别的座位之前：专注中走"休息"（写了内容先问"完成了吗"，答完起身；没写直接起身），休息位上直接起身。 */
  const leaveSeatForGoal = () => {
    if (flow.focusing) flow.rest();
    else if (player.state.phase === "seated") player.stand();
  };
  const goToSeat = (seatId: string) => {
    if (!seats.claim(seatId, PLAYER_ID, clock.now(), PLAYER_CLAIM_MS)) return;
    playerClaim = false;
    goal = { kind: "seat", seatId };
    leaveSeatForGoal();
    stepGoal();
  };
  const arrive = (id: SpotId) => {
    player.face(spotById(id).yaw);
    if (id === "tea") {
      avatar.drink();
      audio.playSfx("tea-pour");
    } else openOverlay("wall");
  };
  /** 每帧（和点击时）推一下：等到能走了就走；走到了就做那件事；被键盘打断 / 坐下了就作罢。 */
  const stepGoal = () => {
    if (!goal) return;
    const { phase, pos } = player.state;
    if (goal.kind === "seat") {
      const id = goal.seatId;
      const now = clock.now();
      const waiting = store.get().panel !== null; // 完成询问还没答
      if (!waiting && (phase === "free" || phase === "path")) {
        goal = null;
        if (seats.canTake(id, PLAYER_ID, now) && player.sitAt(id)) {
          playerClaim = seats.claim(id, PLAYER_ID, now, PLAYER_CLAIM_MS);
          playerClaimSeat = id;
        } else seats.unclaim(PLAYER_ID);
      } else if (!waiting && phase !== "standing" && phase !== "seated") {
        goal = null;
        seats.unclaim(PLAYER_ID);
      } else seats.claim(id, PLAYER_ID, now, PLAYER_CLAIM_MS); // 还在等完成询问 / 起身：续上"前往中"
      return;
    }
    const spot = spotById(goal.id);
    if (!goal.walking) {
      if (store.get().panel !== null) return; // 完成询问还没答
      if (phase === "free" || phase === "path") {
        if (Math.hypot(pos.x - spot.stand.x, pos.z - spot.stand.z) < ARRIVE_M) {
          const id = goal.id;
          goal = null;
          arrive(id);
        } else if (player.walkTo(spot.stand)) goal.walking = true;
        else goal = null;
      } else if (phase !== "standing" && phase !== "seated") goal = null;
      return;
    }
    if (phase === "path") return;
    const id = goal.id;
    goal = null;
    if (phase === "free" && Math.hypot(pos.x - spot.stand.x, pos.z - spot.stand.z) < ARRIVE_M) arrive(id);
  };
  input.onDrag = (dx, dy) => {
    if (!sim.frozen) rig.drag(dx, dy);
  };
  input.onWheel = (delta) => {
    if (!sim.frozen && rig.mode === "third") rig.zoom(delta);
  };
  input.onKey = (code) => {
    if (code === "KeyV" && !sim.frozen) rig.toggle();
  };
  // ── 触屏（2026-11-28）：双指捏合 = 第三人称拉近拉远（镜头距离乘以 factor，和滚轮同一个范围）；左下角的虚拟摇杆 ──
  input.onPinch = (factor) => {
    if (!sim.frozen && rig.mode === "third") rig.zoom((factor - 1) * 1000);
  };
  // 安全区（刘海、底部手势条）：style.css 里一个看不见的探针元素的 padding 就是 env(safe-area-inset-*)，缩放 / 旋转时量一次
  const stickRoot = document.createElement("div");
  stickRoot.id = "stick";
  uiRoot.before(stickRoot);
  const insetProbe = document.createElement("div");
  insetProbe.className = "inset-probe";
  stickRoot.append(insetProbe);
  let insets: Insets = NO_INSETS;
  let zone: Rect = stickZone(window.innerWidth, window.innerHeight);
  const measureInsets = () => {
    const cs = getComputedStyle(insetProbe);
    const px = (v: string) => Number.parseFloat(v) || 0;
    insets = { top: px(cs.paddingTop), right: px(cs.paddingRight), bottom: px(cs.paddingBottom), left: px(cs.paddingLeft) };
    zone = stickZone(rect.width, rect.height, insets);
  };
  const joystick = createJoystick(stickRoot);
  let stickState: StickState | null = null;
  input.onStick = (st) => {
    stickState = st;
    joystick.update(stickShown(), stickRest(zone), stickState); // 拇指跟着手指画，不等下一次渲染（30 fps 限帧时也跟手）
  };
  /** 现在该不该有摇杆（画面上的状态：截图冻结时也按 store 画，所以界面截图里出生点那张有摇杆）：触屏、进入了、站着或在走、没有专注、没有面板。 */
  const stickShown = () => {
    if (!touch || !uiShown()) return false;
    const st = store.get();
    return st.entered && !st.focusing && st.panel === null && st.overlay === null && (st.phase === "free" || st.phase === "path");
  };
  const stickLive = () => stickShown() && !sim.frozen && !input.blocked();
  input.stickZone = () => (stickLive() ? zone : null);
  /** 每帧：摇杆该收起时松开按着它的手指（坐下了、面板开了），再把底盘和拇指画到位。 */
  const updateStick = () => {
    if (stickState && !stickLive()) input.dropStick();
    joystick.update(stickShown(), stickRest(zone), stickState);
  };
  // 虚拟键盘（2026-11-28）：viewport 的 interactive-widget=resizes-visual 让键盘不改布局视口（画布不变形、视野不跳），
  // 只缩可见区域（visualViewport）。触屏设备上把可见区域写成 CSS 变量，面板（专注卡片、主页、便利贴面板）按它居中，键盘弹出时跟着上移
  const vv = window.visualViewport;
  const onVisualViewport = () => {
    if (!vv || !touch) return;
    const root = document.documentElement.style;
    root.setProperty("--vv-top", `${Math.max(0, vv.offsetTop).toFixed(1)}px`);
    root.setProperty("--vv-h", `${Math.min(window.innerHeight, vv.height).toFixed(1)}px`);
  };
  vv?.addEventListener("resize", onVisualViewport);
  vv?.addEventListener("scroll", onVisualViewport);
  onVisualViewport();
  // Esc 关最上层的面板（卡片 = 跳过，完成询问 = 还没，"还在吗" = 还在；M4 批次 D：面板里的"确定删除？"= 取消，主页 / 便利贴面板 = 关闭）；文本框里按 Esc 也算
  const onEscape = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || sim.frozen || !store.get().entered) return;
    if (flow.escape() || escapeTop()) e.preventDefault();
  };
  window.addEventListener("keydown", onEscape);

  // 头顶气泡：DOM 的一层，放在 #ui 下面（截图冻结时 HUD 隐藏、气泡留着）。每个挂着气泡的角色登记一个"锚点"函数：
  // 返回头顶上方 BUBBLE.lift 的世界点，或 null（现在不该显示：第一人称里自己的小人是隐藏的）。批次 C 的 NPC 往 anchors 里加自己的。
  const bubbleRoot = document.createElement("div");
  bubbleRoot.id = "bubbles";
  uiRoot.before(bubbleRoot);
  const bubbles = mountBubbles(bubbleRoot);
  const anchorAt = new THREE.Vector3();
  const anchors = new Map<string, (out: THREE.Vector3) => THREE.Vector3 | null>([[PLAYER_ID, (out) => (avatar.group.visible ? avatar.headTop(BUBBLE.lift, out) : null)]]);
  // NPC 的气泡（计划 C4）：15 m 外不显示（placeBubble）；镜头和 NPC 之间隔着墙的实心段不显示（actors/sight.ts：门洞和窗看得穿）；
  // 同时最多 NPC_BUBBLES_MAX 个（取离镜头最近的）。可见与否每帧在 placeBubbles 里算一次（不分配：预先开好的数组和对象）。
  const NPC_BUBBLES_MAX = 6;
  const npcShown = new Map<string, boolean>();
  const npcOrder: number[] = [];
  const npcDist: number[] = [];
  const camXZ = { x: 0, z: 0 };
  if (npcs) {
    for (const a of npcs.actors) {
      const id = a.id;
      npcShown.set(id, false);
      anchors.set(id, (out) => (npcShown.get(id) && crowd!.group.visible ? crowd!.headTop(id, BUBBLE.lift, out) : null));
    }
  }
  const cullNpcBubbles = () => {
    if (!npcs) return;
    const list = npcs.actors;
    camXZ.x = camera.position.x;
    camXZ.z = camera.position.z;
    npcOrder.length = 0;
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!;
      const d = Math.hypot(a.pos.x - camXZ.x, a.pos.z - camXZ.z);
      npcDist[i] = d;
      npcShown.set(a.id, false);
      if (d <= BUBBLE.maxDistance && !wallBetween(LAYOUT.walls, camXZ, a.pos)) npcOrder.push(i);
    }
    // 按距离排（插入排序：最多十几个，不调 Array.sort——它会开临时数组）
    for (let k = 1; k < npcOrder.length; k++) {
      const v = npcOrder[k]!;
      let j = k - 1;
      while (j >= 0 && npcDist[npcOrder[j]!]! > npcDist[v]!) {
        npcOrder[j + 1] = npcOrder[j]!;
        j--;
      }
      npcOrder[j + 1] = v;
    }
    for (let k = 0; k < npcOrder.length && k < NPC_BUBBLES_MAX; k++) npcShown.set(list[npcOrder[k]!]!.id, true);
  };
  const viewProjection = new THREE.Matrix4();
  const bubblePlace = { visible: false, x: 0, y: 0 };
  // 去重叠（M4 批次 D，ui/declutter.ts）：每帧先算出每个气泡的尖角位置、大小、离镜头多远，近的先放，后放的叠住了就往上挪、挪不开就隐藏。
  // 数组都在这里开好（角色的名单在启动时就定了），每帧复用，不分配。
  const bubbleIds = [...anchors.keys()];
  const bubbleAnchors = bubbleIds.map((id) => anchors.get(id)!);
  const bubbleBoxes: BubbleBox[] = bubbleIds.map(() => ({ visible: false, x: 0, y: 0, w: 0, h: 0, depth: 0, headPx: 0, headGap: 0 }));
  // 头的屏幕高度：把锚点往下挪到下巴（锚点在头顶上方 BUBBLE.lift；3 头身的角色头高约 0.5 m）再投影一次
  const CHIN_DROP = BUBBLE.lift + 0.5;
  const chinPlace = { visible: false, x: 0, y: 0 };
  const bubbleShifts: BubbleShift[] = bubbleIds.map(() => ({ dx: 0, dy: 0, hidden: false }));
  const bubbleOrder: number[] = [];
  // 画面和 HUD（界面 critic 第 1 轮）：气泡不许出画面、不许压在计时条 / 头像按钮 / "回到座位" / 提示条 / 视角按钮上（declutter 的 screen）。
  // HUD 的矩形不每帧量：界面状态变了（store）、窗口缩放时标脏，下一次摆气泡时量一次；另外每 HUD_REMEASURE 帧补量一次（淡入动画、文字变长）。
  const HUD_SELECTOR = ".hud .view, .hud .corner-tl > *, .hud .dock > *, .hud .toast, .hud .stamp";
  const HUD_REMEASURE = 30;
  // 最多 HUD_MAX 块界面；触屏设备另加一块摇杆的底盘
  const HUD_MAX = 8;
  const hudBlocks: ScreenRect[] = Array.from({ length: HUD_MAX + 1 }, () => ({ x0: 0, y0: 0, x1: 0, y1: 0 }));
  const screen: DeclutterView = { view: { x0: 0, y0: 0, x1: 0, y1: 0 }, blocks: hudBlocks, nBlocks: 0 };
  let hudDirty = true;
  let hudAge = 0;
  const uiShown = () => uiRoot.style.display !== "none";
  const measureHud = () => {
    hudDirty = false;
    hudAge = 0;
    screen.nBlocks = 0;
    if (!uiShown()) return;
    for (const el of uiRoot.querySelectorAll<HTMLElement>(HUD_SELECTOR)) {
      if (screen.nBlocks >= HUD_MAX) break;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const b = hudBlocks[screen.nBlocks++]!;
      b.x0 = r.left;
      b.y0 = r.top;
      b.x1 = r.right;
      b.y1 = r.bottom;
    }
    // 摇杆不在用时的底盘（触屏）：气泡也不压在它上面（按下时底盘会浮走，那时不重量）
    if (touch && stickShown()) {
      const c = stickRest(zone);
      const b = hudBlocks[screen.nBlocks++]!;
      b.x0 = c.x - TOUCH.stickRadius;
      b.y0 = c.y - TOUCH.stickRadius;
      b.x1 = c.x + TOUCH.stickRadius;
      b.y1 = c.y + TOUCH.stickRadius;
    }
  };
  /** 面板或遮罩（进入画面、专注卡片、完成询问、"还在吗"、主页、便利贴面板）打开着：所有气泡都收起（规格没要求那时显示它们）。截图冻结、HUD 隐藏时不算。 */
  const panelOpen = () => {
    if (!uiShown()) return false;
    const s = store.get();
    return !s.entered || s.panel !== null || s.overlay !== null;
  };
  /** 把每个气泡摆到它的角色头顶（相机和角色这一帧的位置都定了之后调）。没挂气泡的角色 bubbles.place 什么都不做。 */
  const placeBubbles = () => {
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (hudDirty || ++hudAge >= HUD_REMEASURE) measureHud();
    screen.view.x0 = rect.left;
    screen.view.y0 = rect.top;
    screen.view.x1 = rect.right;
    screen.view.y1 = rect.bottom;
    const hideAll = panelOpen();
    // 专注时气泡全部收起（规格 3.1 第 4 条"其余界面全部收起"；M4 界面 critic 定稿的"专注画面只有左上一条计时条、没有气泡"）。
    // M4 时 NPC 的是贴边隐藏顺带做到的；M5 批次 B 的水平推回会让贴边的邻座气泡露出来，所以写成明确的规则。
    // 2026-11-28 起坐下保持第三人称：玩家自己的气泡也收起（左上的计时条已经写着同样的内容），第三人称的专注画面同样只有计时条
    const hideFocus = store.get().focusing;
    cullNpcBubbles();
    for (let i = 0; i < bubbleIds.length; i++) {
      const b = bubbleBoxes[i]!;
      const size = bubbles.size(bubbleIds[i]!);
      const at = size && !hideAll && !hideFocus ? bubbleAnchors[i]!(anchorAt) : null;
      b.visible = false;
      if (!at || !size) continue;
      placeBubble(at, viewProjection.elements, camera.position, rect, BUBBLE.maxDistance, bubblePlace);
      b.visible = bubblePlace.visible;
      b.x = bubblePlace.x;
      b.y = bubblePlace.y;
      b.w = size.w;
      b.h = size.h;
      b.depth = at.distanceTo(camera.position);
      at.y -= BUBBLE.lift;
      placeBubble(at, viewProjection.elements, camera.position, rect, Infinity, chinPlace);
      b.headGap = chinPlace.visible ? Math.max(0, chinPlace.y - b.y) : 0; // 尖角到头顶（declutter 规则 5：没有气泡的近处的人从头顶算起）
      at.y -= CHIN_DROP - BUBBLE.lift;
      placeBubble(at, viewProjection.elements, camera.position, rect, Infinity, chinPlace);
      b.headPx = chinPlace.visible ? Math.max(0, chinPlace.y - b.y) : 0;
    }
    declutterBubbles(bubbleBoxes, bubbleIds.length, bubbleOrder, bubbleShifts, screen);
    for (let i = 0; i < bubbleIds.length; i++) {
      const b = bubbleBoxes[i]!;
      bubblePlace.visible = b.visible && !bubbleShifts[i]!.hidden;
      bubblePlace.x = b.x;
      bubblePlace.y = bubblePlace.visible ? Math.round((b.y + bubbleShifts[i]!.dy) * 10) / 10 : 0;
      if (!bubblePlace.visible) bubblePlace.x = 0;
      bubbles.place(bubbleIds[i]!, bubblePlace, bubblePlace.visible ? Math.round(bubbleShifts[i]!.dx * 10) / 10 : 0);
    }
  };
  /** 给一个角色挂上 / 换掉 / 拿掉（null）头顶的气泡。 */
  const setBubble = (avatarId: string, text: string | null, title?: string | null, max?: number) => {
    bubbles.setBubble(avatarId, text, title, max);
    placeBubbles();
  };
  onLangChange = () => {
    npcs?.setLang(store.get().lang);
    updateNpcBubbles();
    updatePlayerBubble(); // 玩家生成的名字跟着语言换（displayName）
  };
  // 界面状态变了（面板开关、HUD 出现 / 收起）：HUD 的矩形要重量，气泡要重摆。正常运行时每帧都摆；冻结（截图）时没有帧循环，
  // 所以等 Preact 把这次变化画进 DOM 之后（下一帧开头）摆一次
  let replaceQueued = false;
  const offHud = store.subscribe(() => {
    hudDirty = true;
    if (!sim.frozen || replaceQueued) return;
    replaceQueued = true;
    requestAnimationFrame(() => {
      replaceQueued = false;
      if (sim.frozen) placeBubbles();
    });
  });
  const debugBubble = params.get("bubble");
  if (debugBubble && !refMode) bubbles.setBubble(PLAYER_ID, debugBubble);
  // 玩家自己的气泡（规格 3.2）：名字（来自存档）+ 状态行。文字只在 sync 里改（大约每秒一次），不每帧改 DOM。
  let playerBubble = "";
  const updatePlayerBubble = () => {
    if (debugBubble || refMode || sim.frozen) return;
    const lang = store.get().lang;
    const a = flow.save.activeSession;
    const max = bubbleMax(lang);
    const line = a ? focusLine(store.get().focusText, clock.now() - a.startMs, t(lang, "focusing"), max) : restLine(t(lang, "resting"));
    const name = displayName(flow.save.profile.name, lang);
    if (`${name}\n${line}` === playerBubble) return;
    playerBubble = `${name}\n${line}`;
    setBubble(PLAYER_ID, line, name, max);
  };

  // NPC 的气泡文字（和玩家同样的格式：名字 + 状态行）。只在 sync 里（约每秒一次）、NPC 换阶段时和截图冻结时改，不每帧改 DOM。
  const npcBubbleText = new Map<string, string>();
  const updateNpcBubbles = () => {
    if (!npcs) return;
    const lang = store.get().lang;
    const now = clock.now();
    const max = bubbleMax(lang);
    let changed = false;
    for (const a of npcs.actors) {
      const line = a.status === "focus" && a.focusStartMs !== null ? focusLine(a.focusText, now - a.focusStartMs, t(lang, "focusing"), max) : restLine(t(lang, "resting"));
      const key = `${a.name}\n${line}`;
      if (npcBubbleText.get(a.id) === key) continue;
      npcBubbleText.set(a.id, key);
      bubbles.setBubble(a.id, line, a.name, max);
      changed = true;
    }
    if (changed) placeBubbles();
  };

  // 界面截图机位（uiShots.ts）：一旦用过，玩法不再往 store 里写（界面停在假数据上）
  let uiShotMode = false;
  const sfxSeen = { stamp: flow.view().stampSeq, toast: flow.view().toastSeq };
  /** 专注流程 → store 和玩家的气泡。流程每次变化、每次 tick 都调。 */
  const sync = () => {
    if (uiShotMode) return;
    // 玩家贴了 / 撕了便利贴：重建墙上的贴片（一个网格；存档不可变，数组换了才是变了）
    if (wallNotes && flow.save.wallNotes !== notesShown) {
      notesShown = flow.save.wallNotes;
      wallNotes.rebuild(wallItems(flow.save, store.get().lang));
    }
    const view = flow.view();
    store.set({ ...view, nowMs: clock.now(), volatile: loaded.volatile || writer.failed, playerName: flow.save.profile.name, save: flow.save });
    // 一次性音效：盖章、番茄钟提醒（流程每出现一次就把序号加 1）
    if (view.stampSeq !== sfxSeen.stamp) {
      sfxSeen.stamp = view.stampSeq;
      audio.playSfx("stamp");
    }
    if (view.toastSeq !== sfxSeen.toast) {
      sfxSeen.toast = view.toastSeq;
      if (view.toastKey === "pomoBreak" || view.toastKey === "pomoBack") audio.playSfx("pomodoro-bell");
    }
    updatePlayerBubble();
    if (!sim.frozen) updateNpcBubbles();
  };
  const offFlow = flow.onChange(sync);
  // 设置里的画质（自动 / 高 / 中 / 低）：存档变了就交给控制器（没变什么都不做）
  const offQuality = flow.onChange(() => {
    if (flow.save.settings.quality === quality.setting) return;
    quality.setSetting(flow.save.settings.quality);
    applyQuality();
  });
  /**
   * 页面进了往返缓存（pagehide 的 persisted = true），还没由 pageshow 处理恢复：这期间不 tick。恢复时 visibilitychange(visible) 可能先于
   * pageshow 到——那时 tick 会把心跳推到"现在"（离开超过 15 s 时），pageshow 再以这个错的时刻结束这一段，离开的时间就算进了专注。
   */
  let inCache = false;
  /** 发现别的页面改过存档、正要重新加载：什么都不再写。 */
  let reloading = false;
  const tick = () => {
    if (sim.frozen || uiShotMode || inCache || reloading) return;
    // NPC 先按新的"现在"结算（钩子快进了时钟时它们先回到座位、续上保留），再让流程 tick（其中有占座到期的清理）
    npcs?.update(clock.now(), 0);
    flow.tick();
    sync();
  };
  const ticker = window.setInterval(tick, TICK_MS);
  // 关页面 / 切到后台：心跳一次并立刻写盘（规格 6.1；下次打开时 recoverOnLoad 以它补记）。切回来立刻 tick 一次（后台的定时器会被浏览器放慢）
  const onPageHide = (e: PageTransitionEvent) => {
    if (reloading) return;
    flow.flush();
    if (e.persisted) inCache = true;
  };
  const onVisibility = () => {
    lastFrameAt = null; // 回来的第一帧不算帧间隔（画质控制器也会跳过特别长的间隔，这里先挡掉）
    if (reloading) return;
    if (document.hidden) flow.flush();
    else tick(); // 还在往返缓存里（pageshow 还没到）时 tick 什么都不做
  };
  // 从往返缓存（bfcache）恢复（M4 合并前审查；规格 3.1 第 9 条"关闭页面即结束"）：离开时 pagehide 已经心跳写到了离开的那一刻，
  // 回来时以 lastSeenMs 结束这一段（endReason "close"，玩家起身）——离开的时间不算专注；先处理恢复、清掉 inCache，再 tick。
  // 离开期间别的页面写过存档（同一个标签页里又开了一次、或者别的标签页：缓存里的页面收不到 storage 事件）：磁盘上的和本页最后一次读到 / 写入的
  // 原始文本不同 → 直接重新加载（loadSave + recoverOnLoad 按磁盘上的新存档重来）。不能接着用内存里的旧存档：resumeAfterCache 一写盘，
  // 别的页面记下的东西就被整份盖掉了。兜底：FocusFlow.tick 发现两次 tick 之间隔了很久（页面被冻结过）也以 lastSeenMs 结束。
  const onPageShow = (e: PageTransitionEvent) => {
    if (!e.persisted) return;
    lastFrameAt = null;
    if (storage) {
      let disk: string | null = writer.lastText;
      try {
        disk = storage.getItem(SAVE_KEY);
      } catch {
        /* 读不了：当没变 */
      }
      if (disk !== writer.lastText) {
        reloading = true;
        writer.dispose(); // 旧的内存存档不再写回去（reload 时的 pagehide 也不写）
        location.reload();
        return;
      }
    }
    inCache = false;
    flow.resumeAfterCache();
    tick();
  };
  // 两个标签页（M4 合并前审查）：存档不会写坏，但"最后写的赢"——另一个标签页写了存档，这里提示一句（不强制，规格不要求多标签支持）。
  // storage 事件只在别的页面写的时候来（自己写的不来）；key 为 null = 别的页面 clear() 了整个存储
  const onStorage = (e: StorageEvent) => {
    if (e.key === SAVE_KEY || e.key === null) store.set({ otherTab: true });
  };
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("storage", onStorage);
  document.addEventListener("visibilitychange", onVisibility);

  const enter = () => {
    if (store.get().entered) return;
    store.set({ entered: true });
    runEnterHooks();
  };
  act = {
    onStand: () => player.stand(),
    onToggleView: () => rig.toggle(),
    onEnter: enter,
    onStart: (text) => flow.start(text),
    onSkip: () => flow.skip(),
    onRest: () => flow.rest(),
    onDone: (d) => flow.answerDone(d),
    onStillHere: () => flow.stillHere(),
    onReturn: () => {
      goal = null;
      flow.returnToSeat();
    },
    // ── M4 批次 D：主页和便利贴面板。改存档一律走 flow.replaceSave（写盘 + 通知 sync 刷新界面和气泡）──
    onOpenProfile: () => openOverlay("profile"),
    onCloseOverlay: () => closeOverlay(),
    onRename: (name) => {
      const r = setName(flow.save, name);
      if (!r.ok) return r.reason;
      flow.replaceSave(r.save);
      return null;
    },
    onLook: (spec) => {
      const next = setLook(flow.save, spec);
      flow.replaceSave(next);
      avatar.dress(next.profile.avatar); // 场景里的角色马上换（预览由界面跟着存档换）
    },
    onLang: (lang) => {
      flow.replaceSave(setLang(flow.save, lang));
      store.set({ lang }); // NPC 的名字、专注内容、预置便利贴跟着变（onLangChange）
    },
    onSettings: (patch) => flow.replaceSave(setSettings(flow.save, patch)),
    onCompleteTask: (id) => flow.replaceSave(completeTask(flow.save, id, clock.now())),
    onDeleteTask: (id) => flow.replaceSave(deleteTask(flow.save, id)),
    onPost: (text, color) => {
      const r = addWallNote(flow.save, text, color, clock.now());
      if (!r.ok) return r.reason;
      flow.replaceSave(r.save);
      audio.playSfx("note-pin");
      return null;
    },
    onDeleteNote: (id) => flow.replaceSave(deleteWallNote(flow.save, id)),
  };
  function openOverlay(which: "profile" | "wall") {
    if (store.get().overlay === which) return;
    // 正走向某个座位时打开主页：先停下（不然走到了坐下，专注卡片会叠在主页上）
    if (player.stop()) {
      seats.unclaim(PLAYER_ID);
      playerClaim = false;
    }
    goal = null;
    hover.active = false;
    store.set({ overlay: which, overlaySeq: store.get().overlaySeq + 1, profileTab: "records" });
  }
  function closeOverlay() {
    if (store.get().overlay === null) return;
    store.set({ overlay: null });
    canvas.focus({ preventScroll: true });
  }

  const eyeY = () => {
    const s = player.state;
    const seat = s.seatId ? seatById(s.seatId) : null;
    const seatedEye = (seat?.seatHeight ?? DIMS.seatHeight) + DIMS.eyeSeatOffset;
    return DIMS.eyeStand + (seatedEye - DIMS.eyeStand) * s.sit;
  };

  // 悬停拾取每 HOVER_EVERY 帧做一次，其余帧沿用上一次的结果。
  // 实测（2026-11-25，M2b Task 1，集显 Intel Arc，__pickCost，library-overview / seated-window / third-person）：
  // 改之前（Raycaster 对合并后的家具批次逐个三角面去试）一次拾取 1.75–2.06 ms；家具批次改走拾取索引（world/pick.ts：逐件包围盒粗筛 +
  // 该件自己的三角面）之后 0.12–0.20 ms（gate 里紧跟在别的检查后面量是 0.22–0.27 ms）。剩下的几乎全是 Raycaster 对外壳、建筑细部和灰盒的开销：
  // ?assets=fail（没有批次）读数相同。这个数现在有门看着：tools/gate.json 的 pickCostMaxMs = 0.5。
  // 以上都是画面中心一个点的读数，比最坏情况低约一半。Task 1b 起 __pickCost 量 16 × 9 的屏幕网格、门看最贵的一格。
  // 空闲的机器上（没有游戏在跑，总 CPU 约 1 %）：library-overview 0.15–0.24 ms、third-person 0.17–0.22 ms
  // （审查连跑 4 次 gate 是 0.20–0.24 / 0.18–0.22；复测的统计量改成"去掉最慢 1 批的均值"之后连跑 6 次是 0.15–0.23 / 0.17–0.22）。
  // 这里原来写的 0.24–0.29 / 0.29–0.37 是开着游戏量的，偏高约一半；逐次读数和量的条件在 gate.json 的 changelog。
  // HOVER_EVERY 先保持 3：等 M2b 铺满之后量过再决定要不要改回每帧。
  const HOVER_EVERY = 3;
  let hoverTick = 0;
  let hoverSeat: string | null = null;
  let hoverSpot: SpotId | null = null;
  const updateHover = () => {
    let overSeat = false;
    let taken = false;
    if (hover.active && !sim.frozen && canChooseSeat()) {
      if (hoverTick++ % HOVER_EVERY === 0) {
        const p = pickAt(hover.x, hover.y);
        hoverSeat = p?.kind === "seat" ? p.seatId : null;
        hoverSpot = p?.kind === "spot" ? p.spotId : null;
      }
      // 别人坐着、保留着或正走过去的座位：提示"有人"，没有圈、光标不变手型（点了也不入座，见 onClick）
      if (hoverSeat && !seats.canTake(hoverSeat, PLAYER_ID, clock.now())) taken = true;
      else if (hoverSeat) {
        overSeat = true;
        const at = hoverRingAnchor(seatById(hoverSeat));
        ring.position.set(at.x, HOVER_RING_Y, at.z);
      }
    } else {
      hoverTick = 0; // 指针重新进来的第一帧立刻拾取
      hoverSeat = null;
      hoverSpot = null;
    }
    ring.visible = overSeat;
    canvas.style.cursor = overSeat || hoverSpot ? "pointer" : "default";
    store.set({ hover: overSeat, hoverTaken: taken, hoverSpot });
  };

  let prevPhase: Phase = player.state.phase;
  const step = (dt: number) => {
    // 键盘方向相对相机朝向：前 = (sin yaw, cos yaw)，右 = (-cos yaw, sin yaw)
    const a = input.axis();
    const f = forward(rig.yaw);
    player.setMoveInput(f.x * a.z - Math.cos(rig.yaw) * a.x, f.z * a.z + Math.sin(rig.yaw) * a.x);
    player.update(dt);
    // 镜头跟着动作一起走：坐下 / 起身一开始就转镜头，不等动作结束。视角（第一 / 第三人称）保持玩家当前的选择。
    const phase = player.state.phase;
    if (phase !== prevPhase) {
      if (phase === "sitting") {
        // 保持当前视角（2026-11-28）：第三人称镜头转到坐着的人身后；身后贴墙或隔着邻座时偏到一侧、抬高（shots.ts 的 seatedThirdView）
        const seat = seatById(player.state.seatId!);
        rig.enterSeat(seat.yaw, seatedThirdView(seat.id, rig.dist, LAYOUT));
        audio.playSfx("sit");
      } else if (phase === "standing") {
        rig.leaveSeat();
        audio.playSfx("stand");
      }
      prevPhase = phase;
    }
    flow.observe(); // 坐下了 → 专注卡片；起身离开学习座位 → 占座（流程变化时它自己通知 sync）
    stepGoal(); // 正要去茶水台 / 分享墙
    // 点了座位又放弃了（键盘取消了寻路）：放开"前往中"
    if (playerClaim && phase !== "path") {
      playerClaim = false;
      if (phase === "free") seats.unclaim(PLAYER_ID); // 坐下的那一刻流程里的 seats.sit 已经把它变成"坐着"
    } else if (playerClaim && player.state.seatId === null) {
      // 还在走：续上"前往中"（只有 60 s，走得慢或卡住时别让它过期；标签页在后台时这一帧不跑，过期了由 onSat 拒绝叠坐）
      if (playerClaimSeat) seats.claim(playerClaimSeat, PLAYER_ID, clock.now(), PLAYER_CLAIM_MS);
    }
    if (npcs && crowd) {
      if (npcs.update(clock.now(), dt)) updateNpcBubbles();
      crowd.sync(npcs.actors, dt);
    }
    updateHover();
    const y = eyeY();
    const cam = rig.update(dt, { pos: player.state.pos, eyeY: y }, wallNav, seatNav);
    applyPose(cine.pose ?? cam.pose);
    const fov = cine.fov ?? verticalFovFor(camera.aspect);
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    crowd?.view(camera); // 画质档：按这一帧的镜头开关远处 NPC 的描边、记下谁的动画减帧
    avatar.update(player.state, y, cine.avatar ?? !cam.hideAvatar, dt);
    placeBubbles();
    store.set({ mode: rig.mode, phase });
  };

  const uiShot = (name: string, lang: Lang) => {
    if (!isUiShotName(name)) return false;
    const spec = uiShotSpec(name, lang, ++uiShotSeq);
    uiShotMode = true;
    clock.freeze(spec.state.nowMs);
    // 3D 里的占座道具：只留这张图要的
    for (const h of seats.all(clock.now())) seats.release(h.seatId);
    if (spec.reserve) {
      seats.sit(spec.reserve, PLAYER_ID, clock.now());
      seats.leave(spec.reserve, PLAYER_ID, clock.now(), PLAYER_HOLD_MS);
    }
    // 玩家穿假存档里的那一身（和主页预览一致）。第一人称机位里小人是隐藏的，换不换都一样
    if (spec.state.save) avatar.dress(spec.state.save.profile.avatar);
    window.__shot(spec.pose);
    uiRoot.style.display = "";
    store.set(spec.state);
    // 触屏：设置页的画质行写手机上冻结时的那一档和它真实的分辨率比例（桌面照旧是假数据里的 high · 100 %）
    if (touch) store.set({ qualityTier: frozenTier, renderScale: tierPixelRatio(frozenTier, window.devicePixelRatio, QUALITY) / (window.devicePixelRatio || 1) });
    // 玩家的气泡：这一张要的，或者没有（不能留着上一张的：先截中文再截英文时，英文的进入画面上挂着中文的气泡）
    setBubble(PLAYER_ID, spec.bubble?.text ?? null, spec.bubble?.title ?? null, bubbleMax(lang));
    return true;
  };
  let uiShotSeq = 0;

  window.__cine = (c) => {
    Object.assign(cine, c);
    if (c.pixelRatio !== undefined) resize();
  };
  const removeHooks = installHooks({
    renderer,
    scene,
    camera,
    canvas,
    lights,
    player,
    rig,
    avatar,
    stage,
    ring,
    outdoor,
    uiRoot,
    ref,
    refMode,
    wallNav,
    sim,
    render,
    applyPose,
    eyeY,
    pickAt,
    store,
    bubbles: { set: setBubble, place: placeBubbles, state: (id) => bubbles.state(id) },
    assets: { loaded: assetsLoaded, ids: assetIds, covered: coveredIds, graybox: grayboxIds },
    onFreeze: (name) => {
      // 冻结的截图里不放玩法驱动的气泡（名字是随机生成的）；调试气泡 ?bubble= 照旧
      if (!debugBubble && playerBubble) {
        bubbles.setBubble(PLAYER_ID, null);
        playerBubble = "";
      }
      // NPC（计划 C5）：回到开局（同一个种子 → 同样的座位、同样的"已经专注了多久"，与此刻的时间无关），每个人定在自己片段的代表帧。
      // 帧哈希因此是确定的：同一页隔 400 ms、全新的页面上跑了 1.5 s 再冻结，都是同一幅画面。avatar-pose-* 机位里 NPC 隐藏（那里只看摆好的小人）。
      if (npcs && crowd) {
        npcs.reset(clock.now());
        crowd.group.visible = !(isShotName(name) && isPoseShot(name));
        crowd.freeze(npcs.actors);
        updateNpcBubbles();
      }
      applyQuality(); // 冻结 = high（像素比、NPC 描边全画）
    },
  });
  const removeAudioHooks = installAudioHooks(audio);
  // 手机与平板（2026-11-28）：设备判断、镜头视野、限帧、安全区、摇杆的状态（端到端测试读）
  window.__device = () => ({
    touch,
    fov: camera.fov,
    hfov: (2 * Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) * 180) / Math.PI,
    aspect: camera.aspect,
    fpsCap: fpsCap(),
    capped: focusCapped(),
    insets: { ...insets },
    zone: { ...zone },
    stick: joystick.info(),
    axis: input.axis(),
    dist: rig.dist,
    bubbles: { maxShown: screen.maxShown ?? null, extraSteps: screen.extraSteps ?? null },
  });
  const removeQualityHooks = installQualityHooks({
    view: () => {
      const gl = renderer.getContext();
      return {
        setting: quality.setting,
        tier: currentTier(),
        spec: QUALITY[currentTier()],
        pixelRatio: renderer.getPixelRatio(),
        bufferWidth: gl.drawingBufferWidth,
        bufferHeight: gl.drawingBufferHeight,
        fake: qualityFake,
        forced: forcedTier,
        controller: quality.info(),
        crowd: crowd?.detailInfo() ?? null,
      };
    },
    setFake: (on) => {
      qualityFake = on;
    },
    feed: (ms, capped) => {
      const to = quality.observe(ms, capped);
      if (to) applyQuality();
      return to;
    },
    force: (tier) => {
      forcedTier = tier;
      applyQuality();
    },
  });
  const removeGameHooks = installGameHooks({
    flow,
    store,
    seats,
    props: {
      shown: () => props.shown(),
      placements: () => props.placements(),
      meshes: () => {
        let n = 0;
        props.group.traverse((o) => void (o instanceof THREE.Mesh && o.visible && n++));
        return n;
      },
    },
    load: { status: loaded.status, backupKey: loaded.backupKey, volatile: loaded.volatile },
    writeFailed: () => writer.failed,
    tick,
    perf: () => ({ renders, capped: focusCapped(), fpsCap: fpsCap(), touch }),
    npcs: () => npcs?.info().map((n, i) => ({ ...n, name: npcs.actors[i]!.name, focusText: npcs.actors[i]!.focusText, focusStartMs: npcs.actors[i]!.focusStartMs })) ?? [],
    crowd: () => crowd?.info() ?? [],
    uiShot,
    wallNotes: () => ({ count: wallNotes?.count() ?? 0, triangles: (wallNotes?.mesh.geometry.getAttribute("position")?.count ?? 0) / 3, meshes: wallNotes ? 1 : 0 }),
  });

  // ── 主循环 ──
  applyQuality(); // 按设置定档（里面会 resize 一次）
  window.addEventListener("resize", onResize);
  step(0);
  render();
  store.set({ ready: true, progress: 1 });
  if (params.get("enter") === "1" || refMode) enter();
  sync();
  let last = performance.now();
  let lastRender = -Infinity;
  /** 上一次真的渲染（没被限帧跳过）的 rAF 时刻：帧间隔 = 两次渲染之间的时间差，交给画质控制器。null = 下一帧不算（刚回到前台）。 */
  let lastFrameAt: number | null = null;
  let raf = 0;
  // 环境时间：只在未冻结时累计；__shot 把环境冻结在 STILL_T（见 hooks.ts），所以冻结后这里不能再动云
  let envTime = 0;
  /**
   * 省电（规格 10）：入座专注、设置为 30 fps 时限帧。截图 / gate 冻结后不限（它们自己调 render）。
   * 2026-11-28：另有整体的帧率上限（设置里的"画面帧率"，存档 settings.fps；没设过 = 跟着设备：触屏 30、桌面 60 即不限）。同一套限帧。
   */
  const fpsCap = (): 30 | 60 => flow.save.settings.fps ?? (touch ? 30 : 60);
  const focusCapped = () => !sim.frozen && ((flow.focusing && flow.save.settings.focusFps === 30) || fpsCap() === 30);
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    // 标签页隐藏：不渲染（浏览器通常也不再调 rAF）。计时按时间戳，不受影响
    if (document.hidden) {
      last = now;
      return;
    }
    const capped = focusCapped();
    if (capped && now - lastRender < FOCUS_FRAME_MS) return;
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    lastRender = now;
    // 画质：真实的帧间隔（限帧时按 30 fps 的目标判断，不把限帧当卡顿）。冻结时不判断（固定 high）
    if (lastFrameAt !== null && !sim.frozen && !qualityFake && quality.observe(now - lastFrameAt, capped)) applyQuality();
    lastFrameAt = now;
    if (!sim.frozen) {
      step(dt);
      envTime += dt;
      outdoor.update(envTime);
    }
    updateStick();
    render();
  };
  raf = requestAnimationFrame(frame);

  return {
    dispose() {
      cancelAnimationFrame(raf);
      window.clearInterval(ticker);
      flow.flush();
      writer.dispose();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onEscape);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisibility);
      input.dispose();
      joystick.dispose();
      stickRoot.remove();
      vv?.removeEventListener("resize", onVisualViewport);
      vv?.removeEventListener("scroll", onVisualViewport);
      delete window.__device;
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      unmountUi(uiRoot);
      bubbles.dispose();
      bubbleRoot.remove();
      removeHooks();
      delete (window as unknown as Record<string, unknown>).__cine;
      removeGameHooks();
      removeAudioHooks();
      removeQualityHooks();
      delete window.__webgl;
      offQuality();
      offAudioEnter();
      offAudioVolumes();
      audio.dispose();
      offLang();
      offHud();
      offFlow();
      offSeats();
      renderer.dispose();
    },
  };
}

/** 启动失败时在页面上给一句人话（用 textContent，不拼 HTML）。 */
function showBootFailure(): void {
  const root = document.getElementById("ui");
  if (!root) return;
  unmountUi(root);
  root.style.display = "";
  root.textContent = t(detectLang(navigator.language), "bootFailed");
  root.classList.add("boot-failed");
}

/** 失败时让页面报错（工具靠 pageerror 发现启动失败），所以重新抛出；unhandledrejection 同样会被 Playwright 的 pageerror 收到。 */
function fail(e: unknown): never {
  rejectReady(e);
  showBootFailure();
  throw e;
}

const lineup = new URLSearchParams(location.search).get("lineup") === "1";
if (lineup) {
  bootLineup(document.getElementById("scene") as HTMLCanvasElement).then(resolveReady, fail);
} else {
  boot().then((app) => {
    import.meta.hot?.dispose(() => app.dispose());
    resolveReady();
  }, fail);
}
