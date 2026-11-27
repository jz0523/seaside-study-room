import { DIMS, LAYOUT, forward, seatById } from "../layout";
import { buildNav } from "../nav/nav";
import { PlayerController, type Phase } from "../player/controller";
import { CameraRig } from "../camera/rig";
import { type Pose } from "../camera/math";
import { Input } from "../input/input";
import { HOVER_RING_Y, hoverRingAnchor } from "../world/hover";
import { Picker, seatFurnitureIds } from "../world/picking";
import { createSeatProps } from "../world/seatProps";
import { detectLang, t, type Lang } from "../i18n/strings";
import { mountUi, unmountUi } from "../ui/mount";
import { type UiActions } from "../ui/App";
import { installHooks, type Sim } from "./hooks";
import { installGameHooks } from "./gameHooks";
import { pixelRatio } from "../env/renderer";
import { setPaint } from "../env/cel";
import { setOutlineAspect } from "../env/outline";
import { buildScene, type LoadKind } from "./scene";
import { bootLineup } from "./lineup";
import * as THREE from "three";
import { isClipName } from "../avatar/clips";
import { parseLook } from "../avatar/looks";
import { BUBBLE, focusLine, placeBubble, restLine } from "../ui/bubble";
import { mountBubbles } from "../ui/Bubbles";
import { createStore, type UiState } from "./store";
import { clock } from "./clock";
import { runEnterHooks } from "./enter";
import { FocusFlow, PLAYER_ID, type FlowView } from "./focus";
import { createSeatTable, PLAYER_HOLD_MS } from "../actors/seats";
import { localCalendar } from "../game/calendar";
import { createSaveWriter, loadSave, type StorageLike } from "../game/save";
import { recoverOnLoad } from "../game/timer";
import { isUiShotName, uiShotSpec } from "./uiShots";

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
  const writer = createSaveWriter(storage);
  const recovered = recoverOnLoad(loaded.save, cal); // loadSave 不补记：必须在这里调
  if (recovered.save !== loaded.save) writer.save(recovered.save);
  const save0 = recovered.save;

  // ── 界面先挂上：加载期间显示进入画面和进度条 ──
  const store = createStore<UiState>({
    lang: save0.profile.lang ?? detectLang(navigator.language),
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
    ...EMPTY_VIEW,
  });
  const offLang = (() => {
    document.documentElement.lang = store.get().lang;
    let lang = store.get().lang;
    return store.subscribe((s) => {
      if (s.lang !== lang) {
        lang = s.lang;
        document.documentElement.lang = lang;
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
  };
  mountUi(uiRoot, store, actions);
  if (refMode) uiRoot.style.display = "none";

  // ?assets=fail：强制家具和小人加载失败；?avatar=fail：只有小人失败——只供降级路径的端到端测试。?pose=<片段名>：玩家的小人原地循环播这个片段（调试 / 截图）
  // ?look=<发型>.<发色>.<肤色>.<上衣>.<裤子>[.<配饰首字母>]：玩家的外观（调试；不给就用存档里的）。?bubble=<文字>：给玩家头顶挂一个固定的气泡（调试；这时玩法不再改玩家的气泡）
  const pose = params.get("pose");
  const progress: Record<LoadKind, number> = { furniture: 0, avatar: 0 };
  const { renderer, scene, camera, lights, shell, architecture, graybox, avatar, stage, ring, ref, outdoor, batch, assetsLoaded, library, assetIds, coveredIds, grayboxIds } = await buildScene(canvas, {
    refMode,
    forceAssetFail: params.get("assets") === "fail",
    forceAvatarFail: params.get("avatar") === "fail",
    avatarPose: pose && isClipName(pose) ? pose : null,
    avatarSpec: params.get("look") ? parseLook(params.get("look")) : save0.profile.avatar,
    onProgress: (kind, f) => {
      progress[kind] = Math.max(progress[kind], f);
      store.set({ progress: (progress.furniture + progress.avatar) / 2 });
    },
  });

  // ── 应用层 ──
  const nav = buildNav(LAYOUT);
  const wallNav = buildNav(LAYOUT, { radius: 0.2, wallsOnly: true });
  const player = new PlayerController(nav, LAYOUT);
  const rig = new CameraRig();
  rig.yaw = LAYOUT.spawn.yaw;
  store.set({ mode: rig.mode });
  const isStudy = (id: string) => seatById(id).kind === "study";
  const seats = createSeatTable(isStudy);
  const flow = new FocusFlow(save0, { now: clock.now, cal, player, seats, isStudy, writer });
  // 占座道具：保留着的学习座位面前摆本子和杯子（一个单独的小批次；家具没加载时不摆）
  const props = createSeatProps(library, LAYOUT);
  scene.add(props.group);
  const offSeats = seats.subscribe(() => props.show(seats.all(clock.now()).filter((h) => h.state === "reserved").map((h) => h.seatId)));

  const input = new Input(window, canvas);
  input.blocked = () => !store.get().entered || store.get().panel !== null;
  const picker = new Picker(camera, {
    floors: shell.floors,
    walls: [...shell.walls, shell.ceilings, ...architecture],
    // 家具目标：剩下的灰盒交给 Raycaster；真模型（批次）走拾取索引，批次网格和描边外壳都不进 Raycaster
    furniture: graybox ? [graybox] : [],
    batch: batch?.pick ?? null,
    seatFurniture: seatFurnitureIds(LAYOUT),
    seats: refMode ? [] : LAYOUT.seats,
  });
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
  const resize = () => {
    renderer.setPixelRatio(pixelRatio()); // 窗口拖到另一块屏幕时 devicePixelRatio 会变
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    setOutlineAspect(camera.aspect); // 描边宽度按画面高度定义，只需要宽高比
    rect = canvas.getBoundingClientRect();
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
  input.onClick = (x, y) => {
    if (sim.frozen || input.blocked()) return;
    const p = pickAt(x, y);
    if (!p) return;
    // 别人坐着或保留着的座位不能坐（批次 C 的 NPC 往同一张座位表里登记）
    if (p.kind === "seat") {
      if (seats.canTake(p.seatId, PLAYER_ID, clock.now())) player.sitAt(p.seatId);
    } else player.walkTo(p.point);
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
  // Esc 关最上层的面板（卡片 = 跳过，完成询问 = 还没，"还在吗" = 还在）；文本框里按 Esc 也算
  const onEscape = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || sim.frozen || !store.get().entered) return;
    if (flow.escape()) e.preventDefault();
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
  const viewProjection = new THREE.Matrix4();
  /** 把每个气泡摆到它的角色头顶（相机和角色这一帧的位置都定了之后调）。 */
  const placeBubbles = () => {
    const ids = bubbles.ids();
    if (ids.length === 0) return;
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    for (const id of ids) {
      const at = anchors.get(id)?.(anchorAt) ?? null;
      bubbles.place(id, at ? placeBubble(at, viewProjection.elements, camera.position, rect) : { visible: false, x: 0, y: 0 });
    }
  };
  /** 给一个角色挂上 / 换掉 / 拿掉（null）头顶的气泡。 */
  const setBubble = (avatarId: string, text: string | null, title?: string | null) => {
    bubbles.setBubble(avatarId, text, title);
    placeBubbles();
  };
  const debugBubble = params.get("bubble");
  if (debugBubble && !refMode) bubbles.setBubble(PLAYER_ID, debugBubble);
  // 玩家自己的气泡（规格 3.2）：名字（来自存档）+ 状态行。文字只在 sync 里改（大约每秒一次），不每帧改 DOM。
  let playerBubble = "";
  const updatePlayerBubble = () => {
    if (debugBubble || refMode || sim.frozen) return;
    const lang = store.get().lang;
    const a = flow.save.activeSession;
    const line = a ? focusLine(store.get().focusText, clock.now() - a.startMs, t(lang, "focusing")) : restLine(t(lang, "resting"));
    const name = flow.save.profile.name;
    if (`${name}\n${line}` === playerBubble) return;
    playerBubble = `${name}\n${line}`;
    setBubble(PLAYER_ID, line, name);
  };

  // 界面截图机位（uiShots.ts）：一旦用过，玩法不再往 store 里写（界面停在假数据上）
  let uiShotMode = false;
  /** 专注流程 → store 和玩家的气泡。流程每次变化、每次 tick 都调。 */
  const sync = () => {
    if (uiShotMode) return;
    store.set({ ...flow.view(), nowMs: clock.now(), volatile: loaded.volatile || writer.failed, playerName: flow.save.profile.name });
    updatePlayerBubble();
  };
  const offFlow = flow.onChange(sync);
  const tick = () => {
    if (sim.frozen || uiShotMode) return;
    flow.tick();
    sync();
  };
  const ticker = window.setInterval(tick, TICK_MS);
  // 关页面 / 切到后台：心跳一次并立刻写盘（规格 6.1；下次打开时 recoverOnLoad 以它补记）。切回来立刻 tick 一次（后台的定时器会被浏览器放慢）
  const onPageHide = () => flow.flush();
  const onVisibility = () => {
    if (document.hidden) flow.flush();
    else tick();
  };
  window.addEventListener("pagehide", onPageHide);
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
    onReturn: () => flow.returnToSeat(),
  };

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
  const updateHover = () => {
    let overSeat = false;
    if (hover.active && !sim.frozen && canChooseSeat()) {
      if (hoverTick++ % HOVER_EVERY === 0) {
        const p = pickAt(hover.x, hover.y);
        hoverSeat = p?.kind === "seat" ? p.seatId : null;
      }
      if (hoverSeat) {
        overSeat = true;
        const at = hoverRingAnchor(seatById(hoverSeat));
        ring.position.set(at.x, HOVER_RING_Y, at.z);
      }
    } else {
      hoverTick = 0; // 指针重新进来的第一帧立刻拾取
      hoverSeat = null;
    }
    ring.visible = overSeat;
    canvas.style.cursor = overSeat ? "pointer" : "default";
    store.set({ hover: overSeat });
  };

  let prevPhase: Phase = player.state.phase;
  const step = (dt: number) => {
    // 键盘方向相对相机朝向：前 = (sin yaw, cos yaw)，右 = (-cos yaw, sin yaw)
    const a = input.axis();
    const f = forward(rig.yaw);
    player.setMoveInput(f.x * a.z - Math.cos(rig.yaw) * a.x, f.z * a.z + Math.sin(rig.yaw) * a.x);
    player.update(dt);
    // 镜头跟着动作一起走：坐下 / 起身一开始就切视角，不等动作结束。
    const phase = player.state.phase;
    if (phase !== prevPhase) {
      if (phase === "sitting") rig.enterSeat(seatById(player.state.seatId!).yaw);
      else if (phase === "standing") rig.leaveSeat();
      prevPhase = phase;
    }
    flow.observe(); // 坐下了 → 专注卡片；起身离开学习座位 → 占座（流程变化时它自己通知 sync）
    updateHover();
    const y = eyeY();
    const cam = rig.update(dt, { pos: player.state.pos, eyeY: y }, wallNav);
    applyPose(cam.pose);
    avatar.update(player.state, y, !cam.hideAvatar, dt);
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
    window.__shot(spec.pose);
    uiRoot.style.display = "";
    store.set(spec.state);
    if (spec.bubble) setBubble(PLAYER_ID, spec.bubble.text, spec.bubble.title);
    return true;
  };
  let uiShotSeq = 0;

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
    onFreeze: () => {
      // 冻结的截图里不放玩法驱动的气泡（名字是随机生成的）；调试气泡 ?bubble= 照旧
      if (!debugBubble && playerBubble) {
        bubbles.setBubble(PLAYER_ID, null);
        playerBubble = "";
      }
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
    perf: () => ({ renders, capped: focusCapped() }),
    uiShot,
  });

  // ── 主循环 ──
  resize();
  window.addEventListener("resize", resize);
  step(0);
  render();
  store.set({ ready: true, progress: 1 });
  if (params.get("enter") === "1" || refMode) enter();
  sync();
  let last = performance.now();
  let lastRender = -Infinity;
  let raf = 0;
  // 环境时间：只在未冻结时累计；__shot 把环境冻结在 STILL_T（见 hooks.ts），所以冻结后这里不能再动云
  let envTime = 0;
  /** 省电（规格 10）：入座专注、设置为 30 fps 时限帧。截图 / gate 冻结后不限（它们自己调 render）。 */
  const focusCapped = () => !sim.frozen && flow.focusing && flow.save.settings.focusFps === 30;
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    // 标签页隐藏：不渲染（浏览器通常也不再调 rAF）。计时按时间戳，不受影响
    if (document.hidden) {
      last = now;
      return;
    }
    if (focusCapped() && now - lastRender < FOCUS_FRAME_MS) return;
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    lastRender = now;
    if (!sim.frozen) {
      step(dt);
      envTime += dt;
      outdoor.update(envTime);
    }
    render();
  };
  raf = requestAnimationFrame(frame);

  return {
    dispose() {
      cancelAnimationFrame(raf);
      window.clearInterval(ticker);
      flow.flush();
      writer.dispose();
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", onEscape);
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
      input.dispose();
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      unmountUi(uiRoot);
      bubbles.dispose();
      bubbleRoot.remove();
      removeHooks();
      removeGameHooks();
      offLang();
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
