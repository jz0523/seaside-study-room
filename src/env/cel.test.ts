import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { BOARD_TOPS, TABLE_BOARD, SNAP_NEAR, FLOOR_SOFT, VINE_MASK, SHEER_PANEL, WALL_LIGHT, WINDOW_GLOW, glowTable, CEL_AMBIENT, COUNTER_BOARD, SEAM_AA, PAINT_GLSL, PLANK_BOARD, SHEER_FOLD, SHEER_SOFT, VBOARD, VBOARD_BACK, PAINT_UNIFORMS, PLASTER_SLOTS, PLASTER_WASH_CUT, SKIN_SLOTS, SKIN_WASH_CUT, WOOD_GRAIN, celFor, celMaterial, injectFragment, injectVertex, setPaint } from "./cel";
import { BOARDS, LAYOUT } from "../layout";
import { PENUMBRA, SLOTS } from "./palette";
import { sunDir } from "./sun";
import { vineVolumes } from "../world/vines"; // 加载它才会把藤体积登记给地板 / 台面材质（见 setVineVolumeSource）

const FRAG = "#include <common>\n#include <shadowmap_pars_fragment>\nvoid main() {\n\tvec3 outgoingLight = vec3(0.0);\n\t#include <normal_fragment_begin>\n\t#include <opaque_fragment>\n}";
const VERT = "#include <common>\nvoid main() {\n\t#include <begin_vertex>\n\t#include <project_vertex>\n}";

describe("cel material", () => {
  it("is cached per slot and variant", () => {
    expect(celMaterial("wall")).toBe(celMaterial("wall"));
    expect(celMaterial("floor")).not.toBe(celMaterial("floor", "planks"));
    expect(celMaterial("wall")).not.toBe(celMaterial("floor"));
  });
  it("carries the slot's three colours as uniforms (converted from sRGB hex)", () => {
    const u = celMaterial("wall").userData.cel.uniforms;
    expect(u.uLit.value.getHex(THREE.SRGBColorSpace)).toBe(SLOTS.wall.lit);
    expect(u.uShade.value.getHex(THREE.SRGBColorSpace)).toBe(SLOTS.wall.shade);
    expect(u.uDeep.value.getHex(THREE.SRGBColorSpace)).toBe(SLOTS.wall.deep);
  });
  it("uses a white base colour so the light term equals N·L × shadow", () => {
    expect(celMaterial("wall").color.getHex()).toBe(0xffffff);
  });
  it("injects the band selection right before <opaque_fragment> and keeps the include", () => {
    const out = injectFragment(FRAG);
    expect(out.indexOf("celSun")).toBeGreaterThan(0);
    expect(out.indexOf("celSun")).toBeLessThan(out.indexOf("#include <opaque_fragment>"));
    expect(out).toContain("uniform vec3 uLit;");
  });
  it("passes the world position to the fragment shader", () => {
    const out = injectVertex(VERT);
    expect(out).toContain("varying vec3 vCelWorld;");
    expect(out.indexOf("vCelWorld =")).toBeGreaterThan(out.indexOf("#include <project_vertex>"));
  });
  it("throws when three.js renames an anchor instead of silently rendering plain Lambert", () => {
    expect(() => injectFragment("void main() {}")).toThrow(/common/);
    expect(() => injectFragment("#include <common>\nvoid main() {}")).toThrow(/normal_fragment_begin/);
    expect(() => injectFragment("#include <common>\n#include <normal_fragment_begin>\nvoid main() {}")).toThrow(/opaque_fragment/);
    expect(() => injectFragment("#include <common>\n#include <normal_fragment_begin>\n#include <opaque_fragment>\nvoid main() {}")).toThrow(/shadowmap_pars_fragment/);
    expect(() => injectVertex("void main() {}")).toThrow(/common/);
    expect(() => injectVertex("#include <common>\nvoid main() {}")).toThrow(/project_vertex/);
  });
  it("the ambient direction is a unit vector pointing up and toward the sea", () => {
    expect(CEL_AMBIENT.length()).toBeCloseTo(1, 6);
    expect(CEL_AMBIENT.y).toBeGreaterThan(0.5);
    expect(CEL_AMBIENT.z).toBeGreaterThan(0);
  });
  it("picks the deep band with a step on the ambient direction: celAmb = step(0, N·uCelAmbient) selects between uDeep and uShade, and that is the only place celAmb is set", () => {
    // 钉住"选 deep 带"的那一行：把它改成常数（deep 带永不选中）时，灯光门的 ref.cubeDeep / library-overview 的 ceiling、midWall 也会失败，这里是更早的一道
    const out = injectFragment(FRAG);
    expect(out).toContain("uniform vec3 uCelAmbient;");
    expect(out).toContain("float celAmb = step(0.0, dot(celN, uCelAmbient));");
    expect(out).toContain("vec3 celCol = mix(mix(uDeep, uShade, celAmb), uLit, celSun) * diffuseColor.rgb;");
    expect(out.indexOf("float celAmb =")).toBeLessThan(out.indexOf("mix(mix(uDeep, uShade, celAmb), uLit, celSun)"));
    expect(out.match(/float celAmb =/g)).toHaveLength(1);
    // 法线是世界空间的（视空间法线乘回 viewMatrix），和世界空间的 uCelAmbient 才能点乘
    expect(out).toContain("vec3 celN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);");
  });
  it("all cel programs share one cache key per variant", () => {
    expect(celMaterial("wall").customProgramCacheKey()).toBe(celMaterial("floor").customProgramCacheKey());
  });
  it("wood slots get the wood variant by default and plain slots do not", () => {
    expect(celFor("woodHoney")).toBe(celMaterial("woodHoney", "wood"));
    expect(celFor("wall")).toBe(celMaterial("wall"));
    expect(celFor("woodHoney").defines).toHaveProperty("CEL_WOOD");
  });
  it("the paint layer can be switched off and every modulation term is gated by it", () => {
    setPaint(false);
    expect(PAINT_UNIFORMS.uPaint.value).toBe(0);
    setPaint(true);
    expect(PAINT_UNIFORMS.uPaint.value).toBe(1);
    const out = injectFragment(FRAG);
    expect(out).toContain("celCol * (1.0 + celMod * uPaint)");
  });
  it("caps the paint modulation so lit surfaces cannot be pushed past 0.97, before the uPaint gate", () => {
    const out = injectFragment(FRAG);
    const cap = out.indexOf("celMod = min(celMod,");
    expect(cap).toBeGreaterThan(0);
    expect(cap).toBeLessThan(out.indexOf("celCol * (1.0 + celMod * uPaint)"));
    expect(out).toContain("0.97 /");
  });
  it("wood grain darkens by mixing toward the slot's own next band (shade when lit, deep in shade), gated by uPaint, not by a grey scalar", () => {
    const out = injectFragment(FRAG);
    expect(out).toContain("uShade * diffuseColor.rgb, celSun)");
    expect(out).toContain("uDeep * diffuseColor.rgb, celAmb)");
    expect(out).toContain("celCol = mix(celCol, celNext, clamp(-celGrain * 1.6, 0.0, 1.0) * uPaint);");
    // 标量部分只剩变亮的一半（和 deep 带的温和标量），强度 2/3
    expect(out).toContain("* 0.67;");
    // 混合发生在选带之后、上限之前
    expect(out.indexOf("celCol = mix(celCol, celNext")).toBeLessThan(out.indexOf("celMod = min(celMod,"));
  });
  it("the ~1.1 m plaster wash octave is 30 % weaker than the 0.2 it was (the finer octaves keep their weight)", () => {
    expect(PAINT_GLSL).toContain("(paintNoise(r1 * q * 0.9) - 0.5) * 0.14 +");
    expect(PAINT_GLSL).toContain("(paintNoise(r2 * q * 2.6 + 7.0) - 0.5) * 0.4 * k2");
    expect(PAINT_GLSL).toContain("(paintNoise(r3 * q * 7.0 + 19.0) - 0.5) * 0.4 * k3");
  });
  it("the sheer variant flips a sun-averted normal toward the sun right after normal_fragment_begin (N·L becomes |N·L|), and only the sheer variant defines CEL_SHEER", () => {
    const out = injectFragment(FRAG);
    const begin = out.indexOf("#include <normal_fragment_begin>");
    const flip = out.indexOf("normal = -normal");
    expect(flip).toBeGreaterThan(begin);
    expect(flip).toBeLessThan(out.indexOf("celKey"));
    expect(out).toContain("dot(normal, directionalLights[0].direction) < 0.0");
    expect(celFor("fabricSheer")).toBe(celMaterial("fabricSheer", "sheer"));
    expect(celFor("fabricSheer").defines).toHaveProperty("CEL_SHEER");
    expect(celFor("fabricCream").defines ?? {}).not.toHaveProperty("CEL_SHEER");
    expect(celFor("woodHoney").defines).not.toHaveProperty("CEL_SHEER");
  });
  it("the sheer fold comes from the cloth's slope (world-space normal), mixes toward the fabricSheerFold bands, and is off at uPaint = 0; other variants have no fold uniforms (critic round 3)", () => {
    const out = injectFragment(FRAG);
    expect(out).toContain("#ifdef CEL_SHEER");
    expect(out).toContain("celNw.x * celSide / max(length(celNw.xz), 0.05)");
    expect(out).toContain(`smoothstep(${SHEER_FOLD.lo.toFixed(2)}, ${SHEER_FOLD.hi.toFixed(2)}, celFlank +`);
    expect(out).toMatch(/celFold = smoothstep\([^;]*\) \* uPaint;/);
    expect(out).toContain("celCol = mix(celCol, celFoldCol, max(celFold, celBroad));");
    const f = celFor("fabricSheer").userData.cel.uniforms;
    expect(f.uFoldLit.value.getHex(THREE.SRGBColorSpace)).toBe(SLOTS.fabricSheerFold.lit);
    expect(f.uFoldShade.value.getHex(THREE.SRGBColorSpace)).toBe(SLOTS.fabricSheerFold.shade);
    expect(f.uFoldDeep.value.getHex(THREE.SRGBColorSpace)).toBe(SLOTS.fabricSheerFold.deep);
    expect(f.uWashK.value).toBeCloseTo(SHEER_FOLD.wash, 6); // 纱槽位的晕染更强
    expect(celFor("fabricCream").userData.cel.uniforms.uFoldLit).toBeUndefined();
    expect(celFor("woodHoney").userData.cel.uniforms.uFoldLit).toBeUndefined();
    expect(SHEER_FOLD.hi - SHEER_FOLD.lo).toBeGreaterThanOrEqual(0.12); // 过渡不能硬
  });
  it("planks: every board (row x joint segment) gets its own tone toward lit / deep and 2-4 thin grain strokes that fade by screen width; both are off at uPaint = 0; the broad grain bands stay only on non-plank wood (critic round 3)", () => {
    const out = injectFragment(FRAG);
    const planks = out.slice(out.indexOf("#ifdef CEL_PLANKS"));
    expect(planks).toContain("vec2 celBoard = vec2(celRow, floor((vCelWorld.x + celOff) / uPlank.z));");
    expect(planks).toContain("(celTone > 0.0 ? uLit : uDeep) * diffuseColor.rgb, abs(celTone) * " + PLANK_BOARD.tone.toFixed(2) + " * uPaint");
    expect(planks).toContain("2.0 + floor(paintHash(celBoard + 9.1) * 3.0)"); // 2-4 条
    // 按屏幕宽度淡出：用给板缝算的解析像素足迹 celPz（z 方向每像素多少米，由 PAINT_PIXEL_ANGLE 和视线算出），不用屏幕导数
    expect(planks).toContain(`smoothstep(0.8, 1.8, ${PLANK_BOARD.widthM.toFixed(3)} / max(celPz, 1e-5))`);
    expect(planks).toContain("float celPz = abs(celVgx.z) + abs(celVgy.z);");
    expect(planks).not.toContain("fwidth");
    // 每行端缝的偏移：paintHash（只用 fract 和乘加），不是 sin 哈希
    expect(planks).toContain("float celOff = paintHash(vec2(celRow, 61.7)) * uPlank.z;");
    expect(planks).toContain("celStroke * " + PLANK_BOARD.amount.toFixed(2) + " * uPaint");
    expect(out).toContain("#if defined(CEL_WOOD) && !defined(CEL_PLANKS)"); // 旧的宽木纹只留给非地板木头
    expect(PLANK_BOARD.tone).toBeGreaterThanOrEqual(0.12);
    expect(PLANK_BOARD.halfMax).toBeLessThan(0.2);
  });
  it("the program cache key was bumped for the injected source (cel-v23: the CEL_BAND_K scale of the tabletop variant)", () => {
    expect(celMaterial("wall").customProgramCacheKey()).toBe("cel-v23");
  });
  it("tabletop (M2b): woodTable gets the counter's shader with its own board rows from the layout (origin = the tables' z0, row width = depth / 5), compiled in as constants, and no end joints; the counter's own numbers are unchanged", () => {
    const t = celFor("woodTable");
    expect(t).toBe(celMaterial("woodTable", "tabletop"));
    const d = t.defines as Record<string, string>;
    for (const k of ["CEL_PLANKS", "CEL_FSOFT", "CEL_BOARD_UP", "CEL_NO_JOINT", "CEL_EDGE_C", "CEL_VINE_COUNT"]) expect(d, k).toHaveProperty(k);
    const row = BOARDS.tableTop.depth / BOARDS.tableTop.rows;
    expect(row).toBeCloseTo(0.22, 9);
    expect(BOARD_TOPS.tabletop).toEqual({ z0: BOARDS.tableTop.z0, row, joint: 0 });
    expect(d.CEL_PLANK_V).toBe(`vec4(${row.toFixed(6)}, ${COUNTER_BOARD.seam.line.toFixed(6)}, 0.000000, ${COUNTER_BOARD.seam.darken.toFixed(6)})`);
    expect(d.CEL_BOARD_O).toBe(`vec2(${BOARDS.tableTop.z0.toFixed(6)}, 0.000000)`);
    expect(BOARDS.tableTop.z0).toBe(LAYOUT.obstacles.find((o) => o.id === "table-a")!.rect.z0);
    // M2b 第 1 轮：逐板深浅、笔触、木纹带是台面的 TABLE_BOARD.k 倍（桌面又暗又花），纸纹相同；台面自己的常量不变、也没有 CEL_BAND_K
    const c = celFor("woodCounter").defines as Record<string, string>;
    expect(TABLE_BOARD).toEqual({ k: 0.6, wash: 1.2 });
    expect(t.userData.cel.uniforms.uWashK.value).toBe(TABLE_BOARD.wash);
    expect(celFor("woodCounter").userData.cel.uniforms.uWashK.value).toBe(COUNTER_BOARD.wash);
    expect(c.CEL_BOARD_K).toBe(`vec3(${COUNTER_BOARD.toneK.toFixed(6)}, ${COUNTER_BOARD.strokeK.toFixed(6)}, ${COUNTER_BOARD.grain.toFixed(6)})`);
    expect(d.CEL_BOARD_K).toBe(`vec3(${(COUNTER_BOARD.toneK * TABLE_BOARD.k).toFixed(6)}, ${(COUNTER_BOARD.strokeK * TABLE_BOARD.k).toFixed(6)}, ${COUNTER_BOARD.grain.toFixed(6)})`);
    expect(d.CEL_BAND_K).toBe(TABLE_BOARD.k.toFixed(6));
    expect(c).not.toHaveProperty("CEL_BAND_K");
    expect(c).not.toHaveProperty("CEL_NO_JOINT");
    expect(c.CEL_PLANK_V).toBe(`vec4(${(BOARDS.counterTop.depth / COUNTER_BOARD.boards).toFixed(6)}, ${COUNTER_BOARD.seam.line.toFixed(6)}, ${COUNTER_BOARD.joint.toFixed(6)}, ${COUNTER_BOARD.seam.darken.toFixed(6)})`);
    expect(c.CEL_BOARD_O).toBe(`vec2(${BOARDS.counterTop.z0.toFixed(6)}, 0.000000)`);
    // 没有端缝：一行就是一块板
    const out = injectFragment(FRAG);
    expect(out).toContain("#ifdef CEL_NO_JOINT\n\tvec2 celBoard = vec2(celRow, 0.0);\n\t#else");
    expect(out).toMatch(/#ifdef CEL_NO_JOINT\n[^#]*float celOff = 0\.0;\n\tfloat celJoint = 0\.0;\n\t#else/);
  });
  it("tabletop at ?ref=1 (uPaint = 0) falls back to the flat three bands of woodTable: the uniforms are the slot's colours, and every board term (tone, grain band, strokes, seams, paper grain) is gated by uPaint", () => {
    const u = celFor("woodTable").userData.cel.uniforms;
    expect(u.uLit.value.getHex(THREE.SRGBColorSpace)).toBe(SLOTS.woodTable.lit);
    expect(u.uShade.value.getHex(THREE.SRGBColorSpace)).toBe(SLOTS.woodTable.shade);
    expect(u.uDeep.value.getHex(THREE.SRGBColorSpace)).toBe(SLOTS.woodTable.deep);
    expect(u.uEdge.value.getHex(THREE.SRGBColorSpace)).toBe(PENUMBRA.woodTable);
    const out = injectFragment(FRAG);
    const planks = out.slice(out.indexOf("#ifdef CEL_PLANKS\n\t// celZ"), out.indexOf("#ifdef CEL_VBOARDS\n\t// 竖向板"));
    expect(planks.length).toBeGreaterThan(2000);
    const mixes = planks.split("\n").filter((l) => /^\s*celCol = /.test(l));
    expect(mixes).toHaveLength(3); // 逐板色调、木纹带、笔触
    for (const l of mixes) expect(l, l).toMatch(/^\s*celCol = mix\(celCol, .* \* uPaint\);$/);
    // 其余（缝、木纹带的标量部分、纸纹）都只进 celMod，最后一行整体乘 uPaint
    expect(planks).not.toContain("outgoingLight");
    expect(out).toContain("outgoingLight = celCol * (1.0 + celMod * uPaint);");
  });
  it("separates the shadow fraction from N·L: shadow edge = smoothstep(0.15, 0.85, key / N·L), terminator = smoothstep(0.02, 0.12, N·L), never a threshold on the product", () => {
    const out = injectFragment(FRAG);
    expect(out).toContain("float celNL = clamp(dot(normal, directionalLights[0].direction), 0.0, 1.0);");
    expect(out).toContain("float celShadow = celKey / max(celNL, 1e-3);");
    expect(out).toContain("float celSun = smoothstep(0.15, 0.85, celShadow) * smoothstep(0.02, 0.12, celNL);");
    // 受光权重不再对 key 本身取阈值（#else 分支是没有平行光时的退路）
    expect(out.slice(0, out.indexOf("#else"))).not.toContain("smoothstep(uCelAt");
  });
  it("wood grain is stretched along the wood at least 8:1 and is half as strong on lit surfaces (the terrace deck read as 30-60 px cloud stains)", () => {
    expect(WOOD_GRAIN.across / WOOD_GRAIN.along).toBeGreaterThanOrEqual(8);
    expect(WOOD_GRAIN.litScale).toBe(0.5);
    const out = injectFragment(FRAG);
    expect(out).toContain("paintNoise(vec2(celQ.x * 0.50, celQ.y * 22.0))");
    expect(out).toContain("* uPaintAmt.z * mix(1.0, 0.50, celSun);");
  });
  it("plaster (wall, ceiling) gets 20 % less wash through a per-material uniform; every other slot keeps 1", () => {
    expect(PLASTER_WASH_CUT).toBeCloseTo(0.2, 9);
    expect([...PLASTER_SLOTS].sort()).toEqual(["ceiling", "wall"]);
    for (const s of ["wall", "ceiling"] as const) expect(celMaterial(s).userData.cel.uniforms.uWashK.value).toBeCloseTo(0.8, 9);
    for (const s of ["floor", "woodHoney", "fabricCream", "deck"] as const) expect(celMaterial(s).userData.cel.uniforms.uWashK.value).toBe(1);
    // M3：皮肤和腮红的晕染减 60 %（光头上全幅的晕染读成一块污渍）；小人的衣服、头发照常
    expect([...SKIN_SLOTS].sort()).toEqual(["blush", "skin"]);
    for (const s of ["skin", "blush"] as const) expect(celMaterial(s).userData.cel.uniforms.uWashK.value).toBeCloseTo(1 - SKIN_WASH_CUT, 9);
    for (const s of ["clothCream", "clothMist", "hairBrown"] as const) expect(celMaterial(s).userData.cel.uniforms.uWashK.value).toBe(1);
    const out = injectFragment(FRAG);
    expect(out).toContain("float celMod = paintWashM(celQ, paintMpp(vCelWorld, celN)) * uPaintAmt.x * uWashK;");
    expect(out).toContain("uniform float uWashK;");
  });
  it("board variants: woodCounter = planks on up-facing faces only, woodPanel = vertical boards on a world grid (uniforms), woodWainscot = vertical boards from the geometry attribute; others unchanged", () => {
    const c = celFor("woodCounter");
    expect(c.defines).toHaveProperty("CEL_PLANKS");
    expect(c.defines).toHaveProperty("CEL_BOARD_UP");
    expect(celFor("woodPanel").defines).toHaveProperty("CEL_VBOARDS");
    expect(celFor("woodPanel").defines).not.toHaveProperty("CEL_VB_ATTR");
    expect(celFor("woodWainscot").defines).toHaveProperty("CEL_VB_ATTR");
    expect(celFor("woodHoney").defines).not.toHaveProperty("CEL_VBOARDS");
    expect(celFor("woodHoney").defines).not.toHaveProperty("CEL_PLANKS");
    // 地板 / 露台板的参数不变；台面的行宽 = 进深 / 3、行原点 = 台面 z0
    const f = celMaterial("floor", "planks").userData.cel.uniforms;
    expect(f.uBoardO.value.toArray()).toEqual([0, 0]);
    expect(f.uBoardK.value.toArray()).toEqual([1, 1, 1]);
    expect(f.uPlank.value.x).toBeCloseTo(0.18, 9);
    const u = c.userData.cel.uniforms;
    expect(u.uPlank.value.x).toBeCloseTo(BOARDS.counterTop.depth / COUNTER_BOARD.boards, 9);
    expect(u.uBoardO.value.x).toBe(BOARDS.counterTop.z0);
    expect(celFor("woodPanel").userData.cel.uniforms.uVB.value.toArray()).toEqual([1, BOARDS.counterPanel.x0, BOARDS.counterPanel.pitch, 0]);
    expect(COUNTER_BOARD.boards).toBe(3);
    expect(COUNTER_BOARD.toneK).toBeLessThanOrEqual(1);
  });
  it("board code: every tone / stroke / grain term of the new variants is gated by uPaint; the counter and the vertical boards use the analytic pixel footprint, not screen derivatives; the wide wood grain is off on vertical boards", () => {
    const out = injectFragment(FRAG);
    const vb = out.slice(out.indexOf("#ifdef CEL_VBOARDS"), out.indexOf("celMod += paintGrain(gl_FragCoord.xy) * uPaintAmt.y * 0.5"));
    expect(vb).toContain("abs(celVT) * " + VBOARD.tone.toFixed(2) + " * uPaint");
    expect(vb).toContain("celVS * " + VBOARD.stroke.toFixed(2) + " * uPaint");
    expect(vb).toContain("* uPaint; // deep");
    expect(vb).toContain("paintMpp(vCelWorld, celN)");
    expect(vb).not.toMatch(/\b(dFdx|dFdy|fwidth)\s*\(/);
    expect(vb).toContain("1.0 + floor(paintHash(celBd + 9.1) * 3.0)"); // 1-3 strokes per board
    expect(out).toContain("#if defined(CEL_WOOD) && !defined(CEL_PLANKS) && !defined(CEL_VBOARDS)");
    const up = out.slice(out.indexOf("#ifdef CEL_BOARD_UP\n\t// 台面的板"), out.indexOf("celMod -= uPlank.w"));
    expect(up).not.toMatch(/\b(dFdx|dFdy)\s*\(/);
    expect(up).toContain("* uPaint);"); // 台面的混合同样被 uPaint 门住
    expect(out).toContain("celMod += paintGrain(gl_FragCoord.xy) * uPaintAmt.y * uBoardK.z;");
    // 台面：只画朝上的面（前脸 / 倒角上的缝会闪）
    expect(out).toContain("celBU = smoothstep(0.55, 0.85, celA.y);");
    expect(out).toContain("float celSeam = celLineCov(celZ, uPlank.x, uPlank.y, celPz) * celBU;");
  });
  it("back panel board tone (round 5): a golden-ratio scalar per board (neighbours always differ by 0.76 or 1.24 of the unit), gated by uPaint; the wainscot keeps the hash + lit / deep mix", () => {
    const out = injectFragment(FRAG);
    const vb = out.slice(out.indexOf("#ifdef CEL_VBOARDS"), out.indexOf("celMod += paintGrain(gl_FragCoord.xy) * uPaintAmt.y * 0.5"));
    const elseAt = vb.indexOf("#else\n\t// 柜台背板");
    const back = vb.slice(elseAt, vb.indexOf("#endif", elseAt));
    expect(back).toContain("fract(celBI * " + VBOARD_BACK.golden.toFixed(6));
    expect(back).toContain("* " + VBOARD_BACK.amp.toFixed(2) + " * uPaint");
    expect(back).not.toContain("mix(celCol");
    expect(vb).toContain("#ifdef CEL_VB_ATTR\n\tfloat celVT = (paintHash(celBd + 3.7) - 0.5) * 2.0;"); // 墙裙：原来的哈希
    // 相邻两板（k, k + 1）的 vt 之差恒为 1.236 或 −0.764（黄金比例序列），不会碰巧一样：逐对核对 60 块板
    const vt = (k: number) => ((k * VBOARD_BACK.golden + 0.31) % 1) * 2 - 1;
    for (let k = 0; k < 60; k++) expect(Math.abs(vt(k + 1) - vt(k)), `board ${k}`).toBeGreaterThan(0.7);
    expect(VBOARD_BACK.amp).toBeGreaterThanOrEqual(0.2); // 旧的只有约 ±0.03（相邻板 102–106）
  });
  it("counter grain (round 5): finer fibres at 1.1 / 0.5, lines wander sideways across the board (strokes, band and both fibres share the offset), noise zero point moved up; all still gated by uPaint", () => {
    expect(COUNTER_BOARD.fibre.amp).toBeCloseTo(1.1, 6);
    expect(COUNTER_BOARD.fibre2.amp).toBeCloseTo(0.5, 6);
    expect(COUNTER_BOARD.wander).toBeGreaterThanOrEqual(0.003);
    expect(COUNTER_BOARD.wander).toBeLessThanOrEqual(0.006);
    const out = injectFragment(FRAG);
    const up = out.slice(out.indexOf("#ifdef CEL_BOARD_UP\n\t// 木纹线的横向漂移"), out.indexOf("celMod -= uPlank.w"));
    expect(up).toContain("float celCy = celZ + celWy;"); // 本地坐标，不是世界 z（帧哈希稳定）
    expect(up).toContain("float celWy = clamp(");
    expect(up).not.toContain("celQ.y *"); // 噪声坐标不用世界 z（×300 放大浮点误差，帧哈希会翻）
    expect(COUNTER_BOARD.bias).toBeGreaterThan(0.3);
    expect(up).toContain("celV += celWy / uPlank.x;");
    expect(up).toContain("celCy * " + COUNTER_BOARD.fibre.across.toFixed(1));
    expect(up).toContain("celCy * " + COUNTER_BOARD.fibre2.across.toFixed(1));
    expect(up).toContain("celCy * " + WOOD_GRAIN.across.toFixed(1));
    expect(up).not.toMatch(/(dFdx|dFdy)\s*\(/);
    expect(up).toContain("* uPaint);");
  });
  it("seams (round 5): board and end joints are drawn by analytic pixel coverage (box convolution, strength = covered fraction below 1 px, gone below 0.25 px), no screen derivatives, still gated by uPaint and the distance fade", () => {
    const out = injectFragment(FRAG);
    expect(out).toContain("float celLineCov(float s, float period, float lw, float P)");
    expect(out).toContain("float celJoint = celLineCov(vCelWorld.x + celOff, uPlank.z, uPlank.y, celPx) * celBU;");
    expect(out).toContain(`smoothstep(${SEAM_AA.fadeLo.toFixed(2)}, ${SEAM_AA.fadeHi.toFixed(2)}, lw / P)`);
    expect(out).toContain("celMod -= uPlank.w * max(celSeam, celJoint) * celNear;");
    expect(out).not.toMatch(/step\(fract\(celZ/); // 旧的 step() 版本
    const cov = out.slice(out.indexOf("float celLineCov"), out.indexOf("}", out.indexOf("float celLineCov")));
    expect(cov).not.toMatch(/(dFdx|dFdy|fwidth)\s*\(/);
    const px = out.slice(out.indexOf("vec3 celVv"), out.indexOf("float celSeam"));
    expect(px).not.toMatch(/(dFdx|dFdy|fwidth)\s*\(/);
    expect(px).toContain("viewMatrix[0][0]"); // 相机的 right / up 来自 viewMatrix，不是屏幕导数
    expect(SEAM_AA.fadeLo).toBeLessThan(SEAM_AA.fadeHi);
    expect(SEAM_AA.fadeHi).toBeLessThanOrEqual(0.4);
    // 覆盖率的数学（和 GLSL 同一个式子）：窄线的峰值 = 宽 / 像素，宽线 = 1，处处光滑
    const cov1 = (t: number, lw: number, P: number) => Math.max(Math.min(t + P / 2, lw / 2) - Math.max(t - P / 2, -lw / 2), 0) / P;
    expect(cov1(0, 0.014, 0.0035)).toBeCloseTo(1, 9); // 线宽 4 px：中心满
    expect(cov1(0, 0.014, 0.028)).toBeCloseTo(0.5, 9); // 线宽 0.5 px：一半
    let worst = 0;
    for (let i = 0; i < 400; i++) worst = Math.max(worst, Math.abs(cov1(i * 1e-4, 0.014, 0.028) - cov1((i + 1) * 1e-4, 0.014, 0.028)));
    expect(worst, "no jumps between neighbouring sample positions").toBeLessThan(0.02);
  });
  it("the vertex shader carries the wainscot board attribute only under CEL_VB_ATTR", () => {
    const out = injectVertex(VERT);
    expect(out).toContain("#ifdef CEL_VB_ATTR\nattribute vec4 aBoard;");
    expect(out).toContain("vCelBoard = aBoard;");
  });
  it("sheer shadow: a wide Vogel disk of SHEER_SOFT.taps unrolled samples replaces the hard PCF fraction (CEL_SHEER only), with a low-frequency wobble gated by uPaint; no screen derivatives", () => {
    const out = injectFragment(FRAG);
    expect(out).toContain("float celSoftShadow(sampler2DShadow sm");
    expect(out.match(/vogelDiskSample\(\d+, 16, phi\)/g)).toHaveLength(SHEER_SOFT.taps);
    expect(out).not.toMatch(/for \(int i = 0; i < 16/);
    expect(out).toContain("celShadow = celSoftShadow(directionalShadowMap[0]");
    expect(out).toMatch(/\* 0\.60 \* uPaint;/);
    expect(out.indexOf("celSoftShadow(directionalShadowMap")).toBeGreaterThan(out.indexOf("float celShadow = celKey"));
    expect(out.indexOf("celSoftShadow(directionalShadowMap")).toBeLessThan(out.indexOf("float celSun"));
    expect(SHEER_SOFT.taps).toBeGreaterThanOrEqual(12);
    expect(SHEER_SOFT.radius).toBeGreaterThanOrEqual(8); // 阴影像素 6.4 mm：半径 ≥ 5 cm → 边缘渐变 ≥ 8 cm
    const soft = out.slice(out.indexOf("float celSoftShadow"), out.indexOf("float celSoftShadow") + 1200);
    expect(soft).not.toMatch(/\b(dFdx|dFdy|fwidth)\s*\(/);
  });
  it("frame-hash determinism on the real GPU: the sheer shadow rotates its disk with paintHash(floor(gl_FragCoord)) (three's interleavedGradientNoise flipped single pixels by one level every few frames) and fetches with textureLod; the counter / back-panel board parameters are compiled in as constants, not uniforms (uniform-driven they flipped too); the wainscot's varying is not flat", () => {
    const out = injectFragment(FRAG);
    const soft = out.slice(out.indexOf("float celSoftShadow"), out.indexOf("float celSoftShadow") + 1500).replace(/\/\/.*$/gm, ""); // 注释里可以提到旧做法
    expect(soft).toContain("paintHash(floor(gl_FragCoord.xy)) * PI2");
    expect(soft).not.toContain("interleavedGradientNoise");
    expect(soft).toContain("textureLod(sm");
    expect(soft).not.toMatch(/texture\(sm/);
    const counter = celFor("woodCounter").defines as Record<string, string>;
    expect(Object.keys(counter)).toEqual(expect.arrayContaining(["CEL_PLANK_V", "CEL_BOARD_O", "CEL_BOARD_K"]));
    expect(counter.CEL_PLANK_V).toMatch(/^vec4\(/);
    expect(counter.CEL_BOARD_K).toMatch(/^vec3\(/);
    expect((celFor("woodPanel").defines as Record<string, string>).CEL_VB_V).toBe(`vec4(1.000000, ${BOARDS.counterPanel.x0.toFixed(6)}, ${BOARDS.counterPanel.pitch.toFixed(6)}, 0.000000)`);
    expect(out).toContain("const vec4 uVB = CEL_VB_V;");
    expect(out).not.toContain("flat varying");
    expect(injectVertex(VERT)).not.toContain("flat varying");
  });
  it("sheer broad light and shade: soft glows toward the slot's lit band and soft patches toward the fold colour, both gated by uPaint, applied before the fold mix; the glow patches stay soft", () => {
    const out = injectFragment(FRAG);
    expect(out).toMatch(/float celGlow = smoothstep\(0\.50, 0\.76, [^;]*\) \* 1\.00 \* uPaint;/);
    expect(out).toContain("celCol = mix(celCol, uLit * diffuseColor.rgb, celGlow);");
    expect(out.indexOf("celCol = mix(celCol, uLit * diffuseColor.rgb, celGlow);")).toBeLessThan(out.indexOf("celCol = mix(celCol, celFoldCol, max(celFold, celBroad));"));
    expect(out).toMatch(/celBroad = smoothstep\(0\.50, 0\.70,/);
    expect(SHEER_FOLD.glow).toBeGreaterThan(0);
    // 第 5 轮：宽暗斑在亮度上最多比周围暗 15 级（原来 0.82 → 22–30 级，读成茶渍），竖向拉伸 3:1
    const lin = (hex: number) => new THREE.Color().setHex(hex, THREE.SRGBColorSpace);
    const lumaAfter = (k: number) => {
      const a = lin(SLOTS.fabricSheer.shade);
      const b = lin(SLOTS.fabricSheerFold.shade);
      const m = a.clone().lerp(b, k);
      const l = (c: THREE.Color) => { const x = c.getHex(THREE.SRGBColorSpace); return 0.2126 * (x >> 16 & 255) + 0.7152 * (x >> 8 & 255) + 0.0722 * (x & 255); };
      return l(a) - l(m);
    };
    expect(lumaAfter(SHEER_FOLD.broad)).toBeLessThanOrEqual(15);
    expect(lumaAfter(0.82), "the old strength would fail the bound").toBeGreaterThan(15);
    expect(SHEER_FOLD.broadDark).toBe(0);
    expect(SHEER_FOLD.stretch).toBeGreaterThanOrEqual(3);
    expect(out).toContain(`vec2(3.2, ${(3.2 / SHEER_FOLD.stretch).toFixed(3)})`);
  });
  it("the shared noise hash has no sin() (large arguments gave hard straight edges on the GPU) and the shared GLSL has no screen-space derivatives (the wash fade uses the analytic paintMpp)", () => {
    expect(PAINT_GLSL).not.toMatch(/\bsin\s*\(/);
    expect(PAINT_GLSL).toContain("float paintWashM(vec2 q, float mpp)");
    expect(PAINT_GLSL).toContain("float paintMpp(vec3 world, vec3 n)");
    expect(PAINT_GLSL).not.toMatch(/\b(dFdx|dFdy|fwidth)\s*\(/);
  });
});

describe("acceptance round 6: window glow, wall light, floor soft shadow, sheer panel", () => {
  const out = injectFragment(FRAG);
  const lumaOf = (hex: number) => 0.2126 * ((hex >> 16) & 255) + 0.7152 * ((hex >> 8) & 255) + 0.0722 * (hex & 255);

  it("window glow: only plaster slots (wall, ceiling) and the sheer cloth define CEL_GLOW; the mix is 35-50 % toward lit within 0.6 m and gone beyond 3 m, gated by uPaint", () => {
    expect(celMaterial("wall").defines).toHaveProperty("CEL_GLOW");
    expect(celMaterial("ceiling").defines).toHaveProperty("CEL_GLOW");
    expect(celMaterial("fabricSheer", "sheer").defines).toHaveProperty("CEL_GLOW");
    for (const slot of ["floor", "woodHoney", "brass", "leaf", "ceramic"] as const) expect(celFor(slot).defines ?? {}, slot).not.toHaveProperty("CEL_GLOW");
    expect(WINDOW_GLOW.k).toBeGreaterThanOrEqual(0.35);
    expect(WINDOW_GLOW.k).toBeLessThanOrEqual(0.5);
    expect(WINDOW_GLOW.near).toBeLessThanOrEqual(0.6);
    expect(WINDOW_GLOW.far).toBeLessThanOrEqual(3.0);
    expect(out).toContain("float celGlowDist(vec3 p, vec3 n, float slack)");
    expect(out).toMatch(/celCol = mix\(celCol, uLit \* diffuseColor\.rgb, 0\.50 \* \(1\.0 - smoothstep\(0\.60, 3\.00, celGlowDist\(vCelWorld, celN, 0\.0\)\)\) \* uPaint\);/);
  });
  it("the opening table is compiled from LAYOUT as GLSL constants (not uniforms, not a vertex attribute): 7 windows, 3 rows (one per wall with windows), no doors, rooms from the layout; every window belongs to at least one room", () => {
    const t = glowTable();
    const windows = LAYOUT.walls.filter((w) => (w.finish ?? "plaster") === "plaster").flatMap((w) => w.openings.filter((o) => o.kind === "window"));
    expect(t.wins).toHaveLength(windows.length);
    expect(t.wins).toHaveLength(7);
    expect(t.rows).toHaveLength(3);
    expect(t.rooms).toHaveLength(LAYOUT.rooms.length);
    for (const w of [...t.wins, ...t.rows]) expect(w.mask).toBeGreaterThan(0);
    // 自习室南窗只属于自习室（南侧是室外）
    const lib = LAYOUT.rooms.findIndex((r) => r.id === "library");
    const libS = t.wins.filter((w) => !w.zAxis && Math.abs(w.at - 10) < 1e-9);
    expect(libS).toHaveLength(4);
    for (const w of libS) expect(w.mask).toBe(1 << lib);
    // 一排窗的外包覆盖其中每扇窗
    const row = t.rows.find((r) => !r.zAxis && Math.abs(r.at - 10) < 1e-9)!;
    for (const w of libS) expect(Math.abs(w.along - row.along) + w.hu).toBeLessThanOrEqual(row.hu + 1e-9);
    expect(out).toContain("const vec4 CEL_ROWA[CEL_ROW_N]");
    expect(out).not.toMatch(/uniform [^;]*CEL_(ROW|WIN|ROOM)/);
  });
  it("wall light: the sun direction is flipped per axis toward the surface, the ray goes to a same-room window row and reads the shadow map there; gated by uPaint, five fixed taps, no screen derivatives", () => {
    expect(out).toContain("vec2 celWallLight(");
    expect(out).toContain("uniform mat4 directionalShadowMatrix[NUM_DIR_LIGHT_SHADOWS];");
    expect(out).toMatch(/celWL\.x \* celWC \* 0\.85 \* \(1\.0 - smoothstep\(1\.50, 6\.00, celWL\.y\)\) \* uPaint, 0\.0, 1\.0\)\);/);
    expect(out.match(/s \+= textureLod\(sm, vec3\(celSnap\(coord\.xy \+ vogelDiskSample\(\d, 5, 0\.0\) \* r, size\), coord\.z\), 0\.0\);/g)).toHaveLength(WALL_LIGHT.taps);
    // 取样点吸附到阴影像素中心（最近邻）：取样坐标的末位抖动不再改变硬件双线性的 8 位权重（帧哈希确定性）
    expect(out).toContain("vec2 celSnap(vec2 uv, vec2 size) { return distance(cameraPosition, vCelWorld) > 1.5 ? (floor(uv * size) + 0.5) / size : uv; }");
    expect(SNAP_NEAR).toBe(1.5);
    expect(WALL_LIGHT.k).toBeLessThanOrEqual(1);
    expect(out.slice(out.indexOf("vec2 celWallLight("), out.indexOf("#define CEL_FSOFT_SHADOW"))).not.toMatch(/\b(dFdx|dFdy|fwidth)\s*\(/);
  });
  it("wall light edges (round 6 re-review): the spot's rim falls off with the same soft kernel as the shadow (no 1 px bright line where the walked ray lands on the opening's edge), the mix factor is clamped so the light can never push past the slot's lit colour, and the ceiling strip along the wall junction gets no spot", () => {
    const fn = out.slice(out.indexOf("vec2 celWallLight("), out.indexOf("#define CEL_FSOFT_SHADOW"));
    // 洞口矩形不再是硬 step：落点在矩形里的深度 m，光斑按 smoothstep(rk, 2rk, m) 淡出，rk = 取样核的世界半径
    expect(fn).not.toMatch(/abs\(along - A\.x\) < A\.z/);
    expect(fn).toContain("float m = min(A.z - abs(along - A.x), A.w - abs(hit.y - A.y));");
    expect(fn).toContain("float cover = smoothstep(rk, 2.0 * rk, mBest);");
    expect(fn).toContain("return vec2(cover * s / 5.0, tBest);");
    expect(fn).toMatch(/float rk = \(2\.00 \+ 1\.20 \* tBest\) \* 0\.0064 \* 1\.40;/);
    // 核半径与取样半径是同一个式子（radius0 + radiusPerM × 路径长 个阴影像素），阴影像素约 6.4 mm，落点平面相对光线的倾斜系数 1.4（南墙 / 东墙与阳光夹角约 40°）
    expect(WALL_LIGHT.texel).toBeGreaterThanOrEqual(0.006);
    expect(WALL_LIGHT.texel).toBeLessThanOrEqual(0.0068);
    expect(WALL_LIGHT.tilt).toBeGreaterThanOrEqual(1.2);
    expect((WALL_LIGHT.radius0 + WALL_LIGHT.radiusPerM * WALL_LIGHT.far) * WALL_LIGHT.texel * WALL_LIGHT.tilt).toBeLessThan(0.1); // 最远处的软边也不到 10 cm
    // 夹在 [0, 1]：墙上的光只把颜色混向本槽位的 lit，不会更亮（k ≤ 1 再加这一道夹）
    expect(out).toMatch(/celCol = mix\(celCol, uLit \* diffuseColor\.rgb, clamp\(step\(0\.0, celWL\.y\) \* celWL\.x/);
    expect(WALL_LIGHT.k).toBeLessThanOrEqual(1);
    // 天花板与墙交界的细条（含斜切，法线约 (−0.5, −0.9, 0)）：墙面内皮往里 cornerLo..cornerHi 不画光斑，只对朝下的面
    expect(out).toContain("float celCorner = 1.0;");
    expect(out).toContain("if (celN.y < -0.3) {");
    expect(out).toContain("float celWC = celCorner * smoothstep(");
    expect(WALL_LIGHT.cornerLo).toBeGreaterThanOrEqual(0.03);
    expect(WALL_LIGHT.cornerHi).toBeLessThanOrEqual(0.3);
    expect(WALL_LIGHT.cornerHi).toBeGreaterThan(WALL_LIGHT.cornerLo);
  });
  it("floor soft shadow: planks and counter (and only they) define CEL_FSOFT; per-fragment taps stay at or under 16 (three's own getShadow 5 + small + wide); fixed disk (no per-pixel rotation); the hole pattern, fringe spots and warm edge are all gated by uPaint", () => {
    for (const m of [celMaterial("floor", "planks"), celMaterial("deck", "planks"), celMaterial("woodCounter", "counter"), celMaterial("woodTable", "tabletop")]) expect(m.defines, m.name).toHaveProperty("CEL_FSOFT");
    for (const m of [celMaterial("floor"), celMaterial("woodHoney", "wood"), celMaterial("woodPanel", "vboards"), celMaterial("fabricSheer", "sheer")]) expect(m.defines ?? {}, m.name).not.toHaveProperty("CEL_FSOFT");
    expect(5 + FLOOR_SOFT.small.taps + FLOOR_SOFT.wide.taps).toBeLessThanOrEqual(16);
    expect(out).toContain("vec2 celFloorShadow(");
    const start = out.indexOf("vec2 celFloorShadow(");
    const fn = out.slice(start, out.indexOf("}", out.indexOf("return vec2(s /", start)));
    expect(fn).toContain("float phi = 0.0;");
    expect(fn.match(/textureLod\(/g)).toHaveLength(FLOOR_SOFT.small.taps + FLOOR_SOFT.wide.taps);
    expect(fn.match(/celSnapIf\(/g)).toHaveLength(FLOOR_SOFT.small.taps + FLOOR_SOFT.wide.taps);
    expect(out).toMatch(/celShadow = mix\(celShadow, 1\.0, smoothstep\([^;]*celHole \* celVine \* uPaint\);/);
    expect(out).toMatch(/celShadow = min\(celShadow, 1\.0 - celSpot \* celFringe \* celVine \* 0\.90 \* uPaint\);/);
    expect(out).toMatch(/celCol = mix\(celCol, uEdge \* diffuseColor\.rgb, 4\.0 \* celSs \* \(1\.0 - celSs\) \* 0\.90 \* smoothstep\(0\.02, 0\.12, celNL\) \* uPaint\);/);
    // 圆盘半径：小核约 2 cm、宽核约 15 cm（阴影像素 6.4 mm）
    expect(FLOOR_SOFT.small.radius * 0.0064).toBeGreaterThanOrEqual(0.015);
    expect(FLOOR_SOFT.small.radius * 0.0064).toBeLessThanOrEqual(0.03);
    expect(FLOOR_SOFT.wide.radius * 0.0064).toBeGreaterThanOrEqual(0.13);
    expect(FLOOR_SOFT.wide.radius * 0.0064).toBeLessThanOrEqual(0.17);
  });
  it("leaf break-up belongs to vines only: the holes and the fringe spots are multiplied by the vine mask (ray from the fragment along the sun through the vine volumes), nothing else switches them on", () => {
    // 遮罩来自沿阳光的射线 – 盒求交，对每个藤体积盒取最大弦长，按 smoothstep(0, fade, 弦长) 淡入
    expect(out).toContain("float celVineMask(vec3 p)");
    expect(out).toContain(`smoothstep(0.0, ${VINE_MASK.fade.toFixed(3)}, tout - tin)`);
    expect(VINE_MASK.fade).toBeGreaterThanOrEqual(0.08);
    expect(VINE_MASK.fade).toBeLessThanOrEqual(0.12);
    expect(out).toContain("celVine = celVineMask(vCelWorld);");
    // 洞和碎斑两处都乘遮罩；整段里 celVine 只出现 6 次：声明、赋值（连 celVineMask 算两次）、吸附开关、洞、碎斑（没有别的路径把它们打开）
    const body = out.slice(out.indexOf("float celWide = 1.0;"), out.indexOf("float celSun = smoothstep(0.04"));
    expect(body.match(/celVine/g)!.length).toBe(6);
    expect(body).toMatch(/\* celHole \* celVine \* uPaint\)/);
    expect(body).toMatch(/celSpot \* celFringe \* celVine \*/);
    // 没有遮罩 = 只剩软边和暖半影：遮罩为 0 时洞退化成恒等（mix(s, 1, 0)），碎斑退化成 min(s, 1)
    expect(body).toContain("celShadow = mix(celShadow, 1.0, smoothstep(");
    expect(out.slice(out.indexOf("float celVineMask"), out.indexOf("#ifdef CEL_SHEER\nuniform vec3 uFoldLit"))).not.toMatch(/\b(dFdx|dFdy|fwidth)\s*\(/);
  });
  it("the vine volumes and the sun direction are compiled into the floor / deck / counter programs as GLSL constants (not uniforms), straight from the layout and sunDir()", () => {
    const vols = vineVolumes(LAYOUT, VINE_MASK.margin);
    expect(vols).toHaveLength(4);
    const nums = (str: string) => [...str.matchAll(/-?\d+\.\d+/g)].map((x) => Number(x[0]));
    for (const m of [celMaterial("floor", "planks"), celMaterial("deck", "planks"), celMaterial("woodCounter", "counter"), celMaterial("woodTable", "tabletop")]) {
      const d = m.defines as Record<string, string>;
      expect(d.CEL_VINE_COUNT, m.name).toBe("4");
      const lo = nums(d.CEL_VINE_LOS!);
      const hi = nums(d.CEL_VINE_HIS!);
      expect(lo).toHaveLength(12);
      vols.forEach((b, i) => {
        expect(lo[i * 3]).toBeCloseTo(b.min.x, 5);
        expect(lo[i * 3 + 1]).toBeCloseTo(b.min.y, 5);
        expect(lo[i * 3 + 2]).toBeCloseTo(b.min.z, 5);
        expect(hi[i * 3]).toBeCloseTo(b.max.x, 5);
        expect(hi[i * 3 + 1]).toBeCloseTo(b.max.y, 5);
        expect(hi[i * 3 + 2]).toBeCloseTo(b.max.z, 5);
      });
      const sun = nums(d.CEL_SUN_WORLD!);
      expect(sun[0]).toBeCloseTo(sunDir().x, 5);
      expect(sun[1]).toBeCloseTo(sunDir().y, 5);
      expect(sun[2]).toBeCloseTo(sunDir().z, 5);
    }
    expect(out).not.toMatch(/uniform [^;]*CEL_VINE/);
    // 取样点吸附只在藤遮罩为正的地方：其余地方（客厅、露台）用双线性，近处和远处的边缘都没有台阶
    expect(out).toContain("vec2 celSnapIf(vec2 uv, vec2 size, bool snap) { return snap && distance(cameraPosition, vCelWorld) > 1.5");
    expect(out).toMatch(/vDirectionalShadowCoord\[0\], celVine > 0\.0\);/);
  });
  it("warm penumbra: each planks / counter slot carries its PENUMBRA colour in uEdge; floor reads about #eeb070, every channel at most 250, more saturated than the lit / shade midpoint and orange", () => {
    expect(celMaterial("floor", "planks").userData.cel.uniforms.uEdge.value.getHex(THREE.SRGBColorSpace)).toBe(PENUMBRA.floor);
    expect(celMaterial("woodCounter", "counter").userData.cel.uniforms.uEdge.value.getHex(THREE.SRGBColorSpace)).toBe(PENUMBRA.woodCounter);
    const ch = (h: number) => [(h >> 16) & 255, (h >> 8) & 255, h & 255] as const;
    const target = ch(0xeeb070);
    for (let i = 0; i < 3; i++) expect(Math.abs(ch(PENUMBRA.floor)[i]! - target[i]!)).toBeLessThanOrEqual(12);
    for (const [slot, e] of Object.entries(PENUMBRA) as Array<[keyof typeof PENUMBRA, number]>) {
      const [r, g, b] = ch(e);
      expect(Math.max(r, g, b), slot).toBeLessThanOrEqual(250);
      const sat = (x: readonly number[]) => (Math.max(...x) - Math.min(...x)) / Math.max(...x);
      const mid = ch(SLOTS[slot].lit).map((v, i) => (v + ch(SLOTS[slot].shade)[i]!) / 2);
      expect(sat([r, g, b]), slot + " saturation").toBeGreaterThan(sat(mid));
      expect(r, slot + " orange").toBeGreaterThan(g);
      expect(g, slot + " orange").toBeGreaterThan(b);
      expect(lumaOf(e), slot + " below lit").toBeLessThan(lumaOf(SLOTS[slot].lit) + 1);
      expect(lumaOf(e), slot + " above shade").toBeGreaterThan(lumaOf(SLOTS[slot].shade));
    }
  });
  it("sheer panel: left-right gradient (lift toward lit at the window side, fold colour toward the pier) and a deeper shadow, from the per-window distance; all gated by uPaint; the gradient is at least 20 luma between the lit band and the pier side", () => {
    expect(out).toMatch(/float celPd = smoothstep\(0\.0, 0\.45, celSheerDist\(vCelWorld, celNw, 0\.30\)\);/);
    expect(out).toContain("celCol = mix(celCol, uLit * diffuseColor.rgb, (1.0 - celPd) * 1.00 * uPaint);");
    expect(out).toContain("celCol = mix(celCol, celFoldCol, celPd * 0.50 * uPaint);");
    expect(out).toContain("celCol = mix(celCol, celFoldCol, (1.0 - celSun) * 0.30 * uPaint);");
    const lin = (hex: number) => new THREE.Color().setHex(hex, THREE.SRGBColorSpace);
    const l = (c: THREE.Color) => lumaOf(c.getHex(THREE.SRGBColorSpace));
    const lit = lin(SLOTS.fabricSheer.lit);
    const pier = lin(SLOTS.fabricSheer.shade).lerp(lin(SLOTS.fabricSheerFold.shade), SHEER_PANEL.panelK);
    expect(l(lit) - l(pier)).toBeGreaterThanOrEqual(20);
  });
});
