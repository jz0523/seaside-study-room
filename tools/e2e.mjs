// 用法：npm run e2e（会先构建）
// 用真实的键盘和鼠标走一遍整个玩法循环：走路 → 拖拽转镜头 → 悬停 → 点座位入座 → 切视角 → 起身 → 点地面走 → 点墙。
// 钩子只用来读状态和找屏幕坐标（__world / __project / __pickAt / __pickPoint / __seatScreen / __uiText）；所有动作都是真实输入。
// 脚本不写死任何布局：出生点、座位、站位点都从 __world() 读，座位在运行时挑第一个从当前视角点得到的。任何一条不过，退出码为 1。
// 窗边座位（group "win"，M2a 起是真模型）另有专门的一步：必须有一把点得中、坐得下，正常页和降级页（?assets=fail）各跑一遍。
// M2c 起休息室的三类座位（沙发、懒人沙发、吧台凳）也各有一步：先用真实的点击从图书馆走进休息室，再点座位；最后点地面走到茶水台前的站位点。
// M2c 批次 B：露台的躺椅也是真模型——走上露台，点靠背坐下一次、起身、再点垫子坐下一次。正常页面上灰盒不再画任何家具。
// M4 批次 B：进入画面（?enter=1 跳过它；"Entry screen" 一步专门走一遍真的"进入"按钮）；坐到学习座位上会弹专注卡片，专注时"起身"换成"休息"。
// 专注流程（卡片 → 专注 → 打卡盖章 → 休息与完成询问 → 占座道具与回座 → 占座到期 → "还在吗" → 关页面补记）、番茄钟、存档损坏、
// localStorage 不可用各有自己的一页；游戏时钟用 ?now= 固定起点、__advanceClock 快进，__tick 让流程立刻按新的时间走一次。
// M4 批次 C：场景里有 6 个 NPC，和玩家共用座位表。挑座位的地方一律跳过别人（NPC）坐着 / 保留着 / 正走过去的座位（c.takenSeats）；
// 占座道具和保留的检查只看玩家自己的座位（NPC 离座时他们的座位上也摆道具）。"NPC" 一页：6 个人、约 4 个在专注、点 NPC 的座位不入座、
// 悬停提示"有人"、快进后有人换了状态走到别处、离座的 NPC 座位上有占座道具、头顶气泡。
// M4 批次 D：专注流程那一页最后打开主页（完成记录、时长、日历、标完成 / 删除、改名、换装、刷新后保留、切换语言、设置）；
// "分享墙和茶水台"一页：点软木板走过去开便利贴面板、贴一张（3D 墙上多一张、刷新后还在、能撕掉）、点茶水台走过去喝茶。面板里的键盘和焦点（D4）跟着检查。
// M5 批次 A："音频"一页：点"进入"之前没有任何音频请求；进入后音乐和海浪在播（读 __audio()，无头浏览器里听不到）、雨声默认不下载；
// 设置里拖音量滑块 gain 立刻变、音量 0 暂停；坐下 / 起身调了音效、没有音效文件时不发请求；走进休息室、露台海浪的低通和音量跟着变；
// 曲间交叉和循环接缝（用 __audioSeek 拨到接近结尾）。?audio=fail 一页：音频不可用时照常能专注、恰好一条警告。
// M5 批次 B："画质"一页：喂假的帧间隔（__qualityFeed）验证掉档、冷却、回升、退避，像素比和 NPC 描边跟着变，冻结时固定 high；
// "换座位"一页：专注中点别的座位先问"完成了吗"、起身、走过去坐下；"往返缓存"一页（打开 bfcache）：导航走再后退，离开的时间不算专注，
// 离开时别的页面写了存档 / 另一个标签页写了存档都提示"已在别的标签页打开"。设置、删事项、撕便利贴之后各刷新一次，核对磁盘上的存档。
// M5 批次 C：降级路径逐一真实触发——家具 / 小人的 GLB、音频清单、音频文件用 page.route 真的回 404；WebGL 不可用（?webgl=fail 和 Chrome 的
// --disable-webgl：说明页，中英各看一次、截图 shots/webgl-notice*.png）；localStorage 真的塞满。每页控制台恰好一条有意义的警告。
// 静态站点：dist/ 里只有复制后的英文音频名；把 dist/ 挂在 /some/sub/path/ 下（tools/serve-dist.mjs）走一遍主流程，并量首屏下载（不含音频）。
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { ROOT, openPage, serveDist, withPage } from "./lib/harness.mjs";

// 总时限 120 → 180 s（M2c 批次 A）：多了从图书馆走进休息室的一段、三类座位和茶水台站位点；空闲的机器上整个脚本实测 69 s（含构建），
// 机器忙的时候 M2b 的版本就到过 80–120 s（tools/gate.json 的 changelog），所以把余量留回来。
// 180 → 240 s（M2c 批次 B）：多了走上露台、在躺椅上坐两次、再走回茶水台的一段。
// 240 → 420 s（M4 批次 B）：多了专注流程、番茄钟、存档损坏、存储不可用四个页面，以及两个降级页上的专注。
// 420 s 不变（M4 批次 C）：多了 NPC 一页（约 15 s）。
// 420 → 540 s（M4 批次 D）：多了主页的三步（含一次刷新）和分享墙 / 茶水台一页（从图书馆走到休息室东墙两次、刷新一次）。
// 540 → 660 s（M5 批次 A）：多了音频一页（走进休息室和露台、等两次交叉淡化）和 ?audio=fail 一页。
// 660 → 780 s（M5 批次 B）：多了画质、换座位、往返缓存 / 两个标签页三页，以及设置和便利贴之后各一次刷新。
// 780 → 1020 s（M5 批次 C）：多了 8 页（家具 / 小人 / 音频清单 / 音频文件真的 404、WebGL 两页（其中一页刷新两次）、localStorage 满、子路径下的主流程），
// 这几页单独跑实测约 3 分钟。
setTimeout(() => {
  console.error("tool timed out after 1020 s");
  process.exit(2);
}, 1_020_000).unref();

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
  // 离座的按钮：休息位上是"起身"（stand），专注时是"休息"（rest，M4）
  c.standBtn = page.locator('[data-testid="stand"], [data-testid="rest"]');
  c.el = (id) => page.locator(`[data-testid="${id}"]`);
  c.visible = (id) => c.el(id).isVisible();
  c.game = () => page.evaluate(() => window.__game());
  c.save = () => page.evaluate(() => window.__save());
  // 游戏时钟往前拨 ms，立刻 tick 一次，再等两帧（store → Preact 重画）
  c.advance = async (ms) => {
    await page.evaluate((m) => {
      window.__advanceClock(m);
      window.__tick();
    }, ms);
    await c.frames(2);
  };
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
        log.push({ phase: st.phase, mode: st.mode, hint: !!document.querySelector('[data-testid="hint"]'), clip: window.__avatar().clip });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      window.__hintWatch = () => {
        on = false;
        return log;
      };
    });
  c.stopHintWatch = () => page.evaluate(() => window.__hintWatch());
  // 玩家的小人：是不是真角色、正在播哪个片段（M3 批次 B）
  c.avatar = () => page.evaluate(() => window.__avatar());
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
  // M4 批次 C：别人（NPC）坐着、保留着或正走过去的座位（玩家点了不会入座）。
  c.takenSeats = async () => new Set((await page.evaluate(() => window.__seats())).holds.filter((h) => h.occupantId !== "player").map((h) => h.seatId));
  // 第一个从当前视角点得到的、没有别人的座位（可限定类型、排除某座位）。
  c.clickableSeat = async ({ kind, exclude } = {}) => {
    const taken = await c.takenSeats();
    for (const s of world.seats) {
      if ((kind && s.kind !== kind) || s.id === exclude || taken.has(s.id)) continue;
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
  const a = await c.avatar();
  check(a.real === true && a.clip === "idle" && a.look !== null && s.avatarVisible === true, `start: the player is the real avatar, visible, playing idle (real ${a.real}, clip ${a.clip}, visible ${s.avatarVisible})`);
  // 启动失败兜底（index.html 里主模块之前的普通脚本）：正常启动时什么都不显示
  check((await c.page.locator("#boot-error").count()) === 0, "a normal boot shows no boot-error card");
}

// 启动失败兜底：主 JS 回 404 时屏幕上是一张奶油色的错误卡片（#boot-error），写着哪个文件没加载到，而不是白屏。
// 用自己的浏览器（openPage 等 window.__ready，这一页永远等不到）
async function checkBootError(server) {
  console.log("\nBoot error card (the main JS answers 404)");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H } });
    const thrown = [];
    page.on("pageerror", (e) => thrown.push(String(e)));
    let hit = 0;
    await page.route("**/assets/index-*.js", (r) => {
      hit++;
      return r.fulfill({ status: 404, contentType: "text/plain", body: "not found (e2e)" });
    });
    await page.goto(server.url + "/?enter=1");
    const card = await page
      .waitForSelector("#boot-error", { timeout: 10000 })
      .then(() =>
        page.evaluate(() => {
          const el = document.getElementById("boot-error");
          const r = el.getBoundingClientRect();
          return { text: el.textContent, bg: getComputedStyle(el).backgroundColor, w: r.width, h: r.height, top: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.id };
        }),
      )
      .catch(() => null);
    check(hit > 0, `the main JS request was answered with 404 (${hit} requests)`);
    check(card !== null && card.text.includes("Could not load") && /assets\/index-[^/]*\.js/.test(card.text), `the page shows #boot-error naming the file (${JSON.stringify(card?.text)})`);
    check(card !== null && card.bg === "rgb(255, 248, 236)" && card.w > 100 && card.h > 20 && card.top === "boot-error", `the card is cream and on top, not a white page (${JSON.stringify(card && { bg: card.bg, w: card.w, h: card.h, top: card.top })})`);
    check(thrown.length === 0, `the boot-error script itself throws nothing (${thrown.join(" | ") || "none"})`);
  } finally {
    await browser.close();
  }
}

// 坐到每一类家具上播的片段（src/avatar/clips.ts 的 SEAT_FIT；单测核对那张表，这里核对页面上真的播了它）
const SEAT_CLIP = { chair: "write", chairLow: "write", armchair: "reclineSofa", stool: "sitIdle", sofa: "reclineSofa", bean: "reclineBean", lounger: "recline" };
// 入座后等交叉淡入过去，再读片段名
async function checkSeatedClip(c, seat) {
  await c.frames(3);
  const a = await c.avatar();
  check(a.clip === SEAT_CLIP[seat.fixture], `seated on a "${seat.fixture}" (${seat.id}) the avatar plays ${SEAT_CLIP[seat.fixture]} (clip ${a.clip})`);
}

// 家具库的资产 id 以 manifest 为准（src/world/assets.test.ts 保证它与 ASSET_SPECS 的键集合相同）
const ASSET_IDS = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "public/assets/models/furniture.manifest.json"), "utf8")));

// 有真模型的座位家具类型（src/world/placements.ts 的 FIXTURE_ASSET）：每一类都要点得中、坐得下，"挑一个能用的"不算覆盖
const MODEL_FIXTURES = ["chairLow", "chair", "armchair", "stool", "bean"];
// 图书馆里的三类从出生点附近就点得到；休息室的要先走过去（按这个顺序：沙发在北墙和西墙，懒人沙发在中间，吧台凳在南窗前）
const LIBRARY_FIXTURES = ["chairLow", "chair", "armchair"];
const LOUNGE_FIXTURES = ["sofa", "bean", "stool"];
// 沙发的座位在沙发本体上（没有 FIXTURE_ASSET）：被真模型取代的是这两个障碍物
const SOFA_OBSTACLES = ["sofa-a", "sofa-b"];
// 躺椅的座位也在家具本体上；它的障碍物和座位同名（lounger-1…3），所以 covered 里查座位 id 就行

async function stepAssets(c) {
  const a = await c.page.evaluate(() => window.__assets());
  check(a.loaded === true, `the furniture GLB is loaded (loaded ${a.loaded})`);
  const missing = ASSET_IDS.filter((id) => !a.ids.includes(id));
  check(ASSET_IDS.length === 42 && missing.length === 0, `all ${ASSET_IDS.length} assets are in the library (missing: ${missing.join(", ") || "none"})`);
  // 逐件降级：有真模型的座位 / 障碍物不能再画灰盒占位（否则两样东西叠在一起，画面里是淡紫色的盒子套着木椅子）。
  // covered = 被真模型取代的布局 id，graybox = 灰盒实际画了占位盒的布局 id，都由页面报告；这里不写死任何 id。
  // 图书馆的三类座位（窗边椅、长桌椅、扶手椅）和休息室的吧台凳、懒人沙发全部是真模型：按 fixture 从 __world() 取，不写死 id
  for (const fixture of MODEL_FIXTURES) {
    const ids = c.world.seats.filter((s) => s.fixture === fixture).map((s) => s.id);
    const notCovered = ids.filter((id) => !a.covered.includes(id));
    check(ids.length > 0 && notCovered.length === 0, `every "${fixture}" seat has a real model (${ids.length} seats; without one: ${notCovered.join(", ") || "none"})`);
  }
  const sofasMissing = SOFA_OBSTACLES.filter((id) => !a.covered.includes(id));
  check(sofasMissing.length === 0, `both sofas are real models (without one: ${sofasMissing.join(", ") || "none"})`);
  const loungers = c.world.seats.filter((s) => s.fixture === "lounger").map((s) => s.id);
  const loungersMissing = loungers.filter((id) => !a.covered.includes(id));
  check(loungers.length > 0 && loungersMissing.length === 0, `every lounger is a real model (${loungers.length} loungers; without one: ${loungersMissing.join(", ") || "none"})`);
  const both = a.graybox.filter((id) => a.covered.includes(id));
  check(both.length === 0, `no graybox placeholder is drawn for an item that has a real model (${a.covered.length} covered, ${a.graybox.length} graybox; both: ${both.join(", ") || "none"})`);
  // M2c 批次 B 起每件家具都有真模型：家具加载成功的页面上灰盒一个盒子都不画（原来这里要求 graybox 非空——那时露台还是占位盒）
  check(a.graybox.length === 0, `with the furniture loaded the graybox draws nothing (still drawn: ${a.graybox.join(", ") || "none"})`);
}

async function stepKeyboardWalk(c) {
  const fwd = (yaw) => ({ x: Math.sin(yaw), z: Math.cos(yaw) });
  const right = (yaw) => ({ x: -Math.cos(yaw), z: Math.sin(yaw) });
  await c.watchHint();
  const w = await c.holdUntilMoved("KeyW", fwd, 0.8);
  const walkLog = await c.stopHintWatch();
  const walking = walkLog.filter((x) => x.clip === "walk").length;
  check(walking >= 5 && walkLog.every((x) => x.clip === "walk" || x.clip === "idle"), `while W is held the avatar plays walk (${walking} of ${walkLog.length} frames; clips ${dedupe(walkLog.map((x) => x.clip)).join(" > ")})`);
  await c.page.waitForTimeout(300);
  const stopped = await c.avatar();
  check(stopped.clip === "idle", `after the key is released the avatar is back in idle (clip ${stopped.clip})`);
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
  // 2026-11-28 起坐下保持当前视角。这一页接下来测的是第一人称的座位视线（checkSeatedView、Seated 一步的"视线跟着鼠标走"），
  // 所以点了座位之后、走过去的路上按 V 切到第一人称；第三人称坐下另有一步（"Sitting keeps the view"）
  await c.page.keyboard.press("KeyV");
  const chosen = (await c.state()).mode;
  const samples = await c.sampleUntil((x) => x.phase === "seated", { t0 });
  const hintLog = await c.stopHintWatch();
  const phases = dedupe(samples.map((x) => x.phase));
  check(phases.join(">") === "path>sitting>seated", `phase sequence is path > sitting > seated (saw ${phases.join(" > ")}, ${samples.length} samples)`);
  // 坐下保持视角：每一个 sitting / seated 样本都是坐下前选的那个模式（这里是第一人称）
  const firstSitting = samples.find((x) => x.phase === "sitting");
  const seatedModes = dedupe(samples.filter((x) => x.phase === "sitting" || x.phase === "seated").map((x) => x.mode));
  check(chosen === "first" && firstSitting?.mode === "first" && seatedModes.join() === "first", `sitting down keeps the mode chosen before (first): first "sitting" sample ${firstSitting ? `at ${firstSitting.t} ms, mode ${firstSitting.mode}` : "missing"}; modes while sitting / seated: ${seatedModes.join(" > ")}`);
  // 逐帧（不是每 100 ms 一次）、没有 t > 200 的豁免：任何一帧里阶段是 path / sitting 而 HUD 在显示提示都算
  const leaked = hintLog.filter((x) => (x.phase === "path" || x.phase === "sitting") && x.hint);
  const walking = hintLog.filter((x) => x.phase === "path" || x.phase === "sitting").length;
  check(walking >= 10 && leaked.length === 0, `no hint while walking to / sitting down (${leaked.length} offending of ${walking} frames in path / sitting)`);
  // 动作跟着阶段走：走过去的每一帧是 walk（起步和拐弯的头一两帧可以还是 idle），入座的每一帧是 sit
  const pathClips = hintLog.filter((x) => x.phase === "path").map((x) => x.clip);
  const sitClips = hintLog.filter((x) => x.phase === "sitting").map((x) => x.clip);
  check(pathClips.filter((x) => x === "walk").length >= pathClips.length - 3 && pathClips.every((x) => x === "walk" || x === "idle"), `walking to the seat plays walk (${pathClips.filter((x) => x === "walk").length} of ${pathClips.length} path frames)`);
  check(sitClips.length >= 10 && sitClips.every((x) => x === "sit"), `sitting down plays sit on every frame (${sitClips.filter((x) => x === "sit").length} of ${sitClips.length} sitting frames)`);
  await checkSeatedClip(c, seat);
  const s = await c.state();
  check(s.phase === "seated" && s.seatId === seat.id, `seated at ${seat.id} after ${samples.at(-1).t} ms (phase ${s.phase}, seat ${s.seatId})`);
  // M4：学习座位上坐下后先弹专注卡片（原来这里查"起身按钮出现"）；Esc = 跳过，照样进入专注，离座的按钮是"休息"
  await c.frames(2);
  check(await c.visible("focus-card"), "sitting at a study seat opens the focus card");
  await c.page.keyboard.press("Escape");
  await c.frames(2);
  check(!(await c.visible("focus-card")) && (await c.standBtn.isVisible()), "Esc skips the card into focus and the leave-seat button (rest) is visible");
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
// 上一步结束时还坐着：先起身（按钮），等回到自由状态、镜头拉回第三人称。返回起身后的状态。
async function standIfSeated(c) {
  let s0 = await c.state();
  if (s0.phase === "seated") {
    // M4：学习座位上可能还开着专注卡片（Esc = 跳过 → 专注），点"休息"后若写过内容会问"完成了吗"（答"还没"）
    if (await c.visible("focus-card")) {
      await c.page.keyboard.press("Escape");
      await c.frames(2);
    }
    await c.standBtn.click();
    await c.frames(2);
    if (await c.visible("done-ask")) await c.el("done-no").click();
    await c.sampleUntil((x) => x.phase === "free", { stepMs: 50, limitMs: 15000 });
    await c.page.waitForTimeout(800);
    s0 = await c.state();
  }
  // 2026-11-28 起起身保持视角：第一人称坐下的步骤起身后还是第一人称。后面的步骤从第三人称找座位、找地面，所以切回去
  if (s0.mode === "first") {
    await c.page.keyboard.press("KeyV");
    await c.page.waitForTimeout(800);
    s0 = await c.state();
  }
  return s0;
}

// 用真实的点击走到离 target（世界 x、z）不超过 radius 的地方：每一段先把镜头拖向目标，再在屏幕上扫一遍地面点，点离目标最近的那个，等走完。
// 给休息室的步骤用：从图书馆看过去，休息室的座位隔着门洞和长桌，不保证点得到；走进去再点。走不到（连续两段没有靠近）就中止。
async function walkNear(c, target, radius, what) {
  let s = await c.state();
  for (let leg = 0; leg < 8 && dist(s, target) > radius; leg++) {
    const turn = adiff(Math.atan2(target.x - s.x, target.z - s.z), s.camYaw); // 镜头前方是 (sin yaw, cos yaw)
    if (Math.abs(turn) > 0.2) {
      const px = Math.max(-600, Math.min(600, -turn / DRAG_RAD_PER_PX)); // 拖 dx 像素，镜头转 −dx × DRAG_RAD_PER_PX
      await c.drag(640 - px / 2, 330, 640 + px / 2, 330);
      await c.page.waitForTimeout(350);
    }
    let best = null;
    for (const y of [700, 650, 600, 550, 500, 450, 400, 360]) {
      for (let x = 100; x <= 1180; x += 90) {
        const t = await c.pickPoint(x, y);
        if (!t || !(await c.reachable(x, y))) continue;
        if (!best || dist(t, target) < dist(best.t, target)) best = { x, y, t };
      }
    }
    if (!best || dist(best.t, target) > dist(s, target) - 0.4) throw new Abort(`cannot get closer to ${what} by clicking the floor (at ${f2(s.x)}, ${f2(s.z)}, ${f2(dist(s, target))} m away)`);
    await c.page.mouse.click(best.x, best.y);
    await c.sampleUntil((x) => x.phase === "free" && x.t > 150, { stepMs: 50, limitMs: 15000 });
    await c.page.waitForTimeout(600); // 镜头跟上
    s = await c.state();
  }
  if (dist(s, target) > radius) throw new Abort(`still ${f2(dist(s, target))} m from ${what} after 8 walks`);
  return s;
}

async function stepSeatClass(c, fixture, what, { walkFirst = false, group = null } = {}) {
  const wins = c.world.seats.filter((x) => x.fixture === fixture && (group === null || x.group === group));
  check(wins.length > 0, `the layout has "${fixture}" seats${group ? ` in group "${group}"` : ""}: ${wins.length}`);
  if (!wins.length) return;
  let s0 = await standIfSeated(c);
  if (s0.phase !== "free") throw new Abort(`the "${fixture}" seat step needs a free player (phase ${s0.phase}, seat ${s0.seatId})`);
  if (walkFirst) {
    // 走到离这一类最近的座位的入座点 3 m 以内（真实点击地面）
    const near = wins.reduce((b, x) => (dist(x.approach, s0) < dist(b.approach, s0) ? x : b));
    s0 = await walkNear(c, near.approach, 3, `the "${fixture}" seats`);
    console.log(`  info walked to (${f2(s0.x)}, ${f2(s0.z)}), ${f2(dist(s0, near.approach))} m from ${near.id}'s approach point`);
  }
  const pick = async () => {
    const taken = await c.takenSeats();
    for (const s of wins) {
      if (taken.has(s.id)) continue;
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
  // checkSeatedView 测的是第一人称的座位视线（眼高、隐藏自己）：2026-11-28 起坐下保持当前视角，所以点了座位之后、走过去的路上切到第一人称
  if ((await c.state()).mode === "third") await c.page.keyboard.press("KeyV");
  await c.sampleUntil((x) => x.phase === "seated", { t0 });
  const s = await c.state();
  check(s.phase === "seated" && s.seatId === seat.id, `the "${fixture}" seat ${seat.id} (${what}) is clickable and sit-able (phase ${s.phase}, seat ${s.seatId})`);
  if (c.realAvatar !== false) await checkSeatedClip(c, seat);
  await checkSeatedView(c, seat);
  // 休息位（没有专注卡片、不专注）：右上角的视角按钮坐着时照样能用，两个方向都行；第三人称时镜头在身后、小人看得见
  if (seat.kind !== "study" && (await c.viewBtn.isVisible())) {
    await c.viewBtn.click();
    const t = await settledBehind(c);
    check(t.mode === "third" && t.avatarVisible === true && t.seatViewYaw !== null && Math.abs(adiff(t.camYaw, t.seatViewYaw)) < 1e-6, `seated on ${seat.id}, the view button switches to third person: behind the player (view yaw ${f2(t.seatViewYaw)} vs seat ${f2(seat.yaw)}), figure visible ${t.avatarVisible}`);
    await c.viewBtn.click();
    await c.page.waitForTimeout(900);
    const f = await c.state();
    check(f.mode === "first" && f.avatarVisible === false && Math.abs(adiff(f.camYaw, seat.yaw)) <= SEATED_YAW_RANGE + 1e-6, `and back to first person, within the seat's look limit (yaw off the seat ${f2(adiff(f.camYaw, seat.yaw))})`);
  }
}

// 露台的躺椅（M2c 批次 B）：座位在躺椅本体上（和沙发一样没有单独的椅子）。先用真实的点击走上露台，然后同一类座位坐两次——
// 一次点靠背（座位身后 0.45 m、比座面高 0.17 m 的那一点），一次点脚那一段的垫子（座位前方 0.75 m、偏向坐着的人的右手边 0.15 m：毛巾搭在另一边）。
// 两个落点都按座位的位置和朝向从 __world() 推出来，不写死坐标；每次都要求那一点的拾取结果就是这个座位，点了能坐下。
const LOUNGER_SPOTS = [
  { what: "backrest", along: -0.45, side: 0, up: 0.17 },
  { what: "foot cushion", along: 0.75, side: 0.15, up: 0.0 },
];
async function stepLounger(c) {
  const seats = c.world.seats.filter((x) => x.fixture === "lounger");
  check(seats.length > 0, `the layout has "lounger" seats: ${seats.length}`);
  if (!seats.length) return;
  let s0 = await standIfSeated(c);
  if (s0.phase !== "free") throw new Abort(`the lounger step needs a free player (phase ${s0.phase}, seat ${s0.seatId})`);
  // 先去 lounger-1：它的入座点在躺椅和墙之间那条窄缝里（小圆桌堵了另一侧），靠背那一次只认它
  const near = seats.find((x) => x.id === "lounger-1") ?? seats.reduce((b, x) => (dist(x.approach, s0) < dist(b.approach, s0) ? x : b));
  s0 = await walkNear(c, near.approach, 3, "the loungers");
  console.log(`  info walked to (${f2(s0.x)}, ${f2(s0.z)}), ${f2(dist(s0, near.approach))} m from ${near.id}'s approach point`);
  const expected = await c.uiText("hintSit");
  for (const [i, spot] of LOUNGER_SPOTS.entries()) {
    const free = await standIfSeated(c);
    if (free.phase !== "free") throw new Abort(`could not stand up before clicking a lounger's ${spot.what} (phase ${free.phase})`);
    const find = async () => {
      const taken = await c.takenSeats();
      for (const s of i === 0 ? [near] : seats) {
        if (taken.has(s.id)) continue;
        const f = { x: Math.sin(s.yaw), z: Math.cos(s.yaw) }; // 座位的前方；面朝前方时的右手边是 (−f.z, f.x)，side 沿它量
        const w = [s.pos.x + f.x * spot.along - f.z * spot.side, s.seatHeight + spot.up, s.pos.z + f.z * spot.along + f.x * spot.side];
        const q = await c.project(w);
        if (!q.onScreen || !(await c.reachable(q.x, q.y))) continue;
        if ((await c.pickAt(q.x, q.y)) === `seat:${s.id}`) return { s, q };
      }
      return null;
    };
    const hit = await c.withRotation(find, `no lounger's ${spot.what} is clickable from the terrace, even after turning the camera a full circle`);
    console.log(`  info lounger ${hit.s.id}: ${spot.what} at screen ${Math.round(hit.q.x)}, ${Math.round(hit.q.y)}`);
    await c.page.mouse.move(hit.q.x, hit.q.y, { steps: 4 });
    await c.frames(HOVER_FRAMES);
    const cur = await c.cursor();
    const hint = await c.hintText();
    check(cur === "pointer" && hint === expected, `hovering the ${spot.what} of ${hit.s.id} gives a pointer cursor and the sit hint (cursor = ${cur}, hint = ${JSON.stringify(hint)})`);
    const t0 = Date.now();
    await c.page.mouse.click(hit.q.x, hit.q.y);
    // 第一次测第一人称的座位视线（checkSeatedView）：坐下保持当前视角，所以走过去的路上切到第一人称；第二次留在第三人称
    if (i === 0 && (await c.state()).mode === "third") await c.page.keyboard.press("KeyV");
    await c.sampleUntil((x) => x.phase === "seated", { t0 });
    const s = await c.state();
    check(s.phase === "seated" && s.seatId === hit.s.id, `clicking the ${spot.what} of the lounger ${hit.s.id} (real model) sits down on it (phase ${s.phase}, seat ${s.seatId})`);
    await checkSeatedClip(c, hit.s);
    if (i === 0) await checkSeatedView(c, hit.s);
    else {
      const t = await settledBehind(c);
      check(t.mode === "third" && t.avatarVisible === true, `sitting on the lounger in third person stays third with the figure visible (mode ${t.mode}, avatarVisible ${t.avatarVisible}, ${f2(Math.hypot(t.cam.x - t.x, t.cam.z - t.z))} m behind)`);
    }
  }
}

// 茶水台前的站位点（spot "tea"）：休息室摆满之后（茶几、沙发、地毯）仍然点得到地面、走得到。地毯不挡点击（它不进拾取索引）。
async function stepTeaSpot(c) {
  const spot = c.world.spots.find((x) => x.id === "tea");
  check(!!spot, "the layout has a tea spot");
  if (!spot) return;
  const s0 = await standIfSeated(c);
  if (s0.phase !== "free") throw new Abort(`the tea spot step needs a free player (phase ${s0.phase})`);
  await walkNear(c, spot.stand, 4, "the tea spot");
  const find = async () => {
    const q = await c.project([spot.stand.x, 0, spot.stand.z]);
    if (!q.onScreen || !(await c.reachable(q.x, q.y))) return null;
    const t = await c.pickPoint(q.x, q.y);
    return t && dist(t, spot.stand) < 0.3 ? { q, t } : null;
  };
  const hit = await c.withRotation(find, "the floor at the tea spot is not clickable from the lounge, even after turning the camera a full circle");
  await c.page.mouse.click(hit.q.x, hit.q.y);
  const walk = await c.sampleUntil((x) => x.phase === "free" && x.t > 150, { stepMs: 50, limitMs: 15000 });
  const end = walk.at(-1);
  check(dist(end, spot.stand) < 0.35, `clicking the floor in front of the tea counter walks there: arrived at (${f2(end.x)}, ${f2(end.z)}), ${f2(dist(end, spot.stand))} m from the tea spot (${f2(spot.stand.x)}, ${f2(spot.stand.z)})`);
  // 地毯：点它中间一块空的地方（离两只懒人沙发都 ≥ 1 m）得到的是地面，不是"点不动的家具"
  const beans = c.world.seats.filter((x) => x.fixture === "bean");
  if (beans.length === 2) {
    const mid = { x: (beans[0].pos.x + beans[1].pos.x) / 2, z: (beans[0].pos.z + beans[1].pos.z) / 2 };
    const onRug = async () => {
      const q = await c.project([mid.x, 0.02, mid.z]);
      if (!q.onScreen || !(await c.reachable(q.x, q.y))) return null;
      return { pick: await c.pickAt(q.x, q.y) };
    };
    const r = await c.withRotation(onRug, "the middle of the rug is never on screen");
    check(r.pick === "floor", `a click on the rug between the beanbags is a floor click (pick = ${r.pick})`);
  }
}

// 坐着（第一人称）时视线跟着鼠标走（M5 合并前，项目所有者实测发现原来是"抓着画面拖"、方向反了）：真实拖拽，读真实相机的朝向
// （__state().cam.dir / right 取自相机的 matrixWorld，不是从 rig 的 yaw 推出来的）。往右拖 → 新的视线在拖之前的屏幕右方那一侧；往下拖 → 视线往下。
async function checkSeatedLookFollowsMouse(c) {
  let start = null;
  for (const [x, y] of [[640, 360], [640, 300], [520, 360], [760, 360], [640, 420]]) {
    if (await c.reachable(x, y)) {
      start = [x, y];
      break;
    }
  }
  if (!start) throw new Abort("no canvas point in the middle of the screen to drag on while seated");
  const [x, y] = start;
  const DX = 120;
  const DY = 80;
  // 拖完之后等真实相机跟上镜头的 yaw / pitch（入座专注时限到 30 fps：有的 rAF 不画，按帧数等不一定等到了那一帧；最多 2 s）
  const settle = () =>
    c.page
      .waitForFunction(
        () => {
          const s = window.__state();
          const want = Math.sin(s.cam.pitch);
          const h = Math.cos(s.cam.pitch);
          return Math.abs(s.cam.dir.y - want) < 1e-3 && Math.abs(s.cam.dir.x - Math.sin(s.camYaw) * h) < 1e-3 && Math.abs(s.cam.dir.z - Math.cos(s.camYaw) * h) < 1e-3;
        },
        null,
        { polling: "raf", timeout: 2000 },
      )
      .catch(() => {});
  const hz = (v) => {
    const n = Math.hypot(v.x, v.z) || 1;
    return { x: v.x / n, z: v.z / n };
  };
  const a = await c.state();
  const right0 = hz(a.cam.right);
  const fwd0 = hz(a.cam.dir);
  await c.drag(x, y, x + DX, y);
  await c.frames(3);
  await settle();
  const b = await c.state();
  const f1 = hz(b.cam.dir);
  const side = f1.x * right0.x + f1.z * right0.z; // 新视线在原来屏幕右方上的分量
  const turned = Math.atan2(side, f1.x * fwd0.x + f1.z * fwd0.z);
  const want = DX * DRAG_RAD_PER_PX;
  check(b.phase === "seated" && side > 0 && Math.abs(turned - want) <= want * 0.15, `seated, dragging ${DX} px right turns the real camera right by ${f2(turned)} rad (expected +${f2(want)} ±15%; the view's sideways part along the old screen right: ${f2(side)})`);
  await c.drag(x + DX, y, x, y);
  await c.frames(3);
  await settle();
  const back = await c.state();
  check(Math.abs(adiff(back.camYaw, a.camYaw)) < 0.02, `dragging back left turns it back (yaw off by ${f2(adiff(back.camYaw, a.camYaw))} rad)`);
  await c.drag(x, y, x, y + DY);
  await c.frames(3);
  await settle();
  const d = await c.state();
  const wantDown = DY * DRAG_RAD_PER_PX;
  const dropped = Math.asin(Math.max(-1, Math.min(1, back.cam.dir.y))) - Math.asin(Math.max(-1, Math.min(1, d.cam.dir.y)));
  check(d.cam.dir.y < back.cam.dir.y && d.cam.pitch < back.cam.pitch && Math.abs(dropped - wantDown) <= wantDown * 0.15, `seated, dragging ${DY} px down makes the real camera look down by ${f2(dropped)} rad (expected ${f2(wantDown)} ±15%; dir.y ${f2(back.cam.dir.y)} -> ${f2(d.cam.dir.y)}; rig pitch ${f2(back.cam.pitch)} -> ${f2(d.cam.pitch)})`);
  await c.drag(x, y + DY, x, y);
  await c.frames(3);
  await settle();
  const e = await c.state();
  check(Math.abs(e.cam.pitch - a.cam.pitch) < 0.02 && e.phase === "seated", `dragging back up restores the pitch (${f2(e.cam.pitch)} vs ${f2(a.cam.pitch)}), still seated`);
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
  await checkSeatedLookFollowsMouse(c);
  // M5 批次 B：坐着点一个空座位现在会起身走过去（和点茶水台一样，见 "Switching seats while focusing" 那一页）；
  // 这里留下的负例：坐着点别人（NPC）坐着 / 保留着的座位，什么都不做
  const findOther = async () => {
    const taken = await c.takenSeats();
    for (const s of c.world.seats) {
      if (!taken.has(s.id) || s.id === seat.id) continue;
      const q = await c.seatScreen(s.id);
      if (!(await c.reachable(q.x, q.y))) continue;
      if ((await c.pickAt(q.x, q.y)) === `seat:${s.id}`) return s;
    }
    return null;
  };
  let other = await findOther();
  let switched = false;
  if (!other) {
    // 第一人称看不到别的座位：临时切到第三人称再找（镜头过渡 0.7 s）。
    await c.page.keyboard.press("KeyV");
    switched = true;
    await c.page.waitForTimeout(900);
    other = await findOther();
  }
  if (!other) note("clicking someone else's seat while seated: no such seat is clickable from the seat");
  else {
    a = await c.state();
    const p = await c.seatScreen(other.id);
    await c.page.mouse.click(p.x, p.y);
    await c.page.waitForTimeout(500);
    s = await c.state();
    check(s.phase === "seated" && s.seatId === seat.id && dist(a, s) < 0.01 && (await c.game()).focusing, `clicking ${other.id} (someone else's) while seated does nothing: still seated and focusing (phase ${s.phase}, seat ${s.seatId})`);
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
  // 2026-11-28 起起身保持视角（原来是"standing 的头 2 帧内切到 third"）。Seated 一步结束时是第一人称：逐帧记录里每一个 standing 帧、
  // 以及回到 free 之后都还是 first。按帧断言，不按毫秒（独显上一帧偶尔卡 490 ms）
  const standing = standLog.filter((x) => x.phase === "standing");
  const modes = dedupe(standLog.filter((x) => x.phase === "standing" || x.phase === "free").map((x) => x.mode));
  check(standing.length > 0 && modes.join() === "first", standing.length ? `standing up in first person stays first on every standing frame and after (modes ${modes.join(" > ")}, ${standing.length} standing frames)` : "no standing frame observed");
  const leaked = standLog.filter((x) => x.phase === "standing" && x.hint);
  const standingFrames = standing.length;
  check(standingFrames >= 10 && leaked.length === 0, `no hint while standing up (${leaked.length} offending of ${standingFrames} frames in standing)`);
  check(standing.every((x) => x.clip === "stand"), `standing up plays stand on every frame (${standing.filter((x) => x.clip === "stand").length} of ${standingFrames} standing frames)`);
  await c.frames(3);
  const upright = await c.avatar();
  check(upright.clip === "idle", `after standing up the avatar is back in idle (clip ${upright.clip})`);
  const free = stand.at(-1);
  check(free.seatId === null, `standing up frees the seat (seat ${free.seatId})`);
  check(!(await c.standBtn.isVisible()), "the stand button is hidden again");
  const off = Math.hypot(free.x - seat.approach.x, free.z - seat.approach.z);
  check(off < 0.1, `stood up at ${seat.id}'s approach point (${f2(free.x)}, ${f2(free.z)}; ${f2(off)} m from (${f2(seat.approach.x)}, ${f2(seat.approach.z)}))`);
  await c.page.waitForTimeout(800);
  const still = await c.state();
  check(still.mode === "first" && still.avatarVisible === false, `after standing up in first person: still first person, the own avatar hidden (mode ${still.mode}, avatarVisible ${still.avatarVisible})`);
  // 回到第三人称（下一步 HUD 从第三人称开始）：小人又看得见
  await c.page.keyboard.press("KeyV");
  await c.page.waitForTimeout(800); // 镜头拉回第三人称
  const back = await c.state();
  check(back.mode === "third" && back.avatarVisible === true, `back in third person the avatar is visible again (mode ${back.mode}, avatarVisible ${back.avatarVisible})`);
}

// ───── 2026-11-28：坐下 / 起身保持当前视角（第三人称这一侧；第一人称那一侧在 Click to sit / Seated / Stand up 里） ─────
// 第三人称点座位坐下 → 仍是第三人称、小人看得见、镜头停在身后朝座位方向（__state().seatViewYaw：身后贴墙时偏到一侧）；专注后自己的气泡和
// NPC 的气泡都收起；V 切到第一人称套用座位视线（朝向、眼高、隐藏自己、限制左右），V 切回第三人称回到身后、拖动不受座位限制；起身仍是第三人称。
const SEATED_YAW_RANGE = 1.75; // src/camera/math.ts
async function settledBehind(c) {
  await c.page
    .waitForFunction(
      () => {
        const s = window.__state();
        if (s.seatViewYaw === null) return false;
        const d = Math.atan2(Math.sin(s.camYaw - s.seatViewYaw), Math.cos(s.camYaw - s.seatViewYaw));
        const look = Math.atan2(s.cam.dir.x, s.cam.dir.z);
        const e = Math.atan2(Math.sin(look - s.seatViewYaw), Math.cos(look - s.seatViewYaw));
        return Math.abs(d) < 1e-6 && Math.abs(e) < 0.02 && s.avatarVisible;
      },
      null,
      { polling: "raf", timeout: 5000 },
    )
    .catch(() => {});
  return c.state();
}
async function stepSitKeepsView(c) {
  let s0 = await standIfSeated(c);
  if (s0.mode !== "third") {
    await c.page.keyboard.press("KeyV");
    await c.page.waitForTimeout(800);
    s0 = await c.state();
  }
  const seat = await c.withRotation(() => c.clickableSeat({ kind: "study" }), "no study seat is clickable for the third-person sit");
  const p = await c.seatScreen(seat.id);
  const t0 = Date.now();
  await c.page.mouse.click(p.x, p.y);
  const samples = await c.sampleUntil((x) => x.phase === "seated", { t0, limitMs: 20000 });
  const modes = dedupe(samples.map((x) => x.mode));
  check(modes.join() === "third", `clicking ${seat.id} in third person: third person all the way to seated (modes ${modes.join(" > ")})`);
  const q = await settledBehind(c);
  const off = adiff(q.seatViewYaw, seat.yaw);
  const look = Math.atan2(q.cam.dir.x, q.cam.dir.z);
  const back = Math.hypot(q.cam.x - q.x, q.cam.z - q.z);
  check(q.mode === "third" && q.avatarVisible === true, `seated in third person: the own figure is visible (mode ${q.mode}, avatarVisible ${q.avatarVisible})`);
  check(Math.abs(off) <= 1.4 + 1e-6 && Math.abs(adiff(look, q.seatViewYaw)) < 0.02 && back > 0.9, `the camera settles behind the seated player looking the seat's way (view yaw ${f2(q.seatViewYaw)}, seat yaw ${f2(seat.yaw)}, off by ${f2(off)}; real camera looks at ${f2(look)}; ${f2(back)} m behind)`);
  check(Math.abs(q.cam.pitch - -0.25) < 0.01 || Math.abs(q.cam.pitch - -0.5) < 0.01, `with the third-person seated pitch (${f2(q.cam.pitch)})`);
  // 专注：卡片 Esc = 跳过 → 专注
  await c.frames(2);
  if (await c.visible("focus-card")) {
    await c.page.keyboard.press("Escape");
    await c.frames(3);
  }
  const g = await c.game();
  const bubbles = await c.page.evaluate(() => ({ own: window.__bubble(), npc: window.__npcs().filter((n) => window.__bubble(n.id)?.visible).length }));
  const v1 = await c.state();
  check(g.focusing === true && bubbles.own !== null && bubbles.own.visible === false && bubbles.npc === 0 && v1.avatarVisible === true, `focusing in third person: the own bubble is hidden too (the corner timer says the same) and no NPC bubble shows; the figure stays visible (focusing ${g.focusing}, own ${JSON.stringify(bubbles.own)}, NPC bubbles shown ${bubbles.npc}, avatarVisible ${v1.avatarVisible})`);
  // V → 第一人称：座位视线（朝向、眼高、隐藏自己），拖不出座位限制
  await c.page.keyboard.press("KeyV");
  check((await c.state()).mode === "first", "seated, V switches to first person");
  const wantEye = seat.seatHeight + c.world.eyeSeatOffset;
  await c.page.waitForFunction((eye) => { const s = window.__state(); return !s.avatarVisible && Math.abs(s.cam.y - eye) <= 0.03; }, wantEye, { polling: "raf", timeout: 5000 }).catch(() => {});
  const fp = await c.state();
  check(Math.abs(fp.cam.y - wantEye) <= 0.03 && fp.avatarVisible === false && Math.abs(adiff(fp.camYaw, seat.yaw)) <= SEATED_YAW_RANGE + 1e-6, `seated first person: eye height ${f2(fp.cam.y)} (expected ${f2(wantEye)}), own figure hidden (${!fp.avatarVisible}), looking within the seat's limit (${f2(adiff(fp.camYaw, seat.yaw))} rad off)`);
  let x0 = null;
  for (const [x, y] of [[640, 360], [640, 300], [520, 360], [760, 360]]) if (await c.reachable(x, y)) { x0 = [x, y]; break; }
  if (!x0) throw new Abort("no canvas point to drag on while seated");
  await c.drag(x0[0], x0[1], x0[0] + 300, x0[1]); // 想往右转 1.5 rad
  await c.drag(x0[0], x0[1], x0[0] + 300, x0[1]); // 再 1.5 rad
  await c.frames(3);
  const clamped = await c.state();
  check(Math.abs(Math.abs(adiff(clamped.camYaw, seat.yaw)) - SEATED_YAW_RANGE) < 0.02, `seated in first person the look is held to the seat (yaw off the seat by ${f2(adiff(clamped.camYaw, seat.yaw))} rad after dragging 3 rad, limit ${SEATED_YAW_RANGE})`);
  const b1 = await c.page.evaluate(() => window.__bubble());
  check(b1?.visible === false, `first person while focusing: own bubble hidden (${JSON.stringify(b1)})`);
  // V → 第三人称：回到身后（不是刚才转头的方向），拖动不受座位限制
  await c.page.keyboard.press("KeyV");
  check((await c.state()).mode === "third", "seated, V switches back to third person");
  const r = await settledBehind(c);
  check(Math.abs(adiff(r.camYaw, r.seatViewYaw)) < 1e-6 && r.avatarVisible === true, `back in third person the camera returns behind the player (camYaw ${f2(r.camYaw)}, view yaw ${f2(r.seatViewYaw)}, avatarVisible ${r.avatarVisible})`);
  // 往"离座位朝向更远"的那一边拖 3 rad（往右拖 yaw 减小）
  const dx = adiff(r.camYaw, seat.yaw) > 0 ? -300 : 300;
  await c.drag(x0[0], x0[1], x0[0] + dx, x0[1]);
  await c.drag(x0[0], x0[1], x0[0] + dx, x0[1]);
  await c.frames(3);
  const orbit = await c.state();
  const turned = Math.abs(adiff(orbit.camYaw, r.camYaw));
  check(orbit.phase === "seated" && Math.abs(adiff(orbit.camYaw, seat.yaw)) > SEATED_YAW_RANGE + 0.1 && Math.abs(turned - 3) < 0.15, `seated in third person dragging orbits freely past the seat limit (turned ${f2(turned)} rad for 3 rad of drag; ${f2(adiff(orbit.camYaw, seat.yaw))} rad off the seat)`);
  // 起身（休息；没写事项，不问）：仍是第三人称，小人看得见
  await c.watchHint();
  await c.standBtn.click();
  await c.frames(2);
  if (await c.visible("done-ask")) await c.el("done-no").click();
  await c.sampleUntil((x) => x.phase === "free", { stepMs: 50, limitMs: 15000 });
  const log = await c.stopHintWatch();
  const after = dedupe(log.filter((x) => x.phase === "standing" || x.phase === "free").map((x) => x.mode));
  await c.page.waitForTimeout(600);
  const up = await c.state();
  check(after.join() === "third" && up.mode === "third" && up.avatarVisible === true, `standing up in third person stays third (modes ${after.join(" > ")}; avatarVisible ${up.avatarVisible})`);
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

// ───────────────────────── M4 批次 B：专注流程 ─────────────────────────

const MIN = 60_000;
// 专注流程那一页的游戏时钟起点：本地时间 2026-11-26 09:00（node 和浏览器在同一台机器上，时区相同）。往后快进 7 个多小时也不跨午夜。
const FOCUS_NOW = new Date(2026, 10, 26, 9, 0, 0).getTime();
const FOCUS_DAY = "2026-11-26";

// 从当前位置点一个学习座位（找不到就转镜头），等到坐下。返回座位。
async function sitAtStudySeat(c, what) {
  const seat = await c.withRotation(() => c.clickableSeat({ kind: "study" }), `no study seat is clickable (${what})`);
  const p = await c.seatScreen(seat.id);
  await c.page.mouse.click(p.x, p.y);
  await c.sampleUntil((x) => x.phase === "seated", { limitMs: 20000 });
  await c.frames(2);
  return seat;
}

// 专注卡片里写 text（空 = 不写）然后回车开始；返回开始后的 __game()
async function startFromCard(c, text) {
  if (text) await c.page.keyboard.type(text);
  await c.page.keyboard.press("Enter");
  await c.frames(2);
  return c.game();
}

async function stepEntry(c) {
  const g0 = await c.game();
  check(g0.ready === true && g0.progress === 1 && g0.entered === false, `before "Enter" the page is loaded but not entered (ready ${g0.ready}, progress ${g0.progress}, entered ${g0.entered})`);
  check((await c.visible("entry")) && (await c.visible("enter")), "the entry screen shows the Enter button once both GLBs are loaded");
  check((await c.page.evaluate(() => document.elementFromPoint(640, 600)?.id)) !== "scene", "the entry screen covers the 3D view (a click cannot reach the canvas)");
  const a = await c.state();
  await c.hold("KeyW", 400);
  const b = await c.state();
  check(dist(a, b) < 0.01, `WASD does nothing before entering (moved ${f2(dist(a, b))} m)`);
  await c.el("enter").click();
  await c.frames(2);
  const g1 = await c.game();
  check(g1.entered === true && !(await c.visible("entry")), `clicking Enter removes the entry screen (entered ${g1.entered})`);
  check((await c.visible("hint")) && (await c.visible("view")), "after entering the normal HUD (hint, view button) is there");
  const w = await c.holdUntilMoved("KeyS", (yaw) => ({ x: -Math.sin(yaw), z: -Math.cos(yaw) }), 0.3);
  check(w.proj > 0.3, `after entering the keyboard moves the player (${f2(w.proj)} m)`);
  const sv = await c.save();
  const resting = await c.uiText("resting");
  const bubble = await c.page.evaluate(() => window.__bubble());
  check(bubble !== null && bubble.title === sv.profile.name && bubble.text === "☕ " + resting, `resting: the player's bubble is the saved name + "☕ ${resting}" (${JSON.stringify(bubble)}, name ${sv.profile.name})`);
}

async function stepFocusCard(c) {
  const seat = await sitAtStudySeat(c, "focus flow");
  c.focusSeat = seat;
  console.log(`  info focus seat: ${seat.id}`);
  check(await c.visible("focus-card"), `sitting at the study seat ${seat.id} opens "${await c.uiText("cardTitle")}"`);
  const card = await c.page.evaluate(() => ({ value: document.querySelector('[data-testid="focus-input"]')?.value, focused: document.activeElement?.dataset?.testid, top: document.elementFromPoint(640, 650)?.dataset?.testid }));
  check(card.value === "" && card.focused === "focus-input", `a new save gives an empty prefill and the text box has the focus (value ${JSON.stringify(card.value)}, focus ${card.focused})`);
  check(card.top === "backdrop", `behind the card the 3D view is covered by the dimming layer (element at 640,650: ${card.top})`);
  const g = await c.game();
  check(g.focusing === false && g.status === "rest", `the card is open but focus has not started yet (focusing ${g.focusing})`);
  // 输入框聚焦时 V 不切视角（打进框里），W 不动
  const m0 = (await c.state()).mode;
  await c.page.keyboard.type("vw");
  await c.frames(3);
  const m1 = (await c.state()).mode;
  check(m1 === m0, `typing "v" into the box does not switch the view (mode ${m0} -> ${m1})`);
  // 超过 40 字：开始按钮不可用，计数变成 42/40
  await c.page.keyboard.type("一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十");
  await c.frames(2);
  const over = await c.page.evaluate(() => ({ disabled: document.querySelector('[data-testid="focus-start"]')?.disabled, count: document.querySelector('[data-testid="focus-count"]')?.textContent }));
  check(over.disabled === true && over.count === "42/40", `more than 40 characters disables Start (disabled ${over.disabled}, counter ${over.count})`);
  await c.page.keyboard.press("Enter");
  await c.frames(2);
  check(await c.visible("focus-card"), "Enter does not start with a too-long text");
  await c.page.locator('[data-testid="focus-input"]').fill("");
  const s = await startFromCard(c, "线性代数");
  check(!(await c.visible("focus-card")) && s.focusing === true && s.focusText === "线性代数" && s.status === "focus", `typing "线性代数" + Enter starts focusing on it (focusing ${s.focusing}, text ${s.focusText})`);
  const hud = await c.page.evaluate(() => ({ task: document.querySelector('[data-testid="focus-task"]')?.textContent, time: document.querySelector('[data-testid="focus-time"]')?.textContent }));
  check(hud.task === "线性代数" && /^0:0\d$/.test(hud.time ?? ""), `the corner timer reads 🎯 ${hud.task} · ${hud.time}`);
  check(!(await c.visible("view")) && !(await c.visible("hint")) && (await c.visible("rest")), "while focusing the other HUD is folded away: no view button, no hint; the rest button is there");
  const sv = await c.save();
  check(sv.tasks.length === 1 && sv.tasks[0].text === "线性代数" && sv.activeSession?.taskId === sv.tasks[0].id, `the save has the task and an active session on it (${sv.tasks.length} tasks)`);
  // 气泡（2026-11-28：坐下保持当前视角，这里是第三人称坐下的）：专注时自己的气泡也收起（计时条已经写着同样的内容；"专注画面只有左上计时条"
  // 在第三人称下也成立），文字照样在更新（名字 + 🎯 线性代数 · m:ss）；小人看得见。切到第一人称同样不显示
  await c.page.waitForTimeout(900);
  const st = await c.state();
  const b1 = await c.page.evaluate(() => window.__bubble());
  check(st.mode === "third" && st.avatarVisible === true, `sitting down in third person stays third, the figure visible (mode ${st.mode}, avatarVisible ${st.avatarVisible})`);
  check(b1?.visible === false && b1.title === sv.profile.name && /^🎯 线性代数 · 0:\d\d$/.test(b1?.text ?? ""), `third person while focusing: own bubble hidden, text ${JSON.stringify(b1?.text)}, name ${JSON.stringify(b1?.title)}`);
  // 专注时 NPC 的气泡全部收起（M5 批次 B 写成明确的规则：水平推回之后贴边的邻座气泡不再"顺带"被藏住）
  const npcShown = await c.page.evaluate(() => window.__npcs().filter((n) => window.__bubble(n.id)?.visible).length);
  check(npcShown === 0, `while focusing no NPC bubble is shown (${npcShown} visible)`);
  await c.page.keyboard.press("KeyV");
  await c.page.waitForTimeout(900);
  const b2 = await c.page.evaluate(() => ({ b: window.__bubble(), m: window.__state().mode }));
  check(b2.m === "first" && b2.b?.visible === false, `first person while focusing: own bubble hidden (mode ${b2.m}, ${JSON.stringify(b2.b)})`);
  await c.page.keyboard.press("KeyV");
  await c.page.waitForTimeout(300);
}

async function stepPowerSave(c) {
  const p0 = await c.page.evaluate(() => window.__perf());
  await c.page.waitForTimeout(1000);
  const p1 = await c.page.evaluate(() => window.__perf());
  const n = p1.renders - p0.renders;
  check(p1.capped === true && p1.focusFps === 30, `focusing at a study seat caps the rendering (capped ${p1.capped}, focusFps ${p1.focusFps})`);
  check(n >= 10 && n <= 36, `about 30 frames rendered in one second while focusing (${n})`);
  c.focusRenders = n;
}

async function stepCheckIn(c) {
  check(!(await c.visible("stamp")), "no stamp before 25 minutes");
  await c.advance(26 * MIN);
  await c.page.waitForTimeout(300);
  const g = await c.game();
  check(await c.visible("stamp"), `after fast-forwarding 26 minutes the check-in stamp appears (stampSeq ${g.stampSeq})`);
  const sv = await c.save();
  check(sv.daily[FOCUS_DAY]?.checkedIn === true, `the save marks ${FOCUS_DAY} checked in (${JSON.stringify(sv.daily[FOCUS_DAY])})`);
  const time = await c.page.evaluate(() => document.querySelector('[data-testid="focus-time"]')?.textContent);
  check(/^26:\d\d$/.test(time ?? ""), `the timer reads 26 minutes (${time})`);
  await c.advance(1000);
  check((await c.game()).stampSeq === g.stampSeq, "the stamp plays once per day (another tick does not stamp again)");
}

async function stepRestNotYet(c) {
  const seat = c.focusSeat;
  await c.el("rest").click();
  await c.frames(2);
  check(await c.visible("done-ask"), `"${await c.uiText("rest")}" with a task asks "${await c.uiText("doneTitle")}"`);
  const ask = await c.page.evaluate(() => document.querySelector('[data-testid="done-ask"]')?.textContent ?? "");
  check(ask.includes("线性代数") && ask.includes("26"), `the question names the task and the minutes (${JSON.stringify(ask)})`);
  check((await c.state()).phase === "seated", "still seated while being asked");
  await c.el("done-no").click();
  await c.sampleUntil((x) => x.phase === "free", { stepMs: 50, limitMs: 15000 });
  await c.page.waitForTimeout(800);
  const sv = await c.save();
  check(sv.activeSession === null && sv.sessions.length === 1 && sv.sessions[0].endReason === "rest", `the session is closed with endReason rest (${sv.sessions.length} sessions)`);
  check(sv.tasks[0].doneMs === null && sv.tasks[0].totalSeconds >= 26 * 60, `"not yet" keeps the task in progress with its time (${sv.tasks[0].totalSeconds} s)`);
  const seats = await c.page.evaluate(() => window.__seats());
  check(seats.holds.some((h) => h.seatId === seat.id && h.state === "reserved" && h.occupantId === "player"), `${seat.id} is held for the player after leaving (${JSON.stringify(seats.holds)})`);
  // M4 批次 C：离座的 NPC 的座位上也摆道具，这里只看玩家的座位：它在摆道具的座位里，离它最近的两件道具是本子和杯子
  const mineProps = nearSeat(c, seat, seats.placements);
  check(seats.props.includes(seat.id) && mineProps.map((p) => p.asset).sort().join() === "book_open,tea_cup", `the notebook and cup are on ${seat.id}'s table (${seats.props.join()} : ${mineProps.map((p) => p.asset).join()})`);
  const held = await c.page.evaluate(() => document.querySelector('[data-testid="return-held"]')?.textContent);
  check((await c.visible("return-seat")) && /1[45]:\d\d/.test(held ?? ""), `the "${await c.uiText("returnSeat")}" button is shown with the remaining hold (${held})`);
  check(seats.meshes > 0, `the props are meshes in the scene (${seats.meshes} meshes in the small props batch)`);
}

async function stepReturn(c) {
  const seat = c.focusSeat;
  // 先走开一点
  await c.holdUntilMoved("KeyS", (yaw) => ({ x: -Math.sin(yaw), z: -Math.cos(yaw) }), 0.6);
  await c.page.waitForTimeout(300);
  await c.el("return-seat").click();
  await c.sampleUntil((x) => x.phase === "seated", { limitMs: 20000 });
  await c.frames(2);
  const s = await c.state();
  check(s.seatId === seat.id, `"back to my seat" walks back and sits at ${seat.id} (seat ${s.seatId})`);
  const card = await c.page.evaluate(() => ({ value: document.querySelector('[data-testid="focus-input"]')?.value, start: document.querySelector('[data-testid="focus-start"]')?.textContent }));
  const cont = await c.uiText("cardContinue");
  check(card.value === "线性代数" && card.start === cont, `the card is prefilled with the unfinished task and offers "${cont}" (value ${JSON.stringify(card.value)}, button ${card.start})`);
  const seats = await c.page.evaluate(() => window.__seats());
  check(!seats.props.includes(seat.id) && nearSeat(c, seat, seats.placements).length === 0, `sitting back down puts the props away (props now on ${seats.props.join() || "none"})`);
  const g = await startFromCard(c, "");
  check(g.focusing && g.focusText === "线性代数", `one Enter continues the same task (${g.focusText})`);
  await c.advance(2 * MIN);
  await c.el("rest").click();
  await c.frames(2);
  await c.el("done-yes").click();
  await c.sampleUntil((x) => x.phase === "free", { stepMs: 50, limitMs: 15000 });
  const sv = await c.save();
  const t = sv.tasks[0];
  check(sv.tasks.length === 1 && t.doneMs !== null && t.totalSeconds >= 28 * 60, `"done" completes the task; both sessions count towards it (${sv.tasks.length} task, ${t.totalSeconds} s, doneMs ${t.doneMs})`);
  check(sv.sessions.length === 2 && sv.daily[FOCUS_DAY].focusSeconds >= 28 * 60 && sv.daily[FOCUS_DAY].checkedIn, `the save has 2 sessions and ${sv.daily[FOCUS_DAY].focusSeconds} s today, checked in`);
}

async function stepHoldExpires(c) {
  await c.page.waitForTimeout(500);
  check(await c.visible("return-seat"), "after leaving again the seat is held");
  const p0 = await c.page.evaluate(() => window.__perf());
  await c.page.waitForTimeout(1000);
  const p1 = await c.page.evaluate(() => window.__perf());
  check(p1.capped === false && p1.renders - p0.renders > (c.focusRenders ?? 0), `not focusing: no frame cap (${p1.renders - p0.renders} frames in one second vs ${c.focusRenders} while focusing)`);
  await c.advance(15 * MIN + 1000);
  const seats = await c.page.evaluate(() => window.__seats());
  const mine = seats.holds.filter((h) => h.occupantId === "player");
  check(mine.length === 0 && !seats.props.includes(c.focusSeat.id) && !(await c.visible("return-seat")), `after 15 minutes the hold is released, the props and the button are gone (${mine.length} player holds; props on ${seats.props.join() || "none"})`);
}

async function stepStillThere(c) {
  await sitAtStudySeat(c, "still there");
  await startFromCard(c, "");
  await c.advance(3 * 60 * MIN);
  check(await c.visible("still-there"), `after 3 hours of focus "${await c.uiText("stillTitle")}" opens`);
  const cd = await c.page.evaluate(() => document.querySelector('[data-testid="still-countdown"]')?.textContent);
  check(/(9:5\d|10:00)/.test(cd ?? ""), `with a 10-minute countdown (${cd})`);
  await c.el("still-yes").click();
  const ack = await c.page.evaluate(() => window.__now());
  await c.frames(2);
  check(!(await c.visible("still-there")) && (await c.game()).focusing, "\"I'm here\" closes it and focus goes on");
  await c.advance(3 * 60 * MIN);
  check(await c.visible("still-there"), "3 hours after the answer it asks again");
  await c.advance(10 * MIN);
  await c.sampleUntil((x) => x.phase === "free", { stepMs: 50, limitMs: 15000 });
  const sv = await c.save();
  const last = sv.sessions.at(-1);
  const want = ack + 3 * 60 * MIN;
  check(sv.activeSession === null && last.endReason === "afk" && Math.abs(last.endMs - want) < 3000, `no answer for 10 minutes ends the session at the popup time (endReason ${last.endReason}, end ${last.endMs - want} ms from ack + 3 h)`);
  check(await c.visible("toast"), "a soft note says the session was ended");
}

async function stepReload(c) {
  await c.page.waitForTimeout(300);
  await sitAtStudySeat(c, "reload");
  await startFromCard(c, "关页面");
  await c.advance(MIN);
  await c.advance(16_000);
  const before = await c.save();
  const lastSeen = before.activeSession?.lastSeenMs;
  check(typeof lastSeen === "number" && lastSeen > before.activeSession.startMs, `the heartbeat moves lastSeenMs while focusing (${lastSeen - before.activeSession?.startMs} ms after the start)`);
  const startMs = before.activeSession.startMs;
  await c.page.reload();
  await c.page.evaluate(() => window.__ready);
  const after = await c.save();
  const rec = after.sessions.find((x) => x.startMs === startMs);
  check(after.activeSession === null && rec?.endReason === "close" && rec.endMs >= lastSeen && rec.endMs - lastSeen < 10_000, `reopening the page records the open session up to the last heartbeat (endReason ${rec?.endReason}, end ${rec ? rec.endMs - lastSeen : "?"} ms after the last heartbeat seen before closing)`);
  check(after.tasks.some((t) => t.text === "关页面" && t.totalSeconds >= 60), "the recorded time counts towards its task");
  await c.el("enter").click();
  await c.frames(2);
}

// 占座道具里属于某个座位的那几件：离座位 0.8 m 以内（道具摆在这个座位面前的桌面上，离它约 0.5–0.7 m；相邻座位的道具离它 ≥ 0.9 m）
function nearSeat(c, seat, placements) {
  return placements.filter((p) => Math.hypot(p.x - seat.pos.x, p.z - seat.pos.z) < 0.8);
}

// ───────────────────────── M5 最终验收：贴着镜头的 NPC 整个不画 ─────────────────────────

/**
 * 镜头放到懒人沙发 2 号上那人（开局在休息）的脸前、离头的包围球约 0.15 m：他整个不画、没有气泡；
 * 沙发 A 上那人（远处、在画面里）照常画、照常有气泡。镜头退开以后他回来。
 */
async function stepNpcNearCamera(c) {
  const npcs = await c.page.evaluate(() => window.__npcs());
  const bean = npcs.find((n) => n.seatId === "bean-2");
  const sofa = npcs.find((n) => n.seatId === "sofaA-1");
  check(bean && sofa, `the opening has someone on beanbag 2 and on sofa A (${npcs.map((n) => `${n.id} ${n.seatId}`).join(", ")})`);
  const head = (await c.page.evaluate(() => window.__crowd())).find((f) => f.id === bean.id).head;
  // 脸朝 +z（海）：镜头在脸前 0.45 m、高 0.1 m，朝他的头看（远处的沙发 A 在画面右上方）
  const near = await c.page.evaluate(([h]) => {
    window.__shotAt([h.x, h.y + 0.1, h.z + 0.45], [h.x, h.y, h.z]);
    return { crowd: window.__crowd(), cam: window.__state().cam };
  }, [head]);
  const gap = Math.hypot(near.cam.x - head.x, near.cam.y - head.y, near.cam.z - head.z) - 0.3;
  const me = near.crowd.find((f) => f.id === bean.id);
  check(me.near === true && me.visible === false, `the NPC whose head is ${f2(gap)} m from the lens is not drawn (near ${me.near}, visible ${me.visible})`);
  const others = near.crowd.filter((f) => f.id !== bean.id);
  check(others.every((f) => f.visible && !f.near), `everyone else is drawn as usual (${others.map((f) => `${f.id} ${f.visible ? "drawn" : "hidden"}`).join(", ")})`);
  const b = await c.page.evaluate(([a, s]) => [window.__bubble(a), window.__bubble(s)], [bean.id, sofa.id]);
  const p = await c.page.evaluate((h) => window.__project([h.x, h.y, h.z]), others.find((f) => f.id === sofa.id).head);
  check(b[0]?.visible === false, `the hidden NPC has no head bubble (${JSON.stringify(b[0])})`);
  check(p.onScreen && b[1]?.visible === true, `the NPC on sofa A, in frame behind, keeps its bubble (head on screen ${p.onScreen}, bubble ${JSON.stringify(b[1])})`);
  // 退开：离头 1.5 m 外，他回来了，气泡也回来
  const back = await c.page.evaluate(([h]) => {
    window.__shotAt([h.x, h.y + 0.6, h.z + 1.6], [h.x, h.y, h.z]);
    return { crowd: window.__crowd() };
  }, [head]);
  const me2 = back.crowd.find((f) => f.id === bean.id);
  const b2 = await c.page.evaluate((id) => window.__bubble(id), bean.id);
  check(me2.visible === true && me2.near === false && back.crowd.every((f) => f.visible), `with the lens 1.6 m away it is drawn again (near ${me2.near}, visible ${me2.visible})`);
  check(b2?.visible === true, `and its bubble is back (${JSON.stringify(b2)})`);
}

// ───────────────────────── M4 批次 C：NPC ─────────────────────────

async function stepNpcs(c) {
  const npcs = await c.page.evaluate(() => window.__npcs());
  const crowd = await c.page.evaluate(() => window.__crowd());
  const focus = npcs.filter((n) => n.status === "focus");
  console.log(`  info NPCs: ${npcs.map((n) => `${n.id} ${n.name} ${n.phase} ${n.seatId ?? n.stop}`).join(" | ")}`);
  check(npcs.length === 6, `6 NPCs on load (${npcs.length})`);
  check(focus.length >= 3 && focus.length <= 5 && focus.every((n) => n.pose === "seated" && c.world.seats.find((s) => s.id === n.seatId)?.kind === "study"), `about 4 of them are focusing at study seats (${focus.length})`);
  check(crowd.length === 6 && crowd.every((f) => f.real && f.visible), `each NPC is a full avatar in the scene (${crowd.filter((f) => f.real && f.visible).length} of ${crowd.length})`);
  check(crowd.filter((f) => f.clip === "write").length === focus.length, `the focusing ones write (${crowd.map((f) => f.clip).join(", ")})`);
  const seats0 = await c.page.evaluate(() => window.__seats());
  for (const n of npcs) check(seats0.holds.some((h) => h.seatId === n.home && h.occupantId === n.id), `${n.id}'s study seat ${n.home} is in the shared seat table`);
  // 头顶气泡：名字 + 状态行
  const b = await c.page.evaluate((ids) => ids.map((id) => window.__bubble(id)), npcs.map((n) => n.id));
  const bubblesOk = npcs.every((n, i) => b[i] && b[i].title === n.name && (n.status === "focus" ? /^🎯 .+ · \d+:\d\d$/.test(b[i].text) : b[i].text.startsWith("☕")));
  check(bubblesOk, `every NPC has a head bubble with its name and status (${b.map((x) => (x ? `${x.title}: ${x.text}` : "none")).join(" | ")})`);

  // 规格的负例：NPC 坐着的座位点不进去，悬停提示"有人"、光标不是手型
  const taken = await c.uiText("seatTaken");
  const find = async () => {
    for (const n of focus) {
      const q = await c.seatScreen(n.seatId);
      if (!(await c.reachable(q.x, q.y))) continue;
      if ((await c.pickAt(q.x, q.y)) === `seat:${n.seatId}`) return { n, q };
    }
    return null;
  };
  const hit = await c.withRotation(find, "no NPC's seat is clickable from the spawn area");
  await c.page.mouse.move(hit.q.x, hit.q.y, { steps: 4 });
  await c.frames(HOVER_FRAMES);
  const hint = await c.hintText();
  const cur = await c.cursor();
  check(hint === taken && cur === "default", `hovering ${hit.n.id}'s seat ${hit.n.seatId} says ${JSON.stringify(taken)} with the default cursor (hint ${JSON.stringify(hint)}, cursor ${cur})`);
  const s0 = await c.state();
  await c.page.mouse.click(hit.q.x, hit.q.y);
  await c.page.waitForTimeout(600);
  const s1 = await c.state();
  check(s1.phase === "free" && dist(s0, s1) < 0.05, `clicking ${hit.n.id}'s seat does not walk there or sit (phase ${s1.phase}, moved ${f2(dist(s0, s1))} m)`);
  // 指针移开：提示回到平常的样子
  const fp = await c.findPick("floor", [660, 620, 580], [640, 400, 880, 200, 1080]);
  if (fp) {
    await c.page.mouse.move(fp[0], fp[1], { steps: 4 });
    await c.frames(HOVER_FRAMES);
    check((await c.hintText()) === (await c.uiText("hintMove")), "moving off the taken seat brings the normal hint back");
  }

  // 快进：专注最先到点的那个 NPC 起身去休息（走到别处），它的学习座位保留着、桌上摆着占座道具
  const next = focus.reduce((a, n) => (n.endMs < a.endMs ? n : a));
  const now = await c.page.evaluate(() => window.__now());
  await c.advance(next.endMs - now + 30_000);
  await c.frames(3);
  const after = await c.page.evaluate(() => window.__npcs());
  const me = after.find((n) => n.id === next.id);
  const moved = Math.hypot(me.x - next.x, me.z - next.z);
  check(me.phase === "break" && me.status === "rest" && moved > 2, `after fast-forwarding, ${me.id} left ${next.seatId} for a break at ${me.stop} (${me.phase}, pose ${me.pose}, moved ${f2(moved)} m)`);
  const changed = after.filter((n, i) => n.phase !== npcs[i].phase || Math.hypot(n.x - npcs[i].x, n.z - npcs[i].z) > 1);
  check(changed.length >= 1, `at least one NPC changed state and moved (${changed.map((n) => n.id).join(", ")})`);
  const seats1 = await c.page.evaluate(() => window.__seats());
  const homeSeat = c.world.seats.find((s) => s.id === next.seatId);
  const hold = seats1.holds.find((h) => h.seatId === next.seatId);
  check(hold?.occupantId === next.id && hold.state === "reserved", `${next.seatId} is held for ${next.id} while it is away (${JSON.stringify(hold)})`);
  const props = nearSeat(c, homeSeat, seats1.placements).map((p) => p.asset).sort().join();
  check(seats1.props.includes(next.seatId) && props === "book_open,tea_cup", `the notebook and cup are on ${next.seatId}'s table while ${next.id} is away (${props || "none"})`);
  const fig = (await c.page.evaluate(() => window.__crowd())).find((f) => f.id === me.id);
  check(fig && Math.hypot(fig.x - me.x, fig.z - me.z) < 0.05 && fig.clip !== "write", `${me.id}'s avatar is drawn where the simulation puts it, no longer writing (clip ${fig?.clip})`);
  const bb = await c.page.evaluate((id) => window.__bubble(id), me.id);
  check(bb?.text.startsWith("☕"), `its bubble says it is on a break (${bb?.text})`);
  // 它的座位现在是"保留"：悬停照样提示有人（转镜头找）
  const findHome = async () => {
    const q = await c.seatScreen(next.seatId);
    if (!(await c.reachable(q.x, q.y))) return null;
    return (await c.pickAt(q.x, q.y)) === `seat:${next.seatId}` ? q : null;
  };
  const hq = await c.withRotation(findHome, `${next.seatId} is never clickable from here`);
  await c.page.mouse.move(hq.x, hq.y, { steps: 4 });
  await c.frames(HOVER_FRAMES);
  check((await c.hintText()) === taken && (await c.cursor()) === "default", `a seat an NPC is holding (away on a break) also says ${JSON.stringify(taken)}`);
  // 再快进 2 小时：所有人都还在合理的状态里（没有人卡在半路），座位表里每个 NPC 名下只有自己的学习座位
  await c.advance(2 * 60 * MIN);
  await c.frames(3);
  const late = await c.page.evaluate(() => window.__npcs());
  const seats2 = await c.page.evaluate(() => window.__seats());
  check(late.every((n) => n.phase === "focus" || n.phase === "break"), `2 hours later nobody is stuck halfway (${late.map((n) => `${n.id} ${n.phase}`).join(", ")})`);
  check(late.every((n) => seats2.holds.filter((h) => h.occupantId === n.id && c.world.seats.find((s) => s.id === h.seatId)?.kind === "study").map((h) => h.seatId).join() === n.home), "each NPC still holds exactly its own study seat");
}

// ───────────────────────── M4 批次 D：主页、分享墙、茶水台 ─────────────────────────

const inside = (c, testid) => c.page.evaluate((id) => !!document.querySelector(`[data-testid="${id}"]`)?.contains(document.activeElement), testid);
const activeId = (c) => c.page.evaluate(() => document.activeElement?.id || document.activeElement?.dataset?.testid || document.activeElement?.tagName);
const fillTpl = (tpl, vars) => tpl.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
async function durText(c, seconds) {
  const m = Math.floor(seconds / 60);
  const [dm, dh, dhm] = [await c.uiText("durM"), await c.uiText("durH"), await c.uiText("durHM")];
  const h = Math.floor(m / 60);
  return h === 0 ? fillTpl(dm, { m }) : m % 60 === 0 ? fillTpl(dh, { h }) : fillTpl(dhm, { h, m: m % 60 });
}
async function openProfile(c) {
  await standIfSeated(c);
  await c.el("avatar-btn").click();
  await c.frames(2);
  if (!(await c.visible("profile"))) throw new Abort("the avatar button did not open the profile");
}
async function closeByEsc(c, testid) {
  await c.page.keyboard.press("Escape");
  await c.frames(2);
  return !(await c.visible(testid));
}

// 打开主页能看到批次 B 那一页里记下的事项和时长、日历上今天有颜色；进行中的可以标完成 / 删除（二次确认）；面板打开时 WASD / V 不动、Tab 不跑出面板；Esc 关闭后焦点回到画布
async function stepProfileRecords(c) {
  await openProfile(c);
  const sv = await c.save();
  check((await c.page.evaluate(() => document.elementFromPoint(640, 700)?.dataset?.testid)) === "backdrop" || (await c.page.evaluate(() => !!document.elementFromPoint(640, 700)?.closest('[data-testid="profile"]'))), "the profile covers the 3D view (a click cannot reach the canvas)");
  check(await inside(c, "profile"), `opening the profile moves the keyboard focus into it (active: ${await activeId(c)})`);
  const s0 = await c.state();
  await c.hold("KeyW", 400);
  await c.page.keyboard.press("KeyV");
  await c.frames(3);
  const s1 = await c.state();
  check(dist(s0, s1) < 0.01 && s1.mode === s0.mode, `with the profile open WASD and V do nothing (moved ${f2(dist(s0, s1))} m, mode ${s0.mode} -> ${s1.mode})`);
  // 完成记录：批次 B 的"线性代数"和它的时长
  const done = sv.tasks.find((t) => t.text === "线性代数");
  const want = await durText(c, done.totalSeconds);
  const row = await c.page.evaluate(() => [...document.querySelectorAll('[data-testid="tasks-done"] .task')].map((li) => ({ text: li.dataset.task, time: li.querySelector(".task-time")?.textContent })));
  check(row.some((r) => r.text === "线性代数" && r.time === want), `the completed list shows 线性代数 with ${want} (${JSON.stringify(row)})`);
  const stats = await c.page.evaluate(() => document.querySelector('[data-testid="stat-today"] .stat-value')?.textContent);
  const today = await durText(c, sv.daily[FOCUS_DAY].focusSeconds);
  check(stats === today, `"today" reads ${today} (${stats})`);
  const cell = await c.page.evaluate((d) => document.querySelector(`[data-day="${d}"]`)?.dataset.level, FOCUS_DAY);
  check(Number(cell) >= 2, `the calendar cell for ${FOCUS_DAY} is coloured (level ${cell})`);
  // 悬停一格：提示里有日期和时长
  const box = await c.page.locator(`[data-day="${FOCUS_DAY}"]`).boundingBox();
  await c.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await c.frames(2);
  const tip = await c.page.evaluate(() => document.querySelector('[data-testid="heatmap-tip"]')?.textContent ?? null);
  check(tip !== null && tip.includes("26") && tip.includes(today), `hovering the cell shows its date and time (${tip})`);
  // 进行中："关页面"标完成 → 进完成记录
  const prog = sv.tasks.find((t) => t.text === "关页面" && t.doneMs === null);
  check(!!prog, "the save has 关页面 in progress");
  await c.page.locator('[data-testid="tasks-progress"] .task[data-task="关页面"] [data-testid="task-done"]').click();
  await c.frames(2);
  const sv2 = await c.save();
  const moved = await c.page.evaluate(() => [...document.querySelectorAll('[data-testid="tasks-done"] .task')].map((li) => li.dataset.task));
  check(sv2.tasks.find((t) => t.id === prog.id)?.doneMs !== null && moved.includes("关页面"), `marking 关页面 done moves it to the completed list (${moved.join(", ")})`);
  // Tab 在面板里循环
  for (let i = 0; i < 45; i++) await c.page.keyboard.press("Tab");
  check(await inside(c, "profile"), `45 Tabs later the focus is still inside the profile (active: ${await activeId(c)})`);
  check(await closeByEsc(c, "profile"), "Esc closes the profile");
  check((await activeId(c)) === "scene", `after closing, the focus is back on the canvas (active: ${await activeId(c)})`);
  const w = await c.holdUntilMoved("KeyS", (yaw) => ({ x: -Math.sin(yaw), z: -Math.cos(yaw) }), 0.3);
  check(w.proj > 0.3, `after closing the profile the keyboard moves the player again (${f2(w.proj)} m)`);
}

// 改名字（空 / 超长不保存，有提示）和外观：场景里的角色和头顶气泡跟着变，刷新后还在。删除进行中的事项要二次确认
async function stepProfileEdit(c) {
  // 先造一个进行中的事项来删：坐下写一个，休息时答"还没"
  await sitAtStudySeat(c, "a task to delete");
  await startFromCard(c, "要删掉的事");
  await c.advance(MIN);
  await standIfSeated(c);
  await openProfile(c);
  const sel = '[data-testid="tasks-progress"] .task[data-task="要删掉的事"]';
  await c.page.locator(`${sel} [data-testid="task-delete"]`).click();
  await c.frames(2);
  check(await c.page.locator(`${sel} [data-testid="task-delete-yes"]`).isVisible(), "delete asks to confirm first");
  check(await closeByEsc(c, "task-delete-yes") && (await c.visible("profile")), "Esc cancels the confirmation, not the whole profile");
  await c.page.locator(`${sel} [data-testid="task-delete"]`).click();
  await c.page.locator(`${sel} [data-testid="task-delete-yes"]`).click();
  await c.frames(2);
  check(!(await c.save()).tasks.some((t) => t.text === "要删掉的事") && (await c.page.locator(sel).count()) === 0, "confirming deletes the in-progress task");

  const before = (await c.save()).profile.name;
  const name = c.el("profile-name");
  await name.fill("");
  await name.press("Enter");
  await c.frames(2);
  const empty = await c.page.evaluate(() => document.querySelector('[data-testid="profile-name-note"]')?.textContent);
  check((await c.save()).profile.name === before && empty === (await c.uiText("nameEmpty")), `an empty name is not saved and says so (${empty})`);
  await name.fill("一二三四五六七八九十一二三四五六七");
  await name.press("Enter");
  await c.frames(2);
  const long = await c.page.evaluate(() => document.querySelector('[data-testid="profile-name-note"]')?.textContent);
  check((await c.save()).profile.name === before && long === (await c.uiText("nameTooLong")), `a 17-character name is not saved and says so (${long})`);
  await name.fill("海边的猫");
  await name.press("Enter");
  await c.frames(2);
  check((await c.save()).profile.name === "海边的猫", "a good name is saved on Enter");
  // 换装：发型 2、上衣 5、戴眼镜
  await c.el("look-hair-2").click();
  await c.el("look-top-5").click();
  await c.el("look-acc-glasses").click();
  await c.frames(2);
  const a = await c.avatar();
  const sv = await c.save();
  check(a.spec.hair === 2 && a.spec.top === 5 && a.spec.acc.includes("glasses"), `the player's avatar in the scene is re-dressed at once (${JSON.stringify(a.spec)})`);
  check(JSON.stringify(sv.profile.avatar) === JSON.stringify(a.spec), `and the outfit is saved (${JSON.stringify(sv.profile.avatar)})`);
  check(await c.visible("profile-preview"), "the profile shows the 3D preview");
  // 拖拽预览：转的是预览，不是场景的镜头
  const cam0 = (await c.state()).camYaw;
  const pb = await c.el("profile-preview").boundingBox();
  await c.drag(pb.x + pb.width * 0.3, pb.y + pb.height / 2, pb.x + pb.width * 0.8, pb.y + pb.height / 2);
  await c.frames(2);
  check(Math.abs(adiff((await c.state()).camYaw, cam0)) < 1e-6 && (await c.visible("profile")), "dragging the preview does not turn the scene camera");
  await c.el("profile-close").click();
  await c.frames(3);
  const bub = await c.page.evaluate(() => window.__bubble());
  check(bub?.title === "海边的猫", `the head bubble shows the new name (${JSON.stringify(bub)})`);
  await c.page.reload();
  await c.page.evaluate(() => window.__ready);
  await c.el("enter").click();
  await c.frames(3);
  const a2 = await c.avatar();
  const sv2 = await c.save();
  check(sv2.profile.name === "海边的猫" && JSON.stringify(a2.spec) === JSON.stringify(a.spec), `after a reload the name and the outfit are kept (${sv2.profile.name}, ${JSON.stringify(a2.spec)})`);
  // M4 合并前审查：删掉的事项真的从磁盘上删了（刷新之后读存档，也直接读 localStorage）
  const diskTasks = await c.page.evaluate(() => JSON.parse(localStorage.getItem("seaside-study.v1")).tasks.map((t) => t.text));
  check(!sv2.tasks.some((t) => t.text === "要删掉的事") && !diskTasks.includes("要删掉的事") && diskTasks.includes("线性代数"), `after a reload the deleted task is still gone (on disk: ${diskTasks.join(", ")})`);
  check((await c.page.evaluate(() => window.__bubble()))?.title === "海边的猫", "and the bubble still has the new name");
}

// 设置：语言切换后界面和 NPC 的文字都变；帧率、番茄钟、音量存进存档
async function stepProfileSettings(c) {
  await openProfile(c);
  await c.el("profile-tab-settings").click();
  await c.frames(2);
  const g0 = await c.game();
  const other = g0.lang === "zh" ? "en" : "zh";
  const npcs0 = await c.page.evaluate(() => window.__npcs());
  const tab0 = await c.page.evaluate(() => document.querySelector('[data-testid="profile-tab-records"]')?.textContent);
  await c.el(`set-lang-${other}`).click();
  await c.frames(3);
  const npcs1 = await c.page.evaluate(() => window.__npcs());
  const tab1 = await c.page.evaluate(() => document.querySelector('[data-testid="profile-tab-records"]')?.textContent);
  const b = await c.page.evaluate((id) => window.__bubble(id), npcs1[0].id);
  check((await c.game()).lang === other && (await c.save()).profile.lang === other, `the language switches to ${other} and is saved`);
  check(tab0 !== tab1 && tab1 === (await c.uiText("tabRecords")), `the profile text changes language (${tab0} -> ${tab1})`);
  check(npcs1.every((n, i) => n.name !== npcs0[i].name) && b?.title === npcs1[0].name, `the NPC names change language (${npcs0[0].name} -> ${npcs1[0].name}; bubble ${b?.title})`);
  const focusChanged = npcs1.filter((n, i) => n.focusText && npcs0[i].focusText && n.focusText !== npcs0[i].focusText).length;
  check(focusChanged >= 1, `the NPCs' focus texts change language (${focusChanged} changed)`);
  await c.el("set-fps-60").click();
  await c.el("set-pomo-50/10").click();
  await c.el("set-vol-music").fill("70");
  await c.frames(2);
  const st = (await c.save()).settings;
  check(st.focusFps === 60 && st.pomodoro === "50/10" && Math.abs(st.volumes.music - 0.7) < 1e-9, `frame rate, pomodoro and volume are saved (${JSON.stringify(st)})`);
  // M5 批次 B：画质（自动 / 高 / 中 / 低）。固定在"低"：马上换档、存进存档；面板上写着现在是哪一档
  check((await c.save()).settings.quality === "auto" && (await c.page.evaluate(() => document.querySelector('[data-testid="set-quality-auto"]')?.getAttribute("aria-checked"))) === "true", "the graphics setting starts on auto");
  // 这一页的控制器看的是真实帧间隔（"自动"可能已经换过档）：面板写的必须是现在这一档
  const tierNow = (await quality(c)).tier;
  const row0 = await checkQualityRow(c, tierNow);
  check(row0.ok, `the settings say the current tier is ${tierNow} (${row0.text})`);
  await c.el("set-quality-low").click();
  await c.frames(2);
  const ql = await quality(c);
  const row1 = await checkQualityRow(c, "low");
  check((await c.save()).settings.quality === "low" && ql.setting === "low" && ql.tier === "low" && Math.abs(ql.pixelRatio - 0.7) < 1e-9 && row1.ok, `picking "low" switches at once and is saved (tier ${ql.tier}, pixel ratio ${ql.pixelRatio}; ${row1.text})`);
  // M4 合并前审查：设置真的写到了磁盘——刷新之后再读（也直接读 localStorage）
  await c.page.reload();
  await c.page.evaluate(() => window.__ready);
  await c.el("enter").click();
  await c.frames(3);
  const disk = await c.page.evaluate(() => JSON.parse(localStorage.getItem("seaside-study.v1")));
  const st2 = (await c.save()).settings;
  const qr = await quality(c);
  check(
    disk.settings.focusFps === 60 && disk.settings.pomodoro === "50/10" && Math.abs(disk.settings.volumes.music - 0.7) < 1e-9 && disk.settings.quality === "low" && JSON.stringify(st2) === JSON.stringify(disk.settings),
    `after a reload the settings come back from disk (${JSON.stringify(disk.settings)})`,
  );
  check(disk.profile.lang === other && (await c.game()).lang === other, `and so does the language (${disk.profile.lang})`);
  check(qr.setting === "low" && qr.tier === "low" && qr.bufferWidth === Math.round(W * 0.7), `the reloaded page starts on the saved quality (tier ${qr.tier}, buffer ${qr.bufferWidth}x${qr.bufferHeight})`);
  await openProfile(c);
  await c.el("profile-tab-settings").click();
  await c.el("set-quality-auto").click();
  await c.frames(2);
  check((await c.save()).settings.quality === "auto" && (await quality(c)).setting === "auto", "back to auto");
  await c.el(`set-lang-${g0.lang}`).click();
  await c.el("set-fps-30").click();
  await c.frames(2);
  check(await closeByEsc(c, "profile"), "Esc closes the profile");
  await stepLangName(c);
}

// 界面 critic 第 1 轮：玩家生成的名字（"形容词 + 名词"）按当前语言显示，切换语言后左上角头像的字和头顶气泡跟着变；自己起的名字原样显示
async function stepLangName(c) {
  const avatarLetter = () => c.page.evaluate(() => document.querySelector('[data-testid="avatar-btn"] .avatar-initial')?.textContent ?? null);
  const playerTitle = () => c.page.evaluate(() => window.__bubble()?.title ?? null);
  const own = (await c.save()).profile.name;
  const lang0 = (await c.game()).lang;
  const other = lang0 === "zh" ? "en" : "zh";
  const NAMES = { zh: "困困松果", en: "Sleepy Pine" }; // 词表里同一对下标 [0, 0] 的两种拼法
  const LETTER = { zh: "困", en: "S" };
  await openProfile(c);
  // 面板打开时所有头顶气泡都收起（critic 第 1 轮：气泡从面板边缘露出半截）
  const shownBubbles = await c.page.evaluate(() => [...document.querySelectorAll(".bubble")].filter((el) => getComputedStyle(el).visibility === "visible").length);
  check(shownBubbles === 0, `with the profile open no head bubble is shown (${shownBubbles} visible)`);
  const field = c.el("profile-name");
  await field.fill(NAMES[lang0]);
  await field.press("Enter");
  await c.frames(2);
  check((await c.save()).profile.name === NAMES[lang0], `a generated-looking name is saved (${(await c.save()).profile.name})`);
  await c.el("profile-tab-settings").click();
  await c.el(`set-lang-${other}`).click();
  await c.frames(2);
  const shownField = await c.page.evaluate(() => document.querySelector('[data-testid="profile-name"]')?.value ?? null);
  check(shownField === NAMES[other], `after switching to ${other} the name field shows ${NAMES[other]} (${shownField})`);
  await closeByEsc(c, "profile");
  await c.frames(3);
  const l1 = await avatarLetter();
  const t1 = await playerTitle();
  check(l1 === LETTER[other] && t1 === NAMES[other], `after switching to ${other} the avatar button reads ${LETTER[other]} and the player's bubble ${NAMES[other]} (avatar ${l1}, bubble ${t1})`);
  await openProfile(c);
  await c.el("profile-tab-settings").click();
  await c.el(`set-lang-${lang0}`).click();
  await c.frames(2);
  await closeByEsc(c, "profile");
  await c.frames(3);
  const l2 = await avatarLetter();
  const t2 = await playerTitle();
  check(l2 === LETTER[lang0] && t2 === NAMES[lang0], `switching back to ${lang0} brings back ${LETTER[lang0]} / ${NAMES[lang0]} (avatar ${l2}, bubble ${t2})`);
  // 自己起的名字：切换语言不变
  const mine = "海边的猫";
  await openProfile(c);
  await c.el("profile-name").fill(mine);
  await c.el("profile-name").press("Enter");
  await c.el("profile-tab-settings").click();
  await c.el(`set-lang-${other}`).click();
  await c.frames(2);
  await closeByEsc(c, "profile");
  await c.frames(3);
  const t3 = await playerTitle();
  check(t3 === mine, `a name the player wrote (${mine}) stays as written in ${other} (bubble ${t3})`);
  // 还原：语言和原来的名字
  await openProfile(c);
  await c.el("profile-name").fill(own);
  await c.el("profile-name").press("Enter");
  await c.el("profile-tab-settings").click();
  await c.el(`set-lang-${lang0}`).click();
  await c.frames(2);
  await closeByEsc(c, "profile");
}

// ── 2026-11-28：五种界面语言 ──
const LANGS5 = ["zh", "zh-Hant", "ja", "ko", "en"];
/** 词表里同一对下标 [0, 0] 的五种拼法 */
const GEN_NAME = { zh: "困困松果", "zh-Hant": "睏睏松果", ja: "ねむねむまつぼっくり", ko: "졸린 솔방울", en: "Sleepy Pine" };
const NAME_SHAPE = {
  zh: /^\p{Script=Han}{4}$/u,
  "zh-Hant": /^\p{Script=Han}{4}$/u,
  ja: /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u,
  ko: /^\p{Script=Hangul}+ \p{Script=Hangul}+$/u,
  en: /^[A-Z][a-z]+ [A-Z][a-z]+$/,
};
const ENTRY_TEXT = {
  zh: { title: "海景自习室", enter: "进入" },
  "zh-Hant": { title: "海景自習室", enter: "進入" },
  ja: { title: "海の見える自習室", enter: "入る" },
  ko: { title: "바닷가 자습실", enter: "들어가기" },
  en: { title: "Seaside Study Room", enter: "Enter" },
};
const htmlLangOf = (c) => c.page.evaluate(() => document.documentElement.lang);

// 新的浏览器（没有存档），浏览器语言 = locale：检测出 lang、<html lang> 对、进入画面的文字是那种语言、生成的名字是那种拼法、字体栈是那种语言的
async function stepBrowserLang(c, locale, lang) {
  const nav = await c.page.evaluate(() => navigator.language);
  const g = await c.game();
  const sv = await c.save();
  check(nav === locale && g.lang === lang && sv.profile.lang === lang, `navigator.language ${nav} is detected as ${lang} and saved (game ${g.lang}, save ${sv.profile.lang})`);
  const html = await htmlLangOf(c);
  check(html === HTML_LANG[lang], `<html lang> is ${HTML_LANG[lang]} (${html})`);
  const entry = await c.page.evaluate(() => ({ text: document.querySelector('[data-testid="entry"]')?.textContent ?? "", btn: document.querySelector('[data-testid="enter"]')?.textContent ?? "" }));
  const want = ENTRY_TEXT[lang];
  check((await c.visible("entry")) && entry.text.includes(want.title) && entry.btn.trim() === want.enter, `the entry screen is in ${lang}: ${want.title} / ${want.enter} (${JSON.stringify(entry.text.slice(0, 60))}, button ${JSON.stringify(entry.btn)})`);
  check(NAME_SHAPE[lang].test(sv.profile.name), `the generated name is spelled in ${lang} (${sv.profile.name})`);
  const font = await c.page.evaluate(() => getComputedStyle(document.body).fontFamily);
  if (lang === "en") check(/^"?Nunito"?,/.test(font), `the English page uses Nunito first (${font.slice(0, 40)})`);
  else {
    check(/^"?Segoe UI"?,/.test(font) && font.includes(CJK_FONT[lang]) && !/Nunito/.test(font), `the ${lang} page uses Segoe UI for Latin, then ${CJK_FONT[lang]}; no web font (${font.slice(0, 90)})`);
    const nunito = c.requests.filter((u) => /nunito/i.test(u)).length;
    check(nunito === 0, `no font is downloaded for ${lang} (${nunito} Nunito requests)`);
  }
  await c.el("enter").click();
  await c.frames(3);
  const b = await c.page.evaluate(() => window.__bubble());
  const resting = await c.uiText("resting");
  check(b?.title === sv.profile.name && b?.text === "☕ " + resting, `after entering, the player's bubble is in ${lang} (${JSON.stringify(b)})`);
}

/** 打开主页的设置页，点一种语言（主页还开着） */
async function pickLang(c, lang) {
  await openProfile(c);
  await c.el("profile-tab-settings").click();
  await c.frames(1);
  await c.el(`set-lang-${lang}`).click();
  await c.frames(2);
}

async function stepFiveLangs(c) {
  const avatarLetter = () => c.page.evaluate(() => document.querySelector('[data-testid="avatar-btn"] .avatar-initial')?.textContent ?? null);
  const playerTitle = () => c.page.evaluate(() => window.__bubble()?.title ?? null);
  const own = (await c.save()).profile.name;
  const lang0 = (await c.game()).lang;
  // 名字设成词表生成的那一个（[0, 0]，用当前语言的拼法）
  await openProfile(c);
  await c.el("profile-name").fill(GEN_NAME[lang0]);
  await c.el("profile-name").press("Enter");
  await c.frames(2);
  check((await c.save()).profile.name === GEN_NAME[lang0], `the name is set to the generated ${GEN_NAME[lang0]}`);
  await closeByEsc(c, "profile");
  for (const lang of [...LANGS5.filter((l) => l !== lang0), lang0]) {
    await pickLang(c, lang);
    // 五个按钮都在、各用自己的文字和 lang；选中的是这一个；没有被截断的
    const seg = await c.page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="set-lang-"]')].map((b) => ({ id: b.dataset.testid, text: b.textContent, lang: b.getAttribute("lang"), on: b.getAttribute("aria-checked") === "true", fits: b.scrollWidth <= b.clientWidth + 1 })),
    );
    check(
      seg.length === 5 &&
        seg.map((x) => x.text).join("|") === "简体中文|繁體中文|日本語|한국어|English" &&
        seg.map((x) => x.lang).join("|") === "zh-CN|zh-TW|ja|ko|en" &&
        seg.filter((x) => x.on).map((x) => x.id).join() === `set-lang-${lang}` &&
        seg.every((x) => x.fits),
      `the language row has five buttons in their own words, ${lang} picked, none clipped (${seg.map((x) => `${x.text}${x.on ? "*" : ""}`).join(" ")})`,
    );
    const tab = await c.page.evaluate(() => document.querySelector('[data-testid="profile-tab-settings"]')?.textContent);
    const field = await c.page.evaluate(() => document.querySelector('[data-testid="profile-name"]')?.value ?? null);
    check(
      (await c.game()).lang === lang && (await c.save()).profile.lang === lang && (await htmlLangOf(c)) === HTML_LANG[lang] && tab === (await c.uiText("tabSettings")),
      `switching to ${lang}: the game, the save and <html lang ${HTML_LANG[lang]}> follow at once; the tab reads ${tab}`,
    );
    check(field === GEN_NAME[lang], `in ${lang} the name field shows ${GEN_NAME[lang]} (${field})`);
    await closeByEsc(c, "profile");
    await c.frames(3);
    const [l1, t1] = [await avatarLetter(), await playerTitle()];
    check(l1 === Array.from(GEN_NAME[lang])[0] && t1 === GEN_NAME[lang], `in ${lang} the avatar button and the bubble use ${GEN_NAME[lang]} (avatar ${l1}, bubble ${t1})`);
    // 刷新：语言从磁盘回来（存档里的名字还是当初那一串字，显示按当前语言）
    await c.page.reload();
    await c.page.evaluate(() => window.__ready);
    await c.frames(3);
    const disk = await c.page.evaluate(() => JSON.parse(localStorage.getItem("seaside-study.v1")).profile);
    const [l2, t2] = [await avatarLetter(), await playerTitle()];
    check(
      disk.lang === lang && disk.name === GEN_NAME[lang0] && (await c.game()).lang === lang && (await htmlLangOf(c)) === HTML_LANG[lang] && t2 === GEN_NAME[lang] && l2 === Array.from(GEN_NAME[lang])[0],
      `after a reload the page is still in ${lang} (disk ${disk.lang}, stored name ${disk.name} shown as ${t2}, avatar ${l2})`,
    );
  }
  // 还原名字
  await openProfile(c);
  await c.el("profile-name").fill(own);
  await c.el("profile-name").press("Enter");
  await c.frames(2);
  await closeByEsc(c, "profile");
}

// 分享墙：点软木板 → 走过去 → 便利贴面板；贴一张，3D 墙上多一张、刷新后还在、能删（二次确认）
async function clickSpot(c, spotId, worldPoint) {
  const spot = c.world.spots.find((x) => x.id === spotId);
  const s0 = await standIfSeated(c);
  if (s0.phase !== "free") throw new Abort(`clicking the ${spotId} spot needs a free player (phase ${s0.phase})`);
  await walkNear(c, spot.stand, 3.5, `the ${spotId} spot`);
  const find = async () => {
    const q = await c.project(worldPoint);
    if (!q.onScreen || !(await c.reachable(q.x, q.y))) return null;
    return (await c.pickAt(q.x, q.y)) === `spot:${spotId}` ? q : null;
  };
  const q = await c.withRotation(find, `the ${spotId} spot is never clickable from nearby`);
  await c.page.mouse.move(q.x, q.y, { steps: 4 });
  await c.frames(HOVER_FRAMES);
  const want = await c.uiText(spotId === "tea" ? "hintTea" : "hintWall");
  check((await c.hintText()) === want && (await c.cursor()) === "pointer", `hovering the ${spotId} spot says ${JSON.stringify(want)} with a pointer (hint ${JSON.stringify(await c.hintText())}, cursor ${await c.cursor()})`);
  await c.page.mouse.click(q.x, q.y);
  return spot;
}

async function stepWall(c) {
  const board = await c.page.evaluate(() => window.__wallNotes());
  check(board.count === 15 && board.meshes === 1, `the cork board shows the 15 preset notes as one mesh (${JSON.stringify(board)})`);
  const wallSpot = c.world.spots.find((x) => x.id === "wall");
  const boardPoint = [wallSpot.stand.x + 0.55, 1.62, wallSpot.stand.z + 0.05]; // 软木板中间（板面在站位点东边约 0.57 m）
  const spot = await clickSpot(c, "wall", boardPoint);
  const t0 = Date.now();
  while (!(await c.visible("wall")) && Date.now() - t0 < 15000) await sleep(100);
  const s = await c.state();
  check(await c.visible("wall"), "clicking the cork board walks there and opens the note panel");
  check(dist(s, spot.stand) < 0.35, `the player stands at the wall spot (${f2(dist(s, spot.stand))} m away)`);
  const notes0 = await c.page.evaluate(() => [...document.querySelectorAll('[data-testid="wall-notes"] .note')].map((n) => ({ by: n.querySelector(".note-by")?.textContent, mine: n.classList.contains("mine") })));
  const npcNames = (await c.page.evaluate(() => window.__npcs())).map((n) => n.name);
  check(notes0.length === 15 && notes0.every((n) => !n.mine && npcNames.some((name) => n.by.includes(name))), `the panel shows the 15 preset notes signed by the NPCs (${notes0.length}; ${notes0.slice(0, 3).map((n) => n.by).join(", ")})`);
  check((await activeId(c)) === "wall-input", `the text box has the focus (${await activeId(c)})`);
  const p0 = await c.state();
  await c.page.keyboard.type("wasd v ");
  await c.frames(3);
  const p1 = await c.state();
  check(dist(p0, p1) < 0.01 && p1.mode === p0.mode, "typing w, a, s, d and v into the note does not move the player or switch the view");
  await c.el("wall-input").fill("e2e：今天背完了 50 个单词");
  await c.el("wall-color-2").click();
  await c.el("wall-post").click();
  await c.frames(3);
  const notes1 = await c.page.evaluate(() => [...document.querySelectorAll('[data-testid="wall-notes"] .note')].map((n) => ({ text: n.querySelector(".note-text")?.textContent, mine: n.classList.contains("mine") })));
  const sv = await c.save();
  const board1 = await c.page.evaluate(() => window.__wallNotes());
  check(notes1.length === 16 && notes1[0].mine && notes1[0].text === "e2e：今天背完了 50 个单词", `the new note is first in the panel (${notes1.length} notes)`);
  check(sv.wallNotes.length === 1 && sv.wallNotes[0].color === 2, `the note is saved with its colour (${JSON.stringify(sv.wallNotes)})`);
  check(board1.count === 16 && board1.triangles > board.triangles, `the 3D board shows one more note at once (${board.count} -> ${board1.count})`);
  check(await closeByEsc(c, "wall"), "Esc closes the note panel");
  check((await activeId(c)) === "scene", "and the focus goes back to the canvas");
  await c.page.reload();
  await c.page.evaluate(() => window.__ready);
  await c.frames(2); // 这一页带 ?enter=1：刷新后直接进，没有"进入"按钮
  check((await c.save()).wallNotes.length === 1 && (await c.page.evaluate(() => window.__wallNotes())).count === 16, "after a reload the note is still on the wall");
  await clickSpot(c, "wall", boardPoint);
  const t1 = Date.now();
  while (!(await c.visible("wall")) && Date.now() - t1 < 15000) await sleep(100);
  check(await c.visible("wall"), "the note panel opens again");
  await c.el("note-delete").click();
  await c.frames(2);
  check(await closeByEsc(c, "note-delete-yes") && (await c.visible("wall")), "Esc cancels the delete confirmation, the panel stays open");
  await c.el("note-delete").click();
  await c.el("note-delete-yes").click();
  await c.frames(3);
  check((await c.save()).wallNotes.length === 0 && (await c.page.evaluate(() => window.__wallNotes())).count === 15, "confirming takes the note down: the save and the 3D board are back to 15");
  await c.el("wall-close").click();
  await c.frames(2);
  // M4 合并前审查：撕掉的便利贴真的从磁盘上没了
  await c.page.reload();
  await c.page.evaluate(() => window.__ready);
  await c.frames(2);
  const disk = await c.page.evaluate(() => JSON.parse(localStorage.getItem("seaside-study.v1")).wallNotes.length);
  check((await c.save()).wallNotes.length === 0 && disk === 0 && (await c.page.evaluate(() => window.__wallNotes())).count === 15, `after a reload the note is still gone (${disk} notes on disk, 15 on the board)`);
}

// 茶水台：点台子 → 走过去 → 站着喝一口（手里有杯子）→ 回到 idle；状态一直是休息
async function stepTea(c) {
  const tea = c.world.spots.find((x) => x.id === "tea");
  const point = [tea.stand.x + 0.3, 0.89, tea.stand.z - 0.8]; // 台面上（站位点北边 0.8 m，茶具和点心盘之间）
  const spot = await clickSpot(c, "tea", point);
  const t0 = Date.now();
  let a = await c.avatar();
  while (!a.drinking && Date.now() - t0 < 15000) {
    await sleep(80);
    a = await c.avatar();
  }
  await c.frames(2);
  a = await c.avatar();
  const s = await c.state();
  check(a.drinking && a.clip === "drink" && a.cup === true, `clicking the tea counter walks there and drinks with a cup in hand (clip ${a.clip}, cup ${a.cup})`);
  check(dist(s, spot.stand) < 0.35 && s.phase === "free", `standing at the tea spot (${f2(dist(s, spot.stand))} m away, phase ${s.phase})`);
  check((await c.game()).status === "rest", "the status stays 'rest'");
  await c.page.waitForTimeout(3200);
  const after = await c.avatar();
  check(!after.drinking && after.clip === "idle" && after.cup === false, `after the sip the avatar is back in idle (clip ${after.clip})`);
  check(Math.abs(adiff((await c.state()).yaw, spot.yaw)) < 0.1, "and faces the tea counter");
}

// 降级页上照样能专注：坐下之后卡片回车开始，角落计时器出现
async function checkFocusWorks(c, what) {
  if (!(await c.visible("focus-card"))) await sitAtStudySeat(c, what);
  const g = await startFromCard(c, "");
  check(g.focusing === true && (await c.visible("focus-hud")), `${what}: sitting down and starting focus works (focusing ${g.focusing})`);
}

// ───────────────────────── M5 批次 A：音频 ─────────────────────────
// 无头 Chrome 里听不到声音：读 __audio()（混音器的状态：阶段、各 gain、海浪低通、每个 <audio> 元素在不在播、音效表的调用和请求）。
// 这一页不带 ?enter=1：真的点一次"进入"（用户手势）。仓库里没有音频文件（别人的克隆）时，元素那几条跳过并打印说明。

const AUDIO_PATH = "/assets/audio/";
const audioReqs = (requests) => requests.filter((u) => new URL(u).pathname.includes(AUDIO_PATH)).map((u) => new URL(u).pathname.split(AUDIO_PATH)[1]);
const audioInfo = (c) => c.page.evaluate(() => window.__audio());
const sq = (v) => v * v;
async function audioUntil(c, pred, limitMs = 10000) {
  const t0 = Date.now();
  let a = await audioInfo(c);
  while (!pred(a) && Date.now() - t0 < limitMs) {
    await sleep(100);
    a = await audioInfo(c);
  }
  return a;
}
const playing = (a, layer) => a.elements.filter((e) => e.layer === layer && !e.paused);

async function stepAudioEnter(c) {
  await c.page.waitForTimeout(1500); // 加载完、进入画面上停一会儿：这段时间里也不许有音频请求
  const a0 = await audioInfo(c);
  const before = audioReqs(c.requests);
  check(a0.state === "idle" && a0.context === null && before.length === 0, `before "Enter" there is no AudioContext and no audio request (state ${a0.state}, ${before.length} requests: ${before.join(", ")})`);
  await c.el("enter").click();
  const a = await audioUntil(c, (x) => x.state === "running" && (x.available.music === 0 || playing(x, "music").length > 0) && (!x.available.waves || playing(x, "waves").length > 0));
  check(a.state === "running" && a.context === "running", `clicking "Enter" starts the mixer (state ${a.state}, AudioContext ${a.context})`);
  const reqs = audioReqs(c.requests);
  check(reqs[0] === "manifest.json", `the first audio request after "Enter" is the manifest (${reqs.slice(0, 3).join(", ")})`);
  const sv = (await c.save()).settings.volumes;
  check(Math.abs(a.gains.music - sq(sv.music)) < 1e-9 && Math.abs(a.gains.waves - sq(sv.waves)) < 1e-9 && a.gains.rain === 0, `the saved volumes go through v² (music ${sv.music} -> ${a.gains.music}, waves ${sv.waves} -> ${a.gains.waves}, rain ${sv.rain} -> ${a.gains.rain})`);
  check(a.room === "library" && a.filterHz === 900 && Math.abs(a.gains.wavesRoom - 0.45) < 1e-9, `in the library the waves are low-passed at 900 Hz and x0.45 (room ${a.room}, ${a.filterHz} Hz, x${a.gains.wavesRoom})`);
  if (a.available.music === 0 || !a.available.waves) {
    note(`no audio files in this checkout (music ${a.available.music}, waves ${a.available.waves}): bgm/ and sound/ are not here, so the <audio> element checks are skipped`);
    c.audioFiles = false;
    return;
  }
  c.audioFiles = true;
  const m = playing(a, "music");
  const w = playing(a, "waves");
  check(m.length === 1 && /^music-\d-[a-z0-9-]+\.mp3$/.test(m[0].src) && m[0].src === `${a.track}.mp3`, `one music <audio> is playing, from the copied file (${m.map((e) => e.src).join(", ")}; track ${a.track})`);
  check(w.length === 1 && w[0].src === "ambience-waves.mp3", `one waves <audio> is playing (${w.map((e) => e.src).join(", ")})`);
  check(a.elements.filter((e) => e.layer === "rain").every((e) => e.src === null && e.paused) && !reqs.includes("ambience-rain.mp3"), "rain is at 0 by default: its elements have no source and the rain file is never requested");
  // 媒体请求的事件比元素开始播放晚一点才到 Node 这边：等它出现
  const t0 = Date.now();
  let music = [];
  while (Date.now() - t0 < 5000) {
    music = [...new Set(audioReqs(c.requests).filter((r) => r.startsWith("music-")))];
    if (music.length) break;
    await sleep(100);
  }
  check(music.length === 1 && music[0] === `${a.track}.mp3`, `only the first track is fetched, not all seven (${music.join(", ")})`);
}

async function stepAudioVolumes(c) {
  await openProfile(c);
  await c.el("profile-tab-settings").click();
  await c.frames(2);
  const soon = await c.page.evaluate(() => document.querySelector('[data-testid="profile"] .set-block small')?.textContent ?? null);
  check(soon === null, `the settings no longer say the sound is coming (${JSON.stringify(soon)})`);
  for (const [k, v] of [["music", 70], ["waves", 20], ["rain", 40]]) {
    await c.el(`set-vol-${k}`).fill(String(v));
    await c.frames(1);
    const a = await audioInfo(c);
    check(Math.abs(a.gains[k] - sq(v / 100)) < 1e-9, `dragging the ${k} slider to ${v} sets its gain to ${f2(sq(v / 100))} at once (${a.gains[k]})`);
  }
  if (c.audioFiles) {
    const a = await audioUntil(c, (x) => playing(x, "rain").length === 1);
    check(playing(a, "rain").length === 1 && playing(a, "rain")[0].src === "ambience-rain.mp3", `turning the rain up loads and plays the rain loop (${a.elements.filter((e) => e.layer === "rain").map((e) => `${e.src}:${e.paused ? "paused" : "playing"}`).join(", ")})`);
  }
  await c.el("set-vol-rain").fill("0");
  await c.frames(1);
  const a1 = await audioUntil(c, (x) => playing(x, "rain").length === 0, 3000);
  check(a1.gains.rain === 0 && playing(a1, "rain").length === 0, `rain back at 0: gain 0 and its element is paused (${playing(a1, "rain").length} playing)`);
  await c.el("set-vol-music").fill("0");
  await c.frames(1);
  const a2 = await audioUntil(c, (x) => playing(x, "music").length === 0, 3000);
  check(a2.gains.music === 0 && playing(a2, "music").length === 0, `music at 0: gain 0 and the music is paused (${playing(a2, "music").length} playing)`);
  await c.el("set-vol-music").fill("70");
  await c.frames(1);
  if (c.audioFiles) {
    const a3 = await audioUntil(c, (x) => playing(x, "music").length === 1, 5000);
    check(playing(a3, "music").length === 1, "music back up: it plays again");
  }
  const st = (await c.save()).settings.volumes;
  check(st.music === 0.7 && st.waves === 0.2 && st.rain === 0, `the volumes are saved (${JSON.stringify(st)})`);
  await c.el("set-vol-waves").fill("60");
  await c.frames(1);
  check(await closeByEsc(c, "profile"), "Esc closes the profile");
}

async function stepAudioSfx(c) {
  const seat = await sitAtStudySeat(c, "sound effects");
  console.log(`  info seat: ${seat.id}`);
  await c.page.keyboard.press("Escape"); // 卡片 = 跳过 → 专注
  await c.frames(2);
  await standIfSeated(c);
  const a = await audioInfo(c);
  const sfxReqs = audioReqs(c.requests).filter((r) => r.startsWith("sfx/"));
  check((a.sfx?.calls.sit ?? 0) >= 1 && (a.sfx?.calls.stand ?? 0) >= 1, `sitting down and standing up ask for the "sit" and "stand" sounds (${JSON.stringify(a.sfx?.calls)})`);
  const listed = Object.entries(a.sfx?.states ?? {}).filter(([, s]) => s !== "absent").map(([n]) => n);
  check(sfxReqs.length === listed.length && Object.values(a.sfx?.requests ?? {}).every((n) => n === 1), `each sound effect file is requested at most once; with no files nothing is requested (${sfxReqs.length} requests, ${listed.length} listed: ${listed.join(", ") || "none"})`);
  if (!listed.length) note("there are no sound effect files yet (sfx/ is empty): every effect is silent");
}

async function stepAudioRooms(c) {
  for (const [room, target, hz, k] of [
    ["lounge", { x: 18.5, z: 3.2 }, 2800, 0.7],
    ["terrace", { x: 18.5, z: 8.3 }, 20000, 1.0],
  ]) {
    await walkNear(c, target, 1.2, `the ${room}`);
    const a = await audioUntil(c, (x) => x.room === room, 3000);
    check(a.room === room && a.filterHz === hz && Math.abs(a.gains.wavesRoom - k) < 1e-9, `in the ${room} the waves target ${hz} Hz and x${k} (room ${a.room}, ${a.filterHz} Hz, x${a.gains.wavesRoom})`);
    await c.page.waitForTimeout(1800); // 1.5 s 的过渡走完
    const b = await audioInfo(c);
    check(Math.abs(b.filterValue - hz) / hz < 0.08 && Math.abs(b.values.wavesRoom - k) < 0.05, `after 1.8 s the filter and the gain have arrived (${Math.round(b.filterValue)} Hz, x${f2(b.values.wavesRoom)})`);
  }
}

async function stepAudioSeams(c) {
  if (!c.audioFiles) return note("no audio files: crossfades not checked");
  const a0 = await audioInfo(c);
  const ok = await c.page.evaluate(() => [window.__audioSeek("music", 6), window.__audioSeek("waves", 3)]);
  check(ok[0] && ok[1], `the music and the waves can be moved near their ends (${ok})`);
  let both = { music: false, waves: false };
  let a = a0;
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    a = await audioInfo(c);
    if (playing(a, "music").length === 2) both.music = true;
    if (playing(a, "waves").length === 2) both.waves = true;
    if (both.music && both.waves && a.track !== a0.track && playing(a, "music").length === 1 && playing(a, "waves").length === 1) break;
  }
  check(both.music && a.track !== a0.track && a.played.at(-1) === a.track && a.played.at(-2) === a0.track, `the next track starts before the last one ends and they overlap (${a0.track} -> ${a.track}; both playing: ${both.music})`);
  check(both.waves, "the waves loop: a second element takes over before the end of the file (both playing for a moment)");
  check(playing(a, "music").length === 1 && playing(a, "waves").length === 1, `after the crossfade the old elements are paused (${playing(a, "music").length} music, ${playing(a, "waves").length} waves playing)`);
}

// ───────────────────────── M5 批次 B：画质自适应、换座位、往返缓存、两个标签页 ─────────────────────────
// 画质：无头浏览器的真实帧间隔不可控，所以先 __qualityFake(true)（真实的帧间隔不再交给控制器），再用 __qualityFeed 喂假的；
// 换档照常生效（像素比 → 后备缓冲的尺寸、NPC 的描边距离），这些都从页面上读回来核对。

const quality = (c) => c.page.evaluate(() => window.__quality());
const feedQ = (c, ms, count, capped = false) => c.page.evaluate(([m, n, k]) => window.__qualityFeed(m, n, k), [ms, count, capped]);

/** 每个 NPC 的描边开着 ⇔ 离镜头不超过 outlineM（米；水平距离，和 crowd.ts 的 view 一样）。 */
async function outlinesFollowDistance(c, outlineM) {
  await c.frames(2);
  const s = await c.state();
  const figs = await c.page.evaluate(() => window.__crowd());
  const bad = figs.filter((f) => f.real && f.outline !== Math.hypot(f.x - s.cam.x, f.z - s.cam.z) <= outlineM);
  return { ok: figs.length > 0 && bad.length === 0, figs, bad };
}

async function stepQuality(c) {
  const q0 = await quality(c);
  check(q0.setting === "auto" && q0.tier === "high" && q0.pixelRatio === 1 && q0.bufferWidth === W && q0.bufferHeight === H, `a new save starts on auto / high: pixel ratio ${q0.pixelRatio}, buffer ${q0.bufferWidth}x${q0.bufferHeight}`);
  check(q0.crowd?.outlined === 6 && q0.crowd.throttled === 0, `on high every NPC has its outline and full-rate animation (${JSON.stringify(q0.crowd)})`);
  await c.page.evaluate(() => window.__qualityFake(true));
  // 60 fps 稳定：不换
  check((await feedQ(c, 16.7, 600)).length === 0, "10 s at a steady 60 fps: no change");
  // 浏览器把 rAF 限到 30 fps（Chrome 省电模式；M5 合并前审查 Important 4）：恒定 33.3 ms 的帧。降一档也不会变快 → 冷却结束就退回 high，之后不再降
  const p30 = await feedQ(c, 1000 / 30, 900);
  const q30 = await quality(c);
  check(p30.length <= 2 && (p30.length === 0 || (p30[0].to === "medium" && p30[1]?.to === "high")) && q30.tier === "high", `30 s of a browser-capped 30 fps: at most one brief drop, then back to high (${p30.map((x) => `${x.to} at ${Math.round(x.frame * 33.3)} ms`).join(", ") || "no change"}; tier ${q30.tier})`);
  const p30b = await feedQ(c, 1000 / 30, 1800);
  check(p30b.length === 0 && (await quality(c)).tier === "high" && (await quality(c)).controller.holdMs !== null, `another 60 s at 30 fps: no more drops, stays on high (${JSON.stringify(p30b)}, hold ${(await quality(c)).controller.holdMs})`);
  check(q30.controller.drops.high === 0, `the useless drop does not count towards the back-off (drops ${JSON.stringify(q30.controller.drops)})`);
  // 回到 60 fps（解除上面的停止降档）：下面的 25 ms 那一条要从低于 25 ms 的平滑值出发（从 33 ms 往下逼近 25 ms 时平滑值一直略高于 25 ms，算卡）
  check((await feedQ(c, 16.7, 120)).length === 0 && (await quality(c)).controller.holdMs === null, "back at 60 fps: no change, and auto drops are allowed again");
  // 25 ms 的帧不算"比 25 ms 慢"、单帧卡顿不算
  check((await feedQ(c, 25, 400)).length === 0, "10 s of 25 ms frames: no change (the limit is slower than 25 ms)");
  await feedQ(c, 16.7, 60);
  const hitch = await c.page.evaluate(() => [...window.__qualityFeed(400, 1), ...window.__qualityFeed(16.7, 120)]);
  check(hitch.length === 0, "one 400 ms hitch (and the giant first frame after a background tab) does not count");
  await feedQ(c, 16.7, 60);
  // 卡：40 ms 一帧，连续 3 s → 中
  const d1 = await feedQ(c, 40, 100);
  const t1 = d1[0] ? d1[0].frame * 40 : null;
  check(d1.length === 1 && d1[0].to === "medium" && t1 >= 3000 && t1 < 3600, `40 ms frames: drops to medium after ${t1} ms of stutter (needs 3 s)`);
  const q1 = await quality(c);
  check(q1.tier === "medium" && Math.abs(q1.pixelRatio - 0.85) < 1e-9 && q1.bufferWidth === Math.round(W * 0.85) && q1.bufferHeight === Math.round(H * 0.85), `medium: pixel ratio ${q1.pixelRatio}, buffer ${q1.bufferWidth}x${q1.bufferHeight}`);
  const o1 = await outlinesFollowDistance(c, 10);
  check(q1.crowd.detail.outlineM === 10 && q1.crowd.detail.animEvery === 3 && o1.ok, `medium: NPCs beyond 10 m lose their outline, the rest keep it (${o1.figs.map((f) => `${f.id} ${f.outline ? "outline" : "none"}`).join(", ")})`);
  // 冷却：降档真的让帧变快了（40 → 34 ms），但还在卡：换档后 5 s 内不换也不累计，冷却结束后再连续卡 3 s → 低
  // （M5 合并前审查：冷却期内不累计；降档后帧没变快的情况见上面的 30 fps，会退回原来那一档）
  const d2 = await feedQ(c, 34, 300);
  const t2 = d2[0] ? 4000 + d2[0].frame * 34 : null;
  check(d2.length === 1 && d2[0].to === "low" && t2 - t1 >= 8000 && t2 - t1 < 8300, `still stuttering (faster after the drop): the next drop (to low) comes after the 5 s cooldown plus 3 s (${t2 - t1} ms after the first)`);
  const q2 = await quality(c);
  check(q2.tier === "low" && Math.abs(q2.pixelRatio - 0.7) < 1e-9 && q2.bufferWidth === Math.round(W * 0.7), `low: pixel ratio ${q2.pixelRatio}, buffer ${q2.bufferWidth}x${q2.bufferHeight}`);
  check((await feedQ(c, 29, 300)).length === 0 && (await quality(c)).tier === "low", "stuttering on low (faster again, 29 ms) stays on low (nothing below it)");
  // 入座专注的 30 fps 限帧不算卡顿
  check((await feedQ(c, 33.3, 300, true)).length === 0, "10 s at the 30 fps focus cap: no change (the cap is not stutter)");
  // 回升：按时到的帧连续 20 s → 升一档；从 high 掉下来过一次，再升回 high 也是 20 s
  const u1 = await feedQ(c, 16.7, 1500);
  const tu1 = u1[0] ? u1[0].frame * 16.7 : null;
  check(u1.length === 1 && u1[0].to === "medium" && tu1 >= 20000 && tu1 < 21500, `20 s on time: back up to medium (after ${Math.round(tu1)} ms)`);
  const u2 = await feedQ(c, 16.7, 1500);
  check(u2.length === 1 && u2[0].to === "high", `another 20 s: back to high (${JSON.stringify(u2)})`);
  const q3 = await quality(c);
  check(q3.tier === "high" && q3.pixelRatio === 1 && q3.bufferWidth === W, `high again: buffer ${q3.bufferWidth}x${q3.bufferHeight}`);
  // 退避：回到 high 又卡 → 中；这次再升回 high 要 40 s
  await feedQ(c, 40, 100);
  check((await quality(c)).tier === "medium", "stuttering again on high drops to medium again");
  const back = await feedQ(c, 16.7, 1500);
  const q4 = await quality(c);
  check(back.length === 0 && q4.controller.needRiseMs === 40000, `the second try at high waits twice as long (20 s on time: ${back.length} changes, needs ${q4.controller.needRiseMs} ms)`);
  const back2 = await feedQ(c, 16.7, 1300);
  check(back2.length === 1 && back2[0].to === "high", "after 40 s on time it goes back to high");
  await c.page.evaluate(() => window.__qualityFake(false));
  // 冻结（截图 / gate）固定在 high
  const frozen = await c.page.evaluate(() => {
    window.__qualityFake(true);
    // 8 s：刚升回 high 还在冷却里（冷却期内不累计），冷却结束后再卡 3 s 才掉到 medium（原来喂 4 s：冷却期内也累计）
    window.__qualityFeed(40, 200);
    const before = window.__quality().tier;
    window.__shot("library-overview");
    const q = window.__quality();
    return { before, tier: q.tier, ratio: q.pixelRatio, outlined: q.crowd?.outlined };
  });
  check(frozen.before === "medium" && frozen.tier === "high" && frozen.ratio === 1 && frozen.outlined === 6, `a frozen shot is always drawn on high (${frozen.before} before the freeze -> ${frozen.tier}, pixel ratio ${frozen.ratio}, ${frozen.outlined} outlines)`);
}

// 设置页的画质（固定档 + 自动）在 stepProfileSettings 里；这里核对面板上显示的"现在"
async function checkQualityRow(c, want) {
  const text = await c.page.evaluate(() => document.querySelector('[data-testid="quality-now"]')?.textContent ?? null);
  const label = await c.uiText({ high: "qualityHigh", medium: "qualityMedium", low: "qualityLow" }[want]);
  return { ok: text !== null && text.includes(label), text };
}

// 专注中点别的座位（M4 合并前审查）：和点茶水台一样，先走"休息"（完成询问 → 起身），再走过去坐下
async function stepSwitchSeat(c) {
  const a = await sitAtStudySeat(c, "switch seats");
  await startFromCard(c, "换座位");
  await c.advance(2 * MIN);
  // 第三人称看得到更多座位（2026-11-28 起坐下保持视角：从第三人称坐下的就已经是第三人称）
  if ((await c.state()).mode === "first") {
    await c.page.keyboard.press("KeyV");
    await c.page.waitForTimeout(900);
  }
  const b = await c.withRotation(() => c.clickableSeat({ kind: "study", exclude: a.id }), `no other study seat is clickable while seated at ${a.id}`);
  const p = await c.seatScreen(b.id);
  await c.page.mouse.click(p.x, p.y);
  await c.frames(3);
  check(await c.visible("done-ask"), `focusing at ${a.id}, clicking ${b.id} asks "${await c.uiText("doneTitle")}" first (as the tea counter does)`);
  const holds = (await c.page.evaluate(() => window.__seats())).holds;
  check(holds.some((h) => h.seatId === b.id && h.occupantId === "player" && h.state === "claimed"), `while the question is open ${b.id} is claimed for the player (no NPC takes it)`);
  check((await c.state()).phase === "seated", "still seated while being asked");
  await c.el("done-no").click();
  await c.sampleUntil((x) => x.phase === "seated" && x.seatId === b.id, { limitMs: 25000 });
  await c.frames(2);
  const sv = await c.save();
  const last = sv.sessions.at(-1);
  check(last?.endReason === "rest" && sv.activeSession === null, `the session at ${a.id} ended with endReason rest (${last?.endReason})`);
  const card = await c.page.evaluate(() => document.querySelector('[data-testid="focus-input"]')?.value ?? null);
  check(card === "换座位", `then walks over, sits at ${b.id} and the card offers to continue "换座位" (${JSON.stringify(card)})`);
  const holds2 = (await c.page.evaluate(() => window.__seats())).holds.filter((h) => h.occupantId === "player");
  check(holds2.length === 1 && holds2[0].seatId === b.id && holds2[0].state === "seated", `sitting at the other study seat releases ${a.id} (${JSON.stringify(holds2)})`);
  // 没写内容（卡片里预填着"换座位"：Esc = 跳过，这一段不关联事项）：不问，直接起身走过去
  await c.page.keyboard.press("Escape");
  await c.frames(2);
  check((await c.game()).focusing && (await c.game()).focusText === null, "Esc on the card focuses without a task");
  await c.advance(MIN);
  if ((await c.state()).mode === "first") {
    await c.page.keyboard.press("KeyV");
    await c.page.waitForTimeout(900);
  }
  const cBack = await c.withRotation(() => c.clickableSeat({ kind: "study", exclude: b.id }), `no other study seat is clickable while seated at ${b.id}`);
  const q = await c.seatScreen(cBack.id);
  await c.page.mouse.click(q.x, q.y);
  await c.frames(2);
  check(!(await c.visible("done-ask")), "without a task there is nothing to ask: it stands up straight away");
  await c.sampleUntil((x) => x.phase === "seated" && x.seatId === cBack.id, { limitMs: 25000 });
  check((await c.save()).sessions.at(-1)?.endReason === "rest", `and sits at ${cBack.id}`);
  // 点自己坐着的座位：什么都不做（不结束专注）
  await c.page.keyboard.press("Escape");
  await c.frames(2);
  const own = await c.seatScreen(cBack.id);
  if (await c.reachable(own.x, own.y)) {
    await c.page.mouse.click(own.x, own.y);
    await c.frames(3);
    check((await c.game()).focusing && (await c.state()).phase === "seated", "clicking the seat you are sitting on does nothing");
  }
}

// 离开去的页面（data: 网址：不向本站要 favicon，不会留下一条 404）
const AWAY = "data:text/html,<p>away</p>";
/** 往返缓存那一步离开多久（真实时间）：要超过 15 s 的心跳间隔。 */
const AWAY_MS = 20_000;
// 往返缓存（bfcache）：导航到别的页面再"后退"，页面从缓存里恢复（pageshow 的 persisted = true）——离开的时间不能算进专注
/**
 * 离开到 AWAY、（期间 whileAway()）、再"后退"。返回 restored = 页面是不是从缓存里恢复的（不是 = 重新加载了：Chrome 不保证每次都缓存，
 * 例如内存紧张时把它赶出去），以及没缓存时 Chrome 给的原因（notRestoredReasons）。
 */
/** 离开之前在页面里挂上记录器：pageshow 的 persisted，以及 pagehide / visibilitychange / pageshow 的先后顺序（M5 合并前审查要看恢复时谁先到）。 */
const markBeforeLeaving = (c) =>
  c.page.evaluate(() => {
    window.__bfMarker = 1;
    window.__bfShows = [];
    window.__bfEvents = [];
    window.addEventListener("pageshow", (e) => {
      window.__bfShows.push(e.persisted);
      window.__bfEvents.push(`pageshow(persisted=${e.persisted})`);
    });
    window.addEventListener("pagehide", (e) => window.__bfEvents.push(`pagehide(persisted=${e.persisted})`));
    document.addEventListener("visibilitychange", () => window.__bfEvents.push(`visibilitychange(${document.visibilityState})`));
  });

async function leaveAndBack(c, whileAway = async () => {}) {
  await markBeforeLeaving(c);
  await c.page.goto(AWAY);
  await whileAway();
  await c.page.goBack({ waitUntil: "commit" }); // 从缓存恢复时没有 load 事件
  await c.page.waitForFunction(() => (Array.isArray(window.__bfShows) && window.__bfShows.length > 0) || (window.__ready !== undefined && window.__bfMarker === undefined), null, { timeout: 20000 });
  const r = await c.page.evaluate(() => ({ marker: window.__bfMarker ?? null, shows: window.__bfShows ?? null, events: window.__bfEvents ?? null }));
  if (r.marker === 1 && r.shows?.at(-1) === true) return { restored: true, shows: r.shows, events: r.events, reasons: null };
  await c.page.evaluate(() => window.__ready);
  const reasons = await c.page.evaluate(() => JSON.stringify(performance.getEntriesByType("navigation")[0]?.notRestoredReasons ?? null));
  return { restored: false, shows: r.shows, events: r.events, reasons };
}

/**
 * 离开、（期间 whileAway()）、后退，等页面安定下来：kind = "reloaded"（从缓存恢复后页面自己 location.reload() 了：导航类型 reload）、
 * "restored"（从缓存恢复、没有重新加载：等 2 s 记号还在）、"fresh"（Chrome 没用缓存，按后退重新加载了：导航类型 back_forward）。
 * 重新加载时页面会被换掉，期间 evaluate 可能抛"执行上下文没了"：每 100 ms 重试。
 */
async function leaveAndSettle(c, whileAway) {
  await markBeforeLeaving(c);
  await c.page.goto(AWAY);
  await whileAway();
  await c.page.goBack({ waitUntil: "commit" });
  const t0 = Date.now();
  let seenRestore = null;
  while (Date.now() - t0 < 25000) {
    try {
      const r = await c.page.evaluate(() => ({
        marker: window.__bfMarker ?? null,
        shows: window.__bfShows ?? null,
        events: window.__bfEvents ?? null,
        ready: window.__ready !== undefined,
        nav: performance.getEntriesByType("navigation")[0]?.type ?? null,
      }));
      if (r.marker === 1 && r.shows?.length) {
        seenRestore ??= { at: Date.now(), events: r.events };
        if (Date.now() - seenRestore.at > 2000) return { kind: "restored", events: r.events };
      } else if (r.marker === null && r.ready) {
        await c.page.evaluate(() => window.__ready);
        return { kind: r.nav === "reload" ? "reloaded" : "fresh", nav: r.nav, events: seenRestore?.events ?? null };
      }
    } catch {
      /* 页面正在换：再等 */
    }
    await sleep(100);
  }
  throw new Abort("the page neither stayed restored nor finished reloading within 25 s of going back");
}

async function stepBfcache(c, url) {
  // Chrome 不保证每次都从缓存恢复：最多试 3 次（没缓存时页面是重新加载的，那条路径由 recoverOnLoad 补记，见 "Closing and reopening the page"）
  let got = null;
  let leftAt = 0;
  for (let attempt = 1; attempt <= 3 && !got; attempt++) {
    if (attempt > 1 && !(await c.visible("hint"))) {
      await c.el("enter").click().catch(() => {});
      await c.frames(2);
    }
    await sitAtStudySeat(c, "bfcache");
    await startFromCard(c, "缓存");
    await c.advance(MIN);
    leftAt = await c.page.evaluate(() => window.__now());
    // 离开 20 s（真实时间：游戏时钟跟着墙钟走）：超过 15 s 的心跳间隔——恢复时 visibilitychange 若先于 pageshow 到、而页面在那时 tick，
    // 心跳会被推到"现在"，这一段就以回来的时刻结束（M5 合并前审查的 Critical；原来只离开 3 s，测不到）
    const r = await leaveAndBack(c, () => sleep(AWAY_MS));
    console.log(`  info attempt ${attempt}: events in the page while leaving and coming back: ${(r.events ?? []).join(" > ")}`);
    if (r.restored) got = r;
    else {
      console.log(`  info attempt ${attempt}: going back reloaded the page instead of restoring it (notRestoredReasons ${r.reasons})`);
      await standIfSeated(c);
    }
  }
  check(got !== null, `going back restores the page from the back/forward cache (pageshow persisted: ${JSON.stringify(got?.shows)})`);
  if (!got) return;
  await c.frames(3);
  const backAt = await c.page.evaluate(() => window.__now());
  const sv = await c.save();
  const last = sv.sessions.at(-1);
  check(sv.activeSession === null && last?.endReason === "close", `the open session is ended on return with endReason close (${last?.endReason})`);
  check(last && last.endMs - leftAt < 1000 && backAt - last.endMs >= AWAY_MS - 1000, `it ends at the moment of leaving, not on return: ${last ? last.endMs - leftAt : "?"} ms after leaving, ${last ? backAt - last.endMs : "?"} ms before coming back (away ${AWAY_MS} ms)`);
  await c.sampleUntil((x) => x.phase === "free", { stepMs: 50, limitMs: 15000 });
  check(!(await c.visible("focus-hud")) && !(await c.visible("other-tab-notice")), "the player has stood up, no focus timer, no other-tab notice (nobody else wrote the save)");
  // 离开的时候另一个标签页（真的打开这个应用）学了一段（缓存里的页面收不到 storage 事件）：回来时磁盘上的存档和本页最后读到 / 写入的不同 →
  // 页面自己重新加载、按磁盘上的新存档重来。原来这里是"提示'已在别的标签页打开'"，但随后 resumeAfterCache 把旧的内存存档整份写回去，B 的记录就丢了
  let done = null;
  for (let attempt = 1; attempt <= 3 && !done; attempt++) {
    const task = `B 标签页 ${attempt}`;
    let bSession = null;
    const r = await leaveAndSettle(c, async () => {
      const other = await c.page.context().newPage();
      try {
        await other.goto(url + "/?enter=1");
        await other.evaluate(() => window.__ready);
        const b = makeContext(other, await other.evaluate(() => window.__world()));
        await sitAtStudySeat(b, "tab B");
        await startFromCard(b, task);
        await b.advance(3 * MIN); // 太短的段不记：拨 3 分钟
        await b.el("rest").click();
        await b.frames(2);
        await b.el("done-no").click();
        await b.sampleUntil((x) => x.phase === "free", { stepMs: 50, limitMs: 15000 });
        await other.waitForTimeout(800); // 写入器 300 ms 节流
        bSession = (await b.save()).sessions.at(-1) ?? null;
      } finally {
        await other.close();
      }
    });
    console.log(`  info attempt ${attempt}: going back after tab B wrote the save: ${r.kind}${r.nav ? ` (navigation ${r.nav})` : ""}; events before that: ${(r.events ?? []).join(" > ") || "-"}`);
    if (r.kind === "fresh") continue; // Chrome 这次没用缓存：再来一次
    done = { kind: r.kind, task, bSession };
  }
  check(done?.kind === "reloaded", `the save was written by another tab while this page was in the cache: going back reloads the page (${done?.kind ?? "never restored from the cache"})`);
  if (!done || done.kind !== "reloaded") return;
  check(done.bSession?.endReason === "rest", `tab B recorded a session for "${done.task}" (${JSON.stringify(done.bSession)})`);
  await c.page.waitForTimeout(1500); // 让重新加载后的页面 tick、写盘几次
  const mem = await c.save();
  const disk = await c.page.evaluate(() => JSON.parse(localStorage.getItem("seaside-study.v1")));
  const has = (s) => s.sessions.some((x) => x.id === done.bSession?.id) && s.tasks.some((t) => t.text === done.task);
  check(has(mem) && has(disk), `tab B's session and task are kept, in this page and on disk (memory ${has(mem)}, disk ${has(disk)})`);
  check(!(await c.visible("other-tab-notice")), "after the reload there is no other-tab notice (the page now runs on the newest save)");
}

// 离开再回来之间没有任何写入时，M4 的老存档（没有 settings.quality：读进来补成 auto，不回写）不能被当成"别的标签页写过"（M5 合并前审查 Important 2：
// 原来拿 JSON.stringify(内存存档) 和磁盘比，必然不同 → 误报）。这里放一份 M4 存档、刷新、不写盘、离开再后退：不提示、不重新加载、磁盘原样
async function stepBfcacheOldSave(c) {
  await c.page.evaluate(() => {
    const k = "seaside-study.v1";
    const s = JSON.parse(localStorage.getItem(k));
    delete s.settings.quality;
    s.activeSession = null;
    localStorage.setItem(k, JSON.stringify(s));
  });
  await c.page.reload();
  await c.page.evaluate(() => window.__ready);
  await c.frames(2);
  await c.page.waitForTimeout(2500); // 跑几次 tick：没有进行中的段，什么都不写
  const before = await c.page.evaluate(() => localStorage.getItem("seaside-study.v1"));
  check(!JSON.parse(before).settings.hasOwnProperty("quality") && (await c.save()).settings.quality === "auto", "an M4 save without settings.quality loads as auto and is not written back");
  let r = null;
  for (let attempt = 1; attempt <= 3 && r?.kind !== "restored"; attempt++) {
    r = await leaveAndSettle(c, () => sleep(3000));
    console.log(`  info attempt ${attempt}: going back with the M4 save: ${r.kind}; events: ${(r.events ?? []).join(" > ") || "-"}`);
    if (r.kind === "reloaded") break; // 这就是错的：不用再试
  }
  check(r?.kind === "restored", `nothing was written while away: going back restores the page without reloading it (${r?.kind})`);
  await c.frames(3);
  check(!(await c.visible("other-tab-notice")), "and does not say the save is open in another tab");
  const after = await c.page.evaluate(() => localStorage.getItem("seaside-study.v1"));
  check(after === before, "the M4 save on disk is untouched");
}

// 两个标签页：另一个标签页写了存档 → 这里提示（storage 事件；自己写的不提示）
async function stepOtherTab(c, url) {
  // 上一步最后已经亮起了提示：刷新一次，从没有提示的状态开始
  await c.page.reload();
  await c.page.evaluate(() => window.__ready);
  await c.frames(2);
  await c.page.evaluate(() => window.__tick());
  await c.frames(2);
  check(!(await c.visible("other-tab-notice")), "this tab's own writes do not raise the other-tab notice");
  const second = await c.page.context().newPage();
  try {
    await second.goto(url + "/?enter=1");
    await second.evaluate(() => window.__ready);
    // 第二个标签页里改一项设置（走它自己的写入器）
    await second.locator('[data-testid="avatar-btn"]').click();
    await second.locator('[data-testid="profile-tab-settings"]').click();
    await second.locator('[data-testid="set-pomo-25/5"]').click();
    await second.waitForTimeout(800); // 写入器 300 ms 节流
    await c.frames(3);
    const text = await c.page.evaluate(() => document.querySelector('[data-testid="other-tab-notice"]')?.textContent ?? null);
    const want = await c.uiText("otherTab");
    check(text?.includes(want) === true, `after the second tab saves, the first one says ${JSON.stringify(want)} (${JSON.stringify(text)})`);
    const style = await c.page.evaluate(() => {
      const a = document.querySelector('[data-testid="other-tab-notice"]');
      return a ? a.className : null;
    });
    check(style === "notice", `in the same style as the storage notice (class ${style})`);
  } finally {
    await second.close();
  }
}

// ───────────────────────── M5 批次 C：降级路径逐一真实触发、静态站点放在子路径下 ─────────────────────────
// 规格 11："每条降级路径都要真实触发一次"。已有的不重复：?assets=fail / ?avatar=fail（钩子强制失败）、存档损坏、localStorage 不可用、?audio=fail。
// 这里补：家具 / 小人的 GLB 真的 404（page.route 拦下来回 404，加载器照常重试一次）、WebGL 不可用（?webgl=fail 和真的 --disable-webgl）、
// localStorage 满（真的把配额塞满，写存档时浏览器抛 QuotaExceededError）、音频清单和音频文件真的 404。
// 控制台：我们自己的消息恰好一条有意义的 warning；浏览器自己为 404 打的"Failed to load resource"只许指向被拦下的那个文件。

const NET_ERROR = /^Failed to load resource:/;
const route404 = (pattern) => async (page) =>
  page.route(pattern, (r) => r.fulfill({ status: 404, contentType: "text/plain", body: "not found (e2e)" }));
/** 页面的控制台消息分三类：ours = 页面代码打的 warning / error，net = 浏览器自己报的资源加载失败，其余（log / info）不管。 */
function consoleSplit(messages) {
  const bad = messages.filter((m) => m.type === "warning" || m.type === "error");
  return { ours: bad.filter((m) => !NET_ERROR.test(m.text)), net: bad.filter((m) => NET_ERROR.test(m.text)) };
}
const short = (ms) => ms.map((m) => `[${m.type}] ${m.text.slice(0, 110)}`).join(" | ");
/** 恰好一条 warning、内容匹配 want，没有别的 warning / error；浏览器的加载失败只指向 netOk 匹配的地址。 */
function checkOneWarning(p, want, netOk, what) {
  const { ours, net } = consoleSplit(p.messages);
  check(ours.length === 1 && ours[0].type === "warning" && want.test(ours[0].text), `${what}: exactly one console warning and it says what happened (${ours.length}: ${short(ours)})`);
  check(net.every((m) => netOk.test(m.url)), `${what}: the browser's own load errors are only for the file that 404s (${net.length}: ${net.map((m) => m.url.split("/").pop()).join(", ") || "none"})`);
}
const countReq = (requests, re) => requests.filter((u) => re.test(new URL(u).pathname)).length;

async function stepFurniture404(p, c) {
  const a = await c.page.evaluate(() => window.__assets());
  check(a.loaded === false && a.covered.length === 0 && a.graybox.length > 0, `furniture.glb 404: the page boots on the graybox (loaded ${a.loaded}, ${a.covered.length} covered, ${a.graybox.length} graybox)`);
  const av = await c.avatar();
  check(av.real === true, `furniture.glb 404: the avatar still loads (real ${av.real})`);
  const n = countReq(p.requests, /\/assets\/models\/furniture\.glb$/);
  check(n === 2, `furniture.glb was requested twice: once and one retry (${n})`);
  check((await c.visible("hint")) && !(await c.visible("entry")), "furniture.glb 404: the page enters and shows the normal HUD");
  await checkFocusWorks(c, "furniture.glb 404");
  await standIfSeated(c);
  checkOneWarning(p, /furniture failed to load.*graybox.*404/i, /\/furniture\.glb$/, "furniture.glb 404");
}

async function stepAvatar404(p, c) {
  const a = await c.page.evaluate(() => window.__assets());
  const av = await c.page.evaluate(() => ({ ...window.__avatar(), visible: window.__state().avatarVisible }));
  check(a.loaded === true && av.real === false && av.visible === true, `avatar.glb 404: real furniture, the player is the placeholder figure (furniture ${a.loaded}, avatar real ${av.real}, visible ${av.visible})`);
  const cr = await c.page.evaluate(() => window.__crowd());
  check(cr.length === 6 && cr.every((f) => !f.real && f.visible), `avatar.glb 404: the 6 NPCs are placeholder figures (${cr.length}, real ${cr.filter((f) => f.real).length})`);
  const n = countReq(p.requests, /\/assets\/models\/avatar\.glb$/);
  check(n === 2, `avatar.glb was requested twice: once and one retry (${n})`);
  const w = await c.holdUntilMoved("KeyW", (yaw) => ({ x: Math.sin(yaw), z: Math.cos(yaw) }), 0.3);
  check(w.proj > 0.3, `avatar.glb 404: the placeholder walks (${f2(w.proj)} m)`);
  await checkFocusWorks(c, "avatar.glb 404");
  await standIfSeated(c);
  checkOneWarning(p, /avatar failed to load.*placeholder.*404/i, /\/avatar\.glb$/, "avatar.glb 404");
}

const WEBGL_TEXT = {
  en: { title: "This browser can't draw the 3D room", body: "needs WebGL 2", button: "Reload" },
  zh: { title: "这个浏览器画不出 3D 自习室", body: "需要 WebGL 2", button: "刷新" },
  // 2026-11-28：繁体、日文、韩文
  "zh-Hant": { title: "這個瀏覽器畫不出 3D 自習室", body: "需要 WebGL 2", button: "重新整理" },
  ja: { title: "このブラウザでは 3D の自習室を描けません", body: "WebGL 2 が必要です", button: "再読み込み" },
  ko: { title: "이 브라우저에서는 3D 자습실을 그릴 수 없어요", body: "WebGL 2가 필요해요", button: "새로고침" },
};
/** 界面语言 → <html lang>、截图文件名后缀、字体栈里必须有的那种语言的字体（src/i18n/strings.ts 的 HTML_LANG；style.css 的 --font-*） */
const HTML_LANG = { zh: "zh-CN", "zh-Hant": "zh-TW", ja: "ja", ko: "ko", en: "en" };
const SHOT_SUFFIX = { zh: "", "zh-Hant": "-zht", ja: "-ja", ko: "-ko", en: "-en" };
const CJK_FONT = { zh: "Microsoft YaHei", "zh-Hant": "Microsoft JhengHei", ja: "Yu Gothic UI", ko: "Malgun Gothic" };
/** WebGL 说明页：文案（按语言）、画风（进入画面的奶油卡片、海青色按钮）、不建场景、不下载模型。 */
async function checkWebglNotice(p, lang, what) {
  const page = p.page;
  // 卡片有 0.4 s 的弹出动画；字体是 swap：等字体加载完、动画放完再读样式和截图。
  // M5 最终验收：原来固定等 600 ms——动画要等页面第一次绘制才开始走，--disable-webgl 启动的 Chrome 上开始得晚（实测约 0.8 s 后才开始），
  // webgl-notice-en.png 截在了淡入的半路上（整张卡片发白，按钮 rgb(103,166,159)）。现在等每个动画真的放完
  await page.evaluate(() => document.fonts.ready);
  await page.waitForSelector('[data-testid="webgl-notice"] .entry-card');
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const r = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const css = (s) => (q(s) ? getComputedStyle(q(s)) : null);
    const card = css('[data-testid="webgl-notice"] .entry-card');
    const btn = css('[data-testid="webgl-reload"]');
    return {
      hook: window.__webgl?.() ?? null,
      shown: !!q('[data-testid="webgl-notice"]') && q('[data-testid="webgl-notice"]').getBoundingClientRect().width > 0,
      text: q('[data-testid="webgl-notice"]')?.textContent ?? "",
      htmlLang: document.documentElement.lang,
      canvas: getComputedStyle(document.getElementById("scene")).display,
      card: card && { bg: card.backgroundColor, radius: card.borderRadius, color: getComputedStyle(q('[data-testid="webgl-notice"] h1')).color },
      opacity: card ? Number(card.opacity) : null,
      running: document.getAnimations().filter((a) => a.playState === "running").length,
      btn: btn && { bg: btn.backgroundColor, color: btn.color, radius: btn.borderRadius },
      focused: document.activeElement?.dataset?.testid ?? null,
      font: getComputedStyle(document.body).fontFamily,
      nunito: document.fonts.check('16px "Nunito"'),
      hooks: typeof window.__state,
    };
  });
  const want = WEBGL_TEXT[lang];
  check(r.hook?.available === false && r.hook?.lang === lang && r.shown && r.htmlLang === HTML_LANG[lang], `${what}: the notice page is shown in ${lang} (hook ${JSON.stringify(r.hook)}, html lang ${r.htmlLang})`);
  check(r.text.includes(want.title) && r.text.includes(want.body) && r.text.includes(want.button), `${what}: it says why and what to do (${JSON.stringify(r.text.slice(0, 120))})`);
  check(r.card?.bg === "rgb(255, 248, 236)" && r.card?.radius === "18px" && r.card?.color === "rgb(90, 58, 34)", `${what}: the same cream card with warm brown text as the entry screen (${JSON.stringify(r.card)})`);
  check(r.btn?.bg === "rgb(63, 145, 142)" && r.btn?.color === "rgb(255, 248, 236)" && r.focused === "webgl-reload", `${what}: a sea-teal "${want.button}" button, focused (${JSON.stringify(r.btn)}, focus ${r.focused})`);
  check(r.canvas === "none" && r.hooks === "undefined" && countReq(p.requests, /\/assets\/(models|audio)\//) === 0, `${what}: no 3D scene, no game hooks, nothing downloaded (canvas ${r.canvas}, __state ${r.hooks}, ${countReq(p.requests, /\/assets\/(models|audio)\//)} model/audio requests)`);
  if (lang === "en") check(/^"?Nunito"?,/.test(r.font) && r.nunito, `${what}: the English page uses the self-hosted Nunito (${r.font.slice(0, 40)}, loaded ${r.nunito})`);
  else check(!/Nunito/.test(r.font) && r.font.includes(CJK_FONT[lang]), `${what}: the ${lang} page uses the system font stack with ${CJK_FONT[lang]} (${r.font.slice(0, 80)})`);
  check(r.opacity === 1 && r.running === 0, `${what}: the card has finished fading in before it is read and captured (opacity ${r.opacity}, ${r.running} animations running)`);
  const file = path.join(ROOT, "shots", `webgl-notice${SHOT_SUFFIX[lang]}.png`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file });
  console.log(`  info screenshot: ${file}`);
}

async function stepWebglForced(p) {
  await checkWebglNotice(p, "en", "?webgl=fail");
  checkOneWarning(p, /WebGL 2 is not available \(\?webgl=fail\); showing the notice page/, /^$/, "?webgl=fail");
  // "刷新"按钮真的刷新（还是说明页）；然后把存档的语言改成中文再刷新：中文的说明页
  await p.page.click('[data-testid="webgl-reload"]');
  await p.page.waitForLoadState("load");
  await p.page.evaluate(() => window.__ready);
  const again = await p.page.evaluate(() => ({ hook: window.__webgl?.() ?? null, shown: !!document.querySelector('[data-testid="webgl-notice"]') }));
  check(again.hook?.available === false && again.shown, `the Reload button reloads the page (notice again: ${again.shown})`);
  const lang = await p.page.evaluate(() => {
    const k = "seaside-study.v1";
    const s = JSON.parse(localStorage.getItem(k));
    s.profile.lang = "zh";
    localStorage.setItem(k, JSON.stringify(s));
    return s.profile.lang;
  });
  await p.page.reload();
  await p.page.evaluate(() => window.__ready);
  check(lang === "zh", "the save's language is set to Chinese");
  await checkWebglNotice(p, "zh", "?webgl=fail, Chinese");
  const { ours } = consoleSplit(p.messages);
  check(ours.length === 3 && ours.every((m) => m.type === "warning" && /WebGL 2 is not available/.test(m.text)), `one WebGL warning per page load, nothing else (${ours.length}: ${short(ours)})`);
}

async function stepStorageFull(p, c) {
  const g0 = await c.game();
  check(g0.volatile === false && !(await c.visible("storage-notice")), "before the storage fills up there is no storage notice");
  // 真的把配额塞满：大块往小块写，直到 1 个字符也写不进去
  const fill = await c.page.evaluate(() => {
    let n = 0;
    for (let size = 1 << 20; size >= 1; size >>= 1) {
      const v = "x".repeat(size);
      for (;;) {
        try {
          localStorage.setItem(`e2e-fill-${n}`, v);
          n++;
        } catch {
          break;
        }
      }
    }
    let err = null;
    try {
      localStorage.setItem("e2e-probe", "y");
    } catch (e) {
      err = e.name;
    }
    return { keys: n, err };
  });
  check(fill.err === "QuotaExceededError", `localStorage is full: ${fill.keys} filler keys, one more character throws ${fill.err}`);
  await checkFocusWorks(c, "localStorage full");
  const t0 = Date.now();
  while (!(await c.visible("storage-notice")) && Date.now() - t0 < 4000) await sleep(100);
  const g = await c.game();
  const want = await c.uiText("storageVolatile");
  const text = await c.page.evaluate(() => document.querySelector('[data-testid="storage-notice"]')?.textContent ?? null);
  check(g.load.writeFailed === true && g.volatile === true && text?.includes(want) === true, `the save write fails and the page says ${JSON.stringify(want)} (writeFailed ${g.load.writeFailed}, notice ${JSON.stringify(text)})`);
  check(g.focusing === true, `focusing goes on with the records in memory (focusing ${g.focusing})`);
  await c.advance(3 * MIN); // 太短的专注段不记（规格 6）：拨 3 分钟，休息时这一段要进存档
  // 腾出空间：下一次写入成功，提示消失，磁盘上的存档跟上
  await c.page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith("e2e-fill-")) localStorage.removeItem(k);
  });
  await c.el("rest").click();
  await c.frames(2);
  if (await c.visible("done-ask")) await c.el("done-no").click();
  await c.sampleUntil((x) => x.phase === "free", { stepMs: 50, limitMs: 15000 });
  const t1 = Date.now();
  while ((await c.visible("storage-notice")) && Date.now() - t1 < 4000) await sleep(100);
  const g2 = await c.game();
  const disk = await c.page.evaluate(() => JSON.parse(localStorage.getItem("seaside-study.v1") ?? "null"));
  check(g2.load.writeFailed === false && !(await c.visible("storage-notice")) && disk?.sessions?.length === 1, `once there is room again the save is written and the notice goes away (writeFailed ${g2.load.writeFailed}, ${disk?.sessions?.length} sessions on disk)`);
  checkOneWarning(p, /\[save\] could not write the save to localStorage \(QuotaExceededError\)/, /^$/, "localStorage full");
}

async function stepAudioManifest404(p, c) {
  await c.el("enter").click();
  const a = await audioUntil(c, (x) => x.state === "failed", 5000);
  check(a.state === "failed" && countReq(p.requests, /\/assets\/audio\/.+\.mp3$/) === 0, `manifest.json 404: the mixer turns itself off and requests no audio file (state ${a.state})`);
  check(!(await c.visible("entry")) && (await c.visible("hint")), "manifest.json 404: the page enters normally");
  await checkFocusWorks(c, "manifest.json 404");
  await standIfSeated(c);
  checkOneWarning(p, /\[audio\] could not read the audio manifest \(manifest 404\)/, /\/assets\/audio\/manifest\.json$/, "manifest.json 404");
}

async function stepAudioFiles404(p, c) {
  await c.el("enter").click();
  // 每首音乐各试一次（失败过的曲目跳过，全部失败过才停）、海浪最多试 3 次（两次之间退避 2 s、4 s：M5 合并前审查，原来一个坏文件
  // 或一次网络抖动就永久关掉那一层），然后那一层停掉；不会一直重试。原来固定等 4 s 再数：海浪的第 3 次在约 6 s，所以改成等到各层都停了
  const tried = (x) => Object.entries(x.layers).filter(([k]) => k !== "rain"); // 雨声默认音量 0：不加载
  const a = await audioUntil(c, (x) => x.state === "running" && tried(x).length > 0 && tried(x).every(([, l]) => l.disabled), 15000);
  const n1 = countReq(p.requests, /\/assets\/audio\/.+\.mp3$/);
  await c.page.waitForTimeout(2000);
  const n2 = countReq(p.requests, /\/assets\/audio\/.+\.mp3$/);
  const wanted = tried(a).map(([k]) => k);
  // 上限：每首音乐一次 + 海浪 3 次（每次失败浏览器为一个媒体元素可能发两次请求：再乘 2）
  const bound = 2 * (a.available.music + 3);
  check(wanted.every((k) => a.layers[k].disabled), `every .mp3 404: each layer that was tried has given up (${JSON.stringify(a.layers)})`);
  check(a.elements.every((e) => e.paused || e.src === null), `every .mp3 404: nothing is playing (${a.elements.filter((e) => !e.paused).length} playing)`);
  check(n1 > 0 && n1 <= bound && n2 === n1, `every .mp3 404: the files are tried a bounded number of times and then left alone (${n1} requests, at most ${bound}; ${n2 - n1} more in the next 2 s)`);
  check(!(await c.visible("entry")) && (await c.visible("hint")), "every .mp3 404: the page enters normally");
  await checkFocusWorks(c, "every .mp3 404");
  await standIfSeated(c);
  checkOneWarning(p, /\[audio\] (music|waves): could not load .+\.mp3/, /\/assets\/audio\/.+\.mp3$/, "every .mp3 404");
}

/** 一页降级：用 openPage（不用 withPage：那里任何警告都算错），跑 fn，关浏览器。 */
async function fallbackPage(title, url, opts, fn) {
  console.log(`\n${title}`);
  const p = await openPage(url, opts);
  try {
    pageErrors = p.errors;
    const c = makeContext(p.page, await p.page.evaluate(() => window.__world?.() ?? null));
    c.requests = p.requests;
    await runStep(c, title, (c) => fn(p, c));
    // 启动失败兜底（index.html）不在降级路径上出现：降级是页面自己处理好的，不是启动失败
    const boot = await p.page.evaluate(() => document.getElementById("boot-error")?.textContent ?? null);
    check(boot === null, `${title}: no boot-error card (${JSON.stringify(boot)})`);
  } finally {
    await p.browser.close();
  }
}

// ── 静态站点（C2）：dist/ 只有复制后的英文音频文件名；挂在子路径下走一遍主流程；首屏下载量 ──
const SUB_BASE = "/some/sub/path/";
const MB = 1024 * 1024;

function stepDistNames() {
  console.log("\nStatic site: dist/ has no original audio file names");
  const all = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      all.push(path.relative(path.join(ROOT, "dist"), f).replaceAll("\\", "/"));
      if (e.isDirectory()) walk(f);
    }
  };
  walk(path.join(ROOT, "dist"));
  const bad = all.filter((f) => /(^|\/)(bgm|sound|sfx)(\/|$)/.test(f.replace(/^assets\/audio\/sfx(\/|$)/, "")) || /[^\x20-\x7e]/.test(f) || /FocusMusic|Library Afternoon|Seaside Morning|Tea Break|海浪|下雨声/.test(f));
  check(bad.length === 0, `dist/ has no bgm/ or sound/ directory and no original (Chinese / spaced) audio names (${bad.join(", ") || "none"}; ${all.length} entries)`);
  const audio = all.filter((f) => f.startsWith("assets/audio/") && /\.(mp3|ogg)$/.test(f));
  check(audio.every((f) => /^assets\/audio\/(music-\d-[a-z0-9-]+|ambience-(waves|rain)|sfx\/[a-z0-9-]+)\.(mp3|ogg)$/.test(f)), `the audio in dist/ has only the copied English names (${audio.map((f) => f.split("/").pop()).join(", ") || "none in this checkout"})`);
}

async function stepSubpath(c, server) {
  await c.el("enter").click();
  await c.frames(2);
  check((await c.game()).entered === true, `under ${SUB_BASE}: Enter works`);
  const a = await c.page.evaluate(() => window.__assets());
  const av = await c.avatar();
  check(a.loaded === true && av.real === true, `under ${SUB_BASE}: the furniture and the avatar load from relative paths (furniture ${a.loaded}, avatar ${av.real})`);
  const w = await c.holdUntilMoved("KeyS", (yaw) => ({ x: -Math.sin(yaw), z: -Math.cos(yaw) }), 0.3);
  check(w.proj > 0.3, `under ${SUB_BASE}: the keyboard walks (${f2(w.proj)} m)`);
  await sitAtStudySeat(c, "subpath");
  const g = await startFromCard(c, "subpath");
  check(g.focusing === true && g.focusText === "subpath", `under ${SUB_BASE}: sitting down and starting focus works (focusing ${g.focusing})`);
  await c.advance(3 * MIN); // 太短的专注段不记：拨 3 分钟
  await c.el("rest").click();
  await c.frames(2);
  check(await c.visible("done-ask"), `under ${SUB_BASE}: Rest asks whether it is done`);
  await c.el("done-yes").click();
  await c.sampleUntil((x) => x.phase === "free", { stepMs: 50, limitMs: 15000 });
  await c.page.waitForTimeout(600);
  const sv = await c.save();
  check(sv.sessions.length === 1 && sv.tasks[0]?.doneMs !== null, `under ${SUB_BASE}: the session is recorded and the task marked done (${sv.sessions.length} sessions)`);
  const au = await audioUntil(c, (x) => x.state === "running" || x.state === "failed", 5000);
  check(au.state === "running", `under ${SUB_BASE}: the audio manifest is found (mixer ${au.state})`);
  // 所有请求都在子路径下（没有一个指向站点根目录）
  const own = c.requests.filter((u) => u.startsWith(server.origin));
  const outside = own.filter((u) => !new URL(u).pathname.startsWith(SUB_BASE));
  check(outside.length === 0, `every request stays under ${SUB_BASE} (${own.length} requests; outside: ${outside.join(", ") || "none"})`);
  // 首屏下载（不含音频）：页面请求过的、dist/ 里的文件大小之和（同一文件只算一次）
  const files = [...new Set(own.map((u) => new URL(u).pathname.slice(SUB_BASE.length) || "index.html"))].filter((f) => !f.startsWith("assets/audio/"));
  let bytes = 0;
  const rows = [];
  for (const f of files) {
    const full = path.join(ROOT, "dist", decodeURIComponent(f));
    if (!fs.existsSync(full)) continue;
    const s = fs.statSync(full).size;
    bytes += s;
    rows.push(`${f} ${(s / 1024).toFixed(0)} KB`);
  }
  console.log(`  info first-screen download (no audio): ${(bytes / MB).toFixed(2)} MB = ${rows.join(", ")}`);
  check(bytes > 0 && bytes <= 8 * MB, `the first-screen download without audio is within 8 MB (${(bytes / MB).toFixed(2)} MB in ${files.length} files)`);
  // 子路径不带结尾斜杠：服务器 301 到带斜杠的地址，页面照常打开
  const r = await fetch(server.origin + SUB_BASE.slice(0, -1), { redirect: "manual" });
  check(r.status === 301 && r.headers.get("location") === SUB_BASE, `${SUB_BASE.slice(0, -1)} redirects to ${SUB_BASE} (${r.status} -> ${r.headers.get("location")})`);
  await checkServerEdges(server);
}

// 静态服务器的两个边角（M5 合并前审查 M7 / M8）：首大于尾的 Range（bytes=5-2）忽略、回整个文件 200；客户端读到一半断开，服务器上的读流跟着关掉
async function checkServerEdges(server) {
  // 最大的那个 GLB：比套接字缓冲大得多，读到第一块就断开时服务器那边一定还没读完
  const models = path.join(ROOT, "dist", "assets", "models");
  const glb = fs
    .readdirSync(models)
    .filter((f) => f.endsWith(".glb"))
    .sort((a, b) => fs.statSync(path.join(models, b)).size - fs.statSync(path.join(models, a)).size)[0];
  const rel = `assets/models/${glb}`;
  const size = fs.statSync(path.join(ROOT, "dist", rel)).size;
  const url = server.origin + SUB_BASE + rel;
  const bad = await fetch(url, { headers: { range: "bytes=5-2" } });
  const body = await bad.arrayBuffer();
  check(bad.status === 200 && body.byteLength === size, `a range whose first byte is after its last (bytes=5-2) is ignored: 200 with the whole file (${bad.status}, ${body.byteLength} of ${size} bytes)`);
  const ok = await fetch(url, { headers: { range: "bytes=2-5" } });
  check(ok.status === 206 && (await ok.arrayBuffer()).byteLength === 4, `a normal range still gets 206 (${ok.status})`);
  const ac = new AbortController();
  const res = await fetch(url, { signal: ac.signal });
  const reader = res.body.getReader();
  await reader.read(); // 读到第一块就断开
  ac.abort();
  await reader.cancel().catch(() => {});
  const t0 = Date.now();
  while (server.openStreams(rel) > 0 && Date.now() - t0 < 3000) await sleep(50);
  check(server.openStreams(rel) === 0, `a client that disconnects mid-file leaves no open read stream on the server (${server.openStreams(rel)} open after ${Date.now() - t0} ms; file ${(size / MB).toFixed(1)} MB)`);
}

// ───────────────────────── 主流程 ─────────────────────────

let server;
try {
  server = await serveDist();
  try {
    await withPage(server.url + "/?enter=1", async ({ page, errors }) => {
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
      await runStep(c, "Sitting keeps the view: third person stays third (behind, bubbles folded while focusing), V both ways, standing keeps it", stepSitKeepsView);
      for (const fixture of LIBRARY_FIXTURES) await runStep(c, `Seat class "${fixture}" (real model)`, (c) => stepSeatClass(c, fixture, "real model"));
      for (const fixture of LOUNGE_FIXTURES) await runStep(c, `Seat class "${fixture}" (real model, lounge)`, (c) => stepSeatClass(c, fixture, "real model", { walkFirst: true }));
      // 沙发 B 是转了 90° 摆的那一张（M2c 合并前审查：上一步总是挑到沙发 A）
      await runStep(c, 'Seat class "sofa", group sofaB (the sofa placed at 90 degrees)', (c) => stepSeatClass(c, "sofa", "real model, rotated", { walkFirst: true, group: "sofaB" }));
      await runStep(c, "Lounger (real model, terrace): backrest, then cushion", stepLounger);
      await runStep(c, "Tea spot and the rug", stepTeaSpot);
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
      const p = await openPage(server.url + "/?assets=fail&enter=1");
      try {
        const a = await p.page.evaluate(() => window.__assets());
        check(a.loaded === false && a.ids.length === 0, `the page boots with the furniture failed: loaded ${a.loaded}, ${a.ids.length} ids`);
        check(a.covered.length === 0 && a.graybox.length > 0, `with the furniture failed nothing is covered by a real model and the graybox draws everything (${a.covered.length} covered, ${a.graybox.length} graybox)`);
        const warns = p.errors.filter((m) => m.startsWith("[console.warning]"));
        const others = p.errors.filter((m) => !m.startsWith("[console.warning]"));
        // M3 批次 B：?assets=fail 现在让两个 GLB 都失败（家具 → 灰盒，小人 → 占位小人），各报一条警告：恰好两条，一条说家具、一条说小人
        check(warns.length === 2 && warns.filter((w) => /furniture/i.test(w)).length === 1 && warns.filter((w) => /avatar/i.test(w)).length === 1, `exactly two fallback warnings, one for the furniture and one for the avatar (${warns.length}: ${warns.map((w) => w.slice(0, 80)).join(" | ")})`);
        check(others.length === 0, `no other errors (${others.join(" | ")})`);
        const av = await p.page.evaluate(() => ({ ...window.__avatar(), visible: window.__state().avatarVisible }));
        check(av.real === false && av.clip === null && av.visible === true, `with the models failed the player is the placeholder figure, visible (real ${av.real}, clip ${av.clip}, visible ${av.visible})`);
        // M4 批次 C：NPC 也是淡紫色的占位小人（照样占座、走动），不多报警告
        const cr = await p.page.evaluate(() => window.__crowd());
        check(cr.length === 6 && cr.every((f) => !f.real && f.visible), `with the models failed the 6 NPCs are placeholder figures (${cr.length}, real ${cr.filter((f) => f.real).length})`);
        const world = await p.page.evaluate(() => window.__world());
        const c = makeContext(p.page, world);
        c.realAvatar = false;
        await runStep(c, "Fallback: window seat", (c) => stepSeatClass(c, "chairLow", "graybox chair on the fallback page"));
        await runStep(c, "Fallback: focusing works", (c) => checkFocusWorks(c, "?assets=fail"));
        await standIfSeated(c);
        const fp = await p.page.evaluate(() => window.__seats());
        const fpMine = fp.holds.filter((h) => h.occupantId === "player");
        check(fpMine.length === 1 && fp.meshes === 0, `with the furniture failed the seat is still held but no props are drawn (${fpMine.length} player holds, ${fp.meshes} prop meshes)`);
        check(p.errors.filter((m) => m.startsWith("[console.warning]")).length === 2, "still exactly two warnings after playing on the fallback page");
      } finally {
        await p.browser.close();
      }
    }
    // 只有小人的 GLB 失败（?avatar=fail）：家具照常是真模型，玩家是占位小人；恰好一条说小人的警告，照样能走、能坐、能起身
    {
      console.log("\nFallback (?avatar=fail)");
      const p = await openPage(server.url + "/?avatar=fail&enter=1");
      try {
        const a = await p.page.evaluate(() => window.__assets());
        const av = await p.page.evaluate(() => ({ ...window.__avatar(), visible: window.__state().avatarVisible }));
        check(a.loaded === true && av.real === false && av.visible === true, `the furniture is loaded and the player is the placeholder figure (furniture loaded ${a.loaded}, avatar real ${av.real}, visible ${av.visible})`);
        const cr = await p.page.evaluate(() => window.__crowd());
        check(cr.length === 6 && cr.every((f) => !f.real && f.visible), `the 6 NPCs are placeholder figures too (${cr.length}, real ${cr.filter((f) => f.real).length})`);
        const world = await p.page.evaluate(() => window.__world());
        const c = makeContext(p.page, world);
        c.realAvatar = false;
        await runStep(c, "Avatar fallback: window seat", (c) => stepSeatClass(c, "chairLow", "real chair, placeholder avatar"));
        await runStep(c, "Avatar fallback: focusing works", (c) => checkFocusWorks(c, "?avatar=fail"));
        await standIfSeated(c);
        const warns = p.errors.filter((m) => m.startsWith("[console.warning]"));
        const others = p.errors.filter((m) => !m.startsWith("[console.warning]"));
        check(warns.length === 1 && /avatar/i.test(warns[0]), `exactly one fallback warning, for the avatar (${warns.length}: ${warns.map((w) => w.slice(0, 80)).join(" | ")})`);
        check(others.length === 0, `no other errors (${others.join(" | ")})`);
      } finally {
        await p.browser.close();
      }
    }
    // 调试入口 ?pose=<片段名>：玩家的小人原地循环播这个片段；__shot 把它冻结在代表帧，连取两次帧哈希相同
    await withPage(server.url + "/?pose=write", async ({ page }) => {
      console.log("\nDebug pose (?pose=write)");
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const a = await page.evaluate(() => window.__avatar());
      check(a.real === true && a.clip === "write", `?pose=write: the avatar plays write (real ${a.real}, clip ${a.clip})`);
      const frozen = await page.evaluate(async () => {
        window.__shot("third-person");
        const h1 = window.__frameHash();
        await new Promise((r) => setTimeout(r, 300));
        return { h1, h2: window.__frameHash(), a: window.__avatar() };
      });
      check(frozen.a.clip === "write" && frozen.h1 === frozen.h2, `?pose=write: __shot freezes the clip (clip ${frozen.a.clip} at ${frozen.a.time} s, hashes ${frozen.h1} / ${frozen.h2})`);
    });
    // M3 批次 C：?look=（外观）、?pose=drink（手里的茶杯）、?bubble=（头顶气泡）。气泡跟着头顶走、第一人称里不显示自己的、长文字截断、拿掉后 DOM 里没有、冻结后位置确定
    await withPage(server.url + "/?enter=1&look=3.2.1.4.0.gh&pose=drink&bubble=" + encodeURIComponent("专注中"), async ({ page }) => {
      console.log("\nLook, cup and bubble (?look=3.2.1.4.0.gh&pose=drink&bubble=专注中)");
      const frames = (n) => page.evaluate((k) => new Promise((r) => { const f = (i) => (i ? requestAnimationFrame(() => f(i - 1)) : r()); f(k); }), n);
      await frames(3);
      const a = await page.evaluate(() => window.__avatar());
      const want = { hair: 3, hairColor: 2, skin: 1, top: 4, bottom: 0, acc: ["glasses", "headphones"] };
      check(a.real === true && JSON.stringify(a.spec) === JSON.stringify(want), `?look= dresses the player (spec ${JSON.stringify(a.spec)})`);
      // 真实的 V 键切到第一人称（还没冻结）：自己的小人隐藏，气泡跟着隐藏；切回来又出现
      const live = await page.evaluate(() => window.__bubble());
      check(live !== null && live.visible === true, `third person (live): the bubble is shown (${JSON.stringify(live)})`);
      await page.keyboard.press("KeyV");
      await page.waitForTimeout(700);
      const first = await page.evaluate(() => ({ b: window.__bubble(), v: window.__state().avatarVisible, m: window.__state().mode }));
      check(first.m === "first" && first.v === false && first.b?.visible === false, `first person (V): the own bubble is hidden (mode ${first.m}, avatarVisible ${first.v}, bubble ${JSON.stringify(first.b)})`);
      await page.keyboard.press("KeyV");
      await page.waitForTimeout(700);
      const third = await page.evaluate(() => ({ b: window.__bubble(), m: window.__state().mode }));
      check(third.m === "third" && third.b?.visible === true, `back in third person the bubble shows again (mode ${third.m}, bubble ${JSON.stringify(third.b)})`);
      await page.evaluate(() => window.__shot("third-person"));
      const held = await page.evaluate(() => window.__avatar());
      check(held.clip === "drink" && held.cup === true, `?pose=drink: the cup is in the hand at the drink's still frame (clip ${held.clip}, cup ${held.cup})`);
      const b1 = await page.evaluate(() => window.__bubble());
      const s = await page.evaluate(() => window.__state());
      const feet = await page.evaluate((p) => window.__project(p), [s.x, 0, s.z]);
      const head = await page.evaluate((p) => window.__project(p), [s.x, 1.4, s.z]);
      check(b1 !== null && b1.text === "专注中" && b1.visible === true, `?bubble= hangs a visible bubble over the player (${JSON.stringify(b1)})`);
      check(b1 !== null && b1.y < head.y && head.y - b1.y < 120 && Math.abs(b1.x - head.x) < 40 && feet.y > head.y, `the bubble's tail is just above the head on screen (tail ${b1?.x}, ${b1?.y}; head ${f2(head.x)}, ${f2(head.y)})`);
      const box = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="bubble-player"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, bottom: r.bottom, vis: getComputedStyle(el).visibility, text: el.textContent };
      });
      check(box !== null && box.vis === "visible" && box.text === "专注中" && box.bottom < b1.y && b1.y - box.bottom < 12 && box.left < b1.x && box.right > b1.x, `the bubble element sits centred over its tail (${JSON.stringify(box)})`);
      const again = await page.evaluate(async () => {
        await new Promise((r) => setTimeout(r, 200));
        window.__shot("third-person");
        return window.__bubble();
      });
      check(again !== null && again.x === b1.x && again.y === b1.y, `after a second freeze the bubble is at the same place (${again?.x}, ${again?.y})`);
      // 坐着的第一人称机位：自己的小人隐藏，气泡也不显示
      await page.evaluate(() => window.__shot("seated-window"));
      const fp = await page.evaluate(() => ({ b: window.__bubble(), v: window.__state().avatarVisible }));
      check(fp.v === false && fp.b !== null && fp.b.visible === false, `in a first-person shot the own bubble is hidden (avatarVisible ${fp.v}, bubble ${JSON.stringify(fp.b)})`);
      await page.evaluate(() => window.__shot("third-person"));
      await page.evaluate(() => window.__setBubble("一二三四五六七八九十一二三四"));
      const long = await page.evaluate(() => window.__bubble());
      check(long !== null && long.text === "一二三四五六七八九十一…" && long.visible === true, `a long text is cut to 11 characters and an ellipsis (${long?.text})`);
      await page.evaluate(() => window.__setBubble(null));
      // M4 批次 C：NPC 的气泡一直在，这里数的是玩家自己的那个元素
      const gone = await page.evaluate(() => ({ b: window.__bubble(), n: document.querySelectorAll('[data-bubble="player"]').length }));
      check(gone.b === null && gone.n === 0, `setBubble(null) removes the bubble (state ${JSON.stringify(gone.b)}, ${gone.n} elements)`);
    });
    // ── M4 批次 B：专注流程（进入画面 → 卡片 → 专注 → 打卡 → 休息 → 占座与回座 → 占座到期 → "还在吗" → 关页面补记）。
    // 这一页不带 ?enter=1：真的点一次"进入"。游戏时钟从 FOCUS_NOW 开始，快进用 __advanceClock + __tick。
    await withPage(server.url + `/?now=${FOCUS_NOW}`, async ({ page, errors }) => {
      pageErrors = errors;
      console.log(`\nFocus flow (?now=${FOCUS_NOW})`);
      const c = makeContext(page, await page.evaluate(() => window.__world()));
      await runStep(c, "Entry screen", stepEntry);
      await runStep(c, "Focus card and focusing", stepFocusCard);
      await runStep(c, "Power saving while focusing", stepPowerSave);
      await runStep(c, "Check-in after 25 minutes (fake clock)", stepCheckIn);
      await runStep(c, "Rest: done? -> not yet; the seat is held with props", stepRestNotYet);
      await runStep(c, "Back to my seat: prefilled, one key to continue, then done", stepReturn);
      await runStep(c, "The hold expires after 15 minutes", stepHoldExpires);
      await runStep(c, "Still there? (3 h, then 10 min without an answer)", stepStillThere);
      await runStep(c, "Closing and reopening the page records the open session", stepReload);
      // M4 批次 D：主页接着这一页的存档（上面记下的"线性代数"、今天的时长和打卡）
      await runStep(c, "Profile: records, calendar, keyboard and focus", stepProfileRecords);
      await runStep(c, "Profile: delete a task, rename, re-dress, reload", stepProfileEdit);
      await runStep(c, "Profile: settings (language, frame rate, pomodoro, volume)", stepProfileSettings);
    });
    // 2026-11-28：五种界面语言。浏览器语言是繁体（台湾、香港）、日文、韩文时检测对、<html lang> 对、进入画面和生成的名字是那种语言
    for (const [locale, lang] of [["zh-TW", "zh-Hant"], ["zh-HK", "zh-Hant"], ["ja-JP", "ja"], ["ko-KR", "ko"], ["zh-CN", "zh"], ["en-US", "en"]]) {
      const p = await openPage(server.url + `/?now=${FOCUS_NOW}`, { locale });
      try {
        pageErrors = p.errors;
        console.log(`\nBrowser language ${locale}`);
        const c = makeContext(p.page, await p.page.evaluate(() => window.__world()));
        c.requests = p.requests;
        await runStep(c, `Browser language ${locale} -> ${lang}`, (c) => stepBrowserLang(c, locale, lang));
        check(p.errors.length === 0, `browser language ${locale}: no page errors or console warnings (${p.errors.join(" | ")})`);
      } finally {
        await p.browser.close();
      }
    }
    // 设置里把语言依次切到五种，每种刷新后保持；生成的名字跟着换拼法
    await withPage(server.url + `/?enter=1&now=${FOCUS_NOW}`, async ({ page, errors }) => {
      pageErrors = errors;
      console.log("\nFive languages in the settings");
      const c = makeContext(page, await page.evaluate(() => window.__world()));
      await runStep(c, "Settings: switch to each of the five languages; each survives a reload; the generated name follows", stepFiveLangs);
    });
    // M4 批次 D：分享墙和茶水台（新页面：存档里没有玩家自己的便利贴）
    await withPage(server.url + `/?enter=1&now=${FOCUS_NOW}`, async ({ page, errors }) => {
      pageErrors = errors;
      console.log("\nShare wall and tea counter");
      const c = makeContext(page, await page.evaluate(() => window.__world()));
      await runStep(c, "Share wall: walk there, pin a note, reload, take it down", stepWall);
      await runStep(c, "Tea counter: walk there and drink", stepTea);
    });
    // M5 批次 B：画质自适应（假的帧间隔：掉档、冷却、回升、退避；冻结时固定 high）
    // ?qfake=1：从启动起控制器就不看真实帧间隔（无头浏览器加载时的帧间隔可能已经让它换过档），起点确定是 high
    await withPage(server.url + "/?enter=1&qfake=1", async ({ page, errors }) => {
      pageErrors = errors;
      console.log("\nAdaptive quality");
      const c = makeContext(page, await page.evaluate(() => window.__world()));
      await runStep(c, "Quality: stutter drops a tier, cooldown, back up after 20 s on time; frozen shots stay on high", stepQuality);
    });
    // M5 批次 B：专注中点别的座位
    await withPage(server.url + `/?enter=1&now=${FOCUS_NOW}`, async ({ page, errors }) => {
      pageErrors = errors;
      console.log("\nSwitching seats while focusing");
      const c = makeContext(page, await page.evaluate(() => window.__world()));
      await runStep(c, "Clicking another seat while focusing: done? -> stand -> walk -> sit", stepSwitchSeat);
    });
    // M5 批次 B：往返缓存和两个标签页（打开往返缓存：Playwright 默认关着它）
    {
      console.log("\nBack/forward cache and a second tab");
      const p = await openPage(server.url + `/?enter=1&now=${FOCUS_NOW}`, { bfcache: true });
      try {
        pageErrors = p.errors;
        const c = makeContext(p.page, await p.page.evaluate(() => window.__world()));
        await runStep(c, "Back/forward cache: the time away (20 s) is not counted; a second tab's records survive going back", (c) => stepBfcache(c, server.url));
        await runStep(c, "A second tab writes the save: this one says so", (c) => stepOtherTab(c, server.url));
        await runStep(c, "Back/forward cache with an M4 save that was never written: no false other-tab notice", stepBfcacheOldSave);
        check(p.errors.length === 0, `no page errors or console errors/warnings on the bfcache page (${p.errors.join(" | ")})`);
      } finally {
        await p.browser.close();
      }
    }
    // M5 批次 A：音频（真的点"进入"；进入前没有音频请求；音量、音效、房间、接缝）
    await withPage(server.url + `/?now=${FOCUS_NOW}`, async ({ page, errors, requests }) => {
      pageErrors = errors;
      console.log("\nAudio");
      const c = makeContext(page, await page.evaluate(() => window.__world()));
      c.requests = requests;
      await runStep(c, "Audio: nothing before Enter; music and waves after", stepAudioEnter);
      await runStep(c, "Audio: the volume sliders work live", stepAudioVolumes);
      await runStep(c, "Audio: sound effects are silent without files and never re-requested", stepAudioSfx);
      await runStep(c, "Audio: the waves follow the room", stepAudioRooms);
      await runStep(c, "Audio: crossfades between tracks and at the loop seam", stepAudioSeams);
    });
    // ?audio=fail：音频不可用。页面照常、能专注、不发音频请求，恰好一条说音频的警告（所以不用 withPage）
    {
      console.log("\nFallback (?audio=fail)");
      const p = await openPage(server.url + `/?audio=fail&now=${FOCUS_NOW}`);
      try {
        const c = makeContext(p.page, await p.page.evaluate(() => window.__world()));
        c.requests = p.requests;
        await runStep(c, "Audio fallback", async (c) => {
          await c.el("enter").click();
          await c.frames(2);
          const a = await audioInfo(c);
          check(a.state === "failed" && a.context === null && audioReqs(p.requests).length === 0, `?audio=fail: the mixer is off, no AudioContext, no audio request (state ${a.state}, ${audioReqs(p.requests).length} requests)`);
          check(!(await c.visible("entry")) && (await c.visible("hint")), "the page enters normally");
          await checkFocusWorks(c, "?audio=fail");
          await standIfSeated(c);
          const warns = p.errors.filter((m) => m.startsWith("[console.warning]"));
          const others = p.errors.filter((m) => !m.startsWith("[console.warning]"));
          check(warns.length === 1 && /audio/i.test(warns[0]), `exactly one warning, about the audio (${warns.length}: ${warns.map((w) => w.slice(0, 100)).join(" | ")})`);
          check(others.length === 0, `no errors (${others.join(" | ")})`);
        });
      } finally {
        await p.browser.close();
      }
    }
    // 番茄钟 25/5：存档里改设置后刷新（设置面板是批次 D）；到点只是一条柔和的提示，不切换状态
    await withPage(server.url + `/?enter=1&now=${FOCUS_NOW}`, async ({ page, errors }) => {
      pageErrors = errors;
      console.log("\nPomodoro (25/5)");
      await page.evaluate(() => {
        const k = "seaside-study.v1";
        const s = JSON.parse(localStorage.getItem(k));
        s.settings.pomodoro = "25/5";
        localStorage.setItem(k, JSON.stringify(s));
      });
      await page.reload();
      await page.evaluate(() => window.__ready);
      const c = makeContext(page, await page.evaluate(() => window.__world()));
      await runStep(c, "Pomodoro cues", async (c) => {
        check((await c.save()).settings.pomodoro === "25/5", "the save has pomodoro 25/5 after the reload");
        await sitAtStudySeat(c, "pomodoro");
        await startFromCard(c, "");
        await c.advance(24 * MIN);
        check(!(await c.visible("toast")), "no cue before 25 minutes");
        await c.advance(MIN + 1000);
        const k1 = await page.evaluate(() => document.querySelector('[data-testid="toast"]')?.dataset.key ?? null);
        check(k1 === "pomoBreak" && (await c.game()).focusing === true, `after 25 minutes a gentle "time for a break" note and focus goes on (note ${k1})`);
        await c.el("rest").click();
        await c.sampleUntil((x) => x.phase === "free", { stepMs: 50, limitMs: 15000 });
        await c.advance(5 * MIN + 1000);
        const k2 = await page.evaluate(() => document.querySelector('[data-testid="toast"]')?.dataset.key ?? null);
        check(k2 === "pomoBack", `after a 5-minute break a "back to your seat" note (note ${k2})`);
      });
    });
    // M4 批次 C：NPC（规格 6.3 / 计划 C7）。固定的游戏时钟起点，快进用 __advanceClock + __tick
    await withPage(server.url + `/?enter=1&now=${FOCUS_NOW}`, async ({ page, errors }) => {
      pageErrors = errors;
      const c = makeContext(page, await page.evaluate(() => window.__world()));
      await runStep(c, "NPCs", stepNpcs);
    });
    // M5 最终验收：镜头贴着 NPC 的头时那个 NPC 整个不画（冻结的机位：开局状态是确定的）
    await withPage(server.url + `/?enter=1&now=${FOCUS_NOW}`, async ({ page, errors }) => {
      pageErrors = errors;
      const c = makeContext(page, await page.evaluate(() => window.__world()));
      await runStep(c, "An NPC right at the lens is not drawn; the others are", stepNpcNearCamera);
    });
    // 存档损坏：启动前往存档键里写一段不是 JSON 的东西（只写一次：刷新时不再写）。页面照常进、原始字符串在备份键里、能专注
    await withPage(
      server.url + "/?enter=1",
      async ({ page, errors }) => {
        pageErrors = errors;
        console.log("\nCorrupted save");
        const c = makeContext(page, await page.evaluate(() => window.__world()));
        await runStep(c, "Corrupted save", async (c) => {
          const g = await c.game();
          const backup = g.load.backupKey ? await page.evaluate((k) => localStorage.getItem(k), g.load.backupKey) : null;
          check(g.load.status === "reset" && backup === "{not json", `a corrupted save is reset and the raw text kept in ${g.load.backupKey} (status ${g.load.status}, backup ${JSON.stringify(backup)})`);
          const main = await page.evaluate(() => JSON.parse(localStorage.getItem("seaside-study.v1") ?? "null"));
          check(main?.schemaVersion === 1 && typeof main.profile?.name === "string", "a clean save was written back under the main key");
          check(!(await c.visible("storage-notice")), "no storage warning (storage works)");
          await checkFocusWorks(c, "corrupted save");
        });
      },
      {
        init: () => {
          if (!sessionStorage.getItem("seeded")) {
            localStorage.setItem("seaside-study.v1", "{not json");
            sessionStorage.setItem("seeded", "1");
          }
        },
      },
    );
    // localStorage 不可用（隐私模式之类：访问就抛错）：内存存档、提示"关闭页面后记录不会保留"、照样能专注。
    // M5 批次 C：控制台恰好一条说明（"[save] localStorage is not usable …"），所以这一页从 withPage 换成 openPage（withPage 把任何警告都算错）
    await fallbackPage(
      "localStorage unavailable",
      server.url + "/?enter=1",
      {
        init: () => {
          Object.defineProperty(window, "localStorage", {
            configurable: true,
            get() {
              throw new DOMException("The operation is insecure.", "SecurityError");
            },
          });
        },
      },
      async (p, c) => {
        const page = p.page;
        const g = await c.game();
        check(g.load.volatile === true && g.volatile === true, `the page boots on an in-memory save (load.volatile ${g.load.volatile})`);
        const want = await c.uiText("storageVolatile");
        const text = await page.evaluate(() => document.querySelector('[data-testid="storage-notice"]')?.textContent ?? null);
        check(text?.includes(want) === true, `the page says ${JSON.stringify(want)} (${JSON.stringify(text)})`);
        await checkFocusWorks(c, "no localStorage");
        checkOneWarning(p, /^\[save\] localStorage is not usable \(storage unavailable\); this session keeps its records in memory/, /^$/, "localStorage unavailable");
      },
    );
    // ── M5 批次 C：降级路径（真的 404、WebGL 不可用、localStorage 满） ──
    await fallbackPage("Fallback (furniture.glb 404)", server.url + "/?enter=1", { route: route404("**/assets/models/furniture.glb") }, stepFurniture404);
    await fallbackPage("Fallback (avatar.glb 404)", server.url + "/?enter=1", { route: route404("**/assets/models/avatar.glb") }, stepAvatar404);
    await fallbackPage("Fallback (?webgl=fail)", server.url + "/?webgl=fail", {}, stepWebglForced);
    // 2026-11-28：浏览器语言是繁体、日文、韩文时，WebGL 说明页用那种语言（页面自己检测，没有存档）
    for (const [locale, lang] of [["zh-TW", "zh-Hant"], ["ja-JP", "ja"], ["ko-KR", "ko"]])
      await fallbackPage(`Fallback (?webgl=fail, browser language ${locale})`, server.url + "/?webgl=fail", { locale }, async (p) => {
        await checkWebglNotice(p, lang, `?webgl=fail, ${locale}`);
        checkOneWarning(p, /WebGL 2 is not available \(\?webgl=fail\); showing the notice page/, /^$/, `?webgl=fail, ${locale}`);
      });
    await fallbackPage("Fallback (Chrome started with --disable-webgl)", server.url + "/", { args: ["--disable-webgl"] }, async (p) => {
      await checkWebglNotice(p, "en", "--disable-webgl");
      checkOneWarning(p, /^WebGL 2 is not available; showing the notice page/, /^$/, "--disable-webgl");
    });
    await fallbackPage("Fallback (localStorage full)", server.url + `/?enter=1&now=${FOCUS_NOW}`, {}, stepStorageFull);
    await fallbackPage("Fallback (audio manifest 404)", server.url + `/?now=${FOCUS_NOW}`, { route: route404("**/assets/audio/manifest.json") }, stepAudioManifest404);
    {
      const man = JSON.parse(fs.readFileSync(path.join(ROOT, "dist/assets/audio/manifest.json"), "utf8"));
      if (man.music.length === 0 && !man.ambience.waves) {
        console.log("\nFallback (every .mp3 404)");
        note("no audio files in this checkout (bgm/ and sound/ are not here): nothing to 404, skipped");
      } else await fallbackPage("Fallback (every .mp3 404)", server.url + `/?now=${FOCUS_NOW}`, { route: route404("**/assets/audio/*.mp3") }, stepAudioFiles404);
    }
    await checkBootError(server);
    // ── M5 批次 C2：静态站点。dist/ 的文件名；把 dist/ 挂在子路径下（tools/serve-dist.mjs）走一遍主流程：进入、走、坐下、专注、休息 ──
    stepDistNames();
    {
      const sub = await serveDist({ base: SUB_BASE });
      try {
        await withPage(sub.url + `/?now=${FOCUS_NOW}`, async ({ page, errors, requests }) => {
          pageErrors = errors;
          console.log(`\nStatic site under a sub-path (${sub.url}/)`);
          const c = makeContext(page, await page.evaluate(() => window.__world()));
          c.requests = requests;
          await runStep(c, `Static site under ${SUB_BASE}: enter, walk, sit, focus, rest`, (c) => stepSubpath(c, sub));
        });
      } finally {
        await sub.close();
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
