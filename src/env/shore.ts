import { SHORE } from "../layout";

/** 海床 / 沙面高度，只随 z 变化。GLSL 里有一份逐字等价的（SHORE_GLSL），两边的常数都来自 SHORE。 */
export function beachHeight(z: number): number {
  return Math.max(SHORE.floorMin, SHORE.apronY - Math.max(0, z - SHORE.apronZ) * SHORE.slope);
}
/** 静水面高度：让水线正好落在 SHORE.shorelineZ。 */
export const SEA_LEVEL = beachHeight(SHORE.shorelineZ);
/**
 * 潮水进退：水位相对静水面的偏移（米，带符号）。海和沙读同一个值。
 * 坡度只有 0.045，所以水位每变 1 cm 水线就移动 22 cm：振幅 ±3.2 cm 对应水线来回约 ±0.7 m。
 */
export function washAt(t: number): number {
  return 0.02 * Math.sin(t * 0.5) + 0.012 * Math.sin(t * 0.31 + 1.3);
}
/** 给定水位偏移，水线所在的 z。 */
export function waterlineZ(wash: number): number {
  return SHORE.apronZ + (SHORE.apronY - (SEA_LEVEL + wash)) / SHORE.slope;
}
/** 湿沙带：水位以上这么高（m）以内的沙是湿的（约 0.67 m 宽）。 */
export const WET_MARGIN = 0.03;
/** 判水线时加在海床上的起伏上限（m）：水线的扇贝边最多向海一侧退 0.67 m。 */
export const SCALLOP = 0.03;
/** 湿沙带最靠岸的边缘所在的 z（不计扇贝起伏——起伏只会让它更靠海）。 */
export function wetEdgeZ(wash: number): number {
  return waterlineZ(wash) - WET_MARGIN / SHORE.slope;
}

const f = (v: number) => v.toFixed(4);
/**
 * 海和沙两个着色器共用的 GLSL：海床高度、噪声、带扇贝边的海床。
 * 哈希只用 fract 和乘加（和 cel.ts 的 PAINT_GLSL 同一个写法）：世界坐标到几百米时，sin 型哈希在 GPU 上对同一个格点
 * 会算出不同的值，远海出现笔直的硬边方块（Task 5 在天空和远墙上踩过的坑）。
 */
export const SHORE_GLSL = /* glsl */ `
float shoreBeach(float z) {
	return max(${f(SHORE.floorMin)}, ${f(SHORE.apronY)} - max(0.0, z - ${f(SHORE.apronZ)}) * ${f(SHORE.slope)});
}
float shoreHash(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}
float shoreNoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(shoreHash(i), shoreHash(i + vec2(1.0, 0.0)), u.x), mix(shoreHash(i + vec2(0.0, 1.0)), shoreHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// 判水线用的海床：在真实海床上加一个只增不减的起伏（0..SCALLOP），水线因此呈扇贝形。
// 只增不减：水面永远不会"埋"在真实沙面下面被深度测试切成一条直线。
float shoreFloor(vec2 xz) {
	return shoreBeach(xz.y) + shoreNoise(xz * vec2(0.55, 0.9)) * ${f(SCALLOP)};
}
const float SHORE_WET_MARGIN = ${f(WET_MARGIN)};
const float SHORE_Z = ${f(SHORE.shorelineZ)};
`;
