import * as THREE from "three";

/**
 * 绘制顺序（Object3D.renderOrder）。全项目只在这张表里定义：别处一律引用它，不写数字（renderOrder.test.ts 扫源码）。
 *
 * 为什么要管：帧代价主要花在片元上（集显 Intel Arc 实测约 2.0–2.4 ms / 百万像素，三角面数不是瓶颈），而 three（r187）的不透明队列按
 * renderOrder → material.id（材质创建的先后）→ z → 网格创建的先后 排序，不是按远近。不管的话，天空、沙、海、墙、地板最先画，
 * 后来被家具、窗帘、窗框、墙挡住的那部分照样全额着色。先画近处的东西，后面被挡住的片元在深度测试（着色之前）就被丢掉。
 *
 * 不透明队列，从先到后：
 *   content（家具批次、描边外壳、接触贴片、灰盒、小人：不设 renderOrder，沿用 three 的默认顺序）
 *   → trim（建筑细部：窗框、墙裙、梁……）→ vines（窗外的藤和藤架）→ shell（地板、天花板、墙）→ ground（海、沙）→ sky。
 * trim / vines / shell / ground 是"推迟档"，每档占 [n, n + 1)，档内的先后由 deferToTier 排；要求见 deferToTier。
 *
 * 透明队列是另排的（three 先画完不透明队列再画透明队列，两个队列里的 renderOrder 互不相干）：clouds 最先，hoverRing 最后，其余（台灯光圈）是默认的 0。
 */
export const RENDER_ORDER = {
  /** 透明队列：云最先画（它后面只有天空；近处的东西靠深度测试挡住它）。 */
  clouds: -1,
  /** 默认值：没有设 renderOrder 的一切。 */
  content: 0,
  /** 推迟档：建筑细部。占 [1, 2)。 */
  trim: 1,
  /** 推迟档：藤（叶、茎、藤架的梁）。占 [2, 3)。 */
  vines: 2,
  /** 推迟档：外壳（地板、天花板、墙）。占 [3, 4)。 */
  shell: 3,
  /** 推迟档：海和沙。占 [4, 5)。 */
  ground: 4,
  /** 天空球：不透明队列的最后一个，深度压在远平面上（env/outdoor.ts 的 SKY_VERT）。 */
  sky: 5,
  /** 透明队列：悬停圈画在其他透明物之后。 */
  hoverRing: 10,
} as const;

/** 推迟档，按画的先后。更靠后的档，原来（都不设 renderOrder 时）画得更早。 */
export const DEFERRED_TIERS = ["trim", "vines", "shell", "ground"] as const;
export type DeferredTier = (typeof DEFERRED_TIERS)[number];

/**
 * 把三角面的先后整个反过来（每个三角面内部的顶点顺序不变，所以朝向不变）。就地修改并返回同一个几何体。
 * 只动索引，不动顶点属性：有索引的把索引按三角面倒过来；没有索引的加一个倒着数的索引（顶点数据原样，按顶点序号读它的代码和测试不受影响）。
 */
export function reverseTriangles<T extends THREE.BufferGeometry>(geo: T): T {
  if (geo.groups.length > 0) throw new Error("reverseTriangles: geometry groups are not supported");
  const index = geo.index;
  if (index) {
    const a = index.array;
    if (a.length % 3 !== 0) throw new Error("reverseTriangles: index count is not a multiple of 3");
    for (let i = 0, j = a.length - 3; i < j; i += 3, j -= 3)
      for (let k = 0; k < 3; k++) {
        const t = a[i + k]!;
        a[i + k] = a[j + k]!;
        a[j + k] = t;
      }
    index.needsUpdate = true;
    return geo;
  }
  const n = geo.getAttribute("position").count;
  if (n % 3 !== 0) throw new Error("reverseTriangles: vertex count is not a multiple of 3");
  const a = n > 65535 ? new Uint32Array(n) : new Uint16Array(n);
  for (let t = 0; t < n; t += 3) {
    const src = n - 3 - t;
    a[t] = src;
    a[t + 1] = src + 1;
    a[t + 2] = src + 2;
  }
  geo.setIndex(new THREE.BufferAttribute(a, 1));
  return geo;
}

const one = (mesh: THREE.Mesh): THREE.Material => {
  if (Array.isArray(mesh.material)) throw new Error(`deferToTier: "${mesh.name}" has a material array`);
  return mesh.material;
};

/**
 * 把一档的全部网格放进推迟档，画面与"它们都不设 renderOrder"时逐像素相同。一档只调用一次，把这一档的网格一次给全（先后随意）。
 *
 * 道理：两个片元深度相等时（共面的面；两个面相交或相接的那条线上的取样点——24 位深度下这样的平局到处都有），谁留下只取决于先后：
 * 默认的 LEQUAL 下后画的赢。这些网格原来在 content 之前画（它们的材质创建得早），所以平局时输给 content；它们之间、以及同一个网格的三角面之间，后画的赢。
 * 只改 renderOrder 把它们挪到后面，平局就全反过来了（实测每个机位翻 0–189 个像素）。要保持每个取样点的胜负不变，三件事一起做：
 *   1. 材质用 depthFunc = LESS：平局时输给已经画上去的东西（content，以及先画的推迟网格）。这里只检查，不替调用方改——
 *      共享缓存里的材质别处还在用。用 env/cel.ts 的 celDeferredMaterial / celDeferredFor，或给自己的 ShaderMaterial 设 depthFunc。
 *   2. 档内的网格顺序反过来：LESS 下先画的赢，所以原来最后画的要最先画。"原来的先后"就是 three 的默认规则：材质创建的先后，同材质按网格创建的先后。
 *   3. 每个网格内三角面的顺序也反过来，理由同上（同一个网格里的墙角、相邻的天花板块、相交的叶片之间也有平局）。
 * 于是每个取样点上留下的仍然是"深度最小的片元里，原来最后画的那个"。档与档之间同理：更靠后的档原来画得更早。renderOrder.test.ts 用一个深度测试的小模型核对了这条规则。
 *
 * 规则管不到的一处：content 里有几个网格的材质和 trim / vines 共用同一个槽位、创建得比某些 trim 材质早，原来画在那些 trim 之前
 * （家具批次的 leaf、leafOlive、woodHoney，以及相对窗帘杆托 / 软木板的 woodDark、brass）；现在它们和这些 trim 平局时改由它们赢。
 * 它们与那些 trim 不相接：2026-11-25 用 14 张截图和 300 多个随机机位核对，没有一个像素变化。
 */
export function deferToTier(tier: DeferredTier, meshes: readonly THREE.Mesh[]): void {
  const legacy = [...meshes].sort((a, b) => one(a).id - one(b).id || a.id - b.id);
  const n = legacy.length;
  legacy.forEach((mesh, i) => {
    const mat = one(mesh);
    if (mat.depthFunc !== THREE.LessDepth || !mat.depthTest || !mat.depthWrite || mat.transparent)
      throw new Error(`deferToTier: "${mesh.name}" needs an opaque, depth-tested, depth-writing material with depthFunc = LessDepth (ties must lose to what is already drawn)`);
    // 同材质的两个网格，three 先按离相机的远近排、再按创建先后；位置相同它们才总是按创建先后。
    const prev = legacy[i - 1];
    if (prev && one(prev) === mat && !prev.position.equals(mesh.position))
      throw new Error(`deferToTier: "${prev.name}" and "${mesh.name}" share a material but sit at different positions (their order would depend on the camera)`);
    mesh.renderOrder = RENDER_ORDER[tier] + (n - 1 - i) / n;
    reverseTriangles(mesh.geometry);
  });
}
