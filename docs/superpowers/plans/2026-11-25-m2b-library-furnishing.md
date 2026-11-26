# M2b：铺满图书馆 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把图书馆（自习室）里剩下的淡紫色占位物全部换成最终品质的资产——两张长桌和 12 把椅子、阅读角的 4 把扶手椅和边桌、北墙和西墙的整面书架与成排的书、梯子、壁灯、桌上和书架上的摆件、一盆 Tripo 生成的龟背竹——并让图书馆的每个机位通过 critic 验收。休息室、露台和室外展示件（椰子树、小帆船）留给 M2c。

**Architecture:** 沿用 M2a 的全部做法：颜色只来自 `palette.ts` 的三带槽位，GLB 没有贴图、材质名 `pal.<槽位>`，运行时按"槽位 × 是否投影"合批、描边是合并的反向外壳。本计划新增三样东西：（1）铺满之前先把性能地基打好——悬停拾取改成"逐件包围盒粗筛 + 该件自己的三角面精确求交"，并把拾取代价和帧代价接进 gate；（2）布局表里加书架的模数（`SHELF`），Blender 的书架跨和运行时的"每层放哪一排书"读同一份数；（3）Tripo 模型的入场流程：减面 → 按贴图颜色把每个面归到最近的调色板槽位 → 去掉贴图和 UV → 和 Blender 资产进同一个 GLB。

**Tech Stack:** three.js r187、TypeScript、Vitest、Playwright 工具（`npm run shots | gate | e2e`，默认在集显上跑）、Blender 5.2 无界面模式（`npm run assets`）、Tripo（遵循 `generate-tripo-hd-assets` skill）。

**项目所有者已定的事（2026-11-25）：**
- M2b 只做图书馆，跑一轮 critic；休息室、露台、室外展示件是 M2c。
- 休息室和露台没有新的参考图，按现有画风延伸（M2c 的事，这里只记一笔）。
- Tripo 生成：椰子树、龟背竹盆栽、小帆船。灯塔不做 Tripo。**本计划只生成龟背竹**（图书馆里用得到的那一件），另外两件在 M2c。
- 三角面上限 30 万（`tools/gate.json`）；真正的判据是集显上 60 fps。

---

## 0. 全局约定（每个任务都适用）

**仓库：** `C:\dev\seaside-study-room`。从 `master`（标签 `m2a-sample-done`）开分支 `m2b-library`，所有任务在这个分支上依次提交。**永远不要 `git add` 根目录下未跟踪的 `bgm/` 和 `sound/`**；不提交 `shots/`、`dist/`、`blender/out/`。提交用 `git add <具体文件>`。不打 tag、不建 git worktree、不建目录联接（junction / symlink）、不 `git stash`、不删 `node_modules`。

**坐标：** x 向东，z 向南（朝海），y 向上，米。yaw 的前方是 `(sin yaw, cos yaw)`，yaw = 0 面朝 +z。图书馆是 x 0–14、z 0–10、天花板 3.6；南墙（z = 10）是 4 扇窗，北墙（z = 0）是书架。

**三条"只在一处"：** 尺寸和位置只在 `src/layout.ts`；灯只在 `src/env/lights.ts`；颜色只在 `src/env/palette.ts`（`src/ui/style.css` 的界面颜色豁免）。

**着色器的硬规则：** 不用屏幕导数（`dFdx` / `dFdy` / `fwidth`）、不用 `sin` 哈希、不用依赖 `gl_FragCoord` 的抖动；要"每像素多少米"就用解析的像素足迹（`paintMpp`）；布局表在编译期写成 GLSL 常量。Task 2 之后有一条测试对 `src/` 里所有着色器字符串做这项检查。

**阴影的硬规则**（正偏移的一次性阴影贴图）：会投影的零件最薄 ≥ 2 cm，更薄的对象名加 `_nocast`；零件互相插入 ≥ 2 cm 或做成一体；受阳光照射的表面下方 1.5 cm 内不能有重合面或内部面；所有静态内容加完之后才设 `renderer.shadowMap.needsUpdate = true`。

**绘制顺序的规矩**（Task 1b 加的，`src/env/renderOrder.ts`；帧代价花在片元上，所以不透明物体从前往后画）：
- 新的不透明网格默认什么都不用做（content 档，材质用 `celFor` / `celMaterial`）：家具、摆件、墙上的装饰都在这一档，和墙、墙裙深度相等时总是它们赢。
- 只有"大面积、多半被挡住"的东西才进推迟档：加进 `buildArchitecture` / `buildShell` / `buildVines` 现有的合并流程（那里已经调用 `deferToTier`），材质用 `celDeferredFor` / `celDeferredMaterial`。不要在别处对同一档再调一次 `deferToTier`。
- 推迟档的材质（`depthFunc = LESS`）不要给 content 档的网格用。
- 不要给 `THREE.Group` 设 `renderOrder`；别处不写 `renderOrder` 的数字，一律引用 `RENDER_ORDER`。
- 家具批次内部的先后 = 材质创建的先后，同材质再按离相机远近；新增槽位或资产都会改变它。所以**共面的面必须错开**（插入 ≥ 2 cm 或让开 ≥ 2 mm），不要依赖先后。

**资产约定**（`blender/README.md`，资产门 `src/world/assets.test.ts` 强制）：没有贴图 / 图片 / UV；材质名 `pal.<槽位>`；每件资产一个根节点、名字 = 资产 id、变换烘进顶点；原点在占地中心的地面上；正面朝 glTF +Z（Blender −Y）；标记 `_nocast`、`_noline`，不用点号；零件名带资产 id 前缀。

**"铺满全场时不许破坏的"**（M2a 验收 critic 列的，`docs/critic-brief-m2.md` 第 3 节末尾）：调色板；窗帘的形、软褶和渐变；四扇窗 / 窗帘 / 台灯 / 花瓶的节奏；地板和台面的碎光斑加暖色半影且只出现在藤蔓下；墙和天花上的软边窗光；白瓷瓶和白花瓣；远海和近岸的全部内容。**任何任务都不改这些；确实要动先停下来报告。**

**看海的规则**（产品本身）：坐着看海的视线不许被新东西挡住。具体的断言在 Task 3，凡是新增高于 0.66 m（台面 / 桌面高度）的东西都要过它。

**测试纪律：**
- 能写成断言的结论都写成单测（Vitest，`*.test.ts` 与源码同目录，node 环境）。
- 不许为了变绿而删测试、跳过测试、放宽区间。`tools/gate.json` 的任何改动都要在 `changelog` 里加一条带日期的记录（改了什么、为什么、改动前后的读数）。
- **放宽过的容差要记下它依赖的量**（changelog 的 why 里写"依赖：xxx = 值"），那个量变了就重算。
- 新的安全网要证明它会咬人：做一次变异，确认失败，`git checkout -- <那个文件>` 恢复。**先提交再做变异**（M2a 有人用 checkout 冲掉了自己未提交的改动）。
- 端到端里"挑一个能用的"不算覆盖：每一**类**有真模型的座位（窗边椅、长桌椅、扶手椅）各要求点得中、能坐下。

**每个任务结束前按顺序跑**（`gate` / `e2e` / `shots` 一次只跑一个）：

```
npx vitest run
npx tsc --noEmit
npm run gate          # 着色器或材质有改动时连跑 3 次，帧哈希三次相同
npm run e2e
npm run shots
git status --short    # 只应剩下 ?? bgm/ 和 ?? sound/
```

然后**用 Read 工具打开全部机位的截图看一遍**（不只是任务点名的那几张：同一个着色器、同一个批次在三个房间里都在用）。

**Blender：** `npm run assets -- -- --only <id>` 做单件迭代（写到 `blender/out/`，不碰要提交的 GLB）；`npm run assets -- -- --preview` 出预览图；完整的 `npm run assets` 重写 `public/assets/models/furniture.glb` 和清单。改了 `layout.ts` 里资产要读的数，先 `npm run exports`。

**报告格式（每个任务）：** 状态（DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT）；改了哪些文件；加了哪些测试；变异结果；验证命令的数字（测试数、gate 读数与帧哈希、绘制调用与三角面、帧代价、e2e 条数）；每张截图里看到了什么；提交哈希；没做或有疑虑的事。没跑的检查不要写成跑过。

---

## 0.1 放宽版（2026-11-25 起，项目所有者的要求；与下文各任务冲突时以这一节为准）

所有者的原话：可以适当宽松些，不需要每个画面都那么完美；尽量加速开发；降低些画面质量换帧数也可以。据此：

- **"够好就行"**：不再要求截图逐像素 / 逐块相同，各任务里"前后对比差 ≤ x"的步骤改成"看一眼没变样"。单像素、亚毫秒级的问题不查，记一笔即可。
- **变异验证不做**，除非这一节或派工说明点名。新测试只写守住玩法和约定的那些（看海规则、可达性、资产门的尺寸和朝向、预算），锦上添花的断言可以省。
- **检查跑一遍就够**：`npx vitest run`、`npx tsc --noEmit`、`npm run gate`、`npm run e2e`、`npm run shots` 各一次（gate 不再连跑多次）。截图看本任务相关的机位，外加 `library-overview`、`seated-window`、`terrace` 三张防连带。
- **造型迭代有上限**：每件 Blender 资产预览图最多迭代 3 轮，读得出是什么、比例对、没有穿插就过；细节留给 critic 循环。
- **任务合并**：Task 3 + 4 一批、Task 5 + 6 一批、Task 7 一批、Task 8 + 9 一批；每批一个实现者，批与批之间由主会话看图把关，不再逐任务派审查员。
- **Task 9 只做两项**：小物件描边在远处偏重、灯罩纯平色的渐变；其余打磨项不做。
- **Task 10**：critic 六项全部 ≥ 7 即通过（原来是 8），一位 critic，不另请验收，最多 3 轮；最终整体审查改成一次轻量的。
- **仍然不许的**：删测试或放宽 gate 阈值来变绿；`git add` `bgm/`、`sound/`；改"铺满全场时不许破坏的"清单里的东西而不先报告。
- **已做的降画质换帧数**：内部渲染像素比封顶 1.5 → 1.25（`PIXEL_RATIO_CAP`）。抗锯齿和地板阴影取样暂时不动。

---

## 0.5 现状与目标的数字

**现状（master @ m2a-sample-done，集显）：** library-overview 55 次绘制调用、116 002 三角面（其中描边外壳约 2.6 万、8 幅窗帘约 1.8 万）；单测 685 条；e2e 71 条；悬停拾取 `__pickCost` 2.0–2.5 ms / 次（每 3 帧一次）。

**Task 1 / 1b 之后（m2b-library @ 4f8889e，集显，机器空闲）：** 画面与 M2a 逐像素相同；单测 733 条；悬停拾取 16×9 网格最大值 0.18–0.24 ms；帧代价中位数 1280×720 约 4.0 ms，2560×1600（CSS 1707×1067 × 像素比 1.5，玩家的真实屏）7.2–7.7 ms（绘制顺序改成从前往后之前是 10.3–10.9）。帧代价约 2 ms / 百万像素，三角面数不是瓶颈；铺满图书馆预计在 2560×1600 下再加 0.9–1.9 ms。

**Task 2 和像素比封顶之后（m2b-library @ 327dc4e）：** 单测 757 条；着色器里已无屏幕导数和 `sin` 哈希（`src/env/shaderRules.test.ts` 强制）；像素比封顶 1.25，高分屏检查（CSS 1707×1067 × DPR 1.5）的后备缓冲是 2133×1333，帧代价中位数 5.6–5.8 ms；1280×720 下 3.6–4.3 ms；55 次绘制、116 002 三角面。

**参考图 1（`docs/reference/ref-1-library.webp`）里图书馆有什么：** 顶天立地的蜜色木书架，书脊是褪色的蓝、玫瑰红、奶油、青绿、赭黄，高矮不一，偶尔有斜靠的；书架下部是带门板的矮柜；靠在书架上的木梯；书架立柱上的黄铜壁灯（亮着）；层板上的画框、白瓷瓶和垂下来的绿植；两张厚板长桌，车削的桌腿；高背 Windsor 细杆椅配奶油色坐垫；桌上的黄铜台灯、书堆、花瓶；地上白瓷盆里的大叶绿植。

**M2b 结束时的目标：**

| 项 | 目标 |
|---|---|
| critic（图书馆各机位） | 六项全部 ≥ 8，陪跑通过后换新眼睛验收 |
| 图书馆里的淡紫色 | 只剩小人；灰盒只画休息室和露台的东西 |
| library-overview 三角面 | ≤ 240 000（给 M2c 留 6 万） |
| 绘制调用 | 实测后定上限（Task 7），预计 65–75 |
| 帧代价（集显，`__frameCost`，1280×720） | 中位数 ≤ 8 ms（60 fps 的一半；另一半留给 M3 的角色和 M4 的界面） |
| 帧代价（集显，高分屏：CSS 1707×1067 × DPR 1.5，封顶后缓冲 2133×1333） | 中位数 ≤ 12 ms（16.7 ms 减呈现约 1 ms，再留约 3.5 ms 给模拟、界面、角色）；library-overview 和 third-person 都看 |
| 悬停拾取（`__pickCost`） | ≤ 0.5 ms / 次 |

**各资产的三角面上限**（写进 `ASSET_SPECS`；预算 = 这张表，不是"实测 + 10 %"）：

| 资产 id | 数量 | 单件上限 | 描边 | 说明 |
|---|---|---|---|---|
| `chair_windsor` | 12 | 1 600 | 是 | 长桌椅 |
| `table_long` | 2 | 1 800 | 是 | 3.6 × 1.1 × 0.66 |
| `armchair_reading` | 4 | 1 500 | 是 | 阅读角 |
| `side_table_round` | 1 | 700 | 是 | 阅读角中间 |
| `bookshelf_bay` | 11 | 900 | 是 | 模数 1.35 m；北墙 10 跨 + 西墙 1 跨 |
| `book_row_a` … `book_row_f` | 约 50 | 400 | **否**（`_noline`） | 4 种整排 + 2 种半排 |
| `ladder_library` | 1 | 700 | 是 | |
| `sconce_wall` | 4 | 400 | 是 | 发光 |
| `picture_frame` | 3 | 120 | 是 | |
| `book_open` | 2 | 200 | 是 | |
| `plant_trailing` | 2 | 900 | 否 | 层板上垂下来的绿植 |
| `plant_monstera` | 1 | 6 000 | 是 | Tripo |

---

## 文件结构总览

新建：
- `src/world/pick.ts`、`src/world/pick.test.ts` —— 家具拾取：逐摆放包围盒粗筛 + 局部三角面求交（Task 1）
- `src/env/shaderRules.test.ts` —— 全部着色器字符串的禁用写法检查（Task 2）
- `src/world/shelves.ts`、`src/world/shelves.test.ts` —— 书架分跨、每层放哪一排书 / 哪件摆件（Task 7）
- `blender/import_tripo.py` —— Tripo GLB → 减面 → 按颜色归槽 → 无贴图资产（Task 8）
- `blender/tripo/README.md` —— 每件 Tripo 资产的提示词、任务 id、原始文件位置（原始 GLB 不进仓库）

修改：
- `src/layout.ts`（`SHELF`、`BOARDS.tableTop`、图书馆摆件、龟背竹和梯子的障碍物）、`src/layout.test.ts`
- `src/env/palette.ts`（新槽位）、`src/env/cel.ts`（去屏幕导数；`tabletop` 变体）、`src/env/cel.test.ts`
- `src/world/assetSpecs.ts`、`placements.ts`、`contact.ts`、`batch.ts`（只在需要时）、`assets.test.ts`、`decor.test.ts`、`placements.test.ts`
- `src/app/main.ts`（拾取接新模块）、`hooks.ts`（`__frameCost`）、`shots.ts`（新机位 `bookshelf`）、`probes.ts` / `probes.test.ts`（探针视线守卫扩到全部摆放）
- `blender/lib/kit.py`、`blender/build_furniture.py`、`blender/README.md`、`blender/palette.json`、`blender/layout.json`
- `public/assets/models/furniture.glb`、`furniture.manifest.json`
- `tools/gate.mjs`、`tools/gate.json`、`tools/e2e.mjs`
- `docs/critic-brief-m2.md`、`README.md`、设计文档

---

### Task 1：性能地基——拾取加速、帧代价进门

**为什么先做：** 悬停拾取现在对合并后的家具批次逐三角面求交，2.0–2.5 ms / 次；M2b 会把家具三角面翻一倍多。帧代价目前没有任何门（"4.2 ms"是 240 Hz 垂直同步的间隔，不是真实开销）。

**Files:**
- Create: `src/world/pick.ts`、`src/world/pick.test.ts`
- Modify: `src/app/main.ts`（拾取目标）、`src/world/batch.ts`（把每件摆放的信息交出来）、`src/app/hooks.ts`、`tools/gate.mjs`、`tools/gate.json`、`tools/e2e.mjs`

- [ ] **Step 1：读现状。** 读 `src/world/picking.ts`、`src/app/main.ts` 里 `pickAt` 的全部调用链、`src/world/batch.ts`、`src/world/fixtures.ts`。M1 定下的拾取语义不变：**只对真实表面做射线、只看第一个命中**——地面 → 走过去；墙和天花板 → 无效；家具 → 取命中点水平最近的座位，在该座位的拾取半径内才算。

- [ ] **Step 2：写失败的测试 `src/world/pick.test.ts`。** 用手搭的小资产库（两三个盒子几何体当资产），不依赖 GLB：
  - `buildPickIndex(lib, placements)` 返回每件摆放的世界 AABB（由资产局部包围盒按 yaw 旋转后取包围）和逆变换；
  - `pickFurniture(index, origin, dir)` 返回最近命中 `{ distance, point, placementIndex }` 或 `null`；
  - **与暴力法一致**：随机 2000 条射线，对"把所有摆放的三角面摊平后逐个求交"的暴力实现，命中与否相同、距离差 < 1e-6（这是这个模块唯一重要的性质）；
  - yaw ≠ 0 的摆放、y ≠ 0 的摆放（台面上的摆件）都在随机集里；
  - 射线起点在某个包围盒内部时结果仍与暴力法一致。

- [ ] **Step 3：跑测试确认失败。** `npx vitest run src/world/pick.test.ts`，预期：模块不存在。

- [ ] **Step 4：实现 `src/world/pick.ts`。** 要点：
  - 粗筛：射线对每件摆放的世界 AABB 做 slab 测试，按进入距离排序；
  - 精确：把射线变换到资产局部空间（平移的逆 + 绕 Y 的逆旋转），对该资产的零件几何体做 Möller–Trumbore；资产局部的三角面数组每种资产只建一次（`Float32Array`），所有摆放共用；
  - 已有更近命中时，进入距离更远的包围盒直接跳过；
  - 不引入 `three-mesh-bvh`（依赖越少越好；单件最多 6000 面，包围盒粗筛后每次只碰一两件）。
  - 不分配：求交循环里不 `new` 任何对象，结果写进调用方给的对象或模块级暂存。

- [ ] **Step 5：接入。** `buildStaticBatch` 的返回值加 `pick`（索引）；`main.ts` 的 `pickAt` 对外壳、灰盒照旧用 three 的 `Raycaster`，对家具批次改用 `pickFurniture`，取两者中更近的那个。**不要**再把 `batch.meshes` 交给 `Raycaster`。更新 `main.ts` 里那段关于拾取代价的注释（写实测值）。`HOVER_EVERY` 保持 3（等量完再决定要不要改回每帧）。

- [ ] **Step 6：`__frameCost` 钩子。** `src/app/hooks.ts`：`__frameCost(n = 90): { medianMs, p95Ms }`——在当前机位连续渲染 n 帧，每帧 `renderer.render(scene, camera)` 之后调 `renderer.getContext().finish()`，用 `performance.now()` 计时，丢掉前 10 帧。它是测试钩子，只读，不改任何状态（渲染前后环境时钟不动）。注释写明：这是"这一帧的 CPU 提交 + GPU 执行"的近似，不含合成和垂直同步。

- [ ] **Step 7：gate 接入。** `tools/gate.mjs` 加两种检查，`tools/gate.json` 给 `library-overview` 配上：
  - `"pickCostMaxMs": 0.5` —— 调 `__pickCost()`；
  - `"frameCostMaxMs": 8` —— 调 `__frameCost()`，比中位数；p95 只打印不判定。
  - 先量后定：把当前读数（改拾取之前和之后的 `__pickCost`、`__frameCost` 中位数和 p95，连量 3 次）写进 changelog。**若 `__frameCost` 中位数现在就 > 4 ms，停下来报告**（说明样板已经吃掉一半预算，后面的任务要先减负）。
  - 这两条依赖显卡：changelog 写明"基准显卡 Intel Arc（harness 默认 `--force_low_power_gpu`）"。

- [ ] **Step 8：e2e。** 现有"窗边椅点得中、能坐下"的步骤必须原样通过（它现在走的是新拾取）。变异：`pickFurniture` 恒返回 `null` → 那一步失败。

- [ ] **Step 9：验证并提交。** 全套检查；帧哈希与任务前相同（本任务不改画面）。

```
git add src/world/pick.ts src/world/pick.test.ts src/world/batch.ts src/app/main.ts src/app/hooks.ts tools/gate.mjs tools/gate.json tools/e2e.mjs
git commit -m "perf(world): furniture picking by per-placement boxes; pick and frame cost in the gate"
```

---

### Task 2：着色器收尾——去掉最后两处屏幕导数 / `sin` 哈希

**为什么现在做：** README 的约定和代码不一致（M2a 最终审查 2.8）；这两处都在地板上，M2b 的 critic 循环会重看地板，趁现在改。

**Files:**
- Modify: `src/env/cel.ts`、`src/env/cel.test.ts`、`README.md`、`docs/critic-brief-m2.md`
- Create: `src/env/shaderRules.test.ts`

- [ ] **Step 1：先留底。** `npm run shots`，把 `shots/third-person.png`、`library-overview.png`、`seated-sofa.png`、`terrace.png` 复制到 scratchpad；对每张的地板 / 露台板各量 4 个 48 px 块（`node tools/patch.mjs <图> --split x y 48`），记下均值 / 细 sd / 粗 sd。

- [ ] **Step 2：写失败的测试 `src/env/shaderRules.test.ts`。** 收集 `src/` 下所有会进 GPU 的着色器字符串（`cel.ts` 各变体注入后的片元 / 顶点代码、`outdoor.ts` 的 `SKY_FRAG` / `SEA_FRAG` / `SAND_FRAG` / `CLOUD_FRAG` / `CLOUD_VERT`、`outline.ts`、`vines.ts` 的阴影材质、`contact.ts` 的光圈——以实际导出为准；没有导出的就导出），断言都不含：`dFdx`、`dFdy`、`fwidth`、`sin(` 后面跟着 `* 43758` 之类的大数哈希（正则：`fract\s*\(\s*sin`）、`gl_FragCoord` 参与的噪声（`gl_FragCoord` 只允许出现在白名单里列出的用途，白名单开始为空，确实需要再加并写理由）。预期现在失败在 `cel.ts` 的两处。

- [ ] **Step 3：改 `cel.ts`。**
  - 约 706 行 `fwidth(vCelWorld.z)`（地板 / 露台笔触按屏幕宽度淡出）→ 用台面分支已经在用的解析像素足迹 `paintMpp`（每像素多少米）算出同一个量；
  - 约 656 行 `fract(sin(celRow * 12.9898) * 43758.5453)`（板端缝偏移）→ 换成文件里已有的 `paintHash`（只用 `fract`）；
  - 删掉 `cel.test.ts` 约 123 行"fwidth 存在"的断言，改成断言用的是 `paintMpp`。
  - 材质缓存键的版本号加一。

- [ ] **Step 4：画面对比。** `npm run shots` 后量 Step 1 的同一批块：均值差 ≤ 1.5、细 sd 和粗 sd 各自差 ≤ 0.8。超出就调淡出的系数直到落回去（目标是"看不出改过"，不是借机重调地板）。板端缝的位置会变（哈希换了），这是允许的；逐块深浅（按板编号）若也变了，说明误改了别的哈希，查。

- [ ] **Step 5：确定性。** `npm run gate` 连跑 3 次全过、帧哈希三次相同；另用 `__frameHash` 对 third-person、library-overview、seated-sofa、terrace 各取 100 次，只许 1 个值。

- [ ] **Step 6：文档。** README 约定里那句改回"着色器里不用……（`src/env/shaderRules.test.ts` 强制）"，删掉"已知例外"；`docs/critic-brief-m2.md` 的"最终代码审查留给 M2b 的"里划掉这一条（写"已在 M2b Task 2 处理"）。

- [ ] **Step 7：验证并提交。**

```
git add src/env/cel.ts src/env/cel.test.ts src/env/shaderRules.test.ts README.md docs/critic-brief-m2.md tools/gate.json
git commit -m "fix(env): no screen-space derivatives or sin hashes left in any shader; rule enforced by a test"
```

（帧哈希变了，`tools/gate.json` 若记有哈希基线则更新并记 changelog；没有就不动它。）

---

### Task 3：布局——书架模数、桌面板、图书馆摆件、看海规则

**Files:**
- Modify: `src/layout.ts`、`src/layout.test.ts`（没有就在现有的布局测试文件里加，以仓库实际为准）、`src/world/decor.test.ts`、`blender/layout.json`（`npm run exports` 生成）

- [ ] **Step 1：`SHELF`（书架模数）。** 在 `src/layout.ts` 加导出常量，书架资产（Blender）和书的摆放（运行时）都读它：

```ts
/**
 * 书架（图书馆北墙整面 + 西墙一跨）：一跨一件资产（bookshelf_bay），跨宽 = 模数。
 * 北墙障碍物 bookshelf 宽 13.5 m = 10 跨；西墙 bookshelf-west 长 1.35 m = 1 跨（转 90°）。
 * 高度 3.40：天花梁底面在 3.44（TRIM.beam），书架顶不碰梁。
 * levels = 每层层板的顶面高度（书和摆件的 y）；最下面是带门的矮柜（0 – cabinetTop），台口顶面 = levels[0]。
 */
export const SHELF = {
  bay: 1.35,
  depth: 0.45,
  height: 3.4,
  side: 0.04,          // 每跨两侧立板的厚度
  back: 0.025,         // 背板厚
  board: 0.035,        // 层板厚
  cabinetTop: 0.86,
  levels: [0.9, 1.38, 1.86, 2.34, 2.82],
  cornice: 0.12,       // 顶上的檐口高
  /** 书排：最宽、最深、书的前口离层板前沿多远。 */
  row: { width: 1.24, depth: 0.2, setback: 0.04 },
} as const;
```

  并把 `LAYOUT.obstacles` 里 `bookshelf`、`bookshelf-west` 的 `height` 从 3.5 改成 `SHELF.height`。测试：北墙书架矩形的宽 = `10 × SHELF.bay`、西墙的长 = `SHELF.bay`、两者的进深 = `SHELF.depth`（±1 mm）；`SHELF.height < TRIM.beam` 推出的梁底高度；相邻两层的净高（下一层顶面 − 层板厚 − 本层顶面）≥ 0.42；最上一层的净高到檐口底 ≥ 0.42。

- [ ] **Step 2：`BOARDS.tableTop`。** 两张长桌的桌面是 5 条通长的板（沿 x，无端缝）：

```ts
tableTop: { z0: 4.45, depth: 1.1, rows: 5 },
```

  由 `table-a` 的矩形推出（不要写死两遍）；测试断言 `table-a` 和 `table-b` 的 z 范围相同（否则一个 z0 不够用）。

- [ ] **Step 3：新的障碍物。**

```ts
{ id: "plant-monstera", kind: "planter", rect: rect(0.25, 4.65, 0.75, 5.15), height: 1.3 },
{ id: "ladder", kind: "shelf", rect: rect(6.65, 0.55, 7.15, 1.15), height: 2.6 },
```

  龟背竹放在西墙边、地板光斑北缘（z = 5.75）以北：它的叶子很薄，不投影（见 Task 8），所以不放在阳光里。梯子靠在两张长桌之间过道尽头的书架上。测试：两者都不压住任何座位的 `approach`、离任何座位 ≥ 0.6 m；现有的"每个入座点从出生点可达"测试原样通过；`sunlit(LAYOUT, 龟背竹矩形的四角和中心, y = 0 … 1.3)` 全为 false。

- [ ] **Step 4：图书馆摆件。** 把 `libDecor()` 扩成三段（窗边那一段原样不动，一个数都不改）：
  - **桌上**（y = `DIMS.tableHeight`，z = 桌子中线 5.0）：每张桌子在 `cx − 0.6` 放一盏 `lamp_brass`，`cx + 0.6` 放一个 `book_stack`（table-a）或 `vase_hydrangea`（table-b），`cx + 1.5`、z 4.75 放一本 `book_open`（yaw 0.2 / −0.15）。`cx` 是桌子矩形的中心 x。
  - **边桌上**：一个 `book_stack`（y = 0.5，边桌中心）。
  - **壁灯**：`sconce_wall` 4 盏，在北墙书架第 2 / 4 / 6 / 8 条跨缝的立板正面（x = 0.1 + `SHELF.bay` × k，z = 0.1 + `SHELF.depth`，y = 2.0，yaw 0）。
  - **梯子**不是摆件：它取代障碍物 `ladder`（Task 7 在 `OBSTACLE_ASSET` 里登记，摆在矩形中心、yaw 0），所以资产本身要做成 yaw 0 时就靠向北墙的书架。
  - 书架层板上的东西（书排、画框、垂叶绿植）**不写在 layout 里**，由 Task 7 的 `shelves.ts` 从 `SHELF` 和障碍物矩形生成（数量多、带随机种子）。

- [ ] **Step 5：看海规则的测试**（`src/world/decor.test.ts` 或布局测试，取现有同类测试所在的文件）。两条都要：
  1. **对面的椅背不挡海带**：对每个长桌北侧座位（朝海）的入座眼点 E（`seat.pos`，y = `seatHeight + DIMS.eyeSeatOffset`）和每个长桌南侧座位 S：从 E 到"南墙室内面、窗台板顶面高度"的视线，在 S 的椅背处（S 沿自己的背向 0.21 m）的高度 − 椅背顶（常量 `CHAIR_WINDSOR_TOP = 0.86`，Task 5 的资产门核对资产确实不高于它）≥ 0.03 m。按现在的数：正对的一把在 2.1 m 外，视线高 0.912，余量 0.052。
  2. **高摆件离座位够远**：把现有 `VASE_SEAT_MIN = 1.0` 的规则原样用到桌上的灯和花瓶（现有测试若只遍历窗边的摆件，改成遍历全部 `layout.decor` 里高于 0.25 m 的）。按现在的数：灯在 `cx ± 0.6`、桌子中线，离最近的座位 `hypot(0.6, 0.95) = 1.12 m`。
  - 变异：把 `CHAIR_WINDSOR_TOP` 改成 0.95 → 第 1 条失败；把灯挪到 `cx` → 第 2 条失败。

- [ ] **Step 6：`npm run exports`，验证并提交。** 这一步之后画面还没变（新摆件的资产还不存在：`furniturePlacements` 对未知资产会抛错——所以**本任务先不把新摆件接进 `LAYOUT.decor`**：把它们放在导出的 `LIB_DECOR_M2B`（或函数）里，测试直接测这个列表，Task 7 再并进去）。

```
git add src/layout.ts src/world/decor.test.ts blender/layout.json <改到的测试文件>
git commit -m "feat(layout): shelf module, table boards, library decor and the sea-view rules for it"
```

---

### Task 4：调色板与材质——新槽位、桌面板变体

**Files:**
- Modify: `src/env/palette.ts`、`src/env/palette.test.ts`、`src/env/cel.ts`、`src/env/cel.test.ts`、`blender/palette.json`

- [ ] **Step 1：新槽位**（`src/env/palette.ts` 的 `SLOTS`；颜色从参考图 1 的书脊、坐垫、陶盆上量，下面是起点值，先用 `node tools/patch.mjs docs/reference/ref-1-library.webp x y 12` 各量 5 处取中位色再定）：

```ts
/** 长桌桌面（5 条通长的板）：颜色同 woodHoney，单独的槽位只为了有自己的板变体（env/cel.ts "tabletop"）。 */
woodTable: cel(0xf7c683, 0xcf8e52, 0xb97434),
/** 书脊的另外三种颜色（已有 bookBlue、bookRose；奶油色用 fabricCream，鼠尾草绿用 fabricSage）。 */
bookOchre: cel(0xeec98a, 0xd8ac66, 0xbe9150),
bookTeal: cel(0xa9d3c8, 0x86b8ae, 0x6c9c94),
bookWine: cel(0xd9a09a, 0xbd7f7c, 0xa26866),
```

  - `woodTable` 加进 `WOOD_SLOTS` 和 `PENUMBRA_SLOTS`（桌面在窗光里会接到叶影，要和地板、台面一样的软影和暖半影；`PENUMBRA` 里给它 `woodCounter` 的同一个值）。
  - 书脊在书架里永远背光（北墙晒不到），露出来的是 shade / deep 两带，所以这两带要够亮够有颜色：`palette.test.ts` 加断言——六种书脊色（bookBlue / bookRose / bookOchre / bookTeal / bookWine / fabricCream）两两之间 shade 色的最大通道差 ≥ 28（放在一起分得开），每种的 shade 亮度在 150–215 之间（不发黑、不比墙亮）。
  - `npm run exports` 更新 `blender/palette.json`。

- [ ] **Step 2：`tabletop` 变体**（`src/env/cel.ts`）。读 `counter` 变体的实现，把"板行原点 / 行宽 / 端缝间距"提成参数，`tabletop` 用 `BOARDS.tableTop`（z0、depth / rows；没有端缝）。逐板深浅取 `counter` 的同一幅度，木纹同 `counter`。阴影取样用 `counter` 的同一套（小核 + 宽核，≤ 16 点；现有的取样预算测试要覆盖到新变体）。藤遮罩、吸附开关照 `counter`。`celFor("woodTable")` 返回这个变体。测试：着色器字符串里板行原点和行宽等于布局推出的数；`?ref=1`（`uPaint = 0`）下它退回纯平的 `woodTable` 三带色。

- [ ] **Step 3：验证并提交。** 画面不变（还没有东西用新槽位）；帧哈希与 Task 2 结束时相同。

```
git add src/env/palette.ts src/env/palette.test.ts src/env/cel.ts src/env/cel.test.ts blender/palette.json
git commit -m "feat(env): table-top boards variant and book-spine slots"
```

---

### Task 5：Blender 资产 A——长桌、Windsor 椅、扶手椅、边桌

**Files:**
- Modify: `blender/build_furniture.py`、`blender/lib/kit.py`（只在缺工具时）、`src/world/assetSpecs.ts`、`src/world/assets.test.ts`、`public/assets/models/furniture.glb`、`furniture.manifest.json`、`blender/README.md`

每件资产先 `--only <id> --preview` 迭代到预览图满意，再完整构建。**每件都用 Read 打开预览图（正面、背面）看**，对照参考图 1。

- [ ] **Step 1：`ASSET_SPECS` 先写**（资产门会先失败）：

```ts
// 长桌椅：坐垫顶 = DIMS.seatHeight；椅背顶 ≤ CHAIR_WINDSOR_TOP（0.86）——对面座位看海的视线从它上面过（layout 的看海规则）
chair_windsor: { size: [0.46, null, 0.46], tol: 0.04, maxTriangles: 1600, seatY: DIMS.seatHeight, maxHeight: CHAIR_WINDSOR_TOP },
// 宽和深在资产门里用布局的 table-a 矩形核对（table-b 同尺寸）
table_long: { size: [null, DIMS.tableHeight, null], tol: 0.005, maxTriangles: 1800 },
armchair_reading: { size: [0.72, null, 0.74], tol: 0.05, maxTriangles: 1500, seatY: DIMS.seatHeight, maxHeight: 0.86 },
// 布局里 side-table 是 0.6 × 0.6、高 0.5
side_table_round: { size: [0.6, 0.5, 0.6], tol: 0.01, maxTriangles: 700 },
```

- [ ] **Step 2：`chair_windsor`**（参考图 1 的高背 Windsor 椅）。要点：
  - 在 `chair_spindle_low` 的基础上写（座板、外撇的锥形腿、车珠、横档的做法照搬），**抽出共用的小函数**（腿 + 珠节、横档），不要复制粘贴 40 行；窗边矮椅的几何不许因此改变（它的清单数字——包围盒、三角面——构建前后相同）。
  - 椅背：一道连续的弓形背框（`kit.tube`，从座板后缘两侧升起、在顶上合拢成拱，顶点 z = 0.86），框内 7 根细杆（直径 2.2 cm，八棱或六棱柱）从座板呈扇形散到弓上；不要顶梁和圆耳（那是矮椅的特征）。
  - 奶油色坐垫（`fabricCream`），比矮椅的厚一点（5 cm），四角更圆。
  - 坐的人面朝 −Y（glTF +Z），椅背在 +Y。三角面 ≤ 1600：腿 `verts=8`、细杆 `verts=6`、弓 `seg=6`。
  - 会投影的零件都 ≥ 2 cm；细杆 2.2 cm。

- [ ] **Step 3：`table_long`**（3.6 × 1.1 × 0.66）。要点：
  - 桌面：一块 5 cm 厚的板，四条棱 2.8 cm 的单段 45° 倒角（`kit.chamfer_box`，照窗边台面的做法，长边每 0.5 m 一刀——长而不细分的四边形会让插值精度出问题），槽位 `woodTable`；
  - 牙板：桌面下一圈 9 cm 高、2.5 cm 厚的板，退进桌沿 6 cm，`woodHoney`；长边牙板正中各一个抽屉面（浅浅凸出 8 mm 的板 + 一个黄铜小圆钮，`_nocast`）；
  - 四条车削腿（`kit.lathe`）：上段方、中段鼓、下段收细再一个小球脚，直径 6–9 cm，退进桌角 10 cm；`woodHoney`；
  - 两条长边之间不要横撑（坐的人腿要伸进去）；
  - 宽、深读 `kit.obstacle("table-a")`，不写死。

- [ ] **Step 4：`armchair_reading`**（参考图里没有，按同一位画师的手法：矮胖、圆润、软）。要点：
  - 软包的座、靠背、两个卷边扶手，槽位 `fabricSage`；座垫是单独一块略鼓的垫子（`fabricCream`）；四只短的车削木脚（`woodHoney`，高 10 cm）；
  - 坐垫顶 = `DIMS.seatHeight`；靠背顶 0.84；扶手顶 0.58；总宽 0.72、深 0.74；
  - 软包件用 `kit.rbox` 大倒角（3–5 cm、3 段）或 `kit.blob`，法线全部平滑——它要读成软的，不能读成盒子；
  - 靠背背面是平的一块（背对镜头的机会多，不要留空壳）。

- [ ] **Step 5：`side_table_round`。** 圆桌面（直径 0.6、厚 3.5 cm，`woodHoney`）+ 一根车削的独柱 + 三只外撇的弯脚（`kit.tube`）。高 0.5。

- [ ] **Step 6：资产门**（`src/world/assets.test.ts`）新增：`chair_windsor` 最高零件在 −Z 侧（glTF）、坐垫顶 = 0.40 ± 0.005、最高点 ≤ 0.86；`table_long` 的 x / z 尺寸 = `table-a` 矩形（±5 mm）、桌面顶 = 0.66 ± 0.005、桌面下净高（牙板底）≥ 0.52（腿伸得进去：座高 0.40 + 0.12）；`armchair_reading` 坐垫顶、最高点；四件都过"节点无变换 / 厚度 < 2 cm 必须 `_nocast` / 材质名 `pal.*` / 无贴图无 UV"的既有检查。

- [ ] **Step 7：完整构建、看排排站。** `npm run assets`；`npm run shots` 后打开 `shots/lineup.png`、`lineup-detail.png`：新四件的朝向、比例、描边。（它们还没摆进场景：Task 7。）

- [ ] **Step 8：`blender/README.md`** 的资产列表和文件说明更新。验证并提交。

```
git add blender/build_furniture.py blender/lib/kit.py blender/README.md src/world/assetSpecs.ts src/world/assets.test.ts public/assets/models/furniture.glb public/assets/models/furniture.manifest.json
git commit -m "feat(assets): long table, windsor chair, reading armchair, round side table"
```

---

### Task 6：Blender 资产 B——书架、书排、梯子、壁灯、层板摆件

**Files:** 同 Task 5。

- [ ] **Step 1：`ASSET_SPECS`：**

```ts
// 一跨书架：宽 = SHELF.bay，深 = SHELF.depth，高 = SHELF.height；层板顶面高度 = SHELF.levels（资产门逐层核对）
bookshelf_bay: { size: [SHELF.bay, SHELF.height, SHELF.depth], tol: 0.005, maxTriangles: 900 },
// 书排：宽 ≤ SHELF.row.width、深 ≤ SHELF.row.depth、最高的书 ≤ 0.34（层间净高 0.445）；a–d 整排，e–f 半排（另一半留给摆件）
book_row_a: { size: [null, null, null], tol: 0, maxTriangles: 400, maxHeight: 0.34 },
// …b–f 同
ladder_library: { size: [0.5, 2.6, 0.6], tol: 0.05, maxTriangles: 700 },
sconce_wall: { size: [0.16, 0.3, 0.2], tol: 0.04, maxTriangles: 400 },
picture_frame: { size: [0.3, 0.26, 0.06], tol: 0.03, maxTriangles: 120 },
book_open: { size: [0.34, null, 0.24], tol: 0.03, maxTriangles: 200, maxHeight: 0.06 },
plant_trailing: { size: [0.4, null, 0.3], tol: 0.08, maxTriangles: 900 },
```

- [ ] **Step 2：`bookshelf_bay`**（读 `kit.DIMS` / `layout.json` 里的 `SHELF`，不写死）。要点：
  - 正面朝 −Y（glTF +Z，朝房间）；背板贴 +Y；
  - 两侧立板（厚 `side`）、背板（`back`，`woodPanel`：书后面要比书架框暗一档，书才读得出来）、5 块层板（顶面在 `levels`）、顶上的檐口（一条略挑出 2 cm 的横饰 + 圆角线脚）；
  - 下部矮柜：0 – `cabinetTop`，两扇门，每扇是"框 + 退进 8 mm 的芯板"（芯板 `_nocast`），各一个黄铜小钮；台口板（`cabinetTop` – `levels[0]`）向前挑出 3 cm；底下 8 cm 的踢脚退进 2 cm；
  - 框和层板 `woodHoney`；所有零件互相插入 ≥ 2 cm；
  - 相邻两跨的立板会背靠背重合：**不在阳光里**（北墙，Task 3 的 `sunlit` 测试守着龟背竹，这里另加一条：北墙书架正面 0–3.4 m 高、每跨中点 `sunlit` 为 false），所以允许；但檐口和台口在跨缝处要对得齐（同一个截面），拼起来读成一整面书架。
  - 西墙那一跨是同一件资产转 90°：它的东侧立板露在外面，所以**两侧立板的外侧面都要是完成面**（不能是空的）。

- [ ] **Step 3：书排 `book_row_a` … `f`。** 写一个带种子的生成器 `_book_row(seed, fill)`：
  - 从左到右排书，每本是一个盒子：厚 2.2–5.5 cm、高 20–32 cm、深 14–19 cm（书脊朝 −Y 对齐到同一个前口平面，再各自随机退进 0–1.5 cm）；颜色从六个书脊槽位里取，**相邻两本不同色**，同色的书合并成一个零件（一排最多 6 个零件）；
  - 每排 1–2 处"斜靠"：一本书绕 Y（Blender）倾 8–14°，靠在邻书上（留出的三角形空隙要看得见）；每排 0–1 处平放的两三本一摞；
  - 书之间留 1–2 mm 的缝（不重合，避免共面闪烁），书底落在 z = 0；
  - `fill` = 1.0 的四种（a–d，不同种子，总宽 1.18–1.24）；`fill` = 0.55 的两种（e 靠左、f 靠右，空出的一半给摆件）；
  - 所有书零件对象名带 `_nocast` 和 `_noline`（书架在背阴里，书不需要投影；逐本描边太密、也太费面——一排约 28 本 × 12 面）。**不倒角**、平直着色。
  - 资产门：每排三角面 ≤ 400；相邻书脊不同色这条在构建脚本里断言（构建时检查，失败中止）。

- [ ] **Step 4：`ladder_library`。** 两根 5 × 3 cm 的边梁 + 7 根 3 cm 圆踏棍，总长约 2.75 m，以约 77° 靠在书架上；顶端两个黄铜小钩（`_nocast`）。**朝向是例外**（和 `counter_window` 一样是贴墙家具）：摆放 yaw 0 时梯子顶要靠向北墙（世界 −z = glTF −Z = Blender +Y），所以梯脚在 Blender −Y 一侧（y = −0.3）、顶端靠点在 +Y 一侧（y = +0.3，高 2.6）。占地 0.5 × 0.6 对得上布局的 `ladder` 矩形（宽和深读 `kit.obstacle("ladder")`）。在 `blender/README.md` 的"坐标"一节记下这个例外。

- [ ] **Step 5：`sconce_wall`。** 黄铜背板（贴墙，埋入 2 cm 的那部分算在包围盒里）+ 一根弯臂（`kit.tube`）+ 朝下的小灯罩（`pal.glow`，照 `lamp_brass` 灯罩的做法，小一号）+ 黄铜边。原点在背板中心的墙面上（不是地面：摆放的 y = 2.0 是背板中心）——**这是例外，在 `blender/README.md` 的约定里写明**，资产门对它跳过"最低点 = 0"的检查（若有这条）。

- [ ] **Step 6：`picture_frame`、`book_open`、`plant_trailing`。**
  - 画框：木框（`woodDark`）+ 一块纸色的画芯（`paper`，`_nocast`）+ 画芯上两三块平涂的色块（`bookBlue` 的海、`leaf` 的岸，各是一片 3 mm 的薄板，`_nocast` `_noline`）；后倾 8° 靠着背板站在层板上。
  - 摊开的书：两叠向两侧微微拱起的纸页（`paper`）+ 下面露一圈的封面（`bookRose` 或 `bookBlue`），高 ≤ 6 cm。
  - 垂叶绿植：一只小白瓷盆（`ceramic`）+ 5–7 条从盆沿垂下 0.3–0.6 m 的藤（`vineStem` 细管，`_nocast`）+ 每条藤上 6–10 片小叶（`leaf` / `leafLight`，照 `vase_hydrangea` 里叶片的做法，`_nocast`）。原点在盆底中心；垂下来的部分在 −Y 一侧、伸到层板前沿以外并低于层板（包围盒的最低点为负，资产门对它不查"最低点 = 0"，改查"盆底 = 0"）。

- [ ] **Step 7：资产门**新增：`bookshelf_bay` 的 5 块层板顶面 = `SHELF.levels`（±3 mm；从 GLB 里按零件名 `bookshelf_bay_board<k>` 读包围盒）、总高 = `SHELF.height`、宽 = `SHELF.bay`；每个 `book_row_*` 的宽 ≤ `SHELF.row.width`、深 ≤ `SHELF.row.depth`、高 ≤ 0.34、全部零件既 `_nocast` 又 `_noline`；`sconce_wall` 有且只有一个 `pal.glow` 零件。

- [ ] **Step 8：完整构建、看排排站、验证并提交。** 排排站视图若因件数变多排不下，调 `src/world/lineup.ts` 的排布（它是按占地自动排的，确认新件没有互相重叠——`lineup.test.ts` 有这条）。

```
git commit -m "feat(assets): bookshelf bay, book rows, ladder, sconce and shelf decor"
```

---

### Task 7：运行时接入——把图书馆摆满

**Files:**
- Create: `src/world/shelves.ts`、`src/world/shelves.test.ts`
- Modify: `src/world/placements.ts`、`placements.test.ts`、`contact.ts`、`contact.test.ts`、`src/layout.ts`（把 Task 3 的摆件并进 `LAYOUT.decor`）、`src/app/shots.ts`、`shots.test.ts`、`src/app/probes.test.ts`、`src/world/decor.test.ts`、`tools/gate.json`、`tools/e2e.mjs`

- [ ] **Step 1：`src/world/shelves.ts`。** 纯函数 `shelfPlacements(layout): Placement[]`：
  - 北墙：`bookshelf` 矩形沿 x 切成 `SHELF.bay` 宽的跨，每跨一件 `bookshelf_bay`（位置 = 跨的占地中心，yaw 0，`replaces: "bookshelf"`）；西墙：`bookshelf-west` 一跨，yaw = π/2（正面朝 +x），`replaces: "bookshelf-west"`；
  - 每跨每层一件"层板内容"，y = `SHELF.levels[k]`，z（或 x）= 层板前沿退 `row.setback` 再退半个 `row.depth`：按**带种子的确定性哈希**（跨号、层号 → 0…1；不用 `Math.random`）选 `book_row_a…d`；约每 8 格有 1 格选半排（e / f）+ 一件摆件（`picture_frame` / `plant_trailing` 轮流）放在空出的那一半；
  - 硬约束：`plant_trailing` 只放在第 2、3 层（y 1.38 / 1.86：垂下来的藤不能挡住矮柜门以下，也别高到看不见）；层板上不放 `vase_hydrangea`（高 0.49，放不进层间净高 0.445）；被梯子挡住的那一跨（梯子的 x 范围内）第 1–3 层只放整排书；
  - 相邻两格不用同一种书排；全场至少各用到 a–f 一次。
  - 测试：跨数 10 + 1；每件 `bookshelf_bay` 的占地落在对应障碍物矩形内（±1 mm）；每件层板内容的包围盒（用 manifest 的资产包围盒）落在本跨两侧立板之间、背板之前、不高于上一层层板底；相邻不同、每种至少一次；函数是确定的（调两次结果深相等）；摆件数量在 4–8 之间。

- [ ] **Step 2：`placements.ts`。**
  - `FIXTURE_ASSET` 加 `chair: "chair_windsor"`、`armchair: "armchair_reading"`；
  - `OBSTACLE_ASSET` 加 `"table-a"` / `"table-b"` → `table_long`、`"side-table"` → `side_table_round`、`"ladder"` → `ladder_library`；
  - `furniturePlacements` 末尾并入 `shelfPlacements(layout)`；
  - `AssetId` 的并集类型补全（漏一个，类型检查会报）；
  - 把 Task 3 的 `LIB_DECOR_M2B` 并进 `LAYOUT.decor`；龟背竹的摆放**先不加**（资产在 Task 8 才有；`plant-monstera` 这个障碍物在那之前由灰盒画占位盒——确认灰盒确实画了它）。
  - `placements.test.ts`：12 把长桌椅的位置 / yaw = 座位的；南侧 6 把的椅背在 +z 一侧（朝陆地坐）；两张桌子在各自矩形中心；灰盒跳过的 id 集合现在包含全部图书馆座位和 `table-a`、`table-b`、`side-table`、`bookshelf`、`bookshelf-west`、`ladder`。

- [ ] **Step 3：接触贴片与灯光圈。** `contact.ts`：新家具（桌腿、椅腿、扶手椅、边桌、书架、梯子脚）都有接触贴片（按现有规则由占地生成；长桌的占地是整张桌面的投影——**贴片应该在四条腿下，不是整张桌子下**：给 `Footprint` 加可选的"多块"形式，或者对 `table_long` 用清单里腿零件的包围盒，取实现起来更小的那种，并写测试"桌面正下方中点没有贴片"）。桌上的两盏 `lamp_brass` 有光圈（`lampPools` 现在按障碍物找台面高度，确认它对 `table-a/b` 也成立）；壁灯没有光圈。

- [ ] **Step 4：探针视线守卫扩到全部摆放。** `src/world/decor.test.ts` 里"装饰物不在任何场景探针的取样圆盘视线上"的测试，现在只遍历 `LAYOUT.decor`：改成遍历 `furniturePlacements(LAYOUT)` 的全部（椅背、桌上的灯、书架都可能挡）。它失败时**挪家具或摆件，不挪探针、不放宽**；实在两难（例如 `midWall` 被书架合理地挡住）就停下来报告，由主会话去问项目所有者。`counterShadow` 探针（窗边台面影子里的地板点）旁边会多出长桌椅吗？不会（长桌在 z ≤ 6.2），但测试说了算。

- [ ] **Step 5：新机位 `bookshelf`。** `src/app/shots.ts`：站在两张长桌之间靠南（x = 7.0，z = 6.6），眼高 `DIMS.eyeStand`，朝北偏西（朝向 `(5.0, 1.6, 0.3)`），画面里要有：至少 4 跨书架从矮柜到檐口、梯子、一盏壁灯、一张长桌的一端。`shots.test.ts` 照现有机位的写法加断言（相机在可走区域里、离墙够远、关键点投影在画面内）。`tools/capture.mjs` 的列表若是写死的，同步。

- [ ] **Step 6：e2e。** "有真模型的座位点得中、能坐下、朝向与眼高正确"那一步，按 `fixture` 分三类各跑一次：`chairLow`（窗边）、`chair`（长桌）、`armchair`（阅读角）；从 `__world()` 读座位，不写死 id。`__assets()` 的 `covered` 断言：图书馆的全部座位都在里面。变异：`FIXTURE_ASSET` 去掉 `armchair` → 扶手椅那一类的步骤失败（"没有被真模型覆盖"）。

- [ ] **Step 7：预算。** 跑 `npm run gate`，记下 library-overview 的绘制调用、三角面、`__frameCost`、`__pickCost`。
  - 三角面 ≤ 240 000（本计划 0.5 节的目标；门里的上限仍是 300 000，不动）。超了：先看书排（是否真的全部 `_noline`）、椅子（1600 × 12 × 2）。
  - 绘制调用：`callsMax` 60 → 实测值 + 10（预计 65–75 → 75–85），changelog 写明每多出的一次是哪个（槽位 × 是否投影）组合，并写"依赖：槽位数 = N"。能合并的先合并：同色不同名的槽位（`woodCounter` / `woodWainscot` / `woodTable` 是因为变体不同才分开的，不能并）；只为 `_nocast` 而多出来的一组若三角面极少，考虑把那几个零件改成投影（≥ 2 cm）或并进别的零件。
  - `__frameCost` 中位数 ≤ 8 ms、`__pickCost` ≤ 0.5 ms：超了就停下来报告数字，不要自己砍已验收的东西（藤叶、窗帘）。

- [ ] **Step 8：看图。** `npm run shots`，**全部**机位过一遍。图书馆的 `library-overview`、`third-person`、`seated-longtable`、`seated-window`、`reading-corner`、`bookshelf`、`wall`（若它拍的是图书馆）：没有淡紫色家具了（小人除外）；桌面读成 5 条板；`seated-longtable` 里桌面不再占掉下面 40 % 的一整块平色（它现在是有板缝、有叶影的蜜色木头，上面有灯和书）；对面椅背没有切进海带；书架读成"一整面"，书有高矮和颜色节奏。把看到的问题写进报告（不在本任务里调造型：那是 critic 循环的事；明显的错——穿插、悬空、朝向反了——当场修）。

- [ ] **Step 9：验证并提交。**

```
git commit -m "feat(world): the library is furnished - tables, chairs, reading nook, bookshelves and books"
```

---

### Task 8：Tripo 龟背竹（由主会话执行生成；入场脚本可派给实现 agent）

**Files:**
- Create: `blender/import_tripo.py`、`blender/tripo/README.md`
- Modify: `blender/build_furniture.py`（把导入的资产并进同一次构建）、`blender/README.md`、`src/world/assetSpecs.ts`、`assets.test.ts`、`placements.ts`、`.gitignore`（`blender/tripo/raw/`）

- [ ] **Step 1：生成**（主会话）。遵循 `generate-tripo-hd-assets` skill。提示词的要点：一盆龟背竹（monstera deliciosa），6–8 片带裂口的大叶、叶柄从盆中央散开，圆润的白瓷盆，卡通 / 手绘动画风、形体简洁、无背景；总高约 1.2 m 的比例。原始 GLB 存到 `blender/tripo/raw/plant_monstera.glb`（不进仓库），提示词、任务 id、生成参数、日期记进 `blender/tripo/README.md`。先看 Tripo 的预览图：叶片要读得出"龟背竹"、盆是简单的旋转体；不满意就重生成（最多 3 次，之后回来问项目所有者）。

- [ ] **Step 2：`blender/import_tripo.py`**（无界面）。输入：原始 GLB、资产 id、目标高度、允许的槽位列表、三角面上限。流程：
  1. 导入，合并成一个网格，应用变换；按包围盒把最低点放到 z = 0、占地中心放到原点，等比缩放到目标高度（1.25 m）；**朝向**：叶子最茂盛的一面朝 −Y（Blender），做不到自动判断就留一个 `--yaw` 参数，由人看预览图决定，并把用的值记进 README。
  2. 减面（Decimate，collapse）到三角面上限的 95 %；减面**之前**先把每个面的颜色取好（下一步），减面之后用最近面传递，否则 UV 会被减面搅乱——或者先减面（保 UV 接缝）再取色，哪种颜色边界更干净用哪种，报告里附两种的预览图。
  3. **按贴图颜色归槽**：对每个面，在基础色贴图上取面心 UV 处的颜色（线性 → sRGB），在允许的槽位（`leaf`、`leafLight`、`leafOlive`、`vineStem`、`ceramic`、`terracotta`）里找 **shade 色**最近的一个（距离用 Lab 或简单的加权 RGB，写清楚用的哪种）；然后做 2 轮"邻面多数表决"去掉孤立的杂色面；瓷盆（按高度 < 盆高、且颜色近白）整体强制为 `ceramic`，盆里的土强制为 `terracotta`。
  4. 按槽位拆成零件（`plant_monstera_<槽位>`），删掉 UV 和贴图，材质换成 `pal.<槽位>`；法线按 40° 平滑。
  5. 叶片薄（Tripo 的叶子多半不到 2 cm）：**全部零件 `_nocast`**（正偏移阴影下薄投影体会在阳光里整片变黑；这盆放在晒不到的地方，脚下有接触贴片）。
  6. 交给 `kit.asset` / `measure`；`kit.check` 对 Tripo 资产只查"材质名、厚度标记"，不查"每个零件是封闭实体"（按槽位拆开后单个零件必然是开口的）——用一个显式的参数关掉那一条，不要改 `check` 的默认行为。
- [ ] **Step 3：`ASSET_SPECS`：** `plant_monstera: { size: [null, 1.25, null], tol: 0.05, maxTriangles: 6000 }`，资产门加：占地 ≤ 0.9 × 0.9（叶子可以伸出盆外，但别伸到 `plant-monstera` 障碍物矩形外 0.25 m 以上——玩家走过时不穿叶子）、全部零件 `_nocast`、只用了允许的 6 个槽位、无贴图无 UV。
- [ ] **Step 4：接入。** `OBSTACLE_ASSET["plant-monstera"] = "plant_monstera"`；看 `lineup` 和 `third-person` / `library-overview` / `reading-corner`：它读成同一位画师画的吗？（平涂三带 + 墨线下，Tripo 模型常见的问题：碎面导致色块边缘锯齿、墨线在叶子裂口处打结。色块碎 → 加大多数表决的轮数；墨线乱 → 叶片零件加 `_noline` 只留盆的墨线，并在报告里附对比图。）
- [ ] **Step 5：验证并提交。** 预算数字更新进报告。

```
git commit -m "feat(assets): Tripo intake (decimate, palette slots from texture colour) and the monstera"
```

---

### Task 9：M2a 验收留下的打磨项（只做图书馆和海景机位看得到的）

来源：`docs/critic-brief-m2.md` 第 3 节末尾"留给 M2b 顺手做的打磨项"。每一项改完都要证明"不许破坏的"清单没动（相关区域前后逐像素或逐块对比）。

- [ ] **云身里的蓝灰色块**（`src/env/outdoor.ts` 的 `cloudPixels`）：现在是孤立的小横条，小云上像眼睛 → 改成从云底往上长的一整片（底部最浓、向上渐淡、上缘跟着云瓣起伏），小云（图集里面积最小的那几种形状）不放色块。现有的色块测试（2–3 块、落在云体内、软边）相应改写，变异证明新测试会咬。
- [ ] **大塔云的楔形底**和**云底碎絮的 1 px 斜发丝线**：塔云的底用和其它云相同的"宽缓的碗"幅度上限；碎絮宽度不足 1.5 px 时淡没（照浪线的做法）。
- [ ] **灯罩是纯平的奶黄色**（`lamp_brass`、`sconce_wall`）：`pal.glow` 是不受光的单色。给发光材质加一个很轻的竖向渐变（上沿亮、下沿略深略橙，属于水彩层 × `uPaint`，`?ref=1` 下仍是纯色），不加贴图。
- [ ] **小物件的描边在 6–7 m 外偏重**：`src/env/outline.ts` 的距离变细现在是"4 m 外减到一半"；改成继续减到 10 m 处的 0.3 倍（先在 `library-overview` 上量窗边椅腿的墨线占比，改后再量）。
- [ ] **窗帘下摆的硬高光条**（`seated-window` 左下）：查成因（多半是下摆波浪边的法线在最底一圈朝上，被判成受光）后修；修法写进报告。
- [ ] **seated-window 台面上的叶影是边缘圆滑的大块**：这是宽核把成簇的叶影并成一片。只在 `counter` 变体上把宽核半径从约 15 cm 减到约 9 cm 试一次，量台面叶影占比（要仍在 0.08–0.35）和 48 px 块的粗 sd；更像叶子就留下，否则恢复并在报告里写"试过，不行"。
- [ ] 验证并提交（一项一个提交）。

不在本任务里做的（M2c）：lounge-window 天花板上空心梯形的光斑、seated-sofa 里图书馆外墙没有檐口、浪头、窗帘杆端头。

---

### Task 10：图书馆的 critic 循环、验收、沉淀（由主会话执行，不派给实现 agent）

- [ ] **Step 1：更新须知** `docs/critic-brief-m2.md`：第 1 节写明"图书馆已全部是最终品质，休息室、露台和小人仍是占位"；第 3 节加"M2b 开始时的状态"小节（新增了哪些东西、哪些是 Tripo）；第 5 节的截图清单加 `bookshelf`；"不评"的清单改成只剩休息室 / 露台 / 小人。评分维度不变（接近参考 / 氛围 / 统一 / 海景 / 造型 / 瑕疵，全部 ≥ 8）。
- [ ] **Step 2：`/loop` critic 循环。** 做法同 M2a：critic 只拿须知、两张参考图、`shots/`；每条 TOP ISSUE 先自己复核（看图、量参考图和截图、查代码）再派实现 agent；每轮定下来的结论带数字追加到须知第 3 节并提交；**送审前自己把全部机位看一遍**；连续三轮分数不动就只问"挡路的问题"。陪跑通过后换一位全新的 critic 验收。
- [ ] **Step 3：项目所有者确认。** 发最终截图和评分走势；请所有者在自己的 Chrome 里打开游戏走一圈、坐三种椅子各一次，并留意有没有每秒一顿的卡顿（M2a 审查里那个只在测试环境下证实的显卡呈现阻塞）。
- [ ] **Step 4：沉淀。** 把本里程碑的经验写回 `building-threejs-scenes` skill（预计：按包围盒粗筛的精确拾取与"帧代价"钩子、书架这类高重复内容的模数化与确定性摆放、Tripo 模型按贴图颜色归到调色板槽位的入场流程及其失败模式、样板通过之后铺满全场时分数怎么变）。
- [ ] **Step 5：最终整体审查**（审查员 agent：只看跨模块的缝、自选 5–8 个变异、给数字）→ 处理"必须修" → 更新 README 和设计文档 → 问项目所有者是否合并进 `master` 并打标签 `m2b-library-done`。
- [ ] **Step 6：写 M2c 计划**（休息室、露台、椰子树、小帆船、海鸥、全场验收）。

---

## 自查记录

- **设计文档 M2b 行（"其余 Blender 家具、展示件、露台与休息室、帆船与海鸥"）的覆盖：** 图书馆的家具与摆件 → Task 5–7；Tripo 展示件的入场流程和第一件（龟背竹）→ Task 8；**休息室、露台、椰子树、小帆船、海鸥明确留给 M2c**（项目所有者 2026-11-25 的决定）。里程碑表需要把 M2b 再拆成 M2b / M2c：Task 10 Step 5 更新设计文档时一并改。
- **M2a 最终审查留下的事：** 着色器里的屏幕导数与 `sin` 哈希 → Task 2；悬停拾取代价 → Task 1；绘制调用与三角面预算 → Task 1、7；`sea.seaFar` 探针余量小 → 本计划不动海面结构（Task 9 只动云），不会碰它；`loadAsync` 没有超时、重试路径只有手测、没有帧率上限 → **不在本计划内**，记在 M5（降级路径逐一验证、画质自适应）。
- **占位符检查：** 资产的造型用"要点"描述而不是逐行代码——这是有意的：M2a 的经验是造型要在预览图上迭代，逐行写死的建模代码在第一轮 critic 之后就全改了；但每件资产的尺寸、槽位、三角面上限、朝向、必须通过的断言都是写死的数字。着色器任务（Task 2、4）给的是"照哪个现有变体改、参数取什么、要通过哪些测试和画面对比"，因为它们必须先读 `cel.ts` 现有实现才能动手。
- **名字一致性：** 资产 id（`chair_windsor`、`table_long`、`armchair_reading`、`side_table_round`、`bookshelf_bay`、`book_row_a`–`f`、`ladder_library`、`sconce_wall`、`picture_frame`、`book_open`、`plant_trailing`、`plant_monstera`）在 0.5 节的表、`ASSET_SPECS`、Task 5–8 里一致；槽位名（`woodTable`、`bookOchre`、`bookTeal`、`bookWine`）在 Task 4、6 里一致；常量 `SHELF`、`BOARDS.tableTop`、`CHAIR_WINDSOR_TOP`、`LIB_DECOR_M2B` 在 Task 3、5、6、7 里一致；钩子 `__frameCost`、`__pickCost` 在 Task 1、7 里一致。
- **摆件高度：** 层板上不放 `vase_hydrangea`（高 0.49 > 层间净高 0.445），层板摆件只有画框和垂叶绿植；花瓶只在窗边台面和 table-b 上。梯子是障碍物的替身（`OBSTACLE_ASSET`），不是 `decor`。
