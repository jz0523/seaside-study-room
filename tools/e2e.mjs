// 用法：npm run e2e（会先构建）
// 用真实的键盘和鼠标走一遍整个玩法循环：走路 → 拖拽转镜头 → 悬停 → 点座位入座 → 切视角 → 起身 → 点地面走 → 点墙。
// 钩子只用来读状态和找屏幕坐标（__world / __project / __pickAt / __pickPoint / __seatScreen / __uiText）；所有动作都是真实输入。
// 脚本不写死任何布局：出生点、座位、站位点都从 __world() 读，座位在运行时挑第一个从当前视角点得到的。任何一条不过，退出码为 1。
// 窗边座位（group "win"，M2a 起是真模型）另有专门的一步：必须有一把点得中、坐得下，正常页和降级页（?assets=fail）各跑一遍。
import fs from "node:fs";
import path from "node:path";
import { ROOT, openPage, serveDist, withPage } from "./lib/harness.mjs";

setTimeout(() => {
  console.error("tool timed out after 120 s");
  process.exit(2);
}, 120_000).unref();

const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};
const note = (msg) => console.log("  skip " + msg);
const f2 = (n) => n.toFixed(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b)); // 包含 wrap 的角度差 a − b
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const dedupe = (xs) => xs.filter((x, i) => i === 0 || x !== xs[i - 1]);
const W = 1280;
const H = 720;
const DRAG_RAD_PER_PX = 0.005; // src/camera/rig.ts 的 DRAG
// 悬停拾取每 HOVER_EVERY = 3 帧做一次（src/app/main.ts）：鼠标停下后等 6 帧，其间至少完整拾取过两次，光标 / 提示必然已经更新。
// 按帧数等而不是按毫秒等：这台机器的独显上 GPU 进程的 Present 偶尔一卡 490 ms（见 lib/harness.mjs），200 ms 的墙钟窗口里可能一帧都没跑。
const HOVER_FRAMES = 6;

class Abort extends Error {}

let pageErrors = null; // withPage 回调里拿到的 errors 数组：脚本自己抛错时也要把页面的报错打出来
let shotN = 0;

// ───────────────────────── 共享上下文与小工具 ─────────────────────────

function makeContext(page, world) {
  const c = { page, world, tl: [], chosenSeat: null, t0: Date.now() };
  c.standBtn = page.locator('[data-testid="stand"]');
  c.viewBtn = page.locator('[data-testid="view"]');

  // 读状态，同时记入当前步骤的时间线（失败时打印）。
  c.state = async () => {
    const s = await page.evaluate(() => window.__state());
    c.tl.push({ t: Date.now() - c.t0, phase: s.phase, mode: s.mode, x: s.x, z: s.z });
    if (c.tl.length > 600) c.tl.shift();
    return s;
  };
  c.pickAt = (x, y) => page.evaluate(([a, b]) => window.__pickAt(a, b), [x, y]);
  c.pickPoint = (x, y) => page.evaluate(([a, b]) => window.__pickPoint(a, b), [x, y]);
  c.seatScreen = (id) => page.evaluate((i) => window.__seatScreen(i), id);
  c.project = (p) => page.evaluate((q) => window.__project(q), p);
  c.uiText = (k) => page.evaluate((key) => window.__uiText(key), k);
  // 点在画面内，并且最上层元素就是画布（没被 HUD 盖住）：真实点击才会落到场景上。
  c.reachable = (x, y) =>
    page.evaluate(([a, b]) => a > 5 && b > 5 && a < innerWidth - 5 && b < innerHeight - 5 && document.elementFromPoint(a, b)?.id === "scene", [x, y]);
  c.hintText = () => page.evaluate(() => document.querySelector('[data-testid="hint"]')?.textContent ?? null);
  c.cursor = () => page.evaluate(() => getComputedStyle(document.getElementById("scene")).cursor);
  // 等主循环跑完 n 帧：这里注册的 rAF 回调排在主循环那一帧的回调之后，所以返回时那 n 帧的 step / store 更新 / Preact 重渲染都已经完成。
  c.frames = (n) =>
    page.evaluate(
      (k) =>
        new Promise((done) => {
          const tick = () => (--k <= 0 ? done() : requestAnimationFrame(tick));
          requestAnimationFrame(tick);
        }),
      n,
    );

  c.hold = async (key, ms) => {
    await page.keyboard.down(key);
    await page.waitForTimeout(ms);
    await page.keyboard.up(key);
  };
  // 按住 key，直到位移在 vec 方向上的投影超过 thr，最多 2 s；松开后返回测得的投影（m）。
  c.holdUntilMoved = async (key, vecOf, thr) => {
    const s0 = await c.state();
    const v = vecOf(s0.camYaw);
    const t = Date.now();
    let proj = 0;
    await page.keyboard.down(key);
    try {
      while (proj <= thr && Date.now() - t < 2000) {
        await sleep(20);
        const s = await c.state();
        proj = (s.x - s0.x) * v.x + (s.z - s0.z) * v.z;
      }
    } finally {
      await page.keyboard.up(key);
    }
    return { proj, from: s0 };
  };
  // 每 stepMs 取一次状态（含 HUD 提示是否存在）直到 pred 成立；t 从 t0 起算。
  c.sampleUntil = async (pred, { stepMs = 100, limitMs = 30000, t0 = Date.now() } = {}) => {
    const samples = [];
    for (;;) {
      const t = Date.now() - t0;
      const s = await page.evaluate(() => ({ ...window.__state(), hint: !!document.querySelector('[data-testid="hint"]') }));
      samples.push({ ...s, t });
      c.tl.push({ t: Date.now() - c.t0, phase: s.phase, mode: s.mode, x: s.x, z: s.z });
      if (pred(samples.at(-1))) return samples;
      if (t > limitMs) throw new Error(`timed out after ${limitMs} ms; last state ${JSON.stringify(s)}`);
      await sleep(stepMs);
    }
  };
  // 逐帧记录阶段、镜头模式和 HUD 提示：在页面里挂一个每帧一次的记录器（rAF 回调排在主循环那一帧之后，那一帧的 store 更新和 Preact 重渲染的微任务已经跑完），
  // 每帧同时读玩家的实时阶段、镜头模式和 DOM 里有没有提示——三者是同一帧的快照，不会错位。
  // 为什么不在 sampleUntil 里读：它的取样是 Node 侧每 50–100 ms 一次 evaluate，会插在"点击事件改了玩家阶段"和"下一帧更新 store / DOM"之间；
  // 这台机器上单帧偶尔会卡 200–500 ms（实测点座位后的帧间隔出现过 280 / 360 / 480 ms），这段时间里实时阶段是 path 而 DOM 还是点击前的提示，
  // 于是"走路时没有提示"偶发地读到 1 个样本（原来靠 t > 200 的豁免压住，卡帧一长就压不住）。
  c.watchHint = () =>
    page.evaluate(() => {
      const log = [];
      let on = true;
      const tick = () => {
        if (!on) return;
        const st = window.__state();
        log.push({ phase: st.phase, mode: st.mode, hint: !!document.querySelector('[data-testid="hint"]') });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      window.__hintWatch = () => {
        on = false;
        return log;
      };
    });
  c.stopHintWatch = () => page.evaluate(() => window.__hintWatch());
  // 真实的鼠标拖拽（按下、分段移动、抬起）。
  c.drag = async (x1, y1, x2, y2) => {
    await page.mouse.move(x1, y1);
    await page.mouse.down();
    await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 4 });
    await page.mouse.move(x2, y2, { steps: 4 });
    await page.mouse.up();
  };
  // 转镜头：在屏幕中部横向拖 px 像素，然后等镜头稳定。
  c.rotate = async (px) => {
    await c.drag(500, 360, 500 + px, 360);
    await page.waitForTimeout(300);
  };
  // 在候选网格里找第一个拾取结果为 kind、且真实点击能落到画布上的屏幕点。
  c.findPick = async (kind, ys, xs) => {
    for (const y of ys) for (const x of xs) if ((await c.pickAt(x, y)) === kind && (await c.reachable(x, y))) return [x, y];
    return null;
  };
  // 第一个从当前视角点得到的座位（可限定类型、排除某座位）。
  c.clickableSeat = async ({ kind, exclude } = {}) => {
    for (const s of world.seats) {
      if ((kind && s.kind !== kind) || s.id === exclude) continue;
      const p = await c.seatScreen(s.id);
      if (!(await c.reachable(p.x, p.y))) continue;
      if ((await c.pickAt(p.x, p.y)) === `seat:${s.id}`) return s;
    }
    return null;
  };
  // 找不到就用真实拖拽转镜头（最多约一整圈）再找。
  c.withRotation = async (find, what) => {
    for (let i = 0; i < 9; i++) {
      const r = await find();
      if (r) return r;
      await c.rotate(150);
    }
    const r = await find();
    if (r) return r;
    throw new Abort(what);
  };
  return c;
}

async function diagnose(c, name) {
  const n = ++shotN;
  const file = path.join(ROOT, "shots", `e2e-fail-${n}.png`);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await c.page.screenshot({ path: file });
    console.log(`  info [${name}] screenshot: ${file}`);
  } catch (e) {
    console.log(`  info [${name}] screenshot failed: ${String(e?.message ?? e).split("\n")[0]}`);
  }
  const tail = c.tl.slice(-25);
  console.log(`  info [${name}] last ${tail.length} samples (ms, phase, mode, x, z):`);
  for (const s of tail) console.log(`         ${String(s.t).padStart(6)}  ${s.phase.padEnd(8)} ${s.mode.padEnd(5)} ${f2(s.x)} ${f2(s.z)}`);
}

async function runStep(c, name, fn) {
  const before = fails.length;
  c.tl = [];
  let err = null;
  console.log(`\n${name}`);
  try {
    await fn(c);
  } catch (e) {
    err = e;
    check(false, `${name} aborted: ${String(e?.message ?? e).split("\n")[0]}`);
  }
  if (fails.length > before) await diagnose(c, name);
  if (err) {
    err.reported = true;
    throw err;
  }
}

// ───────────────────────── 步骤 ─────────────────────────

async function stepStart(c) {
  const sp = c.world.spawn;
  const s = await c.state();
  check(s.phase === "free" && s.mode === "third" && s.seatId === null, `start: free, third person, no seat (phase ${s.phase}, mode ${s.mode}, seat ${s.seatId})`);
  check(Math.hypot(s.x - sp.x, s.z - sp.z) < 0.05, `start: at the spawn (${f2(s.x)}, ${f2(s.z)}) vs (${f2(sp.x)}, ${f2(sp.z)})`);
  check(Math.abs(adiff(s.yaw, sp.yaw)) < 0.02 && Math.abs(adiff(s.camYaw, sp.yaw)) < 0.02, `start: player yaw ${f2(s.yaw)} and camera yaw ${f2(s.camYaw)} equal the spawn yaw ${f2(sp.yaw)}`);
}

// 家具库的资产 id 以 manifest 为准（src/world/assets.test.ts 保证它与 ASSET_SPECS 的键集合相同）
const ASSET_IDS = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "public/assets/models/furniture.manifest.json"), "utf8")));

// 有真模型的座位家具类型（src/world/placements.ts 的 FIXTURE_ASSET）：每一类都要点得中、坐得下，"挑一个能用的"不算覆盖
const MODEL_FIXTURES = ["chairLow", "chair", "armchair"];

async function stepAssets(c) {
  const a = await c.page.evaluate(() => window.__assets());
  check(a.loaded === true, `the furniture GLB is loaded (loaded ${a.loaded})`);
  const missing = ASSET_IDS.filter((id) => !a.ids.includes(id));
  check(ASSET_IDS.length === 24 && missing.length === 0, `all ${ASSET_IDS.length} assets are in the library (missing: ${missing.join(", ") || "none"})`);
  // 逐件降级：有真模型的座位 / 障碍物不能再画灰盒占位（否则两样东西叠在一起，画面里是淡紫色的盒子套着木椅子）。
  // covered = 被真模型取代的布局 id，graybox = 灰盒实际画了占位盒的布局 id，都由页面报告；这里不写死任何 id。
  // 图书馆的三类座位（窗边椅、长桌椅、扶手椅）全部是真模型：按 fixture 从 __world() 取，不写死 id
  for (const fixture of MODEL_FIXTURES) {
    const ids = c.world.seats.filter((s) => s.fixture === fixture).map((s) => s.id);
    const notCovered = ids.filter((id) => !a.covered.includes(id));
    check(ids.length > 0 && notCovered.length === 0, `every "${fixture}" seat has a real model (${ids.length} seats; without one: ${notCovered.join(", ") || "none"})`);
  }
  const both = a.graybox.filter((id) => a.covered.includes(id));
  check(a.graybox.length > 0 && both.length === 0, `no graybox placeholder is drawn for an item that has a real model (${a.covered.length} covered, ${a.graybox.length} graybox; both: ${both.join(", ") || "none"})`);
}

async function stepKeyboardWalk(c) {
  const fwd = (yaw) => ({ x: Math.sin(yaw), z: Math.cos(yaw) });
  const right = (yaw) => ({ x: -Math.cos(yaw), z: Math.sin(yaw) });
  const w = await c.holdUntilMoved("KeyW", fwd, 0.8);
  check(w.proj > 0.8, w.proj > 0.8 ? `W walks along the camera's forward direction: ${f2(w.proj)} m` : `W moved only ${f2(w.proj)} m along the camera's forward direction in 2 s (blocked near ${f2(w.from.x)}, ${f2(w.from.z)}?)`);
  const d = await c.holdUntilMoved("KeyD", right, 0.4);
  check(d.proj > 0.4, d.proj > 0.4 ? `D walks along the camera's right direction: ${f2(d.proj)} m` : `D moved only ${f2(d.proj)} m along the camera's right direction in 2 s (blocked near ${f2(d.from.x)}, ${f2(d.from.z)}?)`);
}

async function stepDrag(c) {
  await c.page.waitForTimeout(300);
  // 同一行上相距至少 100 px 的两个地面点。
  const rows = [680, 640, 600, 560, 520];
  const xs = Array.from({ length: 28 }, (_, i) => 100 + i * 40);
  let pair = null;
  for (const y of rows) {
    for (const x1 of xs) {
      if (!((await c.pickAt(x1, y)) === "floor" && (await c.reachable(x1, y)))) continue;
      for (const x2 of xs) {
        if (x2 < x1 + 100 || (await c.pickAt(x2, y)) !== "floor" || !(await c.reachable(x2, y))) continue;
        pair = { y, x1, x2 };
        break;
      }
      if (pair) break;
    }
    if (pair) break;
  }
  if (!pair) throw new Abort("no two floor points >= 100 px apart on one screen row");
  const { y, x1, x2 } = pair;
  const dx = x2 - x1;
  const a = await c.state();
  await c.drag(x1, y, x2, y);
  await c.page.waitForTimeout(200);
  const b = await c.state();
  const dyaw = adiff(b.camYaw, a.camYaw);
  const want = -dx * DRAG_RAD_PER_PX;
  check(dist(a, b) < 0.01 && b.phase === "free", `dragging ${dx} px between two floor points does not walk (moved ${f2(dist(a, b))} m, phase ${b.phase})`);
  check(Math.abs(dyaw - want) <= Math.abs(want) * 0.1, `the drag turns the camera by ${f2(dyaw)} rad (expected ${f2(want)} ±10%)`);
  await c.drag(x2, y, x1, y);
  await c.page.waitForTimeout(200);
  const e = await c.state();
  check(dist(a, e) < 0.01 && e.phase === "free" && Math.abs(adiff(e.camYaw, a.camYaw)) < 0.02, `dragging back restores the camera (yaw off by ${f2(adiff(e.camYaw, a.camYaw))} rad, moved ${f2(dist(a, e))} m)`);
  // 对照：同一个点，按下抬起不动 = 点击，必须开始走路。
  const target = await c.pickPoint(x1, y);
  if (!target || !(await c.reachable(x1, y))) throw new Abort(`the floor point (${x1}, ${y}) stopped being a floor point after the drag`);
  await c.page.mouse.click(x1, y);
  const walk = await c.sampleUntil((s) => s.phase === "free" && s.t > 100, { stepMs: 50, limitMs: 5000 });
  check(walk.some((s) => s.phase === "path"), `a press-release without movement at the same point starts a walk (phases ${dedupe(walk.map((s) => s.phase)).join(" > ")})`);
  await c.page.waitForTimeout(700);
}

async function stepHover(c) {
  const seat = await c.withRotation(() => c.clickableSeat({ kind: "study" }), "no study seat is clickable from the spawn area");
  c.chosenSeat = seat;
  console.log(`  info chosen seat: ${seat.id} (approach ${f2(seat.approach.x)}, ${f2(seat.approach.z)})`);
  const expected = await c.uiText("hintSit");
  const p = await c.seatScreen(seat.id);
  check((await c.pickAt(p.x, p.y)) === `seat:${seat.id}`, `${seat.id} is clickable from here (screen ${Math.round(p.x)}, ${Math.round(p.y)})`);
  await c.page.mouse.move(p.x, p.y, { steps: 4 });
  await c.frames(HOVER_FRAMES);
  const hint = await c.hintText();
  const cur = await c.cursor();
  check(hint === expected, `hovering a seat shows ${JSON.stringify(expected)} within ${HOVER_FRAMES} frames; hint = ${JSON.stringify(hint)}`);
  check(cur === "pointer", `hovering a seat gives a pointer cursor within ${HOVER_FRAMES} frames (cursor = ${cur})`);
  const fp = await c.findPick("floor", [660, 620, 580, 540], [640, 400, 880, 200, 1080, 540, 740]);
  check(fp !== null, "found a floor point to move the mouse to");
  if (fp) {
    await c.page.mouse.move(fp[0], fp[1], { steps: 4 });
    await c.frames(HOVER_FRAMES);
    const cur2 = await c.cursor();
    // 上一条刚断言过光标是 pointer，所以这里读到 default 一定是这 6 帧里主循环改回去的（不是本来就没变）
    check(cur2 === "default", `hovering the floor gives the default cursor again within ${HOVER_FRAMES} frames (cursor = ${cur2})`);
  }
}

async function stepSit(c) {
  const seat = c.chosenSeat;
  const p = await c.seatScreen(seat.id);
  const again = await c.pickAt(p.x, p.y);
  if (again !== `seat:${seat.id}`) throw new Abort(`${seat.id} moved off the pick point before the click (pick = ${again})`);
  await c.watchHint();
  const t0 = Date.now();
  await c.page.mouse.click(p.x, p.y);
  const samples = await c.sampleUntil((x) => x.phase === "seated", { t0 });
  const hintLog = await c.stopHintWatch();
  const phases = dedupe(samples.map((x) => x.phase));
  check(phases.join(">") === "path>sitting>seated", `phase sequence is path > sitting > seated (saw ${phases.join(" > ")}, ${samples.length} samples)`);
  // 严格比较是安全的：main.ts 的同一个 step 里先改阶段再 rig.enterSeat，页面不可能观察到“sitting + 旧模式”。
  const firstSitting = samples.find((x) => x.phase === "sitting");
  check(firstSitting?.mode === "first", `mode is first in the first "sitting" sample (${firstSitting ? `at ${firstSitting.t} ms, mode ${firstSitting.mode}` : "no sitting sample"})`);
  // 逐帧（不是每 100 ms 一次）、没有 t > 200 的豁免：任何一帧里阶段是 path / sitting 而 HUD 在显示提示都算
  const leaked = hintLog.filter((x) => (x.phase === "path" || x.phase === "sitting") && x.hint);
  const walking = hintLog.filter((x) => x.phase === "path" || x.phase === "sitting").length;
  check(walking >= 10 && leaked.length === 0, `no hint while walking to / sitting down (${leaked.length} offending of ${walking} frames in path / sitting)`);
  const s = await c.state();
  check(s.phase === "seated" && s.seatId === seat.id, `seated at ${seat.id} after ${samples.at(-1).t} ms (phase ${s.phase}, seat ${s.seatId})`);
  check(await c.standBtn.isVisible(), "the stand button is visible");
  await checkSeatedView(c, seat);
}

// 入座后真实相机：朝向座位、眼睛在座面之上 eyeSeatOffset、自己的小人隐藏。
// 镜头过渡约 0.7 s：按状态等它到位（每帧看一次，最多 5 s），不按毫秒等；到不了位时不在这里报错，由下面三条断言带着实际读数报。
async function checkSeatedView(c, seat) {
  const wantEye = seat.seatHeight + c.world.eyeSeatOffset;
  await c.page
    .waitForFunction(
      ({ yaw, eye }) => {
        const s = window.__state();
        const d = Math.atan2(Math.sin(s.camYaw - yaw), Math.cos(s.camYaw - yaw));
        return Math.abs(d) < 0.05 && Math.abs(s.cam.y - eye) <= 0.03 && s.avatarVisible === false;
      },
      { yaw: seat.yaw, eye: wantEye },
      { polling: "raf", timeout: 5000 },
    )
    .catch(() => {});
  const q = await c.state();
  const dy = Math.abs(adiff(q.camYaw, seat.yaw));
  check(dy < 0.05, `seated: the camera faces the seat's direction (camYaw ${f2(q.camYaw)} vs seat yaw ${f2(seat.yaw)}, off by ${f2(dy)} rad)`);
  check(Math.abs(q.cam.y - wantEye) <= 0.03, `seated: the camera is at eye height ${f2(q.cam.y)} m (expected ${f2(wantEye)} ±0.03)`);
  check(q.avatarVisible === false, `seated in first person: the own avatar is hidden (avatarVisible ${q.avatarVisible})`);
}

// 某一类座位（fixture：窗边椅 chairLow、长桌椅 chair、扶手椅 armchair）：必须有一把从当前位置点得中（转镜头找）、悬停出 pointer 光标和入座提示、点了能坐下，入座后朝向和眼高正确。
// 正常页上它们是真模型（家具批次，拾取走 src/world/pick.ts 的拾取索引，不走 Raycaster），降级页上是灰盒椅子（Raycaster）；两边跑的是同一段。
// 座位 id 和坐标都不写死：按 fixture 从 __world() 取。
// 为什么要单独一步：前面的 Hover / Click to sit 挑的是"第一个点得中的 study 座位"——如果窗边椅一把都点不中（例如批次没进拾取目标、
// 或 pickFurniture 什么都打不中），它会悄悄绕到长桌座位，整个脚本照样全绿（最终审查的变异 N；M2b Task 1 用"pickFurniture 恒返回 null"又证了一次）。
async function stepSeatClass(c, fixture, what) {
  const wins = c.world.seats.filter((x) => x.fixture === fixture);
  check(wins.length > 0, `the layout has "${fixture}" seats: ${wins.length}`);
  if (!wins.length) return;
  let s0 = await c.state();
  if (s0.phase === "seated") {
    // 上一类的步骤结束时还坐着：先起身（按钮），等回到自由状态、镜头拉回第三人称
    await c.standBtn.click();
    await c.sampleUntil((x) => x.phase === "free", { stepMs: 50, limitMs: 15000 });
    await c.page.waitForTimeout(800);
    s0 = await c.state();
  }
  if (s0.phase !== "free") throw new Abort(`the "${fixture}" seat step needs a free player (phase ${s0.phase}, seat ${s0.seatId})`);
  const pick = async () => {
    for (const s of wins) {
      const q = await c.seatScreen(s.id);
      if (!(await c.reachable(q.x, q.y))) continue;
      if ((await c.pickAt(q.x, q.y)) === `seat:${s.id}`) return s;
    }
    return null;
  };
  const seat = await c.withRotation(pick, `none of the ${wins.length} "${fixture}" seats (${what}) is clickable, even after turning the camera a full circle`);
  const q = await c.seatScreen(seat.id);
  console.log(`  info "${fixture}" seat: ${seat.id} (${what}) at screen ${Math.round(q.x)}, ${Math.round(q.y)}`);
  const expected = await c.uiText("hintSit");
  await c.page.mouse.move(q.x, q.y, { steps: 4 });
  await c.frames(HOVER_FRAMES);
  const cur = await c.cursor();
  const hint = await c.hintText();
  check(cur === "pointer", `hovering the "${fixture}" seat ${seat.id} gives a pointer cursor within ${HOVER_FRAMES} frames (cursor = ${cur})`);
  check(hint === expected, `hovering the "${fixture}" seat ${seat.id} shows ${JSON.stringify(expected)}; hint = ${JSON.stringify(hint)}`);
  const t0 = Date.now();
  await c.page.mouse.click(q.x, q.y);
  await c.sampleUntil((x) => x.phase === "seated", { t0 });
  const s = await c.state();
  check(s.phase === "seated" && s.seatId === seat.id, `the "${fixture}" seat ${seat.id} (${what}) is clickable and sit-able (phase ${s.phase}, seat ${s.seatId})`);
  await checkSeatedView(c, seat);
}

async function stepSeated(c) {
  const seat = c.chosenSeat;
  let a = await c.state();
  await c.hold("KeyW", 400);
  let s = await c.state();
  check(s.phase === "seated" && s.seatId === seat.id && dist(a, s) < 0.01, `movement keys do nothing while seated (phase ${s.phase}, seat ${s.seatId}, moved ${f2(dist(a, s))} m)`);
  await c.page.keyboard.press("KeyV");
  check((await c.state()).mode === "third", "V switches to third person while seated");
  await c.page.keyboard.press("KeyV");
  check((await c.state()).mode === "first", "V switches back to first person");
  await c.page.waitForTimeout(400);
  const findOther = async () => (await c.clickableSeat({ kind: "study", exclude: seat.id })) ?? (await c.clickableSeat({ exclude: seat.id }));
  let other = await findOther();
  let switched = false;
  if (!other) {
    // 第一人称看不到别的座位：临时切到第三人称再找（镜头过渡 0.7 s）。
    await c.page.keyboard.press("KeyV");
    switched = true;
    await c.page.waitForTimeout(900);
    other = await findOther();
  }
  if (!other) note("clicking another seat while seated: no other seat is clickable from the seat");
  else {
    a = await c.state();
    const p = await c.seatScreen(other.id);
    await c.page.mouse.click(p.x, p.y);
    await c.page.waitForTimeout(500);
    s = await c.state();
    check(s.phase === "seated" && s.seatId === seat.id && dist(a, s) < 0.01, `clicking ${other.id} while seated does nothing (phase ${s.phase}, seat ${s.seatId})`);
  }
  if (switched) {
    await c.page.keyboard.press("KeyV");
    await c.page.waitForTimeout(300);
  }
}

async function stepStand(c) {
  const seat = c.chosenSeat;
  const t1 = Date.now();
  await c.watchHint();
  await c.standBtn.click();
  const stand = await c.sampleUntil((x) => x.phase === "free", { stepMs: 50, limitMs: 15000, t0: t1 });
  const standLog = await c.stopHintWatch();
  // 点击把阶段改成 standing，leaveSeat 在紧接着的那一帧的 step 里执行（main.ts）。按帧断言、不按毫秒：
  // 逐帧记录里第一个 standing 帧起最多第 2 帧，模式必须已经是 third，并且此后整个 standing 阶段都保持 third。
  // （原来是"第一个 standing 样本之后 150 ms 内"：样本是 Node 侧每 50 ms 取一次，独显上一帧偶尔卡 490 ms，窗口里可能一帧都没有。）
  const standing = standLog.filter((x) => x.phase === "standing");
  const thirdAt = standing.findIndex((x) => x.mode === "third");
  const stays = thirdAt >= 0 && standing.slice(thirdAt).every((x) => x.mode === "third");
  check(
    thirdAt >= 0 && thirdAt <= 1 && stays,
    standing.length
      ? `mode becomes third within 2 frames of "standing" and stays third until "free" (${thirdAt < 0 ? `never: ${standing.length} standing frames, modes ${dedupe(standing.map((x) => x.mode)).join(" > ")}` : `at standing frame ${thirdAt + 1} of ${standing.length}${stays ? "" : ", but it changed back later"}`})`
      : "no standing frame observed",
  );
  const leaked = standLog.filter((x) => x.phase === "standing" && x.hint);
  const standingFrames = standing.length;
  check(standingFrames >= 10 && leaked.length === 0, `no hint while standing up (${leaked.length} offending of ${standingFrames} frames in standing)`);
  const free = stand.at(-1);
  check(free.seatId === null, `standing up frees the seat (seat ${free.seatId})`);
  check(!(await c.standBtn.isVisible()), "the stand button is hidden again");
  const off = Math.hypot(free.x - seat.approach.x, free.z - seat.approach.z);
  check(off < 0.1, `stood up at ${seat.id}'s approach point (${f2(free.x)}, ${f2(free.z)}; ${f2(off)} m from (${f2(seat.approach.x)}, ${f2(seat.approach.z)}))`);
  await c.page.waitForTimeout(800); // 镜头拉回第三人称
  const back = await c.state();
  check(back.mode === "third" && back.avatarVisible === true, `back in third person the avatar is visible again (mode ${back.mode}, avatarVisible ${back.avatarVisible})`);
}

async function stepHud(c) {
  let a = await c.state();
  await c.viewBtn.click();
  await c.page.waitForTimeout(500);
  let b = await c.state();
  check(b.mode === "first", `view button toggles to first person (mode ${b.mode})`);
  check(dist(a, b) < 0.01, `the HUD click did not walk the player (moved ${f2(dist(a, b))} m)`);
  // 点完按钮后按钮不能留着键盘焦点：空格 / 回车不应再次触发它。
  const focus = await c.page.evaluate(() => (document.activeElement === document.body ? "body" : document.activeElement?.outerHTML.slice(0, 60)));
  check(focus === "body", `the button does not keep keyboard focus (active element: ${focus})`);
  // 分开按并分别检查：否则 Space 切一次、Enter 再切回来，净效果为零，测不出来。
  await c.page.keyboard.press("Space");
  await c.page.waitForTimeout(200);
  check((await c.state()).mode === "first", "Space does not re-trigger the view button");
  await c.page.keyboard.press("Enter");
  await c.page.waitForTimeout(200);
  check((await c.state()).mode === "first", "Enter does not re-trigger the view button");
  await c.viewBtn.click();
  await c.page.waitForTimeout(300);
  check((await c.state()).mode === "third", "view button toggles back to third person");
  // 用 S（向后）：起身后镜头朝着窗边吧台，W 会很快撞上它；身后是开阔地面，位移不受布局影响。
  const w = await c.holdUntilMoved("KeyS", (yaw) => ({ x: -Math.sin(yaw), z: -Math.cos(yaw) }), 0.35);
  check(w.proj > 0.35, w.proj > 0.35 ? `S still walks after clicking a button (${f2(w.proj)} m backward)` : `S moved only ${f2(w.proj)} m along the camera's backward direction in 2 s after the button click (blocked near ${f2(w.from.x)}, ${f2(w.from.z)}?)`);
}

async function stepClickToWalk(c) {
  await c.page.waitForTimeout(900);
  const me = await c.state();
  // 尽量选离玩家 1 m 以上的地面点，走路时间够长、能观察到 path 阶段。
  let pt = null;
  let target = null;
  for (const y of [690, 650, 610, 570, 530, 490, 450]) {
    for (const x of [640, 400, 880, 200, 1080, 540, 740, 300, 980]) {
      if (!((await c.pickAt(x, y)) === "floor" && (await c.reachable(x, y)))) continue;
      const t = await c.pickPoint(x, y);
      if (!t) continue;
      if (!pt || (dist(me, t) >= 1 && dist(me, pt.t) < 1)) pt = { x, y, t };
      if (dist(me, t) >= 1) break;
    }
    if (pt && dist(me, pt.t) >= 1) break;
  }
  check(pt !== null, "found a floor point on screen");
  if (!pt) return;
  target = pt.t;
  const t0 = Date.now();
  await c.page.mouse.click(pt.x, pt.y);
  const samples = await c.sampleUntil((s) => s.phase === "free" && s.t > 100, { stepMs: 50, limitMs: 5000, t0 });
  const phases = dedupe(samples.map((s) => s.phase));
  check(phases.includes("path"), `the click starts a walk (phases ${phases.join(" > ")})`);
  const end = samples.at(-1);
  check(end.phase === "free", `the walk ends in free within 5 s (${end.t} ms)`);
  const off = dist(end, target);
  check(off < 0.15, `arrived within 0.15 m of the clicked floor point (${f2(end.x)}, ${f2(end.z)} vs ${f2(target.x)}, ${f2(target.z)}: ${f2(off)} m)`);
}

async function stepWallClick(c) {
  await c.page.waitForTimeout(300);
  const probes = await c.page.evaluate(() => window.__sceneProbes());
  const cands = [];
  for (const [name, p] of Object.entries({ midWall: probes.midWall })) {
    cands.push([name, p]);
    // 同一面墙上沿墙平移（墙面法线方向不变）。
    const alongX = false; // 中墙沿 z 方向延伸
    for (const d of [-0.3, 0.3]) cands.push([`${name}${d > 0 ? "+" : ""}${d}`, alongX ? [p[0] + d, p[1], p[2]] : [p[0], p[1], p[2] + d]]);
  }
  const find = async () => {
    for (const [name, p] of cands) {
      const q = await c.project(p);
      if (!q.onScreen || !(await c.reachable(q.x, q.y))) continue;
      const pick = await c.pickAt(q.x, q.y);
      if (pick === "none") return { name, q };
      if (pick === "floor") {
        check(false, `a wall point is pickable: ${name} at (${Math.round(q.x)}, ${Math.round(q.y)}) picks as ${pick}`);
        return { name, q, bad: true };
      }
      // 座位：墙点被家具挡住了，换下一个候选点。
    }
    return null;
  };
  const hit = await c.withRotation(find, "no wall point is on screen (even after turning the camera a full circle)");
  if (hit.bad) return;
  console.log(`  info wall point: ${hit.name} at (${Math.round(hit.q.x)}, ${Math.round(hit.q.y)})`);
  const a = await c.state();
  await c.page.mouse.click(hit.q.x, hit.q.y);
  await c.page.waitForTimeout(500);
  const b = await c.state();
  check(dist(a, b) < 0.01 && b.phase === "free", `clicking a wall does nothing (moved ${f2(dist(a, b))} m, phase ${b.phase})`);
}

// ───────────────────────── 主流程 ─────────────────────────

let server;
try {
  server = await serveDist();
  try {
    await withPage(server.url + "/", async ({ page, errors }) => {
      pageErrors = errors;
      const world = await page.evaluate(() => window.__world());
      const c = makeContext(page, world);
      await runStep(c, "Start", stepStart);
      await runStep(c, "Assets", stepAssets);
      await runStep(c, "Keyboard walking", stepKeyboardWalk);
      await runStep(c, "Camera drag vs click", stepDrag);
      await runStep(c, "Hover", stepHover);
      await runStep(c, "Click to sit", stepSit);
      await runStep(c, "Seated", stepSeated);
      await runStep(c, "Stand up", stepStand);
      await runStep(c, "HUD", stepHud);
      await runStep(c, "Click to walk", stepClickToWalk);
      await runStep(c, "Wall click", stepWallClick);
      for (const fixture of MODEL_FIXTURES) await runStep(c, `Seat class "${fixture}" (real model)`, (c) => stepSeatClass(c, fixture, "real model"));
    });
    // WebGL 上下文丢失再恢复：阴影贴图是一次性烘出来的，恢复后必须重画。放在最后，用参考场景的背阴地板探针
    //（参考场景的灯光读数与 gate 同源），单独开一个页面，不影响其它检查。
    await withPage(server.url + "/?ref=1", async ({ page }) => {
      console.log("\nContext restore");
      const read = () =>
        page.evaluate(() => {
          window.__shot("ref");
          const pr = window.__refProbes();
          return window.__measure({ floorShade: pr.floorShade, floorSun: pr.floorSun }, 3);
        });
      const before = await read();
      const lost = await page.evaluate(async () => {
        const raf = () => new Promise((r) => requestAnimationFrame(r));
        const canvas = document.getElementById("scene");
        const gl = canvas.getContext("webgl2");
        const ext = gl.getExtension("WEBGL_lose_context");
        if (!ext) return "no WEBGL_lose_context extension";
        const restored = new Promise((r) => canvas.addEventListener("webglcontextrestored", r, { once: true }));
        ext.loseContext();
        await raf();
        await raf();
        ext.restoreContext();
        await restored;
        for (let i = 0; i < 5; i++) await raf();
        return "ok";
      });
      check(lost === "ok", "the WebGL context was lost and restored (" + lost + ")");
      const after = await read();
      const d = Math.abs(after.floorShade.luma - before.floorShade.luma);
      check(d <= 3, `the shaded floor keeps its luma after a context restore (${before.floorShade.luma.toFixed(1)} -> ${after.floorShade.luma.toFixed(1)})`);
      check(Math.abs(after.floorSun.luma - before.floorSun.luma) <= 3, `the sunlit floor keeps its luma after a context restore (${before.floorSun.luma.toFixed(1)} -> ${after.floorSun.luma.toFixed(1)})`);
    });
    // 降级路径：?assets=fail 强制家具加载失败。页面照常启动，窗边座位用灰盒椅子，仍然点得中、坐得下。
    // 这一页允许且要求恰好一条降级警告（所以不用 withPage：它会把任何警告当成错误）；其他消息一律算错。
    {
      console.log("\nFallback (?assets=fail)");
      const p = await openPage(server.url + "/?assets=fail");
      try {
        const a = await p.page.evaluate(() => window.__assets());
        check(a.loaded === false && a.ids.length === 0, `the page boots with the furniture failed: loaded ${a.loaded}, ${a.ids.length} ids`);
        check(a.covered.length === 0 && a.graybox.length > 0, `with the furniture failed nothing is covered by a real model and the graybox draws everything (${a.covered.length} covered, ${a.graybox.length} graybox)`);
        const warns = p.errors.filter((m) => m.startsWith("[console.warning]"));
        const others = p.errors.filter((m) => !m.startsWith("[console.warning]"));
        check(warns.length === 1 && /furniture/i.test(warns[0]), `exactly one fallback warning (${warns.length}: ${warns.map((w) => w.slice(0, 80)).join(" | ")})`);
        check(others.length === 0, `no other errors (${others.join(" | ")})`);
        const world = await p.page.evaluate(() => window.__world());
        const c = makeContext(p.page, world);
        await runStep(c, "Fallback: window seat", (c) => stepSeatClass(c, "chairLow", "graybox chair on the fallback page"));
        check(p.errors.filter((m) => m.startsWith("[console.warning]")).length === 1, "still exactly one warning after playing on the fallback page");
      } finally {
        await p.browser.close();
      }
    }
    // 没有错误：withPage 在 fn 之后若收集到页面错误会抛出
    check(true, "no page errors or console errors/warnings");
  } catch (e) {
    const msg = String(e?.message ?? e);
    if (msg.startsWith("page reported errors:")) check(false, "no page errors or console errors/warnings\n" + msg);
    else {
      if (!e?.reported) {
        console.error(e instanceof Abort ? msg : e);
        check(false, `script aborted: ${msg.split("\n")[0]}`);
      }
      if (pageErrors?.length) {
        console.error("page errors / console messages:\n" + pageErrors.join("\n"));
        check(false, `page reported ${pageErrors.length} error(s)/warning(s) before the abort`);
      }
    }
  }
} catch (e) {
  console.error(e);
  check(false, `script aborted: ${String(e?.message ?? e).split("\n")[0]}`);
} finally {
  await server?.close();
}
if (fails.length) {
  console.log(`\n${fails.length} check(s) failed:`);
  for (const f of fails) console.log("  - " + f.split("\n")[0]);
} else console.log("\nall checks passed");
process.exit(fails.length ? 1 : 0);
