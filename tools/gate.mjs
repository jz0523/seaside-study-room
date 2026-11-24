// 用法：npm run gate（会先构建；加 --allow-software 允许软件渲染）
// 灯光门（探针读数）+ 预算门（绘制调用与三角面），按 gate.json 里的 shots 逐个机位执行。任何一条不过，退出码为 1。
import fs from "node:fs";
import { serveDist, withPage } from "./lib/harness.mjs";

setTimeout(() => {
  console.error("tool timed out after 120 s");
  process.exit(2);
}, 120_000).unref();

const allowSoftware = process.argv.includes("--allow-software");
const gate = JSON.parse(fs.readFileSync(new URL("./gate.json", import.meta.url), "utf8"));

// ── 配置校验（先于任何浏览器）──
const SHOT_KEYS = new Set(["url", "probeSource", "probes", "ladders", "equal", "warmth", "frame", "perLightTable", "budget"]);
function validate(g) {
  const errs = [];
  const isNum = (x) => typeof x === "number" && Number.isFinite(x);
  const band = (b) => Array.isArray(b) && b.length === 2 && isNum(b[0]) && isNum(b[1]) && b[0] < b[1];
  for (const k of ["maxProbeSd", "minBackgroundDistance"]) if (!isNum(g[k])) errs.push(`${k}: must be a number`);
  if (!Array.isArray(g.lights) || g.lights.some((l) => typeof l !== "string")) errs.push("lights: must be an array of names");
  if (!g.shots || typeof g.shots !== "object" || !Object.keys(g.shots).length) errs.push("shots: must be a non-empty object");
  for (const [name, s] of Object.entries(g.shots ?? {})) {
    const at = `shots.${name}`;
    for (const k of Object.keys(s)) if (!SHOT_KEYS.has(k)) errs.push(`${at}: unknown key "${k}"`);
    if (typeof s.url !== "string") errs.push(`${at}.url: must be a string`);
    const probes = s.probes ?? {};
    if (typeof probes !== "object" || Array.isArray(probes)) errs.push(`${at}.probes: must be an object`);
    for (const [p, b] of Object.entries(probes)) if (!band(b)) errs.push(`${at}.probes.${p}: band must be [lo, hi] with numbers and lo < hi`);
    if (s.probeSource !== undefined && !Object.keys(probes).length) errs.push(`${at}: probeSource set but no probes`);
    const has = (p) => Object.prototype.hasOwnProperty.call(probes, p);
    (s.ladders ?? []).forEach((l, i) => {
      for (const k of ["a", "b"]) if (!has(l[k])) errs.push(`${at}.ladders[${i}].${k}: unknown probe "${l[k]}"`);
      if (!isNum(l.min) || !isNum(l.max) || l.min >= l.max) errs.push(`${at}.ladders[${i}]: min/max must be numbers with min < max`);
    });
    (s.equal ?? []).forEach((l, i) => {
      for (const k of ["a", "b"]) if (!has(l[k])) errs.push(`${at}.equal[${i}].${k}: unknown probe "${l[k]}"`);
      if (!isNum(l.maxDiff) || l.maxDiff < 0) errs.push(`${at}.equal[${i}].maxDiff: must be a number >= 0`);
    });
    (s.warmth ?? []).forEach((l, i) => {
      if (!has(l.probe)) errs.push(`${at}.warmth[${i}].probe: unknown probe "${l.probe}"`);
      if (!isNum(l.min) || !isNum(l.max) || l.min >= l.max) errs.push(`${at}.warmth[${i}]: min/max must be numbers with min < max`);
    });
    if (s.perLightTable && !s.probeSource) errs.push(`${at}.perLightTable: requires probeSource`);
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
  if (s.frame) checkFrame(name, s.frame, m.frame);
  if (s.budget) {
    check(m.info.calls > 3, `${name}: ${m.info.calls} draw calls is a plausible reading (> 3)`);
    check(m.info.calls <= s.budget.callsMax, `${name}: ${m.info.calls} draw calls ≤ ${s.budget.callsMax}`);
    check(m.info.triangles <= s.budget.trianglesMax, `${name}: ${m.info.triangles} triangles ≤ ${s.budget.trianglesMax}`);
  }
  if (s.perLightTable) {
    // 逐灯归零：只是诊断，不参与判定。调灯之前先看这张表，别心算。
    console.log("\n  Per-light contribution (luma lost when the light is switched off)");
    const names = Object.keys(probes);
    console.log("  light  " + names.map((n) => n.padStart(11)).join(""));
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
      const cell = (n) => (have(n) && off[n] ? f1(m.samples[n].luma - off[n].luma) : "n/a").padStart(11);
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
