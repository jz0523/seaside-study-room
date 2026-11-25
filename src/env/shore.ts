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
/** 湿沙到干沙的柔和过渡带高度（m）：0.5 m 宽（0.0225 / 坡度 0.045）。过渡带在湿沙带的靠岸一侧，所以湿沙最靠岸的边缘还要再往岸边挪这么多。 */
export const WET_SOFT = 0.5 * SHORE.slope;
/**
 * 判水线时加在海床上的起伏上限（m）：水线的扇贝边最多向海一侧退 2 m（原来 0.67 m 的 3 倍）。
 * 起伏的波长沿岸约 6–12 m（SHORE_GLSL 里 x 方向的频率 0.16）；z 方向的频率只有 0.2，起伏沿 z 的最大坡度（约 (0.8 × 0.2 + 0.2 × 0.3) × 1.5 × 0.09 = 0.030）
 * 小于海滩坡度 0.045，所以海床沿 z 仍然单调下降，水线只有一条，不会碎成岛。
 */
export const SCALLOP = 0.09;
/** 湿沙带最靠岸的边缘所在的 z（含柔和过渡带；不计扇贝起伏——起伏只会让它更靠海）。 */
export function wetEdgeZ(wash: number): number {
  return waterlineZ(wash) - (WET_MARGIN + WET_SOFT) / SHORE.slope;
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
// 判水线用的海床：在真实海床上加一个只增不减的起伏（0..SCALLOP，两个倍频：沿岸约 6 m 一格为主、2 m 一格为辅），水线因此呈宽大的扇贝形。
// 只增不减：水面永远不会"埋"在真实沙面下面被深度测试切成一条直线。
float shoreFloor(vec2 xz) {
	return shoreBeach(xz.y) + (shoreNoise(xz * vec2(0.16, 0.2)) * 0.8 + shoreNoise(xz * vec2(0.47, 0.3) + 5.0) * 0.2) * ${f(SCALLOP)};
}
const float SHORE_WET_MARGIN = ${f(WET_MARGIN)};
const float SHORE_WET_SOFT = ${f(WET_SOFT)};
const float SHORE_Z = ${f(SHORE.shorelineZ)};
`;

/**
 * 远海的内容（第 6 轮验收后）：全部定义在"视角空间"里——离地平线的俯角（度，相机高 − 水面高 除以水平距离）和方位角——
 * 所以条带永远是水平的，随机位和视线转动保持稳定；边缘用解析的像素足迹（1 像素 ≈ 0.092°，720 p / 60°）软化，不用屏幕导数。
 * 只在离岸 fadeOff 之外渐入，近岸那段（青绿过渡、浪线、沫）不受影响。
 *   horizon —— 地平线下 0 到 ~1.5° 向更深的蓝（FLAT.seaDeep）混 horizonMix；天空球地平线以下那一小条（海面只铺到 z = 430）用同一个混色，所以接得上；
 *   bands   —— 横向的色调带：c 中心俯角、h 高（度）、dark 往深蓝还是往浅青（seaMid）混；边缘有横向的缓慢起伏（wobble 度）；
 *   gap     —— 地平线暗带和第一条色调带之间留出的一段"平水"（0.8°，约 9 px）：没有色调带，也没有涟漪；gate 的 seaFar 探针（7 × 7 px）放在它的正中，读到的必须是色板里的远海色。
 */
export const SEA_FAR = {
  horizonMix: 0.5,
  horizonDeg: [0.9, 1.5],
  bands: [
    { c: 2.85, h: 0.5, dark: false },
    { c: 3.7, h: 0.4, dark: true },
    { c: 4.5, h: 0.5, dark: false },
    { c: 5.3, h: 0.7, dark: true },
  ],
  bandMix: 0.6,
  bandSoft: 0.12,
  wobble: 0.09,
  gap: [1.55, 2.35],
  /** 离岸多远（m）开始渐入、多远满强度。 */
  fadeOff: [10, 20],
  /** 涟漪行距、线粗（720 p 的像素），涟漪与反光点的混色浓度。 */
  rowPx: 4.2,
  rippleW: 1.8,
  rippleMix: 0.85,
  /** 反光场：中心的方位角 = 太阳方位角 × sparkAzK（偏向画面中央一点，窗里才看得到）；核心 / 外缘半宽（度）；俯角四个拐点（度）；每格有反光的最大概率；格宽（px）。 */
  sparkAzK: 0.7,
  sparkAz: [2.4, 5.0],
  sparkEl: [0.2, 0.7, 2.6, 3.6],
  sparkDensity: 0.4,
  sparkCellW: 34,
  sparkMix: 0.9,
} as const;
/** 1 像素对应的俯角（度）：垂直视野 60°、画面高 720 px。 */
export const SEA_PX_DEG = (((2 * Math.tan(Math.PI / 6)) / 720) * 180) / Math.PI;
/** 平水段（SEA_FAR.gap）的中心俯角（度）。 */
export const SEA_GAP_CENTER_DEG = (SEA_FAR.gap[0] + SEA_FAR.gap[1]) / 2;
/** 相机在水面上 height 米高时，水平距离 d 处的水面点的俯角（度）。 */
export const seaDepressionDeg = (height: number, d: number) => (Math.atan2(height, d) * 180) / Math.PI;
