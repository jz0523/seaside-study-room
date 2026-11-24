// 用法：npm run e2e（会先构建）
// 用真实的键盘和鼠标走一遍整个玩法循环：走路 → 拖拽转镜头 → 悬停 → 点座位入座 → 切视角 → 起身 → 点地面走。
// 钩子只用来读状态和找屏幕坐标；所有动作都是真实输入。任何一条不过，退出码为 1。
import { serveDist, withPage } from "./lib/harness.mjs";

setTimeout(() => {
  console.error("tool timed out after 120 s");
  process.exit(2);
}, 120_000).unref();

// 与 src/i18n/strings.ts 保持一致（脚本不能 import TypeScript）。
const HINT_SIT = { zh: "点击入座", en: "Click to sit" };

const SEAT = "win-4";
const OTHER_SEAT = "win-5";
// win-4 的站位点：src/layout.ts 里 seat("win-4", ..., x = 1.6 + 3 * 10.8 / 7 ≈ 6.23, z = 8.85, SEA, approach 0.65)，
// 面朝 +z（SEA），站位点在座位身后 0.65 m：(6.23, 8.85 − 0.65) = (6.23, 8.2)。
const APPROACH = { x: 6.23, z: 8.2 };

const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};
const note = (msg) => console.log("  skip " + msg);
const f2 = (n) => n.toFixed(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Abort extends Error {}

let code = 0;
let server;
let pageErrors = null; // withPage 回调里拿到的 errors 数组：脚本自己抛错时也要把页面的报错打出来
try {
  server = await serveDist();
  try {
    await withPage(server.url + "/", async ({ page, errors }) => {
      pageErrors = errors;
      const state = () => page.evaluate(() => window.__state());
      const pickAt = (x, y) => page.evaluate(([a, b]) => window.__pickAt(a, b), [x, y]);
      const seatScreen = (id) => page.evaluate((i) => window.__seatScreen(i), id);
      const hold = async (key, ms) => {
        await page.keyboard.down(key);
        await page.waitForTimeout(ms);
        await page.keyboard.up(key);
      };
      const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
      // 在候选网格里找第一个拾取结果为 kind 的屏幕点。
      const findPick = async (kind, ys, xs = [640, 400, 880, 200, 1080, 540, 740]) => {
        for (const y of ys) for (const x of xs) if ((await pickAt(x, y)) === kind) return [x, y];
        return null;
      };
      const hintText = () => page.evaluate(() => document.querySelector('[data-testid="hint"]')?.textContent ?? null);
      const cursor = () => page.evaluate(() => getComputedStyle(document.getElementById("scene")).cursor);
      const standBtn = page.locator('[data-testid="stand"]');
      const viewBtn = page.locator('[data-testid="view"]');
      // 每 stepMs 取一次状态直到 pred 成立（limitMs 超时抛错）；返回全部样本。
      const sampleUntil = async (pred, { stepMs = 100, limitMs = 30000, t0 = Date.now() } = {}) => {
        const samples = [];
        for (;;) {
          const t = Date.now() - t0;
          const s = await page.evaluate(() => ({ ...window.__state(), hint: !!document.querySelector('[data-testid="hint"]') }));
          samples.push({ ...s, t });
          if (pred(s)) return samples;
          if (t > limitMs) throw new Error(`timed out after ${limitMs} ms; last state ${JSON.stringify(s)}`);
          await sleep(stepMs);
        }
      };
      const dedupe = (xs) => xs.filter((x, i) => i === 0 || x !== xs[i - 1]);

      // 1. 起点
      let s = await state();
      check(
        s.phase === "free" && s.mode === "third" && s.seatId === null && Math.abs(s.x - 1.2) < 0.05 && Math.abs(s.z - 5) < 0.05,
        `start: free, third person, no seat, at the spawn (${f2(s.x)}, ${f2(s.z)})`,
      );

      // 2. 键盘走路：出生时面朝 +x，W 向前；D 向镜头右侧。main.ts 里 右 = (−cos yaw, sin yaw)，yaw = π/2 时为 +z
      //（three.js 里朝 +x 看，右手边就是 +z），所以 D 让 z 变大。
      let a = await state();
      await hold("KeyW", 600);
      let b = await state();
      check(b.x - a.x > 0.8, `W walks forward: x ${f2(a.x)} → ${f2(b.x)} (+${f2(b.x - a.x)} m)`);
      a = b;
      await hold("KeyD", 400);
      b = await state();
      check(b.z - a.z > 0.4, `D walks to the camera's right (+z at the initial yaw): z ${f2(a.z)} → ${f2(b.z)} (+${f2(b.z - a.z)} m)`);

      // 3. 拖拽转镜头不走路
      a = await state();
      await page.mouse.move(640, 100);
      await page.mouse.down();
      await page.mouse.move(700, 100, { steps: 6 });
      await page.mouse.move(760, 100, { steps: 6 });
      await page.mouse.up();
      b = await state();
      check(dist(a, b) < 0.01 && b.phase === "free", `dragging the camera does not walk (moved ${f2(dist(a, b))} m, phase ${b.phase})`);
      // 拖回去，让后面的座位仍在画面里（也再验证一次）。
      await page.mouse.move(760, 100);
      await page.mouse.down();
      await page.mouse.move(700, 100, { steps: 6 });
      await page.mouse.move(640, 100, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(900);
      b = await state();
      check(dist(a, b) < 0.01 && b.phase === "free", `dragging back does not walk either (moved ${f2(dist(a, b))} m)`);

      // 4. 悬停
      const lang = await page.evaluate(() => document.documentElement.lang);
      const expectedHint = HINT_SIT[lang];
      if (!expectedHint) throw new Abort(`unknown page language "${lang}"`);
      let pt = await seatScreen(SEAT);
      const picked = await pickAt(pt.x, pt.y);
      check(picked === `seat:${SEAT}`, `${SEAT} is clickable from here (pick at ${Math.round(pt.x)},${Math.round(pt.y)} = ${picked})`);
      if (picked !== `seat:${SEAT}`)
        throw new Abort(`${SEAT} is not clickable from this viewpoint (pick = ${picked}); the seat is hidden or off-screen`);
      await page.mouse.move(pt.x, pt.y, { steps: 4 });
      await page.waitForTimeout(200);
      const hint = await hintText();
      const cur = await cursor();
      check(hint === expectedHint, `hovering a seat shows "${expectedHint}" (lang ${lang}); hint = ${JSON.stringify(hint)}`);
      check(cur === "pointer", `hovering a seat gives a pointer cursor (cursor = ${cur})`);
      const floorPt = await findPick("floor", [650, 600, 550, 500]);
      check(floorPt !== null, "found a floor point to move the mouse to");
      if (floorPt) {
        await page.mouse.move(floorPt[0], floorPt[1], { steps: 4 });
        await page.waitForTimeout(200);
        const cur2 = await cursor();
        check(cur2 === "default", `hovering the floor gives the default cursor (cursor = ${cur2})`);
      }

      // 5. 点击入座
      pt = await seatScreen(SEAT);
      const again = await pickAt(pt.x, pt.y);
      if (again !== `seat:${SEAT}`) throw new Abort(`${SEAT} moved off the pick point before the click (pick = ${again})`);
      const t0 = Date.now();
      await page.mouse.click(pt.x, pt.y);
      const samples = await sampleUntil((x) => x.phase === "seated", { t0 });
      const phases = dedupe(samples.map((x) => x.phase));
      check(phases.join(">") === "path>sitting>seated", `phase sequence is path > sitting > seated (saw ${phases.join(" > ")}, ${samples.length} samples)`);
      // 严格比较是安全的：main.ts 的同一个 step 里先改阶段再 rig.enterSeat，页面不可能观察到“sitting + 旧模式”。
      const firstSitting = samples.find((x) => x.phase === "sitting");
      check(firstSitting?.mode === "first", `mode is first in the first "sitting" sample (${firstSitting ? `at ${firstSitting.t} ms, mode ${firstSitting.mode}` : "no sitting sample"})`);
      const leaked = samples.filter((x) => x.t > 200 && (x.phase === "path" || x.phase === "sitting") && x.hint);
      check(leaked.length === 0, `no hint while walking to / sitting down (${leaked.length} offending sample(s))`);
      s = await state();
      check(s.phase === "seated" && s.seatId === SEAT, `seated at ${SEAT} after ${samples.at(-1).t} ms (phase ${s.phase}, seat ${s.seatId})`);
      check(await standBtn.isVisible(), "the stand button is visible");

      // 6. 入座后
      a = await state();
      await hold("KeyW", 400);
      s = await state();
      check(
        s.phase === "seated" && s.seatId === SEAT && dist(a, s) < 0.01,
        `movement keys do nothing while seated (phase ${s.phase}, seat ${s.seatId}, moved ${f2(dist(a, s))} m)`,
      );
      await page.keyboard.press("KeyV");
      check((await state()).mode === "third", "V switches to third person while seated");
      await page.keyboard.press("KeyV");
      check((await state()).mode === "first", "V switches back to first person");
      await page.waitForTimeout(400);
      const pt5 = await seatScreen(OTHER_SEAT);
      const pick5 = await pickAt(pt5.x, pt5.y);
      if (pick5 === `seat:${OTHER_SEAT}`) {
        await page.mouse.click(pt5.x, pt5.y);
        await page.waitForTimeout(500);
        s = await state();
        check(s.phase === "seated" && s.seatId === SEAT, `clicking ${OTHER_SEAT} while seated does nothing (phase ${s.phase}, seat ${s.seatId})`);
      } else note(`clicking ${OTHER_SEAT} while seated: not clickable from the seat (pick = ${pick5})`);

      // 7. 起身
      const t1 = Date.now();
      await standBtn.click();
      const stand = await sampleUntil((x) => x.phase === "free", { stepMs: 50, limitMs: 15000, t0: t1 });
      const firstStanding = stand.find((x) => x.phase === "standing");
      // leaveSeat 在点击后的下一帧才执行，所以第一个 standing 样本可能还是旧模式：
      // 断言意图 —— 模式在第一个 standing 样本之后 150 ms 内、且仍在 standing 阶段时变成 third。
      const toThird = firstStanding && stand.find((x) => x.phase === "standing" && x.mode === "third");
      check(
        !!toThird && toThird.t - firstStanding.t <= 150,
        firstStanding
          ? `mode becomes third within 150 ms of "standing" and before "free" (${toThird ? `${toThird.t - firstStanding.t} ms after the first standing sample` : "never, while standing"})`
          : "no standing sample observed",
      );
      const free = stand.at(-1);
      check(free.seatId === null, `standing up frees the seat (seat ${free.seatId})`);
      check(!(await standBtn.isVisible()), "the stand button is hidden again");
      const off = Math.hypot(free.x - APPROACH.x, free.z - APPROACH.z);
      check(off < 0.1, `stood up at ${SEAT}'s approach point (${f2(free.x)}, ${f2(free.z)}; ${f2(off)} m from it)`);

      // 8. HUD 不吞点击也不漏点击
      a = await state();
      await viewBtn.click();
      await page.waitForTimeout(500);
      b = await state();
      check(b.mode === "first", `view button toggles to first person (mode ${b.mode})`);
      check(dist(a, b) < 0.01, `the HUD click did not walk the player (moved ${f2(dist(a, b))} m)`);
      await viewBtn.click();
      await page.waitForTimeout(300);
      check((await state()).mode === "third", "view button toggles back to third person");
      a = await state();
      await hold("KeyW", 250);
      b = await state();
      check(dist(a, b) > 0.35, `W still walks after clicking a button (moved ${f2(dist(a, b))} m)`);

      // 9. 点地面走路
      await page.waitForTimeout(900);
      const fp = await findPick("floor", [680, 640, 600, 560, 520, 480]);
      check(fp !== null, "found a floor point on screen");
      if (fp) {
        a = await state();
        await page.mouse.click(fp[0], fp[1]);
        let moved = 0;
        const tw = Date.now();
        while (Date.now() - tw < 3000 && moved <= 0.3) {
          await page.waitForTimeout(100);
          moved = dist(a, await state());
        }
        check(moved > 0.3, `clicking the floor walks there: moved ${f2(moved)} m within 3 s`);
        // 点击后必须先进入 path，再在 3 s 内回到 free。
        const walk = [];
        const tp = Date.now();
        for (;;) {
          const x = await state();
          walk.push(x.phase);
          if (walk.includes("path") && x.phase === "free") break;
          if (Date.now() - tp > 3000) break;
          await page.waitForTimeout(50);
        }
        const sawPath = walk.includes("path");
        check(
          sawPath && walk.at(-1) === "free",
          `the click starts a walk (phase path) and it ends in free within 3 s (${sawPath ? `${Date.now() - tp} ms` : "never left free"}; last phase ${walk.at(-1)})`,
        );
      }

      // 10. 点非可走物体无反应
      await page.waitForTimeout(300);
      const np = await findPick("none", [30, 60, 100, 160, 220], [640, 400, 880, 200, 1080]);
      check(np !== null, "found a non-walkable point (ceiling / wall) on screen");
      if (np) {
        a = await state();
        await page.mouse.click(np[0], np[1]);
        await page.waitForTimeout(500);
        b = await state();
        check(dist(a, b) < 0.01 && b.phase === "free", `clicking a non-walkable point does nothing (moved ${f2(dist(a, b))} m, phase ${b.phase})`);
      }
    });
    // 11. 没有错误：withPage 在 fn 之后若收集到页面错误会抛出
    check(true, "no page errors or console errors/warnings");
  } catch (e) {
    const msg = String(e?.message ?? e);
    if (msg.startsWith("page reported errors:")) check(false, "no page errors or console errors/warnings\n" + msg);
    else {
      console.error(e instanceof Abort ? msg : e);
      check(false, `script aborted: ${msg.split("\n")[0]}`);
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
process.exit(code || (fails.length ? 1 : 0));
