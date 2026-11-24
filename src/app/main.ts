import * as THREE from "three";
import { DIMS, LAYOUT, forward, seatById } from "../layout";
import { buildNav } from "../nav/nav";
import { PlayerController, type Phase } from "../player/controller";
import { CameraRig, type CamMode } from "../camera/rig";
import { type Pose } from "../camera/math";
import { Input } from "../input/input";
import { createBackdrop } from "../env/backdrop";
import { createLights, type LightName } from "../env/lights";
import { createRenderer } from "../env/renderer";
import { sunDir } from "../env/sun";
import { buildGraybox, createHoverRing } from "../world/graybox";
import { Picker } from "../world/picking";
import { buildRefScene } from "../world/refscene";
import { buildShell } from "../world/shell";
import { createPlaceholderAvatar } from "../avatar/placeholder";
import { detectLang } from "../i18n/strings";
import { mountUi } from "../ui/mount";
import { refPlacement, sphereProbes } from "./probes";
import { isShotName, shotPose } from "./shots";
import { createStore, type UiState } from "./store";

type Sample = { r: number; g: number; b: number; luma: number; sd: number; onScreen: boolean };
type Point = [number, number, number];

declare global {
  interface Window {
    /** 启动完成（第一帧已渲染）后 resolve；启动抛错则 reject。 */
    __ready: Promise<void>;
    /** 切到命名机位并冻结模拟。返回 false 表示机位名无效。 */
    __shot(name: string): boolean;
    /** 在当前机位渲染一帧，读取各世界点投影处半径 radius 像素圆盘内的平均颜色。 */
    __measure(points: Record<string, Point>, radius?: number): Record<string, Sample>;
    __frameStats(): { mean: number; pctOver253: number; pctUnder40: number };
    __info(): { calls: number; triangles: number };
    __state(): { phase: Phase; seatId: string | null; mode: CamMode; x: number; z: number };
    __setLight(name: LightName, k: number): void;
    /** 仅 ?ref=1：灯光探针的世界坐标（球面探针按参考相机位置计算）。 */
    __refProbes(): Record<string, Point>;
    /** 座位（椅面中心）在页面上的坐标（CSS 像素），给端到端测试点击用。 */
    __seatScreen(seatId: string): { x: number; y: number };
    /** 页面坐标处会拾取到什么："seat:<id>" / "floor" / "none"。 */
    __pickAt(x: number, y: number): string;
  }
}

let resolveReady!: () => void;
let rejectReady!: (e: unknown) => void;
window.__ready = new Promise<void>((res, rej) => {
  resolveReady = res;
  rejectReady = rej;
});

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** 这些座位挂在占位家具的"体积"里：悬停圈放在入座接近点，否则会埋进占位盒。 */
const RING_AT_APPROACH = new Set(["sofaA", "sofaB", "bean", "lounger"]);

function boot(): void {
  const params = new URLSearchParams(location.search);
  const refMode = params.get("ref") === "1";
  const canvas = document.getElementById("scene") as HTMLCanvasElement;
  const uiRoot = document.getElementById("ui") as HTMLElement;

  // ── 环境层 ──
  const renderer = createRenderer(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.05, 600);
  createBackdrop(scene);
  const xs = LAYOUT.rooms.flatMap((r) => [r.rect.x0, r.rect.x1]);
  const zs = LAYOUT.rooms.flatMap((r) => [r.rect.z0, r.rect.z1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const lights = createLights(scene, { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, half: Math.max(x1 - x0, z1 - z0) / 2 + 3 });

  // ── 内容层 ──
  const shell = buildShell(LAYOUT);
  scene.add(shell.group);
  const ref = refPlacement(LAYOUT);
  const graybox = refMode ? null : buildGraybox(LAYOUT);
  if (graybox) scene.add(graybox);
  if (refMode) scene.add(buildRefScene(ref));
  const avatar = createPlaceholderAvatar();
  if (!refMode) scene.add(avatar.group);
  const ring = createHoverRing();
  scene.add(ring);
  renderer.shadowMap.needsUpdate = true; // 静态场景：阴影只算这一次（整个静态场景都加完之后）

  // ── 应用层 ──
  const nav = buildNav(LAYOUT);
  const wallNav = buildNav(LAYOUT, { radius: 0.2, wallsOnly: true });
  const player = new PlayerController(nav, LAYOUT);
  const rig = new CameraRig();
  rig.yaw = LAYOUT.spawn.yaw;
  const store = createStore<UiState>({ lang: detectLang(navigator.language), mode: rig.mode, phase: "free", hover: false });
  const input = new Input(window, canvas);
  const picker = new Picker(camera, {
    floors: shell.floors,
    walls: [shell.walls, shell.ceilings],
    furniture: graybox ? [graybox] : [],
    seats: refMode ? [] : LAYOUT.seats,
  });
  let frozen = false;

  const applyPose = (pose: Pose) => {
    camera.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
    camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
    camera.updateMatrixWorld(true);
  };
  const render = () => {
    renderer.info.reset();
    renderer.render(scene, camera);
  };
  const resize = () => {
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  };
  const toNdc = (clientX: number, clientY: number) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((clientX - r.left) / r.width) * 2 - 1, y: -((clientY - r.top) / r.height) * 2 + 1 };
  };
  const pickAt = (clientX: number, clientY: number) => {
    const n = toNdc(clientX, clientY);
    return picker.pick(n.x, n.y);
  };
  const canChooseSeat = () => player.state.phase === "free" || player.state.phase === "path";

  input.onClick = (x, y) => {
    if (frozen) return;
    const p = pickAt(x, y);
    if (!p) return;
    if (p.kind === "seat") player.sitAt(p.seatId);
    else player.walkTo(p.point);
  };
  input.onHover = (x, y) => {
    if (frozen) return;
    const p = pickAt(x, y);
    const overSeat = p?.kind === "seat" && canChooseSeat();
    ring.visible = overSeat;
    if (overSeat && p?.kind === "seat") {
      const s = seatById(p.seatId);
      const at = RING_AT_APPROACH.has(s.group) ? s.approach : s.pos;
      ring.position.set(at.x, 0.02, at.z);
    }
    canvas.style.cursor = overSeat ? "pointer" : "default";
    store.set({ hover: overSeat });
  };
  input.onHoverEnd = () => {
    ring.visible = false;
    canvas.style.cursor = "default";
    store.set({ hover: false });
  };
  input.onDrag = (dx, dy) => {
    if (!frozen) rig.drag(dx, dy);
  };
  input.onWheel = (delta) => {
    if (!frozen) rig.zoom(delta);
  };
  input.onKey = (code) => {
    if (code === "KeyV" && !frozen) rig.toggle();
  };

  mountUi(uiRoot, store, { onStand: () => player.stand(), onToggleView: () => rig.toggle() });
  if (refMode) uiRoot.style.display = "none";

  const eyeY = () => {
    const s = player.state;
    const seat = s.seatId ? seatById(s.seatId) : null;
    const seatedEye = (seat?.seatHeight ?? DIMS.seatHeight) + DIMS.eyeSeatOffset;
    return DIMS.eyeStand + (seatedEye - DIMS.eyeStand) * s.sit;
  };

  const step = (dt: number) => {
    // 键盘方向相对相机朝向：前 = (sin yaw, cos yaw)，右 = (-cos yaw, sin yaw)
    const a = input.axis();
    const f = forward(rig.yaw);
    player.setMoveInput(f.x * a.z - Math.cos(rig.yaw) * a.x, f.z * a.z + Math.sin(rig.yaw) * a.x);
    for (const ev of player.update(dt)) {
      if (ev.type === "sat") rig.enterSeat(seatById(ev.seatId).yaw);
      if (ev.type === "stood") rig.leaveSeat();
    }
    if (!canChooseSeat()) ring.visible = false;
    const y = eyeY();
    const cam = rig.update(dt, { pos: player.state.pos, eyeY: y }, wallNav);
    applyPose(cam.pose);
    avatar.update(player.state, y, !cam.hideAvatar);
    store.set({ mode: rig.mode, phase: player.state.phase });
  };

  // ── 测量钩子 ──
  const readFrame = () => {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const buf = new Uint8Array(w * h * 4);
    render();
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf); // 必须紧跟 render，同一个任务内缓冲区还在
    return { buf, w, h };
  };

  window.__shot = (name) => {
    const pose = name === "ref" && refMode ? ref.camera : isShotName(name) ? shotPose(name, LAYOUT, wallNav) : null;
    if (!pose) return false;
    frozen = true;
    uiRoot.style.display = "none";
    ring.visible = false;
    avatar.update(player.state, eyeY(), true);
    applyPose(pose);
    render();
    return true;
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
  window.__frameStats = () => {
    const { buf, w, h } = readFrame();
    let sum = 0;
    let over = 0;
    let under = 0;
    for (let i = 0; i < buf.length; i += 4) {
      const l = luma(buf[i]!, buf[i + 1]!, buf[i + 2]!);
      sum += l;
      if (l >= 253) over++;
      if (l < 40) under++;
    }
    const n = w * h;
    return { mean: sum / n, pctOver253: (over / n) * 100, pctUnder40: (under / n) * 100 };
  };
  window.__info = () => {
    render();
    return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
  };
  window.__state = () => ({
    phase: player.state.phase,
    seatId: player.state.seatId,
    mode: rig.mode,
    x: player.state.pos.x,
    z: player.state.pos.z,
  });
  window.__setLight = (name, k) => lights.scale(name, k);
  window.__refProbes = () => {
    // 球面探针只对参考相机有意义：用参考相机位置，而不是当前相机。
    const sp = sphereProbes(ref.sphere.center, ref.sphere.radius, ref.camera.pos, sunDir());
    const all = { ...ref.probes, ...sp };
    return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, [v.x, v.y, v.z] as Point]));
  };
  window.__seatScreen = (seatId) => {
    const s = seatById(seatId);
    const v = new THREE.Vector3(s.pos.x, s.seatHeight, s.pos.z).project(camera);
    const r = canvas.getBoundingClientRect();
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
  };
  window.__pickAt = (x, y) => {
    const p = pickAt(x, y);
    return !p ? "none" : p.kind === "seat" ? `seat:${p.seatId}` : "floor";
  };

  // ── 主循环 ──
  resize();
  window.addEventListener("resize", resize);
  step(0);
  render();
  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (!frozen) step(dt);
    render();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

try {
  boot();
  resolveReady();
} catch (e) {
  rejectReady(e);
  throw e;
}
