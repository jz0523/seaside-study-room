// 用法：npm run e2e（桌面那一套跑完之后接着跑这个）或 npm run e2e:mobile（只跑这个；都会先构建）
// 手机与平板（2026-11-28）：Playwright 的设备模拟（devices["iPhone 13"]、它的横屏版、devices["Pixel 7"]：isMobile、hasTouch、设备像素比），
// 所有触摸都是真的触摸事件——CDP 的 Input.dispatchTouchEvent（浏览器自己从它生成 pointer / touch / click 事件，和手指一样），
// 多指（捏合、一指摇杆一指转视角）也是。刘海和底部手势条用 CDP 的 Emulation.setSafeAreaInsetsOverride 模拟（页面的 env(safe-area-inset-*) 读到它）。
// 钩子只用来读状态和找屏幕坐标（__device / __state / __game / __seatScreen / __pickAt / __pickPoint / __quality / __perf / __audio）。
// 检查：点按地面走过去；点按座位坐下 → 专注卡片 → 开始 → 休息 → 完成；摇杆（相对镜头的方向、小幅度慢走、松手停下、坐着时隐藏）；
// 单指拖动转视角（读真实相机矩阵）；双指捏合改第三人称距离；一指摇杆 + 一指转视角同时；每个看得见的界面元素都在视口和安全区里、触控目标 ≥ 44 px；
// 竖屏 ↔ 横屏旋转后布局和镜头视野重新计算；触屏默认 30 fps 限帧和"中"画质（桌面默认不变）；第一次点按解锁音频。
import { devices } from "playwright";
import { openPage, serveDist } from "./lib/harness.mjs";

setTimeout(() => {
  console.error("tool timed out after 480 s");
  process.exit(2);
}, 480_000).unref();

const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};
const f2 = (n) => (typeof n === "number" ? n.toFixed(2) : String(n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
// 游戏时钟起点：本地时间 2026-11-26 09:00（和桌面的专注流程一页一样）
const FOCUS_NOW = new Date(2026, 10, 26, 9, 0, 0).getTime();
const PORTRAIT = { width: 390, height: 844, safeArea: { top: 47, right: 0, bottom: 34, left: 0 } };
const LANDSCAPE = { width: 844, height: 390, safeArea: { top: 0, right: 47, bottom: 21, left: 47 } };

class Abort extends Error {}

/** 打开一页手机：返回 { p, page, cdp, t }（t = 触摸的小工具）。 */
async function mobile(url, { device = devices["iPhone 13"], width, height, safeArea = null, args = [] } = {}) {
  const p = await openPage(url, { device, width, height, safeArea, args, locale: "zh-CN" });
  const page = p.page;
  const cdp = page.__cdp ?? (await page.context().newCDPSession(page));
  const send = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((q) => ({ x: q.x, y: q.y, id: q.id, radiusX: 2, radiusY: 2, force: 1 })) });
  const frames = (n) =>
    page.evaluate(
      (k) =>
        new Promise((done) => {
          const tick = () => (--k <= 0 ? done() : requestAnimationFrame(tick));
          requestAnimationFrame(tick);
        }),
      n,
    );
  const t = {
    send,
    frames,
    /** 点按：按下、停 60 ms、抬起。 */
    async tap(x, y) {
      await send("touchStart", [{ x, y, id: 1 }]);
      await sleep(60);
      await send("touchEnd", []);
      await frames(2);
    },
    /** 点按一个界面元素的正中。 */
    async tapEl(testid) {
      const r = await page.evaluate((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      }, testid);
      if (!r) throw new Abort(`no element ${testid} to tap`);
      await t.tap(r.x, r.y);
    },
    /** 单指拖动：分 steps 段移过去，每段之间等一帧。 */
    async drag(x1, y1, x2, y2, steps = 8, id = 1) {
      await send("touchStart", [{ x: x1, y: y1, id }]);
      for (let i = 1; i <= steps; i++) {
        await send("touchMove", [{ x: x1 + ((x2 - x1) * i) / steps, y: y1 + ((y2 - y1) * i) / steps, id }]);
        await frames(1);
      }
      await send("touchEnd", []);
      await frames(2);
    },
  };
  return { p, page, cdp, t };
}

const dev = (page) => page.evaluate(() => window.__device());
const state = (page) => page.evaluate(() => window.__state());
const game = (page) => page.evaluate(() => window.__game());
const visible = (page, id) => page.locator(`[data-testid="${id}"]`).isVisible();

/**
 * 每个看得见的界面元素：在视口里、在安全区里（大面板里的内容只看左右：面板自己会滚动），触控目标（按钮、输入框）≥ 44 × 44 px。
 * 返回问题列表（空 = 都好）。
 */
async function layoutProblems(page) {
  return page.evaluate(() => {
    const W = innerWidth;
    const H = innerHeight;
    const probe = document.querySelector(".inset-probe");
    const cs = probe ? getComputedStyle(probe) : null;
    const px = (v) => Number.parseFloat(v) || 0;
    const safe = cs ? { top: px(cs.paddingTop), right: px(cs.paddingRight), bottom: px(cs.paddingBottom), left: px(cs.paddingLeft) } : { top: 0, right: 0, bottom: 0, left: 0 };
    const out = [];
    const shown = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return null;
      const st = getComputedStyle(el);
      if (st.visibility === "hidden" || st.display === "none" || Number(st.opacity) === 0) return null;
      return r;
    };
    const name = (el) => el.dataset.testid ?? el.className?.toString?.().split(" ")[0] ?? el.tagName;
    const E = 0.5;
    const sel = "#ui button, #ui input, #ui textarea, #ui .hint, #ui .focus-hud, #ui .return-seat, #ui .toast, #ui .stamp, #ui .notice, #ui .panel, #ui .entry-card, #stick .stick-base.on";
    for (const el of document.querySelectorAll(sel)) {
      const r = shown(el);
      if (!r) continue;
      const inSheet = !!el.closest(".panel.sheet") && !el.classList.contains("sheet-close") && !el.classList.contains("panel");
      // 面板里被滚到视口外的内容：不算（面板自己可以滚动）
      if (inSheet && (r.bottom < 0 || r.top > H)) continue;
      const left = el.matches(".panel.sheet, .entry-card") ? 0 : safe.left;
      const right = el.matches(".panel.sheet, .entry-card") ? W : W - safe.right;
      if (r.left < left - E || r.right > right + E) out.push(`${name(el)} x ${r.left.toFixed(0)}..${r.right.toFixed(0)} outside ${left}..${right}`);
      if (!inSheet && !el.matches(".panel.sheet")) {
        if (r.top < safe.top - E || r.bottom > H - safe.bottom + E) out.push(`${name(el)} y ${r.top.toFixed(0)}..${r.bottom.toFixed(0)} outside ${safe.top}..${H - safe.bottom}`);
      }
      if (el.matches("button, input:not([type=range]), input[type=range]") && (r.width < 44 - E || r.height < 44 - E)) {
        // 视口外（滚动中）的不算；部分可见的照算
        if (!(r.bottom < 0 || r.top > H)) out.push(`${name(el)} touch target ${r.width.toFixed(0)}x${r.height.toFixed(0)} < 44`);
      }
    }
    return out;
  });
}
async function checkLayout(page, what) {
  const probs = await layoutProblems(page);
  check(probs.length === 0, `${what}: every visible element is inside the viewport and the safe area, touch targets >= 44 px${probs.length ? ` (${probs.slice(0, 6).join("; ")}${probs.length > 6 ? ` … ${probs.length} in all` : ""})` : ""}`);
}

/** 画面上能点按到的点：最上层是画布，不在摇杆区里，拾取结果是 want（"floor" / "seat:<id>"）。 */
async function tappable(page, x, y) {
  return page.evaluate(
    ([a, b]) => {
      const d = window.__device();
      const z = d.zone;
      const inZone = d.stick.shown && a >= z.x0 && a <= z.x1 && b >= z.y0 && b <= z.y1;
      return a > 8 && b > 8 && a < innerWidth - 8 && b < innerHeight - 8 && !inZone && document.elementFromPoint(a, b)?.id === "scene";
    },
    [x, y],
  );
}

async function findFloor(page, me, minDist = 1) {
  const W = await page.evaluate(() => innerWidth);
  const H = await page.evaluate(() => innerHeight);
  let best = null;
  for (let fy = 0.92; fy >= 0.45; fy -= 0.05)
    for (const fx of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      const x = Math.round(W * fx);
      const y = Math.round(H * fy);
      if ((await page.evaluate(([a, b]) => window.__pickAt(a, b), [x, y])) !== "floor" || !(await tappable(page, x, y))) continue;
      const pt = await page.evaluate(([a, b]) => window.__pickPoint(a, b), [x, y]);
      if (!pt) continue;
      if (dist(me, pt) >= minDist) return { x, y, pt };
      best ??= { x, y, pt };
    }
  return best;
}

async function findStudySeat(page) {
  const world = await page.evaluate(() => window.__world());
  const taken = new Set((await page.evaluate(() => window.__seats())).holds.filter((h) => h.occupantId !== "player").map((h) => h.seatId));
  for (const s of world.seats) {
    if (s.kind !== "study" || taken.has(s.id)) continue;
    const p = await page.evaluate((i) => window.__seatScreen(i), s.id);
    if (!(await tappable(page, p.x, p.y))) continue;
    if ((await page.evaluate(([a, b]) => window.__pickAt(a, b), [p.x, p.y])) === `seat:${s.id}`) return { seat: s, p };
  }
  return null;
}

async function until(page, pred, limitMs = 15000, stepMs = 80) {
  const t0 = Date.now();
  for (;;) {
    const s = await state(page);
    if (pred(s)) return s;
    if (Date.now() - t0 > limitMs) throw new Abort(`timed out after ${limitMs} ms (last ${JSON.stringify({ phase: s.phase, x: s.x, z: s.z })})`);
    await sleep(stepMs);
  }
}

async function step(name, fn) {
  console.log(`\n${name}`);
  try {
    await fn();
  } catch (e) {
    check(false, `${name} aborted: ${String(e?.message ?? e).split("\n")[0]}`);
  }
}

/** 一页结束：页面没报错（控制台没有 error / warning）。 */
function checkErrors(p, what, allow = /^$/) {
  const bad = p.errors.filter((e) => !allow.test(e));
  check(bad.length === 0, `${what}: no page errors or console errors/warnings${bad.length ? `\n${bad.join("\n")}` : ""}`);
}

// ───────────────────────── iPhone 13 竖屏：整套玩法 ─────────────────────────

async function iphonePortrait(server) {
  console.log("\n=== iPhone 13, portrait 390 x 844 (safe area top 47, bottom 34) ===");
  const { p, page, t, cdp } = await mobile(server.url + `/?now=${FOCUS_NOW}`, PORTRAIT);
  try {
    await step("Touch defaults: 30 fps cap, medium quality, wider portrait view", async () => {
      const q = await page.evaluate(() => window.__quality());
      const d = await dev(page);
      check(d.touch === true, "the page detects a touch device ((pointer: coarse))");
      check(q.setting === "auto" && q.tier === "medium" && Math.abs(q.pixelRatio - 1) < 1e-9, `auto quality starts on medium with pixel ratio 1.0 on a DPR 3 phone (setting ${q.setting}, tier ${q.tier}, ratio ${q.pixelRatio}, buffer ${q.bufferWidth}x${q.bufferHeight})`);
      check(d.fpsCap === 30 && d.capped === true, `the whole game is capped at 30 fps by default (cap ${d.fpsCap}, capped ${d.capped})`);
      const r0 = (await page.evaluate(() => window.__perf())).renders;
      await sleep(1000);
      const r1 = (await page.evaluate(() => window.__perf())).renders;
      check(r1 - r0 >= 10 && r1 - r0 <= 36, `about 30 frames in one second (${r1 - r0})`);
      check(d.fov > 60 && d.fov <= 100 && d.hfov >= 55, `portrait widens the vertical view so the horizontal one is not tiny (vertical ${f2(d.fov)}°, horizontal ${f2(d.hfov)}°)`);
      check(d.insets.top === 47 && d.insets.bottom === 34, `the safe area is read from env() (${JSON.stringify(d.insets)})`);
    });

    await step("Entry screen and tapping Enter", async () => {
      check(await visible(page, "enter"), "the entry screen shows Enter");
      await checkLayout(page, "entry screen");
      await t.tapEl("enter");
      await t.frames(3);
      check((await game(page)).entered === true, "a real tap on Enter enters");
      await page.evaluate(() => document.fonts.ready);
      const d = await dev(page);
      check(d.stick.shown && !d.stick.active, `the joystick rests in the bottom-left corner (base at ${f2(d.stick.base.x)}, ${f2(d.stick.base.y)})`);
      const hint = await page.evaluate(() => document.querySelector('[data-testid="hint"]')?.textContent);
      const want = await page.evaluate(() => window.__uiText("hintMoveTouch"));
      check(hint === want, `the hint is the touch version (${JSON.stringify(hint)})`);
      const view = await page.evaluate(() => document.querySelector('[data-testid="view"]')?.textContent);
      check(view !== undefined && !view.includes("(V)"), `the view button has no keyboard shortcut on touch (${JSON.stringify(view)})`);
      await sleep(400); // 淡入动画
      await checkLayout(page, "walking HUD");
    });

    await step("Tap the floor: the player walks there", async () => {
      const me = await state(page);
      const f = await findFloor(page, me);
      if (!f) throw new Abort("no tappable floor point on screen");
      await t.tap(f.x, f.y);
      const s1 = await state(page);
      check(s1.phase === "path", `the tap starts a walk (phase ${s1.phase})`);
      const end = await until(page, (s) => s.phase === "free", 8000);
      check(dist(end, f.pt) < 0.2, `arrived at the tapped point (${f2(dist(end, f.pt))} m off)`);
    });

    await step("A long press and a drag are not taps", async () => {
      const me = await state(page);
      const f = await findFloor(page, me);
      await t.send("touchStart", [{ x: f.x, y: f.y, id: 1 }]);
      await sleep(450);
      await t.send("touchEnd", []);
      await t.frames(3);
      check((await state(page)).phase === "free", "a 450 ms press does not walk");
    });

    await step("Joystick: camera-relative, slow when pushed a little, stops on release", async () => {
      const d0 = await dev(page);
      const s0 = await state(page);
      const b = d0.stick.base;
      // 推满往上（= 镜头前方）
      await t.send("touchStart", [{ x: b.x, y: b.y, id: 5 }]);
      await t.frames(1);
      await t.send("touchMove", [{ x: b.x, y: b.y - 30, id: 5 }]);
      await t.send("touchMove", [{ x: b.x, y: b.y - 60, id: 5 }]);
      await t.frames(2);
      const d1 = await dev(page);
      check(d1.stick.active && d1.axis.z > 0.95 && Math.abs(d1.axis.x) < 0.05, `pushing up gives forward input (axis ${f2(d1.axis.x)}, ${f2(d1.axis.z)}; thumb at ${f2(d1.stick.thumb.y - d1.stick.base.y)} px)`);
      await sleep(700);
      const s1 = await state(page);
      await t.send("touchEnd", []);
      await t.frames(3);
      const fwd = { x: Math.sin(s0.camYaw), z: Math.cos(s0.camYaw) };
      const mv = { x: s1.x - s0.x, z: s1.z - s0.z };
      const along = mv.x * fwd.x + mv.z * fwd.z;
      const side = Math.abs(mv.x * fwd.z - mv.z * fwd.x);
      check(along > 0.6 && side < along * 0.35, `the player walked forward relative to the camera (${f2(along)} m forward, ${f2(side)} m sideways in 0.7 s)`);
      const sA = await state(page);
      await sleep(300);
      const sB = await state(page);
      const d2 = await dev(page);
      check(dist(sA, sB) < 0.02 && !d2.stick.active && d2.axis.z === 0, `releasing stops the player at once (${f2(dist(sA, sB))} m after release)`);
      // 小幅度：推 40 %
      const c0 = await state(page);
      await t.send("touchStart", [{ x: b.x, y: b.y, id: 6 }]);
      await t.frames(1);
      await t.send("touchMove", [{ x: b.x + 22, y: b.y, id: 6 }]);
      await t.frames(2);
      const dSlow = await dev(page);
      await sleep(700);
      const c1 = await state(page);
      await t.send("touchEnd", []);
      await t.frames(2);
      const slow = dist(c0, c1);
      check(dSlow.axis.x > 0.2 && dSlow.axis.x < 0.5, `a small push to the right gives a small rightward input (${f2(dSlow.axis.x)})`);
      check(slow > 0.05 && slow < along * 0.7, `a small push walks slower (${f2(slow)} m vs ${f2(along)} m in the same time)`);
    });

    await step("One-finger drag turns the view the way the finger goes (real camera matrix)", async () => {
      const W = 390;
      const s0 = await state(page);
      await t.drag(W / 2 - 60, 300, W / 2 + 60, 300);
      await sleep(150);
      const s1 = await state(page);
      const turnedRight = s1.cam.dir.x * s0.cam.right.x + s1.cam.dir.z * s0.cam.right.z;
      check(turnedRight > 0.2, `dragging right turns the camera to the right (new view · old right = ${f2(turnedRight)}; yaw ${f2(s0.camYaw)} -> ${f2(s1.camYaw)})`);
      check(s1.phase === "free" && dist(s0, s1) < 0.01, "the drag did not tap (the player did not walk)");
      await t.drag(W / 2, 380, W / 2, 300);
      await sleep(150);
      const s2 = await state(page);
      check(s2.cam.dir.y > s1.cam.dir.y + 0.05, `dragging up looks up: the view follows the finger, as with the mouse (view dir.y ${f2(s1.cam.dir.y)} -> ${f2(s2.cam.dir.y)})`);
    });

    await step("Pinch changes the third-person distance", async () => {
      const d0 = await dev(page);
      await t.send("touchStart", [{ x: 150, y: 330, id: 1 }, { x: 240, y: 330, id: 2 }]);
      for (let i = 1; i <= 6; i++) {
        await t.send("touchMove", [{ x: 150 - i * 10, y: 330, id: 1 }, { x: 240 + i * 10, y: 330, id: 2 }]);
        await t.frames(1);
      }
      await t.send("touchEnd", []);
      await t.frames(2);
      const d1 = await dev(page);
      check(d1.dist < d0.dist - 0.3, `spreading two fingers zooms in (${f2(d0.dist)} -> ${f2(d1.dist)} m)`);
      await t.send("touchStart", [{ x: 90, y: 330, id: 1 }, { x: 300, y: 330, id: 2 }]);
      for (let i = 1; i <= 6; i++) {
        await t.send("touchMove", [{ x: 90 + i * 12, y: 330, id: 1 }, { x: 300 - i * 12, y: 330, id: 2 }]);
        await t.frames(1);
      }
      await t.send("touchEnd", []);
      await t.frames(2);
      const d2 = await dev(page);
      check(d2.dist > d1.dist + 0.3, `pinching zooms out again (${f2(d1.dist)} -> ${f2(d2.dist)} m)`);
      check((await state(page)).phase === "free", "pinching did not tap");
    });

    await step("One finger on the joystick and one turning the view at the same time", async () => {
      const d0 = await dev(page);
      const s0 = await state(page);
      const b = d0.stick.base;
      await t.send("touchStart", [{ x: b.x, y: b.y, id: 1 }]);
      await t.frames(1);
      await t.send("touchMove", [{ x: b.x, y: b.y - 60, id: 1 }]);
      await t.frames(1);
      await t.send("touchStart", [{ x: b.x, y: b.y - 60, id: 1 }, { x: 220, y: 300, id: 2 }]);
      for (let i = 1; i <= 8; i++) {
        await t.send("touchMove", [{ x: b.x, y: b.y - 60, id: 1 }, { x: 220 + i * 12, y: 300, id: 2 }]);
        await t.frames(1);
      }
      const d1 = await dev(page);
      await sleep(300);
      const s1 = await state(page);
      await t.send("touchEnd", []);
      await t.frames(2);
      const turned = s1.cam.dir.x * s0.cam.right.x + s1.cam.dir.z * s0.cam.right.z;
      check(d1.stick.active && d1.axis.z > 0.9, `the stick stays pushed while the other finger drags (axis z ${f2(d1.axis.z)})`);
      check(turned > 0.2 && dist(s0, s1) > 0.3, `the view turned right (${f2(turned)}) and the player walked (${f2(dist(s0, s1))} m) together`);
    });

    await step("Tap a study seat: sit, focus card, start, rest, done", async () => {
      let found = await findStudySeat(page);
      for (let i = 0; i < 10 && !found; i++) {
        await t.drag(150, 300, 260, 300);
        await sleep(200);
        found = await findStudySeat(page);
      }
      if (!found) throw new Abort("no study seat can be tapped from here");
      console.log(`  info seat ${found.seat.id}`);
      const before = (await state(page)).mode;
      await t.tap(found.p.x, found.p.y);
      await until(page, (s) => s.phase === "seated", 20000);
      await t.frames(3);
      check(await visible(page, "focus-card"), "sitting opens the focus card");
      // 2026-11-28：坐下保持当前视角（触屏同样）：第三人称点座位坐下仍是第三人称，小人看得见
      await sleep(900);
      const seated = await state(page);
      check(before === "third" && seated.mode === "third" && seated.avatarVisible === true, `tapping a seat in third person sits down in third person with the figure visible (mode ${before} -> ${seated.mode}, avatarVisible ${seated.avatarVisible})`);
      const d = await dev(page);
      check(!d.stick.shown, "the joystick is hidden while seated");
      await sleep(400);
      await checkLayout(page, "focus card");
      await page.keyboard.type("线性代数");
      await t.tapEl("focus-start");
      await t.frames(3);
      const g = await game(page);
      check(g.focusing === true && g.focusText === "线性代数", `tapping Start begins focusing (focusing ${g.focusing}, text ${g.focusText})`);
      const bub = await page.evaluate(() => ({ own: window.__bubble(), npc: window.__npcs().filter((n) => window.__bubble(n.id)?.visible).length, v: window.__state().avatarVisible }));
      check(bub.own?.visible === false && bub.npc === 0 && bub.v === true, `focusing in third person on the phone: own bubble and NPC bubbles hidden, the figure visible (own ${JSON.stringify(bub.own)}, NPC shown ${bub.npc}, avatarVisible ${bub.v})`);
      check(!(await dev(page)).stick.shown, "the joystick is hidden while focusing");
      await sleep(400);
      await checkLayout(page, "focus timer");
      await t.tapEl("rest");
      await t.frames(3);
      check(await visible(page, "done-ask"), "tapping Rest asks whether it is done");
      await sleep(400); // 弹出动画（缩放 0.97 → 1）放完再量
      await checkLayout(page, "done? panel");
      await t.tapEl("done-yes");
      await until(page, (s) => s.phase === "free", 15000);
      await t.frames(3);
      check((await state(page)).mode === "third", "standing up keeps third person");
      const sv = await page.evaluate(() => window.__save());
      check(sv.tasks.length === 1 && sv.tasks[0].doneMs !== null && sv.activeSession === null, `the task is recorded as done (${JSON.stringify(sv.tasks.map((x) => [x.text, x.doneMs !== null]))})`);
      check((await dev(page)).stick.shown, "the joystick is back after standing up");
    });

    await step("Profile (full-screen sheet in portrait) and settings", async () => {
      await sleep(400);
      await t.tapEl("avatar-btn");
      await t.frames(3);
      check(await visible(page, "profile"), "tapping the avatar opens the profile");
      await sleep(400); // 弹出动画放完再量
      const box = await page.evaluate(() => {
        const r = document.querySelector('[data-testid="profile"]').getBoundingClientRect();
        return { w: r.width, h: r.height, sw: document.querySelector('[data-testid="profile"]').scrollHeight };
      });
      check(Math.abs(box.w - 390) < 1 && Math.abs(box.h - 844) < 1 && box.sw > box.h, `the profile fills the screen and scrolls (${box.w}x${box.h}, content ${box.sw} px tall)`);
      check(!(await dev(page)).stick.shown, "the joystick is hidden while a panel is open");
      await sleep(400);
      await checkLayout(page, "profile (top)");
      await t.tapEl("profile-tab-settings");
      await page.evaluate(() => document.querySelector('[data-testid="profile"] .settings')?.scrollIntoView({ block: "start" }));
      await t.frames(2);
      await checkLayout(page, "profile settings");
      const fpsRow = await page.evaluate(() => document.querySelector('[data-testid="set-fps-all-30"]')?.getAttribute("aria-checked"));
      check(fpsRow === "true", `the frame-rate row shows 30 by default on touch (${fpsRow})`);
      await t.tapEl("set-fps-all-60");
      await t.frames(2);
      const d = await dev(page);
      const sv = await page.evaluate(() => window.__save());
      check(d.fpsCap === 60 && sv.settings.fps === 60, `picking 60 lifts the cap and is saved (cap ${d.fpsCap}, saved ${sv.settings.fps})`);
      const q = await page.evaluate(() => document.querySelector('[data-testid="quality-now"]')?.textContent);
      check(/33\s?%/.test(q ?? ""), `the quality row shows the real resolution share (${q})`);
      await t.tapEl("set-fps-all-30");
      await t.tapEl("profile-close");
      await t.frames(3);
      check(!(await visible(page, "profile")), "the close button closes it");
    });

    await step("Rotate to landscape and back: layout and field of view follow", async () => {
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: LANDSCAPE.safeArea });
      await page.setViewportSize({ width: 844, height: 390 });
      await sleep(500);
      const d = await dev(page);
      check(Math.abs(d.aspect - 844 / 390) < 0.01 && d.fov === 60, `landscape: aspect ${f2(d.aspect)}, vertical view back to 60° (${f2(d.fov)}°)`);
      check(d.zone.x0 === 47 && d.insets.left === 47 && d.stick.base.x > 47 + 48, `the joystick zone moved clear of the notch (zone x from ${d.zone.x0}, base at ${f2(d.stick.base.x)})`);
      await checkLayout(page, "landscape HUD");
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: PORTRAIT.safeArea });
      await page.setViewportSize({ width: 390, height: 844 });
      await sleep(500);
      const d2 = await dev(page);
      check(d2.fov > 60 && Math.abs(d2.aspect - 390 / 844) < 0.01, `back to portrait: vertical view ${f2(d2.fov)}°`);
      await checkLayout(page, "portrait HUD after rotating back");
    });
    checkErrors(p, "iPhone 13 portrait");
  } finally {
    await p.browser.close();
  }
}

// ───────────────────────── iPhone 13 横屏 ─────────────────────────

async function iphoneLandscape(server) {
  console.log("\n=== iPhone 13 landscape (device viewport), safe area left / right 47, bottom 21 ===");
  const dl = devices["iPhone 13 landscape"];
  const { p, page, t } = await mobile(server.url + `/?enter=1&now=${FOCUS_NOW}`, { device: dl, safeArea: LANDSCAPE.safeArea });
  try {
    await step("Landscape: HUD, tap a seat, focus card, wall panel", async () => {
      const d = await dev(page);
      check(d.touch && d.fov === 60, `landscape keeps 60° vertical (${f2(d.fov)}°, horizontal ${f2(d.hfov)}°)`);
      await sleep(400);
      await checkLayout(page, "landscape HUD");
      let found = await findStudySeat(page);
      for (let i = 0; i < 10 && !found; i++) {
        await t.drag(300, 150, 420, 150);
        await sleep(200);
        found = await findStudySeat(page);
      }
      if (!found) throw new Abort("no study seat can be tapped");
      await t.tap(found.p.x, found.p.y);
      await until(page, (s) => s.phase === "seated", 20000);
      await t.frames(3);
      check(await visible(page, "focus-card"), "tapping a seat sits down and opens the focus card");
      await sleep(400);
      await checkLayout(page, "landscape focus card");
      // 跳过 = 不写内容直接专注（规格 3.1）
      await t.tapEl("focus-skip");
      await t.frames(3);
      const g = await game(page);
      check(!(await visible(page, "focus-card")) && g.focusing === true && g.focusText === null, `Skip closes the card and focuses without a task (focusing ${g.focusing})`);
      await sleep(400);
      await checkLayout(page, "landscape focus timer");
      // 没写内容：休息直接起身（不问完成了吗）
      await t.tapEl("rest");
      await until(page, (s) => s.phase === "free", 15000);
      await sleep(500);
      const hint = await page.evaluate(() => document.querySelector('[data-testid="hint"]')?.textContent);
      check(hint === (await page.evaluate(() => window.__uiText("hintMoveTouch"))), `after standing up the touch hint is back (${hint})`);
      await checkLayout(page, "landscape HUD after resting");
      await t.tapEl("avatar-btn");
      await t.frames(3);
      await sleep(400);
      await checkLayout(page, "landscape profile");
      await t.tapEl("profile-close");
      await t.frames(2);
    });
    checkErrors(p, "iPhone 13 landscape");
  } finally {
    await p.browser.close();
  }
}

// ───────────────────────── Pixel 7（安卓，设备自己的视口 412 × 839） ─────────────────────────

async function pixel7(server) {
  console.log("\n=== Pixel 7 (412 x 839, DPR 2.625) ===");
  const { p, page, t } = await mobile(server.url + `/?enter=1&now=${FOCUS_NOW}`, { device: devices["Pixel 7"] });
  try {
    await step("Pixel 7: defaults, tap to walk, joystick, wall panel", async () => {
      const d = await dev(page);
      const q = await page.evaluate(() => window.__quality());
      check(d.touch && d.fpsCap === 30 && q.tier === "medium" && Math.abs(q.pixelRatio - 1) < 1e-9, `touch defaults (cap ${d.fpsCap}, tier ${q.tier}, pixel ratio ${q.pixelRatio})`);
      await sleep(400);
      await checkLayout(page, "Pixel 7 HUD");
      const me = await state(page);
      const f = await findFloor(page, me);
      if (!f) throw new Abort("no floor point");
      await t.tap(f.x, f.y);
      const end = await until(page, (s) => s.phase === "free" && dist(s, me) > 0.1, 8000);
      check(dist(end, f.pt) < 0.2, `tapping the floor walks there (${f2(dist(end, f.pt))} m off)`);
      const b = (await dev(page)).stick.base;
      const s0 = await state(page);
      await t.send("touchStart", [{ x: b.x, y: b.y, id: 3 }]);
      await t.send("touchMove", [{ x: b.x, y: b.y + 60, id: 3 }]);
      await sleep(500);
      const s1 = await state(page);
      await t.send("touchEnd", []);
      const back = { x: -Math.sin(s0.camYaw), z: -Math.cos(s0.camYaw) };
      const along = (s1.x - s0.x) * back.x + (s1.z - s0.z) * back.z;
      check(along > 0.3, `pulling the stick down walks backwards relative to the camera (${f2(along)} m)`);
    });
    checkErrors(p, "Pixel 7");
  } finally {
    await p.browser.close();
  }
}

// ───────────────────────── 音频：第一次点按解锁 ─────────────────────────

async function audioUnlock(server) {
  console.log("\n=== Audio unlock on the first tap (Chrome with --autoplay-policy=user-gesture-required) ===");
  // ?enter=1 跳过"进入"按钮：混音器开始时页面还没有过用户激活，就等"下一次手势"（state waiting，还没有 AudioContext）；
  // 第一次点按（pointerup / touchend / click；pointerdown 在触屏上不算）应该让它建好 AudioContext 并跑起来。
  // 设备模拟偶尔在页面脚本跑之前就给了用户激活（navigator.userActivation.hasBeenActive），那一页混音器直接开始了、测不到：换一页再来（最多 4 次）
  for (let attempt = 1; attempt <= 4; attempt++) {
    const { p, page, t } = await mobile(server.url + `/?enter=1&now=${FOCUS_NOW}`, { ...PORTRAIT, args: ["--autoplay-policy=user-gesture-required"] });
    try {
      await sleep(800);
      const a0 = await page.evaluate(() => window.__audio());
      if (a0.state !== "waiting") {
        console.log(`  info attempt ${attempt}: the page already had user activation (state ${a0.state}); trying a fresh page`);
        continue;
      }
      await step("The first tap starts the AudioContext", async () => {
        check(a0.context !== "running", `before any tap the mixer waits for a gesture (state ${a0.state}, context ${a0.context})`);
        const me = await state(page);
        const f = await findFloor(page, me, 0);
        await t.tap(f.x, f.y);
        const t0 = Date.now();
        let a = a0;
        while (Date.now() - t0 < 5000) {
          a = await page.evaluate(() => window.__audio());
          if (a.context === "running") break;
          await sleep(100);
        }
        check(a.context === "running", `after one tap the AudioContext is running (state ${a.state}, context ${a.context})`);
      });
      checkErrors(p, "audio unlock");
      return;
    } finally {
      await p.browser.close();
    }
  }
  check(false, "audio unlock: every page had user activation before the mixer started; the first-tap path was never exercised");
}

// ───────────────────────── 桌面默认不变 ─────────────────────────

async function desktopDefaults(server) {
  console.log("\n=== Desktop (mouse) defaults unchanged ===");
  const p = await openPage(server.url + `/?enter=1&now=${FOCUS_NOW}`);
  try {
    await step("Desktop: no touch UI, no global cap, high quality, 60° view", async () => {
      const page = p.page;
      const d = await dev(page);
      const q = await page.evaluate(() => window.__quality());
      check(d.touch === false && d.fpsCap === 60 && d.capped === false, `desktop is not a touch device and is not capped while walking (touch ${d.touch}, cap ${d.fpsCap}, capped ${d.capped})`);
      check(q.tier === "high" && d.fov === 60 && !d.stick.shown, `desktop starts on high with the 60° view and no joystick (tier ${q.tier}, fov ${d.fov})`);
      check(d.bubbles.maxShown === null, "the bubble budget is off on the desktop");
      const cls = await page.evaluate(() => document.documentElement.className);
      check(!/\btouch\b/.test(cls), `<html> has no touch class (${JSON.stringify(cls)})`);
      await page.locator('[data-testid="avatar-btn"]').click();
      await page.locator('[data-testid="profile-tab-settings"]').click();
      check((await page.locator('[data-testid="set-fps-all-30"]').count()) === 0, "the desktop settings have no frame-rate row (only the focus frame rate)");
      const hint = await page.evaluate(() => [document.querySelector('[data-testid="view"]')?.textContent]);
      check(hint[0] === undefined || hint[0].includes("(V)"), "the desktop view button keeps (V)");
    });
    checkErrors(p, "desktop");
  } finally {
    await p.browser.close();
  }
}

let server;
try {
  server = await serveDist();
  await iphonePortrait(server);
  await iphoneLandscape(server);
  await pixel7(server);
  await audioUnlock(server);
  await desktopDefaults(server);
} catch (e) {
  console.error(e);
  check(false, `script aborted: ${String(e?.message ?? e).split("\n")[0]}`);
} finally {
  await server?.close();
}
if (fails.length) {
  console.log(`\n${fails.length} check(s) failed:`);
  for (const f of fails) console.log("  - " + f.split("\n")[0]);
} else console.log("\nall mobile checks passed");
process.exit(fails.length ? 1 : 0);
