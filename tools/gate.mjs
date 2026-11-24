// 用法：npm run build && npm run gate
// 灯光门（参考场景的探针读数）+ 预算门（绘制调用与三角面）。任何一条不过，退出码为 1。
import fs from "node:fs";
import { openPage, serveDist } from "./lib/harness.mjs";

const gate = JSON.parse(fs.readFileSync(new URL("./gate.json", import.meta.url), "utf8"));
const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};
const f1 = (n) => n.toFixed(1);

function checkFrame(name, stats) {
  const g = gate.frames[name];
  if (g.meanMin !== undefined) check(stats.mean >= g.meanMin, `${name}: mean luma ${f1(stats.mean)} ≥ ${g.meanMin}`);
  check(stats.pctOver253 <= g.pctOver253Max, `${name}: ${stats.pctOver253.toFixed(2)}% pixels ≥ 253 (max ${g.pctOver253Max}%)`);
  check(stats.pctUnder40 <= g.pctUnder40Max, `${name}: ${stats.pctUnder40.toFixed(2)}% pixels < 40 (max ${g.pctUnder40Max}%)`);
}

const server = await serveDist();
let code = 0;
try {
  // ── 灯光门 ──
  const ref = await openPage(server.url + "/?ref=1");
  console.log("GPU:", ref.gpu);
  console.log("\nLighting gate (reference scene)");
  const m = await ref.page.evaluate(() => {
    if (!window.__shot("ref")) throw new Error("ref shot unavailable");
    return { samples: window.__measure(window.__refProbes()), frame: window.__frameStats() };
  });
  for (const [name, [lo, hi]] of Object.entries(gate.probes)) {
    const s = m.samples[name];
    if (!s) {
      check(false, `${name}: probe missing`);
      continue;
    }
    check(s.onScreen, `${name}: on screen`);
    check(s.sd <= gate.maxProbeSd, `${name}: sd ${f1(s.sd)} ≤ ${gate.maxProbeSd} (not straddling an edge)`);
    check(s.luma >= lo && s.luma <= hi, `${name}: luma ${f1(s.luma)} in [${lo}, ${hi}]   rgb(${f1(s.r)}, ${f1(s.g)}, ${f1(s.b)})`);
  }
  for (const [a, b, lo, hi] of gate.ladders) {
    const d = m.samples[a].luma - m.samples[b].luma;
    check(d >= lo && d <= hi, `ladder ${a} − ${b} = ${f1(d)} in [${lo}, ${hi}]`);
  }
  for (const [name, lo, hi] of gate.warmth) {
    const d = m.samples[name].r - m.samples[name].b;
    check(d >= lo && d <= hi, `warmth ${name} R−B = ${f1(d)} in [${lo}, ${hi}]`);
  }
  checkFrame("ref", m.frame);

  // 逐灯归零：只是诊断，不参与判定。调灯之前先看这张表，别心算。
  console.log("\nPer-light contribution (luma lost when the light is switched off)");
  const names = Object.keys(gate.probes);
  console.log("  light  " + names.map((n) => n.padStart(11)).join(""));
  for (const light of ["sun", "hemi", "fill"]) {
    const off = await ref.page.evaluate((l) => {
      window.__setLight(l, 0);
      const s = window.__measure(window.__refProbes());
      window.__setLight(l, 1);
      return s;
    }, light);
    console.log("  " + light.padEnd(7) + names.map((n) => f1(m.samples[n].luma - off[n].luma).padStart(11)).join(""));
  }
  if (ref.errors.length) check(false, "ref page reported errors:\n" + ref.errors.join("\n"));
  await ref.browser.close();

  // ── 预算门 ──
  console.log("\nBudget gate");
  const main = await openPage(server.url + "/");
  const b = await main.page.evaluate((shot) => {
    if (!window.__shot(shot)) throw new Error("unknown shot " + shot);
    return { info: window.__info(), frame: window.__frameStats() };
  }, gate.budget.shot);
  check(b.info.calls > 3, `${gate.budget.shot}: ${b.info.calls} draw calls is a plausible reading (> 3)`);
  check(b.info.calls <= gate.budget.callsMax, `${gate.budget.shot}: ${b.info.calls} draw calls ≤ ${gate.budget.callsMax}`);
  check(b.info.triangles <= gate.budget.trianglesMax, `${gate.budget.shot}: ${b.info.triangles} triangles ≤ ${gate.budget.trianglesMax}`);
  checkFrame(gate.budget.shot, b.frame);
  if (main.errors.length) check(false, "main page reported errors:\n" + main.errors.join("\n"));
  await main.browser.close();
} catch (e) {
  console.error(e);
  code = 1;
}
await server.close();
console.log(fails.length ? `\n${fails.length} check(s) failed` : "\nall checks passed");
process.exit(code || (fails.length ? 1 : 0));
