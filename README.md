# 海景自习室（单人版）

三维 Q 版海景自习室的网页游戏，three.js + Preact + Vite。当前进度：M1（灰盒场景、灯光、相机、入座与寻路）完成；M2a（水彩绘本画风、海与天空、建筑细部、无贴图资产管线、图书馆窗边这面墙做到最终品质）完成；M2b（图书馆铺满：长桌、高背椅、阅读角、整面书架和书、梯子、壁灯、龟背竹；不透明物体从前往后画、像素比封顶 1.25）完成；M2c（休息室的沙发、茶水台、吧台、懒人沙发和地毯，露台的躺椅、阳伞和花箱，室外的椰子树、小帆船、海鸥）完成。M3（Q 版角色：3 头身底模、17 根骨的蒙皮、10 个动作片段、6 种发型、3 种配饰、换色色板、头顶气泡；玩家的小人是真角色）完成。M4（玩法：专注卡片、计时、休息时勾选完成、番茄钟、"还在吗"、每日打卡、占座与回座、6 个完整角色的 NPC、我的主页与换装、学习日历、完成记录、设置、分享墙、茶水台喝茶；数据存在浏览器本地）完成。音频、画质自适应和最终验收留给 M5。

## 命令

| 命令 | 作用 |
|---|---|
| `npm run dev` | 启动 Vite 开发服务器 |
| `npm test` | 运行全部单元测试（vitest） |
| `npm run build` | 类型检查（`tsc --noEmit`）并打包到 `dist/` |
| `npm run shots` | 先构建，再用本机已安装的 Chrome 截取各机位图到 `shots/` |
| `npm run gate` | 先构建，再用本机 Chrome 跑灯光门与预算门（亮度读数、帧哈希、draw call、三角形数、悬停拾取代价、帧代价） |
| `npm run e2e` | 先构建，再用本机 Chrome 跑端到端流程测试 |
| `npm run stats` | 整幅统计（均值亮度、sd、R−B 等）：参考图和 `shots/` 下的截图并排对比 |
| `node tools/patch.mjs <图> x y [边长]` | 量一块像素的颜色；`--split x y [48]` 给均值 / 细 sd / 粗 sd；`--crop x y w h out.png [倍数]` 放大裁切 |
| `npm run audio` | 把 `bgm/`、`sound/`、`sfx/` 的音频复制到 `public/assets/audio/` 并写清单（见下文"音频"；`dev` / `build` 前自动跑） |
| `npm run exports` | 由 `palette.ts` / `layout.ts` 重写 `blender/palette.json`、`blender/layout.json` |
| `npm run assets` | 用 Blender 5.2 无界面模式重建 `public/assets/models/furniture.glb` 和清单（细节见 `blender/README.md`） |

`shots` / `gate` / `e2e` 默认让 Chrome 用集显（`--force_low_power_gpu`，见 `tools/lib/harness.mjs`）：`gate.json` 里的读数是在集显上记的，而这台开发机的独显会让 Chrome 每隔一两秒卡住约半秒。要在独显上对比时设环境变量 `GATE_GPU=default`（帧哈希和读数可能不同）。

URL 参数：

- `?ref=1`：灯光参考场景（中灰球和棋盘格方块），水彩层关闭、颜色是纯平的调色板色；`shots` 和 `gate` 用它确认"颜色原样到屏"。
- `?lineup=1`：全部 Blender 资产排排站，检查尺寸、朝向、描边。
- `?assets=fail`：模拟资产加载失败，走灰盒占位的降级路径（端到端测试用）。
- `?audio=fail`：模拟音频不可用（静默，其余照常；端到端测试用）。

两个代价读数（页面上的测量钩子，`gate` 读它们；说明在 `src/app/hooks.ts`，阈值和实测值在 `tools/gate.json` 的 `changelog`）：

- `__frameCost()`：当前机位连续渲染 90 帧、丢掉前 10 帧，每帧以读回一个像素为计时终点（等 GPU 画完），返回中位数 / p95 / 均值（毫秒）。`gate` 量两次：1280×720（像素比 1），和玩家那块 2560×1600 的屏（CSS 1707×1067、设备像素比 1.5；渲染器的像素比封顶 1.25，`src/env/renderer.ts` 的 `PIXEL_RATIO_CAP`，所以后备缓冲是 2133×1333），并拿同一页上以 `gl.finish()` 为终点的读数作对照：默认终点的读数不到它的 3 倍就判"没等 GPU"。
- `__pickCost()`：悬停拾取一次的毫秒数，在 16 × 9 的屏幕网格上量（每格 3 批取中位数；读数最高的 8 格各复测 9 批，去掉最慢的 1 批取均值），返回均值 / p95 / 最大值；`gate` 看最大值。算法在 `src/app/cost.ts` 的 `measurePickCost`（有单测），那里写着这个统计量挡得住和挡不住哪种变慢。

## 约定

- `src/layout.ts` 是场景的唯一数据源（房间、墙、开口、家具、座位、出生点）；其他模块只读它。
- 灯只存在于 `src/env/`（只有一盏太阳，只负责决定哪里受光），别处不要创建灯。
- 颜色只存在于 `src/env/palette.ts`：每个材质槽位有 lit / shade / deep 三个颜色。要调亮度或色调就改调色板，不要加灯。
- 资产没有贴图：颜色通过材质名 `pal.<槽位>` 取自调色板；会投影的零件最薄 2 cm、零件互相插入至少 2 cm（`blender/README.md`）。
- 着色器里不用屏幕导数（`dFdx` / `dFdy` / `fwidth`）和 `sin` 哈希（`fract(sin(x) * 43758.5453)` 那种）：它们会让同一机位的两帧差几个像素，`gate` 的确定性检查会失败。要"每像素多少米"就用解析的像素足迹（`paintMpp`，或板缝用的 `celPz` / `celPx`），哈希用 `paintHash`；`gl_FragCoord` 只许出现在白名单里的用途（纸纹、阴影取样圆盘的逐像素旋转）。`src/env/shaderRules.test.ts` 强制（扫 `src/` 下全部源码，新写的着色器不用登记）。
- 绘制顺序（`renderOrder`）只存在于 `src/env/renderOrder.ts` 的 `RENDER_ORDER` 表。不透明物体从前往后画：家具等（默认的 content 档）→ 建筑细部 → 藤 → 外壳（地板、天花板、墙）→ 海和沙 → 天空；帧代价主要花在片元上，被挡住的东西不该先画。规矩：
  - 新的不透明网格默认什么都不用做（content 档，材质用 `celFor` / `celMaterial`）：家具、摆件、墙上的装饰都在这一档，和墙、墙裙深度相等时总是它们赢。
  - 只有"大面积、多半被挡住"的东西才进推迟档：加进 `buildArchitecture` / `buildShell` / `buildVines` 现有的合并流程（那里已经调用 `deferToTier`），材质用 `celDeferredFor` / `celDeferredMaterial`。不要在别处对同一档再调一次 `deferToTier`。
  - 推迟档的材质（`depthFunc = LESS`）不要给 content 档的网格用。
  - 不要给 `THREE.Group` 设 `renderOrder`；别处不写 `renderOrder` 的数字，一律引用 `RENDER_ORDER`。
  - 家具批次内部的先后 = 材质创建的先后，同材质再按离相机远近；新增槽位或资产都会改变它。所以**共面的面必须错开**（插入 ≥ 2 cm 或让开 ≥ 2 mm），不要依赖先后。

  把一组网格挪到后面画必须用 `deferToTier`（材质 `depthFunc = LESS`；档内网格和三角面的先后都反过来）：只改 `renderOrder` 会让深度相等处的胜负翻转，画面差几个到几百个像素。动了绘制顺序：`npm run shots` 前后的全部截图逐像素相同才算数。
- `src/ui/style.css` 的界面颜色不在调色板里（CSS 豁免）："颜色只存在于 `palette.ts`"说的是 3D 场景。
- 改了灯光或墙、地板的颜色：运行 `npm run gate`。
- 改了布局：依次运行 `npm test`、`npm run gate`、`npm run e2e`、`npm run shots`；若动了窗、台面或装饰的位置，先 `npm run exports` 再 `npm run assets`。
- 改了着色器：`npm run gate` 连跑三次都要通过，并把**所有**机位的截图看一遍（同一个着色器在三个房间里都在用）。
- 灯光门的区间只能通过在 `tools/gate.json` 的 `changelog` 里新增一条带日期的记录来修改（写明改了哪个区间、编码哪个目标、改动前后的读数）；不能只为了让门变绿而放宽。

## 文档

- 设计文档：`docs/superpowers/specs/2026-11-23-seaside-study-room-singleplayer-design.md`
- 实施计划：`docs/superpowers/plans/`
- critic 简报与评审中定下的布局决定：`docs/critic-brief.md`（第 3 节）
- M2 美术的 critic 简报、每一轮定下的美术结论和留下的打磨项：`docs/critic-brief-m2.md`（第 3 节）
- 画风参考图：`docs/reference/`
- Blender 资产工具链与资产约定：`blender/README.md`

## 音频

源文件在仓库根目录（都不入库，`.gitignore` 里有）：

- `bgm/`：7 首音乐 MP3；`sound/`：`海浪.mp3`、`下雨声-淅沥淅沥.mp3`（规格附录 A 的文件名）。
- `sfx/`：一次性音效，文件名 = `src/audio/sfx.ts` 里 `SFX` 表的名字加 `.mp3` 或 `.ogg`：`page-turn`、`footstep`、`sit`、`stand`、`tea-pour`、`gull`、`stamp`、`pomodoro-bell`、`note-pin`。现在一个都没有，所有音效静默；放进去、重新 `npm run dev` / `npm run build` 就生效（坐下、起身、盖章、番茄钟提醒、贴便利贴、茶水台喝茶已经接好；翻书、脚步、海鸥在表里但还没有调用处）。

`npm run audio`（`npm run dev` 和 `npm run build` 之前会自动跑）把它们复制到 `public/assets/audio/`，改成英文文件名（`music-1-deep-focus-tide.mp3` … `music-7-tea-break.mp3`、`ambience-waves.mp3`、`ambience-rain.mp3`、`sfx/<名字>.mp3`），并写 `manifest.json`。大小和修改时间都没变的文件跳过，所以平时只花几毫秒；源目录不存在时打印一行提示、写一份空清单，游戏照常运行（没有声音）。`public/assets/audio/` 不入库；`npm run build` 会把它带进 `dist/`。

运行时（`src/audio/`）：点"进入"之后才创建 `AudioContext`、开始加载（之前不发任何音频请求）。音乐和环境音用 `<audio>` 流式播放；音乐随机顺序、一轮放完再洗牌、曲间 4 秒交叉淡化；海浪和雨声用两个元素在文件末尾前 2 秒交叉，避开循环的接缝。海浪按房间变：图书馆低通 900 Hz、音量 ×0.45，休息室 2.8 kHz、×0.7，露台不滤、×1.0，换房间 1.5 秒过渡。设置里的三项音量实时生效（感知曲线 v²），音量为 0 的层暂停、不加载（雨声默认 0）。音频失败一律静默；`?audio=fail` 模拟音频不可用。测试钩子 `__audio()` 读混音器的状态。
