# 海景自习室（单人版）

三维 Q 版海景自习室的网页游戏，three.js + Preact + Vite。当前进度：M1（灰盒场景、灯光、相机、入座与寻路）完成；M2a（水彩绘本画风、海与天空、建筑细部、无贴图资产管线、图书馆窗边这面墙做到最终品质）完成。其余家具仍是淡紫色占位盒，留给 M2b。

## 命令

| 命令 | 作用 |
|---|---|
| `npm run dev` | 启动 Vite 开发服务器 |
| `npm test` | 运行全部单元测试（vitest） |
| `npm run build` | 类型检查（`tsc --noEmit`）并打包到 `dist/` |
| `npm run shots` | 先构建，再用本机已安装的 Chrome 截取各机位图到 `shots/` |
| `npm run gate` | 先构建，再用本机 Chrome 跑灯光门与预算门（亮度读数、帧、draw call、三角形数） |
| `npm run e2e` | 先构建，再用本机 Chrome 跑端到端流程测试 |
| `npm run stats` | 整幅统计（均值亮度、sd、R−B 等）：参考图和 `shots/` 下的截图并排对比 |
| `node tools/patch.mjs <图> x y [边长]` | 量一块像素的颜色；`--split x y [48]` 给均值 / 细 sd / 粗 sd；`--crop x y w h out.png [倍数]` 放大裁切 |
| `npm run exports` | 由 `palette.ts` / `layout.ts` 重写 `blender/palette.json`、`blender/layout.json` |
| `npm run assets` | 用 Blender 5.2 无界面模式重建 `public/assets/models/furniture.glb` 和清单（细节见 `blender/README.md`） |

URL 参数：

- `?ref=1`：灯光参考场景（中灰球和棋盘格方块），水彩层关闭、颜色是纯平的调色板色；`shots` 和 `gate` 用它确认"颜色原样到屏"。
- `?lineup=1`：全部 Blender 资产排排站，检查尺寸、朝向、描边。
- `?assets=fail`：模拟资产加载失败，走灰盒占位的降级路径（端到端测试用）。

## 约定

- `src/layout.ts` 是场景的唯一数据源（房间、墙、开口、家具、座位、出生点）；其他模块只读它。
- 灯只存在于 `src/env/`（只有一盏太阳，只负责决定哪里受光），别处不要创建灯。
- 颜色只存在于 `src/env/palette.ts`：每个材质槽位有 lit / shade / deep 三个颜色。要调亮度或色调就改调色板，不要加灯。
- 资产没有贴图：颜色通过材质名 `pal.<槽位>` 取自调色板；会投影的零件最薄 2 cm、零件互相插入至少 2 cm（`blender/README.md`）。
- 着色器里不用屏幕导数（`dFdx` / `dFdy` / `fwidth`）和 `sin` 哈希：它们会让同一机位的两帧差几个像素，`gate` 的确定性检查会失败。
- 改了灯光或墙、地板的颜色：运行 `npm run gate`。
- 改了布局：依次运行 `npm test`、`npm run gate`、`npm run e2e`、`npm run shots`；若动了窗、台面或装饰的位置，先 `npm run exports` 再 `npm run assets`。
- 改了着色器：`npm run gate` 连跑三次都要通过，并把**所有**机位的截图看一遍（同一个着色器在三个房间里都在用）。
- 灯光门的区间只能通过在 `tools/gate.json` 的 `changelog` 里新增一条带日期的记录来修改（写明改了哪个区间、编码哪个目标、改动前后的读数）；不能只为了让门变绿而放宽。

## 文档

- 设计文档：`docs/superpowers/specs/2026-11-23-seaside-study-room-singleplayer-design.md`
- 实施计划：`docs/superpowers/plans/`
- critic 简报与评审中定下的布局决定：`docs/critic-brief.md`（第 3 节）
- M2 美术的 critic 简报、每一轮定下的美术结论和留给 M2b 的打磨项：`docs/critic-brief-m2.md`（第 3 节）
- 画风参考图：`docs/reference/`
- Blender 资产工具链与资产约定：`blender/README.md`

## 音频

`bgm/` 和 `sound/` 存放音频源文件，目前尚未接入游戏。
