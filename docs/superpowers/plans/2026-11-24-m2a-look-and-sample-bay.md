# M2a：画风基础与窗边样板 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把灰盒换成最终画风的"地基"，画风以项目所有者给的两张参考图为准（暖色水彩绘本，见第 0.5 节）：调色板驱动的着色加一层水彩晕染与纸纹、暖棕色描边、天空与海、木框大窗和木墙裙、窗外藤架投下的斑驳阳光、Blender 资产管线——并用它做出一面完整的窗边样板（8 个面海座位那面墙，对应参考图 2），由 critic 和项目所有者确认画风后再铺满全场（M2b）。

**Architecture:** 每种材质在 `palette.ts` 里声明亮面 / 背光 / 深背光三个颜色，光（只剩一盏白色太阳）只负责选带；选出的颜色上再叠一层可以整体关掉的水彩层（晕染、纸纹、木纹）。所有 GLB 不带贴图，材质名就是色板槽位名；运行时按槽位把静态家具合并成每槽一个网格，描边是合并后的反向外壳。海、沙、天是不受光的 shader，海和沙共用一份"海床高度 + 水位"代码。

**Tech Stack:** three.js r187（`MeshLambertMaterial` + `onBeforeCompile`、`ShaderMaterial`、`GLTFLoader`）、TypeScript、Vitest、Playwright 工具（`npm run shots | gate | e2e`）、Blender 5.2 命令行（`blender -b -P`）。

**本计划之后（不在范围内）：** M2b = 其余全部家具与装饰、Tripo 展示件（椰子树、龟背竹、灯塔小岛）、帆船与海鸥、全场 critic 循环与验收。M2b 的计划在本计划的样板通过之后再写。

---

## 0. 全局约定（每个任务都适用）

**仓库：** `C:\dev\seaside-study-room`。从 `master` 开分支 `m2a-look`，所有任务在这个分支上依次提交。**永远不要 `git add` 根目录下未跟踪的 `bgm/` 和 `sound/`**；不提交 `shots/`、`dist/`、`blender/out/`。不打 tag。

**坐标：** x 向东，z 向南（朝海），y 向上，米。yaw 的前方是 `(sin yaw, cos yaw)`，yaw = 0 面朝 +z。

**三条"只在一处"：**
- 尺寸和位置只在 `src/layout.ts`。
- 灯只在 `src/env/lights.ts`。
- 颜色只在 `src/env/palette.ts`（任何其他文件里出现十六进制颜色字面量都算缺陷，测试辅助的黑白除外）。

**阴影的硬规则**（来自 M1，写在 `src/env/lights.ts` 注释里，本计划新增的所有几何都要守）：
- 阴影通道渲染背面，正偏移约 1.5 cm。
- 投影的实体最薄处 ≥ 2 cm；更薄的要么 `castShadow = false`，要么做厚。不要用 `shadowSide = DoubleSide`。
- 受阳光照射的表面下方 1.5 cm 内不能有重合面或内部面。贴在墙上的东西（窗框、踢脚线、软木板）要**插进墙里至少 2 cm**，或者与墙面完全不接触。
- 阴影贴图只渲染一次：所有静态内容加完之后再设 `renderer.shadowMap.needsUpdate = true`。

**代码风格：** 注释用中文；提交信息用英文 conventional 格式，并以执行者会话惯用的 `Co-Authored-By` 行结尾。先读要改的文件再改。

**测试纪律：**
- 能写成断言的结论都写成单测（Vitest，测试与源码同目录，`*.test.ts`，node 环境——不能用 DOM / canvas）。
- 不许为了变绿而删测试、跳过测试、放宽区间。`tools/gate.json` 的任何改动都要在它的 `changelog` 里加一条带日期的记录（改了什么、为什么、改动前后的读数）。
- 新的安全网要证明它会咬人：做一次故意弄坏的变异，确认它失败，再恢复。报告里写明做了哪个变异。

**每个任务结束前按顺序跑：**

```
npx vitest run
npx tsc --noEmit
npm run gate
npm run e2e
npm run shots
git status --short        # 只应剩下 ?? bgm/ 和 ?? sound/
```

然后**用 Read 工具打开截图看**（任务里会点名看哪几张、看什么）。工具脚本有 120 秒看门狗；`npm run e2e` 接近这个时长时可以放后台跑。

**Blender：** 可执行文件 `C:\Program Files\Blender Foundation\Blender 5.2\blender.exe`。只用命令行无界面模式：

```
"C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" -b -P blender/build_furniture.py -- --only chair_spindle_low
```

Blender 5.2 的 API 名字以实际为准：不确定某个算子或参数时，用 `blender -b --python-expr "import bpy; print([p.identifier for p in bpy.ops.export_scene.gltf.get_rna_type().properties])"` 这类一行命令查，不要猜。

**报告格式（每个任务）：** 状态（DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT）；改了哪些文件；加了哪些测试；变异结果；验证命令的数字（测试数、gate 读数、绘制调用与三角面、e2e 条数）；每张截图里看到了什么；提交哈希；没做或有疑虑的事。没跑的检查不要写成跑过。

---

## 0.5 参考图与实测目标（画风的判定依据）

项目所有者给了两张参考图，存放在 `docs/reference/`：

- `ref-1-library.webp`：海边图书室全景——蜂蜜色木书架和长桌、温莎椅、大幅矩形木框窗、白纱窗帘、黄铜台灯、绣球花，地板上是透过藤叶的斑驳阳光。
- `ref-2-window-counter.webp`：面海的窗边长台——木托架台面、一排矮背温莎椅、木墙裙，两侧是书架和窗帘。**这几乎就是我们的窗边样板。**

画风是**暖色水彩绘本**，不是平涂色块。写计划时量到的数字（1672×941，亮度 = 0.2126R + 0.7152G + 0.0722B）：

| 量 | 参考 1 | 参考 2 |
|---|---|---|
| 整幅平均亮度 / 标准差 | 167 / 46 | 163 / 47 |
| 整幅平均 R−B（暖度） | +66 | +35 |
| 亮度 ≥ 253 / < 40 的像素 | 0.04 % / 0.09 % | 0.12 % / 0.02 % |
| 木头（墙裙、书架、桌面）中位色 | `#ca8447` `#ae7b4d` | `#a45f29` `#b98962` |
| 木头受光处（75–95 分位） | `#dc9958` → `#fef1d2` | `#f3a656` → `#feeac0` |
| 木头背光处（5–25 分位） | `#6a4223` → `#946036` | `#87440f` → `#97541f` |
| 地板 背光 / 中位 / 受光 | `#b27a50` / `#ce9e76` / `#fef0cf` | `#c37b3f` / `#d38f57` / `#fedda0` |
| 窗帘中位色 | `#f4c68d` | `#f1cfa4` |
| 天空 顶 → 地平线 | `#91cae9` → `#c5dfeb` | `#6cb5fa` → `#b2d6fa` |
| 海 远 → 近岸 | `#6bb5da` → `#addbd5` | `#4eb8ec` → `#a6d6e4` |
| 云 白 / 暗部 | `#efebe8` / `#d6dfe4` | `#eeebf1` / `#d9e2f1` |
| 最暗的 1 %（墨线） | `#5c300c` | `#693308` |
| 24 px 小块内的亮度标准差 | 天 6，海 13，地板 28，书架 34 | 天 5，海 17，墙裙 42，受光地板 20 |

从这些数字读出来、并且本计划照做的五件事：

1. **主色是饱和的蜂蜜色木头**，不是奶油色抹灰。木头的中位色 R−B 在 +110 到 +125；受光与背光相差 50–80 级亮度（远大于灰盒阶段的 40）。画面平均亮度只有 165 左右——"明亮"来自阳光斑块、天空和海，而不是把墙刷白。
2. **表面不是平的**：小块内标准差 5–40。每种材质都要有水彩的晕染（低频明暗起伏）和纸纹；木头有顺纹的笔触；海有沿岸方向的笔触和白浪线。
3. **光是斑驳的**：阳光透过窗外的藤叶落在地板和桌面上，这是气氛的核心。用真实的叶片当投影体烘进那张一次性阴影贴图，运行时不花钱。
4. **建筑是木框的大矩形窗**（不是拱窗、不是白框），窗下是木墙裙，窗间墙被白纱窗帘遮住。
5. **墨线是暖棕色**（`#5c300c` 一带），天和海是饱和的蓝（天顶 B−R ≈ 140）。

诚实的界限：这是把一张水彩画近似成可以走动的 3D 场景，不会逐笔一致。物体内部的线条（椅背的细杆、书脊、墙裙的板缝）靠建模细节做出来，不靠贴图。

**判定方法：** critic 拿这两张图当参考；`tools/stats.mjs` 把我们的截图和参考图的上述统计并排打印出来（诊断用，不是门——取景不同，整幅统计不能直接卡死）。灯光参考场景（`?ref=1`）里关掉水彩层，用来做"颜色原样到屏"的精确检查。

---

## 文件结构总览

新增：

| 文件 | 职责 |
|---|---|
| `docs/reference/*.webp` | 项目所有者给的两张画风参考图（已放入） |
| `src/env/cel.ts` (+test) | 水彩材质：槽位 → 三色，注入选带逻辑和水彩层（晕染、纸纹）；木纹与地板拼缝变体 |
| `src/world/vines.ts` (+test) | 窗外藤架与叶片（斑驳阳光的投影体） |
| `tools/stats.mjs` | 把截图和参考图的整幅统计并排打印（诊断用） |
| `src/env/outline.ts` (+test) | 描边法线、反向外壳材质、合并外壳 |
| `src/env/clock.ts` | 环境时间与截图冻结时刻 `STILL_T` |
| `src/env/shore.ts` (+test) | 海床高度（JS 与 GLSL 同源）、水位函数 |
| `src/env/outdoor.ts` | 天空穹顶、云、沙滩、海；`createOutdoor(scene)` 返回 `{ update(t) }` |
| `src/world/fixtures.ts` (+test) | 座位"家具类型"表：拾取半径、是否自带椅子、悬停圈位置 |
| `src/world/hover.ts` | 悬停圆环（从 `graybox.ts` 挪出） |
| `src/world/architecture.ts` (+test) | 踢脚线、窗框与竖梃、门套、天花梁、软木板的盒子清单与合并网格 |
| `src/world/assetSpecs.ts` | 每件资产的预期尺寸、面数预算、座面高 |
| `src/world/assets.ts` | GLB 加载（重试一次）、材质名 → 槽位、拆成零件 |
| `src/world/placements.ts` (+test) | 布局 → 摆放清单（纯函数） |
| `src/world/batch.ts` (+test) | 按槽位合并静态家具、合并描边外壳 |
| `src/world/contact.ts` (+test) | 家具底部接触贴片 |
| `src/world/assets.test.ts` | 资产门：读 GLB 的 JSON 块做校验 |
| `src/exports.test.ts` | 把色板和布局导出成 `blender/*.json`（文件快照） |
| `blender/lib/kit.py` | 建模工具函数 |
| `blender/build_furniture.py` | 资产构建入口 |
| `blender/palette.json`、`blender/layout.json` | 由 `npm run exports` 生成，提交进库 |
| `public/assets/models/furniture.glb`、`furniture.manifest.json` | Blender 产物，提交进库 |
| `docs/critic-brief-m2.md` | M2 的 critic 须知 |

修改：`src/layout.ts`、`src/env/palette.ts`、`src/env/lights.ts`、`src/env/sun.ts`、`src/world/shell.ts`、`src/world/graybox.ts`、`src/world/picking.ts`、`src/world/refscene.ts`、`src/avatar/placeholder.ts`、`src/app/{scene,main,hooks,shots,probes}.ts`、`tools/{gate.mjs,gate.json,capture.mjs,e2e.mjs}`、`README.md`、设计文档 §4.3。

删除：`src/env/toon.ts`、`src/env/backdrop.ts`（内容并入 `outdoor.ts`）。

---

### Task 1：结构准备（座位家具类型、悬停环、拾取器）

最终代码审查指出的三处会和 M2 打架的结构，先改掉。**这个任务不改变任何画面**：截图应与改动前逐像素相同。

**Files:**
- Modify: `src/layout.ts`、`src/world/picking.ts`、`src/world/graybox.ts`、`src/app/main.ts`、`src/app/scene.ts`、`src/app/hooks.ts`
- Create: `src/world/fixtures.ts`、`src/world/fixtures.test.ts`、`src/world/hover.ts`
- Test: `src/layout.test.ts`、`src/world/world.test.ts`

- [ ] **Step 1：给 `Seat` 加 `fixture` 字段**

`src/layout.ts`：

```ts
/** 座位所在的家具类型。拾取半径、要不要单独画椅子、悬停圈放哪，都按它查（见 world/fixtures.ts）。 */
export type Fixture = "chair" | "chairLow" | "armchair" | "stool" | "bean" | "sofa" | "lounger";
export type Seat = {
  id: string;
  kind: "study" | "rest";
  group: string;
  fixture: Fixture;
  pos: Vec2;
  yaw: number;
  approach: Vec2;
  seatHeight: number;
};
```

`seat()` 辅助函数在 `group` 后面加一个 `fixture: Fixture` 参数，所有调用点补上：`win-*` → `"chairLow"`，`tblA-*` / `tblB-*` → `"chair"`，`read-*` → `"armchair"`，`stool-*` → `"stool"`，`bean-*` → `"bean"`，`sofaA-*` / `sofaB-*` → `"sofa"`，`lounger-*` → `"lounger"`。

- [ ] **Step 2：写 `fixtures.ts` 的失败测试**

`src/world/fixtures.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { LAYOUT } from "../layout";
import { FIXTURES } from "./fixtures";

describe("fixtures", () => {
  it("pins the documented pick radii", () => {
    expect(FIXTURES.chair.pickRadius).toBe(0.35);
    expect(FIXTURES.chairLow.pickRadius).toBe(0.35);
    expect(FIXTURES.armchair.pickRadius).toBe(0.35);
    expect(FIXTURES.stool.pickRadius).toBe(0.35);
    expect(FIXTURES.bean.pickRadius).toBe(0.5);
    expect(FIXTURES.sofa.pickRadius).toBe(0.75);
    expect(FIXTURES.lounger.pickRadius).toBe(1.15);
  });
  it("fixtures whose seat is part of a larger piece put the hover ring at the approach point", () => {
    for (const f of ["sofa", "bean", "lounger"] as const) expect(FIXTURES[f].ringAt).toBe("approach");
    for (const f of ["chair", "chairLow", "armchair", "stool"] as const) expect(FIXTURES[f].ringAt).toBe("seat");
  });
  it("every seat in the layout uses a known fixture and groups never mix fixtures", () => {
    const byGroup = new Map<string, string>();
    for (const s of LAYOUT.seats) {
      expect(FIXTURES[s.fixture]).toBeDefined();
      expect(byGroup.get(s.group) ?? s.fixture).toBe(s.fixture);
      byGroup.set(s.group, s.fixture);
    }
  });
});
```

Run: `npx vitest run src/world/fixtures.test.ts` → FAIL（模块不存在）。

- [ ] **Step 3：实现 `fixtures.ts`**

```ts
import { type Fixture } from "../layout";

export type FixtureInfo = {
  /** 家具表面落点离座位水平距离不超过这个值，就算点中该座位。 */
  pickRadius: number;
  /** 灰盒阶段是否单独画一把占位椅（沙发、躺椅的座位在家具本体上，不另画）。 */
  ownChair: boolean;
  /** 悬停圈放在座位上，还是放在入座接近点（座位埋在家具体积里时）。 */
  ringAt: "seat" | "approach";
};

/** 用 Record<Fixture, …>：新增一种 Fixture 而忘了在这里登记，类型检查直接报错。 */
export const FIXTURES: Record<Fixture, FixtureInfo> = {
  chair: { pickRadius: 0.35, ownChair: true, ringAt: "seat" },
  chairLow: { pickRadius: 0.35, ownChair: true, ringAt: "seat" },
  armchair: { pickRadius: 0.35, ownChair: true, ringAt: "seat" },
  stool: { pickRadius: 0.35, ownChair: true, ringAt: "seat" },
  bean: { pickRadius: 0.5, ownChair: false, ringAt: "approach" },
  sofa: { pickRadius: 0.75, ownChair: false, ringAt: "approach" },
  lounger: { pickRadius: 1.15, ownChair: false, ringAt: "approach" },
};
```

- [ ] **Step 4：让 `picking.ts` 和 `graybox.ts` 用这张表**

- `picking.ts`：删掉 `PICK_RADIUS` 和 `DEFAULT_PICK_RADIUS`；`seatPickRadius(seat)` 返回 `FIXTURES[seat.fixture].pickRadius`。
- `graybox.ts`：删掉 `CHAIR_GROUPS` 和 `RING_AT_APPROACH`；"要不要画椅子"用 `FIXTURES[s.fixture].ownChair`；豆袋分支用 `s.fixture === "bean"`；窗边矮椅背用 `s.fixture === "chairLow"`。
- 把 `createHoverRing` 和 `hoverRingAnchor` 原样搬到新文件 `src/world/hover.ts`（`hoverRingAnchor` 改用 `FIXTURES[seat.fixture].ringAt`），`graybox.ts` 不再导出它们；`src/app/scene.ts`、`src/app/main.ts` 和测试改从 `../world/hover` 导入。
- `world.test.ts` 里钉住半径常量的旧测试删掉（已由 `fixtures.test.ts` 接管），其余用到 `seatPickRadius` 的测试保持。

- [ ] **Step 5：拾取器支持"一件家具是一组子网格"**

GLB 加载出来是 `Group`，目前 `intersectObjects(targets, false)` 加按对象身份判断，子网格永远点不中。先写失败测试（加到 `src/world/world.test.ts` 的拾取 `describe` 里）：

```ts
it("picks a seat when the furniture is a group of child meshes", () => {
  const seatA = LAYOUT.seats.find((s) => s.id === "tblA-n-2")!;
  const child = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.06, 0.44));
  child.position.set(seatA.pos.x, seatA.seatHeight, seatA.pos.z);
  const group = new THREE.Group();
  group.add(child);
  group.updateMatrixWorld(true);
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 100);
  camera.position.set(seatA.pos.x, 3, seatA.pos.z + 0.01);
  camera.lookAt(seatA.pos.x, seatA.seatHeight, seatA.pos.z);
  camera.updateMatrixWorld(true);
  const picker = new Picker(camera, { floors: [], walls: [], furniture: [group], seats: LAYOUT.seats });
  expect(picker.pick(0, 0)).toEqual({ kind: "seat", seatId: "tblA-n-2" });
});
```

实现：`Picker` 构造时把三类根对象各自登记到 `Map<Object3D, "floor" | "wall" | "furniture">`；`pick` 用 `intersectObjects(this.targets, true)`，对第一个命中对象沿 `parent` 向上找到第一个登记过的根，按它的类别走原来的三条分支。其余规则不变（只看第一个命中）。

- [ ] **Step 6：钩子里带上 `fixture`**

`src/app/hooks.ts` 的 `__world().seats` 每项加 `fixture: s.fixture`（类型声明同步）。

- [ ] **Step 7：验证画面没变**

改动前先存一份基线：`npm run shots` 后把 `shots/` 复制到临时目录（scratchpad，不要放进仓库）；改完再跑 `npm run shots`，用一段 Python（PIL）或 Node 脚本逐张比较，**11 张必须逐像素相同**。跑全套验证。

- [ ] **Step 8：提交**

```
git add src && git commit -m "refactor(world): seat fixtures table, hover ring module, group-aware picker"
```

---

### Task 2：调色板 v2 与水彩材质（单元层，不接入场景）

**Files:**
- Modify: `src/env/palette.ts`
- Create: `src/env/palette.test.ts`、`src/env/cel.ts`、`src/env/cel.test.ts`

这个任务结束时旧的 `PALETTE` 导出仍然保留（场景还在用），Task 3 才切换。

- [ ] **Step 1：写调色板契约的失败测试**

`src/env/palette.test.ts`。亮度一律用 `0.2126 R + 0.7152 G + 0.0722 B`（sRGB 字节）。

```ts
import { describe, expect, it } from "vitest";
import { FLAT, SLOTS, type Cel, type SlotName } from "./palette";

const rgb = (hex: number) => ({ r: (hex >> 16) & 255, g: (hex >> 8) & 255, b: hex & 255 });
const luma = (hex: number) => {
  const { r, g, b } = rgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const entries = Object.entries(SLOTS) as Array<[SlotName, Cel]>;
/** 冷色或中性槽位：不要求 R ≥ B。 */
const COOL: ReadonlySet<SlotName> = new Set(["fabricSage", "leaf", "petalBlue", "bookBlue", "refGrey", "placeholder", "placeholderAvatar"]);

describe("palette contract", () => {
  it("every slot steps down lit → shade → deep by at least 6 luma", () => {
    for (const [name, c] of entries) {
      expect(luma(c.lit) - luma(c.shade), `${name} lit−shade`).toBeGreaterThanOrEqual(6);
      expect(luma(c.shade) - luma(c.deep), `${name} shade−deep`).toBeGreaterThanOrEqual(6);
    }
  });
  it("no colour clips: every channel ≤ 250 (so the gate's ≥ 253 check only ever sees bugs)", () => {
    const all = [...entries.flatMap(([n, c]) => [[`${n}.lit`, c.lit], [`${n}.shade`, c.shade], [`${n}.deep`, c.deep]] as const), ...Object.entries(FLAT)];
    for (const [name, hex] of all) {
      const { r, g, b } = rgb(hex as number);
      expect(Math.max(r, g, b), String(name)).toBeLessThanOrEqual(250);
    }
  });
  it("no dead black: every band of every slot has luma ≥ 60", () => {
    for (const [name, c] of entries) expect(luma(c.deep), name).toBeGreaterThanOrEqual(60);
  });
  it("warm slots never turn bluish in shade (R ≥ B in all three bands)", () => {
    for (const [name, c] of entries) {
      if (COOL.has(name)) continue;
      for (const hex of [c.lit, c.shade, c.deep]) expect(rgb(hex).r, name).toBeGreaterThanOrEqual(rgb(hex).b);
    }
  });
  // 下面几条来自参考图的实测（计划第 0.5 节）：主色是饱和的蜂蜜色木头，明暗对比大，天和海是饱和的蓝。
  it("reference — wood is saturated honey and its sunlit / shaded sides are far apart", () => {
    for (const slot of ["woodHoney", "floor"] as const) {
      const s = rgb(SLOTS[slot].shade);
      expect(luma(SLOTS[slot].lit) - luma(SLOTS[slot].shade), `${slot} lit−shade`).toBeGreaterThanOrEqual(45);
      expect(luma(SLOTS[slot].lit) - luma(SLOTS[slot].shade), `${slot} lit−shade`).toBeLessThanOrEqual(85);
      expect(s.r - s.b, `${slot} shade R−B`).toBeGreaterThanOrEqual(90);
      expect(luma(SLOTS[slot].shade), `${slot} shade luma`).toBeGreaterThanOrEqual(135);
      expect(luma(SLOTS[slot].shade), `${slot} shade luma`).toBeLessThanOrEqual(170);
    }
  });
  it("reference — plaster and curtains are warm cream, lighter than the wood around them", () => {
    for (const slot of ["wall", "ceiling", "fabricCream"] as const) {
      const s = rgb(SLOTS[slot].shade);
      expect(luma(SLOTS[slot].shade), slot).toBeGreaterThanOrEqual(205);
      expect(s.r - s.b, `${slot} R−B`).toBeGreaterThanOrEqual(45);
      expect(luma(SLOTS[slot].shade), slot).toBeGreaterThan(luma(SLOTS.woodHoney.lit));
    }
  });
  it("reference — the sky and the far sea are saturated blue, the sea pales toward the shore", () => {
    expect(rgb(FLAT.skyTop).b - rgb(FLAT.skyTop).r).toBeGreaterThanOrEqual(110);
    expect(rgb(FLAT.seaFar).b - rgb(FLAT.seaFar).r).toBeGreaterThanOrEqual(120);
    expect(luma(FLAT.seaFar)).toBeLessThan(luma(FLAT.seaMid));
    expect(luma(FLAT.seaMid)).toBeLessThan(luma(FLAT.seaNear));
    expect(luma(FLAT.skyTop)).toBeLessThan(luma(FLAT.skyHorizon));
    expect(luma(FLAT.sandWet)).toBeLessThan(luma(FLAT.sandDry));
    expect(luma(FLAT.cloudShade)).toBeLessThan(luma(FLAT.cloud));
  });
  it("reference — the ink line is a warm dark brown", () => {
    const o = rgb(FLAT.outline);
    expect(o.r).toBeGreaterThan(o.g);
    expect(o.g).toBeGreaterThan(o.b);
  });
  it("the outline is dark and no two slots are the same triple", () => {
    expect(luma(FLAT.outline)).toBeLessThanOrEqual(80);
    const seen = new Set(entries.map(([, c]) => `${c.lit}/${c.shade}/${c.deep}`));
    expect(seen.size).toBe(entries.length);
  });
});
```

Run → FAIL（`SLOTS`、`FLAT` 不存在）。

- [ ] **Step 2：重写 `palette.ts`**

保留现有的 `PALETTE` 导出不动（文件末尾，标注"Task 3 删除"），在它前面加：

```ts
/**
 * 全项目的颜色都从这里取。渲染器不做 tone mapping，下面的值原样到达屏幕。
 *
 * 受光的表面用 SLOTS：每个槽位自己声明三个颜色，光只负责选哪一个（见 env/cel.ts）：
 *   lit   —— 太阳直射到的地方
 *   shade —— 没被直射、但朝向窗和天空的面（室内大部分墙面、地板、家具顶面）
 *   deep  —— 没被直射、且背对窗和天空的面（天花板、南墙内侧、家具朝北的侧面）
 * 改颜色只改这里；任何一条关系被破坏，palette.test.ts 会失败。所有通道 ≤ 250。
 */
export type Cel = { lit: number; shade: number; deep: number };
const cel = (lit: number, shade: number, deep: number): Cel => ({ lit, shade, deep });

export const SLOTS = {
  wall: cel(0xfaecd0, 0xf1d5ac, 0xe2c092),
  ceiling: cel(0xfaedd4, 0xf3dab4, 0xe9cda2),
  floor: cel(0xf9cf8e, 0xd39662, 0xb47a48),
  /** 接触贴片：家具脚下那一圈更暗的地板。 */
  floorContact: cel(0xd39662, 0xb47a48, 0x9a6236),
  deck: cel(0xf6dcae, 0xd8ab78, 0xbc8c5a),
  /** 主色：墙裙、窗框、台面、桌椅、书架。中位色取自参考图的木头（#ca8447 一带）。 */
  woodHoney: cel(0xf7c683, 0xcf8e52, 0xa8642c),
  woodDark: cel(0xc98a4e, 0x9c5a24, 0x7a4216),
  woodWhite: cel(0xf8f1e2, 0xe9dfca, 0xd9cdb4),
  /** 窗帘和坐垫。 */
  fabricCream: cel(0xfaf0dc, 0xf4cf9c, 0xe4b47e),
  fabricSage: cel(0xc5d6a6, 0xa3bb86, 0x87a06e),
  fabricCoral: cel(0xf0a892, 0xd98c78, 0xc07664),
  leaf: cel(0xc2dc78, 0x86b85a, 0x5f9648),
  petalBlue: cel(0xc8dcf6, 0x9dbde8, 0x7fa2d6),
  petalWhite: cel(0xfaf8ec, 0xe8e4d0, 0xd0d0b8),
  ceramic: cel(0xfaf6ec, 0xe6dccb, 0xcdbfa8),
  terracotta: cel(0xdf9a72, 0xc47f5a, 0xa96a4a),
  brass: cel(0xf4cf6a, 0xd0a044, 0xa87a2c),
  paper: cel(0xf9f3e6, 0xebe2d0, 0xdbd0ba),
  bookBlue: cel(0xbcd4ea, 0x98b6d6, 0x7c9abc),
  bookRose: cel(0xf4c4c0, 0xdca29e, 0xc08682),
  cork: cel(0xdcb88a, 0xc4a074, 0xae8a62),
  /** 灯光参考球；参考方块的棋盘格贴图乘在它上面。 */
  refGrey: cel(0xb4b4b4, 0x8c8c8c, 0x767676),
  /** 占位物专用：不属于最终色板的淡紫色，一眼看得出是临时的。 */
  placeholder: cel(0xd9cbf0, 0xc0b0e0, 0xa898cc),
  placeholderAvatar: cel(0xbcaae6, 0xa392d4, 0x8c7cc0),
} as const satisfies Record<string, Cel>;
export type SlotName = keyof typeof SLOTS;
export const isSlotName = (s: string): s is SlotName => Object.prototype.hasOwnProperty.call(SLOTS, s);
/** 用木纹变体的槽位（见 env/cel.ts 的 celFor）。 */
export const WOOD_SLOTS: ReadonlySet<SlotName> = new Set(["floor", "deck", "woodHoney", "woodDark"]);

/** 不受光的颜色：天、海、沙、云、灯泡、描边、界面元素。天、海、云、墨线取自参考图的实测值。 */
export const FLAT = {
  skyTop: 0x6cb5fa,
  skyHorizon: 0xbcdaf6,
  cloud: 0xf0ecea,
  cloudShade: 0xd8e0ee,
  seaFar: 0x4eb8ec,
  seaMid: 0x63cae7,
  seaNear: 0xa6d6e4,
  foam: 0xf6faf8,
  foamSoft: 0xd4f2f0,
  glint: 0xfaf6e0,
  sandDry: 0xf6e2b6,
  sandWet: 0xdcbf8e,
  /** 亮着的灯泡 / 灯罩内侧：GLB 里材质名 pal.glow 的零件用它，不受光。 */
  lampGlow: 0xfae8a8,
  outline: 0x5c300c,
  hoverRing: 0xfafafa,
} as const;
```

这些是**起始值**，取自参考图的实测（第 0.5 节），写计划时已按测试里的每条关系手算过一遍（亮度：woodHoney 203.6 / 151.5 / 110.4，floor 211.2 / 159.2 / 130.7，wall 237.0 / 216.0 / 195.9，ceiling 238.0 / 220.6 / 207.9）。测试里的关系是约束，具体色值后面由 critic 循环调整。跑 `npx vitest run src/env/palette.test.ts` → PASS；若某条关系不满足，调色值而不是调测试。

- [ ] **Step 3：写 `cel.ts` 的失败测试**

`src/env/cel.test.ts`：

```ts
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { CEL_AMBIENT, PAINT_UNIFORMS, celFor, celMaterial, injectFragment, injectVertex, setPaint } from "./cel";
import { SLOTS } from "./palette";

const FRAG = "#include <common>\nvoid main() {\n\tvec3 outgoingLight = vec3(0.0);\n\t#include <opaque_fragment>\n}";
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
    expect(() => injectFragment("void main() {}")).toThrow(/opaque_fragment/);
    expect(() => injectVertex("void main() {}")).toThrow(/common/);
  });
  it("the ambient direction is a unit vector pointing up and toward the sea", () => {
    expect(CEL_AMBIENT.length()).toBeCloseTo(1, 6);
    expect(CEL_AMBIENT.y).toBeGreaterThan(0.5);
    expect(CEL_AMBIENT.z).toBeGreaterThan(0);
  });
  it("all cel programs share one cache key per variant", () => {
    expect(celMaterial("wall").customProgramCacheKey()).toBe(celMaterial("floor").customProgramCacheKey());
  });
});
```

Run → FAIL。

- [ ] **Step 4：实现 `cel.ts`**

动手前打开 `node_modules/three/src/renderers/shaders/ShaderLib/meshlambert.glsl.js` 和 `ShaderChunk/lights_lambert_pars_fragment.glsl.js` 确认下面用到的名字仍然存在：`#include <common>`、`#include <project_vertex>`、`#include <opaque_fragment>`、变量 `diffuseColor`、`reflectedLight.directDiffuse`、`normal`、`outgoingLight`、`transformed`。（r187 已核对：`RE_Direct_Lambert` 是 `directDiffuse += dotNL * lightColor * RECIPROCAL_PI * diffuseColor`，`outgoingLight` 在 `<opaque_fragment>` 之前已声明，只能赋值。）

```ts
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
 *   纸纹 —— 贴在屏幕上的细颗粒（2 像素一格），像画纸；
 *   木纹 —— 仅 wood / planks 变体：顺着木头方向拉长的笔触。
 * 幅度取自参考图（小块内标准差：天 5–6，木头 20–40，其中大半来自光影和建模细节）。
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
/** 水彩层的幅度（相对亮度的 ± 一半）：晕染、纸纹、木纹。起始值，由 critic 循环对照参考图调。 */
export const PAINT = { wash: 0.1, grain: 0.045, wood: 0.14 } as const;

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
// 纸纹：屏幕空间，2 像素一格，返回 ±0.5
float paintGrain(vec2 frag) { return paintHash(floor(frag * 0.5)) - 0.5; }
// 晕染：两个倍频的表面噪声，返回 ±0.5
float paintWash(vec2 q) { return paintNoise(q * 0.8) * 0.6 + paintNoise(q * 2.3 + 7.0) * 0.4 - 0.5; }
`;

function replaceOnce(src: string, anchor: string, replacement: string): string {
  if (!src.includes(anchor)) throw new Error(`cel: shader anchor not found: ${anchor} (three.js changed its Lambert shader?)`);
  return src.replace(anchor, replacement);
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
  m.customProgramCacheKey = () => "cel-v1";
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
```

注意 `celMod` 的各项是"相对亮度的偏移"，最后一次性乘上去并受 `uPaint` 控制：`uPaint = 0` 时输出严格等于调色板的颜色（灯光参考场景的精确检查依赖这一点）。

在 `cel.test.ts` 里再加两条：

```ts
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
```

（测试文件顶部的导入补上 `PAINT_UNIFORMS, celFor, setPaint`。）

Run: `npx vitest run src/env` → PASS。`npx tsc --noEmit` 干净。

- [ ] **Step 5：提交**

```
git add src/env && git commit -m "feat(env): palette slots with lit/shade/deep and the cel material"
```

---

### Task 3：全场景切到水彩材质；只留一盏太阳；重写灯光门

**Files:**
- Modify: `src/env/lights.ts`、`src/env/lights.test.ts`、`src/env/palette.ts`（删旧 `PALETTE`）、`src/world/{shell,graybox,refscene,hover}.ts`、`src/avatar/placeholder.ts`、`src/env/backdrop.ts`、`src/app/hooks.ts`、`tools/gate.mjs`、`tools/gate.json`、`tools/e2e.mjs`（若引用了灯名）、设计文档 §4.3、`docs/critic-brief.md`（第 3 节第 4 条加"已被 M2 取代"的一句）
- Delete: `src/env/toon.ts`

- [ ] **Step 1：灯**

`src/env/lights.ts`：
- `LIGHT = { sun: Math.PI }`，类型 `Record<"sun", number>`。太阳颜色 `0xffffff`。**删除 hemi 和 fill**（`Lights` 类型只剩 `sun` 和 `scale`）。
- 文件头的大段注释重写：说明太阳是白色、强度 π 是为了让 `directDiffuse` 等于 `N·L × shadow`（cel 材质的 key）；它只决定"哪里算被直射"，不决定任何颜色；室内亮度改 `palette.ts`。删掉"过曝预算"那一段（不再适用）。**保留** `buildingBounds`、`fitSunShadow`、偏移常量及其全部注释和美术规则。
- `src/env/lights.test.ts`：把钉住三盏灯的测试改成钉住新状态——`LIGHT.sun === Math.PI`、太阳颜色 `0xffffff`、太阳方向来自 `sunDir()`、**场景里只有一盏灯**（`scene.traverse` 数 `isLight` 的对象，等于 1）。注释保留"改它要重跑 gate、记 changelog、重看截图"。阴影拟合相关的测试不动。

- [ ] **Step 2：所有受光材质换成 `celMaterial`**

| 位置 | 槽位 |
|---|---|
| `shell.ts` 墙 | `wall` |
| `shell.ts` 天花板 | `ceiling` |
| `shell.ts` 室内地板 | `floor`（本任务先用 `"plain"`，拼缝在 Task 8 打开） |
| `shell.ts` 露台地板 | `deck` |
| `graybox.ts` | `placeholder` |
| `placeholder.ts` 小人身体和头 | `placeholderAvatar`；鼻子用 `woodDark` |
| `refscene.ts` 球 | `refGrey` |
| `refscene.ts` 方块 | `celMaterialWithMap("refGrey", checker())`，棋盘格两色改成 `#ffffff` 和 `#9a9a9a`（贴图乘在槽位颜色上；R 不为 0） |

`backdrop.ts` 的三个平色改用 `FLAT.skyHorizon` / `FLAT.sandDry` / `FLAT.seaMid`；`hover.ts` 的圆环用 `FLAT.hoverRing`。然后删掉 `palette.ts` 里的旧 `PALETTE` 和整个 `toon.ts`，`git grep -n "PALETTE\|toonMaterial\|twoStepRamp" -- src` 必须为空。`git grep -nE "0x[0-9a-fA-F]{6}" -- src ':!src/env/palette.ts' ':!*.test.ts'` 应只剩 `lights.ts` 的 `0xffffff` 和 `cel.ts` 的 `0xffffff`。

- [ ] **Step 3：钩子**

`src/app/hooks.ts`：
- 新增 `__palette(): { slots: Record<string, { lit: [number, number, number]; shade: [...]; deep: [...] }>; flat: Record<string, [number, number, number]> }`，返回 sRGB 字节（直接从十六进制拆，不经过 `THREE.Color`）。加进 `HOOK_NAMES` 和类型声明。
- 新增 `__frameHash(): string`：渲染一帧，对 `readPixels` 的字节做 FNV-1a，返回十六进制串。用于确定性检查（Task 5 用）。
- `__setLight` 的类型随 `LightName` 自动收窄为 `"sun"`。
- 水彩层开关：参考模式（`?ref=1`）启动时调用 `setPaint(false)`；正常页面带 `?paint=0` 时也关掉（对比用）。新增钩子 `__paint(on: boolean)`。

- [ ] **Step 4：灯光门加"调色板精确匹配"**

`tools/gate.mjs` 新增一种检查 `palette`（加进 `SHOT_KEYS` 并做配置校验：必须是对象；键必须是该机位 `probes` 里有的探针；值是 `"槽位.带"` 字符串或这种字符串的数组；槽位和带名在运行时对照页面的 `__palette()` 校验，未知的算失败）。执行时：探针实测的 `r, g, b` 与期望颜色**每个通道相差 ≤ 该机位的 `paletteTol`**（可选键，默认 2；值是数组时，与其中任一个匹配即可）；`paletteTol` 为默认值时还要求该探针 `sd ≤ 1.5`。参考场景关着水彩层，用默认的 2 做精确比对；正常场景开着水彩层（晕染 ± 5 %、纸纹 ± 2 %），用 `paletteTol: 14`，它验证的是"选对了带"，不是逐级精确。输出一行 `ok  palette floorSun = floor.lit rgb(246,212,160)`。

`tools/gate.json` 整体改成下面这样（`changelog` 在原有条目后**追加**一条，不要删旧条目；`notes` 末尾加一句"2026-11-24 起颜色由调色板决定：探针用 palette 检查做精确匹配，亮度区间只是期望值 ± 4；目标 A–C 的关系在 src/env/palette.test.ts"）：

```json
{
  "maxProbeSd": 10,
  "minBackgroundDistance": 30,
  "lights": ["sun"],
  "shots": {
    "ref": {
      "url": "/?ref=1",
      "probeSource": "__refProbes",
      "probes": {
        "floorSun": [207, 216],
        "floorShade": [155, 164],
        "cubeShadow": [155, 164],
        "wallShade": [212, 220],
        "sphereLit": [176, 184],
        "sphereDark": [114, 144]
      },
      "palette": {
        "floorSun": "floor.lit",
        "floorShade": "floor.shade",
        "cubeShadow": "floor.shade",
        "wallShade": "wall.shade",
        "sphereLit": "refGrey.lit",
        "sphereDark": ["refGrey.shade", "refGrey.deep"]
      },
      "equal": [{ "a": "cubeShadow", "b": "floorShade", "maxDiff": 1 }],
      "frame": { "pctOver253Max": 0.2, "pctUnder40Max": 0.5, "pctChannelOver253Max": 0.2 },
      "perLightTable": true
    },
    "library-overview": {
      "url": "/",
      "probeSource": "__sceneProbes",
      "probes": {
        "ceiling": [194, 222],
        "southPier": [182, 210],
        "midWall": [182, 210]
      },
      "palette": {
        "ceiling": "ceiling.deep",
        "southPier": "wall.deep",
        "midWall": "wall.deep"
      },
      "paletteTol": 14,
      "frame": { "meanMin": 140, "pctOver253Max": 0.2, "pctUnder40Max": 0.5, "pctChannelOver253Max": 0.2 },
      "budget": { "callsMax": 60, "trianglesMax": 150000 },
      "perLightTable": true
    }
  }
}
```

参考机位的亮度区间是按起始色板算的期望值 ± 4；`library-overview` 开着水彩层，区间是期望值 ± 14。`meanMin` 先填 140（参考图整幅平均亮度约 165），跑出实测值后改成"实测 − 12，但不低于 140"，写进 changelog。**如果某个探针匹配的带和上表不一样**（例如 `wallShade` 读到的是 `wall.deep`），不要改 json 去迁就：先算那一面的法线与 `CEL_AMBIENT` 的点积，确认是着色器错了还是上表错了，在报告里写清楚。

changelog 新条目的 `why` 要写明：M1 的 ladders / warmth / channels 检查编码的目标 A–E 现在由 `palette.test.ts` 的契约（A、B、C）、`palette` 精确匹配（颜色原样到屏）和 frame 检查（E）承担；目标 D（球有形体）由 `refGrey` 的 lit / shade 两带差 ≥ 6 的契约承担。

- [ ] **Step 5：验证这道新门会咬人**

依次做三个变异，各跑一次 `npm run gate`，确认失败后恢复：
1. `cel.ts` 的 `FRAG_BODY` 里把 `uShade` 和 `uDeep` 对调 → `wallShade` / `ceiling` 的 palette 检查失败。
2. `lights.ts` 太阳强度改成 `Math.PI * 0.5` → `floorSun` 仍应通过吗？**算一下再跑**：朝上的面 key = 0.669 × 0.5 = 0.33 > 0.2，仍是 lit；朝东的面 0.31 × 0.5 = 0.157 < 0.2 变成背光。门里没有朝东受光面的探针，所以这个变异**预期存活**——它由 `lights.test.ts` 钉住强度的单测接住（跑 `npx vitest run src/env/lights.test.ts` 确认失败）。
3. `palette.ts` 把 `floor.shade` 改亮 30 → `palette.test.ts` 里"木头明暗相差 ≥ 45"那条失败（单测），gate 的 `floorShade` 也失败。

- [ ] **Step 6：同步文档**

- 设计文档 §4.3：把"1 盏平行光 + 1 盏半球光""`MeshToonMaterial` + 两级渐变贴图"两条改成现在的做法（一盏白色太阳只负责选带；每个槽位 lit / shade / deep 三色；`MeshLambertMaterial` + 注入），并在文档头的"修订"里加一行日期说明。
- `docs/critic-brief.md` 第 3 节第 4 条末尾加一句："（M2 起灯光与色调的做法已更换，见 `docs/critic-brief-m2.md`；本条只对 M1 截图成立。）"
- `README.md` 若提到三盏灯或 toon 材质，同步。

- [ ] **Step 6b：参考图对比工具**

`tools/stats.mjs`：用 `tools/lib/harness.mjs` 开一个空白页，把传入的图片文件（PNG / WebP）逐个画到 canvas 上读回像素，打印每张的平均亮度、亮度标准差、平均 R−B、亮度 ≥ 253 与 < 40 的像素百分比，以及 8×8 分块后各块内亮度标准差的中位数（"表面有多不平"）。`npm run stats` = `node tools/stats.mjs docs/reference/*.webp shots/*.png`（通配符在脚本里自己展开，Windows 的 shell 不展开）。它只打印，不判定。第一次运行时核对参考图的读数与计划第 0.5 节一致（167 / 46 / +66 和 163 / 47 / +35）。

- [ ] **Step 7：全套验证并看截图**

`library-overview.png`、`ref.png`、`third-person.png`、`seated-window.png`、`terrace.png`。要看到：墙是暖奶油色，地板是饱和的蜂蜜色，窗格光斑与背光地板的对比明显（约 50 级亮度）；表面有轻微的晕染和纸纹——不是死平的色块，也不是一片噪点；占位盒朝北的侧面比顶面深一档（deep 带在起作用）；没有色带光晕或虚线接缝。另外用 `?paint=0` 手动截一张 `library-overview` 对比，确认关掉后是纯平色（`ref.png` 本来就是关着的）。跑 `npm run stats`，把我们各机位的数字和参考图的并排写进报告。e2e 里"context 恢复"那条检查仍要通过。

- [ ] **Step 8：提交**

```
git add -A src tools docs README.md && git commit -m "feat(env): palette-driven cel shading everywhere, sun-only lighting, exact-colour gate"
```

（`git add -A` 限定在这几个路径；提交前 `git status --short` 确认没有带上 `bgm/`、`sound/`。）

---

### Task 4：描边（反向外壳）

**Files:**
- Create: `src/env/outline.ts`、`src/env/outline.test.ts`
- Modify: `src/world/graybox.ts`、`src/avatar/placeholder.ts`、`src/world/refscene.ts`、`src/app/scene.ts`、`src/app/main.ts`（resize 时更新视口 uniform）

设计文档 §4.2：角色和家具有深棕色细描边，墙面和地面不描边。

- [ ] **Step 1：失败测试**

`src/env/outline.test.ts`：

```ts
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { injectOutlineVertex, outlineHull, withOutlineNormals } from "./outline";

describe("outline", () => {
  it("gives every vertex at the same position the same unit normal (hard edges would split the hull)", () => {
    const g = withOutlineNormals(new THREE.BoxGeometry(1, 1, 1));
    const p = g.getAttribute("position");
    const n = g.getAttribute("outlineNormal");
    const seen = new Map<string, THREE.Vector3>();
    for (let i = 0; i < p.count; i++) {
      const key = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(4)).join(",");
      const v = new THREE.Vector3(n.getX(i), n.getY(i), n.getZ(i));
      expect(v.length()).toBeCloseTo(1, 5);
      const prev = seen.get(key);
      if (prev) expect(v.distanceTo(prev)).toBeLessThan(1e-5);
      else seen.set(key, v);
      // 中心在原点的立方体：角点的外壳法线就是角点方向
      expect(v.dot(new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i)).normalize())).toBeCloseTo(1, 4);
    }
    expect(seen.size).toBe(8);
  });
  it("does not modify the input geometry", () => {
    const src = new THREE.BoxGeometry(1, 1, 1);
    withOutlineNormals(src);
    expect(src.getAttribute("outlineNormal")).toBeUndefined();
  });
  it("merges several geometries into one hull mesh that neither casts nor receives shadows", () => {
    const a = new THREE.BoxGeometry(1, 1, 1).translate(2, 0, 0);
    const b = new THREE.SphereGeometry(0.5, 8, 6);
    const hull = outlineHull([a, b]);
    expect(hull.isMesh).toBe(true);
    expect(hull.castShadow).toBe(false);
    expect(hull.receiveShadow).toBe(false);
    expect((hull.material as THREE.Material).side).toBe(THREE.BackSide);
    expect(hull.geometry.getAttribute("outlineNormal").count).toBe(hull.geometry.getAttribute("position").count);
  });
  it("throws when the vertex shader anchors are missing", () => {
    expect(() => injectOutlineVertex("void main() {}")).toThrow();
  });
});
```

- [ ] **Step 2：实现**

```ts
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { FLAT } from "./palette";

/** 描边宽度：在 720 像素高的画面上是 OUTLINE_PX 像素，随画面高度等比放大；但换算到世界里不超过 OUTLINE_MAX_WORLD 米（远处的小物件不会被描成一团）。 */
export const OUTLINE_PX = 1.6;
export const OUTLINE_MAX_WORLD = 0.03;

const uniforms = {
  uOutlineNdc: { value: (OUTLINE_PX * 2) / 720 }, // 屏幕高度方向上的 NDC 宽度，与分辨率无关
  uOutlineAspect: { value: 16 / 9 },
  uOutlineMaxWorld: { value: OUTLINE_MAX_WORLD },
};

/** 窗口缩放时调用：只需要宽高比（宽度按画面高度的比例定义，换分辨率不用改）。 */
export function setOutlineAspect(aspect: number): void {
  uniforms.uOutlineAspect.value = aspect;
}

/**
 * 复制一份几何体并加上 outlineNormal 属性：同一位置的所有顶点取它们面法线的平均。
 * 硬边模型（方盒、倒角）的顶点法线在棱上是分开的，直接沿它外扩，外壳会在每条棱上裂开。
 */
export function withOutlineNormals(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source.clone();
  for (const name of Object.keys(g.attributes)) if (name !== "position") g.deleteAttribute(name);
  const p = g.getAttribute("position");
  const sums = new Map<string, THREE.Vector3>();
  const keys: string[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const seenPerVertex = new Map<string, Set<string>>();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    n.copy(b).sub(a).cross(c.clone().sub(a));
    if (n.lengthSq() < 1e-16) n.set(0, 0, 0);
    else n.normalize();
    const face = `${n.x.toFixed(3)},${n.y.toFixed(3)},${n.z.toFixed(3)}`;
    for (const v of [a, b, c]) {
      const key = `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`;
      keys.push(key);
      // 同一个平面被拆成两个三角形时只算一次，否则角点法线会偏向三角形多的那个面
      let faces = seenPerVertex.get(key);
      if (!faces) seenPerVertex.set(key, (faces = new Set()));
      if (faces.has(face)) continue;
      faces.add(face);
      const sum = sums.get(key);
      if (sum) sum.add(n);
      else sums.set(key, n.clone());
    }
  }
  const out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const s = sums.get(keys[i]!)!;
    const u = s.lengthSq() > 1e-12 ? s.clone().normalize() : new THREE.Vector3(0, 1, 0);
    out.set([u.x, u.y, u.z], i * 3);
  }
  g.setAttribute("outlineNormal", new THREE.BufferAttribute(out, 3));
  return g;
}

export function injectOutlineVertex(src: string): string {
  if (!src.includes("#include <common>") || !src.includes("#include <project_vertex>")) throw new Error("outline: vertex shader anchors not found");
  return src
    .replace(
      "#include <common>",
      "#include <common>\nattribute vec3 outlineNormal;\nuniform float uOutlineNdc;\nuniform float uOutlineAspect;\nuniform float uOutlineMaxWorld;",
    )
    .replace(
      "#include <project_vertex>",
      /* glsl */ `#include <project_vertex>
{
	vec4 oClip = projectionMatrix * vec4(normalize(normalMatrix * outlineNormal), 0.0);
	vec2 oDir = oClip.xy / max(length(oClip.xy), 1e-6);
	float worldPerNdc = gl_Position.w / projectionMatrix[1][1];
	float ndc = min(uOutlineNdc, uOutlineMaxWorld / max(worldPerNdc, 1e-4));
	gl_Position.xy += oDir * vec2(1.0 / uOutlineAspect, 1.0) * ndc * gl_Position.w;
}`,
    );
}

let material: THREE.MeshBasicMaterial | null = null;
export function outlineMaterial(): THREE.MeshBasicMaterial {
  if (!material) {
    material = new THREE.MeshBasicMaterial({ color: FLAT.outline, side: THREE.BackSide });
    material.name = "outline";
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = injectOutlineVertex(shader.vertexShader);
    };
    material.customProgramCacheKey = () => "outline-v1";
  }
  return material;
}

/** 把若干几何体（已在同一坐标系里）合并成一个描边外壳网格。 */
export function outlineHull(geometries: THREE.BufferGeometry[]): THREE.Mesh {
  const merged = mergeGeometries(geometries.map(withOutlineNormals));
  if (!merged) throw new Error("outline: mergeGeometries failed");
  const mesh = new THREE.Mesh(merged, outlineMaterial());
  mesh.name = "outline";
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}
```

注意 `oClip.xy` 的 x 分量已经被投影矩阵除过宽高比，所以归一化后的方向在屏幕上不是等长的——`vec2(1/aspect, 1)` 把它换回"以画面高度为单位"的等宽。实现后**量一下**：在 `?ref=1` 里放大截图数方块轮廓线的像素宽度，水平边和竖直边应相同（±0.5 px）、约为 `OUTLINE_PX × 实际画面高度 / 720`。不相同就修这段数学，把量到的数字写进报告。

- [ ] **Step 3：接入**

- `graybox.ts`：`buildGraybox` 返回 `{ mesh, outline }`（`outline = outlineHull([merged])`）；`scene.ts` 两个都加进场景；拾取目标只用 `mesh`。
- `placeholder.ts`：小人 `group` 里加一个外壳子网格（身体 + 头的几何体按各自位置平移后传给 `outlineHull`），随小人一起移动和隐藏。
- `refscene.ts`：球和方块各带外壳（验证曲面和硬边两种情况）。
- `main.ts` 的 `resize` 里调用 `setOutlineAspect(camera.aspect)`。

- [ ] **Step 4：验证并看截图**

`ref.png`（球的轮廓线连续等宽；方块八个角没有缺口）、`third-person.png`（小人有描边）、`library-overview.png`（占位盒有描边，墙和地板没有）。gate 的绘制调用应增加 2–3 个，仍远低于 60。若 `ref` 机位的探针因为描边落进取样圆盘而 `sd` 超限，**挪探针或确认探针本来就该离轮廓更远**，不要放宽 `sd`。

- [ ] **Step 5：提交**

```
git add src && git commit -m "feat(env): inverted-hull outlines with screen-constant width for props and the avatar"
```

---

### Task 5：环境时钟、天空、云

**Files:**
- Create: `src/env/clock.ts`、`src/env/outdoor.ts`、`src/env/outdoor.test.ts`
- Modify: `src/env/backdrop.ts`（本任务后只剩沙和海两块平面，Task 6 删除）、`src/app/{scene,main,hooks}.ts`、`tools/gate.mjs`、`tools/gate.json`

- [ ] **Step 1：环境时钟**

`src/env/clock.ts`：

```ts
/** 截图和测量时环境动画（云、海）冻结在这个时刻（秒）。它是构图的一部分：改它等于改所有截图。 */
export const STILL_T = 12;
/** 随时间变化的环境内容。t 是环境时间（秒），由主循环累计；截图时固定为 STILL_T。 */
export type Animated = { update(t: number): void };
```

`main.ts`：主循环里维护 `envTime`（未冻结时 `+= dt`），每帧 `outdoor.update(envTime)`。`hooks.ts` 的 `__shot` 在渲染前调用 `ctx.outdoor.update(STILL_T)`（`HookContext` 加 `outdoor: Animated`）。

- [ ] **Step 2：云的布局（纯函数，可测）**

`src/env/outdoor.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { CLOUD_FIELD, cloudAt, cloudLayout } from "./outdoor";

describe("clouds", () => {
  it("lays out the same clouds for the same seed", () => {
    expect(cloudLayout(7)).toEqual(cloudLayout(7));
    expect(cloudLayout(7)).not.toEqual(cloudLayout(8));
  });
  it("keeps every cloud above the horizon band and south of the building", () => {
    for (const c of cloudLayout(7)) {
      expect(c.y).toBeGreaterThanOrEqual(CLOUD_FIELD.yMin);
      expect(c.z).toBeGreaterThanOrEqual(CLOUD_FIELD.zMin);
      expect(c.width).toBeGreaterThan(20);
    }
  });
  it("drifts east and wraps inside the field", () => {
    const c = cloudLayout(7)[0]!;
    const span = CLOUD_FIELD.xMax - CLOUD_FIELD.xMin;
    for (const t of [0, 100, 10_000]) {
      const x = cloudAt(c, t);
      expect(x).toBeGreaterThanOrEqual(CLOUD_FIELD.xMin);
      expect(x).toBeLessThan(CLOUD_FIELD.xMax);
    }
    expect(cloudAt(c, 10)).toBeCloseTo(((c.x - CLOUD_FIELD.xMin + 10 * c.speed) % span) + CLOUD_FIELD.xMin, 6);
  });
});
```

实现要点（`outdoor.ts`）：
- `CLOUD_FIELD = { xMin: -260, xMax: 300, yMin: 45, yMax: 110, zMin: 220, zMax: 380, count: 6 }`；`cloudLayout(seed)` 用 mulberry32 生成 `{ x, y, z, width, speed (0.25–0.6 m/s), shape }`；`cloudAt(c, t)` 做带回绕的平移。
- 天空：半径 500 的球（`BackSide`，`depthWrite: false`，`renderOrder = -1`，`frustumCulled = false`），`ShaderMaterial` 按视线方向的 y 在 `FLAT.skyHorizon` 和 `FLAT.skyTop` 之间插值：`mix(horizon, top, pow(clamp(dir.y, 0.0, 1.0), 0.55))`；y < 0 的部分用地平线色。片元里拼接 `PAINT_GLSL`（从 `cel.ts` 导入，uniform 用同一个 `PAINT_UNIFORMS` 对象），最后把颜色乘上 `1.0 + paintGrain(gl_FragCoord.xy) * uPaintAmt.y * uPaint`——参考图的天空小块内标准差是 5–6，不是纯平的。`onBeforeRender` 里把球心设为相机位置。片元着色器末尾要有 `#include <colorspace_fragment>`（并在开头 `#include <common>`），颜色 uniform 用 `new THREE.Color(hex)`——这样屏幕上读到的正好是色板值。`scene.background` 仍设为 `FLAT.skyHorizon`（灯光门的"离背景色距离"检查要用）。
- 云：每朵一张朝北的平面（法线朝 −z，面向建筑），贴一张程序化 `CanvasTexture`（在浏览器里画：一排互相重叠的圆 + 平底，两个值：`FLAT.cloud` 和下半部偏冷的 `FLAT.cloudShade`——参考图里云的暗部是淡蓝紫；两个值的分界和云的外缘都带一点噪声起伏，不要几何上完美的圆弧）。相邻的圆步进 ≤ 0.78 个半径；平底矩形的上下边从圆推出来（下边 = 最高的那个圆底，上边 = 最低的那个圆心），不要独立取值。材质 `MeshBasicMaterial({ map, alphaTest: 0.5, transparent: false })`——用 alphaTest 而不是混合，避免透明排序问题。贴图 `colorSpace = SRGBColorSpace`。3 种形状的贴图共用，6 朵云 = 6 个绘制调用（可接受；若想省，合并成一个网格、在顶点着色器里按 uniform 时间平移）。
- `createOutdoor(scene): Animated`：创建天空和云，`update(t)` 里移动云。

- [ ] **Step 3：门里加确定性检查**

`gate.mjs` 新增机位键 `deterministic: true`：`__shot` 之后取一次 `__frameHash()`，等 400 ms 再取一次，两次必须相同。`gate.json` 给 `library-overview` 加 `"deterministic": true`（changelog 记一条：环境开始有动画，截图必须冻结在 `STILL_T`）。变异验证：`__shot` 里去掉 `outdoor.update(STILL_T)` 且让冻结时仍累加 `envTime` → 检查失败。

- [ ] **Step 4：验证并看截图**

`terrace.png`、`seated-window.png`、`lounge-window.png`：天空有从地平线到天顶的渐变；云是平底、圆顶、两个值，边缘清晰，没有露出矩形边；云不压在海平线上。连跑两次 `npm run shots`，同名截图逐像素相同。

- [ ] **Step 5：提交**

```
git add src tools && git commit -m "feat(env): environment clock frozen for shots, gradient sky dome and drifting clouds"
```

---

### Task 6：沙滩、海、共用的水位

**Files:**
- Modify: `src/layout.ts`（加 `SHORE`）、`src/env/outdoor.ts`、`src/app/shots.ts`（新机位 `sea`）、`src/app/probes.ts`（海景探针）、`src/app/hooks.ts`、`tools/gate.json`、`docs/critic-brief.md` 无需改
- Create: `src/env/shore.ts`、`src/env/shore.test.ts`
- Delete: `src/env/backdrop.ts`

- [ ] **Step 1：海岸的尺寸进 `layout.ts`**

```ts
/** 室外地形（只有 z 方向的剖面）：建筑周围一圈平的沙地，往南是匀坡，坡到 floorMin 为止。 */
export const SHORE = {
  /** 平沙地的高度（略低于室内地面）。 */
  apronY: -0.03,
  /** 从这里往南开始下坡。南墙在 z = 10。 */
  apronZ: 10.6,
  /** 每米下降多少。 */
  slope: 0.045,
  /** 静水时水线所在的 z（沙与海的分界），离南墙 4 m。 */
  shorelineZ: 14,
  /** 海床最深处。 */
  floorMin: -3,
  /** 沙滩和海在 x 方向的中心（建筑 x 范围的中点）。 */
  centerX: 11.5,
} as const;
```

所有用到 `SHORELINE_Z`、`11.5` 的地方改引用 `SHORE`；`layout.test.ts` 里守着海岸线的断言同步改名。

- [ ] **Step 2：失败测试**

`src/env/shore.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { SHORE } from "../layout";
import { SEA_LEVEL, SHORE_GLSL, beachHeight, washAt, waterlineZ, wetEdgeZ } from "./shore";

describe("shore", () => {
  it("is flat around the building and slopes down toward the sea", () => {
    expect(beachHeight(0)).toBe(SHORE.apronY);
    expect(beachHeight(SHORE.apronZ)).toBe(SHORE.apronY);
    expect(beachHeight(SHORE.apronZ + 1)).toBeCloseTo(SHORE.apronY - SHORE.slope, 9);
    expect(beachHeight(1000)).toBe(SHORE.floorMin);
  });
  it("puts the still waterline exactly at the layout's shoreline", () => {
    expect(SEA_LEVEL).toBeCloseTo(beachHeight(SHORE.shorelineZ), 9);
    expect(waterlineZ(0)).toBeCloseTo(SHORE.shorelineZ, 9);
  });
  it("the wash moves the waterline by less than a metre either way", () => {
    for (let t = 0; t < 400; t += 0.37) {
      const z = waterlineZ(washAt(t));
      expect(z).toBeGreaterThan(SHORE.shorelineZ - 1);
      expect(z).toBeLessThan(SHORE.shorelineZ + 1);
    }
  });
  it("wet sand never reaches the dry-sand probe band (at least 1.2 m of dry sand south of the apron)", () => {
    for (let t = 0; t < 400; t += 0.37) expect(wetEdgeZ(washAt(t))).toBeGreaterThan(SHORE.apronZ + 1.2);
  });
  it("the GLSL copy is generated from the same constants", () => {
    for (const v of [SHORE.apronY, SHORE.apronZ, SHORE.slope, SHORE.floorMin]) expect(SHORE_GLSL).toContain(v.toFixed(4));
  });
});
```

- [ ] **Step 3：实现 `shore.ts`**

```ts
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
/** 海和沙两个着色器共用的 GLSL：海床高度、噪声、带扇贝边的海床。 */
export const SHORE_GLSL = /* glsl */ `
float shoreBeach(float z) {
	return max(${f(SHORE.floorMin)}, ${f(SHORE.apronY)} - max(0.0, z - ${f(SHORE.apronZ)}) * ${f(SHORE.slope)});
}
float shoreHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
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
```

- [ ] **Step 4：沙和海的网格与着色器（`outdoor.ts`）**

沙：一个沿 z 分段的条带网格，顶点 z 取 `[-60, SHORE.apronZ, SHORE.apronZ + (SHORE.apronY - SHORE.floorMin) / SHORE.slope, 430]`，y 取 `beachHeight(z)`，x 从 `centerX − 320` 到 `centerX + 320`。`ShaderMaterial`（不受光，不参与阴影；建筑的影子落不到沙上，这是已知限制）：

```glsl
// fragment（开头 #include <common>，并拼接 SHORE_GLSL 和 cel.ts 的 PAINT_GLSL；uniform 合并 PAINT_UNIFORMS）
uniform vec3 uDry; uniform vec3 uWet; uniform float uLevel;   // uLevel = SEA_LEVEL + wash
varying vec3 vWorld;
void main() {
	// 湿沙：水位以上 SHORE_WET_MARGIN 以内（潮水刚退的那一带），边缘跟着扇贝形的水线走
	float wet = step(shoreFloor(vWorld.xz), uLevel + SHORE_WET_MARGIN);
	vec3 col = mix(uDry, uWet, wet);
	col *= 1.0 + (paintWash(vWorld.xz * 0.6) * uPaintAmt.x + paintGrain(gl_FragCoord.xy) * uPaintAmt.y) * uPaint;
	gl_FragColor = vec4(col, 1.0);
	#include <colorspace_fragment>
}
```

海：一张水平面，`position.y` 每帧设为 `SEA_LEVEL + washAt(t)`，x 同沙，z 从 `SHORE.apronZ` 到 430。`ShaderMaterial`：

```glsl
uniform vec3 uFar; uniform vec3 uMid; uniform vec3 uNear; uniform vec3 uFoam; uniform vec3 uFoamSoft; uniform vec3 uGlint;
uniform float uLevel; uniform float uTime; uniform vec2 uSunXZ;   // uSunXZ：指向太阳的水平单位向量
varying vec3 vWorld;
void main() {
	float dist = distance(cameraPosition.xz, vWorld.xz);
	float depth = uLevel - shoreFloor(vWorld.xz);
	if (depth < 0.0) discard;                                   // 沙面露出水的地方
	float off = max(0.0, vWorld.z - SHORE_Z);                   // 离静水线多远（m）；SHORE_Z 由 SHORE_GLSL 提供
	// 由近到远：近岸浅青 → 青蓝 → 远处天蓝（参考图实测的三个色）。原作的海是平滑过渡，不是色带。
	vec3 col = mix(uNear, uMid, smoothstep(2.0, 26.0, off));
	col = mix(col, uFar, smoothstep(26.0, 140.0, off));
	// 笔触：沿岸方向拉长的明暗条纹，随浪缓慢移动；远处淡出（参考图的海小块内标准差 13–17）
	float n = shoreNoise(vWorld.xz * 0.21);
	float stroke = shoreNoise(vec2(vWorld.x * 0.16, vWorld.z * 1.9 - uTime * 0.22)) - 0.5;
	col *= 1.0 + stroke * 0.16 * (1.0 - smoothstep(60.0, 220.0, dist)) * uPaint;
	// 向岸推进的白浪线：成段的，不是连续的直线；远处退化
	float lod = 1.0 - smoothstep(30.0, 90.0, dist);
	float broken = step(0.45, shoreNoise(vWorld.xz * vec2(0.5, 0.2) + 3.0));
	float crest = smoothstep(0.90, 0.97, sin(off * 0.75 - uTime * 0.6 + n * 5.0)) * step(off, 34.0) * (0.35 + 0.65 * broken);
	col = mix(col, uFoam, crest * lod * 0.85);
	// 水边的沫：两个具名的值
	col = mix(col, uFoamSoft, step(depth, 0.03));               // 约 0.67 m 宽
	col = mix(col, uFoam, step(depth, 0.012));                  // 约 0.27 m 宽
	// 阳光反光：只在朝太阳方向的一条扇形里，由拉长的格子噪声给出成片的短划
	vec2 toFrag = normalize(vWorld.xz - cameraPosition.xz);
	float inCone = step(0.93, dot(toFrag, uSunXZ));
	vec2 cell = floor(vec2(vWorld.x * 0.8, vWorld.z * 3.5) + vec2(0.0, floor(uTime * 1.5)));
	float glint = step(0.86, shoreHash(cell)) * inCone * step(26.0, off) * step(dist, 140.0) * step(20.0, dist);
	col = mix(col, uGlint, glint);
	col *= 1.0 + paintGrain(gl_FragCoord.xy) * uPaintAmt.y * uPaint;
	gl_FragColor = vec4(col, 1.0);
	#include <colorspace_fragment>
}
```

这是**起始版本**，各阈值由 critic 循环对照参考图调。规矩：白只有 `foam` / `foamSoft` 两个值；笔触、浪线、反光都是成片的形状，不要逐像素闪点；远处的细节按距离淡出；片元着色器同时拼接 `SHORE_GLSL` 和 `PAINT_GLSL`。颜色 uniform 全部来自 `FLAT`。`uTime` 和 `uLevel` 是海和沙**共享的同一个 uniform 对象**（`{ value }`），在 `outdoor.update(t)` 里各写一次。相机 `far` 是 600，海面延伸到 z = 430 足够。删除 `backdrop.ts`，`scene.ts` 只调用 `createOutdoor`。

- [ ] **Step 5：`sea` 机位与海景探针**

`shots.ts` 的 `SHOT_NAMES` 加 `"sea"`：站在露台中间朝正南看——位置 `(露台 x 中点, DIMS.eyeStand, 露台 z1 − 1.0)`，目标在正南 30 m、y = 0。`probes.ts` 加 `seaProbes(layout)` 返回两个世界点（由 `SHORE` 和 `beachHeight` 推出，不写死数字）：
- `sandDry`：`(露台 x 中点, beachHeight(z), z)`，`z = SHORE.apronZ + 0.9`（干沙带里；`shore.test.ts` 已保证湿沙带永远不越过 `apronZ + 1.2`，探针离它至少 0.3 m——把这条也写成 `probes.test.ts` 的断言）。
- `seaFar`：`(露台 x 中点 − 25, SEA_LEVEL, 150)`（远离阳光反光的扇形和白浪线，已经是远海色）。
测试断言两点都在该机位的画面内（用已有的 `projectToFrame`），且 `sandDry` 的视线不被栏杆扶手挡住（沿视线对 `shellSolidAt` 步进）。钩子 `__seaProbes()`。

`gate.json` 新增机位（changelog 记一条）：

```json
"sea": {
  "url": "/",
  "probeSource": "__seaProbes",
  "probes": { "sandDry": [213, 241], "seaFar": [148, 182] },
  "palette": { "sandDry": "flat.sandDry", "seaFar": "flat.seaFar" },
  "paletteTol": 22,
  "frame": { "pctOver253Max": 0.2, "pctUnder40Max": 0.5, "pctChannelOver253Max": 0.2 },
  "deterministic": true
}
```

（`palette` 检查支持 `flat.<名字>`；亮度区间按 `FLAT` 的起始值算，值变了同步改并记 changelog。）

- [ ] **Step 6：验证并看截图**

`sea.png`、`terrace.png`、`seated-window.png`、`seated-lounger.png`、`seated-longtable.png`。要看到：干沙 → 湿沙 → 白沫 → 近岸浅青 → 远处饱和的天蓝，颜色平滑过渡（对照参考图 2 的海）；海面上有沿岸方向的笔触和几道成段的白浪线；水线是扇贝形不是直线；地平线清晰；没有电视雪花一样的闪点；湿沙带里没有孤岛。用一段 Python 量 `seated-window.png` 里海带的像素高度并写进报告（M1 是 122 px；水面降到了地面以下 0.18 m，应当更高）。

- [ ] **Step 7：提交**

```
git add -A src tools && git commit -m "feat(env): beach profile, banded sea and wet sand sharing one water level; sea shot and probes"
```

---

### Task 7：窗外藤架与叶影（斑驳的阳光）

参考图气氛的核心是透过藤叶落在地板上的斑驳阳光。做法：在自习室每扇南窗外的上方架一个木藤架，上面铺一层叶片；叶片是真实的投影体，烘进那张一次性阴影贴图，运行时不花钱。从室内看，叶片出现在窗的顶部（像参考图那样），不挡海。

**几何关系（先算清楚再做）：** 太阳高度角 42°、方位角 25°，阳光每往北走 1 m 下降约 0.99 m。藤架在窗楣上方（y ≈ 3.05）向南挑出 0.9 m，所以它拦住的是从窗的**顶部约 0.85 m**（y 2.15–3.0）进来的光——对应地板光斑**靠北的三分之一**。光斑靠窗的三分之二仍是完整的阳光，窗边台面和座位不受影响。

**Files:**
- Modify: `src/layout.ts`（`VINES`）、`src/env/lights.ts`（阴影包围盒并入藤架）、`src/app/scene.ts`
- Create: `src/world/vines.ts`、`src/world/vines.test.ts`

- [ ] **Step 1：尺寸进布局**

```ts
/** 自习室南窗外的藤架：木梁高度、向南挑出多少、叶片的大小与覆盖率、藤条最低垂到多高。 */
export const VINES = {
  /** 藤架顶面的高度（窗楣在 3.0）。 */
  y: 3.05,
  /** 从南墙外皮向南挑出多少（m）。 */
  depth: 0.9,
  /** 每平方米藤架上的叶片数。 */
  density: 26,
  /** 叶片的长、宽、厚（m）。厚度 ≥ 2 cm：阴影规则要求投影体是有厚度的封闭体。 */
  leaf: [0.15, 0.1, 0.03],
  /** 垂下来的藤条：每扇窗几条，最低到多高。低于站立眼高 + 0.9 m 会切进视线，不允许。 */
  strands: 3,
  strandMinY: 2.2,
  seed: 11,
} as const;
```

- [ ] **Step 2：失败测试**

`src/world/vines.test.ts`。叶片用纯数据描述（中心、三个半轴、绕 y 的朝向、绕水平轴的倾角），测试里用解析的"射线对椭球"求交：

1. `vineLeaves(LAYOUT)` 对同一个种子返回相同结果；叶片数 ≈ `density × 藤架面积`（± 15 %）加藤条上的叶片。
2. 每片叶子都在南墙外皮以南至少 0.03 m、以南不超过 `depth + 0.1`；y ≥ `strandMinY`；x 落在某扇 `lib-s` 窗的范围内（两侧各放宽 0.2 m）。
3. **不挡海**：对每个窗边座位和每个长桌朝海的座位，从入座眼高出发、俯仰角在 −20° 到 +12° 之间、水平方向指向窗洞内任意一点的视线（各取 200 条随机视线），都不碰任何叶片和藤架木梁。
4. **斑驳确实出现在该出现的地方**：对每扇窗，用 `probes.ts` 的 `patchXAt` / `patchZRange` 取地板光斑；在光斑北侧三分之一里均匀取 400 个点，沿 `sunDir()` 发射线，被叶片或藤架挡住的比例在 **[0.30, 0.70]**；在光斑南侧一半里取 400 个点，被挡住的比例 **≤ 0.03**。
5. 藤架木梁和叶片整体的包围盒被 `vinesBounds(LAYOUT)` 完全包住。

变异验证：把 `density` 改成 2 → 第 4 条失败；把 `strandMinY` 改成 1.2 → 第 3 条失败。

- [ ] **Step 3：实现 `vines.ts`**

- `vineLeaves(layout): Leaf[]`（纯函数，mulberry32 伪随机）：每扇 `lib-s` 窗一块藤架矩形（x 取窗宽，z 从南墙外皮到外皮 + `depth`，y = `VINES.y`）；按 `density` 撒叶片，位置在矩形内均匀，y 在顶面上下 ± 0.06 抖动，朝向随机，倾角 ± 25°；再加 `strands` 条藤：从藤架前沿垂下，每 0.12 m 一片叶子，到 `strandMinY` 为止，x 位置避开窗中心 ± 0.75 m 之外的随机值会更自然——取窗两侧各三分之一的范围内。
- `trellisBoxes(layout)`：每扇窗两根托臂（截面 0.06 × 0.08，从墙面挑出，**埋入墙内 0.02**）和四根横条（截面 0.04 × 0.04，沿 x），槽位 `woodHoney`。
- `vinesBounds(layout): Aabb`。
- `buildVines(layout): THREE.Group`：叶片用同一个低面数椭球（`IcosahedronGeometry(1, 1)` 按半轴缩放，80 个三角面）逐片变换后合并成**一个**网格，材质 `celMaterial("leaf")`，`castShadow = receiveShadow = true`；木梁合并成一个网格，`celFor("woodHoney")`。两个绘制调用。不描边（太密，描出来是一团）。

- [ ] **Step 4：阴影贴图要盖住藤架**

藤架在南墙以南、朝太阳一侧，在建筑包围盒之外——不处理的话会被阴影相机的近平面裁掉，一片叶影都没有。`scene.ts` 里把传给 `createLights` 的包围盒改成 `buildingBounds(LAYOUT)` 与 `vinesBounds(LAYOUT)` 的并集（在 `lights.ts` 加一个导出的 `unionBounds(a, b)`；`buildingBounds` 上方那段说明盒外物体不投影的注释里补一句"藤架就是这样并进来的"）。参考模式（`?ref=1`）**不建藤架，也不并包围盒**——参考场景的阴影拟合保持和现在完全一样。

并入后阴影贴图的像素边长会变大一点：在测试里断言并入后的 `fitSunShadow(...).texel ≤ 0.0068`（现在是 0.0062；叶片宽 10 cm ≈ 15 个像素，够用），并把实际数字写进报告。偏移是按像素推导的，会自动跟着变。

- [ ] **Step 5：验证并看截图**

`library-overview.png`、`third-person.png`、`seated-window.png`、`seated-longtable.png`。要看到：地板光斑的北缘是一片叶影（成簇的小椭圆影子，有疏有密，不是规则的点阵，也不是一整块黑）；光斑靠窗的部分是干净的阳光；从室内看窗的顶部有一层黄绿色的叶子和几条垂下的藤，海带里没有任何叶子；窗边台面上没有叶影。放大看叶影的边缘：是连续的小形状，没有碎成虚线（碎了说明叶片比阴影像素小太多，把叶片放大或把密度降下来）。gate 全过，读数不变（参考场景没有藤架）。把 `seated-window.png` 的海带像素高度再量一次，不应变小。

- [ ] **Step 6：提交**

```
git add src && git commit -m "feat(world): vine trellis outside the sea windows — real leaf casters for dappled sunlight"
```

---

### Task 8：建筑细部（木窗框、墙裙、窗帘杆、门套、天花梁、地板拼缝、栏杆、软木板）

**Files:**
- Modify: `src/layout.ts`（`Wall.finish`）、`src/world/shell.ts`、`src/app/scene.ts`、`src/app/probes.ts` / `probes.test.ts`
- Create: `src/world/architecture.ts`、`src/world/architecture.test.ts`

参考场景（`?ref=1`）**不加**本任务的任何细部，地板也不开拼缝：它是量灯和量色的干净环境，竖梃的影子会穿过光斑、拼缝会抬高探针的 sd。

- [ ] **Step 1：墙的饰面**

`Wall` 加可选字段 `finish?: "plaster" | "rail"`（默认 `"plaster"`）；`rail-s`、`rail-e` 设为 `"rail"`。`buildShell` 按饰面把墙合并成两个网格：`plaster` → `celMaterial("wall")`，`rail` → `celMaterial("woodWhite")`。`Shell.walls` 改为 `THREE.Mesh[]`（拾取、`scene.ts`、测试同步）。室内地板在非参考模式下用 `celMaterial("floor", "planks")`，露台用 `celMaterial("deck", "planks")`（`buildShell(layout, { planks: boolean })`）。

- [ ] **Step 2：细部的盒子清单（纯函数）与测试**

`architecture.ts` 导出 `architectureBoxes(layout): Array<{ slot: SlotName; min: V3tuple; max: V3tuple; part: string }>` 和 `buildArchitecture(layout): THREE.Group`（按槽位合并成网格，材质用 `celFor(slot)`，`castShadow = receiveShadow = true`（窗帘杆除外），不描边）。尺寸常量集中在文件顶部并导出：

| 部件 | 规格 | 槽位 |
|---|---|---|
| 木墙裙 | 自习室四面墙的室内一侧，从地面到 0.70 m（与南窗窗台齐平）：底板露出墙面 0.025、**埋入墙内 0.02**；每 0.6 m 一根竖向板条（宽 0.05，再露出 0.012、埋入底板 0.02）；顶上一根压条（高 0.04，露出 0.035）。门洞处断开 | `woodHoney` |
| 踢脚线 | 没有墙裙的墙（休息室）：高 0.12，露出 0.02、埋入 0.02，门洞处断开 | `woodHoney` |
| 窗框 | 截面 0.07 × 0.07 的木条贴在洞口四周的侧壁内，**埋入侧壁 0.02**（洞口每边净减 0.05） | `woodHoney` |
| 窗台板 | 厚 0.04，盖住窗台顶面并向室内挑出 0.03；底面埋入窗台 0.02 | `woodHoney` |
| 竖梃 | 自习室南窗：正中一根，宽 0.05，从窗台到窗楣；休息室落地玻璃：等分，间距约 1.03 m，宽 **≤ 0.05** | `woodHoney` |
| 横档 | 自习室南窗：y = 2.45 处一根，截面 0.05（上面是一排小窗，像参考图 1） | `woodHoney` |
| 窗帘杆 | 自习室南墙室内一侧，y = 3.08，贯通整面墙，直径 0.024，离墙面 0.08；每 1.5 m 一个托座（埋入墙 0.02）。杆太细，`castShadow = false` | `brass` |
| 门套 | 自习室 ↔ 休息室门洞两侧墙面上各一圈，宽 0.10、露出 0.02、埋入 0.02 | `woodHoney` |
| 天花梁 | 沿 z 方向，自习室 x = 2, 4, …, 12，休息室 x = 16, 18, 20, 22；宽 0.14、高 0.18，顶部**埋入天花板 0.02** | `woodHoney` |
| 软木板 | 休息室东墙，以交互点 `wall` 的 z 为中心，宽 2.4、高 1.2（y 0.9–2.1），露出 0.03、埋入 0.02；外加一圈 0.05 宽的木框（露出 0.04） | `cork` / `woodHoney` |

`architecture.test.ts` 的断言（每条都对真实 `LAYOUT`）：
1. 每个盒子都是正体积，槽位都在 `SLOTS` 里。
2. **视线净空**：对每扇窗，在 y ∈ [sill + 0.06, 2.40] 的高度范围内（横档以下），洞口里只允许出现两侧各 ≤ 0.075 宽的框条和（若有）一根宽 ≤ 0.05 的竖梃；自习室南窗的竖梃必须在窗的正中（± 1 cm）——两个座位在中心 ± 0.55 m，竖梃正好在两人之间。
3. **不侵占走道**：y < 2.0 的盒子，超出所在墙面的距离 ≤ 0.05（墙裙连同板条和压条最多 0.037）。
4. **阴影规则**：每个贴墙 / 贴天花板的盒子，要么埋入宿主 ≥ 0.02，要么与宿主表面的间隙 ≥ 0.02（不能恰好贴着）。
5. 踢脚线不穿过任何门洞；天花梁底面 ≥ `CEILING_CLEARANCE`（相机的天花板净空，在 `camera/math.ts`）。
6. 休息室竖梃宽 ≤ 0.05（critic 的约束）。
7. `sceneProbes` 的三个探针点：到任何细部盒子的距离 ≥ 0.25 m，且从 `library-overview` 机位到探针的视线不穿过任何细部盒子（复用 `probes.test.ts` 里已有的视线求交辅助）。不满足就挪天花梁的 x 或探针，并在报告里说明。

- [ ] **Step 3：接入**

`scene.ts`：非参考模式下 `scene.add(buildArchitecture(LAYOUT))`，在设 `shadowMap.needsUpdate` 之前。细部网格加入拾取器的 `walls` 一类（挡住射线、不可点）。

- [ ] **Step 4：验证并看截图**

`library-overview.png`、`seated-window.png`、`third-person.png`、`lounge-window.png`、`terrace.png`、`wall.png`、`seated-sofa.png`。要看到：蜂蜜色的木窗框、中竖梃和上方的横档让洞口成了参考图里那种木框大窗，竖梃不挡任何座位正前方的海；窗下和四周是带竖向板条的木墙裙，木头上看得出顺纹的笔触；地板有细的拼缝，远处自然淡出，没有摩尔纹；天花梁给天花板带来节奏；通往休息室的门洞有蜂蜜色门套，从出生点看是个明确的去处；软木板挂在分享墙位置；露台栏杆是白漆木色。**放大检查每个贴墙部件与墙的交线**，不能有虚线接缝或亮线。gate 全过（`library-overview` 的三个探针仍精确匹配），绘制调用 ≤ 25。

- [ ] **Step 5：提交**

```
git add src && git commit -m "feat(world): honey-wood window frames and wainscot, curtain rod, door casing, ceiling beams, floor planks, painted rails and the cork board"
```

---

### Task 9：Blender 建模工具与样板资产

**Files:**
- Create: `src/exports.test.ts`、`blender/README.md`、`blender/lib/kit.py`、`blender/build_furniture.py`、`blender/palette.json`、`blender/layout.json`、`src/world/assetSpecs.ts`、`public/assets/models/furniture.glb`、`public/assets/models/furniture.manifest.json`
- Modify: `package.json`（脚本 `exports`、`assets`）、`.gitignore`（加 `blender/out/`）

**资产约定（所有 GLB 都遵守，由 Task 10 的资产门强制）：**
- 没有贴图、没有图片、没有 UV。颜色只通过**材质名** `pal.<槽位>` 表达，槽位必须在 `palette.json` 里。唯一的特殊名字是 `pal.glow`：亮着的灯泡，运行时用不受光的 `FLAT.lampGlow`，不投影。
- glTF 坐标：Y 向上，**正面朝 +Z**（Blender 里是朝 −Y），原点在底面中心，单位米。
- 一个 GLB 里每件资产是一个根节点，节点名 = 资产 id，位于原点。
- 每个零件是封闭实体；零件之间互相插入 ≥ 2 cm（或布尔合并）；会投影的零件最薄 ≥ 2 cm，更薄的零件对象名以 `.nocast` 结尾。
- 可见的棱都有 ≥ 1.5 cm 的倒角（设计文档"圆润倒角、略矮胖、没有尖锐硬边"）。

- [ ] **Step 1：导出色板和布局给 Blender**

`src/exports.test.ts`（Vitest 文件快照——平时校验文件与代码一致，`-u` 时重写）：

```ts
import { expect, it } from "vitest";
import { DIMS, LAYOUT, SHORE } from "./layout";
import { FLAT, SLOTS } from "./env/palette";

const bytes = (hex: number) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const pretty = (v: unknown) => JSON.stringify(v, null, 2) + "\n";

it("blender/palette.json matches palette.ts (run `npm run exports` after changing the palette)", async () => {
  const slots = Object.fromEntries(Object.entries(SLOTS).map(([k, c]) => [k, { lit: bytes(c.lit), shade: bytes(c.shade), deep: bytes(c.deep) }]));
  const flat = Object.fromEntries(Object.entries(FLAT).map(([k, v]) => [k, bytes(v)]));
  await expect(pretty({ slots, flat })).toMatchFileSnapshot("../blender/palette.json");
});

it("blender/layout.json matches layout.ts (run `npm run exports` after changing the layout)", async () => {
  await expect(pretty({ dims: DIMS, shore: SHORE, ...LAYOUT })).toMatchFileSnapshot("../blender/layout.json");
});
```

`package.json`：`"exports": "vitest run src/exports.test.ts -u"`，`"assets": "\"C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe\" -b -P blender/build_furniture.py"`。跑 `npm run exports` 生成两个 json 并提交。确认：改一下 `palette.ts` 的某个值后 `npx vitest run src/exports.test.ts` 失败，`npm run exports` 后通过。

- [ ] **Step 2：`blender/lib/kit.py`**

```python
"""海景自习室的 Blender 建模工具。只在命令行无界面模式下用：blender -b -P blender/build_furniture.py"""
import json
import math
import os

import bmesh
import bpy
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


def _load(name):
    with open(os.path.join(ROOT, "blender", name), encoding="utf-8") as f:
        return json.load(f)


PALETTE = _load("palette.json")
LAYOUT = _load("layout.json")
DIMS = LAYOUT["dims"]


def obstacle(obstacle_id):
    """布局里的一个障碍物：返回 (宽 x, 深 z, 高)。"""
    o = next(o for o in LAYOUT["obstacles"] if o["id"] == obstacle_id)
    r = o["rect"]
    return (r["x1"] - r["x0"], r["z1"] - r["z0"], o["height"])


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _srgb_to_linear(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def pal(slot):
    """色板槽位对应的材质。材质名 pal.<slot> 就是运行时认的全部信息；视口颜色只为预览。"""
    if slot != "glow" and slot not in PALETTE["slots"]:
        raise KeyError(f"unknown palette slot: {slot}")
    name = "pal." + slot
    m = bpy.data.materials.get(name)
    if m is None:
        m = bpy.data.materials.new(name)
        src = PALETTE["flat"]["lampGlow"] if slot == "glow" else PALETTE["slots"][slot]["shade"]
        r, g, b = (_srgb_to_linear(v) for v in src)
        m.diffuse_color = (r, g, b, 1.0)
    return m


def _finish(o, name, slot):
    o.name = name
    o.data.name = name
    o.data.materials.clear()
    o.data.materials.append(pal(slot))
    return o


def rbox(name, size, center, slot, bevel=0.015, segments=2):
    """倒角盒。size = (x, y, z) 米，center 是盒子中心（Blender 坐标：Z 向上，正面朝 -Y）。"""
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=center)
    o = bpy.context.active_object
    o.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0:
        mod = o.modifiers.new("bevel", "BEVEL")
        mod.width = min(bevel, min(size) * 0.45)
        mod.segments = segments
        mod.limit_method = "ANGLE"
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return _finish(o, name, slot)


def cyl(name, radius, height, center, slot, verts=20, bevel=0.01, radius_top=None):
    """圆柱或圆台（radius_top 不同于 radius 时），轴沿 Z。"""
    bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=radius, radius2=radius if radius_top is None else radius_top, depth=height, location=center)
    o = bpy.context.active_object
    if bevel > 0:
        mod = o.modifiers.new("bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 2
        mod.limit_method = "ANGLE"
        mod.angle_limit = math.radians(50)
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return _finish(o, name, slot)


def lathe(name, profile, slot, steps=20):
    """旋转体。profile 是 (半径, 高度) 的点列，从下到上；首尾半径为 0 时自动封口。"""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        if r <= 1e-6:
            rings.append([bm.verts.new((0.0, 0.0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / steps), r * math.sin(2 * math.pi * i / steps), z)) for i in range(steps)])
    for a, b in zip(rings, rings[1:]):
        for i in range(steps):
            j = (i + 1) % steps
            if len(a) == 1 and len(b) == 1:
                continue
            if len(a) == 1:
                bm.faces.new((a[0], b[i], b[j]))
            elif len(b) == 1:
                bm.faces.new((a[i], b[0], a[j]))
            else:
                bm.faces.new((a[i], b[i], b[j], a[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    o = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(o)
    return _finish(o, name, slot)


def asset(asset_id, parts):
    """把零件挂到一个以资产 id 命名的空物体下（它在 GLB 里就是这件资产的根节点，位于原点）。"""
    root = bpy.data.objects.new(asset_id, None)
    bpy.context.collection.objects.link(root)
    for p in parts:
        p.parent = root
    return root


def measure(root):
    """资产的包围盒（Blender 坐标）、三角面数、用到的槽位。"""
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    tris = 0
    slots = set()
    deps = bpy.context.evaluated_depsgraph_get()
    for o in root.children_recursive:
        if o.type != "MESH":
            continue
        ev = o.evaluated_get(deps)
        mesh = ev.to_mesh()
        mesh.calc_loop_triangles()
        tris += len(mesh.loop_triangles)
        for v in mesh.vertices:
            w = o.matrix_world @ v.co
            lo = Vector((min(lo.x, w.x), min(lo.y, w.y), min(lo.z, w.z)))
            hi = Vector((max(hi.x, w.x), max(hi.y, w.y), max(hi.z, w.z)))
        for m in o.data.materials:
            slots.add(m.name.removeprefix("pal."))
        ev.to_mesh_clear()
    return {"min": list(lo), "max": list(hi), "triangles": tris, "slots": sorted(slots)}


def to_gltf_box(m):
    """Blender (x, y, z；Z 向上，正面 -Y) → glTF (x, y, z；Y 向上，正面 +Z)：(x, z, -y)。"""
    (x0, y0, z0), (x1, y1, z1) = m["min"], m["max"]
    return {"min": [x0, z0, -y1], "max": [x1, z1, -y0]}


def export_glb(path, roots):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for r in roots:
        r.select_set(True)
        for o in r.children_recursive:
            o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_texcoords=False,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="NONE",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_skins=False,
        export_morph=False,
    )
```

**这段代码是按 Blender 4.x 的 API 写的，没有在 5.2 上跑过。** 第一件事是用一个只建一个 `rbox` 并导出的最小脚本跑通它；`export_scene.gltf` 的参数名、`children_recursive`、`removeprefix`（Python ≥ 3.9）、倒角修改器的属性逐个以 5.2 实际为准，报错就查（见第 0 节的一行命令）再改。平滑着色：倒角后的面用"按角度自动平滑"（约 40°），5.x 里对应的算子或修改器名字以实际为准；目标是**大平面是平的、倒角是圆滑的**。

- [ ] **Step 3：`blender/build_furniture.py` 与资产登记**

```python
"""构建全部家具资产 → public/assets/models/furniture.glb 和 furniture.manifest.json。
用法：blender -b -P blender/build_furniture.py [-- --only id1,id2]"""
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import kit  # noqa: E402

BUILDERS = {}


def builder(asset_id, seat_y=None):
    def wrap(fn):
        BUILDERS[asset_id] = (fn, seat_y)
        return fn
    return wrap


# ── 资产 ──（每个函数返回零件列表；坐标是 Blender 的：Z 向上，正面朝 -Y，原点在底面中心）

@builder("chair_spindle_low", seat_y=kit.DIMS["seatHeight"])
def chair_spindle_low():
    """窗边矮背细杆椅（参考图 2 里那一排）。椅背顶不得高过窗边台面（DIMS.tableHeight），否则切掉后排看海的视线。"""
    h = kit.DIMS["seatHeight"]            # 0.40：坐垫顶
    top = kit.DIMS["tableHeight"] - 0.02  # 椅背顶 0.64
    parts = [kit.rbox("cushion", (0.36, 0.34, 0.04), (0, -0.01, h - 0.02), "fabricCream", bevel=0.018, segments=3)]  # 0.36–0.40
    parts.append(kit.rbox("seat", (0.42, 0.40, 0.07), (0, 0, h - 0.055), "woodHoney", bevel=0.022, segments=3))      # 0.31–0.38：坐垫插进它 2 cm
    for i, (x, y) in enumerate([(-0.16, -0.15), (0.16, -0.15), (-0.16, 0.15), (0.16, 0.15)]):
        parts.append(kit.cyl(f"leg{i}", 0.02, 0.33, (x, y, 0.165), "woodHoney", verts=10, bevel=0.004, radius_top=0.026))  # 顶在 0.33：插进座板 2 cm
    # 椅背在 +Y 一侧（正面朝 -Y）：一根横向的顶梁 + 两根粗一点的边柱 + 五根细杆
    parts.append(kit.rbox("rail", (0.40, 0.04, 0.05), (0, 0.17, top - 0.025), "woodHoney", bevel=0.016, segments=3))  # 0.59–0.64
    for i, x in enumerate([-0.17, 0.17]):
        parts.append(kit.cyl(f"post{i}", 0.014, top - 0.02 - 0.36, (x, 0.17, (top - 0.02 + 0.36) / 2), "woodHoney", verts=8, bevel=0))
    for i, x in enumerate([-0.10, -0.05, 0.0, 0.05, 0.10]):
        # 细杆直径 1.8 cm，比投影体的最小厚度薄：对象名以 .nocast 结尾，不投影
        parts.append(kit.cyl(f"spindle{i}.nocast", 0.009, top - 0.02 - 0.36, (x, 0.17, (top - 0.02 + 0.36) / 2), "woodHoney", verts=6, bevel=0))
    return parts


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    only = set(argv[argv.index("--only") + 1].split(",")) if "--only" in argv else None
    kit.reset()
    roots, manifest = [], {}
    for asset_id, (fn, seat_y) in BUILDERS.items():
        if only and asset_id not in only:
            continue
        root = kit.asset(asset_id, fn())
        m = kit.measure(root)
        manifest[asset_id] = {**kit.to_gltf_box(m), "triangles": m["triangles"], "slots": m["slots"], **({"seatY": seat_y} if seat_y is not None else {})}
        roots.append(root)
    out = os.path.join(kit.ROOT, "public", "assets", "models")
    kit.export_glb(os.path.join(out, "furniture.glb"), roots)
    with open(os.path.join(out, "furniture.manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")
    for k, v in manifest.items():
        print(f"asset {k}: {v['triangles']} tris, slots {v['slots']}")


main()
```

（`--only` 用于单件迭代时看数字；**提交的 GLB 必须是不带 `--only` 的完整构建**。）

- [ ] **Step 4：资产规格表 `src/world/assetSpecs.ts`**

```ts
import { DIMS } from "../layout";

export type AssetId = "chair_spindle_low" | "counter_window" | "lamp_brass" | "vase_hydrangea" | "book_stack" | "curtain_l" | "curtain_r";
export type AssetSpec = {
  /** 预期外形尺寸（米，glTF 坐标：x 宽、y 高、z 深），每项允许 ±tol。null = 不检查该项。 */
  size: [number | null, number | null, number | null];
  tol: number;
  maxTriangles: number;
  /** 座面高（有座位的资产）。 */
  seatY?: number;
  /** 最高点不得超过它。 */
  maxHeight?: number;
};

export const ASSET_SPECS: Record<AssetId, AssetSpec> = {
  chair_spindle_low: { size: [0.42, null, 0.42], tol: 0.04, maxTriangles: 1400, seatY: DIMS.seatHeight, maxHeight: DIMS.tableHeight },
  // 宽和深在资产门里用布局的 counter-window 障碍物矩形核对；这里只管高度
  counter_window: { size: [null, DIMS.tableHeight, null], tol: 0.005, maxTriangles: 2600 },
  lamp_brass: { size: [0.3, 0.42, 0.3], tol: 0.06, maxTriangles: 1100 },
  vase_hydrangea: { size: [0.34, 0.42, 0.34], tol: 0.07, maxTriangles: 2200 },
  book_stack: { size: [0.24, null, 0.18], tol: 0.03, maxTriangles: 300, maxHeight: 0.16 },
  // 窗帘从窗帘杆（3.08）垂到墙裙压条上方（0.76）；x 方向最多伸进窗洞 0.30
  curtain_l: { size: [0.62, 2.34, 0.16], tol: 0.06, maxTriangles: 1800 },
  curtain_r: { size: [0.62, 2.34, 0.16], tol: 0.06, maxTriangles: 1800 },
};
```

- [ ] **Step 5：做其余六件样板资产**

在 `build_furniture.py` 里各加一个 `@builder`。规格：

| 资产 | 造型（对照参考图） | 尺寸（Blender 坐标） | 槽位 |
|---|---|---|---|
| `counter_window` | 参考图 2 的窗边长台：一块厚木台面 + 靠墙的背板条 + 每段窗间墙位置一个带弧线的木托架。前沿大圆角（倒角 ≥ 2.5 cm，3 段） | 宽、深取 `kit.obstacle("counter-window")`（12.4 × 0.65）；台面顶 = `DIMS.tableHeight`（0.66），板厚 0.06；托架从台面下到地面以上 0.25，位置在窗间墙中心（`LAYOUT` 里 `lib-s` 相邻开口之间的中点，换算到台面局部坐标）。原点在台面矩形的底面中心（地面高度） | `woodHoney` |
| `lamp_brass` | 参考图 1 的黄铜台灯：圆形底座 + 细立柱 + 扁圆的穹顶灯罩（lathe，实心或壁厚 ≥ 2 cm）；灯罩下面露出一个发暖光的灯泡圆盘 | 底座直径 0.16、高 0.025；总高 0.42；灯罩直径 0.28、高 0.09 | `brass`；灯泡用特殊材质 `glow` |
| `vase_hydrangea` | 白瓷瓶 + 三四个绣球花球（每个花球是一团挤在一起的小圆球或一个表面起伏的球，一半白一半淡蓝）+ 几片厚叶（最薄 ≥ 2 cm） | 瓶高 0.16、最大直径 0.13；总高 ≤ 0.42；花球直径 0.11–0.14 | `ceramic`、`petalWhite`、`petalBlue`、`leaf` |
| `book_stack` | 三本大小不一、略微错开旋转的书，粉、蓝、奶油色封面（参考图里的书都是这种淡彩），书页是略小一圈的 `paper` 盒，插入封面 ≥ 2 cm 或做成一个整体 | 最大的一本 0.24 × 0.18 × 0.045；总高 ≤ 0.16 | `bookRose`、`bookBlue`、`fabricCream`、`paper` |
| `curtain_l` / `curtain_r` | 白纱窗帘，在中段被系带束向一侧（参考图两张都有）：上段从杆上垂下、有 5–7 道竖褶；系带处收窄到约 0.18 宽；下段散开成扇形。做法：沿 x 的正弦褶皱曲线挤出成有厚度（≥ 2 cm）的布面，再用晶格或逐顶点函数按高度收窄。`_r` 是 `_l` 的镜像（**在 Blender 里镜像并重算法线**，不要靠运行时负缩放） | 顶 3.08（窗帘杆）到底 0.76（墙裙压条上方 2 cm）——原点在底面中心，所以资产本身高 2.32，摆放时 y = 0.76；宽 0.62，系带在资产高度的 0.38 处 | `fabricCream`；系带 `brass` 或 `fabricSage` |

每件做完跑 `npm run assets`，看打印的面数；再用 Blender 的 Workbench 渲染各出一张四分之三视角的预览到 `blender/out/preview/<id>.png`（在 `build_furniture.py` 里加 `--preview` 分支：加一个相机和一盏日光，`scene.render.engine = "BLENDER_WORKBENCH"`，逐件隐藏其余资产渲染），**用 Read 工具看预览**：圆润、矮胖、没有破面、没有悬空零件。

- [ ] **Step 6：提交**

```
git add blender src/exports.test.ts src/world/assetSpecs.ts public/assets/models package.json .gitignore
git commit -m "feat(assets): Blender kit, furniture build script and the seven sample-bay assets"
```

---

### Task 10：运行时资产管线（资产门、加载与降级、按槽位合并、接触贴片、排排站视图）

**Files:**
- Create: `src/world/assets.test.ts`、`src/world/assets.ts`、`src/world/placements.ts`、`src/world/placements.test.ts`、`src/world/batch.ts`、`src/world/batch.test.ts`、`src/world/contact.ts`、`src/world/contact.test.ts`
- Modify: `src/world/graybox.ts`、`src/app/{scene,main,hooks,shots}.ts`、`tools/{capture.mjs,e2e.mjs,gate.json}`、`src/i18n/strings.ts`（加载中文案）

- [ ] **Step 1：资产门（单测，读磁盘上的 GLB）**

`src/world/assets.test.ts`：用 `node:fs` 读 `public/assets/models/furniture.glb`，解析 GLB 头（magic `glTF`、版本 2）和第一个块（JSON），断言：
1. `images`、`textures`、`samplers` 都不存在或为空；任何 primitive 都没有 `TEXCOORD_0`。
2. 每个材质名形如 `pal.<槽位>` 且槽位通过 `isSlotName`，或者正好是 `pal.glow`。
3. 根节点名集合 == `ASSET_SPECS` 的键集合 == `furniture.manifest.json` 的键集合；每个根节点的平移为 0。
4. 对每件资产，用 manifest 的包围盒：`min.y` 在 ±2 mm 内为 0（原点在底面）；x、z 方向关于原点对称（±1 cm）；`ASSET_SPECS` 里非 null 的尺寸在 ±tol 内；`triangles ≤ maxTriangles`；有 `maxHeight` 的不超过；有 `seatY` 的与 manifest 的 `seatY` 相同。
5. manifest 的三角面数与 GLB 里按 accessor 算出的一致（防止 manifest 过期）。
6. `counter_window` 的宽、深与布局 `counter-window` 障碍物矩形相差 ≤ 1 cm。
7. 文件大小 ≤ 1.5 MB。

变异验证：临时把 manifest 里某件的 `triangles` 改掉 → 第 5 条失败；恢复。

- [ ] **Step 2：摆放清单（纯函数）**

```ts
// src/world/placements.ts
import { type Fixture, type Layout } from "../layout";
import { type AssetId } from "./assetSpecs";

export type Placement = { asset: AssetId; x: number; y: number; z: number; yaw: number; /** 布局里被这件资产取代的座位或障碍物 id（灰盒不再画它）。装饰物为 null。 */ replaces: string | null };

/** 哪种座位家具已经有模型了。没列出的继续用灰盒占位（M2b 补齐）。 */
export const FIXTURE_ASSET: Partial<Record<Fixture, AssetId>> = { chairLow: "chair_spindle_low" };
/** 哪个障碍物已经有模型了。 */
export const OBSTACLE_ASSET: Record<string, AssetId> = { "counter-window": "counter_window" };

export function furniturePlacements(layout: Layout): Placement[] { /* 座位 → 椅子（位置 seat.pos，yaw = seat.yaw）；障碍物 → 矩形中心，yaw 0；layout.decor → 原样 */ }
```

`layout.ts` 加 `export type Decor = { id: string; asset: string; pos: Vec2; y: number; yaw: number }` 和 `Layout.decor: Decor[]`（本任务先给空数组，Task 11 填）。`asset` 在 `layout.ts` 里是 `string`（布局层不依赖内容层），`furniturePlacements` 里用 `ASSET_SPECS` 校验并收窄，未知的抛错。测试：8 个窗边座位各得到一把 `chair_spindle_low`、朝向等于座位朝向；`counter-window` 得到一件且位于矩形中心；`replaces` 的 id 都真实存在且不重复。

- [ ] **Step 3：加载**

`src/world/assets.ts`：

```ts
export type AssetPart = { slot: SlotName | "glow"; geometry: THREE.BufferGeometry; cast: boolean };
export type AssetLibrary = Map<AssetId, AssetPart[]>;

/** 加载家具 GLB，失败重试一次；仍失败则抛错（调用方降级成灰盒）。 */
export async function loadFurniture(url: string): Promise<AssetLibrary>
```

要点：`GLTFLoader`（`three/addons/loaders/GLTFLoader.js`）`loadAsync`；对场景的每个顶层子节点（名字是资产 id）`updateMatrixWorld(true)` 后遍历网格，把几何体 `clone()` 并 `applyMatrix4(mesh.matrixWorld)`（资产根在原点，所以得到的是资产局部坐标），只保留 `position` 和 `normal`，转成非索引（合并时属性要一致）；材质名去掉 `pal.` 得到槽位，未知槽位 → `console.warn` 并用 `placeholder`；对象名以 `.nocast` 结尾 → `cast: false`（注意 glTF 导出器可能把节点名里的 `.` 换掉——**实测一下**导出后的名字是什么，按实际匹配，并把结论写进 `blender/README.md`）。`?assets=fail` 时直接 reject（仅供降级路径的端到端测试，注释写明）。

- [ ] **Step 4：按槽位合并**

`src/world/batch.ts`：

```ts
export type StaticBatch = { group: THREE.Group; meshes: THREE.Mesh[]; outline: THREE.Mesh | null };
/** 把所有摆放的资产按（槽位, 是否投影）合并成网格：每组一次绘制调用。描边是全部几何体合并后的一个外壳。 */
export function buildStaticBatch(lib: AssetLibrary, placements: Placement[]): StaticBatch
```

每个摆放：对资产的每个零件 `geometry.clone().rotateY(yaw).translate(x, y, z)`，按 `${slot}|${cast}` 分组，`mergeGeometries` → `Mesh(merged, celFor(slot))`（`glow` 组用 `MeshBasicMaterial({ color: FLAT.lampGlow })`，`castShadow = false`），`castShadow = cast`，`receiveShadow = true`，名字 `batch.<slot>`。全部几何体再传给 `outlineHull`。库里没有的资产 → 跳过并 `console.warn`（调用方据此保留灰盒）。测试（用手工构造的 `AssetLibrary`，不读文件）：两个槽位、三个摆放 → 两个网格；三角面总数守恒；yaw = π/2 的摆放其几何包围盒的 x / z 尺寸互换；`cast: false` 的零件单独成组且 `castShadow === false`。

- [ ] **Step 5：接触贴片**

`src/world/contact.ts`：`contactPatches(placements, footprints): THREE.Mesh | null`——对 `y === 0` 的每个摆放，取资产包围盒的 x–z 矩形外扩 0.05 m、四角各切 0.06 m 成八边形，旋转平移后放在 y = 0.004；合并成一个网格，材质 `celMaterial("floorContact")`，`castShadow = false`、`receiveShadow = true`，材质开 `polygonOffset`（`polygonOffsetFactor = -1`）——因为要改材质属性，这里**新建一个** `floorContact` 材质变体而不是改缓存里的共享实例（在 `cel.ts` 加导出 `celDecalMaterial(slot)`）。露台上的摆放用不到（本计划没有）。测试：贴片数量、都在 y = 0.004、顶面法线朝上、面积 = 八边形面积之和。

- [ ] **Step 6：场景装配改为异步，带降级**

- `buildGraybox(layout, { skip })`：`skip` 是被真模型取代的座位 / 障碍物 id 集合，这些不再画占位盒。
- `scene.ts`：`buildScene` 改成 `async`。先建环境、外壳、细部；`try { lib = await loadFurniture(...) } catch { lib = null; console.warn(...) }`；有库 → `placements = furniturePlacements(LAYOUT)`、`batch = buildStaticBatch(lib, placements)`、接触贴片、`graybox = buildGraybox(LAYOUT, { skip: 实际成功合并的 replaces })`；没库 → 完整灰盒。**全部加完之后**才设 `shadowMap.needsUpdate = true`。`SceneHandles` 加 `batch`、`assetsLoaded`。
- `main.ts`：`boot` 改成 `async`，`__ready` 在第一帧渲染之后 resolve；加载期间 `#ui` 显示一行"加载中…"（`strings.ts` 加 `loading` 键，中英各一条）。拾取器的 `furniture` = 批次网格 + 灰盒。启动失败路径不变。
- 钩子 `__assets(): { loaded: boolean; ids: string[] }`。
- 参考模式（`?ref=1`）不加载家具。

- [ ] **Step 7：量拾取耗时再决定要不要加速结构**

批次网格没有 BVH，悬停每帧做一次射线。在页面里加一个只读钩子 `__pickCost(): number`：对画面中心连续做 200 次 `pickAt`，返回平均毫秒数。在 `library-overview` 和 `seated-window` 两个机位各量一次写进报告。**平均 ≤ 0.5 ms 就不动**；超过则把悬停拾取降到每 3 帧一次并重新量；仍超过 0.5 ms（按每帧摊销）再引入 `three-mesh-bvh`，并在报告里说明。不要没量就加依赖。

- [ ] **Step 8：排排站视图与降级路径的检查**

- `?lineup=1`：只有一块地面、一个 1 m 参考立方（`refGrey`）和一把 10 cm 刻度的尺（一排交替两色的小盒），所有资产按真实尺寸从左到右排开、间距 0.4 m，每件再绕 y 转 90°、180°、270° 各摆一份排在后面三行。**等资产加载完再按包围球取景**。`__shot("lineup")` 可用；`capture.mjs` 像处理 `ref` 一样单独开这个页面截 `shots/lineup.png`。
- `e2e.mjs` 加一段（放在最后，独立页面 `/?assets=fail`）：页面仍然 `__ready`；`__assets().loaded === false`；窗边座位仍然能点中入座（灰盒椅子）；这段允许且**要求**出现恰好一条降级警告，其他检查的"无控制台警告"不受影响。
- 正常页面的 e2e 加：`__assets().loaded === true`，且 `ids` 包含全部 `ASSET_SPECS` 的键。

- [ ] **Step 9：验证并看截图**

`lineup.png`（七件资产比例对、朝向对：四个朝向里正面那份朝向相机约定的 +Z；椅背矮于台面）、`seated-window.png`（台面在视野下沿，椅子不挡海）、`third-person.png`、`library-overview.png`（窗边是蜂蜜色的厚木台面和带奶油色坐垫的矮背细杆椅，其余仍是淡紫占位盒，两者没有重叠）。放大看椅腿、台面托架与地面 / 墙的交线：没有虚线接缝；椅子脚下有一圈更深的接触贴片。gate：绘制调用和三角面写进报告，预算内。e2e 全过（含新加的两段）。

- [ ] **Step 10：提交**

```
git add -A src tools && git commit -m "feat(world): asset gate, GLB loading with graybox fallback, per-slot static batching, contact patches and the lineup view"
```

---

### Task 11：把窗边这面墙布置完整

**Files:**
- Modify: `src/layout.ts`（`decor`）、`src/layout.test.ts` 或新建 `src/world/decor.test.ts`、`src/world/placements.ts`

- [ ] **Step 1：装饰物进布局**

台面上的东西 `y = DIMS.tableHeight`，z 取台面进深的后三分之一（靠窗一侧，`counter-window` 矩形的 `z1 − 0.18`）。位置全部由 `lib-s` 的开口**推导**（像 `windowSeats` 那样），不写死 x：
- `lamp_brass` × 3：三段窗间墙的中点各一盏，放在台面上。
- `vase_hydrangea` × 2：台面东西两端（距端头 0.28 m）。
- `book_stack` × 4：每扇窗一摞，放在两个座位之间偏向其中一侧（窗中心 ± 0.12），yaw 各不相同（由索引决定的固定小角度，不用随机数）。
- `curtain_l` / `curtain_r` × 各 4：每扇窗左右各一幅，挂在南墙室内一侧（z = 墙内皮 − 0.09，正好在窗帘杆下），`y = 0.76`；外缘压在窗间墙上，内缘伸进窗洞不超过 0.30 m，束起的一侧朝向窗间墙。相邻两扇窗之间的窗间墙因此被两幅窗帘遮住大半（像参考图）。

- [ ] **Step 2：把 critic 的约束写成测试**

`src/world/decor.test.ts`（放在内容层，因为要读 `ASSET_SPECS` 的高度）：
1. 每个装饰物的 `asset` 都在 `ASSET_SPECS` 里；台面上的装饰物其 x–z 包围矩形完全落在 `counter-window` 矩形内。
2. **海带净空（约束 a）**：台面上最高点超过台面 0.19 m 的装饰物（按 `ASSET_SPECS` 的高度），与每个窗边座位的 x 距离 ≥ 0.45 m，并且位于某段窗间墙的 x 范围内或台面端头 0.5 m 内。
3. 高度 ≤ 0.19 m 的装饰物（书）与最近座位的 x 距离 ≥ 0.3 m（不放在人正前方的桌面上）。
4. 装饰物两两的 x–z 包围矩形不重叠（窗帘与它正前方台面上的台灯在 z 方向错开，按矩形判断即可）。
5. **窗帘不挡海**：每幅窗帘的 x 范围伸进所属窗洞不超过 0.30 m；从每个窗边座位的入座眼睛看向本窗洞中心 ± 0.9 m 范围内的海平线，视线不碰任何窗帘的包围盒。

变异验证：把一盏台灯挪到某个座位正前方 → 第 2 条失败。

- [ ] **Step 3：验证并看截图**

`seated-window.png`（海带里没有任何东西切进来；视野边缘能看到窗帘、台灯或书，桌面不空；对照参考图 2 看整体像不像）、`seated-longtable.png`（从长桌看过去，台灯站在窗间墙前，不挡拱窗里的海）、`third-person.png`、`library-overview.png`、`lineup.png`。用 Python 重新量 `seated-window.png` 和 `seated-longtable.png` 的海带像素高度，与 Task 6 的数字对比写进报告（不应变小）。

- [ ] **Step 4：提交**

```
git add src && git commit -m "feat(layout): dress the window counter — lamps at the piers, plants at the ends, books between seats"
```

---

### Task 12：样板的 critic 循环、项目所有者确认、沉淀（由主会话执行，不派给实现 agent）

- [ ] **Step 1：写 `docs/critic-brief-m2.md`**

结构沿用 M1 的 brief（场景是什么 / 参考素材 / 已接受的决定 / 工具限制 / 看什么 / 评分与输出格式），内容：
- **参考素材**：`docs/reference/ref-1-library.webp` 和 `ref-2-window-counter.webp`（项目所有者指定的画风），以及计划第 0.5 节的实测表和 `npm run stats` 的并排数字。critic 的首要问题是"和参考图是不是同一种画"。要说明的差别：我们是 4 扇 2.6 m 的窗加窗间墙（参考图 2 是一整幅），窗外是沙滩（参考图是礁石和花丛），海面上的小岛、灯塔、帆船在 M2b。
- 阶段说明：**M2a 样板**。已是最终品质、要评的：调色板与水彩层、描边、天空 / 云 / 海 / 沙、斑驳的叶影、建筑（木窗框、墙裙、梁、门套、地板、栏杆）、窗边这面墙（台面、细杆椅、窗帘、台灯、绣球花、书）。仍是占位、不评的：淡紫色的其余家具和小人、空的书架区、休息室和露台的家具、海面上还没有的小岛 / 灯塔 / 帆船。
- 已接受的决定：M1 brief 第 3 节的全部空间结论（引用，不重抄）；受光 / 背光 / 深背光三带是实现方式；建筑不描边；沙滩上没有建筑投影（已知限制）；美术简报见设计文档 §4.2（含反面清单）。
- 评分维度（各 1–10，全部 ≥ 8 且无阻断问题才通过）：**与参考图的接近程度**（色调、明暗对比、笔触感、光的斑驳感）/ **氛围**（cozy、明亮、温暖）/ **风格统一**（各元素像出自同一只手）/ **海景吸引力**（坐下来想不想一直看）/ **造型与细节**（圆润、可爱、精细度够不够，是否像廉价 CG）/ **技术瑕疵**。
- 截图清单：`seated-window`、`seated-longtable`、`third-person`、`library-overview`、`sea`、`terrace`、`lounge-window`、`ref`、`lineup`。
- 输出格式同 M1（VERDICT / SCORES / TOP ISSUES 带具体修法和依据 / NICE-TO-HAVES / WHAT ALREADY WORKS）。

- [ ] **Step 2：critic 循环**

用 `/loop`（动态模式）：开 critic agent（只给 brief 和 `shots/`）→ 对每条 TOP ISSUE 先自己复核成因 → 派实现 agent 修（色值改 `palette.ts`、造型改 Blender 脚本、阈值改着色器；能写成数字的结论同时加断言）→ 全套验证 → 把本轮定论追加进 brief → 同一个 critic 复审。全部 ≥ 8 后换一位全新的 critic 验收。连续三轮分数不动就只问"只列挡路的问题"。

- [ ] **Step 3：给项目所有者看**

把 `seated-window`、`third-person`、`library-overview`、`sea` 四张截图和 critic 的最终评分给项目所有者，明确说明这是画风的确认点：通过则按这个画风铺满全场；要改方向现在最便宜。

- [ ] **Step 4：沉淀与收尾**

- 把本阶段实测到的经验写回 `building-threejs-scenes` skill（新增或扩充 reference；预计题目：先量参考图再定色板、调色板三带加一层可关的水彩层、用真实叶片烘出斑驳阳光、无贴图的槽位资产管线、Blender 命令行建模的坑）。
- 整个分支做一次最终代码审查（跨模块、变异测试），修完再合并。
- 更新 `README.md`（新命令 `npm run exports` / `npm run assets`、`?lineup=1`）和设计文档 §4.4（资产约定）。
- 写 M2b 的实施计划。

---

## 自查记录

- **画风依据：** 项目所有者在计划初稿之后给了两张参考图。初稿的"平涂色块、奶油色抹灰墙、拱窗、白窗框"已按实测改为"蜂蜜色木头为主、水彩层、矩形木框窗、藤叶光影"（第 0.5 节）；拱窗任务整个换成了藤架叶影任务。
- **设计文档覆盖（M2 行："建筑、海与天空、Blender 家具、展示件、露台、描边与阴影"）：** 建筑与叶影 → Task 7、8；海与天空 → Task 5、6；描边 → Task 4；阴影 → 沿用 M1 的一次性阴影贴图，Task 3 保留并由 gate 守着；Blender 家具 → Task 9–11 做管线和窗边样板，**其余家具、展示件、露台家具明确留给 M2b**；critic 循环 → Task 12（样板）与 M2b（全场）。
- **与设计文档的出入（Task 3 Step 6 同步文档时一并改）：** §4.3 的"平行光 + 半球光、`MeshToonMaterial`"改为"一盏选带的太阳 + 调色板三色 + 水彩层"；§4.2 的色板（"奶油白墙"为主）改为以参考图为准（蜂蜜色木头为主）；§4.1 的"拱形留给美术阶段"改为矩形木框窗，并加上木墙裙、窗帘、藤架。项目所有者已同意按最终效果选做法，并指定了参考图。
- **类型一致性：** `SlotName` / `isSlotName`（Task 2）被 Task 8、9、10 使用；`Fixture`（Task 1）被 Task 10 的 `FIXTURE_ASSET` 使用；`AssetId` / `ASSET_SPECS`（Task 9）被 Task 10、11 使用；`Animated`（Task 5）被 Task 6 的 `createOutdoor` 返回；`PAINT_GLSL` / `PAINT_UNIFORMS` / `celFor`（Task 2）被 Task 5、6、7、8、10 使用；`unionBounds` / `vinesBounds`（Task 7）被 `scene.ts` 使用；`Shell.walls` 在 Task 8 变成数组，Task 10 的拾取器按数组使用。
- **没有写成完整代码的地方及原因：** `gate.mjs` 的新检查、`tools/stats.mjs`、`vines.ts` 与 `outdoor.ts` 的网格搭建、六件资产的建模脚本给的是精确规格而不是成品代码——它们要么依赖执行时才读得到的现有实现细节，要么是会被 critic 循环反复修改的造型；每一处都配了能判定对错的测试或要量的数字。Blender 工具代码未在 5.2 上验证，已在该步骤里明说并给了核对办法。
