import * as THREE from "three";
import { PAINT_GLSL, PAINT_PIXEL_ANGLE, PAINT_UNIFORMS, SKIN_WASH_CUT } from "../env/cel";
import { SLOTS } from "../env/palette";
import { REGIONS, type Region } from "./regions";

/**
 * 小人身体的材质（M3 批次 B）：一个网格、一个材质，顶点属性 aRegion（= 顶点色的 R 通道）说每个面属于哪个区域，颜色按区域从一小组 uniform 里取。
 * 每个角色自己一份材质实例（uniform 是自己的），着色器程序是所有角色共用的（customProgramCacheKey 相同）。
 *
 * 和场景的水彩材质（env/cel.ts）的不同：
 * - 只有两带：朝太阳的一面 lit，背着的一面 shade，由法线和太阳方向决定。不读阴影贴图（藤叶的碎影落在脸上很脏；小人会动，阴影图只烘一次），
 *   也不用 deep 带（下巴底下那一片朝下的面用 deep 的话，远看像一条偏红的围脖）。
 * - 晕染按"绑定姿势里的位置"取样（跟着身体走）：按世界坐标取样的话，人一动晕染就在身上游。皮肤和腮红的幅度照旧减掉 SKIN_WASH_CUT。
 *   纸纹和场景一样是屏幕空间的（同一张纸）。
 */
export type Tone = { lit: number; shade: number };
/** 一个角色的换色（规格 5.2）：皮肤、上衣、裤子、鞋各一组受光 / 背光色（sRGB 十六进制）。发型、配饰、色板索引是批次 C 的事。 */
export type AvatarLook = { skin: Tone; top: Tone; bottom: Tone; shoes: Tone };

const tone = (slot: keyof typeof SLOTS): Tone => ({ lit: SLOTS[slot].lit, shade: SLOTS[slot].shade });
/** 默认外观：奶油上衣、雾蓝长裤、白鞋。 */
export const DEFAULT_LOOK: AvatarLook = { skin: tone("skin"), top: tone("clothCream"), bottom: tone("clothMist"), shoes: tone("woodWhite") };
/** 不随外观变的三个区域：眼睛和嘴、腮红、眼睛的高光。 */
export const FIXED_TONES: Record<"ink" | "blush" | "shine", Tone> = { ink: tone("faceInk"), blush: tone("blush"), shine: tone("ceramic") };

/** 区域 → 它的两带颜色。 */
export function regionTone(look: AvatarLook, region: Region): Tone {
  return region === "ink" || region === "blush" || region === "shine" ? FIXED_TONES[region] : look[region];
}

/** 每个区域的晕染幅度（乘在 PAINT.wash 上）：皮肤和腮红减弱，脸上的墨色小片和高光不晕染。 */
export const REGION_WASH: Record<Region, number> = { skin: 1 - SKIN_WASH_CUT, top: 1, bottom: 1, shoes: 1, ink: 0, blush: 1 - SKIN_WASH_CUT, shine: 0 };

export const AVATAR_VERT_PARS = /* glsl */ `
attribute float aRegion;
varying float vAvRegion;
varying vec3 vAvRest;
`;
export const AVATAR_VERT_MAIN = /* glsl */ `
vAvRegion = aRegion;
vAvRest = position; // 蒙皮之前的位置：晕染贴在身上
`;
export const AVATAR_FRAG_PARS =
  /* glsl */ `
uniform vec3 uAvLit[${REGIONS.length}];
uniform vec3 uAvShade[${REGIONS.length}];
uniform float uAvWash[${REGIONS.length}];
varying float vAvRegion;
varying vec3 vAvRest;
` + PAINT_GLSL;
export const AVATAR_FRAG_MAIN = /* glsl */ `
{
	int avR = int(clamp(vAvRegion * 8.0, 0.0, ${(REGIONS.length - 0.5).toFixed(1)}));
	#if NUM_DIR_LIGHTS > 0
	float avNL = dot(normal, directionalLights[0].direction);
	#else
	float avNL = normal.y;
	#endif
	// 明暗交界线和水彩材质的同一条（只看 N·L）
	vec3 avCol = mix(uAvShade[avR], uAvLit[avR], smoothstep(0.02, 0.12, avNL)) * diffuseColor.rgb;
	// 晕染：绑定姿势里的位置斜着投到一个平面上（正面和侧面都有起伏），按离镜头的距离淡出细倍频
	vec2 avQ = vAvRest.xy + vAvRest.z * vec2(0.62, 0.37);
	float avMod = paintWashM(avQ, length(vViewPosition) * ${PAINT_PIXEL_ANGLE.toFixed(6)}) * uPaintAmt.x * uAvWash[avR];
	avMod += paintGrain(gl_FragCoord.xy) * uPaintAmt.y;
	avMod = min(avMod, max(0.0, 0.97 / max(max(avCol.r, avCol.g), max(avCol.b, 0.004)) - 1.0));
	outgoingLight = avCol * (1.0 + avMod * uPaint);
}
`;

function replaceOnce(src: string, anchor: string, replacement: string): string {
  if (!src.includes(anchor)) throw new Error(`avatar material: shader anchor not found: ${anchor}`);
  return src.replace(anchor, () => replacement);
}
export function injectAvatarVertex(src: string): string {
  return replaceOnce(replaceOnce(src, "#include <common>", "#include <common>\n" + AVATAR_VERT_PARS), "#include <begin_vertex>", "#include <begin_vertex>\n" + AVATAR_VERT_MAIN);
}
export function injectAvatarFragment(src: string): string {
  return replaceOnce(replaceOnce(src, "#include <common>", "#include <common>\n" + AVATAR_FRAG_PARS), "#include <opaque_fragment>", AVATAR_FRAG_MAIN + "\n#include <opaque_fragment>");
}

export type AvatarMaterial = { material: THREE.MeshLambertMaterial; look(): AvatarLook; setLook(look: AvatarLook): void };

/** 一个角色的身体材质。setLook 只改 uniform，不重编着色器、不动几何。 */
export function createAvatarMaterial(initial: AvatarLook = DEFAULT_LOOK): AvatarMaterial {
  const lit = REGIONS.map(() => new THREE.Color());
  const shade = REGIONS.map(() => new THREE.Color());
  const uniforms = { uAvLit: { value: lit }, uAvShade: { value: shade }, uAvWash: { value: REGIONS.map((r) => REGION_WASH[r]) } };
  let current = initial;
  const apply = (look: AvatarLook) => {
    current = look;
    REGIONS.forEach((r, i) => {
      const t = regionTone(look, r);
      lit[i]!.setHex(t.lit);
      shade[i]!.setHex(t.shade);
    });
  };
  apply(initial);
  const material = new THREE.MeshLambertMaterial({ color: 0xffffff });
  material.name = "avatar.body";
  material.userData.avatar = { uniforms };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, PAINT_UNIFORMS);
    shader.vertexShader = injectAvatarVertex(shader.vertexShader);
    shader.fragmentShader = injectAvatarFragment(shader.fragmentShader);
  };
  material.customProgramCacheKey = () => "avatar-v1";
  return { material, look: () => current, setLook: apply };
}
