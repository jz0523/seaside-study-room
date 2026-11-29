# 海景自习室：开发文档

三维 Q 版海景自习室的网页游戏，three.js + Preact + Vite。坐在窗边看着海，写下要专注的事，开始计时；休息时勾选完成，打卡、看自己的学习日历，和 6 个 NPC 同学一起自习。一切数据只存在浏览器本地（localStorage），没有服务器。项目介绍和截图见仓库首页的 [README](../README.md)。

进度：M1（灰盒场景、灯光、相机、入座与寻路）、M2a–M2c（水彩绘本画风、海与天空、三个房间的全部家具）、M3（Q 版角色、动作、换装、头顶气泡）、M4（玩法）、M5（音频、画质自适应、降级路径、静态站点、最终验收）全部完成，标签 `m5-final`。

## 运行

需要 Node.js 20.19+ 或 22.12+（Vite 8 的要求）和 npm；跑 `gate` / `e2e` / `shots` 还要本机装有 Chrome。

```sh
npm install
npm run dev        # 打开终端里打印的地址（默认 http://localhost:5173/）
```

**音频文件**：音乐和环境音的原始文件已入库，在仓库根目录：

- `bgm/`：7 首音乐 MP3（规格附录 A 的文件名，例如 `bgm/FocusMusic1_Deep Focus Tide.mp3`）；
- `sound/`：`海浪.mp3`、`下雨声-淅沥淅沥.mp3`；
- `sfx/`（可选）：一次性音效，文件名见下文"音频"。

`npm run dev` 和 `npm run build` 之前会自动把它们复制到 `public/assets/audio/`（改成英文文件名）。删掉这些目录也能运行，只是没有声音。

## 部署（静态站点）

```sh
npm run build      # 类型检查 + 打包到 dist/
```

`dist/` 就是完整的网站：纯静态文件，没有服务端逻辑。上传到任意静态托管（GitHub Pages、Cloudflare Pages、Netlify、对象存储、nginx 的一个目录……）即可。构建用的是相对路径（`vite.config.ts` 里 `base: "./"`），所以可以放在**任意子路径**下，比如 `https://example.com/some/sub/path/`；不需要改配置，也不需要服务器做重写。注意子路径要以 `/` 结尾访问（`…/path/` 而不是 `…/path`），否则浏览器会把相对路径解析到上一级目录；`tools/serve-dist.mjs` 会自动 301 补上斜杠，别的托管一般也会。

本地预览构建产物（零依赖的 Node 静态服务器）：

```sh
node tools/serve-dist.mjs                          # http://127.0.0.1:4173/
node tools/serve-dist.mjs --base /some/sub/path/   # http://127.0.0.1:4173/some/sub/path/
```

**首屏下载（不含音频）**：2026-11-27 实测 2.71 MB（预算 8 MB）——`index-*.js` 960 KB、`furniture.glb` 1220 KB、`avatar.glb` 543 KB、CSS 24 KB、英文界面多两个 Nunito 字重各 16 KB（简体、繁体、日文、韩文界面不下载字体）。数字由 `npm run e2e` 的"子路径"一页量出（页面实际请求过的文件大小之和），每次跑都会打印。音频在点"进入"之后才开始流式加载（一次只取当前那首），不算在首屏里。

## 操作

| 操作 | 作用 |
|---|---|
| `W` `A` `S` `D` 或方向键 | 走路（相对镜头方向） |
| 点击地面 | 走到那里 |
| 点击座位 | 走过去坐下；学习座位会弹出专注卡片。坐下、起身都保持当前视角（2026-11-28）：第一人称坐下视线转到座位方向、限制在桌前；第三人称坐下镜头转到身后（见下文"坐着的第三人称镜头"） |
| 按住拖拽 | 转动视角，视线跟着鼠标走：往右拖往右看、往下拖往下看（坐着时环顾四周） |
| 滚轮 | 第三人称时拉近 / 拉远镜头（坐着也行） |
| `V` | 切换第一人称 / 第三人称；坐着时也能切：切到第一人称套用座位视线限制，切回第三人称回到身后 |
| `Esc` | 关掉最上层的面板（专注卡片 = 跳过，"完成了吗" = 还没，"还在吗" = 还在，主页 / 分享墙 = 关闭） |
| `Enter` | 专注卡片里开始；改名时保存 |
| `Ctrl` / `⌘` + `Enter` | 分享墙里贴出便利贴 |
| 点击茶水台 / 软木板 | 走过去喝茶 / 打开分享墙 |
| 左上角的头像 | 打开我的主页（记录、日历、换装、设置） |

手机和平板（触屏，2026-11-28）：

| 操作 | 作用 |
|---|---|
| 左下角的摇杆 | 走路（相对镜头方向，和 WASD 一样）：小幅度慢走、推满正常速度。按下点在左下一块区域里，摇杆就浮到那里 |
| 点按地面 / 座位 / 茶水台 / 软木板 | 和鼠标点击一样（走过去、坐下、喝茶、打开分享墙） |
| 单指拖动 | 转视角，视线跟着手指走（和鼠标拖拽同一个方向） |
| 双指捏合 | 第三人称拉近 / 拉远 |
| 一指摇杆 + 一指拖动 | 边走边环顾 |
| 右上角的视角按钮 | 切换第一人称 / 第三人称（坐着也行；专注时和其余 HUD 一起收起，桌面上的 `V` 照样能用） |

## 坐着的第三人称镜头（2026-11-28）

坐下、起身都保持玩家当前的视角（原来坐下一律切第一人称、起身一律回第三人称）。`src/camera/rig.ts`：第三 / 第一人称各存一对视线角度，入座、起身、切换时各自缓动（`BLEND_TIME` 0.7 s），画面不跳。

- **第三人称坐下**：镜头在 0.7 s 内绕到坐着的人身后、朝座位方向，俯仰回第三人称默认（−0.25），距离是玩家当前的缩放（默认 3.6 m）；拖动照常绕着转（俯仰范围同第三人称，不受座位视线限制），滚轮 / 双指照常缩放。
- **方向怎么定**（`src/camera/math.ts` 的 `seatView`，`src/app/shots.ts` 的 `seatedThirdView`）：默认正后方；镜头离注视点不到 1.8 m（`SEAT_VIEW_CLEAR`，缩放更近时按缩放）就往一侧偏 0.35 / 0.7 / 1.05 / 1.4 rad，取第一个够远的；默认俯仰都不够远再抬到 −0.5 找一遍；身后、侧后方都放不下（背靠墙的沙发）才转到侧前方 1.75 / 2.1 / 2.4 rad，从前侧方看四分之三侧脸。"够远"看墙和高家具（见下一条）、阳伞的杆，以及别的座位上（可能坐着人）的头（按半径 0.4 m 的球算，镜头连线不穿过它）。结果：窗边、长桌、吧台凳、懒人沙发在正后方；长桌 A 北 1 号偏 0.35（身后是阅读角的扶手椅）；躺椅偏 0.7（背后是玻璃立面）；阅读角靠墙的两把扶手椅、沙发 A 1 号、沙发 B 2 号偏 1.4（阅读角西边那把被龟背竹挡着，镜头停在 1.8 m）；沙发 A 2 号（西边 1 号开局坐着人、东头是落地灯）和沙发 B 1 号转到侧前方 2.1。
- **坐着时镜头避让什么**（`SEAT_CAMERA_NAV`）：全高的墙、门洞也算墙（不穿过门洞跑到别的房间）、1.2 m 以上的家具（书架、梯子、落地灯、两盆龟背竹；长桌北侧座位身后 3.5 m 就是书架立面，细高的灯和植物挡在连线上时画面正中会竖着一根杆）。走路时的镜头照旧只避墙。起身后换回只避墙的那张图，镜头按原来的速度慢慢退回。
- **气泡**：专注时自己的气泡也收起（计时条已写着同样的内容），和 NPC 的一样；不专注时照旧。
- 截图：`seated-third-window` / `-longtable` / `-sofa` / `-lounger`（和四个第一人称 `seated-*` 同一座位，玩家的小人坐在上面），手机竖屏 `m-portrait-seated-third`。

## 手机和平板（2026-11-28）

- **设备判断**（`src/input/device.ts`）：只看能力，不看 UA。主要指针是"粗"的（`(pointer: coarse)`）= 触屏设备：`<html class="touch">`、摇杆、触屏版的操作提示、手机的默认值。`?touch=1` / `?touch=0` 强制。触屏笔记本（主要指针是鼠标）还是桌面那一套，只是用手指点画面时触屏手势照样生效（`Input` 按每个事件的 `pointerType` 分流）。布局不看设备，看视口：`style.css` 末尾的三段 media query——竖屏手机（宽 ≤ 600）、横屏手机（高 ≤ 500）、竖屏平板（601–820 宽）；平板横屏（1024 × 768）就是桌面布局。
- **手势**（`src/input/touch.ts`，纯逻辑，有单测）：点按 = 按下到抬起 ≤ 300 ms、离按下点始终 < 10 px；超过 10 px 就是拖动（第一次的位移从按下点算起）；画面上两根手指 = 捏合（镜头距离乘以两指距离之比）；按下点在左下的摇杆区（视口宽 42 %、夹在 140–260 px，高 42 %、夹在 140–300 px，让开安全区）= 摇杆：半径 48 px 推满，死区 12 %，之后线性。坐着、专注中、面板打开时没有摇杆（那块区域的点按照常是点按）。
- **镜头**（`src/camera/math.ts` 的 `verticalFovFor`）：水平视野不小于 64°，竖屏时垂直视野相应放大，上限 100°。桌面和横屏（宽高比 ≥ 约 1.11）还是 60°。390 × 844 的竖屏：垂直 100°、水平 57.7°；768 × 1024：垂直 79.6°、水平 64°。
- **限帧和画质**：触屏设备整体限到 30 fps（和专注时的限帧同一套；设置里"画面帧率 30 / 60"，存档 `settings.fps`，没点过就不写、跟着设备）；"自动"画质从"中"起步，用触屏的档表（`src/app/quality.ts` 的 `TOUCH_QUALITY`：像素比封顶 high 1.25 / medium 1.0 / low 0.75；low 档 6 m 外的 NPC 不描边、8 m 外动画每 4 帧推一次）；阴影贴图长边 2048（桌面 4096）。冻结截图时触屏固定在 medium（桌面固定 high，帧哈希不变）。
- **界面**：触控目标 ≥ 44 × 44 px、输入框 16 px 字（iOS 聚焦时不放大页面）；`viewport-fit=cover` + `env(safe-area-inset-*)` 让开刘海和手势条；`interactive-widget=resizes-visual` 让虚拟键盘不改布局视口，面板按 `visualViewport`（`--vv-top` / `--vv-h`）居中，键盘弹出时专注卡片跟着上移；画布 `touch-action: none`、页面 `overscroll-behavior: none`、高度 `100dvh`。竖屏时主页和便利贴面板铺满屏（主页一栏、整页滚动；便利贴板自己滚动、写便利贴的地方固定在下面）。小屏（短边 < 600 px）头顶气泡小一号、同时最多 3 个、往上只多挪 1 次（`src/ui/declutter.ts` 的 `declutterBudget`）。
- **音频**：等手势时也听 `pointerup` / `touchend` / `click`（触屏的 `pointerdown` 不算用户激活）。
- **测试**：`npm run e2e` 在桌面那一套之后跑 `tools/e2e-mobile.mjs`（`npm run e2e:mobile` 只跑它）：Playwright 的 `devices["iPhone 13"]`（竖屏 390 × 844、横屏版）和 `devices["Pixel 7"]`，触摸全部是 CDP 的 `Input.dispatchTouchEvent`（真的触摸事件，多指也是），安全区用 CDP 的 `Emulation.setSafeAreaInsetsOverride`（竖屏上 47 / 下 34，横屏左右 47、下 21）。`npm run shots` 多两组 `m-portrait-*.png` / `m-landscape-*.png`（iPhone 13，设备像素比 3；中文、英文全套，日文、韩文各一张设置页）；`node tools/capture.mjs --mobile` 只截这两组。测试钩子 `__device()`：触屏、视野、限帧、安全区、摇杆。
- **移动设备模拟下的帧代价**（2026-11-28，Playwright 的 iPhone 13 模拟、设备像素比 3，这台开发机的集显；GPU 是电脑的，只作参考，真手机要慢几倍）：竖屏 library-overview high / medium / low = 4.5 / 3.4 / 3.0 ms（后备缓冲 487 × 1055 / 390 × 844 / 292 × 633，绘制调用 97 / 88 / 86），横屏 5.9 / 5.3 / 3.4 ms；同一台机器上桌面 1280 × 720 high 是 6.0 ms（102 次）。

## 项目结构

- `src/layout.ts`：场景的唯一数据源（房间、墙、开口、家具、座位、出生点）。
- `src/env/`：渲染器、调色板、灯光、着色（卡通 + 水彩层）、天空和海、绘制顺序。
- `src/world/`：建筑外壳与细部、家具资产的加载与合批、拾取、占座道具、分享墙贴片。
- `src/avatar/`：Q 版角色（骨架、动作片段、换装、NPC 角色池、主页里的 3D 预览）。
- `src/actors/`：NPC 模拟、座位表、视线。`src/player/`、`src/camera/`、`src/input/`、`src/nav/`：玩家状态机、镜头、输入、寻路。
- `src/game/`：纯逻辑的玩法（存档与校验、计时、打卡、番茄钟、事项、分享墙）。
- `src/audio/`：混音器与音频的纯函数（选曲、交叉淡化、房间滤波、音效表）。
- `src/app/`：启动与主循环（`main.ts`）、场景组装、专注流程、画质自适应、测试 / 截图钩子。
- `src/ui/`：Preact 界面（进入画面、专注卡片、主页、分享墙、WebGL 说明页……）；颜色只在 `style.css`，文字只在 `src/i18n/strings.ts`。
- 界面语言五种（2026-11-28）：简体中文 `zh`、繁体中文 `zh-Hant`（台湾用语）、日文 `ja`、韩文 `ko`、英文 `en`。首次进入按浏览器语言选（`zh-TW` / `zh-HK` / `zh-MO` / `zh-Hant*` → 繁体，其他 `zh*` → 简体，`ja*`、`ko*`，其余 → 英文），之后在主页的"设置"里改、存进存档。`<html lang>` 写 `zh-CN` / `zh-TW` / `ja` / `ko` / `en`（汉字字形按它选）。加一条界面文字要五种都写（`strings.test.ts` 检查键和占位符一致）；生成的名字、NPC 的专注内容、预置便利贴、截图用的演示存档也各有五份（`src/game/names.ts`、`npcs.ts`、`wall.ts`、`src/app/uiShots.ts`）。
- `tools/`：构建前的音频复制、截图、灯光与预算门、端到端测试、静态服务器。`blender/`：家具资产的 Blender 工具链。`docs/`：设计、计划、critic 简报。

## 测试

| 命令 | 作用 |
|---|---|
| `npx vitest run`（= `npm test`） | 单元测试 |
| `npx tsc --noEmit` | 类型检查（`npm run build` 也会做） |
| `npm run gate` | 构建后跑灯光门与预算门（亮度、帧哈希、绘制调用、三角面、拾取代价、帧代价） |
| `npm run e2e` | 构建后用本机 Chrome 跑端到端测试（全部玩法、降级路径、子路径下的静态站点；之后是手机和平板的模拟：`tools/e2e-mobile.mjs`） |
| `npm run shots` | 构建后截取全部机位和界面截图到 `shots/`（界面截图每张五种语言：简体无后缀，`-en`、`-zht`、`-ja`、`-ko`；外加五种语言的 `webgl-notice*.png`；手机的 `m-portrait-*.png` / `m-landscape-*.png`） |

`gate` / `e2e` / `shots` 都要本机装有 Chrome（Playwright 用 `channel: "chrome"`），一次只跑一个。

## 降级路径

规格 11 的每条降级路径都在 `npm run e2e` 里真实触发过一次；页面不会白屏或卡死，控制台恰好一条说明：

| 情况 | 用户看到什么 |
|---|---|
| 家具模型加载失败（重试一次后） | 家具换成灰盒占位，照样能坐、能专注 |
| 角色模型加载失败（重试一次后） | 玩家和 NPC 是淡紫色的占位小人，照样能走、能坐 |
| WebGL 不可用 | 一张和进入画面同样画风的说明页（五种界面语言）：为什么打不开、怎么办，加一个"刷新"按钮 |
| 存档损坏 | 原始内容备份到 `seaside-study.v1.backup-<时间>`，从新存档开始 |
| localStorage 不可用 / 满了 | 左上角提示"关闭页面后记录不会保留"，本次的记录留在内存里；腾出空间后下一次写入成功、提示消失 |
| 音频不可用 / 文件 404 | 静默，没有声音，别的照常 |

## 命令

| 命令 | 作用 |
|---|---|
| `npm run dev` | 启动 Vite 开发服务器 |
| `node tools/serve-dist.mjs [--base /子路径/] [--port 4173]` | 零依赖的静态服务器，把 `dist/` 挂在任意子路径下预览（见上文"部署"） |
| `npm test` | 运行全部单元测试（vitest） |
| `npm run build` | 类型检查（`tsc --noEmit`）并打包到 `dist/` |
| `npm run shots` | 先构建，再用本机已安装的 Chrome 截取各机位图到 `shots/` |
| `npm run gate` | 先构建，再用本机 Chrome 跑灯光门与预算门（亮度读数、帧哈希、draw call、三角形数、悬停拾取代价、帧代价） |
| `npm run e2e` | 先构建，再用本机 Chrome 跑端到端流程测试（桌面，然后手机和平板的模拟） |
| `npm run e2e:mobile` | 先构建，只跑手机和平板的端到端测试（`tools/e2e-mobile.mjs`） |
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
- `?avatar=fail`：只让角色模型加载失败（占位小人）。
- `?audio=fail`：模拟音频不可用（静默，其余照常；端到端测试用）。
- `?webgl=fail`：模拟 WebGL 不可用，显示说明页（端到端测试用；真的关掉 WebGL 用 Chrome 的 `--disable-webgl`）。
- `?touch=1` / `?touch=0`：强制按触屏设备 / 桌面处理（调试；测试用真的设备模拟）。
- `?enter=1`：跳过进入画面；`?now=<毫秒时间戳>`：游戏时钟从这一刻开始（测试和截图用）。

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
- 画风参考图：`docs/reference/`（不入库：版权不属于本项目；critic 简报里记下了从参考图量出的颜色数值）
- Blender 资产工具链与资产约定：`blender/README.md`

## 音频

源文件在仓库根目录（`bgm/`、`sound/` 已入库；`sfx/` 在 `.gitignore` 里）：

- `bgm/`：7 首音乐 MP3；`sound/`：`海浪.mp3`、`下雨声-淅沥淅沥.mp3`（规格附录 A 的文件名）。
- `sfx/`：一次性音效，文件名 = `src/audio/sfx.ts` 里 `SFX` 表的名字加 `.mp3` 或 `.ogg`：`page-turn`、`footstep`、`sit`、`stand`、`tea-pour`、`gull`、`stamp`、`pomodoro-bell`、`note-pin`。现在一个都没有，所有音效静默；放进去、重新 `npm run dev` / `npm run build` 就生效（坐下、起身、盖章、番茄钟提醒、贴便利贴、茶水台喝茶已经接好；翻书、脚步、海鸥在表里但还没有调用处）。

`npm run audio`（`npm run dev` 和 `npm run build` 之前会自动跑）把它们复制到 `public/assets/audio/`，改成英文文件名（`music-1-deep-focus-tide.mp3` … `music-7-tea-break.mp3`、`ambience-waves.mp3`、`ambience-rain.mp3`、`sfx/<名字>.mp3`），并写 `manifest.json`。大小和修改时间都没变的文件跳过，所以平时只花几毫秒；源目录不存在时打印一行提示、写一份空清单，游戏照常运行（没有声音）。`public/assets/audio/` 不入库；`npm run build` 会把它带进 `dist/`。

运行时（`src/audio/`）：点"进入"之后才创建 `AudioContext`、开始加载（之前不发任何音频请求）。音乐和环境音用 `<audio>` 流式播放；音乐随机顺序、一轮放完再洗牌、曲间 4 秒交叉淡化；海浪和雨声用两个元素在文件末尾前 2 秒交叉，避开循环的接缝。海浪按房间变：图书馆低通 900 Hz、音量 ×0.45，休息室 2.8 kHz、×0.7，露台不滤、×1.0，换房间 1.5 秒过渡。设置里的三项音量实时生效（感知曲线 v²），音量为 0 的层暂停、不加载（雨声默认 0）。音频失败一律静默；`?audio=fail` 模拟音频不可用。测试钩子 `__audio()` 读混音器的状态。

## 字体许可

英文界面用 [Nunito](https://github.com/googlefonts/nunito)（作者 Vernon Adams、Cyreal、Jacques Le Bailly），通过 npm 包 `@fontsource/nunito` 自托管：只打包 latin 子集的 400 / 600 / 700 三个字重的 woff2（`src/ui/fonts.css`，各约 16 KB），只在界面语言为英文时使用。Nunito 以 [SIL Open Font License 1.1](https://openfontlicense.org) 发布，可以自由使用、随软件分发；许可全文随包附在 `node_modules/@fontsource/nunito/LICENSE`。简体、繁体、日文、韩文界面用系统字体，不下载任何字体文件（`src/ui/style.css` 的 `--font-sc` / `--font-tc` / `--font-ja` / `--font-ko`：拉丁字母先落到 Segoe UI，汉字 / 假名 / 谚文落到那种语言自己的字体）。
