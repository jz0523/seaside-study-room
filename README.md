# 海景自习室（单人版）

三维 Q 版海景自习室的网页游戏，three.js + Preact + Vite。当前为里程碑 M1：灰盒场景（自习室、休息室、露台）、灯光、相机、入座与寻路。

## 命令

| 命令 | 作用 |
|---|---|
| `npm run dev` | 启动 Vite 开发服务器 |
| `npm test` | 运行全部单元测试（vitest） |
| `npm run build` | 类型检查（`tsc --noEmit`）并打包到 `dist/` |
| `npm run shots` | 先构建，再用本机已安装的 Chrome 截取各机位图到 `shots/` |
| `npm run gate` | 先构建，再用本机 Chrome 跑灯光门与预算门（亮度读数、帧、draw call、三角形数） |
| `npm run e2e` | 先构建，再用本机 Chrome 跑端到端流程测试 |

URL 参数 `?ref=1`：显示灯光参考场景（中灰球和棋盘格方块），`shots` 和 `gate` 用它读光。

## 约定

- `src/layout.ts` 是场景的唯一数据源（房间、墙、开口、家具、座位、出生点）；其他模块只读它。
- 灯只存在于 `src/env/`，别处不要创建灯。
- 改了灯光或墙、地板的颜色：运行 `npm run gate`。
- 改了布局：依次运行 `npm test`、`npm run gate`、`npm run e2e`、`npm run shots`。
- 灯光门的区间只能通过在 `tools/gate.json` 的 `changelog` 里新增一条带日期的记录来修改（写明改了哪个区间、编码哪个目标、改动前后的读数）；不能只为了让门变绿而放宽。

## 文档

- 设计文档：`docs/superpowers/specs/2026-11-23-seaside-study-room-singleplayer-design.md`
- 实施计划：`docs/superpowers/plans/`
- critic 简报与评审中定下的布局决定：`docs/critic-brief.md`（第 3 节）

## 音频

`bgm/` 和 `sound/` 存放音频源文件，目前尚未接入游戏。
