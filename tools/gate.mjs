// 用法：npm run gate（会先构建；加 --allow-software 允许软件渲染）
// 灯光门（探针读数）+ 预算门（绘制调用与三角面、悬停拾取代价、帧代价），按 gate.json 里的 shots 逐个机位执行。任何一条不过，退出码为 1。
// 拾取代价和帧代价依赖显卡：基准显卡是集显 Intel Arc（lib/harness.mjs 默认 --force_low_power_gpu），阈值和 changelog 里的读数都是在它上面定的。
// 帧哈希有两条：deterministic（__shot 之后隔 400 ms 的两帧相同 = 冻住了）和 reproducible（全新页面等 1.5 s 再 __shot，哈希与第一页相同 = 冻在固定的时刻）。
import fs from "node:fs";
import { serveDist, withPage } from "./lib/harness.mjs";

setTimeout(() => {
  console.error("tool timed out after 120 s");
  process.exit(2);
}, 120_000).unref();

const allowSoftware = process.argv.includes("--allow-software");
const gate = JSON.parse(fs.readFileSync(new URL("./gate.json", import.meta.url), "utf8"));

// ── 配置校验（先于任何浏览器）──
const SHOT_KEYS = new Set(["url", "probeSource", "probes", "ladders", "equal", "warmth", "channels", "frame", "perLightTable", "budget", "palette", "paletteTol", "deterministic", "reproducible", "pickCostMaxMs", "frameCostMaxMs"]);
// 调色板引用的写法："槽位.带"（带为 lit / shade / deep）或 "flat.名字"。槽位 / 带 / 名字是否存在，运行时对照页面的 __palette() 校验。
const PALETTE_REF = /^[A-Za-z][A-Za-z0-9]*[.][A-Za-z][A-Za-z0-9]*$/;
const BANDS = ["lit", "shade", "deep"];
const DEFAULT_PALETTE_TOL = 2;
const DETERMINISM_WAIT_MS = 400;
const REPRO_WAIT_MS = 1500; // reproducible：第二个页面启动后先让环境动画自己跑这么久，再 __shot
const PALETTE_SD_MAX = 1.5;
// 帧代价读数的下限：__frameCost 靠读回像素等 GPU 画完；不等 GPU 的同步方式（例如这台机器上的 gl.finish()）读数只有 0.0–0.3 ms、与场景无关。
// 连 ?ref=1 的参考场景也有 1.6 ms，所以中位数 ≤ 0.5 ms 只能说明没量到 GPU，按失败处理（不许"量不到所以通过"）。
const FRAME_COST_PLAUSIBLE_MIN_MS = 0.5;
const CHANNELS = { r: "R", g: "G", b: "B" };
// 子对象的键：required 必须是数字，optional 可省略（给了就必须是数字），其他键一律报错（例如把 callsMax 拼成 callsmax）。
const SUB_KEYS = {
  frame: { required: ["pctOver253Max", "pctUnder40Max"], optional: ["meanMin", "pctChannelOver253Max"] },
  budget: { required: ["callsMax", "trianglesMax"], optional: [] },
};
function validate(g) {
  const errs = [];
  const isNum = (x) => typeof x === "number" && Number.isFinite(x);
  const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
  const band = (b) => Array.isArray(b) && b.length === 2 && isNum(b[0]) && isNum(b[1]) && b[0] < b[1];
  for (const k of ["maxProbeSd", "minBackgroundDistance"]) if (!isNum(g[k])) errs.push(`${k}: must be a number`);
  if (isNum(g.minBackgroundDistance) && g.minBackgroundDistance <= 0)
    errs.push("minBackgroundDistance: must be > 0 (0 would let a probe that reads the sky pass)");
  if (!Array.isArray(g.lights) || g.lights.some((l) => typeof l !== "string")) errs.push("lights: must be an array of names");
  if (!g.shots || typeof g.shots !== "object" || !Object.keys(g.shots).length) errs.push("shots: must be a non-empty object");
  for (const [name, s] of Object.entries(g.shots ?? {})) {
    const at = `shots.${name}`;
    if (!isObj(s)) {
      errs.push(`${at}: must be an object`);
      continue;
    }
    for (const k of Object.keys(s)) if (!SHOT_KEYS.has(k)) errs.push(`${at}: unknown key "${k}"`);
    // ladders / equal / warmth / channels：必须是数组，每一项必须是对象（否则报配置错误，而不是在下面抛 TypeError）
    const list = (key) => {
      if (s[key] === undefined) return [];
      if (!Array.isArray(s[key])) {
        errs.push(`${at}.${key}: must be an array`);
        return [];
      }
      return s[key].flatMap((l, i) => (isObj(l) ? [[l, i]] : (errs.push(`${at}.${key}[${i}]: must be an object`), [])));
    };
    if (typeof s.url !== "string") errs.push(`${at}.url: must be a string`);
    const probes = s.probes ?? {};
    if (typeof probes !== "object" || Array.isArray(probes)) errs.push(`${at}.probes: must be an object`);
    for (const [p, b] of Object.entries(probes)) if (!band(b)) errs.push(`${at}.probes.${p}: band must be [lo, hi] with numbers and lo < hi`);
    if (s.probeSource !== undefined && !Object.keys(probes).length) errs.push(`${at}: probeSource set but no probes`);
    const has = (p) => Object.prototype.hasOwnProperty.call(probes, p);
    for (const [l, i] of list("ladders")) {
      for (const k of ["a", "b"]) if (!has(l[k])) errs.push(`${at}.ladders[${i}].${k}: unknown probe "${l[k]}"`);
      if (!isNum(l.min) || !isNum(l.max) || l.min >= l.max) errs.push(`${at}.ladders[${i}]: min/max must be numbers with min < max`);
    }
    for (const [l, i] of list("equal")) {
      for (const k of ["a", "b"]) if (!has(l[k])) errs.push(`${at}.equal[${i}].${k}: unknown probe "${l[k]}"`);
      if (!isNum(l.maxDiff) || l.maxDiff < 0) errs.push(`${at}.equal[${i}].maxDiff: must be a number >= 0`);
    }
    for (const [l, i] of list("warmth")) {
      if (!has(l.probe)) errs.push(`${at}.warmth[${i}].probe: unknown probe "${l.probe}"`);
      if (!isNum(l.min) || !isNum(l.max) || l.min >= l.max) errs.push(`${at}.warmth[${i}]: min/max must be numbers with min < max`);
    }
    // channels：单个颜色通道的上 / 下限（例如阳光地面的 R 不得顶到 255）。min、max 至少给一个。
    for (const [l, i] of list("channels")) {
      if (!has(l.probe)) errs.push(`${at}.channels[${i}].probe: unknown probe "${l.probe}"`);
      if (!Object.hasOwn(CHANNELS, l.channel)) errs.push(`${at}.channels[${i}].channel: must be "r", "g" or "b"`);
      for (const k of Object.keys(l)) if (!["probe", "channel", "min", "max"].includes(k)) errs.push(`${at}.channels[${i}]: unknown key "${k}"`);
      if (l.min === undefined && l.max === undefined) errs.push(`${at}.channels[${i}]: needs min and/or max`);
      for (const k of ["min", "max"]) if (l[k] !== undefined && !isNum(l[k])) errs.push(`${at}.channels[${i}].${k}: must be a number`);
      if (isNum(l.min) && isNum(l.max) && l.min >= l.max) errs.push(`${at}.channels[${i}]: min must be < max`);
    }
    // palette：探针名 → 调色板引用（字符串或字符串数组）。探针名必须是本机位 probes 里有的；
    if (s.palette !== undefined) {
      if (!isObj(s.palette)) errs.push(`${at}.palette: must be an object`);
      else {
        if (!Object.keys(s.palette).length) errs.push(`${at}.palette: must not be empty`);
        for (const [p, v] of Object.entries(s.palette)) {
          if (!has(p)) errs.push(`${at}.palette.${p}: unknown probe "${p}"`);
          const refs = Array.isArray(v) ? v : [v];
          if (!refs.length) errs.push(`${at}.palette.${p}: array must not be empty`);
          for (const r of refs) if (typeof r !== "string" || !PALETTE_REF.test(r)) errs.push(`${at}.palette.${p}: "${String(r)}" must be a "slot.band" or "flat.name" string`);
        }
      }
    }
    // paletteTol：一个数（本机位所有 palette 探针共用），或 探针名 → 数 的对象（每个 palette 探针各一个，不许多也不许少）。
    // 逐探针写是因为"选对了带"的容差必须小于该槽位相邻两带距离的一半，而各槽位的带距不同（天花板 18、墙 26），共用一个数只能迁就最宽的。
    if (s.paletteTol !== undefined) {
      if (isObj(s.paletteTol)) {
        const pal = isObj(s.palette) ? s.palette : {};
        for (const p of Object.keys(s.paletteTol)) if (!Object.hasOwn(pal, p)) errs.push(`${at}.paletteTol.${p}: no such palette probe`);
        for (const p of Object.keys(pal))
          if (!isNum(s.paletteTol[p]) || s.paletteTol[p] < 0) errs.push(`${at}.paletteTol.${p}: must be a number >= 0 (a per-probe paletteTol needs one entry per palette probe)`);
      } else if (!isNum(s.paletteTol) || s.paletteTol < 0) errs.push(`${at}.paletteTol: must be a number >= 0, or an object of them keyed by probe`);
      if (s.palette === undefined) errs.push(`${at}.paletteTol: set but no palette`);
    }
    // deterministic：__shot 之后取两次帧哈希（中间等 400 ms），必须相同——环境有动画，截图必须冻结在 STILL_T。只能写 true。
    if (s.deterministic !== undefined && s.deterministic !== true) errs.push(`${at}.deterministic: must be true (omit the key to skip the check)`);
    // reproducible：另开一个全新的页面，等 1.5 s（环境动画照常在跑）再 __shot，帧哈希必须与第一个页面的相同——
    // deterministic 只证明"__shot 之后画面冻住了"，冻在哪个时刻它不管；这一条证明 __shot 把环境定到了固定的 STILL_T，而不是"调用那一刻的时间"。只能写 true。
    if (s.reproducible !== undefined && s.reproducible !== true) errs.push(`${at}.reproducible: must be true (omit the key to skip the check)`);
    // pickCostMaxMs：__pickCost()（画面中心 200 次拾取的平均毫秒数）的上限。frameCostMaxMs：__frameCost() 中位数（毫秒）的上限，p95 只打印。
    for (const k of ["pickCostMaxMs", "frameCostMaxMs"]) if (s[k] !== undefined && (!isNum(s[k]) || s[k] <= 0)) errs.push(`${at}.${k}: must be a number > 0`);
    if (s.perLightTable && !s.probeSource) errs.push(`${at}.perLightTable: requires probeSource`);
    for (const [sub, { required, optional }] of Object.entries(SUB_KEYS)) {
      if (s[sub] === undefined) continue;
      if (!isObj(s[sub])) {
        errs.push(`${at}.${sub}: must be an object`);
        continue;
      }
      for (const k of Object.keys(s[sub])) if (!required.includes(k) && !optional.includes(k)) errs.push(`${at}.${sub}: unknown key "${k}"`);
      for (const k of required) if (!isNum(s[sub][k])) errs.push(`${at}.${sub}.${k}: must be a number`);
      for (const k of optional) if (s[sub][k] !== undefined && !isNum(s[sub][k])) errs.push(`${at}.${sub}.${k}: must be a number`);
    }
    const hasProbes = isObj(probes) && Object.keys(probes).length > 0;
    if (!hasProbes && s.frame === undefined && s.budget === undefined && s.deterministic !== true && s.reproducible !== true && s.pickCostMaxMs === undefined && s.frameCostMaxMs === undefined)
      errs.push(`${at}: defines no checks (needs probes, frame, budget, deterministic, reproducible, pickCostMaxMs or frameCostMaxMs)`);
  }
  return errs;
}
const cfgErrors = validate(gate);
if (cfgErrors.length) {
  console.error("gate.json is invalid:\n" + cfgErrors.map((e) => "  - " + e).join("\n"));
  process.exit(1);
}

const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};
const f1 = (n) => n.toFixed(1);
const sign = (n) => (n >= 0 ? "+" : "") + f1(n);

function checkFrame(name, g, stats) {
  if (g.meanMin !== undefined) check(stats.mean >= g.meanMin, `${name}: mean luma ${f1(stats.mean)} ≥ ${g.meanMin}`);
  check(stats.pctOver253 <= g.pctOver253Max, `${name}: ${stats.pctOver253.toFixed(2)}% pixels ≥ 253 (max ${g.pctOver253Max}%)`);
  check(stats.pctUnder40 <= g.pctUnder40Max, `${name}: ${stats.pctUnder40.toFixed(2)}% pixels < 40 (max ${g.pctUnder40Max}%)`);
  // 暖色表面先截断的是 R：亮度 ≥ 253 看不到它，所以另看"任一通道 ≥ 253"
  if (g.pctChannelOver253Max !== undefined)
    check(
      stats.pctAnyChannelOver253 <= g.pctChannelOver253Max,
      `${name}: ${stats.pctAnyChannelOver253.toFixed(2)}% pixels with a channel ≥ 253 (max ${g.pctChannelOver253Max}%)`,
    );
  else console.log(`  info ${name}: ${stats.pctAnyChannelOver253.toFixed(2)}% pixels with a channel ≥ 253 (no limit set)`);
}

/** reproducible 机位在第一个页面上的帧哈希（机位名 → 哈希），留给跑完所有页面之后的第二个页面去比。 */
const firstHashes = new Map();

/** 解析 "slot.band" / "flat.name"：返回 [r, g, b]，找不到返回 null。 */
function resolvePalette(pal, ref) {
  const [head, tail] = ref.split(".");
  if (head === "flat") return Object.hasOwn(pal.flat, tail) ? pal.flat[tail] : null;
  if (!Object.hasOwn(pal.slots, head) || !BANDS.includes(tail)) return null;
  return pal.slots[head][tail];
}

async function runShot(page, name, s) {
  console.log(`\nShot ${name}`);
  const m = await page.evaluate(
    ({ n, source }) => {
      if (!window.__shot(n)) throw new Error("unknown shot " + n);
      return {
        samples: source ? window.__measure(window[source]()) : {},
        bg: window.__background(),
        frame: window.__frameStats(),
        info: window.__info(),
      };
    },
    { n: name, source: s.probeSource ?? null },
  );
  const probes = s.probes ?? {};
  const pad = Math.max(0, ...Object.keys(probes).map((k) => k.length));
  for (const p of Object.keys(m.samples)) if (!probes[p]) check(false, `${name}: page probe without a band: ${p}`);
  const have = (p) => m.samples[p] !== undefined;
  for (const [p, [lo, hi]] of Object.entries(probes)) {
    const x = m.samples[p];
    if (!x) {
      check(false, `${name}: probe missing: ${p}`);
      continue;
    }
    const bgDist = Math.hypot(x.r - m.bg[0], x.g - m.bg[1], x.b - m.bg[2]);
    const dMin = x.luma - lo;
    const dMax = hi - x.luma;
    const margin = dMin <= dMax ? `${sign(dMin)} from min` : `${sign(dMax)} from max`;
    const problems = [];
    if (!x.onScreen) problems.push("not on screen");
    if (x.sd > gate.maxProbeSd) problems.push(`sd ${f1(x.sd)} > ${gate.maxProbeSd} (straddling an edge)`);
    if (bgDist < gate.minBackgroundDistance)
      problems.push(`only ${f1(bgDist)} from the background colour, need ≥ ${gate.minBackgroundDistance} (probe may be reading the background)`);
    if (dMin < 0 || dMax < 0) problems.push("luma outside band");
    const line = `${p.padEnd(pad)}  luma ${f1(x.luma)} in [${lo}, ${hi}]  (${margin})  rgb(${x.r.toFixed(0)},${x.g.toFixed(0)},${x.b.toFixed(0)})  sd ${f1(x.sd)}  bg ${bgDist.toFixed(0)}`;
    check(problems.length === 0, problems.length ? `${line}   <-- ${problems.join("; ")}` : line);
  }
  // 调色板精确匹配：探针读数的每个通道与期望颜色相差不超过 paletteTol；数组时与其中任一个匹配即可。
  // paletteTol 取默认值（2）时是"颜色原样到屏"的检查，所以还要求探针内部几乎没有起伏（sd ≤ 1.5）；
  // 水彩层开着时给更大的 paletteTol，验证的只是"选对了带"。
  if (s.palette) {
    const pal = await page.evaluate(() => window.__palette());
    const perProbe = s.paletteTol !== null && typeof s.paletteTol === "object";
    for (const [p, v] of Object.entries(s.palette)) {
      const tol = perProbe ? s.paletteTol[p] : (s.paletteTol ?? DEFAULT_PALETTE_TOL);
      const x = m.samples[p];
      if (!x) {
        check(false, `palette ${p}: probe missing`);
        continue;
      }
      const refs = Array.isArray(v) ? v : [v];
      const unknown = refs.filter((r) => !resolvePalette(pal, r));
      if (unknown.length) {
        check(false, `palette ${p}: unknown palette entry ${unknown.join(", ")}`);
        continue;
      }
      const dist = (r) => Math.max(...resolvePalette(pal, r).map((c, i) => Math.abs([x.r, x.g, x.b][i] - c)));
      const best = refs.reduce((a, b) => (dist(b) < dist(a) ? b : a));
      const ok = dist(best) <= tol;
      const exp = resolvePalette(pal, best);
      const problems = [];
      if (!ok) problems.push(`max channel diff ${f1(dist(best))} > ${tol} from ${best} rgb(${exp.join(",")})`);
      if (s.paletteTol === undefined && x.sd > PALETTE_SD_MAX) problems.push(`sd ${f1(x.sd)} > ${PALETTE_SD_MAX} (exact match needs a flat patch)`);
      const got = `rgb(${x.r.toFixed(0)},${x.g.toFixed(0)},${x.b.toFixed(0)})`;
      check(problems.length === 0, problems.length ? `palette ${p} = ${refs.join(" | ")}: got ${got}   <-- ${problems.join("; ")}` : `palette ${p} = ${best} ${got}  (max diff ${f1(dist(best))} ≤ ${tol}, sd ${f1(x.sd)})`);
    }
  }
  for (const l of s.ladders ?? []) {
    if (!have(l.a) || !have(l.b)) {
      check(false, `ladder ${l.a} − ${l.b}: probe missing`);
      continue;
    }
    const d = m.samples[l.a].luma - m.samples[l.b].luma;
    check(d >= l.min && d <= l.max, `ladder ${l.a} − ${l.b} = ${f1(d)} in [${l.min}, ${l.max}]`);
  }
  for (const l of s.equal ?? []) {
    if (!have(l.a) || !have(l.b)) {
      check(false, `equal ${l.a} ≈ ${l.b}: probe missing`);
      continue;
    }
    const d = Math.abs(m.samples[l.a].luma - m.samples[l.b].luma);
    check(d <= l.maxDiff, `equal ${l.a} ≈ ${l.b}: |diff| ${f1(d)} ≤ ${l.maxDiff}`);
  }
  for (const l of s.warmth ?? []) {
    if (!have(l.probe)) {
      check(false, `warmth ${l.probe}: probe missing`);
      continue;
    }
    const d = m.samples[l.probe].r - m.samples[l.probe].b;
    check(d >= l.min && d <= l.max, `warmth ${l.probe} R−B = ${f1(d)} in [${l.min}, ${l.max}]`);
  }
  for (const l of s.channels ?? []) {
    const C = CHANNELS[l.channel];
    if (!have(l.probe)) {
      check(false, `channel ${l.probe}.${C}: probe missing`);
      continue;
    }
    const v = m.samples[l.probe][l.channel];
    const lo = l.min ?? -Infinity;
    const hi = l.max ?? Infinity;
    check(v >= lo && v <= hi, `channel ${l.probe}.${C} = ${f1(v)} in [${l.min ?? "−∞"}, ${l.max ?? "∞"}]`);
  }
  if (s.deterministic) {
    // 确定性：同一个机位、冻结的模拟，隔 400 ms 的两帧必须逐像素相同（主循环这期间在跑好几帧）
    const h1 = await page.evaluate(() => window.__frameHash());
    await page.waitForTimeout(DETERMINISM_WAIT_MS);
    const h2 = await page.evaluate(() => window.__frameHash());
    check(h1 === h2, `${name}: frame hash ${h1} ${h1 === h2 ? "=" : "≠"} ${h2} after ${DETERMINISM_WAIT_MS} ms (the shot must be frozen)`);
  }
  if (s.reproducible) firstHashes.set(name, await page.evaluate(() => window.__frameHash()));
  if (s.frame) checkFrame(name, s.frame, m.frame);
  if (s.budget) {
    check(m.info.calls > 3, `${name}: ${m.info.calls} draw calls is a plausible reading (> 3)`);
    check(m.info.calls <= s.budget.callsMax, `${name}: ${m.info.calls} draw calls ≤ ${s.budget.callsMax}`);
    check(m.info.triangles <= s.budget.trianglesMax, `${name}: ${m.info.triangles} triangles ≤ ${s.budget.trianglesMax}`);
  }
  // 代价放在最后量：前面的检查（探针、帧哈希）已经读完，这里多画的帧不会影响它们。
  if (s.pickCostMaxMs !== undefined) {
    const ms = await page.evaluate(() => window.__pickCost());
    check(ms > 0 && ms <= s.pickCostMaxMs, `${name}: hover pick costs ${ms.toFixed(3)} ms per pick ≤ ${s.pickCostMaxMs} ms (__pickCost: 200 picks at the screen centre)`);
  }
  if (s.frameCostMaxMs !== undefined) {
    const c = await page.evaluate(() => window.__frameCost());
    check(c.medianMs > FRAME_COST_PLAUSIBLE_MIN_MS, `${name}: frame cost median ${c.medianMs.toFixed(2)} ms is a plausible reading (> ${FRAME_COST_PLAUSIBLE_MIN_MS} ms; less means the timer did not wait for the GPU)`);
    check(c.medianMs <= s.frameCostMaxMs, `${name}: frame cost median ${c.medianMs.toFixed(2)} ms ≤ ${s.frameCostMaxMs} ms (__frameCost: 80 frames, CPU submit + GPU execution, no compositing or vsync)`);
    console.log(`  info ${name}: frame cost p95 ${c.p95Ms.toFixed(2)} ms (not judged)`);
  }
  if (s.perLightTable) {
    // 逐灯归零：只是诊断，不参与判定。调灯之前先看这张表，别心算。
    console.log("\n  Per-light contribution (luma lost when the light is switched off)");
    const names = Object.keys(probes);
    const colW = Math.max(11, ...names.map((n) => n.length + 2)); // 探针名比 11 个字符长时列也不粘在一起
    console.log("  light  " + names.map((n) => n.padStart(colW)).join(""));
    for (const light of gate.lights) {
      const off = await page.evaluate(
        ({ l, source }) => {
          window.__setLight(l, 0);
          const r = window.__measure(window[source]());
          window.__setLight(l, 1);
          return r;
        },
        { l: light, source: s.probeSource },
      );
      const cell = (n) => (have(n) && off[n] ? f1(m.samples[n].luma - off[n].luma) : "n/a").padStart(colW);
      console.log("  " + light.padEnd(7) + names.map(cell).join(""));
    }
  }
}

// 同一个 URL 的机位共用一个页面。
const byUrl = new Map();
for (const [name, s] of Object.entries(gate.shots)) {
  if (!byUrl.has(s.url)) byUrl.set(s.url, []);
  byUrl.get(s.url).push([name, s]);
}

let code = 0;
let server;
try {
  server = await serveDist();
  for (const [url, shots] of byUrl) {
    try {
      await withPage(server.url + url, async ({ page, gpu }) => {
        console.log("GPU:", gpu);
        if (/swiftshader|llvmpipe|software/i.test(gpu) && !allowSoftware)
          throw new Error(`software rendering detected (${gpu}); pass --allow-software to measure anyway`);
        for (const [name, s] of shots) await runShot(page, name, s);
      });
    } catch (e) {
      console.error(e);
      check(false, `${url}: ${String(e.message ?? e).split("\n")[0]}`);
    }
  }
  // reproducible：每个 URL 再开一个全新的页面。先等 REPRO_WAIT_MS（主循环在跑，云在飘、浪在动），再逐个机位 __shot 取帧哈希，必须与第一个页面的相同。
  for (const [url, shots] of byUrl) {
    const repro = shots.filter(([, s]) => s.reproducible);
    if (!repro.length) continue;
    try {
      await withPage(server.url + url, async ({ page }) => {
        console.log(`\nReproducible on a fresh page (${url}), ${REPRO_WAIT_MS} ms after boot`);
        await page.waitForTimeout(REPRO_WAIT_MS);
        for (const [name] of repro) {
          const h2 = await page.evaluate((n) => {
            if (!window.__shot(n)) throw new Error("unknown shot " + n);
            return window.__frameHash();
          }, name);
          const h1 = firstHashes.get(name);
          check(
            h1 !== undefined && h1 === h2,
            `${name}: frame hash ${h2} on a fresh page ${h1 === h2 ? "=" : "≠"} ${h1 ?? "(not measured)"} on the first page (__shot must put the environment at STILL_T, not just freeze it)`,
          );
        }
      });
    } catch (e) {
      console.error(e);
      check(false, `${url} (fresh page): ${String(e.message ?? e).split("\n")[0]}`);
    }
  }
} catch (e) {
  console.error(e);
  code = 1;
} finally {
  await server?.close();
}
if (fails.length) {
  console.log(`\n${fails.length} check(s) failed:`);
  for (const f of fails) console.log("  - " + f.split("\n")[0]);
} else console.log("\nall checks passed");
process.exit(code || (fails.length ? 1 : 0));
