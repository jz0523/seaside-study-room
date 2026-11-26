# Blender 资产工具链

只用 Blender 5.2 的命令行无界面模式（`C:\Program Files\Blender Foundation\Blender 5.2\blender.exe -b`），不开界面。

```
npm run exports                 # 重写 blender/palette.json 和 blender/layout.json（来自 palette.ts / layout.ts）
npm run assets                  # （tools/assets.mjs 启动器：Blender 路径取环境变量 BLENDER，缺省为默认安装路径；额外参数透传）完整构建 → public/assets/models/furniture.glb + furniture.manifest.json（要提交的）
npm run assets -- -- --only chair_spindle_low   # 单件迭代：写到 blender/out/furniture.partial.glb，不碰要提交的 GLB
npm run assets -- -- --preview  # Workbench 预览图 → blender/out/preview/<id>.png、<id>_back.png、_lineup.png（已 git 忽略）
npm run assets:avatar           # 小人（blender/build_avatar.py）：完整构建、自查、导出 → public/assets/models/avatar.glb + avatar.manifest.json（要提交的）
npm run assets:avatar -- -- --preview   # 小人的预览图 → blender/out/preview/avatar_turn.png（转身）、avatar_wire.png（线框）、avatar_bends*.png（五个弯曲姿势）；不导出
npm run assets:avatar -- -- --check     # 只建、只打印读数（三角面、各处边长、每个弯曲姿势的自查），不出图、不导出
npm run assets:avatar -- -- --preview-clips   # 只出动作片段的连拍图 → blender/out/preview/clip_*.png；不导出
node blender/inspect_glb.mjs public/assets/models/furniture.glb --nodes [--part <名字片段>]   # 检查 GLB 的 JSON/节点/包围盒
```

文件：`lib/sdf.py`（隐式曲面：numpy 距离场 + surface nets，小人用）、`build_avatar.py`（M3 的小人：底模、骨骼、蒙皮，自己一个入口、自己一个 GLB；见下面"小人"）、`lib/kit.py`（建模工具；读 `layout.json` 的 `dims` / `obstacles` / `seats`（座高）/ `shelf` / `chairWindsorTop` / `wallShelf` / `terrace` / `palm`）、`build_furniture.py`（全部资产 + 构建/预览入口）、`palette.json` / `layout.json`（生成物，`src/exports.test.ts` 校验它们与源码一致）。

## 资产清单

规格（尺寸、三角面上限、座高、最高点）在 `src/world/assetSpecs.ts`，资产门 `src/world/assets.test.ts` 逐件核对。

| id | 说明 | 备注 |
|---|---|---|
| `chair_spindle_low` | 窗边矮背细杆椅 | 椅背顶 ≤ 台面高；腿和横档用 `_chair_legs` / `_chair_stretchers`（与长桌椅共用） |
| `counter_window` | 窗边长台 | 贴墙家具，朝向例外（见"坐标"） |
| `lamp_brass`、`vase_hydrangea`、`book_stack` | 台面摆件 | `lamp_brass_shade` 是 `pal.glow`；`book_stack` 的三本各自平放（只绕竖轴转，底面 = 下面各本厚度之和，不互相沉入） |
| `curtain_l` / `curtain_r` | 白纱窗帘 | 原点在下边缘中心 |
| `chair_windsor` | 长桌边的高背 Windsor 椅 | 弓形背框 `_bow` + 7 根 `_spindle<i>`；椅背顶 ≤ `chairWindsorTop`（0.86，看海规则）；坐垫 `_cushion` 顶 = 座高 |
| `table_long` | 长桌 | 宽、深、高读布局的 `table-a`；桌面 `_top` 用 `woodTable`（运行时画 5 条通长的板）；牙板底 0.52（桌下净高），长边之间没有横撑 |
| `armchair_reading` | 阅读角扶手椅 | `fabricSage` 软包 + `fabricCream` 坐垫 `_cushion`；靠背在 +Y（glTF −Z）；扶手落到座的底面，座夹在两个扶手之间（零件之间不留相切的面：描边会在切线上断成点） |
| `side_table_round` | 阅读角小圆桌 | 直径和高读布局的 `side-table` |
| `bookshelf_bay` | 一跨书架（北墙 10 跨 + 西墙 1 跨） | 全部尺寸读 `layout.json` 的 `shelf`；`_board0` = 矮柜台口（顶面 `levels[0]`）、`_board1`–`_board4` = 层板；`_shelfUnder` = 层板底面的深色衬板、`_doorLines` = 门缝和嵌板线（都是 `woodDark` 实体条，`_noline` + `_nocast`；门框 `_doorFrame<i>_noline` 不描边）；立板不倒角，外侧面比跨的边界退进 2.5 mm（相邻两跨之间一道 5 mm 的真缝：描边落在缝里是实线，背靠背共面时是一行点）；见下面"书架的几个平面" |
| `book_row_a` … `book_row_f` | 一排书 | a–d 整排（宽 1.20–1.23），e / f 半排（0.79 / 0.64；e 的右端、f 的左端有一本向书堆斜靠——e 靠左放、f 靠右放）；全部零件 `_noline` + `_nocast`，同色的书合成一个零件 `_spines_<槽位>`；书脊色按 `SPINE_WEIGHTS` 抽（奶油约 43 %、蓝 / 粉各约 15 %、赭 / 酒红各约 10 %、青绿约 7 %），每排试 200 个颜色种子取最接近 `SPINE_TARGET` 的一次，几何不随颜色变 |
| `ladder_library` | 靠在书架上的木梯 | 贴墙家具，朝向例外（见"坐标"）；占地读布局的 `ladder` |
| `sconce_wall` | 书架立板上的黄铜壁灯 | 原点例外（见"坐标"）；`_shade` 是唯一的 `pal.glow` 零件 |
| `picture_frame` | 层板上的小画框 | 后倾 8°，背面朝 +Y（靠着背板） |
| `book_open` | 桌上摊开的书 | 书脊沿 Y，读的人在 −Y 一侧 |
| `plant_trailing` | 层板上的垂叶绿植 | 原点例外（见"坐标"）；藤和叶 `_noline` + `_nocast`，盆照常描边 |
| `plant_monstera` | 西墙边的大龟背竹（Blender 脚本做的，不是 Tripo；`blender/import_tripo.py` 没有建） | 原点在盆底中心（`origin: "pot"`）；`_pot`（白瓷）+ `_soil`（`woodDark`）+ `_stems_nocast`（`vineStem`）+ `_leaves_<槽位>_nocast`（`leaf` / `leafOlive` / `leafLight`）；最茂盛的一面朝 glTF +Z，朝 −X 的一侧收着（yaw 0 时那边是西墙） |
| `sofa_two` | 休息室的双人沙发（沙发 A yaw 0、沙发 B 转 90°） | 占地读布局的 `sofa-a`（转 90° = `sofa-b`）；`linen` 的座 / 靠背 / 卷边扶手（做法同 `armchair_reading`）+ 两块 `fabricCream` 坐垫 `_cushion` / `_cushionR`（顶面 = 沙发座高 0.38）+ 靠枕 `_pillow0`（`seaCloth`）、`_pillow1`（`fabricCoral`）+ 六只木脚；背面和侧面都是整块的面 |
| `beanbag` | 懒人沙发 | 一个零件 `_body`（`seaCloth`）：每个方位角一条截面线，前（+Z）沿 0.40、后（−Z）背 0.60，窝底在原点正上方 = 懒人沙发座高 0.25（资产门核对）；没有 `_cushion`，规格里不写 `seatY` |
| `stool_bar` | 吧台凳 | 圆木座 + `seaCloth` 薄坐垫 `_cushion`（顶 = 0.62 = 整件最高点；没有靠背，规格里不写 `seatY`）+ 四条外撇的腿（`_splayed_legs`）+ 黄铜脚踏圈 `_ring` |
| `bar_counter` | 面海的窄吧台 | 宽 / 深 / 高读布局的 `bar-counter`；台面 `_top` + 三块立板 `_panel0–2` + 两根横档 `_railTop` / `_railLow`（都在 glTF +Z = 靠海一侧；朝凳子的 −Z 一侧敞开） |
| `tea_counter` | 茶水台 | 宽 / 深 / 高读布局的 `tea-counter`；四扇门（`_cabinet_doors`：门框 `_doorFrame<i>_noline`、深色门缝线 `_doorLines`（`_noline` + `_nocast`）、黄铜钮，做法同书架矮柜）在 glTF +Z（朝房间）；背面与布局矩形的后沿（墙面）齐平 |
| `tea_set`、`tea_cup`、`snack_plate` | 茶水台 / 茶几 / 吧台上的小件 | `tea_set`：`woodDark` 托盘 + 白瓷壶 + 三只杯，全在托盘的占地里；`tea_cup`（碟 + 杯 + 扁带杯把）和 `snack_plate`（高脚盘 + 四块点心）全部 `_noline`，点心 `_nocast`；`tea_cup` 高 ≤ 0.12（吧台上的东西的上限，看海规则） |
| `shelf_wall` | 茶水台上方的搁板 | 原点例外（见"坐标"）；板顶比原点高 `wallShelf.rise`、从墙面挑出 `wallShelf.depth` |
| `coffee_table` | 沙发 A 前的茶几 | 宽 / 深 / 高读布局的 `coffee-table`；台面 + 四条外撇的腿 + 牙板 + 腿之间的矮层板 |
| `rug_lounge` | 休息室的地毯 | 一个 2 cm 厚的薄板 `_body_noline_nocast`，一个网格两种材质（`seaCloth` 的底、`fabricCream` 的边和两道细条：导出后是两个图元，运行时算两个零件）；规格里 `underfoot`：不进拾取索引、不垫接触贴片 |
| `lamp_floor` | 沙发旁的落地灯 | 高读布局的 `floor-lamp`（1.6）；`_shade` 是唯一的 `pal.glow` 零件（台灯的灯罩放大 1.15 倍）；运行时脚下有一个半径 0.5 m 的光圈（`contact.ts` 的 `LAMP_POOL_RADIUS`） |
| `lounger_deck` | 露台躺椅（三张，yaw 0 = 脚朝海） | 占地读布局的 `lounger-1`（0.7 × 1.9），最高点 ≤ `terrace.loungerTop`（0.70：休息室懒人沙发的看海规则）；蜜色木框 + 三段 `linen` 垫子：`_cushionFoot`（脚段，glTF +Z）、`_cushion`（坐段，顶面 = 躺椅座高 0.30，布局里座位在矩形中心以北 0.15 m 的那一点落在它上面）、`_cushionBack`（靠背段，斜起 33°，在 −Z）；`_towel_nocast`（`seaCloth`）+ 两条 `_towelStripe<i>`（`fabricCream`，`_noline` + `_nocast`）搭在本地 +X 一侧 |
| `table_patio` | 露台小圆桌 | 直径和高读布局的 `patio-table`；桌面 + 三条外撇的腿 + 一圈横档，没有中柱（阳伞的杆从桌心穿过） |
| `parasol` | 露台的阳伞（摆件，摆在小圆桌的桌心、y = 0） | 半径 / 伞面下沿 / 杆径读 `terrace.parasol`（1.3 / 2.05 / 0.05）；`_pole` 之外的零件全部在 2.05 以上；`_canopy_noline` 是一个网格两种材质（`linen` / `seaCloth` 相间的八片，厚 3 cm，会投影）；`_ribs`（八根伞骨）`_noline` + `_nocast`；规格里 `overhead`：不进拾取索引 |
| `planter_hydrangea` | 露台东北角的绣球花箱 | 占地读布局的 `planter`，最高点 ≤ `terrace.planterTop`（0.90）；`woodWhite` 的箱身 `_box`、压顶 `_rim`、四只脚（照常描边、投影）+ `_soil` + 四个花头（核心球 `_head<i>_noline` + 按槽位合并的小花 `_florets_<槽位>`，做法同 `vase_hydrangea`，每头 14 朵放大的小花只铺上半球）+ `_mound`（叶团）+ `_leaves_<槽位>`；花、叶、叶团都 `_noline` + `_nocast` |
| `palm_tree` | 椰子树（露台东边沙地上两棵） | 原点例外（见"坐标"）；全部零件 `_noline` + `_nocast`；`_trunk`（13 节，顶端向本地 +X 偏 `palm.lean`）+ `_base`（树脚的一圈根，`palmTrunk`）+ `_crown` + `_coconuts`（`woodDark`）+ 三层羽状叶 `_fronds_<槽位>`（`leafLight` / `leaf` / `leafOlive`，共 11 片；每片 = 三棱的中脉 + 两侧各 9 片带脊的菱形小叶）；树干和树脚在 `palm.trunkRadius` 的范围里，叶子最低点 ≥ `palm.frondMin`（构建时自查，资产门再查）；规格里 `overhead`：不进拾取索引 |
| `sailboat` | 远处的小帆船 | **不摆进静态批次**：运行时 `src/env/boat.ts` 把它的零件并成一个顶点色网格、按环境时间移动。船头朝 glTF +Z；原点在船底中心，水线约在 y = 0.35（`BOAT.draft`）；`_hull`（`woodWhite`）+ `_deck`（`woodHoney`，比船身宽 3 cm：侧面看是一道木色的舷边）+ `_cabin` + `_mast` / `_boom` + `_sailMain` / `_sailJib`（`linen`，4 cm 厚的三角片） |

有座位的资产（`seatY`）：零件 `<id>_cushion` 的顶面 = 座高，最高的零件在 glTF −Z 一侧（资产门的通用检查）。

### 小人（`build_avatar.py` + `lib/sdf.py` → `avatar.glb`）

小人不在 `furniture.glb` 里：它有骨架和蒙皮，自己一个 GLB（`public/assets/models/avatar.glb`，上限 600 KB）和一份清单（`avatar.manifest.json`），门是 `src/avatar/avatar.test.ts`。
定稿的底模 = 底模对比里候选 B 的 3 头身骨架长度（头高 0.47，`layout.ts` 的 `AVATAR_BASE`）+ 候选 A 的肉感；全部尺寸在 `build_avatar.py` 的 `SPEC` 一张表里，骨骼的位置也从它推出。
临时头发 `hair_short` 和落选的候选 A 已经从脚本里删掉（在提交 f929862 的 `blender/build_avatar.py` 里：`hair_fn` / `hair_short`），发型是 M3 批次 C 的事。

1. **身体是一个距离场**：头、脖子、躯干（胸、肚子、肩线、两瓣臀）、四肢（肩 → 肘 → 腕、髋 → 膝 → 踝各两段圆台）、连指手、鞋，各是椭球 / 圆台胶囊，零件之间用平滑并（`sdf.smin`）相融。
2. **取面**：`sdf.surface_nets`（6.5 mm 的格子）。取样格相对身体转了 (11°, 17°)：腿是竖直的，格子也竖直的话减面会沿腿的方向并出十几厘米长的竖条。
3. **减面按尺寸场**（`Body.importance` + `SPEC.keep`）：Decimate 的顶点组给每条边的代价加上"边长 × 两端的 keep"，`vertex_group_factor = 1` 时减面变成"先并短边"——三角形各向同性，边长和 keep 大致成反比。关节两侧（肘、膝、肩和腋下、髋）最密（边长约 2.6 cm，过渡带里有三四排顶点），手和四肢次之，躯干再疏，头最疏（约 4–6 cm）。**不要用不带权重的 Decimate**：它按曲面误差减，四肢会被减成"圆截面很密、沿轴向一排顶点都没有"的长条，一弯就折。顶点组权重是反的（1 = 随便减，0 = 锁死，所以 keep 不要写 1）。
4. **衣服是表面上的分区，不是另一层壳**：领口（一个球和肩膀的交线）、衣摆、袖口、裤脚各切一刀（面不跨分界）；分界上的顶点按它挨着的区域各有一份，布料的那一份沿法线外推一个厚度（上衣 1.1 cm、裤子 0.5 cm、领口处薄到 0.5 cm），里外两圈之间补一圈窄面 = 台阶（硬边）。
5. **法线**：每个顶点用距离场的梯度（自定义法线），明暗带不跟着三角形走；台阶面和鞋底用面法线。
6. **脸**：眼睛、高光、嘴、腮红的轮廓从正前方投到头的网格上，离皮肤 1.5 mm（高光 3 mm），只有朝外的一面，并进同一个网格。
7. **一个网格、一个材质、顶点色分区**：`COLOR_0` 的 R = (区域序号 + 0.5) / 8，区域 = 皮肤 / 上衣 / 裤子 / 鞋 / 眼和嘴 / 腮红 / 高光（`REGIONS`，运行时的同一张表在 `src/avatar/regions.ts`）。颜色属性是 `FLOAT_COLOR`（线性），导出成 16 位归一化整数，值不被转换（测试读回来核对）；预览用的配色在另一个属性 `Preview` 里，不导出。
8. **骨骼 17 根**：`hips` → `spine` → `chest` → `neck` → `head`；`chest` → 左右 `upperArm` → `foreArm` → `hand`；`hips` → 左右 `thigh` → `shin` → `foot`（L = 小人自己的左手边 = +X）。**每根骨都竖直朝上、骨的 Z 轴朝 Blender −Y**，所以骨的局部轴 = (X, Z, −Y) = glTF 的 (X, Y, Z)：导出后每个关节的静止旋转都是单位旋转，骨的局部四元数在 Blender 的 pose bone 和 three.js 的 `bone.quaternion` 里是同一组数（"绕模型的 x 轴转 −90°" = 大腿向前抬平）。绑定姿势是 A-pose（手臂离竖直 45°，`AVATAR_BASE.armAngle`）。
9. **蒙皮权重解析地算**（`Body.weights`，不用自动权重）：顶点到各组基本体（头 / 脖子 / 躯干 / 左右臂 / 左右腿，相融之前）的距离做 softmax（τ = 1.2–1.6 cm，过渡带约 ±3–4 cm，分界落在两组之间的沟上）；组内沿骨的方向用 smoothstep 分给一串骨（肘 ±4 cm、膝 ±5 cm、腕和踝更窄，躯干按高度）。腿另有两个限制：左右各管各的一半；衣摆以上不归腿（否则大腿一抬衣摆被拧走）。每顶点留最大的 4 个权重、归一化。脸上的小片 100 % 跟 `head`。
10. **弯曲姿势和自查**：五个姿势（坐、低头 30°、右手举到嘴边、手臂垂下、跨步；手臂用两段骨的解析 IK）在脚本里解出来，四元数写进清单的 `bends`，运行时的 `avatar-bends` 机位读的就是它。构建时核对：Blender 骨架修改器摆出来的顶点 = 脚本里 numpy 的线性混合蒙皮（差 > 0.2 mm 就中止）；清单里记下摆姿势后的关节位置和包围盒，`avatar.test.ts` 拿 three.js 的结果来对。每个姿势另打印翻面的三角形数、下巴离胸口多远、手离嘴多远、垂下的手臂离大腿多远。

导出：`export_skins`、`export_rest_position_armature`、4 个权重、`export_vertex_color="NAME"`（只导 `Color`），动画见下面"动作片段"。GLB 里：根节点 `avatar`（骨架对象）→ `hips` 那棵骨骼树 + 蒙皮网格 `avatar_body`。

#### 动作片段（M3 批次 B：`lib/clips.py` → `avatar.glb` 里的 10 个动画）

`npm run assets:avatar -- -- --preview-clips` 只出动作的连拍图（`blender/out/preview/clip_*.png`：每张一排，坐姿 / 躺姿的格子里带家具的替身），不导出。

| 片段 | 长度 | 循环 | 关键帧间隔 | 做法 |
|---|---|---|---|---|
| `idle` | 3 s | 是 | 0.15 s | 两脚钉在地上（腿用 IK），呼吸、重心左右移 ±7 mm、后半段歪一下头 |
| `walk` | 0.8 s（两步） | 是 | 1/30 s | 按"前脚掌的着地点"设计：支撑相（每只脚占周期的 25 %）里着地点相对身体以 1.6 m/s 匀速向后，后半段脚跟抬起；两脚的支撑相之间腾空（小跑）。运行时播放速度 = 实际速度 / 1.6 |
| `sit` | 0.7 s | 否 | 1/30 s | 站姿 → 坐姿（逐骨球面插值）：下蹲蓄力、小跳 6 cm 同时收腿、落座下压 1.6 cm 再回弹。末帧 = `sitIdle` 的首帧 |
| `sitIdle` | 4 s | 是 | 0.133 s | 座面 0.40：大腿水平、小腿垂着轮流轻晃，双手搭在大腿上，头慢慢左右看 |
| `write` | 2.4 s | 是 | 0.05 s | 上身前倾 11°、头再低 24°，右手在桌面上沿一行写过去再回到行首（叠 8 个小来回），左手压着纸。桌沿在髋前 `TABLE_EDGE`（0.24） |
| `stand` | 0.6 s | 否 | 1/30 s | 坐姿 → 站姿：前倾、腿伸下去、落地微蹲。首帧 = `sitIdle` 的首帧，末帧 = `idle` 的首帧 |
| `drink` | 2.6 s | 否 | 1/15 s | 只有上半身的轨道（脊柱、头、右臂）：低头、前倾、向举手的一侧转一点，右手沿一条向外鼓的弧线举到嘴前，停住时手跟着嘴走。下半身和左臂由运行时补（`src/avatar/assets.ts` 的 `overlayClip`） |
| `recline` | 5 s | 是 | 0.167 s | 躺椅：整个骨盆后仰 55°，腿伸直，双手叠在肚子上，脚尖轻动 |
| `reclineSofa` | 5 s | 是 | 0.167 s | 沙发 / 扶手椅：后仰 26°，腿伸直搁在坐垫上 |
| `reclineBean` | 5 s | 是 | 0.167 s | 懒人沙发：后仰 32°，大腿抬起 22°、膝弯 58°，小腿搭在前沿上轻晃 |

- **片段是函数 t → 姿势**（`Animator.pose`），姿势的格式和弯曲姿势一样（骨的局部旋转 + 根骨的平移）。手脚的落点用两段骨的解析 IK（`two_bone`：脚踝 / 手腕给世界坐标的目标，膝 / 肘朝一个方向拐）；`hand()` 让手指朝一个方向、掌心朝一个方向（拧的角度一半分给前臂，只拧手腕会拧成麻花）。
- **循环片段只用以片段长度为周期的函数**，首尾自动相接；循环片段的最后一个关键帧直接抄第一个。
- **坐姿都按"座面 0.40"摆**，别的座高、小人离座位点多远由运行时定（`src/avatar/clips.ts` 的 `SEAT_FIT`）。躺坐的根骨高度 = 让屁股和大腿根的最低点落在座面上（`rest_on`：蒙皮后量，一种躺法只算一次）。
- **关键帧**：时间网格 60 fps（`KEY_FPS`），每个片段每 N 帧一个关键帧（表里的间隔），线性插值；一个片段里不动的骨只留首尾两个关键帧。每个片段一个 Action，推到自己的一条 NLA 轨上（轨名 = 片段名）。
- **导出器的坑**（Blender 5.2）：
  - `export_force_sampling` 缺省是 True：导出器按每帧重新取样（这里是 60 fps，动画数据大四五倍）。关掉它才是"关键帧原样导出"；条件是一根骨的四条四元数曲线关键帧数相同、插值方式相同，否则它悄悄退回取样（测试核对关键帧数）。
  - 关键帧的插值缺省是贝塞尔：不取样时导出成 `CUBICSPLINE`（每个关键帧多两条切线，445 KB 对 318 KB，运行时的曲线也不是这里取样的那条）。`preferences.edit.keyframe_new_interpolation_type` 对脚本里的 `keyframe_insert` 不管用，要逐个关键帧设 `interpolation = "LINEAR"`。
  - 5.x 的 Action 是分层的：没有 `action.fcurves`，曲线在 `action.layers[].strips[].channelbags[].fcurves`。
  - `export_animation_mode="ACTIONS"` + `export_nla_strips=True`：每条 NLA 轨一个动画。动作从第 0 帧开始，导出后的时间从 0 起。
- **自查**（构建时，失败则不导出）：每个片段三个时刻用 `frame_set` 读骨架的关节位置，和 numpy 算的差 ≤ 0.2 mm；循环片段首尾相同；`sit` / `stand` / `idle` / `sitIdle` 之间接得上；走路支撑相里前脚掌的速度是 1.6 m/s（±0.02）、离地 ≤ 1 mm。清单的 `clips`（每个片段的长度、关键帧数、代表帧、三个时刻的四元数和关节位置）和 `motion`（座高、桌沿、走路的参数和读数）给 `src/avatar/clips.test.ts` 用：three.js 的 mixer 在同样的时刻摆出同样的关节位置（0.5 mm），按运行时的插值再量一遍走路的滑步。

### 书架的几个平面（摆书、摆壁灯时用）

以书架的**正面平面**（包围盒的前面：Blender y = −depth / 2，摆放后 = 布局里书架矩形朝房间的那条边）为基准往里量：

- 0：檐口的冠、台口（`_board0`）的前沿；
- 2 cm：两侧立板的正面（`SHELF_PILASTER`）——壁灯的背板埋进它；
- 3 cm：矮柜门框的正面；
- 3.5 cm：第 1–4 层层板的前沿（`SHELF_BOARD_FRONT`）；书排的书脊再退进 `shelf.row.setback`；
- 42.3 cm 起：背板（`woodDark`：格子的"深处"；M2b 第 1 轮前是 `woodPanel`）。

层板净宽 1.27（跨宽 − 2 × `shelf.side`；立板实厚 3.75 cm，内侧面在 `bay / 2 − side`）；檐口和台口两端各比跨宽短 2 mm，所以相邻两跨之间在檐口 / 台口上有一道 4 mm 的缝，立板之间是 5 mm 的缝。
书排：x 方向按自己的包围盒居中，书脊的前口平面恒在 glTF z = +0.095（`BOOK_ROW_FRONT`），最深的书到 −0.095，书底在 y = 0。

## 资产约定（Task 10 的资产门强制）

- 没有贴图、图片、UV。颜色只通过材质名 `pal.<槽位>`（槽位在 `palette.json`）；特殊名 `pal.glow` = 亮着的灯泡，运行时用不受光的 `FLAT.lampGlow`，不投影。
- 一个 GLB 里每件资产一个根节点，节点名 = 资产 id，位于原点（平移 0、旋转单位、缩放 1）。零件节点名 = `<资产id>_<零件名>`（避免同名被 Blender 加 `.001`）。
- 原点在占地中心、地面高度（窗帘：下边缘中心，摆放时 y = 0.76）。单位米。
- **不投影零件的标记：对象名含 `_nocast`**（节点名和网格名都带它，惯例是放在末尾）。不用 `.nocast`：Blender 导出 GLB 时保留点号（实测 `smoke_leg.x` 原样出现在节点名和网格名里），但 three.js 的 GLTFLoader 会经 `PropertyBinding.sanitizeNodeName` 把节点名里的 `. [ ] : /` 删掉，运行时 `spindle0.nocast` 会变成 `spindle0nocast`。Task 10 起运行时用 `node.name.includes("_nocast")`（第 2 轮评审后由 `endsWith` 改为 `includes`，好让两个标记同时出现）。
- **不描边零件的标记：对象名含 `_noline`**（同样放在节点名 / 网格名里，不用点号；`kit.noline(name)` 生成）。带它的零件仍然渲染、仍然按 `_nocast` 决定是否投影，只是不进运行时的描边外壳（`src/world/batch.ts`：`AssetPart.line === false` 的零件不加进外壳）。用途：窗帘褶皱谷底、台面背板这类描边会把它们"勾成一条线"的大面。一个零件可以同时带两个标记，顺序不限（`foo_nocast_noline` 和 `foo_noline_nocast` 都有效）。槽位层面的不描边仍然是 `NO_OUTLINE_SLOTS`（纱）。
- 每个零件是封闭实体，零件互相插入 ≥ 2 cm（或做成一个整体）；会投影的零件最薄 ≥ 2 cm，更薄的用 `_nocast`。`kit.check()` 在每次构建时检查非流形边、法线朝向（有向体积 > 0）、包围盒最薄处，失败则构建中止。
- 大平面是平的（倒角修改器开 `harden_normals`，实测平面顶点法线精确为 (0,1,0)），倒角和圆柱是圆滑的。

## 运行时（Task 10）

- `src/world/assets.ts` 的 `libraryFromScene` 用 `node.name.includes("_nocast")` / `includes("_noline")`（并查网格名、几何体名）判断不投影 / 不描边；`src/world/assets.test.ts` 里用 `GLTFLoader.parse` 解析真 GLB，断言椅子恰好 7 根杆、书恰好 6 个封面被判为不投影——命名约定在运行时确实成立。
- 材质名 `pal.<槽位>`；未知槽位 → `console.warn` + `placeholder`；`pal.glow` → 不受光的 `FLAT.lampGlow`。
- 资产门（`src/world/assets.test.ts`）读磁盘上的 GLB 与 manifest，另外强制：每个节点都没有变换（Blender 已烘进顶点）；厚度 < 2 cm 的零件必须以 `_nocast` 结尾；椅子最高零件在 −Z；台面的 apron 在 +Z 且摆放后贴着南墙室内面。
- `?lineup=1` 看排排站（`npm run shots` 存成 `shots/lineup.png` 和 `shots/lineup-detail.png`）。

## 坐标

Blender Z 向上、资产正面朝 −Y；导出器（`export_yup=True`）做 `(x, y, z)_blender → (x, z, −y)_gltf`：Blender −Y = glTF +Z。游戏里座位 yaw 0 面朝 +z（海），坐着的人看向 +Z，所以**椅背在 Blender +Y = glTF −Z**。证明：导出后椅子的顶梁（`chair_spindle_low_rail`）顶点范围 z ∈ [−0.220, −0.151]，整把椅子 z ∈ [−0.220, +0.200]，坐垫/正面在 +Z 侧。

朝向和原点的例外：

- `ladder_library`：贴墙家具。yaw 0 摆在布局的 `ladder` 矩形中心时梯顶靠向北墙（世界 −z = glTF −Z = Blender +Y）：梯脚在 glTF +Z 一侧、顶端在 −Z 一侧的 2.6 m 高处，包围盒的北沿正好是书架的正面平面。
- `sconce_wall`：原点不在地面，而在**背板中心的安装平面上**。摆放的 y = 背板中心的高度，z = 书架的正面平面（`LIB_DECOR_M2B` 就是这么给的）；墙在 glTF −Z，灯伸向 +Z。背板在安装平面后面 0.8–4 cm（`SCONCE_EMBED`：立板正面退进 2 cm，再埋进立板 2 cm）。规格里 `origin: "wall"`，资产门改查背板。
- `shelf_wall`：原点在**墙面上、背板中心**（规格里 `origin: "wall"`，和壁灯一样）。摆放的 y = 背板中心的高度（板顶再高 `wallShelf.rise`），z = 它贴的那面墙的室内面；墙在 glTF −Z，板伸向 +Z。零件 `_plate` 是埋在墙里的一条挂板（墙面后 2 mm – 2.7 cm，看不见，只给资产门定原点）；板和托架的后端各插进墙 2 cm。
- `plant_trailing`：原点在**盆底中心**；藤从盆沿伸向 glTF +Z（朝房间），垂到盆底以下 0.3–0.6 m。低于盆底的东西全部在 z ≥ +0.115（`TRAILING_DROP` − 1 cm），所以盆的原点放在离层板前沿 ≤ 10 cm 处，藤就从层板外面垂下去、不蹭层板。规格里 `origin: "pot"`。
- `plant_monstera`：原点在**盆底中心**（规格里 `origin: "pot"`），叶子的包围盒不以它居中：x −0.29 … +0.42、z −0.38 … +0.42（glTF）。摆在布局的 `plant-monstera` 矩形中心、yaw 0 时，−x 一侧离西墙室内面还有约 11 cm。
- `palm_tree`：原点在**树脚（零件 `_base`）底面的中心**（规格里 `origin: "base"`，检查同 `"pot"`；锚零件的名字可以带 `_noline` / `_nocast` 标记）。树干顶向本地 +X 偏 0.8 m，树冠的包围盒不以原点居中：x −0.75 … +2.44、z −1.85 … +1.72（glTF）。摆放的 y = 沙面高度 − 5 cm（树脚埋进沙里）。
- `sailboat`：原点在船底中心（水线在它上面约 0.35 m），船头朝 glTF +Z；不由摆放清单摆放（见资产清单）。
- `counter_window`、`curtain_l` / `curtain_r`：见下。

`counter_window` 是贴墙家具，墙在海那一侧（+z），所以它的背板（靠墙）在 Blender −Y = glTF +Z，人坐的一侧是 glTF −Z；yaw 0 摆放即可。`curtain_l`：从房间里朝窗（朝 +z）看是左手边那幅，贴窗间墙的外缘在本地 +X，系带把中段束向 +X；`curtain_r` 是它在 Blender 里的镜像（外缘 −X）。窗帘（第 2 轮评审后）：包围盒宽 0.656、布只有 `fabricSheer` 一个材质槽、全部平滑着色（第 3 轮评审：褶的明暗不再逐面换色，而由运行时纱着色器按世界空间法线算，见 `src/env/cel.ts` 的 `SHEER_FOLD`），系带 `_noline` + `fabricSheerFold`、下垂 6 cm，带一个黄铜挂钩；注意 `kit.mesh_object` 里 `materials.clear()` 会复位所有面的材质序号，多材质网格要在加完槽之后再设 `material_index`。

## Blender 5.2 notes

计划里的 `kit.py` 是按 4.x 写的。在 5.2.0 LTS（Python 3.13）上实测：

- `bpy.ops.mesh.primitive_cube_add`、`primitive_cone_add`、`object.transform_apply`、`object.modifier_apply`、`export_scene.gltf`、`removeprefix` 都照常可用，计划里的 glTF 导出参数名（`export_yup`、`export_texcoords`、`export_normals`、`export_materials="EXPORT"`、`export_image_format="NONE"`、`export_apply`、`use_selection`、`export_cameras/lights/animations/skins/morph`）在 5.2 里全部存在、含义不变，无需改。
- `export_image_format` 的枚举是 `AUTO/JPEG/WEBP/NONE`；`NONE` 之后 GLB 里 images/textures/samplers 都是 0，只有 `POSITION` 和 `NORMAL` 两个属性（没有 `TEXCOORD_0`）。`extensionsUsed` 为空。
- 自动平滑：5.2 的 `bpy.ops.object` 里有 `shade_auto_smooth`、`shade_smooth_by_angle`（4.1 起的新算子名，旧的网格 `use_auto_smooth` 属性已没有），都要选中对象；这里一个都不用——`kit.smooth_by_angle()` 用 bmesh 逐边设 `edge.smooth`（夹角 > 阈值为硬边），不依赖版本。导出器按硬边拆顶点。
- 倒角修改器属性（`width`、`segments`、`limit_method`、`angle_limit`、`harden_normals`）名字没变；`harden_normals` 需要先把多边形设为平滑（`polygon.use_smooth = True`）再应用，否则不起作用。应用后的自定义法线直接被导出器写出，不能再对该网格调 `smooth_by_angle`（会冲掉它）。
- bmesh：`create_uvsphere` / `create_icosphere` 的参数 `radius` 是真正的半径；`bmesh.ops.solidify` 只往一侧加厚，窗帘改为自己沿 Y 偏移 ±1.25 cm 建前后两层（沿法线偏移在褶皱处会自相交）。
- 材质：`m.diffuse_color` 只影响视口/Workbench 预览，不进 GLB 的颜色语义；GLB 里材质仍是默认 PBR 参数，运行时按材质名换成色板材质。
- Workbench 在 `-b` 下可直接渲染（`scene.render.engine = "BLENDER_WORKBENCH"`），7 秒出全部 15 张图；`camera.data.angle` 是**弧度**（别再 `math.radians`）。
- 对象名里的点号在导出器里不被改动，但运行时会被 three.js 删掉（见上）；重名会被 Blender 加 `.001`，所以零件名一律带资产 id 前缀。
