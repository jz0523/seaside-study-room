import * as THREE from "three";
import { BOARDS, LAYOUT } from "../layout";
import type { Aabb } from "./lights";
import { sunDir } from "./sun";
import { PENUMBRA, PENUMBRA_SLOTS, SHEER_SLOTS, SLOTS, WOOD_SLOTS, type PenumbraSlot, type SlotName } from "./palette";

/**
 * 水彩绘本材质：颜色全部来自调色板，光只负责选带；在选出的颜色上再叠一层"水彩"。
 *
 * 选带：
 *   key = N·L × shadow（太阳是白色、强度 π，所以 Lambert 的 directDiffuse 恰好等于它）
 *   lit 权重 = smoothstep(0.15, 0.85, key / N·L) × smoothstep(0.02, 0.12, N·L)（阴影边缘与明暗终结线分开，见 FRAG_BODY）
 *   否则，法线·CEL_AMBIENT ≥ 0 → shade
 *   否则                      → deep
 * 第二次分带只看朝向、不看阴影贴图，所以阴影边缘的半影像素不会多渲染出一条中间色带。
 *
 * 水彩层（uPaint = 1 时）：
 *   晕染 —— 贴在表面上的低频明暗起伏（世界坐标噪声），同一面墙不再是一个值；
 *   纸纹 —— 贴在屏幕上的细颗粒（约 2–3 像素），像画纸，能量很小；
 *   木纹 —— 仅 wood / planks 变体：顺着木头方向拉长的笔触。
 * 幅度由实测标定，见 PAINT 的注释（细 / 粗两个量，不是总 sd）。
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
 * 实测用 `node tools/patch.mjs <shot> --split x y 48`（sigma = 2 像素高斯模糊把方块拆成"细"= 像素减模糊、"粗"= 模糊后）。
 * 参考图：天空 细 3.2–4.8 / 粗 4.3–6.1；窗帘 6.2 / 9.7–16.8；木头 5.9–10.9 / 6.0–23.7——粗都大于细。
 * 目标和结果（library-overview、third-person 的灰泥：天花板与窗间墙，单一表面单一色带的 48 像素方块）：
 *   灰泥 细 2.2–3.4（实测 2.3–2.9）、粗 4.5–7.0（实测 12 块里 4.6–6.6，另有两块 3.4 / 4.4 偏低），每块都是粗 > 细；
 *   wood 变体的背光地板 细 3–5（实测 2.0–3.8，近处偏低）、粗 7–12（实测 5.0–12.4），木纹沿 x 方向（地板的长边）。
 * 上一版只卡"24 像素内总 sd"，结果细颗粒占了大头，看起来像砂纸；现在能量主要在软斑（晕染）里，纸纹只是点缀。
 * 纸纹是 3 像素的平滑噪声掺一点 2 像素硬颗粒；晕染三个倍频（约 1.1 m / 0.4 m / 0.14 m，各转不同角度，按屏幕周期淡出）。
 * 调制的上限被压在 0.97（线性）以内，防止受光面被推过 253。
 * 后来把 wash 从 0.7 降到 0.42：上面的目标取自一张从不"大而空"的参考表面，照它标定后天花板和地板像大理石 / 水渍，
 * 天空的晕染像第二层云。这些粗 sd 的实测数是旧幅度下的，现在大约小 40%；细颗粒（grain）没动。
 */
export const PAINT = { wash: 0.42, grain: 0.2, wood: 0.55 } as const;

/**
 * 木纹噪声的形状：沿木头方向（celQ.x）每米 along 个周期、垂直方向 across 个周期，比值 ≥ 8:1 才读成"木纹"而不是"云斑"；
 * litScale = 受光面上木纹强度的倍数（受光时暗纹是向 shade 带混合，反差最大，第 2 轮评审里露台的亮甲板读成 30–60 像素宽的云状污渍，再减半）。
 */
export const WOOD_GRAIN = { along: 0.5, across: 22, litScale: 0.5 } as const;
/** 灰泥槽位（墙、天花板）的晕染幅度再减的比例：第 2 轮评审里 wall.png 仍读成"旧皮革"。 */
export const PLASTER_WASH_CUT = 0.2;
export const PLASTER_SLOTS: ReadonlySet<SlotName> = new Set(["wall", "ceiling"]);
/**
 * 皮肤槽位（小人的皮肤和腮红，M3）的晕染幅度减掉的比例：头是一大片没有别的细节的肤色，全幅的晕染在光头上读成一块淤青 / 污渍
 *（实测 lineup-avatar-side：头侧一块 20 cm 见方的暗斑）。腮红贴在皮肤上，跟着用同一个幅度（晕染按世界位置取样，两者在同一处同深浅）。
 */
export const SKIN_WASH_CUT = 0.6;
export const SKIN_SLOTS: ReadonlySet<SlotName> = new Set(["skin", "blush"]);

/**
 * 窗帘的褶（sheer 变体）：褶不再是逐面换色的条纹，而是从布面的"侧倾"算出来的。
 * flank = −n.x·sign(L.x) / |n.xz|（世界空间里布朝房间一侧的着色法线；背离太阳的那一侧为正）：布正对房间时为 0，朝西倾的褶面为正、朝东倾的为负。
 * 评审给的公式是 min(|n.x|, |n.z|) / |n.xz|（两侧褶面都算）；实测这个布的褶只有约 10 cm 宽、振幅最大 3.2 cm，侧面陡，两侧都算会得到密密的发丝条纹，所以改成只算背光的一侧：每道褶一条软影。
 * fold = smoothstep(lo, hi, flank + 低频噪声 × noise)：单条褶的明暗过渡约 1.2–2 cm（褶宽约 10 cm、振幅 1.2–3.2 cm，flank 在 hi − lo = 0.16 内变完）；
 * lo / hi 取在布面积的约 28 % 落在褶影里（实测 GLB 法线：flank 的 72 % 分位在杆段约 0.49、系带段约 0.63、下摆约 0.57）。
 * 褶影把选出的色带混向 fabricSheerFold 的同一色带（uFoldLit / uFoldShade / uFoldDeep）。
 * broad = 整块布上 0.3 m 量级的软斑（同样混向褶色）的最大混合比例：参考图的窗帘是"一整块亮布 + 几道细软的褶影 + 宽而慢的明暗"；broadDark = 软斑处额外压暗的比例（第 3 轮第 2 版：0.16 → 0.06，布要重新成为房间里最亮的东西）；wash = 纱槽位晕染幅度的倍数（1.0 → 0.6，减少发脏的晕染）。注：布在室内大部分时候不受阳光直射，渲染出来的是 fabricSheer 的 shade 带（#f7e2be，亮度 232，正好是参考图的 229–233）；褶影混向 fabricSheerFold 的 shade（亮度约 198），所以均值 ≈ 232 − 34 × 褶影占比。
 * 假设：窗帘只挂在南墙（celQ 固定取 xy 平面；按法线主轴选平面会在褶的陡侧跳变）。
 */
/**
 * 纱的软阴影（第 4 轮）：窗洞前那条被照亮的布原先是一块笔直竖边的亮矩形（three 的 PCF 半径只有 1 个阴影像素 ≈ 6.4 mm，窗洞边和叶影都是硬的）。
 * taps = 圆盘取样点数，radius = 圆盘半径（阴影像素；10 ≈ 6.4 cm，边缘渐变约 8–10 cm），wobble = 阴影比例上叠的低频起伏幅度（让软边不是一条直线）。
 * glow（SHEER_FOLD）= 整块布上向 lit 色混合的软亮斑：上半块布的"粗"起伏要 ≥ 10（参考图 12–17），而 lit 与 shade 只差 9 级亮度，起伏主要靠暗斑（broad），亮斑把均值拉回来（窗帘均值 ≥ 218）。
 */
export const SHEER_SOFT = { taps: 16, radius: 10, wobble: 0.6 } as const;
export const SHEER_FOLD = { lo: 0.28, hi: 0.62, noise: 0.12, wash: 0.6, broad: 0.3, stretch: 3, broadDark: 0.0, glow: 1.0 } as const;
/**
 * 第 5 轮：纱上的"宽暗斑"（broad）读成茶渍（比周围暗 22–30 级、20–40 px 的无定形斑，其中一块还骑在两幅布的接缝上）。
 * broad 0.82 → 0.3：混向褶色的最大比例降到约 1/3，暗斑比周围最多暗约 10 级（实测 24 px 块与周围的差 ≤ 15；fabricSheer shade 与 fabricSheerFold shade 的亮度差约 33 级 × 0.3，cel.test.ts 核对 ≤ 15）；
 * stretch = 暗斑的竖向拉伸比（x 频率 / y 频率）：从约 2.3:1 改成 3:1，读成褶的影子而不是污渍。亮斑（glow）不动。
 */

/**
 * 窗光（第 6 轮验收：墙、柱、天花板是一个均匀的平色，"一张干净的游戏场景而不是那幅画"）：
 * 灰泥槽位（wall / ceiling）向本槽位的 lit 色混合 k × (1 − smoothstep(near, far, d))，d = 片元到本房间最近的窗（kind "window"，含落地玻璃）的距离：
 * 每面墙上的窗合成一个矩形（一排窗的外包，窗间柱算在里面；不含门：门不是玻璃），d 是点到这个矩形的三维距离；window 洞口的两个侧壁、窗间柱、窗边的墙、天花板靠窗的一带都在 near 以内，满 k 混合；离洞口 far 以外不变。
 * 平滑函数、不是噪声。洞口表在编译期由 LAYOUT 生成并写成 GLSL 常量（不是 uniform：理由同板参数，见 FRAG_PARS 的注释——常量让帧哈希稳定；也不是逐顶点属性：墙面是整面的大三角形，距离不是线性的，插值会错）。
 * 房间归属：片元沿法线退 probe 米得到房间一侧的点，落在哪个房间的矩形里（外扩 margin）就属于哪个房间（洞口的侧壁两个房间都算）；洞口也记它两侧各是哪个房间，只有同房间的洞口才算——隔墙那一侧的窗不会把光漏过墙。
 * 属于水彩层（× uPaint）：ref 场景关掉水彩时颜色仍精确等于调色板。
 * sheer（窗帘）也读这个距离：每幅布靠窗一侧不变、靠窗间墙一侧向褶色（fabricSheerFold）混合，见 SHEER_PANEL。
 */
export const WINDOW_GLOW = { k: 0.5, near: 0.6, far: 3.0, probe: 0.3, margin: 0.15 } as const;
/**
 * 墙与天花板上的叶影光斑（"窗光"的第二层，同样只属于灰泥槽位、水彩层）：太阳照不到的墙面（朝东的东墙、朝下的天花板）上，按"假想的反照光"画窗光——
 * 把太阳方向 L 的每个分量按本面法线翻到朝向本面（朝 −x 的面用 (−Lx, Ly, Lz)，朝下的天花板用 (Lx, −Ly, Lz)：地板被照亮后向上反的光），
 * 从片元沿它走到同房间某个窗洞所在的平面，落在洞口矩形内才算"有光从这扇窗进来"；在落点上读同一张阴影贴图（叶影、窗梃影都在里面），
 * 亮的地方向 lit 色混合 k × cos × (1 − smoothstep(near, far, 路径长))：离窗近的亮、远的暗，叶影形成真的光斑，窗梃的影成为窗格形的光。
 * 阴影读 5 点，半径随路径长变宽（radius0 + radiusPerM × t 个阴影像素）：远处的光斑边缘更软。与 FLOOR_SOFT 一样不随机旋转。
 * 路径上有没有墙 / 梁挡住不管（只在洞口所在的平面采样），所以只有离窗不远的面才有光斑，其余面仍只有 WINDOW_GLOW 的平滑窗光。
 */
/** 阴影取样点吸附到阴影像素中心的最小相机距离（m）：更近的片元用双线性（见 celSnap）。 */
export const SNAP_NEAR = 1.5;
export const WALL_LIGHT = { cornerLo: 0.05, cornerHi: 0.25, k: 0.85, near: 1.5, far: 6.0, cosLo: 0.15, cosHi: 0.4, radius0: 2, radiusPerM: 1.2, taps: 5, texel: 0.0064, tilt: 1.4 } as const;
/**
 * 纱的明暗（第 6 轮验收：窗帘上半幅的明暗 8–15 级，参考图 20–25）：
 * panelK = 靠窗间墙一侧向褶色混合的最大比例，按 smoothstep(0, panelSpan, d) 随离洞口的距离增长（每幅布从洞口边到窗间墙中线只有约 0.36 m，所以 panelSpan 取 0.45）；
 * panelSlack = 布离墙面的距离（布挂在墙前 0.27 m，量距离时扣掉）；
 * lift = 靠窗一侧向 lit 色提亮的最大比例（随离洞口的距离按 1 − smoothstep(0, panelSpan, d) 退去）：左右渐变的亮端，也把整块布的均值托回 ≥ 222；
 * shadowK = 阴影里（叶影、窗梃影、没被太阳照到的布）向褶色混合的比例：叶影与受光条的对比从约 10 级抬到约 25 级，这是真实的阴影，不是噪声。
 */
export const SHEER_PANEL = { panelK: 0.5, panelSpan: 0.45, panelSlack: 0.3, shadowK: 0.3, lift: 1.0 } as const;

/**
 * 地板 / 露台板 / 台面（planks、counter 变体）的软阴影（第 6 轮验收：叶影是 0.2–0.4 m 的实心墨块、边是硬的，参考图里是带暖边的碎光斑）：
 * 小核 = small.taps 点、半径 small.radius 个阴影像素（约 6.4 mm 一个）的 Vogel 圆盘，把原来约 1.3 cm 的边缘斜坡拉到约 2.5 cm，宽到足以承载一条暖色带；
 * 宽核 = wide.taps 点、半径 wide.radius 个阴影像素（约 15 cm）：宽平均说"周围大多是亮的"时，这个片元所在的阴影是个小特征（一片叶子），可以被透光图案打开；说"四周全是影"的（墙、柱、家具的影）保持实心；
 * 透光图案 = 约 5–12 cm 的软斑（paintNoise 每米 holeFreq 个周期），按屏幕上的像素宽度淡出（周期小于 holeFadeLo 像素就没有）；holeCover = 图案打开的面积比例的目标（阈值 holeLo..holeHi 之间过渡）；
 * smallLo..smallHi = 宽平均到"小特征"权重的 smoothstep；
 * ramp = 阴影比例到明暗的 smoothstep 区间（普通材质是 0.15–0.85；这里软核的斜坡本身就是想要的半影宽度，不再压窄）；
 * edge = 暖色半影（palette.ts 的 PENUMBRA）混合的最大比例，按 4·s·(1−s) 的钟形落在受光到背光的过渡上（s = 阴影比例过 smoothstep 之后）。
 * 取样总数 ≤ 16：three 自己的 getShadow 5 点（改不了）+ 小核 6 点 + 宽核 5 点。
 * 全部属于水彩层（暖边和透光图案 × uPaint；小核本身只在 planks / counter / tabletop 变体里，参考场景不用这些变体）。
 */
/**
 * 叶影打碎只属于藤（第 6 轮复审）：透光斑点和边外碎斑原先只凭"小特征、四周大多是亮的"判断，窗梃、栏杆这类笔直的细影子也满足，
 * 在没有藤的客厅和露台被打碎、两侧还串着一串 5–15 cm 的褐斑（"泥脚印"）。现在两样东西再乘一个"藤遮罩"：
 * 从片元沿阳光方向做射线，对每扇窗一个的藤体积盒（world/vines.ts 的 vineVolumes，编译期写成 GLSL 常量，不是 uniform）做解析的射线 – 盒求交，
 * 射线在盒里的弦长按 smoothstep(0, fade, 弦长) 淡入（擦边处最后约 fade = 10 cm 渐入，没有硬切）；
 * margin = 盒相对藤实体外扩的距离（m），取宽核半径（约 15 cm）：边外碎斑落在叶影外 15 cm 以内，射线擦过叶子的片元也要开着；实测 0.05 时窗边台面上靠近藤盒底部的一排叶影，其外侧的碎斑被关掉了（台面 2× 裁剪有 9.5 万像素与改前不同），0.15 时只剩 1 千像素、最大差 20 级。弦长在叶子击中处至少是 2 × margin ≥ fade，所以真正被叶子挡住的射线遮罩恒为 1。
 * 射线不穿过任何藤盒的地方（客厅、露台、库房里被窗梃遮的地面）只剩软边和暖半影，笔直的影子是干净的带。不增加任何阴影取样，也不增加绘制调用。
 */
export const VINE_MASK = { fade: 0.1, margin: 0.15 } as const;
/**
 * 藤体积盒由 world/vines.ts 在加载时登记进来（它们的生成代码要用 env/outdoor，outdoor 又 import 这个文件，直接 import 会成环：加载顺序一错，outdoor 顶层读到还没初始化的 PAINT_GLSL）。
 * 地板 / 台面材质在第一次 celMaterial 时把盒子编进 defines；没登记过（只加载了 cel 的单元测试）就是空表，遮罩恒为 0。
 */
let vineVolumeSource: (() => Aabb[]) | null = null;
export function setVineVolumeSource(fn: () => Aabb[]): void {
  vineVolumeSource = fn;
}
export const FLOOR_SOFT = { small: { taps: 6, radius: 3.2 }, wide: { taps: 5, radius: 23 }, smallLo: 0.3, smallHi: 0.72, holeFreq: 11, holeLo: 0.46, holeHi: 0.6, holeFadeLo: 5, edge: 0.9, ramp: [0.04, 0.96], fringeLo: 0.5, fringeHi: 0.7, spotFreq: 14, spotLo: 0.55, spotHi: 0.66, spotK: 0.9 } as const;

/**
 * 地板 / 露台板（planks 变体）的"每块板自己的色调 + 细木纹笔触"（第 3 轮评审：地板细 sd 2.8–3.4 / 粗 4.6–6.0，参考图 6.9 / 10–30）：
 * tone = 每块板（行 × 端缝分段）按哈希向本槽位的 lit 或 deep 色混合 0–tone（占比）；
 * 木纹 = 沿板长的细笔触，每块板 2–4 条（候选 4 条，按哈希启用 2–4 条），半宽 halfMin–halfMax（板宽的比例），带轻微的横向起伏 wave（板宽的比例）；
 * amount = 笔触向下一色带混合的最大比例；widthM = 笔触全宽的近似值（m），用来按屏幕上的像素宽度淡出（窄于约 1.5 px 就消失，免得混叠，和板缝的淡出一样）。
 * 第 4 轮：窗边台面、柜台背板、墙裙底板各有自己的槽位（woodCounter / woodPanel / woodWainscot）和变体，见下面的 COUNTER_BOARD / VBOARD。
 */
/** 第 4 轮 4b：每块板的色调幅度 0.35 → 0.315（−10 %）：全景图左下角的地板读成拼花地板。 */
export const PLANK_BOARD = { tone: 0.315, amount: 0.6, halfMin: 0.06, halfMax: 0.1, wave: 0.035, widthM: 0.04 } as const;

/**
 * 窗边台面（"counter" 变体，planks 的逻辑只画朝上的面）：3 块沿墙的长板（板宽 = 台面进深 / 3，行从台面前沿对齐），端缝约每 joint m 一道；
 * toneK / strokeK = 相对地板的每块板色调幅度 / 木纹笔触强度（地板 = 1）。台面离眼睛近，要比地板弱（评审：约地板的 70 %），不能和海抢。
 * 板行与端缝的原点来自 layout.ts 的 BOARDS（世界坐标，台面矩形的 z0），板宽 / 缝宽沿用地板的缝宽与加深比例。
 */
/**
 * 第 5 轮（台面木纹更淡、不再像拉丝金属）：fibre.amp 1.6 → 1.1、fibre2.amp 0.9 → 0.5；木纹线（细纤维、宽带、笔触）沿板宽方向漂移（wander 峰值 5 mm、典型 ±3 mm，沿板长每米 wanderAlong 个周期）。
 * 漂移和纤维 / 宽带的噪声坐标用台面的本地坐标 celZ（后沿起 0–0.2 m）而不是世界 z（9.3+）：坐标大时浮点误差被 ×300 放大，seated-window 的帧哈希每隔几帧差 1 级（3 mm 漂移的第一版就是这样翻的）。
 * 为了补回细纤维减掉的起伏，同时让受光台面不比以前暗：bias = 纤维 / 宽带噪声的零点 0.3 → 0.45（暗纹少一点）、band 0.6 → 1.5（宽带的低频明暗，"粗"sd）、
 * farK 0.55 → 0.75（远处少淡出一点）、grain 1.0 → 1.7（台面的纸纹，近处"细"sd；纸纹是均匀的颗粒，不是线）。受光面的亮度受 0.97 线性封顶限制，亮的一半几乎没有余量，所以均值和"粗"sd 是互相牵制的。
 */
/**
 * 长桌桌面（"tabletop"）相对窗边台面的幅度（M2b 第 1 轮：桌面又暗又花——板与板差 31 级、48 px 块的粗起伏 13–17，窗边台面是 6.9–8.3）：
 * k = 逐板深浅（toneK）、木纹带 + 细纤维（celBand）、笔触（strokeK）各乘的系数，0.6 = 减 40 %。只作用于 tabletop；counter 的着色器源码和常量一个字不变。
 * wash = 桌面的晕染倍数（台面是 COUNTER_BOARD.wash = 2.2：台面只有 0.2 m 深、要靠它撑起 48 px 块的粗起伏；桌面 1.1 m 深、离眼睛 0.5 m，
 * 同样的倍数下 1.1 m / 0.4 m 两层软斑在同一块板上从左到右差 32 级（实测 145 … 177），最暗处比 shade 色暗 26 级）。
 */
export const TABLE_BOARD = { k: 0.6, wash: 1.2 } as const;
export const COUNTER_BOARD = { boards: 3, joint: 2.5, seam: { line: 0.014, darken: 0.3 }, toneK: 0.8, strokeK: 1.25, farK: 0.75, grain: 1.7, wash: 2.2, band: 1.5, fibre: { along: 3.0, across: 95, amp: 1.1 }, fibre2: { across: 300, amp: 0.5 }, wander: 0.005, wanderAlong: 6, bias: 0.45, strokes: { min: 3, range: 3 }, halfMin: 0.014, halfMax: 0.03, widthM: 0.012 } as const;
/**
 * 竖向板（"vboards" 柜台背板、"wainscot" 墙裙底板）：每块板按板序号向本槽位的 lit 或 deep 色混合 0–tone，再画 1–3 条竖向细笔触（板上的位置、宽度、轻微起伏由板序号哈希）。
 * 板序号沿墙的水平方向：板缝 = 世界坐标 (u − origin) / pitch − phase 的整数线。
 *   背板：缝在世界网格上（origin = BOARDS.counterPanel.x0，pitch 0.30，phase 0），所以原点和间距走 uniform（uVB）；
 *   墙裙底板：板条（板缝）在各段的 seg 起点 + pitch × (k + 0.5)，每段起点都不同，没法用一个 uniform，所以由几何体带一个顶点属性 aBoard = (沿墙轴是否为 x, 段起点, 间距, 0.5)（architecture.ts 填）。
 * tone = 每块板色调向 lit / deep 混合的最大比例；stroke = 笔触向下一色带混合的最大比例；halfMin / halfMax = 笔触半宽（m）；wave = 横向起伏（m）。
 */
export const VBOARD = { tone: 0.3, stroke: 0.5, deepStroke: 0.14, halfMin: 0.012, halfMax: 0.022, wave: 0.004 } as const;
/**
 * 柜台背板（vboards）的逐板色调（第 5 轮）：背板在 deep 带里，向 deep 混合 = 没变化，向 lit 混合又只有一半的板有效，相邻板读成几乎一样（亮度 102–106）。
 * 改成一个标量明暗：板序号走黄金比例序列 fract(k × 0.618…) 映射到 [−1, 1]（相邻两板的差恒为 0.76 或 1.24，不会碰巧相同），线性光里乘 (1 + vt × amp)；
 * amp 0.24 在亮度约 103 处 ≈ 每单位约 ±10 级，相邻板差实测 7–13 级。墙裙（wainscot）不动，仍是哈希 + 向 lit / deep 混合。
 */
export const VBOARD_BACK = { amp: 0.24, golden: 0.618034 } as const;

export type CelVariant = "plain" | "wood" | "planks" | "sheer" | "counter" | "tabletop" | "vboards" | "wainscot";
/**
 * 朝上的板面（"counter" 窗边台面、"tabletop" 长桌桌面）各自的板参数，全部来自 layout.ts 的 BOARDS：
 * z0 = 板行原点（世界 z）、row = 行宽（m）、joint = 端缝间距（m；0 = 通长的板，没有端缝：着色器走 CEL_NO_JOINT，一行就是一块板）。
 * 其余（缝宽、纸纹、软阴影、藤遮罩、吸附开关）两者共用 COUNTER_BOARD 和同一段着色器；逐板深浅、木纹带、笔触的幅度桌面是台面的 TABLE_BOARD.k 倍。
 */
export const BOARD_TOPS = {
  counter: { z0: BOARDS.counterTop.z0, row: BOARDS.counterTop.depth / COUNTER_BOARD.boards, joint: COUNTER_BOARD.joint },
  tabletop: { z0: BOARDS.tableTop.z0, row: BOARDS.tableTop.depth / BOARDS.tableTop.rows, joint: 0 },
} as const satisfies Partial<Record<CelVariant, { z0: number; row: number; joint: number }>>;
const isBoardTop = (v: CelVariant): v is keyof typeof BOARD_TOPS => v === "counter" || v === "tabletop";
/** 木地板拼缝：板宽、缝宽、端缝间距（m）、缝的加深比例，以及缝从多远开始淡出、到多远消失（m）。 */
/**
 * 板缝 / 端缝的抗锯齿（第 5 轮）：缝宽 1.2–1.4 cm，掠射角下一个像素已经比缝宽，原来的 step() 只在像素中心落进缝里时才画，读成每隔几像素断一下的虚线，镜头一动还会爬。
 * 现在按覆盖率画：缝的屏幕宽度 w = 缝宽 / 垂直于缝的像素足迹 P（解析式，不用屏幕导数；P = 像素方窗在垂直于缝的方向上的宽 = |∂t/∂x| + |∂t/∂y|，t 是垂直于缝的世界坐标，按平面与射线求交解析地算）；
 * 缝与宽 P 的像素方窗做卷积（边缘软，宽于 1 px 的缝边缘约 1 px 的渐变），窄于 1 px 时强度按覆盖的比例（w）缩放，w < fadeLo（0.25 px）整条消失、fadeHi（0.35 px）以上不再额外衰减。
 */
export const SEAM_AA = { fadeLo: 0.25, fadeHi: 0.35 } as const;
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
  uPlankFade: { value: new THREE.Vector2(PLANKS.fadeNear, PLANKS.fadeFar) },
};

/** 垂直视野 60°、画面高 720 px 时每像素的视角（弧度）：晕染按屏幕周期淡出（paintMpp）用。 */
export const PAINT_PIXEL_ANGLE = (2 * Math.tan(Math.PI / 6)) / 720;

/** 噪声与纸纹：水彩材质和天 / 海 / 沙着色器都拼接这一段，保证是同一张"纸"。 */
export const PAINT_GLSL = /* glsl */ `
uniform float uPaint;
uniform vec3 uPaintAmt;
// 不用常见的 sin 型哈希（fract 乘 43758 那种）：参数一大（天空的坐标、几十米外的墙），GPU 对同一个格点会算出不同的 sin，
// 格子边上的值对不上，画面上出现笔直的硬边。这个哈希只用 fract 和乘加，格点值处处一致。
float paintHash(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}
float paintNoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(paintHash(i), paintHash(i + vec2(1.0, 0.0)), u.x), mix(paintHash(i + vec2(0.0, 1.0)), paintHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// 纸纹：屏幕空间。约 3 像素的平滑噪声（纸的"齿"）掺一点 2 像素的硬颗粒；返回约 ±0.4。能量刻意放得小：细颗粒只是点缀
float paintGrain(vec2 frag) { return (paintNoise(frag * 0.35) - 0.5) * 0.8 + (paintHash(floor(frag * 0.5)) - 0.5) * 0.25; }
// 晕染：三个倍频的表面噪声（周期约 1.1 m / 0.4 m / 0.14 m），每个倍频旋转一个不同的角度，晶格方向互相错开，
// 不会出现沿轴的条纹或网格感；返回约 ±0.5。主要能量在 0.4 m 和 0.14 m 两层：像颜料在纸上洇开的软斑。
// 倍频按屏幕上的周期淡出（周期 < 约 20 像素开始淡、< 5 像素消失；取两个屏幕方向导数的几何平均）：贴着掠射角的天花板和远处的墙上，
// 细倍频被压成几个像素，会变成"细颗粒"而不是"软斑"，也会闪烁，所以直接拿掉。
// mpp 是 q 在屏幕上每像素走多少（决定细倍频何时淡出）；表面材质用屏幕导数，天空这类自己有解析坐标的传 0（不淡出）。
// 为什么不总是用导数：导数在网格三角形的边上有折角，淡出系数随之跳变，天空球（大三角形）上会露出直线边。
float paintWashM(vec2 q, float mpp) {
	const mat2 r1 = mat2(0.8, -0.6, 0.6, 0.8);
	const mat2 r2 = mat2(0.5, 0.866, -0.866, 0.5);
	const mat2 r3 = mat2(0.9397, -0.342, 0.342, 0.9397);
	float k2 = 1.0 - smoothstep(0.05, 0.2, 2.6 * mpp);
	float k3 = 1.0 - smoothstep(0.05, 0.2, 7.0 * mpp);
	return (paintNoise(r1 * q * 0.9) - 0.5) * 0.14 + (paintNoise(r2 * q * 2.6 + 7.0) - 0.5) * 0.4 * k2 + (paintNoise(r3 * q * 7.0 + 19.0) - 0.5) * 0.4 * k3;
}
// q 每像素走多少，解析式（不用屏幕导数）：world 是表面点（世界坐标），n 是世界空间的单位法线，q 以米计（坐标有缩放的自己再乘）。
// 像素的横向足迹 = 距离 × 每像素视角（PAINT_PIXEL_ANGLE：垂直视野 60°、画面高 720 px 时的值，更高的窗口里淡出偏早一点点，无妨），
// 斜着看时沿视线方向再拉长 1 / cosθ，取几何平均（和导数版 sqrt(|dFdx| · |dFdy|) 是同一个量），cosθ 下限 0.1。
// 为什么不用 dFdx / dFdy：同一机位、同一串 GL 命令、什么都没动，水彩开着时每隔几帧会有个别像素差 1 级（门里 sea 机位的确定性检查随机失败，
// 20 次里约 5 次）；把晕染的导数换成这个解析式后 0 次，关掉水彩也是 0 次——淡出系数在 smoothstep 的陡处，导数的末位抖动被放大成 1 级的亮度差。
float paintMpp(vec3 world, vec3 n) {
	vec3 v = world - cameraPosition;
	float d = length(v);
	float c = abs(dot(n, v)) / max(d, 1e-4);
	return d * ${PAINT_PIXEL_ANGLE.toFixed(6)} * inversesqrt(max(c, 0.1));
}
`;

function replaceOnce(src: string, anchor: string, replacement: string): string {
  if (!src.includes(anchor)) throw new Error(`cel: shader anchor not found: ${anchor} (three.js changed its Lambert shader?)`);
  return src.replace(anchor, () => replacement);
}

export function injectVertex(src: string): string {
  let out = replaceOnce(src, "#include <common>", "#include <common>\nvarying vec3 vCelWorld;\n#ifdef CEL_VB_ATTR\nattribute vec4 aBoard;\nvarying vec4 vCelBoard;\n#endif");
  out = replaceOnce(out, "#include <project_vertex>", "#include <project_vertex>\nvCelWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#ifdef CEL_VB_ATTR\nvCelBoard = aBoard;\n#endif");
  return out;
}
/** 窗光的洞口表（GLSL 常量）：LAYOUT 里灰泥墙上全部 kind "window" 的洞口，见 WINDOW_GLOW。wins = 逐窗（纱用），rows = 每面墙的一排窗合成一个矩形（灰泥和墙上光斑用：窗间柱算在里面，等距线沿墙是直的，天花板上不会在每个窗间柱处冒出一串圆弧）。 */
type GlowRect = { along: number; cy: number; hu: number; hy: number; zAxis: boolean; at: number; mask: number };
export function glowTable(): { wins: GlowRect[]; rows: GlowRect[]; rooms: Array<[number, number, number, number]> } {
  const half = 0.1; // DIMS.wallThickness / 2：只用来把探点推出墙面，不进渲染
  const rooms = LAYOUT.rooms.map((r) => [r.rect.x0, r.rect.z0, r.rect.x1, r.rect.z1] as [number, number, number, number]);
  const m = WINDOW_GLOW.margin;
  const roomMask = (x: number, z: number) => rooms.reduce((a, r, i) => (x > r[0] - m && x < r[2] + m && z > r[1] - m && z < r[3] + m ? a | (1 << i) : a), 0);
  const maskOf = (w: (typeof LAYOUT.walls)[number], c: number) => {
    let mask = 0;
    for (const sd of [-1, 1]) {
      const off = w.at + sd * (half + WINDOW_GLOW.probe);
      mask |= w.axis === "x" ? roomMask(c, off) : roomMask(off, c);
    }
    return mask;
  };
  const wins: GlowRect[] = [];
  const rows: GlowRect[] = [];
  for (const w of LAYOUT.walls) {
    if ((w.finish ?? "plaster") !== "plaster") continue;
    const ws = w.openings.filter((o) => o.kind === "window");
    if (ws.length === 0) continue;
    for (const o of ws) wins.push({ along: (o.from + o.to) / 2, cy: (o.sill + o.head) / 2, hu: (o.to - o.from) / 2, hy: (o.head - o.sill) / 2, zAxis: w.axis === "z", at: w.at, mask: maskOf(w, (o.from + o.to) / 2) });
    const from = Math.min(...ws.map((o) => o.from));
    const to = Math.max(...ws.map((o) => o.to));
    const sill = Math.min(...ws.map((o) => o.sill));
    const head = Math.max(...ws.map((o) => o.head));
    const c = (from + to) / 2;
    rows.push({ along: c, cy: (sill + head) / 2, hu: (to - from) / 2, hy: (head - sill) / 2, zAxis: w.axis === "z", at: w.at, mask: maskOf(w, c) });
  }
  return { wins, rows, rooms };
}

function glowGlsl(): string {
  const { wins, rows, rooms } = glowTable();
  const f = (n: number) => n.toFixed(4);
  const nr = rooms.length;
  const table = (pre: string, list: GlowRect[]) => `
const int ${pre}_N = ${list.length};
const vec4 ${pre}A[${pre}_N] = vec4[${pre}_N](${list.map((w) => `vec4(${f(w.along)}, ${f(w.cy)}, ${f(w.hu)}, ${f(w.hy)})`).join(", ")});
const vec3 ${pre}B[${pre}_N] = vec3[${pre}_N](${list.map((w) => `vec3(${w.zAxis ? "1.0" : "0.0"}, ${f(w.at)}, ${w.mask}.0)`).join(", ")});`;
  // 片元 p（世界坐标，法线 n）到本房间最近的窗洞矩形的距离；slack = 允许离窗平面多远不算距离（窗帘挂在墙前）
  const distFn = (name: string, pre: string) => `
float ${name}(vec3 p, vec3 n, float slack) {
	int mask = celRoomMask(p + n * ${WINDOW_GLOW.probe.toFixed(2)});
	float d = 1000.0;
	for (int i = 0; i < ${pre}_N; i++) {
		vec4 A = ${pre}A[i];
		vec3 B = ${pre}B[i];
		if ((int(B.z) & mask) == 0) continue;
		float along = B.x < 0.5 ? p.x : p.z;
		float off = (B.x < 0.5 ? p.z : p.x) - B.y;
		vec3 e = max(abs(vec3(along - A.x, p.y - A.y, off)) - vec3(A.z, A.w, slack), 0.0);
		d = min(d, length(e));
	}
	return d;
}`;
  return `
const int CEL_NR = ${nr};
const vec4 CEL_ROOM[CEL_NR] = vec4[CEL_NR](${rooms.map((r) => `vec4(${r.map(f).join(", ")})`).join(", ")});${table("CEL_WIN", wins)}${table("CEL_ROW", rows)}
// 点 q 属于哪些房间（位掩码；房间矩形外扩 margin）
int celRoomMask(vec3 q) {
	int mask = 0;
	for (int r = 0; r < CEL_NR; r++) {
		vec4 R = CEL_ROOM[r];
		if (q.x > R.x - ${WINDOW_GLOW.margin.toFixed(2)} && q.x < R.z + ${WINDOW_GLOW.margin.toFixed(2)} && q.z > R.y - ${WINDOW_GLOW.margin.toFixed(2)} && q.z < R.w + ${WINDOW_GLOW.margin.toFixed(2)}) mask |= (1 << r);
	}
	return mask;
}${distFn("celGlowDist", "CEL_ROW")}${distFn("celSheerDist", "CEL_WIN")}`;
}

const FRAG_PARS =
  /* glsl */ `
uniform vec3 uLit;
uniform vec3 uShade;
uniform vec3 uDeep;
uniform float uCelAt;
uniform float uCelSoft;
uniform vec3 uCelAmbient;
// 板的参数。台面（counter）和背板（vboards）把它们当 GLSL 常量编进着色器（defines 里的数）而不是 uniform：
// 实测同样的值走 uniform 时，每隔几帧就有个别像素差 1 级（门里 library-overview / seated-window 的帧哈希随机失败），编成常量后 0 次（每个机位 10 次 × 400 ms）。
// 地板 / 露台板和其余材质仍然是 uniform。名字沿用 uPlank / uBoardO / uBoardK / uVB。
#ifdef CEL_PLANK_V
const vec4 uPlank = CEL_PLANK_V;
const vec2 uBoardO = CEL_BOARD_O;
const vec3 uBoardK = CEL_BOARD_K;
#else
uniform vec4 uPlank;
uniform vec2 uBoardO;
uniform vec3 uBoardK;
#endif
#ifdef CEL_VB_V
const vec4 uVB = CEL_VB_V;
#else
uniform vec4 uVB;
#endif
uniform vec2 uPlankFade;
#ifdef CEL_VB_ATTR
varying vec4 vCelBoard;
#endif
uniform float uWashK;
// 暖色半影的颜色同样编成常量（走 uniform 时 third-person 的帧哈希每隔几帧有 4–5 个像素差 1 级，编成常量后 0 次）
#ifdef CEL_EDGE_C
const vec3 uEdge = CEL_EDGE_C;
#else
uniform vec3 uEdge;
#endif
#ifdef CEL_GLOW
${glowGlsl()}
#endif
#ifdef CEL_FSOFT
// 藤遮罩（VINE_MASK）：藤体积盒与太阳方向都是编译期常量（defines）
const int CEL_VINE_N = CEL_VINE_COUNT;
const vec3 CEL_VINE_LO[CEL_VINE_N] = vec3[CEL_VINE_N](CEL_VINE_LOS);
const vec3 CEL_VINE_HI[CEL_VINE_N] = vec3[CEL_VINE_N](CEL_VINE_HIS);
const vec3 CEL_SUN_W = CEL_SUN_WORLD;
float celVineMask(vec3 p) {
	vec3 inv = 1.0 / CEL_SUN_W;
	float m = 0.0;
	for (int i = 0; i < CEL_VINE_N; i++) {
		vec3 t0 = (CEL_VINE_LO[i] - p) * inv;
		vec3 t1 = (CEL_VINE_HI[i] - p) * inv;
		vec3 tn = min(t0, t1);
		vec3 tf = max(t0, t1);
		float tin = max(max(tn.x, tn.y), max(tn.z, 0.0));
		float tout = min(min(tf.x, tf.y), tf.z);
		m = max(m, smoothstep(0.0, ${VINE_MASK.fade.toFixed(3)}, tout - tin));
	}
	return m;
}
#endif
#ifdef CEL_SHEER
uniform vec3 uFoldLit;
uniform vec3 uFoldShade;
uniform vec3 uFoldDeep;
#endif
varying vec3 vCelWorld;
` + PAINT_GLSL + /* glsl */ `
// 一道线（宽 lw、每 period 一道，线占 [0, lw)）在垂直于线的方向上、被宽 P 的像素窗采样时的覆盖率：
// 方窗与线（盒）的卷积 / P；窄于一个像素时峰值 = lw / P（强度按覆盖的比例缩放）；屏幕宽度 lw / P 低于 ${SEAM_AA.fadeHi.toFixed(2)} px 开始淡出、${SEAM_AA.fadeLo.toFixed(2)} px 以下为 0。
float celLineCov(float s, float period, float lw, float P) {
	float u = fract(s / period) * period;
	float t = min(abs(u - 0.5 * lw), abs(u - period - 0.5 * lw));
	float cov = max(min(t + 0.5 * P, 0.5 * lw) - max(t - 0.5 * P, -0.5 * lw), 0.0) / P;
	return cov * smoothstep(${SEAM_AA.fadeLo.toFixed(2)}, ${SEAM_AA.fadeHi.toFixed(2)}, lw / P);
}
`;

// 纱的软阴影（只有 sheer 变体）：three 自己的 getShadow 在 PCF 下只取 5 点、半径 1 个阴影像素（约 6.4 mm），窗洞边和叶影是硬的；
// 这里对同一张阴影贴图（directionalShadowMap[0]）再取 SHEER_SOFT.taps 点的 Vogel 圆盘，半径 SHEER_SOFT.radius 个阴影像素（约 6 cm），边缘变成 8–10 cm 的渐变、叶影变成软斑。
// 每个点自带硬件 4 点 PCF（循环展开：ANGLE 对循环里的 shadow 采样报 X3595；用 textureLod 显式取 0 级，不带隐式屏幕导数，帧哈希才稳定）；圆盘按像素哈希随机旋转（paintHash(floor(gl_FragCoord))，不是屏幕导数）。布不投影，所以取样不会撞到布自己。
const SOFT_SHADOW_FN = /* glsl */ `
#if defined(CEL_SHEER) && NUM_DIR_LIGHT_SHADOWS > 0 && defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF)
#define CEL_SOFT_SHADOW
float celSoftShadow(sampler2DShadow sm, vec2 size, float bias, vec4 coord, float radius) {
	coord.xyz /= coord.w;
	#ifdef USE_REVERSED_DEPTH_BUFFER
	coord.z -= bias;
	#else
	coord.z += bias;
	#endif
	if (!(coord.x >= 0.0 && coord.x <= 1.0 && coord.y >= 0.0 && coord.y <= 1.0 && coord.z <= 1.0)) return 1.0;
	vec2 r = radius / size;
	float phi = paintHash(floor(gl_FragCoord.xy)) * PI2; // 不用 three 的 interleavedGradientNoise：它把 dot 的末位放大 53 倍，帧哈希每隔几帧随机差 1 级；paintHash 吃的是整数像素坐标
	float s = 0.0;
${Array.from({ length: SHEER_SOFT.taps }, (_, i) => `	s += textureLod(sm, vec3(coord.xy + vogelDiskSample(${i}, ${SHEER_SOFT.taps}, phi) * r, coord.z), 0.0);`).join("\n")}
	return s / ${SHEER_SOFT.taps}.0;
}
#endif
// 取样点吸附到阴影像素的中心：硬件 PCF 在像素中心上的双线性权重恰好是 (1, 0, 0, 0)，等于最近邻，
// 取样坐标的末位抖动（插值的浮点误差）不再会改变 8 位定点的双线性权重——否则每个取样点在阴影边缘上都有机会差 1/256，帧哈希每隔几帧有 3–5 个像素差 1 级。
// 阴影像素 6.4 mm：1.5 m 以外一个阴影像素不到 1 个屏幕像素，台阶看不出来（取了 5–6 个点平均，边缘仍是平滑斜坡）；1.5 m 以内（坐在窗边看台面）一个阴影像素有 5 个屏幕像素宽，吸附会露出台阶，所以近处照旧用双线性（那里的像素不是确定性问题的来源，见 SNAP_NEAR）。
// 第 6 轮复审：地板 / 台面的取样点（celSnapIf）只在藤遮罩为正的地方吸附。实验（客厅 / 露台的窗梃、栏杆影，3–4 倍放大）：全程吸附时近处的边缘有 1–2 px 的台阶（吸附把 6 个取样点各自量化到 6.4 mm 的格点，PCF 的双线性被抹掉，边缘斜坡变成阶梯）；不吸附则边缘平滑，但 third-person 的帧哈希每隔几帧有 3–5 个像素差 1 级——这些像素在库房的叶影区（藤遮罩为正）。所以只在藤遮罩为正的地方吸附：叶影边缘的确定性保住，笔直的窗梃 / 栏杆影用双线性、边缘平滑。
vec2 celSnap(vec2 uv, vec2 size) { return distance(cameraPosition, vCelWorld) > ${SNAP_NEAR.toFixed(1)} ? (floor(uv * size) + 0.5) / size : uv; }
vec2 celSnapIf(vec2 uv, vec2 size, bool snap) { return snap && distance(cameraPosition, vCelWorld) > ${SNAP_NEAR.toFixed(1)} ? (floor(uv * size) + 0.5) / size : uv; }
#if defined(CEL_GLOW) && !defined(CEL_SHEER) && NUM_DIR_LIGHT_SHADOWS > 0 && defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF)
#define CEL_WALL_LIGHT
uniform mat4 directionalShadowMatrix[NUM_DIR_LIGHT_SHADOWS];
// 墙 / 天花板上的叶影光斑，见 WALL_LIGHT：返回 (光 0..1, 路径长 t)；t < 0 表示没有洞口能把光送到这里
vec2 celWallLight(sampler2DShadow sm, vec2 size, float bias, vec3 p, vec3 n, vec3 L) {
	vec3 Lm = L * vec3(n.x < -0.3 ? -1.0 : 1.0, n.y < -0.3 ? -1.0 : 1.0, n.z < -0.3 ? -1.0 : 1.0);
	int mask = celRoomMask(p + n * ${WINDOW_GLOW.probe.toFixed(2)});
	float tBest = 1000.0;
	float mBest = 0.0;
	vec3 hitBest = p;
	for (int i = 0; i < CEL_ROW_N; i++) {
		vec4 A = CEL_ROWA[i];
		vec3 B = CEL_ROWB[i];
		if ((int(B.z) & mask) == 0) continue;
		bool zAxis = B.x > 0.5;
		float off = (zAxis ? p.x : p.z) - B.y;
		float ld = zAxis ? Lm.x : Lm.z;
		if (off * ld >= 0.0) continue;
		float t = -off / ld;
		vec3 hit = p + Lm * t;
		float along = zAxis ? hit.z : hit.x;
		float m = min(A.z - abs(along - A.x), A.w - abs(hit.y - A.y)); // 落点在洞口矩形里多深（负 = 在外面）
		if (m > 0.0 && t < tBest) {
			tBest = t;
			hitBest = hit;
			mBest = m;
		}
	}
	if (tBest > 999.0) return vec2(0.0, -1.0);
	vec4 coord = directionalShadowMatrix[0] * vec4(hitBest, 1.0);
	coord.xyz /= coord.w;
	#ifdef USE_REVERSED_DEPTH_BUFFER
	coord.z -= bias;
	#else
	coord.z += bias;
	#endif
	if (!(coord.x >= 0.0 && coord.x <= 1.0 && coord.y >= 0.0 && coord.y <= 1.0 && coord.z <= 1.0)) return vec2(1.0, tBest);
	vec2 r = (${WALL_LIGHT.radius0.toFixed(2)} + ${WALL_LIGHT.radiusPerM.toFixed(2)} * tBest) / size;
	// 光斑的边与阴影用同一个软核：落点离洞口边不到一个核半径（世界尺寸 = 半径 × 阴影像素 × 倾斜系数）时，取样点会读到洞口边上墙面自己的深度（深度不连续，偏移内外各一半亮），
	// 在边上画出一条 1 px 的亮线；所以光斑按 smoothstep(rk, 2rk, 落点离边的深度) 淡出（边内一个核半径之内为 0），软边和阴影的一样宽
	float rk = (${WALL_LIGHT.radius0.toFixed(2)} + ${WALL_LIGHT.radiusPerM.toFixed(2)} * tBest) * ${WALL_LIGHT.texel.toFixed(4)} * ${WALL_LIGHT.tilt.toFixed(2)};
	float cover = smoothstep(rk, 2.0 * rk, mBest);
	float s = 0.0;
${Array.from({ length: WALL_LIGHT.taps }, (_, i) => `	s += textureLod(sm, vec3(celSnap(coord.xy + vogelDiskSample(${i}, ${WALL_LIGHT.taps}, 0.0) * r, size), coord.z), 0.0);`).join("\n")}
	return vec2(cover * s / ${WALL_LIGHT.taps}.0, tBest);
}
#endif
#if defined(CEL_FSOFT) && NUM_DIR_LIGHT_SHADOWS > 0 && defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF)
#define CEL_FSOFT_SHADOW
// 地板 / 台面：返回 (小核阴影比例, 宽核阴影比例)；见 FLOOR_SOFT。圆盘不随机旋转（只有 5–6 个点，逐像素随机旋转会在每条阴影边上撒一圈椒盐点；固定的点阵最多是几级台阶，硬件 PCF 的 2×2 双线性已经把台阶抹平）。
vec2 celFloorShadow(sampler2DShadow sm, vec2 size, float bias, vec4 coord, bool snap) {
	coord.xyz /= coord.w;
	#ifdef USE_REVERSED_DEPTH_BUFFER
	coord.z -= bias;
	#else
	coord.z += bias;
	#endif
	if (!(coord.x >= 0.0 && coord.x <= 1.0 && coord.y >= 0.0 && coord.y <= 1.0 && coord.z <= 1.0)) return vec2(1.0);
	vec2 r1 = ${FLOOR_SOFT.small.radius.toFixed(2)} / size;
	vec2 r2 = ${FLOOR_SOFT.wide.radius.toFixed(2)} / size;
	float phi = 0.0;
	float s = 0.0;
	float w = 0.0;
${Array.from({ length: FLOOR_SOFT.small.taps }, (_, i) => `	s += textureLod(sm, vec3(celSnapIf(coord.xy + vogelDiskSample(${i}, ${FLOOR_SOFT.small.taps}, phi) * r1, size, snap), coord.z), 0.0);`).join("\n")}
${Array.from({ length: FLOOR_SOFT.wide.taps }, (_, i) => `	w += textureLod(sm, vec3(celSnapIf(coord.xy + vogelDiskSample(${i}, ${FLOOR_SOFT.wide.taps}, phi + 1.7) * r2, size, snap), coord.z), 0.0);`).join("\n")}
	return vec2(s / ${FLOOR_SOFT.small.taps}.0, w / ${FLOOR_SOFT.wide.taps}.0);
}
#endif
`;

// 纱：背光透进来的光也算光。法线朝向背离太阳时翻到朝向太阳，Lambert 的 N·L 就成了 |N·L|；阴影贴图照常生效，叶影和窗棂影会落在布上。
// directionalLights[0].direction 和 normal 同在视空间。薄布不投影（见 palette.ts 的 NO_CAST_SLOTS），所以不会自己遮自己。
const FRAG_SHEER = /* glsl */ `
#ifdef CEL_SHEER
	vec3 celNFace = normal;
#if NUM_DIR_LIGHTS > 0
	if (dot(normal, directionalLights[0].direction) < 0.0) normal = -normal;
#endif
#endif
`;

const FRAG_BODY = /* glsl */ `
{
	float celKey = reflectedLight.directDiffuse.r / max(diffuseColor.r, 0.004);
	#if NUM_DIR_LIGHTS > 0
	// 把 N·L 和阴影分数拆开：key = nl × 阴影分数。阴影边缘只看分数（PCF 的斜坡原样保留，约两个阴影像素宽），
	// 明暗交界线只看 nl（曲面上是干净的终结线）；原先对乘积取阈值，会把 PCF 斜坡重新压硬，边缘位置还随表面朝向漂移。
	float celNL = clamp(dot(normal, directionalLights[0].direction), 0.0, 1.0);
	float celShadow = celKey / max(celNL, 1e-3);
	#ifdef CEL_SOFT_SHADOW
	// 纱：用 16 点宽圆盘的软阴影代替 three 的硬阴影分数；再按布面坐标加一点低频起伏，让软边不是一条笔直的竖线（uPaint = 0 时不加）
	if (receiveShadow) celShadow = celSoftShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, directionalLightShadows[0].shadowBias, vDirectionalShadowCoord[0], ${SHEER_SOFT.radius.toFixed(1)});
	celShadow += (paintNoise(vCelWorld.xy * vec2(2.3, 3.1) + 41.0) - 0.5) * ${SHEER_SOFT.wobble.toFixed(2)} * uPaint;
	#endif
		#ifdef CEL_FSOFT_SHADOW
		// 地板 / 台面：小核软阴影 + 宽核判断"这是不是一个小的影子特征（叶子）"，是的话让一层 5–12 cm 的透光斑点把它打碎；大影子（宽核说四周全是影）保持实心
		float celWide = 1.0;
		float celVine = 0.0;
		if (receiveShadow) {
			celVine = celVineMask(vCelWorld);
			vec2 celFS = celFloorShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, directionalLightShadows[0].shadowBias, vDirectionalShadowCoord[0], celVine > 0.0);
			celShadow = celFS.x;
			celWide = celFS.y;
		}
		float celHoleFade = smoothstep(${FLOOR_SOFT.holeFadeLo.toFixed(1)}, ${(FLOOR_SOFT.holeFadeLo * 2).toFixed(1)}, ${(1 / FLOOR_SOFT.holeFreq).toFixed(4)} / max(paintMpp(vCelWorld, vec3(0.0, 1.0, 0.0)), 1e-5));
		float celHole = smoothstep(${FLOOR_SOFT.holeLo.toFixed(2)}, ${FLOOR_SOFT.holeHi.toFixed(2)}, paintNoise(vCelWorld.xz * ${FLOOR_SOFT.holeFreq.toFixed(1)} + 5.3)) * celHoleFade;
		celShadow = mix(celShadow, 1.0, smoothstep(${FLOOR_SOFT.smallLo.toFixed(2)}, ${FLOOR_SOFT.smallHi.toFixed(2)}, celWide) * celHole * celVine * uPaint);
		#endif
		#ifdef CEL_FSOFT_SHADOW
		// 边缘外的碎斑：宽核说"周围一部分是影"（20–45 % 的影）的受光处，撒一些小影斑（5–10 cm），让叶影读成"一簇"而不是一个孤立的块
		float celFringe = smoothstep(${FLOOR_SOFT.fringeLo.toFixed(2)}, ${FLOOR_SOFT.fringeHi.toFixed(2)}, celWide) * (1.0 - smoothstep(0.92, 1.0, celWide));
		float celSpot = smoothstep(${FLOOR_SOFT.spotLo.toFixed(2)}, ${FLOOR_SOFT.spotHi.toFixed(2)}, paintNoise(vCelWorld.xz * ${FLOOR_SOFT.spotFreq.toFixed(1)} + 17.0)) * celHoleFade;
		celShadow = min(celShadow, 1.0 - celSpot * celFringe * celVine * ${FLOOR_SOFT.spotK.toFixed(2)} * uPaint);
		float celSun = smoothstep(${FLOOR_SOFT.ramp[0].toFixed(2)}, ${FLOOR_SOFT.ramp[1].toFixed(2)}, celShadow) * smoothstep(0.02, 0.12, celNL);
		#else
		float celSun = smoothstep(0.15, 0.85, celShadow) * smoothstep(0.02, 0.12, celNL);
		#endif
		#else
	float celSun = smoothstep(uCelAt - uCelSoft, uCelAt + uCelSoft, celKey);
	#endif
	vec3 celN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
	float celAmb = step(0.0, dot(celN, uCelAmbient));
	vec3 celCol = mix(mix(uDeep, uShade, celAmb), uLit, celSun) * diffuseColor.rgb;
	#if defined(CEL_GLOW) && !defined(CEL_SHEER)
	// 窗光：灰泥向 lit 混合，离最近的窗越近越多（WINDOW_GLOW）；水彩层的一部分
	celCol = mix(celCol, uLit * diffuseColor.rgb, ${WINDOW_GLOW.k.toFixed(2)} * (1.0 - smoothstep(${WINDOW_GLOW.near.toFixed(2)}, ${WINDOW_GLOW.far.toFixed(2)}, celGlowDist(vCelWorld, celN, 0.0))) * uPaint);
	#ifdef CEL_WALL_LIGHT
	// 叶影光斑（WALL_LIGHT）：照不到太阳的墙面上，窗光里叠一层真的叶影 / 窗梃影
	#if NUM_DIR_LIGHTS > 0
	if (receiveShadow) {
		vec3 celLw = normalize((vec4(directionalLights[0].direction, 0.0) * viewMatrix).xyz);
		vec2 celWL = celWallLight(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, directionalLightShadows[0].shadowBias, vCelWorld, celN, celLw);
		vec3 celLm = celLw * vec3(celN.x < -0.3 ? -1.0 : 1.0, celN.y < -0.3 ? -1.0 : 1.0, celN.z < -0.3 ? -1.0 : 1.0);
		// 天花板与墙交界处的一圈（墙面内皮往里不到 cornerLo..cornerHi）不画光斑：从下往上看，交界线上只露出天花板的一道 1 px 细条（被横梁的边遮成一截一截），
		// 交界上有一圈斜切（法线约 (−0.5, −0.9, 0)），再往里是平的天花板；这些细条都落在天花板光斑区域里（关掉墙上的光斑，短划就消失；单独加法线贴近坐标轴的限制没有用，所以是按离墙的距离淡出），亮着的天花板细条夹在暗的墙面和棕色的梁之间，读成一行白色短划；墙角本来也是最暗的地方（环境遮蔽），光斑在那里淡出
		float celCorner = 1.0;
		if (celN.y < -0.3) {
			int celMk = celRoomMask(vCelWorld + celN * ${WINDOW_GLOW.probe.toFixed(2)});
			float celCd = 1000.0;
			for (int r = 0; r < CEL_NR; r++) {
				if ((celMk & (1 << r)) == 0) continue;
				vec4 R = CEL_ROOM[r];
				celCd = min(celCd, min(min(vCelWorld.x - R.x, R.z - vCelWorld.x), min(vCelWorld.z - R.y, R.w - vCelWorld.z)) - ${(0.1).toFixed(2)});
			}
			celCorner = smoothstep(${WALL_LIGHT.cornerLo.toFixed(2)}, ${WALL_LIGHT.cornerHi.toFixed(2)}, celCd);
		}
		float celWC = celCorner * smoothstep(${WALL_LIGHT.cosLo.toFixed(2)}, ${WALL_LIGHT.cosHi.toFixed(2)}, dot(celN, celLm));
		celCol = mix(celCol, uLit * diffuseColor.rgb, clamp(step(0.0, celWL.y) * celWL.x * celWC * ${WALL_LIGHT.k.toFixed(2)} * (1.0 - smoothstep(${WALL_LIGHT.near.toFixed(2)}, ${WALL_LIGHT.far.toFixed(2)}, celWL.y)) * uPaint, 0.0, 1.0)); // 夹在 [0, 1]：墙上的光只会把颜色混向本槽位的 lit，永远不会比它更亮
	}
	#endif
	#endif
	#endif
	#ifdef CEL_FSOFT_SHADOW
	// 暖色半影：受光到背光的过渡走 uEdge（PENUMBRA），按 4s(1−s) 的钟形落在阴影边缘上
	float celSs = smoothstep(${FLOOR_SOFT.ramp[0].toFixed(2)}, ${FLOOR_SOFT.ramp[1].toFixed(2)}, celShadow);
	celCol = mix(celCol, uEdge * diffuseColor.rgb, 4.0 * celSs * (1.0 - celSs) * ${FLOOR_SOFT.edge.toFixed(2)} * smoothstep(0.02, 0.12, celNL) * uPaint);
	#endif
	// 把世界坐标投到这个面所在的平面上：朝上 / 朝下的面用 xz，朝东西的面用 zy，朝南北的面用 xy
	vec3 celA = abs(celN);
	vec2 celQ = celA.y > 0.5 ? vCelWorld.xz : (celA.x > 0.5 ? vCelWorld.zy : vCelWorld.xy);
	#ifdef CEL_SHEER
	celQ = vCelWorld.xy;
	// 褶影：由布面朝向房间一侧的法线（翻转之前的 celNFace）在世界空间里的侧倾决定，见 SHEER_FOLD；只有背离太阳的那一侧褶面落影（太阳在东，所以是朝西倾的面）。
	// uPaint = 0 时不混，输出仍精确等于调色板
	vec3 celNw = normalize((vec4(celNFace, 0.0) * viewMatrix).xyz);
	#if NUM_DIR_LIGHTS > 0
	float celSide = (vec4(directionalLights[0].direction, 0.0) * viewMatrix).x >= 0.0 ? -1.0 : 1.0;
	#else
	float celSide = -1.0;
	#endif
	float celFlank = celNw.x * celSide / max(length(celNw.xz), 0.05) * smoothstep(0.1, 0.35, abs(celNw.z)); // 布边的圆角带（法线朝侧面）不参与
	float celFold = smoothstep(${SHEER_FOLD.lo.toFixed(2)}, ${SHEER_FOLD.hi.toFixed(2)}, celFlank + (paintNoise(vCelWorld.xy * 1.6 + 11.0) - 0.5) * ${SHEER_FOLD.noise.toFixed(2)}) * uPaint;
	vec3 celFoldCol = mix(mix(uFoldDeep, uFoldShade, celAmb), uFoldLit, celSun) * diffuseColor.rgb;
	// 宽而软的明暗：整块布上 0.3 m 量级的暖色阴影斑（同样混向褶色，所以是更深的奶油色而不是发灰），边缘软
	float celBroad = smoothstep(0.50, 0.70, paintNoise(vCelWorld.xy * vec2(3.2, ${(3.2 / SHEER_FOLD.stretch).toFixed(3)}) + 3.0) * 0.65 + paintNoise(vCelWorld.xy * vec2(6.5, ${(6.5 / SHEER_FOLD.stretch).toFixed(3)}) + 9.0) * 0.35) * ${SHEER_FOLD.broad.toFixed(2)} * uPaint;
	// 软亮斑：整块布上同样 0.3 m 量级、边缘很软的亮处（向本槽位的 lit 色混合），和暗斑一起让整块布都有"光和影"，而不是只有窗洞前那一条被照亮；均值基本不变
	float celGlow = smoothstep(0.50, 0.76, paintNoise(vCelWorld.xy * vec2(4.1, 1.9) + 17.0) * 0.6 + paintNoise(vCelWorld.xy * vec2(8.3, 3.7) + 29.0) * 0.4) * ${SHEER_FOLD.glow.toFixed(2)} * uPaint;
	celCol = mix(celCol, uLit * diffuseColor.rgb, celGlow);
		// 窗光在纱上：每幅布靠窗一侧不变、靠窗间墙一侧向褶色混合（左右渐变）；阴影里（叶影、窗梃影、没被照到的布）再向褶色混合，把叶影与受光条的对比抬高（SHEER_PANEL）
			float celPd = smoothstep(0.0, ${SHEER_PANEL.panelSpan.toFixed(2)}, celSheerDist(vCelWorld, celNw, ${SHEER_PANEL.panelSlack.toFixed(2)}));
		celCol = mix(celCol, uLit * diffuseColor.rgb, (1.0 - celPd) * ${SHEER_PANEL.lift.toFixed(2)} * uPaint);
		celCol = mix(celCol, celFoldCol, celPd * ${SHEER_PANEL.panelK.toFixed(2)} * uPaint);
		celCol = mix(celCol, celFoldCol, (1.0 - celSun) * ${SHEER_PANEL.shadowK.toFixed(2)} * uPaint);
		// 褶影最后混：靠窗一侧的提亮和靠柱一侧的变暗只是底色，褶的明暗盖在它上面（第 3 轮以来的褶形不变）
	celCol = mix(celCol, celFoldCol, max(celFold, celBroad));
	#endif
	float celMod = paintWashM(celQ, paintMpp(vCelWorld, celN)) * uPaintAmt.x * uWashK;
	#ifdef CEL_SHEER
	celMod -= celBroad * ${SHEER_FOLD.broadDark.toFixed(2)};
	#endif
	#if defined(CEL_WOOD) && !defined(CEL_PLANKS) && !defined(CEL_VBOARDS)
	// 木纹：沿 celQ.x 方向拉长的笔触。变暗的那一半不是标量压暗（那会把 #fbe0b2 拉成灰褐色），而是向本槽位的下一个色带混合：
	// 受光时混向 shade、在 shade 带时混向 deep，所以纹路越深越橙；deep 带没有下一档，退回温和的标量。变亮的一半仍是标量。强度约为原来的 2/3。
	float celGrain = (paintNoise(vec2(celQ.x * ${WOOD_GRAIN.along.toFixed(2)}, celQ.y * ${WOOD_GRAIN.across.toFixed(1)})) - 0.5) * uPaintAmt.z * mix(1.0, ${WOOD_GRAIN.litScale.toFixed(2)}, celSun);
	vec3 celNext = mix(mix(celCol, uDeep * diffuseColor.rgb, celAmb), uShade * diffuseColor.rgb, celSun);
	celCol = mix(celCol, celNext, clamp(-celGrain * 1.6, 0.0, 1.0) * uPaint);
	celMod += (max(celGrain, 0.0) + min(celGrain, 0.0) * (1.0 - max(celSun, celAmb))) * 0.67;
	#endif
	#ifdef CEL_PLANKS
	// celZ：板行的坐标（地板 uBoardO.x = 0；台面从它的前沿 / 后沿对齐，见 BOARDS）；celBU：只给朝上的面画板（台面前脸和倒角不画，否则缝正好落在端面上会闪）
	float celZ = vCelWorld.z - uBoardO.x;
	float celBU = 1.0;
	#ifdef CEL_BOARD_UP
	celBU = smoothstep(0.55, 0.85, celA.y);
	#endif
	float celRow = floor(celZ / uPlank.x);
	// 缝按覆盖率画（SEAM_AA）：垂直于缝的像素足迹，解析式（不用屏幕导数）。平面上的点 X = C + d·r，沿屏幕 x / y 方向走一个像素，射线转过 pa 弧度（pa = PAINT_PIXEL_ANGLE，相机的 right / up 取自 viewMatrix 的行），
	// 落点位移 = d·pa·(axis − r·(n·axis) / (n·r))；方窗（像素）在缝垂直方向上的宽 = 两个方向位移分量的绝对值之和（与 |dFdx| + |dFdy| 是同一个量）。行缝沿 x、垂直方向是 z；端缝沿 z、垂直方向是 x。
	vec3 celVv = vCelWorld - cameraPosition;
	float celVd = max(length(celVv), 1e-4);
	vec3 celVr = celVv / celVd;
	float celVc = dot(celN, celVr);
	celVc = (celVc < 0.0 ? -1.0 : 1.0) * max(abs(celVc), 0.1);
	vec3 celVgx = celVd * ${PAINT_PIXEL_ANGLE.toFixed(6)} * (vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) - celVr * dot(celN, vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0])) / celVc);
	vec3 celVgy = celVd * ${PAINT_PIXEL_ANGLE.toFixed(6)} * (vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) - celVr * dot(celN, vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1])) / celVc);
	float celPz = abs(celVgx.z) + abs(celVgy.z);
	float celPx = abs(celVgx.x) + abs(celVgy.x);
	float celSeam = celLineCov(celZ, uPlank.x, uPlank.y, celPz) * celBU;
	#ifdef CEL_NO_JOINT
	// 通长的板（长桌桌面）：没有端缝，一行就是一块板
	float celOff = 0.0;
	float celJoint = 0.0;
	#else
	float celOff = paintHash(vec2(celRow, 61.7)) * uPlank.z; // 每行的端缝错开多少：只用 fract 和乘加的哈希（原来是 sin 哈希，行号一大各显卡算出的 sin 不一致）
	float celJoint = celLineCov(vCelWorld.x + celOff, uPlank.z, uPlank.y, celPx) * celBU;
	#endif
	float celNear = 1.0 - smoothstep(uPlankFade.x, uPlankFade.y, distance(cameraPosition, vCelWorld));
	// 每块板（行 × 端缝分段）自己的色调：向本槽位的 lit 或 deep 色混合 0–tone；再画 2–4 条沿板长的细笔触，最后加板缝
	#ifdef CEL_NO_JOINT
	vec2 celBoard = vec2(celRow, 0.0);
	#else
	vec2 celBoard = vec2(celRow, floor((vCelWorld.x + celOff) / uPlank.z));
	#endif
	float celTone = (paintHash(celBoard + 3.7) - 0.5) * 2.0 * uBoardK.x * celBU;
	celCol = mix(celCol, (celTone > 0.0 ? uLit : uDeep) * diffuseColor.rgb, abs(celTone) * ${PLANK_BOARD.tone.toFixed(2)} * uPaint);
	float celV = fract(celZ / uPlank.x);
	#ifdef CEL_BOARD_UP
	// 木纹线的横向漂移：线（细纤维、宽带、笔触）不再是笔直的屏幕水平线——沿板宽的坐标按沿板长方向的慢噪声（每米 wanderAlong = 6 个周期，约 17 cm，相邻线不同相）偏移 ±COUNTER_BOARD.wander（峰值 5 mm，典型 ±3 mm）；
	// 值噪声多在 0.25–0.75 之间，放大 3 倍再夹到 ±1，典型漂移约 ±0.6 × wander ≈ ±3 mm（0.003 时在这个掠射角下只剩约 1 像素，看不出）。板缝和色调不跟着漂（只有线漂）
	float celWy = clamp((paintNoise(vec2(celQ.x * ${COUNTER_BOARD.wanderAlong.toFixed(1)} + 2.0, celZ * 5.0)) - 0.5) * 3.0, -1.0, 1.0) * ${COUNTER_BOARD.wander.toFixed(4)};
	float celCy = celZ + celWy; // 本地坐标（台面后沿起 0–0.2 m）：坐标小，噪声格点的浮点误差小
	celV += celWy / uPlank.x;
	// 台面：板内再叠一层沿板长拉长的软木纹带（和 wood 变体的宽木纹同一形状，强度 COUNTER_BOARD.band 倍；向下一色带混合，不发灰）：给 48 像素的方块以"粗"起伏
	// 离眼睛近（每像素 1 mm）的台面纹理强度满，远处（每像素 2.4 mm 以上）降到 farK 倍：近处 48 像素只有 5 cm，要靠更强的纹理才有"细 / 粗"起伏，远处同样的强度会读成刷出来的纹路
	float celFar = mix(1.0, ${COUNTER_BOARD.farK.toFixed(2)}, smoothstep(0.0011, 0.0025, paintMpp(vCelWorld, celN)));
	// 细纤维：同一方向、每米 ${COUNTER_BOARD.fibre.across} 个周期（约 1 cm 一道）的细条，幅度 fibre 倍：细而淡的线，给近处的台面"细"的起伏，又不像纸纹那样一粒一粒；和宽带一起走同一个"向下一色带混合"
	float celFib = (${COUNTER_BOARD.bias.toFixed(2)} - smoothstep(0.2, 0.75, paintNoise(vec2(celQ.x * ${COUNTER_BOARD.fibre.along.toFixed(1)} + 5.0, celCy * ${COUNTER_BOARD.fibre.across.toFixed(1)})))) * ${COUNTER_BOARD.fibre.amp.toFixed(2)} * smoothstep(0.8, 1.8, 0.008 / max(paintMpp(vCelWorld, celN), 1e-5));
	// 近处再叠一层更细的纤维（约 3 mm 一道，按屏幕上的像素宽度淡出）：离眼睛 0.5 m 时 1 cm 的纤维已经有 10 个像素宽，"细"的起伏不够
	celFib += (${COUNTER_BOARD.bias.toFixed(2)} - smoothstep(0.2, 0.75, paintNoise(vec2(celQ.x * 7.0 + 9.0, celCy * ${COUNTER_BOARD.fibre2.across.toFixed(1)})))) * ${COUNTER_BOARD.fibre2.amp.toFixed(2)} * smoothstep(0.8, 1.8, 0.0035 / max(paintMpp(vCelWorld, celN), 1e-5));
	float celBand = ((${COUNTER_BOARD.bias.toFixed(2)} - smoothstep(0.2, 0.75, paintNoise(vec2(celQ.x * ${WOOD_GRAIN.along.toFixed(2)}, celCy * ${WOOD_GRAIN.across.toFixed(1)})))) * ${COUNTER_BOARD.band.toFixed(2)} + celFib) * uPaintAmt.z * mix(1.0, ${WOOD_GRAIN.litScale.toFixed(2)}, celSun) * celBU * celFar;
	#ifdef CEL_BAND_K
	celBand *= CEL_BAND_K; // 长桌桌面：木纹带和细纤维的幅度（TABLE_BOARD.k）；窗边台面没有这个 define
	#endif
	vec3 celNextB = mix(mix(celCol, uDeep * diffuseColor.rgb, celAmb), uShade * diffuseColor.rgb, celSun);
	celCol = mix(celCol, celNextB, clamp(-celBand * 1.6, 0.0, 1.0) * uPaint);
	celMod += (max(celBand, 0.0) + min(celBand, 0.0) * (1.0 - max(celSun, celAmb))) * 0.67;
	#endif
	#ifdef CEL_BOARD_UP
	// 台面的板比地板宽、离眼睛近：笔触更细（半宽 halfMin–halfMax，板宽的比例）、更多（${COUNTER_BOARD.strokes.min}–${COUNTER_BOARD.strokes.min + COUNTER_BOARD.strokes.range - 1} 条，候选 ${COUNTER_BOARD.strokes.min + COUNTER_BOARD.strokes.range - 1} 条），这样 48 像素的方块里才有细颗粒
	float celNs = ${COUNTER_BOARD.strokes.min.toFixed(1)} + floor(paintHash(celBoard + 9.1) * ${COUNTER_BOARD.strokes.range.toFixed(1)});
	float celHMin = ${COUNTER_BOARD.halfMin.toFixed(3)};
	float celHMax = ${COUNTER_BOARD.halfMax.toFixed(3)};
	const int celNK = ${COUNTER_BOARD.strokes.min + COUNTER_BOARD.strokes.range - 1};
	#else
	float celNs = 2.0 + floor(paintHash(celBoard + 9.1) * 3.0);
	float celHMin = ${PLANK_BOARD.halfMin.toFixed(3)};
	float celHMax = ${PLANK_BOARD.halfMax.toFixed(3)};
	const int celNK = 4;
	#endif
	float celStroke = 0.0;
	for (int k = 0; k < celNK; k++) {
		float fk = float(k);
		vec2 hk = vec2(paintHash(celBoard + fk * 7.13 + 1.9), paintHash(celBoard + fk * 3.31 + 5.2));
		float cp = 0.12 + 0.76 * hk.x + ${PLANK_BOARD.wave.toFixed(3)} * sin((vCelWorld.x + celOff) * (1.6 + 2.2 * hk.y) + hk.x * 40.0);
		float hw = celHMin + (celHMax - celHMin) * hk.y;
		celStroke = max(celStroke, step(fk + 0.5, celNs) * (1.0 - smoothstep(0.0, hw, abs(celV - cp))) * (0.55 + 0.45 * hk.y));
	}
	// 屏幕上笔触的宽度（像素）小于约 1.5 就淡出（和板缝一样按距离 / 视角消失，免得混叠）
	#ifdef CEL_BOARD_UP
	celStroke *= smoothstep(0.8, 1.8, ${COUNTER_BOARD.widthM.toFixed(3)} / max(paintMpp(vCelWorld, celN), 1e-5)) * uBoardK.y * celBU * celFar; // 台面：解析式的像素足迹（不用屏幕导数）
	#else
	celStroke *= smoothstep(0.8, 1.8, ${PLANK_BOARD.widthM.toFixed(3)} / max(celPz, 1e-5)); // 地板 / 露台板：celPz 就是上面给板缝算的"一个像素在 z 方向走多少米"，解析式，与屏幕导数量到的是同一个量（|ddx| + |ddy|），但不用屏幕导数
	#endif
	vec3 celNextP = mix(mix(celCol, uDeep * diffuseColor.rgb, celAmb), uShade * diffuseColor.rgb, celSun);
	celCol = mix(celCol, celNextP, celStroke * ${PLANK_BOARD.amount.toFixed(2)} * uPaint);
	celMod -= uPlank.w * max(celSeam, celJoint) * celNear;
	#endif
	#ifdef CEL_VBOARDS
	// 竖向板：沿墙的水平坐标 u 决定板序号，板上 1–3 条竖向细笔触（沿 y 方向），见 VBOARD
	#ifdef CEL_VB_ATTR
	vec4 celVB = vCelBoard;
	#else
	vec4 celVB = uVB;
	#endif
	float celU = celVB.x > 0.5 ? vCelWorld.x : vCelWorld.z;
	float celBX = (celU - celVB.y) / celVB.z - celVB.w;
	float celBI = floor(celBX);
	float celBV = fract(celBX);
	vec2 celBd = vec2(celBI, celVB.y * 0.731);
	#ifdef CEL_VB_ATTR
	float celVT = (paintHash(celBd + 3.7) - 0.5) * 2.0;
	celCol = mix(celCol, (celVT > 0.0 ? uLit : uDeep) * diffuseColor.rgb, abs(celVT) * ${VBOARD.tone.toFixed(2)} * uPaint);
	#else
	// 柜台背板：黄金比例序列的标量明暗，相邻板一定不同，见 VBOARD_BACK
	celMod += (fract(celBI * ${VBOARD_BACK.golden.toFixed(6)} + 0.31) * 2.0 - 1.0) * ${VBOARD_BACK.amp.toFixed(2)} * uPaint;
	#endif
	float celVn = 1.0 + floor(paintHash(celBd + 9.1) * 3.0);
	float celVS = 0.0;
	for (int k = 0; k < 3; k++) {
		float fk = float(k);
		vec2 hk = vec2(paintHash(celBd + fk * 7.13 + 1.9), paintHash(celBd + fk * 3.31 + 5.2));
		float cp = 0.1 + 0.8 * hk.x + ${VBOARD.wave.toFixed(3)} / celVB.z * sin(vCelWorld.y * (2.0 + 2.5 * hk.y) + hk.x * 40.0);
		float hw = (${VBOARD.halfMin.toFixed(3)} + (${VBOARD.halfMax.toFixed(3)} - ${VBOARD.halfMin.toFixed(3)}) * hk.y) / celVB.z;
		celVS = max(celVS, step(fk + 0.5, celVn) * (1.0 - smoothstep(0.0, hw, abs(celBV - cp))) * (0.55 + 0.45 * hk.y));
	}
	celVS *= smoothstep(0.45, 1.15, ${(VBOARD.halfMin * 2).toFixed(3)} / max(paintMpp(vCelWorld, celN), 1e-5));
	vec3 celNextV = mix(mix(celCol, uDeep * diffuseColor.rgb, celAmb), uShade * diffuseColor.rgb, celSun);
	celCol = mix(celCol, celNextV, celVS * ${VBOARD.stroke.toFixed(2)} * uPaint);
	celMod -= celVS * ${VBOARD.deepStroke.toFixed(2)} * (1.0 - max(celSun, celAmb)) * uPaint; // deep 带没有下一档色带：退回温和的标量压暗（和 wood 变体一样）
	#endif
	#ifdef CEL_SHEER
	celMod += paintGrain(gl_FragCoord.xy) * uPaintAmt.y * 0.5;
	#else
	celMod += paintGrain(gl_FragCoord.xy) * uPaintAmt.y * uBoardK.z;
	#endif
	// 水彩只许把颜色压暗或提亮到 0.97（线性）为止：否则受光面的通道会被推过 253，整片糊成纯白；本来就超过的颜色不再提亮
	celMod = min(celMod, max(0.0, 0.97 / max(max(celCol.r, celCol.g), max(celCol.b, 0.004)) - 1.0));
	outgoingLight = celCol * (1.0 + celMod * uPaint);
}
`;

export function injectFragment(src: string): string {
  let out = replaceOnce(src, "#include <common>", "#include <common>\n" + FRAG_PARS);
  out = replaceOnce(out, "#include <normal_fragment_begin>", "#include <normal_fragment_begin>\n" + FRAG_SHEER);
  out = replaceOnce(out, "#include <opaque_fragment>", FRAG_BODY + "\n#include <opaque_fragment>");
  out = replaceOnce(out, "#include <shadowmap_pars_fragment>", "#include <shadowmap_pars_fragment>\n" + SOFT_SHADOW_FN);
  return out;
}

type CelUniforms = {
  uLit: { value: THREE.Color };
  uShade: { value: THREE.Color };
  uDeep: { value: THREE.Color };
  uWashK: { value: number };
  uPlank: { value: THREE.Vector4 };
  uBoardO: { value: THREE.Vector2 };
  uBoardK: { value: THREE.Vector3 };
  uVB: { value: THREE.Vector4 };
  uEdge: { value: THREE.Color };
  uFoldLit?: { value: THREE.Color };
  uFoldShade?: { value: THREE.Color };
  uFoldDeep?: { value: THREE.Color };
};

function build(slot: SlotName, variant: CelVariant, map: THREE.Texture | null): THREE.MeshLambertMaterial {
  const c = SLOTS[slot];
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff, map });
  m.name = `cel.${slot}${variant === "plain" ? "" : "." + variant}`;
  const uniforms: CelUniforms = {
    uLit: { value: new THREE.Color(c.lit) },
    uShade: { value: new THREE.Color(c.shade) },
    uDeep: { value: new THREE.Color(c.deep) },
    uWashK: { value: PLASTER_SLOTS.has(slot) ? 1 - PLASTER_WASH_CUT : SKIN_SLOTS.has(slot) ? 1 - SKIN_WASH_CUT : 1 },
    // 板的参数是每个材质自己的：地板 / 露台用 PLANKS 的值（行原点 0、强度 1），台面的行宽 = 台面进深 / 3、行从台面前沿对齐、强度更低
    uPlank: { value: new THREE.Vector4(PLANKS.width, PLANKS.line, PLANKS.joint, PLANKS.darken) },
    uBoardO: { value: new THREE.Vector2(0, 0) },
    uBoardK: { value: new THREE.Vector3(1, 1, 1) },
    uVB: { value: new THREE.Vector4(1, BOARDS.counterPanel.x0, BOARDS.counterPanel.pitch, 0) },
    uEdge: { value: new THREE.Color((PENUMBRA_SLOTS as readonly SlotName[]).includes(slot) ? PENUMBRA[slot as PenumbraSlot] : c.lit) },
  };
  if (isBoardTop(variant)) {
    const top = BOARD_TOPS[variant];
    uniforms.uWashK.value = variant === "tabletop" ? TABLE_BOARD.wash : COUNTER_BOARD.wash;
    uniforms.uPlank.value.set(top.row, COUNTER_BOARD.seam.line, top.joint, COUNTER_BOARD.seam.darken);
    uniforms.uBoardO.value.set(top.z0, 0);
    const k = variant === "tabletop" ? TABLE_BOARD.k : 1;
    uniforms.uBoardK.value.set(COUNTER_BOARD.toneK * k, COUNTER_BOARD.strokeK * k, COUNTER_BOARD.grain);
  }
  if (variant === "sheer") {
    const f = SLOTS.fabricSheerFold;
    uniforms.uFoldLit = { value: new THREE.Color(f.lit) };
    uniforms.uFoldShade = { value: new THREE.Color(f.shade) };
    uniforms.uFoldDeep = { value: new THREE.Color(f.deep) };
    uniforms.uWashK.value *= SHEER_FOLD.wash;
  }
  m.userData.cel = { slot, variant, uniforms };
  if (variant === "wood") m.defines = { CEL_WOOD: "" };
  const edgeC = (u: CelUniforms) => `vec3(${u.uEdge.value.r.toFixed(6)}, ${u.uEdge.value.g.toFixed(6)}, ${u.uEdge.value.b.toFixed(6)})`;
  const g = (n: number) => n.toFixed(6);
  // 藤遮罩的常量：每扇窗一个藤体积盒（VINE_MASK）+ 世界空间的太阳方向
  const vineDefs = () => {
    const src = vineVolumeSource?.() ?? [];
    const vols = src.length > 0 ? src : [{ min: { x: 1e6, y: 1e6, z: 1e6 }, max: { x: 1e6 + 1, y: 1e6 + 1, z: 1e6 + 1 } }]; // 空表：一个远在天边的盒子，遮罩恒为 0
    const v3 = (v: { x: number; y: number; z: number }) => `vec3(${g(v.x)}, ${g(v.y)}, ${g(v.z)})`;
    return { CEL_VINE_COUNT: String(vols.length), CEL_VINE_LOS: vols.map((b) => v3(b.min)).join(", "), CEL_VINE_HIS: vols.map((b) => v3(b.max)).join(", "), CEL_SUN_WORLD: v3(sunDir()) };
  };
  if (variant === "planks") m.defines = { CEL_PLANKS: "", CEL_FSOFT: "", CEL_EDGE_C: edgeC(uniforms), ...vineDefs() };
  const vec = (v: THREE.Vector2 | THREE.Vector3 | THREE.Vector4) => `vec${v.toArray().length}(${v.toArray().map(g).join(", ")})`;
  if (isBoardTop(variant)) {
    m.defines = { CEL_PLANKS: "", CEL_FSOFT: "", CEL_EDGE_C: edgeC(uniforms), CEL_BOARD_UP: "", CEL_PLANK_V: vec(uniforms.uPlank.value), CEL_BOARD_O: vec(uniforms.uBoardO.value), CEL_BOARD_K: vec(uniforms.uBoardK.value), ...vineDefs() };
    if (BOARD_TOPS[variant].joint === 0) m.defines.CEL_NO_JOINT = "";
    if (variant === "tabletop") m.defines.CEL_BAND_K = TABLE_BOARD.k.toFixed(6);
  }
  if (variant === "vboards") m.defines = { CEL_WOOD: "", CEL_VBOARDS: "", CEL_VB_V: vec(uniforms.uVB.value) };
  if (variant === "wainscot") m.defines = { CEL_WOOD: "", CEL_VBOARDS: "", CEL_VB_ATTR: "" };
  if (variant === "sheer") m.defines = { CEL_SHEER: "", CEL_GLOW: "" };
  if (variant === "plain" && PLASTER_SLOTS.has(slot)) m.defines = { CEL_GLOW: "" };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, SHARED);
    shader.vertexShader = injectVertex(shader.vertexShader);
    shader.fragmentShader = injectFragment(shader.fragmentShader);
  };
  // 注入的源码对所有水彩材质都一样（defines 已经在 three 自己的缓存键里）；改了注入内容要改这个版本号。
  m.customProgramCacheKey = () => "cel-v23";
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

const decalCache = new Map<SlotName, THREE.MeshLambertMaterial>();

/**
 * 贴在地面上的"贴花"材质（接触贴片）：polygonOffset 把它往相机方向拉一点，不和地板 z-fight。
 * 单独缓存的一份实例，不改 celMaterial 缓存里的共享材质。
 */
export function celDecalMaterial(slot: SlotName): THREE.MeshLambertMaterial {
  let m = decalCache.get(slot);
  if (!m) {
    m = build(slot, "plain", null);
    m.name = `cel.${slot}.decal`;
    m.polygonOffset = true;
    m.polygonOffsetFactor = -1;
    m.polygonOffsetUnits = -1;
    decalCache.set(slot, m);
  }
  return m;
}

const deferredCache = new Map<string, THREE.MeshLambertMaterial>();

/**
 * "推迟档"用的材质（建筑细部、藤、外壳；见 env/renderOrder.ts 的 deferToTier）：着色与 celMaterial(slot, variant) 完全相同（同一个着色器程序、同名），
 * 只是 depthFunc = LESS——这些网格在家具之后画，深度相等时必须输给已经画上去的东西，画面才和原来逐像素相同。
 * 单独缓存的一份实例：共享缓存里的那一份别的网格还在用（家具批次的 woodHoney、排排站的地面），那些网格仍然要 LEQUAL。
 *
 * 它是共享材质的"孪生"：先确保共享的那一份已经创建，再创建自己。content 档（家具批次等）内部的先后是 three 的默认顺序，也就是材质创建的先后；
 * 藤和建筑细部原来顺带创建了 leaf / woodHoney / woodDark / brass 这些共享材质，家具批次后来复用。改用孪生之后仍然在同一时刻创建共享的那一份，
 * 家具批次各材质的先后才和原来一样（不这样做，例如 woodPanel 会排到 woodDark 前面：实测 library-overview / seated-longtable / third-person 三张截图共翻 18 个像素）。
 */
export function celDeferredMaterial(slot: SlotName, variant: CelVariant = "plain"): THREE.MeshLambertMaterial {
  const key = `${slot}|${variant}`;
  let m = deferredCache.get(key);
  if (!m) {
    celMaterial(slot, variant); // 先创建共享的那一份（见上）
    m = build(slot, variant, null);
    m.depthFunc = THREE.LessDepth;
    deferredCache.set(key, m);
  }
  return m;
}

/** 有自己变体的木头槽位（第 4 轮：台面是 3 块长板；背板和墙裙底板是竖向板；M2b：长桌桌面是 5 条通长的板）。 */
const SLOT_VARIANT: Partial<Record<SlotName, CelVariant>> = { woodCounter: "counter", woodTable: "tabletop", woodPanel: "vboards", woodWainscot: "wainscot" };

/** 槽位的默认材质：木头槽位用木纹变体，其余用 plain。家具批次和建筑细部都用它。 */
const defaultVariant = (slot: SlotName): CelVariant => SLOT_VARIANT[slot] ?? (WOOD_SLOTS.has(slot) ? "wood" : SHEER_SLOTS.has(slot) ? "sheer" : "plain");

export function celFor(slot: SlotName): THREE.MeshLambertMaterial {
  return celMaterial(slot, defaultVariant(slot));
}

/** celFor 的推迟档版本（celDeferredMaterial）：建筑细部和藤架的梁用它。 */
export function celDeferredFor(slot: SlotName): THREE.MeshLambertMaterial {
  return celDeferredMaterial(slot, defaultVariant(slot));
}

/** 带贴图的材质（不缓存）：贴图值乘在选出的颜色上。只给灯光参考方块的棋盘格用。 */
export function celMaterialWithMap(slot: SlotName, map: THREE.Texture): THREE.MeshLambertMaterial {
  return build(slot, "plain", map);
}
