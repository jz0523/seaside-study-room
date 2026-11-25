import * as THREE from "three";
import { SLOTS, WOOD_SLOTS, type SlotName } from "./palette";

/**
 * 水彩绘本材质：颜色全部来自调色板，光只负责选带；在选出的颜色上再叠一层"水彩"。
 *
 * 选带：
 *   key = N·L × shadow（太阳是白色、强度 π，所以 Lambert 的 directDiffuse 恰好等于它）
 *   key > CEL_AT            → lit
 *   否则，法线·CEL_AMBIENT ≥ 0 → shade
 *   否则                      → deep
 * 第二次分带只看朝向、不看阴影贴图，所以阴影边缘的半影像素不会多渲染出一条中间色带。
 *
 * 水彩层（uPaint = 1 时）：
 *   晕染 —— 贴在表面上的低频明暗起伏（世界坐标噪声），同一面墙不再是一个值；
 *   纸纹 —— 贴在屏幕上的细颗粒（约 2–3 像素），像画纸；
 *   木纹 —— 仅 wood / planks 变体：顺着木头方向拉长的笔触。
 * 幅度由实测标定，见 PAINT 的注释（小块内标准差：灰泥 5–7，木头 9–13）。
 * 灯光参考场景里 setPaint(false)：颜色精确等于调色板，灯光门才能做逐通道比对。
 *
 * 这个材质完全无视半球光 / 环境光：输出被整个覆盖。想让室内更亮，改 palette.ts，不要加灯。
 * 不支持 InstancedMesh（vCelWorld 没乘 instanceMatrix）。带贴图时贴图值乘在选出的颜色上（贴图的 R 不能为 0）。
 */
export const CEL_AMBIENT = new THREE.Vector3(0.25, 0.75, 0.6).normalize();
/** key 超过它算受光。朝东的竖直面 N·L ≈ 0.31，必须低于它。 */
export const CEL_AT = 0.2;
/** 带边缘的半宽。 */
export const CEL_SOFT = 0.02;
/**
 * 水彩层的幅度：晕染、纸纹、木纹。单位是**线性光里的相对变化**（输出 = 选出的颜色 × (1 + 调制)），
 * 经过 sRGB 传递函数后到屏幕上只剩大约 1/2.2，所以数值要比直觉大得多。
 * 实测（tools/patch.mjs，library-overview，1280×720，24 像素方块的亮度标准差）：
 *   灰泥（天花板、窗间墙）5.2–6.6（目标 4–7）；背阴的 plain 地板 4.1–5.0（目标 4–7）；
 *   wood 变体的地板 8.7–12.6（目标 8–14）。参考图上最平的天空是 5–6，木头和水 13–40。
 * 纸纹是 3 像素的平滑噪声掺 2 像素的硬颗粒（放大看是斑驳的纸，不是电视雪花）；晕染有三个倍频，
 * 最细的一层约 15 cm，让 24 像素的小块里也有起伏。调制的上限被压在 0.97（线性）以内，防止受光面被推过 253。
 */
export const PAINT = { wash: 0.3, grain: 0.3, wood: 0.6 } as const;

export type CelVariant = "plain" | "wood" | "planks";
/** 木地板拼缝：板宽、缝宽、端缝间距（m）、缝的加深比例，以及缝从多远开始淡出、到多远消失（m）。 */
export const PLANKS = { width: 0.18, line: 0.012, joint: 1.6, darken: 0.16, fadeNear: 6, fadeFar: 16 } as const;

/** 所有水彩材质和天 / 海 / 沙着色器共用的开关与幅度（同一个 uniform 对象）。 */
export const PAINT_UNIFORMS = {
  uPaint: { value: 1 },
  uPaintAmt: { value: new THREE.Vector3(PAINT.wash, PAINT.grain, PAINT.wood) },
};
/** 开关水彩层。参考场景里关掉；也可用 ?paint=0 关掉来对比。 */
export function setPaint(on: boolean): void {
  PAINT_UNIFORMS.uPaint.value = on ? 1 : 0;
}

const SHARED = {
  ...PAINT_UNIFORMS,
  uCelAt: { value: CEL_AT },
  uCelSoft: { value: CEL_SOFT },
  uCelAmbient: { value: CEL_AMBIENT },
  uPlank: { value: new THREE.Vector4(PLANKS.width, PLANKS.line, PLANKS.joint, PLANKS.darken) },
  uPlankFade: { value: new THREE.Vector2(PLANKS.fadeNear, PLANKS.fadeFar) },
};

/** 噪声与纸纹：水彩材质和天 / 海 / 沙着色器都拼接这一段，保证是同一张"纸"。 */
export const PAINT_GLSL = /* glsl */ `
uniform float uPaint;
uniform vec3 uPaintAmt;
float paintHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float paintNoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(paintHash(i), paintHash(i + vec2(1.0, 0.0)), u.x), mix(paintHash(i + vec2(0.0, 1.0)), paintHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// 纸纹：屏幕空间。主体是约 3 像素的平滑噪声（纸的"齿"），再掺一点 2 像素的硬颗粒；返回约 ±0.5
float paintGrain(vec2 frag) { return (paintNoise(frag * 0.35) - 0.5) * 0.8 + (paintHash(floor(frag * 0.5)) - 0.5) * 0.4; }
// 晕染：三个倍频的表面噪声（约 1.2 m / 0.4 m / 0.15 m），返回约 ±0.5；最细的一层让 24 像素的小块里也有起伏
float paintWash(vec2 q) { return paintNoise(q * 0.8) * 0.4 + paintNoise(q * 2.3 + 7.0) * 0.3 + paintNoise(q * 6.5 + 19.0) * 0.3 - 0.5; }
`;

function replaceOnce(src: string, anchor: string, replacement: string): string {
  if (!src.includes(anchor)) throw new Error(`cel: shader anchor not found: ${anchor} (three.js changed its Lambert shader?)`);
  return src.replace(anchor, () => replacement);
}

export function injectVertex(src: string): string {
  let out = replaceOnce(src, "#include <common>", "#include <common>\nvarying vec3 vCelWorld;");
  out = replaceOnce(out, "#include <project_vertex>", "#include <project_vertex>\nvCelWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
  return out;
}

const FRAG_PARS =
  /* glsl */ `
uniform vec3 uLit;
uniform vec3 uShade;
uniform vec3 uDeep;
uniform float uCelAt;
uniform float uCelSoft;
uniform vec3 uCelAmbient;
uniform vec4 uPlank;
uniform vec2 uPlankFade;
varying vec3 vCelWorld;
` + PAINT_GLSL;

const FRAG_BODY = /* glsl */ `
{
	float celKey = reflectedLight.directDiffuse.r / max(diffuseColor.r, 0.004);
	float celSun = smoothstep(uCelAt - uCelSoft, uCelAt + uCelSoft, celKey);
	vec3 celN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
	float celAmb = step(0.0, dot(celN, uCelAmbient));
	vec3 celCol = mix(mix(uDeep, uShade, celAmb), uLit, celSun) * diffuseColor.rgb;
	// 把世界坐标投到这个面所在的平面上：朝上 / 朝下的面用 xz，朝东西的面用 zy，朝南北的面用 xy
	vec3 celA = abs(celN);
	vec2 celQ = celA.y > 0.5 ? vCelWorld.xz : (celA.x > 0.5 ? vCelWorld.zy : vCelWorld.xy);
	float celMod = paintWash(celQ) * uPaintAmt.x;
	#if defined(CEL_WOOD) || defined(CEL_PLANKS)
	// 木纹：沿 celQ.x 方向拉长的笔触
	celMod += (paintNoise(vec2(celQ.x * 0.7, celQ.y * 22.0)) - 0.5) * uPaintAmt.z;
	#endif
	#ifdef CEL_PLANKS
	float celRow = floor(vCelWorld.z / uPlank.x);
	float celSeam = step(fract(vCelWorld.z / uPlank.x) * uPlank.x, uPlank.y);
	float celOff = fract(sin(celRow * 12.9898) * 43758.5453) * uPlank.z;
	float celJoint = step(fract((vCelWorld.x + celOff) / uPlank.z) * uPlank.z, uPlank.y);
	float celNear = 1.0 - smoothstep(uPlankFade.x, uPlankFade.y, distance(cameraPosition, vCelWorld));
	// 每块板一个略不同的深浅，再加板缝
	celMod += (fract(sin(celRow * 78.233) * 43758.5453) - 0.5) * 0.06;
	celMod -= uPlank.w * max(celSeam, celJoint) * celNear;
	#endif
	celMod += paintGrain(gl_FragCoord.xy) * uPaintAmt.y;
	// 水彩只许把颜色压暗或提亮到 0.97（线性）为止：否则受光面的通道会被推过 253，整片糊成纯白；本来就超过的颜色不再提亮
	celMod = min(celMod, max(0.0, 0.97 / max(max(celCol.r, celCol.g), max(celCol.b, 0.004)) - 1.0));
	outgoingLight = celCol * (1.0 + celMod * uPaint);
}
`;

export function injectFragment(src: string): string {
  let out = replaceOnce(src, "#include <common>", "#include <common>\n" + FRAG_PARS);
  out = replaceOnce(out, "#include <opaque_fragment>", FRAG_BODY + "\n#include <opaque_fragment>");
  return out;
}

type CelUniforms = { uLit: { value: THREE.Color }; uShade: { value: THREE.Color }; uDeep: { value: THREE.Color } };

function build(slot: SlotName, variant: CelVariant, map: THREE.Texture | null): THREE.MeshLambertMaterial {
  const c = SLOTS[slot];
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff, map });
  m.name = `cel.${slot}${variant === "plain" ? "" : "." + variant}`;
  const uniforms: CelUniforms = {
    uLit: { value: new THREE.Color(c.lit) },
    uShade: { value: new THREE.Color(c.shade) },
    uDeep: { value: new THREE.Color(c.deep) },
  };
  m.userData.cel = { slot, variant, uniforms };
  if (variant === "wood") m.defines = { CEL_WOOD: "" };
  if (variant === "planks") m.defines = { CEL_PLANKS: "" };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, SHARED);
    shader.vertexShader = injectVertex(shader.vertexShader);
    shader.fragmentShader = injectFragment(shader.fragmentShader);
  };
  // 注入的源码对所有水彩材质都一样（defines 已经在 three 自己的缓存键里）；改了注入内容要改这个版本号。
  m.customProgramCacheKey = () => "cel-v2";
  return m;
}

const cache = new Map<string, THREE.MeshLambertMaterial>();

/** 按槽位缓存的材质。返回的实例是共享的，不要修改它。 */
export function celMaterial(slot: SlotName, variant: CelVariant = "plain"): THREE.MeshLambertMaterial {
  const key = `${slot}|${variant}`;
  let m = cache.get(key);
  if (!m) cache.set(key, (m = build(slot, variant, null)));
  return m;
}

/** 槽位的默认材质：木头槽位用木纹变体，其余用 plain。家具批次和建筑细部都用它。 */
export function celFor(slot: SlotName): THREE.MeshLambertMaterial {
  return celMaterial(slot, WOOD_SLOTS.has(slot) ? "wood" : "plain");
}

/** 带贴图的材质（不缓存）：贴图值乘在选出的颜色上。只给灯光参考方块的棋盘格用。 */
export function celMaterialWithMap(slot: SlotName, map: THREE.Texture): THREE.MeshLambertMaterial {
  return build(slot, "plain", map);
}
