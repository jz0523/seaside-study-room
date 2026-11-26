# M2c：休息室、露台、椰子树、小帆船、海鸥 实施计划

> **For agentic workers:** 按批次执行（A → B → C），每批一个实现者，批与批之间由主会话看图把关。步骤用 `- [ ]` 勾选。

**Goal:** 把休息室和露台剩下的淡紫色占位物全部换成最终品质的家具，在室外加上椰子树、一艘慢慢移动的小帆船和偶尔飞过的海鸥，然后让全场各机位通过 critic（六项 ≥ 7）。做完之后场景里的淡紫色只剩小人（M3），软木板上的便利贴是 M4。

**Architecture:** 完全沿用 M2b 的做法，不引入新机制：颜色只来自 `palette.ts` 的三带槽位；家具由 `blender/build_furniture.py` 生成进同一个无贴图的 `furniture.glb`；运行时按"槽位 × 是否投影"合批，描边是合并的反向外壳。新增的只有三样小东西：（1）障碍物摆放可以带 yaw（沙发 B 朝东）；（2）两件会动的东西——小帆船（GLB 里的一件资产，单独一个网格，位置是环境时间的纯函数）和海鸥（代码生成的一个小网格，每帧改顶点）；（3）一条适用于所有朝海休息位的看海规则。

**Tech Stack:** three.js r187、TypeScript、Vitest、Playwright 工具（`npm run shots | gate | e2e`）、Blender 5.2 无界面模式（`npm run assets`）。

**项目所有者已定的事：**
- 椰子树、小帆船用 Blender 做，不用 Tripo（2026-11-25）。
- 休息室和露台没有新的参考图，按现有画风延伸。
- 放宽版流程（"可以适当宽松些，不需要每个画面都那么完美；尽量加速开发；降低些画面质量换帧数也可以"）。
- 三角面上限 30 万；真正的判据是集显上 60 fps。

**不在本计划里：** 远处的小岛和灯塔（规格 4.1 节提过，里程碑表的 M2c 一行没有列）；软木板上的便利贴（M4）；小人（M3）；茶水台的"喝茶"动作（M3 / M4）。

---

## 0. 约定

**先读：** `docs/superpowers/plans/2026-11-25-m2b-library-furnishing.md` 的第 0 节（全局约定）和 0.1 节（放宽版）。它们对本计划全部适用，这里不重复。分支是 `m2c-lounge-terrace`（从 `master` @ `m2b-library-done` 开），所有批次在这个分支上依次提交。

**放宽版在本计划里的具体含义：**
- 每件 Blender 资产预览最多迭代 3 轮：读得出是什么、比例对、没有穿插就过。
- 不做变异验证。新测试只写下面点名的那些。
- `npx vitest run`、`npx tsc --noEmit`、`npm run gate`、`npm run e2e`、`npm run shots` 各跑一次（一次只跑一个）。
- 截图用 Read 工具看：本批相关的机位，加 `library-overview`、`seated-window`、`third-person` 三张防连带。
- 仍然不许：删测试或放宽 gate 阈值来变绿；`git add` `bgm/`、`sound/`；改"铺满全场时不许破坏的"清单里的东西而不先报告；打 tag、换分支、建 worktree、`git stash`、删 `node_modules`。
- `tools/gate.json` 里的上限（`callsMax` 等）由主会话在批次 C 里定；实现者遇到预算门变红，把读数写进报告，不要自己改上限。

**现状（master @ b5a3c49，集显）：** library-overview 64 次绘制调用（上限 74）、212 370 三角面（上限 300 000）；帧代价中位数 1280×720 约 4–4.7 ms（上限 8），高分屏 2133×1333 约 6.3–6.6 ms（上限 12）；悬停拾取最慢一格 0.14–0.19 ms（上限 0.5）；单测 791 条；e2e 87 条。

**M2c 结束时的目标：**

| 项 | 目标 |
|---|---|
| critic（全场各机位） | 六项全部 ≥ 7，一位 critic，最多 3 轮 |
| 场景里的淡紫色 | 只剩小人；`buildGraybox` 不再画任何家具 |
| 三角面 | ≤ 275 000（留 2.5 万余量；M3 的角色要另议预算） |
| 绘制调用 | 实测后由主会话定上限，预计 75–90 |
| 帧代价 | 限值不变（8 ms / 12 ms）；高分屏检查加上 `lounge-window` 和 `terrace` 两个机位 |
| 悬停拾取 | ≤ 0.5 ms / 次 |

**各资产的尺寸与三角面上限**（写进 `ASSET_SPECS`；尺寸是宽 x × 高 y × 深 z，正面朝 +Z）：

| 资产 id | 数量 | 尺寸（m） | 单件上限 | 描边 | 说明 |
|---|---|---|---|---|---|
| `sofa_two` | 2 | 2.0 × 0.75 × 0.9 | 2 000 | 是 | 双人沙发；座面 0.38；木脚、亚麻色软垫、两只靠枕（一只海青、一只珊瑚） |
| `beanbag` | 2 | 0.9 × 0.6 × 0.9 | 700 | 是 | 懒人沙发；坐下去的凹陷处高 0.25；海青色 |
| `stool_bar` | 3 | 0.38 × 0.62 × 0.38 | 800 | 是 | 吧台凳，座面 0.62，圆座、四条外撇的腿、一圈脚踏 |
| `bar_counter` | 1 | 2.7 × 0.95 × 0.35 | 700 | 是 | 面海窄吧台：厚台面 + 两端和中间的立板，朝凳子一侧（−Z）敞开 |
| `tea_counter` | 1 | 3.0 × 0.9 × 0.6 | 1 400 | 是 | 茶水台：带门板的矮柜（和书架矮柜同一种做法），台面蜜色 |
| `tea_set` | 1 | 0.42 × 0.2 × 0.3 | 900 | 是 | 托盘 + 白瓷茶壶 + 三只杯子 |
| `tea_cup` | 3 | 0.12 × 0.08 × 0.12 | 160 | 否 | 单只杯子带小碟（吧台、茶几、露台边桌各一只） |
| `snack_plate` | 1 | 0.26 × 0.12 × 0.26 | 400 | 否 | 高脚点心盘，上面几块马卡龙色的小点心 |
| `shelf_wall` | 1 | 1.6 × 0.2 × 0.22 | 200 | 是 | 茶水台上方的搁板 + 两只托架；`origin: "wall"`（零件 `shelf_wall_plate` = 搁板本体的后沿所在平面） |
| `coffee_table` | 1 | 1.0 × 0.4 × 0.55 | 500 | 是 | 沙发 A 前的矮茶几 |
| `rug_lounge` | 1 | 3.4 × 0.02 × 2.0 | 300 | 否 | 地毯：海青底、奶油色边和两道细条；`_nocast` |
| `lamp_floor` | 1 | 0.4 × 1.6 × 0.4 | 600 | 是 | 落地灯：黄铜杆、和台灯同一种灯罩（发光） |
| `lounger_deck` | 3 | 0.7 × ≤ 0.70 × 1.9 | 1 300 | 是 | 露台躺椅：木框、奶油色垫子、一条海青条纹毛巾；靠背在 −Z 一头（头朝北、脚朝海），躺下的座面 0.30 |
| `table_patio` | 1 | 0.5 × 0.45 × 0.5 | 400 | 是 | 露台小圆桌，中心留阳伞杆的位置 |
| `parasol` | 1 | 2.6 × 2.45 × 2.6 | 900 | 伞面否、杆是 | 阳伞：杆 5 cm、八片伞面（奶油 / 海青相间）、下沿 ≥ 2.05 |
| `planter_hydrangea` | 1 | 0.5 × ≤ 0.90 × 0.5 | 1 600 | 否 | 白色方花箱里的一丛绣球（和花瓶里的花同一种做法） |
| `palm_tree` | 2 | 约 3.6 × 5.2 × 3.6 | 2 600 | 否 | 椰子树：弯的树干（顶部向 +X 偏约 0.8 m）、9–11 片羽状叶、一小串椰子；整棵 `_nocast`、`_noline` |
| `sailboat` | 1 | 1.6 × 6.5 × 5.0 | 500 | 否 | 小帆船：白船身、木色舷边、一主一前两面奶油色帆；船头朝 +Z；不进静态批次 |

合计约 2.9 万面，描边外壳再加约 1.6 万，完成后全场约 25.7 万面。

---

## 批次 A：休息室

**Files:**
- Modify: `src/layout.ts`、`src/layout.test.ts`、`src/env/palette.ts`、`src/env/palette.test.ts`、`blender/build_furniture.py`、`blender/lib/kit.py`（需要时）、`blender/README.md`、`src/world/assetSpecs.ts`、`src/world/assets.test.ts`、`src/world/placements.ts`、`src/world/placements.test.ts`、`src/world/fixtures.ts`、`src/world/fixtures.test.ts`、`src/world/decor.test.ts`、`src/world/lineup.ts`、`src/app/shots.ts`、`tools/e2e.mjs`
- Regenerate: `public/assets/models/furniture.glb`、`furniture.manifest.json`、`blender/layout.json`、`blender/palette.json`

- [ ] **A1 调色板。** 在 `SLOTS` 里加最多 4 个三带槽位，颜色要从已有的色里长出来（海、奶油、蜜色木、绣球的蓝和粉），不要引入新的色相：
  - `linen`（沙发、躺椅垫、伞面的奶油亚麻色：比 `woodWhite` 暖一点、比墙深一点，放在奶油墙前面要读得出来）；
  - `seaCloth`（海青色的布：靠枕、懒人沙发、地毯、毛巾条纹、伞面；从近岸海水的浅青往灰里收一点）；
  - `coral`（珊瑚 / 玫瑰色的点缀：一只靠枕、点心；量很少。和 `bookRose` 够接近就直接用 `bookRose`，不加槽位）；
  - `palmTrunk`（椰子树干：灰褐，比 `woodDark` 浅、偏灰）。
  椰子叶用现有的 `leafLight` / `leaf` / `leafOlive`。跑 `npm run exports`。`palette.test.ts` 里已有的"三带关系"类断言对新槽位也要成立。
- [ ] **A2 布局。**
  - 障碍物摆放带 yaw：`placements.ts` 的 `OBSTACLE_ASSET` 改成 `Record<string, AssetId | { asset: AssetId; yaw: number }>`（或等价写法）。`sofa-a` yaw 0（靠北墙、朝海），`sofa-b` yaw `Math.PI / 2`（靠西墙、朝东；矩形 0.9 × 2.0，资产转 90° 后占地与它一致，资产门核对）。
  - `FIXTURE_ASSET` 加 `stool: "stool_bar"`、`bean: "beanbag"`。沙发的两个座位在 `sofa_two` 本体上，不另画。
  - `OBSTACLE_ASSET` 加 `tea-counter`、`bar-counter`、`sofa-a`、`sofa-b`、以及下面三个新障碍物。
  - 新障碍物（`kind` 取最接近的现有值，不新增 kind，除非类型检查要求）：
    - `coffee-table`：`rect(18.6, 2.0, 19.6, 2.55)`，高 0.4（沙发 A 的入座点 z = 1.55，离桌沿 0.45）；
    - `floor-lamp`：`rect(20.3, 0.25, 20.7, 0.65)`，高 1.6 → `lamp_floor`；
    - `plant-lounge`：`rect(22.3, 0.45, 22.8, 0.95)`，高 1.3 → 复用 `plant_monstera`，yaw `Math.PI`（收着的一侧朝东墙）。
  - 休息室摆件 `LOUNGE_DECOR`（并进 `LAYOUT.decor`）：
    - `rug-lounge`：`rug_lounge`，中心 (17.4, 4.6)，y 0；
    - 茶水台上（y 0.9，台面矩形 x 15–18、z 0.1–0.7）：`tea_set` (16.0, 0.4)、`snack_plate` (17.0, 0.42)、`vase_hydrangea` (17.65, 0.4)；
    - 搁板 `shelf_wall`：(16.5, 北墙室内面)，y 1.55，yaw 0；搁板上（y = 搁板顶面）：`plant_trailing` (15.95)、`picture_frame` (16.6)、`book_stack` (17.05)，z 取搁板中线；
    - 茶几上（y 0.4）：`book_open` (18.9, 2.27)、`tea_cup` (19.35, 2.2)；
    - 吧台上（y 0.95）：`tea_cup` (21.7, 6.12)。**吧台上不放任何高于 0.12 m 的东西。**
  - 沙发 / 懒人沙发 / 凳子的座位坐标不动。
- [ ] **A3 看海规则（新测试，`src/world/decor.test.ts`）。** 对每个 `kind === "rest"` 且 `yaw === 0`（朝海）的座位：摆放清单（`furniturePlacements`）里凡是在它正前方（`z > seat.z + 0.3`）、`|x − seat.x| ≤ 1.2` 的东西，顶面高度（摆放 y + 资产清单里的高度）≤ 入座眼高（`seatHeight + DIMS.eyeSeatOffset`）− 0.15。两类例外写在测试里并各带一句理由：这个座位自己的家具（凳子面前的吧台）；截面 ≤ 6 cm 的杆（阳伞杆，和窗梃同理）以及整体在眼高 + 1.0 以上的东西（伞面）。批次 B 的露台家具也要过这条。
- [ ] **A4 资产。** 按上表做 `sofa_two`、`beanbag`、`stool_bar`、`bar_counter`、`tea_counter`、`tea_set`、`tea_cup`、`snack_plate`、`shelf_wall`、`coffee_table`、`rug_lounge`、`lamp_floor`。造型要求：
  - 和图书馆的家具是一家人：木头用现有的蜜色 / 深色木槽位，边角有倒角，腿略外撇或车削；软的东西（沙发垫、懒人沙发、靠枕）轮廓要圆、有压痕，不能是方盒子。
  - 懒人沙发是一只压扁的水滴，顶上有一个坐出来的窝；不要做成球。
  - 沙发靠背顶 0.75，从背后和侧面都要是完整的面（玩家会从门口走过来看到侧面和背面）。
  - 地毯厚 2 cm、四边收口，顶面比地板高 2 cm（阴影规则：受光面下方 1.5 cm 内不能有别的面）；`_nocast`。
  - 落地灯的灯罩发光，做法照 `lamp_brass`；`contact.ts` 里给它加一个和台灯同样的地面光斑（若现有代码按资产 id 生成光斑，加进那张表即可）。
  - `ASSET_SPECS`、`blender/README.md` 的资产表、`LINEUP_GROUPS` 新增一组 `lineup-lounge`。
- [ ] **A5 拾取。** 新测试（`src/world/fixtures.test.ts` 或 `placements.test.ts`）：对每一类有模型的座位家具，模型包围盒的四个角到"最近的座位"的水平距离 ≤ 那个座位的 `pickRadius`（沙发是两座取最近）。不满足就调 `FIXTURES` 里的半径（M2b 的扶手椅就是漏了这一步）。同时核对相邻座位之间不会因为半径变大而误选（取最近的座位即可，写一句注释）。
- [ ] **A6 机位与端到端。** `SHOT_NAMES` 加 `lounge-tea`：站在休息室中间偏南（约 (18.2, 4.9)，眼高 `DIMS.eyeStand`）朝北偏西看茶水台、搁板、沙发 A 和沙发 B。`tools/e2e.mjs`：沙发、懒人沙发、吧台凳各点一个座位、确认坐下（照现有三类椅子的写法）；茶水台的 `tea` 点仍然走得到。
- [ ] **A7 验证与提交。** 跑第 0 节的检查。看 `lounge-window`、`seated-sofa`、`lounge-tea`、`wall`、`lineup-lounge`，加三张防连带。提交（可以分 2–3 个提交）。

**报告：** 状态；提交哈希；测试数、gate 读数（绘制调用、三角面、帧代价）、e2e 条数；每张相关截图里看到了什么、哪里不满意；没做或有疑虑的事。

---

## 批次 B：露台与室外

**Files:**
- Modify: `src/layout.ts`、`src/layout.test.ts`、`blender/build_furniture.py`、`blender/README.md`、`src/world/assetSpecs.ts`、`src/world/assets.test.ts`、`src/world/placements.ts`、`src/world/contact.ts`、`src/world/lineup.ts`、`src/app/scene.ts`、`src/app/main.ts`（需要时）、`tools/e2e.mjs`
- Create: `src/env/boat.ts`、`src/env/boat.test.ts`、`src/env/gulls.ts`、`src/env/gulls.test.ts`

- [ ] **B1 露台布局。**
  - `lounger-1/2/3` → `lounger_deck`（`OBSTACLE_ASSET`，yaw 0：脚朝海）。躺椅最高点 ≤ 0.70（`maxHeight`）：休息室里 `bean-2`（眼高 0.87）正前方就是 `lounger-2`，要过 A3 的看海规则。
  - 新障碍物 `patio-table`：`rect(15.8, 7.75, 16.3, 8.25)`，高 0.45 → `table_patio`（在 1、2 号躺椅之间）。阳伞是摆件 `parasol`，中心与小桌相同 (16.05, 8.0)，y 0，不是障碍物（杆穿过桌心）。桌上一只 `tea_cup`（y 0.45，偏离桌心 0.14，不碰杆）。
  - 小桌堵住了 1、2 号躺椅之间的过道，所以 `lounger-1` 的入座点从 (15.95, 8.3) 改到西侧 (14.48, 8.3)（躺椅西沿 14.85 与墙面 14.1 之间，宽 0.75）。`layout.test.ts` 现有的可达性断言要继续通过。
  - `planter` → `planter_hydrangea`（位置不动；高度 ≤ 0.90：它在 3 号吧台凳的正前方，眼高 1.24）。
  - 阳伞伞面半径 1.3：北沿 z 6.7，不碰落地玻璃（墙面 6.6）；伞面下沿 ≥ 2.05。伞面先让它投影（影子会落进休息室靠窗的地板上，物理上是对的）；主会话看图，如果难看再改 `_nocast`。
- [ ] **B2 露台资产。** `lounger_deck`、`table_patio`、`parasol`、`planter_hydrangea`；`LINEUP_GROUPS` 加 `lineup-terrace`（把 `palm_tree`、`sailboat` 也放进这一组，按比例缩小摆放或另起一行，读得出造型即可）。躺椅靠背约 30–35° 斜起，垫子有两道压线，一条海青条纹的毛巾搭在一侧。
- [ ] **B3 椰子树。** `palm_tree` 一件资产摆两棵，都在露台东栏杆（x = 23）以东的沙地上：A (24.9, 11.6) yaw 0.4；B (26.4, 9.3) yaw 2.3。y = 该处沙地高度 − 0.05（沙地高度 = `SHORE.apronY − max(0, z − SHORE.apronZ) × SHORE.slope`，在 `layout.ts` 里算，不从 `env/` 引）。放进 `LAYOUT.decor`（或单列 `OUTDOOR_DECOR` 再并入）。整棵不投影、不描边；树脚用 `contact.ts` 现有的接触影做法各加一个。断言：两棵树的 x ≥ 24（不进任何朝海座位正前方 ± 1.2 m 的走廊）。造型：树干 12–14 段、有一圈圈的节、根部略粗；叶片是沿中脉下垂的羽状叶（一片叶约 150–200 面），不要做成平板十字片。
- [ ] **B4 小帆船（`src/env/boat.ts`）。** `sailboat` 资产从同一个 GLB 里取出来单独成一个网格（不进静态批次、不描边、不投影、不参与拾取）：一个材质、一次绘制调用，颜色在载入时按调色板槽位和法线朝向烤进顶点色（朝阳的面用 lit、其余用 shade；80 m 外不需要三带着色）。
  - `boatPose(t): { x, z, yaw, roll, y }` 是环境时间的纯函数：z = 85，x 在 [−10, 60] 之间来回，速度 0.6 m/s；两端各用 8 s 减速、掉头（yaw 平滑转 180°）、加速；y 上下 ±0.04、roll ±2°，周期各 5 s / 7 s。
  - 相位选成：截图用的环境时间下，船在 `sea` 机位的画面里（x 约 12–28），不被 `seated-window` 的窗梃挡住。
  - `createBoat(lib)` 返回 `Animated`，在 `scene.ts` 里和 `createOutdoor` 的 `update(t)` 一起调。模型加载失败的降级路径里没有船，不报错。
  - 测试：x 始终在 [−10, 60]、速度绝对值 ≤ 0.6、掉头处 yaw 连续、`boatPose` 对同一个 t 结果相同。
- [ ] **B5 海鸥（`src/env/gulls.ts`）。** 4 只，代码生成的一个网格（每只 4 个三角面：两片两段的翅膀），一次绘制调用，颜色用 `FLAT` 里加的 `gull`（白）和 `gullTip`（翼尖灰），不受光照。
  - `gullsAt(t): { x, y, z, yaw, flap }[]` 纯函数：鸟群中心沿一个椭圆飞（中心 (18, 45)，半轴 40 × 15 m，周期 90 s），高度 8–14 m 缓慢起伏；每只相对中心有固定偏移和相位；翅膀 3 Hz 拍动、每 6 s 里有 2 s 滑翔（`flap` 固定在略上扬的角度）。翼展 1.1 m。
  - 每帧在 CPU 上改顶点（16 个三角面，代价可以忽略）；不写新的着色器。
  - 测试：高度始终在 [6, 16]、z ≥ 20（始终在海面上空）、同一个 t 结果相同、任意时刻 4 只鸟两两距离 ≥ 1 m。
- [ ] **B6 端到端与验证。** `tools/e2e.mjs`：躺椅点一个座位、确认坐下（点靠背和点垫子各一次）。跑第 0 节的检查。看 `terrace`、`sea`、`seated-lounger`、`lounge-window`、`seated-sofa`、`seated-window`、`lineup-terrace`，加防连带的。确认 `buildGraybox` 已经不画任何家具（`graybox.test.ts` 加一条：全部障碍物和有独立椅子的座位都被资产取代）。提交。

**报告：** 同批次 A；另外写明船和海鸥在各张截图里的位置、伞面影子落在哪。

---

## 批次 C：收口（主会话执行，必要时派一个实现者）

- [ ] **C1 两项 M2b 留下的便宜打磨**（critic 会看全场）：`floor.shade` #d39662 → #d9a271、`floor.deep` → #bb8452（北半间偏橙）；壁灯光晕圆片中心不透明度 0.45 → 0.65。改完看 `library-overview`、`third-person`、`bookshelf`；任何一项看着变差就退回。
- [ ] **C2 gate。** `callsMax` 按实测 + 6 重定（不超过 95）；`trianglesMax` 不动；高分屏帧代价检查加 `lounge-window`、`terrace` 两个机位（限值 12 ms 不变）。每项在 `changelog` 里记一条（日期、读数、依赖）。
- [ ] **C3 文档。** `docs/critic-brief-m2.md`：阶段改成"M2c 全场"，占位清单只剩小人和软木板上的便利贴，机位表加 `lounge-tea`，写上"M2c 开始评审时的状态"。`README.md` 的进度行。
- [ ] **C4 critic 循环。** 一位 critic（只给评审须知、两张参考图、`shots/`），六项 ≥ 7 即通过，最多 3 轮；每条 TOP ISSUE 主会话先复核再派修。通过后把定下来的结论追加进评审须知第 3 节。
- [ ] **C5 收尾。** 经验写回 `building-threejs-scenes` skill（只写新的）；一次轻量的整体审查（玩法会不会坏：每类座位点得中、走得到；预算；降级路径）；向项目所有者汇报并问是否合并、打 `m2c-scene-done` 标签。

---

## 自查记录

- 规格 4.1 节的休息室（沙发 4 座、懒人沙发 2、吧台椅 3、茶水台、分享墙）、露台（躺椅 3、阳伞、栏杆、盆栽）、窗外（椰子树、小帆船、海鸥）都有对应的步骤；小岛和灯塔明确不做。
- 看海：吧台上限高 0.12、花箱 ≤ 0.90、躺椅 ≤ 0.70、椰子树 x ≥ 24、阳伞杆按"细杆"例外，A3 的测试逐条核对。
- 可达性：新障碍物四个（茶几、落地灯、休息室龟背竹、露台小桌）；只有露台小桌堵了路，对应改了 `lounger-1` 的入座点。
- 三角面：现状 21.2 万 + 约 4.5 万 = 约 25.7 万 ≤ 27.5 万。
