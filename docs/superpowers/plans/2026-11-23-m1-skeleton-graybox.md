# M1 骨架与灰盒 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 搭出海景自习室的可玩灰盒：按布局表生成的房间和占位家具、锁定的灯光、能走、能寻路、能入座和起身、第一 / 第三人称可切换，并配好截图、灯光门、预算门和端到端脚本。

**Architecture:** 纯前端静态站点。`src/layout.ts` 是场景唯一数据源；寻路、玩家状态机、相机位姿都是不依赖 three.js 和 DOM 的纯逻辑并配单测；环境层（`env/`）独占灯光与渲染器设置，内容层（`world/`、`avatar/`）只加网格；`app/main.ts` 负责装配并在 `window` 上挂测量钩子供 `tools/` 下的 Playwright 脚本使用。

**Tech Stack:** Vite 8、TypeScript 7、three.js r187、Preact 11、Vitest 5、Playwright（用本机已安装的 Chrome，`channel: "chrome"`）。

**设计文档:** `docs/superpowers/specs/2026-11-23-seaside-study-room-singleplayer-design.md`（本计划覆盖其 §13 的 M1）。

---

## 开工前必读

**项目根目录:** `C:\dev\seaside-study-room`（已是 git 仓库，已有设计文档的提交）。所有命令都在这个目录下运行。

**坐标约定（全项目统一，写错一处就会出现"朝向偏 90°"）:**

- `x` 向东，`z` 向南（朝海），`y` 向上，单位米。
- `yaw` 是绕 `y` 轴的朝向角，**前方向量 = `(sin yaw, cos yaw)`（x, z）**。`yaw = 0` 面朝 `+z`（朝海）。three.js 里给物体设 `rotation.y = yaw`，它的本地 `+z` 就指向前方。
- 面朝前方时，**右手方向 = `(-cos yaw, sin yaw)`**。
- `pitch` 向上为正；视线方向 = `(sin yaw·cos pitch, sin pitch, cos yaw·cos pitch)`。

**依赖版本:** `package.json` 里的版本号是这台机器一周前在另一个项目里安装成功过的。若某个版本装不上，改用 `npm view <包名> version` 查到的最新版本，并在提交信息里注明。

**three.js r187 比较新:** 计划里的 three 代码只用了长期稳定的 API。若出现弃用警告或类型错误，先到 `node_modules/three/src` 里查实际签名再改，不要猜。

**每个任务的节奏:** 写失败的测试 → 跑一遍确认失败 → 写实现 → 跑一遍确认通过 → 提交。提交信息末尾加一行 `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`。

**只属于 M1 的临时物:** 淡紫色的占位盒、胶囊小人、纯色的海和沙。它们故意做得"一眼看得出是临时的"，M2 / M3 会替换，不要在 M1 里打磨它们的外观。

## 文件结构

| 文件 | 职责 |
|---|---|
| `package.json`、`tsconfig.json`、`vite.config.ts`、`vitest.config.ts`、`index.html`、`.gitignore` | 工程骨架 |
| `src/layout.ts` | 场景唯一数据源：房间、墙与开口、障碍物、座位、交互点、出生点、尺寸常量 |
| `src/nav/nav.ts` | 0.1 m 网格的可行走判定、A* 寻路 + 拉直、碰撞滑动 |
| `src/player/controller.ts` | 玩家状态机：自由走、寻路、坐下、入座、起身 |
| `src/camera/math.ts` | 相机位姿纯函数：视线方向、第三人称避墙、入座视角限制 |
| `src/camera/rig.ts` | 相机状态：模式、拖拽、缩放、入座 / 离座、平滑过渡 |
| `src/input/input.ts` | 键盘轴、点击与拖拽区分、滚轮、悬停 |
| `src/env/sun.ts` | 太阳方向；"某点是否被阳光直射"的纯函数 |
| `src/env/palette.ts`、`toon.ts`、`renderer.ts`、`lights.ts`、`backdrop.ts` | 环境层：色板、两级卡通材质、渲染器、灯、天空 / 海 / 沙占位 |
| `src/world/shell.ts` | 按布局生成墙（绕开门窗）、地板、天花板 |
| `src/world/graybox.ts` | 占位家具、占位椅子、座位拾取代理 |
| `src/world/picking.ts` | 射线拾取：座位 / 地面 |
| `src/world/refscene.ts` | 灯光参考场景：中灰球 + 棋盘格方块 |
| `src/avatar/placeholder.ts` | 临时胶囊小人 |
| `src/app/probes.ts` | 参考物摆位与探针点（由布局和太阳方向推出） |
| `src/app/shots.ts` | 命名机位（由布局推出） |
| `src/app/store.ts` | 极简可订阅 store |
| `src/app/main.ts` | 启动、主循环、装配、`window.__*` 钩子 |
| `src/i18n/strings.ts` | 中英文案与语言检测 |
| `src/ui/App.tsx`、`mount.tsx`、`style.css` | 最小 HUD |
| `tools/lib/harness.mjs` | 起静态服务（随机端口）、开 Chrome、报错即失败 |
| `tools/capture.mjs`、`tools/gate.mjs`、`tools/gate.json`、`tools/e2e.mjs` | 截图、灯光门 + 预算门、端到端 |
| `docs/critic-brief.md` | critic 评审须知 |

测试文件与被测文件同目录，命名 `*.test.ts`。

---

### Task 1: 工程骨架

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `index.html`, `src/app/main.ts`, `src/sanity.test.ts`
- Modify: `.gitignore`

- [ ] **Step 1: 写 `package.json`**

```json
{
  "name": "seaside-study-room",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "preview": "vite preview",
    "test": "vitest run",
    "shots": "node tools/capture.mjs",
    "gate": "node tools/gate.mjs",
    "e2e": "node tools/e2e.mjs"
  },
  "dependencies": {
    "preact": "^11.2.0",
    "three": "^0.187.0"
  },
  "devDependencies": {
    "@preact/preset-vite": "^2.10.6",
    "@types/three": "^0.187.0",
    "playwright": "^1.65.1",
    "typescript": "^7.0.2",
    "vite": "^8.3.8",
    "vitest": "^5.1.0"
  }
}
```

- [ ] **Step 2: 写配置文件**

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "skipLibCheck": true,
    "isolatedModules": true,
    "noEmit": true,
    "jsx": "react-jsx",
    "jsxImportSource": "preact",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "types": ["vite/client"]
  },
  "include": ["src"]
}
```

`vite.config.ts`:

```ts
import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

export default defineConfig({
  plugins: [preact()],
  build: { target: "es2022" },
});
```

`vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
```

`index.html`:

```html
<!doctype html>
<html lang="zh">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Seaside Study Room</title>
  </head>
  <body>
    <canvas id="scene"></canvas>
    <div id="ui"></div>
    <script type="module" src="/src/app/main.ts"></script>
  </body>
</html>
```

把 `.gitignore` 整个替换为：

```
node_modules/
dist/
shots/
.DS_Store
*.blend1
```

- [ ] **Step 3: 写占位入口和一个冒烟测试**

`src/app/main.ts`:

```ts
console.log("seaside study room: boot");
```

`src/sanity.test.ts`:

```ts
import { expect, test } from "vitest";

test("test runner works", () => {
  expect(1 + 1).toBe(2);
});
```

- [ ] **Step 4: 安装并验证**

Run: `npm install`
Expected: 无 `ERR!`，生成 `node_modules/` 和 `package-lock.json`。

Run: `npm test`
Expected: `1 passed`。

Run: `npm run build`
Expected: 类型检查通过，生成 `dist/index.html`。

- [ ] **Step 5: 提交**

```bash
git add package.json package-lock.json tsconfig.json vite.config.ts vitest.config.ts index.html .gitignore src
git commit -m "chore: project skeleton (vite, typescript, three, preact, vitest)"
```

---

### Task 2: 布局表 `layout.ts`

**Files:**
- Create: `src/layout.ts`
- Test: `src/layout.test.ts`
- Delete: `src/sanity.test.ts`

- [ ] **Step 1: 写失败的测试**

`src/layout.test.ts`:

```ts
import { describe, expect, test } from "vitest";
import { LAYOUT, seatById, type Rect } from "./layout";

const inside = (r: Rect, x: number, z: number) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
const overlap = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;

describe("layout", () => {
  test("has 24 study seats and 12 rest seats", () => {
    expect(LAYOUT.seats.filter((s) => s.kind === "study")).toHaveLength(24);
    expect(LAYOUT.seats.filter((s) => s.kind === "rest")).toHaveLength(12);
  });

  test("seat ids are unique and resolvable", () => {
    const ids = LAYOUT.seats.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(seatById(id).id).toBe(id);
    expect(() => seatById("nope")).toThrow();
  });

  test("every seat and approach point lies inside a room", () => {
    for (const s of LAYOUT.seats) {
      expect(LAYOUT.rooms.some((r) => inside(r.rect, s.pos.x, s.pos.z)), s.id).toBe(true);
      expect(LAYOUT.rooms.some((r) => inside(r.rect, s.approach.x, s.approach.z)), s.id).toBe(true);
    }
  });

  test("seats are at least 0.8 m apart", () => {
    const seats = LAYOUT.seats;
    for (let i = 0; i < seats.length; i++)
      for (let j = i + 1; j < seats.length; j++) {
        const d = Math.hypot(seats[i]!.pos.x - seats[j]!.pos.x, seats[i]!.pos.z - seats[j]!.pos.z);
        expect(d, `${seats[i]!.id} vs ${seats[j]!.id}`).toBeGreaterThanOrEqual(0.8);
      }
  });

  test("wall openings are sorted, disjoint and inside their wall", () => {
    for (const w of LAYOUT.walls) {
      let cursor = w.from;
      for (const o of w.openings) {
        expect(o.from, w.id).toBeGreaterThanOrEqual(cursor);
        expect(o.to, w.id).toBeGreaterThan(o.from);
        expect(o.to, w.id).toBeLessThanOrEqual(w.to);
        expect(o.head, w.id).toBeLessThanOrEqual(w.height);
        expect(o.sill, w.id).toBeLessThan(o.head);
        cursor = o.to;
      }
    }
  });

  test("obstacles sit inside a room and do not overlap each other", () => {
    const obs = LAYOUT.obstacles;
    for (const o of obs)
      expect(LAYOUT.rooms.some((r) => inside(r.rect, o.rect.x0, o.rect.z0) && inside(r.rect, o.rect.x1, o.rect.z1)), o.id).toBe(true);
    for (let i = 0; i < obs.length; i++)
      for (let j = i + 1; j < obs.length; j++) expect(overlap(obs[i]!.rect, obs[j]!.rect), `${obs[i]!.id} vs ${obs[j]!.id}`).toBe(false);
  });

  test("spawn is inside the library", () => {
    const lib = LAYOUT.rooms.find((r) => r.id === "library")!;
    expect(inside(lib.rect, LAYOUT.spawn.pos.x, LAYOUT.spawn.pos.z)).toBe(true);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/layout.test.ts`
Expected: FAIL，报找不到模块 `./layout`。

- [ ] **Step 3: 写实现**

`src/layout.ts`:

```ts
// 场景唯一数据源。坐标：x 向东，z 向南（朝海），y 向上，单位米。
// yaw 的前方向量是 (sin yaw, cos yaw)；yaw = 0 面朝 +z（朝海）。

export type Vec2 = { x: number; z: number };
export type Rect = { x0: number; z0: number; x1: number; z1: number };
export type RoomId = "library" | "lounge" | "terrace";
export type Room = { id: RoomId; rect: Rect; ceiling: number | null };
/** from / to 是沿墙走向的绝对坐标（axis 为 "x" 时是 x 坐标，为 "z" 时是 z 坐标）。 */
export type Opening = { kind: "door" | "window"; from: number; to: number; sill: number; head: number };
/** axis "x"：墙沿 x 方向延伸，位于 z = at；axis "z"：墙沿 z 方向延伸，位于 x = at。 */
export type Wall = { id: string; axis: "x" | "z"; at: number; from: number; to: number; height: number; openings: Opening[] };
export type ObstacleKind = "table" | "counter" | "shelf" | "sofa" | "lounger" | "planter";
export type Obstacle = { id: string; kind: ObstacleKind; rect: Rect; height: number };
export type Seat = {
  id: string;
  kind: "study" | "rest";
  group: string;
  pos: Vec2;
  yaw: number;
  /** 入座前站立的可行走点，也是起身后回到的点。 */
  approach: Vec2;
  seatHeight: number;
};
export type Spot = { id: "tea" | "wall"; stand: Vec2; yaw: number };
export type Layout = {
  rooms: Room[];
  walls: Wall[];
  obstacles: Obstacle[];
  seats: Seat[];
  spots: Spot[];
  spawn: { pos: Vec2; yaw: number };
};

export const DIMS = {
  wallThickness: 0.2,
  playerRadius: 0.25,
  avatarHeight: 1.4,
  eyeStand: 1.25,
  /** 入座时眼睛高度 = 座面高度 + 这个值 */
  eyeSeatOffset: 0.62,
  seatHeight: 0.4,
  tableHeight: 0.66,
} as const;

export const forward = (yaw: number): Vec2 => ({ x: Math.sin(yaw), z: Math.cos(yaw) });

const SEA = 0; // 面朝 +z
const LAND = Math.PI; // 面朝 -z
const EAST = Math.PI / 2; // 面朝 +x
const WEST = -Math.PI / 2; // 面朝 -x

const r2 = (v: number) => Math.round(v * 100) / 100;
const rect = (x0: number, z0: number, x1: number, z1: number): Rect => ({ x0, z0, x1, z1 });
const win = (from: number, to: number): Opening => ({ kind: "window", from, to, sill: 0.9, head: 3.0 });
const glass = (from: number, to: number): Opening => ({ kind: "window", from, to, sill: 0.05, head: 3.2 });
const door = (from: number, to: number, head: number): Opening => ({ kind: "door", from, to, sill: 0, head });

/** approach 为数字时：站在座位"身后"这么远（负数表示站在身前，用于靠墙的沙发）。 */
function seat(
  id: string,
  kind: Seat["kind"],
  group: string,
  x: number,
  z: number,
  yaw: number,
  approach: number | Vec2,
  seatHeight: number = DIMS.seatHeight,
): Seat {
  const f = forward(yaw);
  const a = typeof approach === "number" ? { x: r2(x - f.x * approach), z: r2(z - f.z * approach) } : approach;
  return { id, kind, group, pos: { x: r2(x), z: r2(z) }, yaw, approach: a, seatHeight };
}

const windowSeats = Array.from({ length: 8 }, (_, i) =>
  seat(`win-${i + 1}`, "study", "win", 1.6 + (i * 10.8) / 7, 8.85, SEA, 0.65),
);

const tableSeats = (id: string, cx: number): Seat[] =>
  [-1.2, 0, 1.2].flatMap((dx, i) => [
    seat(`${id}-n-${i + 1}`, "study", id, cx + dx, 4.05, SEA, 0.6),
    seat(`${id}-s-${i + 1}`, "study", id, cx + dx, 5.95, LAND, 0.6),
  ]);

const readingSeats = [
  seat("read-w", "study", "read", 1.2, 2.2, EAST, 0.6),
  seat("read-e", "study", "read", 3.2, 2.2, WEST, 0.6),
  seat("read-n", "study", "read", 2.2, 1.2, SEA, 0.6),
  seat("read-s", "study", "read", 2.2, 3.2, LAND, 0.6),
];

const restSeats = [
  seat("sofaA-1", "rest", "sofaA", 19.5, 0.75, SEA, -0.8, 0.38),
  seat("sofaA-2", "rest", "sofaA", 20.5, 0.75, SEA, -0.8, 0.38),
  seat("sofaB-1", "rest", "sofaB", 14.65, 1.7, EAST, -0.8, 0.38),
  seat("sofaB-2", "rest", "sofaB", 14.65, 2.7, EAST, -0.8, 0.38),
  seat("bean-1", "rest", "bean", 19.5, 3.4, SEA, 0.6, 0.25),
  seat("bean-2", "rest", "bean", 20.9, 3.6, SEA, 0.6, 0.25),
  seat("stool-1", "rest", "stool", 20.4, 5.55, SEA, 0.6, 0.62),
  seat("stool-2", "rest", "stool", 21.25, 5.55, SEA, 0.6, 0.62),
  seat("stool-3", "rest", "stool", 22.1, 5.55, SEA, 0.6, 0.62),
  seat("lounger-1", "rest", "lounger", 15.2, 8.3, SEA, { x: 15.95, z: 8.3 }, 0.3),
  seat("lounger-2", "rest", "lounger", 16.9, 8.3, SEA, { x: 17.65, z: 8.3 }, 0.3),
  seat("lounger-3", "rest", "lounger", 21.4, 8.3, SEA, { x: 22.15, z: 8.3 }, 0.3),
];

const lounger = (id: string, x: number): Obstacle => ({ id, kind: "lounger", rect: rect(x - 0.35, 7.5, x + 0.35, 9.4), height: 0.35 });

export const LAYOUT: Layout = {
  rooms: [
    { id: "library", rect: rect(0, 0, 14, 10), ceiling: 3.6 },
    { id: "lounge", rect: rect(14, 0, 23, 6.5), ceiling: 3.6 },
    { id: "terrace", rect: rect(14, 6.5, 23, 10), ceiling: null },
  ],
  walls: [
    { id: "lib-n", axis: "x", at: 0, from: 0, to: 14, height: 3.6, openings: [] },
    { id: "lib-w", axis: "z", at: 0, from: 0, to: 10, height: 3.6, openings: [] },
    { id: "lib-s", axis: "x", at: 10, from: 0, to: 14, height: 3.6, openings: [win(0.7, 3.3), win(4.0, 6.6), win(7.4, 10.0), win(10.7, 13.3)] },
    { id: "mid", axis: "z", at: 14, from: 0, to: 10, height: 3.6, openings: [door(3.5, 5.9, 2.4), win(7.2, 9.4)] },
    { id: "lounge-n", axis: "x", at: 0, from: 14, to: 23, height: 3.6, openings: [] },
    { id: "lounge-e", axis: "z", at: 23, from: 0, to: 6.5, height: 3.6, openings: [] },
    { id: "lounge-s", axis: "x", at: 6.5, from: 14, to: 23, height: 3.6, openings: [glass(14.3, 17.4), door(17.5, 19.5, 2.6), glass(19.6, 22.7)] },
    { id: "rail-s", axis: "x", at: 10, from: 14, to: 23, height: 1.0, openings: [] },
    { id: "rail-e", axis: "z", at: 23, from: 6.5, to: 10, height: 1.0, openings: [] },
  ],
  obstacles: [
    { id: "counter-window", kind: "counter", rect: rect(0.8, 9.25, 13.2, 9.8), height: DIMS.tableHeight },
    { id: "table-a", kind: "table", rect: rect(2.8, 4.45, 6.4, 5.55), height: DIMS.tableHeight },
    { id: "table-b", kind: "table", rect: rect(7.6, 4.45, 11.2, 5.55), height: DIMS.tableHeight },
    { id: "side-table", kind: "table", rect: rect(1.9, 1.9, 2.5, 2.5), height: 0.5 },
    { id: "bookshelf", kind: "shelf", rect: rect(4.6, 0.1, 13.6, 0.55), height: 3.0 },
    { id: "tea-counter", kind: "counter", rect: rect(15, 0.1, 18, 0.7), height: 0.9 },
    { id: "sofa-a", kind: "sofa", rect: rect(19.0, 0.2, 21.0, 1.1), height: 0.75 },
    { id: "sofa-b", kind: "sofa", rect: rect(14.2, 1.2, 15.1, 3.2), height: 0.75 },
    { id: "bar-counter", kind: "counter", rect: rect(19.9, 5.95, 22.6, 6.3), height: 0.95 },
    lounger("lounger-1", 15.2),
    lounger("lounger-2", 16.9),
    lounger("lounger-3", 21.4),
    { id: "planter", kind: "planter", rect: rect(22.2, 6.8, 22.7, 7.3), height: 0.9 },
  ],
  seats: [...windowSeats, ...tableSeats("tblA", 4.6), ...tableSeats("tblB", 9.4), ...readingSeats, ...restSeats],
  spots: [
    { id: "tea", stand: { x: 16.5, z: 1.25 }, yaw: LAND },
    { id: "wall", stand: { x: 22.3, z: 3.25 }, yaw: EAST },
  ],
  spawn: { pos: { x: 1.2, z: 5.0 }, yaw: EAST },
};

const SEAT_INDEX = new Map(LAYOUT.seats.map((s) => [s.id, s]));

export function seatById(id: string): Seat {
  const s = SEAT_INDEX.get(id);
  if (!s) throw new Error(`unknown seat: ${id}`);
  return s;
}
```

- [ ] **Step 4: 跑测试确认通过，并删掉冒烟测试**

Run: `npx vitest run src/layout.test.ts`
Expected: 7 passed。

删除 `src/sanity.test.ts`。

- [ ] **Step 5: 提交**

```bash
git add -A src
git commit -m "feat(layout): rooms, walls with openings, obstacles, 36 seats, spots and spawn"
```

---

### Task 3: 寻路与碰撞 `nav.ts`

**Files:**
- Create: `src/nav/nav.ts`
- Test: `src/nav/nav.test.ts`

- [ ] **Step 1: 写失败的测试**

`src/nav/nav.test.ts`:

```ts
import { describe, expect, test } from "vitest";
import { LAYOUT } from "../layout";
import { buildNav, findPath, isFree, moveWithSlide, nearestFree, segmentFree } from "./nav";

const nav = buildNav(LAYOUT);
const spawn = LAYOUT.spawn.pos;

describe("walkability", () => {
  test("spawn, seat approaches and interaction spots are free", () => {
    expect(isFree(nav, spawn.x, spawn.z)).toBe(true);
    for (const s of LAYOUT.seats) expect(isFree(nav, s.approach.x, s.approach.z), s.id).toBe(true);
    for (const s of LAYOUT.spots) expect(isFree(nav, s.stand.x, s.stand.z), s.id).toBe(true);
  });

  test("furniture, walls and the outdoors are blocked", () => {
    expect(isFree(nav, 4.6, 5.0)).toBe(false); // 长桌 A 中心
    expect(isFree(nav, 7.0, 0.2)).toBe(false); // 贴北墙
    expect(isFree(nav, 14.0, 1.0)).toBe(false); // 中墙实心段
    expect(isFree(nav, -1, 5)).toBe(false);
    expect(isFree(nav, 18, 12)).toBe(false);
  });

  test("doorways are open", () => {
    expect(isFree(nav, 14.0, 4.7)).toBe(true); // 自习室 ↔ 休息室
    expect(isFree(nav, 18.5, 6.5)).toBe(true); // 休息室 ↔ 露台
  });

  test("wallsOnly ignores furniture and rails but keeps full-height walls", () => {
    const wallNav = buildNav(LAYOUT, { radius: 0.2, wallsOnly: true });
    expect(isFree(wallNav, 4.6, 5.0)).toBe(true);
    expect(isFree(wallNav, 18, 9.9)).toBe(true); // 栏杆内侧
    expect(isFree(wallNav, 14.0, 1.0)).toBe(false);
    expect(isFree(wallNav, 7.0, 10.0)).toBe(false); // 窗也挡相机
  });
});

describe("paths", () => {
  test("every seat approach and spot is reachable from spawn", () => {
    for (const s of LAYOUT.seats) expect(findPath(nav, spawn, s.approach), s.id).not.toBeNull();
    for (const s of LAYOUT.spots) expect(findPath(nav, spawn, s.stand), s.id).not.toBeNull();
  });

  test("a path ends exactly at the goal and every leg is collision free", () => {
    const goal = LAYOUT.seats.find((s) => s.id === "lounger-3")!.approach;
    const path = findPath(nav, spawn, goal)!;
    expect(path[path.length - 1]).toEqual(goal);
    let prev = spawn;
    for (const p of path) {
      expect(segmentFree(nav, prev, p)).toBe(true);
      prev = p;
    }
  });

  test("library to lounge goes through the doorway", () => {
    const path = findPath(nav, spawn, { x: 18, z: 3 })!;
    let prev = spawn;
    let crossZ: number | null = null;
    for (const p of path) {
      if (prev.x < 14 && p.x >= 14) crossZ = prev.z + ((14 - prev.x) / (p.x - prev.x)) * (p.z - prev.z);
      prev = p;
    }
    expect(crossZ).not.toBeNull();
    expect(crossZ!).toBeGreaterThan(3.5);
    expect(crossZ!).toBeLessThan(5.9);
  });

  test("a straight clear walk is a single leg", () => {
    expect(findPath(nav, spawn, { x: 1.2, z: 7.0 })).toEqual([{ x: 1.2, z: 7.0 }]);
  });

  test("a goal far outside the building has no path", () => {
    expect(findPath(nav, spawn, { x: -5, z: -5 })).toBeNull();
  });

  test("a goal inside furniture snaps to the nearest free point", () => {
    const path = findPath(nav, spawn, { x: 4.6, z: 5.0 });
    expect(path).not.toBeNull();
    const end = path![path!.length - 1]!;
    expect(isFree(nav, end.x, end.z)).toBe(true);
  });
});

describe("moveWithSlide", () => {
  test("moves freely in open floor", () => {
    const next = moveWithSlide(nav, spawn, 0.1, 0.05);
    expect(next.x).toBeCloseTo(1.3);
    expect(next.z).toBeCloseTo(5.05);
  });

  test("slides along a wall instead of stopping", () => {
    const start = { x: 3.0, z: 0.45 };
    const next = moveWithSlide(nav, start, 0.1, -0.2); // 斜着撞北墙
    expect(next.z).toBe(start.z);
    expect(next.x).toBeCloseTo(3.1);
  });

  test("ignores non-finite deltas", () => {
    expect(moveWithSlide(nav, spawn, NaN, 0)).toBe(spawn);
  });
});

test("nearestFree returns the point itself when free and null when nothing is near", () => {
  expect(nearestFree(nav, spawn)).toBe(spawn);
  expect(nearestFree(nav, { x: -5, z: -5 }, 1)).toBeNull();
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/nav/nav.test.ts`
Expected: FAIL，报找不到模块 `./nav`。

- [ ] **Step 3: 写实现**

`src/nav/nav.ts`:

```ts
import { DIMS, type Layout, type Rect, type Vec2 } from "../layout";

export type Nav = { cell: number; cols: number; rows: number; blocked: Uint8Array };
export type NavOptions = {
  /** 角色半径，障碍按它外扩。 */
  radius?: number;
  /** 只保留全高墙：给相机避墙用，忽略家具和矮栏杆。 */
  wallsOnly?: boolean;
};

const CELL = 0.1;

const inRect = (r: Rect, x: number, z: number, pad = 0) =>
  x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;

export function buildNav(layout: Layout, opts: NavOptions = {}): Nav {
  const radius = opts.radius ?? DIMS.playerRadius;
  const wallsOnly = opts.wallsOnly ?? false;
  const cols = Math.round(Math.max(...layout.rooms.map((r) => r.rect.x1)) / CELL);
  const rows = Math.round(Math.max(...layout.rooms.map((r) => r.rect.z1)) / CELL);
  const blocked = new Uint8Array(cols * rows);
  const pad = DIMS.wallThickness / 2 + radius;

  // 墙的实心段：只有门洞可以通过，窗不行。
  const spans: Array<{ axis: "x" | "z"; at: number; from: number; to: number }> = [];
  for (const w of layout.walls) {
    if (wallsOnly && w.height < 2) continue;
    let cursor = w.from;
    for (const o of w.openings) {
      if (o.kind !== "door") continue;
      if (o.from > cursor) spans.push({ axis: w.axis, at: w.at, from: cursor, to: o.from });
      cursor = o.to;
    }
    if (w.to > cursor) spans.push({ axis: w.axis, at: w.at, from: cursor, to: w.to });
  }

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = (i + 0.5) * CELL;
      const z = (j + 0.5) * CELL;
      let b = !layout.rooms.some((r) => inRect(r.rect, x, z));
      if (!b) {
        for (const s of spans) {
          const along = s.axis === "x" ? x : z;
          const across = s.axis === "x" ? z : x;
          if (Math.abs(across - s.at) <= pad && along >= s.from - pad && along <= s.to + pad) {
            b = true;
            break;
          }
        }
      }
      if (!b && !wallsOnly) b = layout.obstacles.some((o) => inRect(o.rect, x, z, radius));
      blocked[j * cols + i] = b ? 1 : 0;
    }
  }
  return { cell: CELL, cols, rows, blocked };
}

export function isFree(nav: Nav, x: number, z: number): boolean {
  const i = Math.floor(x / nav.cell);
  const j = Math.floor(z / nav.cell);
  return i >= 0 && j >= 0 && i < nav.cols && j < nav.rows && nav.blocked[j * nav.cols + i] === 0;
}

export function segmentFree(nav: Nav, a: Vec2, b: Vec2): boolean {
  const d = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.max(1, Math.ceil(d / (nav.cell / 2)));
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    if (!isFree(nav, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
  }
  return true;
}

/** p 本身可走就原样返回 p；否则返回 maxR 以内最近的可走格中心；没有则返回 null。 */
export function nearestFree(nav: Nav, p: Vec2, maxR = 1): Vec2 | null {
  if (isFree(nav, p.x, p.z)) return p;
  const ci = Math.floor(p.x / nav.cell);
  const cj = Math.floor(p.z / nav.cell);
  const rMax = Math.ceil(maxR / nav.cell);
  let best: Vec2 | null = null;
  let bestD = Infinity;
  for (let dj = -rMax; dj <= rMax; dj++) {
    for (let di = -rMax; di <= rMax; di++) {
      const i = ci + di;
      const j = cj + dj;
      if (i < 0 || j < 0 || i >= nav.cols || j >= nav.rows || nav.blocked[j * nav.cols + i]) continue;
      const x = (i + 0.5) * nav.cell;
      const z = (j + 0.5) * nav.cell;
      const d = Math.hypot(x - p.x, z - p.z);
      if (d <= maxR && d < bestD) {
        bestD = d;
        best = { x, z };
      }
    }
  }
  return best;
}

/** 整步走不通时，分别尝试只走 x 或只走 z，实现贴墙滑动。走不动时返回原对象。 */
export function moveWithSlide(nav: Nav, pos: Vec2, dx: number, dz: number): Vec2 {
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return pos;
  if (isFree(nav, pos.x + dx, pos.z + dz)) return { x: pos.x + dx, z: pos.z + dz };
  if (dx !== 0 && isFree(nav, pos.x + dx, pos.z)) return { x: pos.x + dx, z: pos.z };
  if (dz !== 0 && isFree(nav, pos.x, pos.z + dz)) return { x: pos.x, z: pos.z + dz };
  return pos;
}

/** 返回拉直后的路径点（不含起点，末点就是目标）；不可达返回 null。 */
export function findPath(nav: Nav, from: Vec2, to: Vec2): Vec2[] | null {
  const start = nearestFree(nav, from, 0.5);
  const goal = nearestFree(nav, to, 1);
  if (!start || !goal) return null;
  if (segmentFree(nav, start, goal)) return [goal];

  const { cols, rows, cell, blocked } = nav;
  const index = (p: Vec2) => Math.floor(p.z / cell) * cols + Math.floor(p.x / cell);
  const s = index(start);
  const g = index(goal);
  const gx = g % cols;
  const gz = Math.floor(g / cols);
  const cost = new Float32Array(cols * rows).fill(Infinity);
  const score = new Float32Array(cols * rows);
  const came = new Int32Array(cols * rows).fill(-1);
  const h = (n: number) => {
    const dx = Math.abs((n % cols) - gx);
    const dz = Math.abs(Math.floor(n / cols) - gz);
    return Math.max(dx, dz) + 0.4142 * Math.min(dx, dz);
  };

  // 以 score 为键的二叉小顶堆
  const heap: number[] = [];
  const push = (n: number) => {
    heap.push(n);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (score[heap[parent]!]! <= score[heap[i]!]!) break;
      [heap[parent], heap[i]] = [heap[i]!, heap[parent]!];
      i = parent;
    }
  };
  const pop = (): number => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && score[heap[l]!]! < score[heap[m]!]!) m = l;
        if (r < heap.length && score[heap[r]!]! < score[heap[m]!]!) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i]!, heap[m]!];
        i = m;
      }
    }
    return top;
  };

  cost[s] = 0;
  score[s] = h(s);
  push(s);
  while (heap.length) {
    const n = pop();
    if (n === g) break;
    const nx = n % cols;
    const nz = Math.floor(n / cols);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const x = nx + dx;
        const z = nz + dz;
        if (x < 0 || z < 0 || x >= cols || z >= rows) continue;
        const m = z * cols + x;
        if (blocked[m]) continue;
        // 斜走时不许切角
        if (dx && dz && (blocked[nz * cols + x] || blocked[z * cols + nx])) continue;
        const c = cost[n]! + (dx && dz ? 1.4142 : 1);
        if (c < cost[m]!) {
          cost[m] = c;
          came[m] = n;
          score[m] = c + h(m);
          push(m);
        }
      }
    }
  }
  if (g !== s && came[g] === -1) return null;

  const cells: Vec2[] = [];
  for (let n = g; n !== -1 && n !== s; n = came[n]!) {
    cells.push({ x: ((n % cols) + 0.5) * cell, z: (Math.floor(n / cols) + 0.5) * cell });
  }
  cells.reverse();
  if (!cells.length) return [goal];
  cells[cells.length - 1] = goal;

  // 拉直：从锚点出发，总是连到还能直线到达的最远一个点
  const out: Vec2[] = [];
  let anchor = start;
  let i = 0;
  while (i < cells.length) {
    let k = cells.length - 1;
    while (k > i && !segmentFree(nav, anchor, cells[k]!)) k--;
    out.push(cells[k]!);
    anchor = cells[k]!;
    i = k + 1;
  }
  return out;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/nav/nav.test.ts`
Expected: 14 passed。

若"seat approaches are free"失败，报出的座位 id 说明 `layout.ts` 里那个 `approach` 离墙或家具不到 0.35 m，把该座位的 approach 往空地方向挪 0.1 m 再跑，不要改 `nav.ts` 的外扩量。

- [ ] **Step 5: 提交**

```bash
git add src/nav
git commit -m "feat(nav): walkability grid, A* with string pulling, wall sliding"
```

---

### Task 4: 玩家状态机 `controller.ts`

**Files:**
- Create: `src/player/controller.ts`
- Test: `src/player/controller.test.ts`

- [ ] **Step 1: 写失败的测试**

`src/player/controller.test.ts`:

```ts
import { describe, expect, test } from "vitest";
import { LAYOUT, seatById } from "../layout";
import { buildNav } from "../nav/nav";
import { PlayerController, WALK_SPEED, type PlayerEvent } from "./controller";

const nav = buildNav(LAYOUT);
const make = () => new PlayerController(nav, LAYOUT);

/** 以 60 fps 推进，直到 done 为真或超时；返回期间收到的全部事件。 */
function run(p: PlayerController, done: () => boolean, maxSeconds = 60): PlayerEvent[] {
  const events: PlayerEvent[] = [];
  for (let t = 0; t < maxSeconds && !done(); t += 1 / 60) events.push(...p.update(1 / 60));
  return events;
}

describe("PlayerController", () => {
  test("starts free at the spawn point", () => {
    const p = make();
    expect(p.state.phase).toBe("free");
    expect(p.state.pos).toEqual(LAYOUT.spawn.pos);
    expect(p.state.yaw).toBe(LAYOUT.spawn.yaw);
    expect(p.state.sit).toBe(0);
  });

  test("keyboard input moves at walk speed and turns to face the motion", () => {
    const p = make();
    p.setMoveInput(0, 1); // 朝 +z
    for (let i = 0; i < 30; i++) p.update(1 / 60);
    expect(p.state.pos.z - LAYOUT.spawn.pos.z).toBeCloseTo(WALK_SPEED * 0.5, 2);
    expect(p.state.moving).toBe(true);
    expect(p.state.yaw).toBeCloseTo(0, 1);
    p.setMoveInput(0, 0);
    p.update(1 / 60);
    expect(p.state.moving).toBe(false);
  });

  test("diagonal input is not faster than straight input", () => {
    const p = make();
    p.setMoveInput(1, 1);
    p.update(0.1);
    const d = Math.hypot(p.state.pos.x - LAYOUT.spawn.pos.x, p.state.pos.z - LAYOUT.spawn.pos.z);
    expect(d).toBeCloseTo(WALK_SPEED * 0.1, 2);
  });

  test("walkTo follows a path and emits arrived", () => {
    const p = make();
    expect(p.walkTo({ x: 18, z: 3 })).toBe(true);
    expect(p.state.phase).toBe("path");
    const events = run(p, () => p.state.phase === "free");
    expect(events).toEqual([{ type: "arrived" }]);
    expect(p.state.pos).toEqual({ x: 18, z: 3 });
  });

  test("walkTo an unreachable point is refused", () => {
    const p = make();
    expect(p.walkTo({ x: -5, z: -5 })).toBe(false);
    expect(p.state.phase).toBe("free");
  });

  test("every seat can be sat in and ends exactly on the seat", () => {
    for (const seat of LAYOUT.seats) {
      const p = make();
      expect(p.sitAt(seat.id), seat.id).toBe(true);
      const events = run(p, () => p.state.phase === "seated");
      expect(events, seat.id).toEqual([{ type: "sat", seatId: seat.id }]);
      expect(p.state.pos, seat.id).toEqual(seat.pos);
      expect(p.state.yaw, seat.id).toBe(seat.yaw);
      expect(p.state.sit, seat.id).toBe(1);
      expect(p.state.seatId, seat.id).toBe(seat.id);
    }
  });

  test("sitAt an unknown seat is refused", () => {
    expect(make().sitAt("nope")).toBe(false);
  });

  test("keyboard input cancels a path and a pending seat", () => {
    const p = make();
    p.sitAt("win-8");
    for (let i = 0; i < 10; i++) p.update(1 / 60);
    p.setMoveInput(1, 0);
    p.update(1 / 60);
    expect(p.state.phase).toBe("free");
    p.setMoveInput(0, 0);
    run(p, () => false, 10);
    expect(p.state.phase).toBe("free");
    expect(p.state.seatId).toBeNull();
  });

  test("while seated, movement and new targets are ignored", () => {
    const p = make();
    p.sitAt("read-w");
    run(p, () => p.state.phase === "seated");
    p.setMoveInput(1, 0);
    p.update(0.5);
    expect(p.state.phase).toBe("seated");
    expect(p.state.pos).toEqual(seatById("read-w").pos);
    expect(p.walkTo({ x: 5, z: 7 })).toBe(false);
    expect(p.sitAt("win-1")).toBe(false);
  });

  test("stand returns to the approach point and frees the seat", () => {
    const p = make();
    expect(p.stand()).toBe(false); // 没坐着不能起身
    p.sitAt("tblA-s-2");
    run(p, () => p.state.phase === "seated");
    expect(p.stand()).toBe(true);
    expect(p.state.phase).toBe("standing");
    const events = run(p, () => p.state.phase === "free");
    expect(events).toEqual([{ type: "stood", seatId: "tblA-s-2" }]);
    expect(p.state.pos).toEqual(seatById("tblA-s-2").approach);
    expect(p.state.sit).toBe(0);
    expect(p.state.seatId).toBeNull();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/player/controller.test.ts`
Expected: FAIL，报找不到模块 `./controller`。

- [ ] **Step 3: 写实现**

`src/player/controller.ts`:

```ts
import { type Layout, type Seat, type Vec2 } from "../layout";
import { findPath, moveWithSlide, type Nav } from "../nav/nav";

export type Phase = "free" | "path" | "sitting" | "seated" | "standing";
export type PlayerEvent = { type: "arrived" } | { type: "sat"; seatId: string } | { type: "stood"; seatId: string };
export type PlayerState = {
  pos: Vec2;
  yaw: number;
  /** 0 = 站立，1 = 完全坐下；坐下 / 起身过程中在两者之间。 */
  sit: number;
  phase: Phase;
  seatId: string | null;
  moving: boolean;
};

export const WALK_SPEED = 2.2;
const TURN_RATE = 10;
const SIT_TIME = 0.8;
const STAND_TIME = 0.6;

const smooth = (t: number) => t * t * (3 - 2 * t);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function turnToward(current: number, target: number, maxStep: number): number {
  const d = wrap(target - current);
  return Math.abs(d) <= maxStep ? target : current + Math.sign(d) * maxStep;
}

export class PlayerController {
  readonly state: PlayerState;
  private path: Vec2[] = [];
  private seat: Seat | null = null;
  private input: Vec2 = { x: 0, z: 0 };
  private t = 0;
  private from: { pos: Vec2; yaw: number };

  constructor(
    private readonly nav: Nav,
    private readonly layout: Layout,
  ) {
    const { pos, yaw } = layout.spawn;
    this.state = { pos: { ...pos }, yaw, sit: 0, phase: "free", seatId: null, moving: false };
    this.from = { pos: { ...pos }, yaw };
  }

  /** 世界坐标系下的期望移动方向，模长 ≤ 1。 */
  setMoveInput(x: number, z: number): void {
    this.input = { x, z };
  }

  private get canStartWalk(): boolean {
    return this.state.phase === "free" || this.state.phase === "path";
  }

  walkTo(target: Vec2): boolean {
    if (!this.canStartWalk) return false;
    const path = findPath(this.nav, this.state.pos, target);
    if (!path) return false;
    this.path = path;
    this.seat = null;
    this.state.phase = "path";
    return true;
  }

  sitAt(seatId: string): boolean {
    if (!this.canStartWalk) return false;
    const seat = this.layout.seats.find((s) => s.id === seatId);
    if (!seat) return false;
    const path = findPath(this.nav, this.state.pos, seat.approach);
    if (!path) return false;
    this.path = path;
    this.seat = seat;
    this.state.phase = "path";
    return true;
  }

  stand(): boolean {
    if (this.state.phase !== "seated") return false;
    this.state.phase = "standing";
    this.t = 0;
    return true;
  }

  update(dt: number): PlayerEvent[] {
    const events: PlayerEvent[] = [];
    const s = this.state;
    const mag = Math.hypot(this.input.x, this.input.z);

    if (s.phase === "path" && mag > 0.01) {
      s.phase = "free";
      this.path = [];
      this.seat = null;
    }

    if (s.phase === "free") {
      s.moving = false;
      if (mag > 0.01) {
        const k = (WALK_SPEED * dt) / Math.max(1, mag);
        const next = moveWithSlide(this.nav, s.pos, this.input.x * k, this.input.z * k);
        s.moving = next !== s.pos;
        s.pos = next;
        s.yaw = turnToward(s.yaw, Math.atan2(this.input.x, this.input.z), TURN_RATE * dt);
      }
    } else if (s.phase === "path") {
      s.moving = true;
      let remaining = WALK_SPEED * dt;
      while (remaining > 0 && this.path.length) {
        const target = this.path[0]!;
        const dx = target.x - s.pos.x;
        const dz = target.z - s.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 1e-6) s.yaw = turnToward(s.yaw, Math.atan2(dx, dz), TURN_RATE * dt);
        if (d <= remaining) {
          s.pos = { ...target };
          remaining -= d;
          this.path.shift();
        } else {
          s.pos = { x: s.pos.x + (dx / d) * remaining, z: s.pos.z + (dz / d) * remaining };
          remaining = 0;
        }
      }
      if (!this.path.length) {
        s.moving = false;
        if (this.seat) {
          s.phase = "sitting";
          s.seatId = this.seat.id;
          this.t = 0;
          this.from = { pos: { ...s.pos }, yaw: s.yaw };
        } else {
          s.phase = "free";
          events.push({ type: "arrived" });
        }
      }
    } else if (s.phase === "sitting") {
      const seat = this.seat!;
      this.t += dt / SIT_TIME;
      if (this.t >= 1) {
        s.pos = { ...seat.pos };
        s.yaw = seat.yaw;
        s.sit = 1;
        s.phase = "seated";
        events.push({ type: "sat", seatId: seat.id });
      } else {
        const e = smooth(this.t);
        s.pos = { x: mix(this.from.pos.x, seat.pos.x, e), z: mix(this.from.pos.z, seat.pos.z, e) };
        s.yaw = this.from.yaw + wrap(seat.yaw - this.from.yaw) * e;
        s.sit = e;
      }
    } else if (s.phase === "standing") {
      const seat = this.seat!;
      this.t += dt / STAND_TIME;
      if (this.t >= 1) {
        s.pos = { ...seat.approach };
        s.sit = 0;
        s.phase = "free";
        s.seatId = null;
        this.seat = null;
        events.push({ type: "stood", seatId: seat.id });
      } else {
        const e = smooth(this.t);
        s.pos = { x: mix(seat.pos.x, seat.approach.x, e), z: mix(seat.pos.z, seat.approach.z, e) };
        s.sit = 1 - e;
      }
    }
    return events;
  }
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/player/controller.test.ts`
Expected: 10 passed。

- [ ] **Step 5: 提交**

```bash
git add src/player
git commit -m "feat(player): walk, path, sit and stand state machine"
```

---

### Task 5: 相机位姿与相机状态

**Files:**
- Create: `src/camera/math.ts`, `src/camera/rig.ts`
- Test: `src/camera/math.test.ts`, `src/camera/rig.test.ts`

- [ ] **Step 1: 写失败的测试**

`src/camera/math.test.ts`:

```ts
import { describe, expect, test } from "vitest";
import { LAYOUT } from "../layout";
import { buildNav, isFree } from "../nav/nav";
import { CEILING_CLEARANCE, clampSeatedLook, firstPersonPose, lookDir, thirdPersonPose } from "./math";

const wallNav = buildNav(LAYOUT, { radius: 0.2, wallsOnly: true });

describe("lookDir", () => {
  test("yaw 0 looks at +z, yaw 90° looks at +x, pitch 90° looks up", () => {
    expect(lookDir(0, 0).z).toBeCloseTo(1);
    expect(lookDir(Math.PI / 2, 0).x).toBeCloseTo(1);
    expect(lookDir(0, Math.PI / 2).y).toBeCloseTo(1);
  });
});

describe("thirdPersonPose", () => {
  test("sits behind and above the focus at full distance in open space", () => {
    const focus = { x: 7, y: 1.1, z: 7 };
    const p = thirdPersonPose(focus, 0, -0.35, 3.6, wallNav);
    expect(p.dist).toBeCloseTo(3.6);
    expect(p.pos.z).toBeCloseTo(7 - Math.cos(0.35) * 3.6);
    expect(p.pos.y).toBeCloseTo(1.1 + Math.sin(0.35) * 3.6);
    expect(p.target).toEqual(focus);
  });

  test("pulls in front of a wall instead of going through it", () => {
    const p = thirdPersonPose({ x: 1.2, y: 1.1, z: 5 }, Math.PI / 2, -0.35, 3.6, wallNav);
    expect(p.dist).toBeLessThan(1.2);
    expect(p.pos.x).toBeGreaterThan(0.3);
    expect(isFree(wallNav, p.pos.x, p.pos.z)).toBe(true);
  });

  test("stays under the ceiling", () => {
    const p = thirdPersonPose({ x: 7, y: 1.1, z: 5 }, 0, -1.1, 5, wallNav);
    expect(p.pos.y).toBeLessThanOrEqual(CEILING_CLEARANCE + 1e-9);
    expect(p.dist).toBeCloseTo((CEILING_CLEARANCE - 1.1) / Math.sin(1.1));
  });

  test("never gets closer than 0.3 m", () => {
    const p = thirdPersonPose({ x: 0.4, y: 1.1, z: 5 }, Math.PI / 2, -0.35, 3.6, wallNav);
    expect(p.dist).toBeCloseTo(0.3);
  });
});

test("firstPersonPose looks one metre ahead of the eye", () => {
  const p = firstPersonPose({ x: 1, y: 1.25, z: 2 }, Math.PI / 2, 0);
  expect(p.pos).toEqual({ x: 1, y: 1.25, z: 2 });
  expect(p.target.x).toBeCloseTo(2);
  expect(p.target.z).toBeCloseTo(2);
});

describe("clampSeatedLook", () => {
  test("limits yaw and pitch around the seat direction", () => {
    expect(clampSeatedLook(3, 1.0, 0)).toEqual({ yaw: 1.75, pitch: 0.6 });
    expect(clampSeatedLook(-3, -2, 0)).toEqual({ yaw: -1.75, pitch: -0.9 });
  });

  test("handles wrap-around at ±180°", () => {
    const r = clampSeatedLook(-Math.PI + 0.2, 0, Math.PI);
    expect(r.yaw).toBeCloseTo(Math.PI + 0.2);
  });
});
```

`src/camera/rig.test.ts`:

```ts
import { describe, expect, test } from "vitest";
import { LAYOUT } from "../layout";
import { buildNav } from "../nav/nav";
import { thirdPersonPose } from "./math";
import { CameraRig } from "./rig";

const wallNav = buildNav(LAYOUT, { radius: 0.2, wallsOnly: true });
const player = { pos: { x: 7, z: 7 }, eyeY: 1.25 };

describe("CameraRig", () => {
  test("starts in third person; toggle flips the mode and resets pitch", () => {
    const rig = new CameraRig();
    expect(rig.mode).toBe("third");
    expect(rig.toggle()).toBe("first");
    expect(rig.pitch).toBeCloseTo(-0.1);
    expect(rig.toggle()).toBe("third");
    expect(rig.pitch).toBeCloseTo(-0.35);
  });

  test("third person: dragging right orbits so the view turns right (yaw decreases)", () => {
    const rig = new CameraRig();
    rig.drag(100, 0);
    expect(rig.yaw).toBeCloseTo(-0.5);
    rig.drag(0, 100);
    expect(rig.pitch).toBeCloseTo(-0.85);
    rig.drag(0, 10000);
    expect(rig.pitch).toBeCloseTo(-1.1);
    rig.drag(0, -10000);
    expect(rig.pitch).toBeCloseTo(-0.05);
  });

  test("first person: dragging grabs the world (yaw increases, drag down looks up)", () => {
    const rig = new CameraRig();
    rig.toggle();
    rig.drag(100, 0);
    expect(rig.yaw).toBeCloseTo(0.5);
    rig.drag(0, 100);
    expect(rig.pitch).toBeCloseTo(0.4);
  });

  test("zoom is clamped", () => {
    const rig = new CameraRig();
    rig.zoom(100000);
    expect(rig.dist).toBe(5);
    rig.zoom(-100000);
    expect(rig.dist).toBe(1.6);
  });

  test("entering a seat forces first person facing the seat and limits the look", () => {
    const rig = new CameraRig();
    rig.enterSeat(Math.PI);
    expect(rig.mode).toBe("first");
    expect(rig.yaw).toBe(Math.PI);
    rig.drag(500, 0);
    expect(rig.yaw).toBeCloseTo(Math.PI + 1.75);
    rig.leaveSeat();
    expect(rig.mode).toBe("third");
    expect(rig.pitch).toBeCloseTo(-0.35);
  });

  test("the first update snaps; later updates ease towards the target", () => {
    const rig = new CameraRig();
    const target = thirdPersonPose({ x: 7, y: 1.1, z: 7 }, rig.yaw, rig.pitch, rig.dist, wallNav);
    const first = rig.update(1 / 60, player, wallNav);
    expect(first.pose.pos.x).toBeCloseTo(target.pos.x);
    expect(first.pose.pos.z).toBeCloseTo(target.pos.z);
    expect(first.hideAvatar).toBe(false);

    rig.toggle();
    const mid = rig.update(1 / 60, player, wallNav);
    expect(mid.hideAvatar).toBe(false); // 还在过渡途中
    let last = mid;
    for (let i = 0; i < 180; i++) last = rig.update(1 / 60, player, wallNav);
    expect(last.pose.pos.x).toBeCloseTo(7, 2);
    expect(last.pose.pos.y).toBeCloseTo(1.25, 2);
    expect(last.pose.pos.z).toBeCloseTo(7, 2);
    expect(last.hideAvatar).toBe(true);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/camera`
Expected: FAIL，报找不到模块 `./math` 和 `./rig`。

- [ ] **Step 3: 写实现**

`src/camera/math.ts`:

```ts
import { type Vec2 } from "../layout";
import { isFree, type Nav } from "../nav/nav";

export type V3 = { x: number; y: number; z: number };
export type Pose = { pos: V3; target: V3 };

export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const distance = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** 视线方向。yaw = 0 看向 +z；pitch 向上为正。 */
export function lookDir(yaw: number, pitch: number): V3 {
  const c = Math.cos(pitch);
  return { x: Math.sin(yaw) * c, y: Math.sin(pitch), z: Math.cos(yaw) * c };
}

/** 从 from 沿水平方向 dir 走多远会撞到全高墙（上限 max）。 */
export function clearDistance(wallNav: Nav, from: Vec2, dir: Vec2, max: number): number {
  const step = 0.05;
  for (let d = step; d <= max; d += step) {
    if (!isFree(wallNav, from.x + dir.x * d, from.z + dir.z * d)) return d - step;
  }
  return max;
}

/** 相机最高只能到这个高度（层高 3.6，留出余量）。 */
export const CEILING_CLEARANCE = 3.2;

/** 第三人称：相机在 focus 的视线反方向上，遇墙前推、不穿天花板，最近 0.3 m。 */
export function thirdPersonPose(focus: V3, yaw: number, pitch: number, dist: number, wallNav: Nav): Pose & { dist: number } {
  const d = lookDir(yaw, pitch);
  const h = Math.hypot(d.x, d.z);
  let actual = dist;
  if (h > 1e-4) {
    const reach = dist * h;
    const clear = clearDistance(wallNav, { x: focus.x, z: focus.z }, { x: -d.x / h, z: -d.z / h }, reach);
    if (clear < reach) actual = Math.max(0, clear - 0.1) / h;
  }
  if (d.y < -1e-4) actual = Math.min(actual, (CEILING_CLEARANCE - focus.y) / -d.y);
  actual = Math.max(0.3, actual);
  return {
    pos: { x: focus.x - d.x * actual, y: focus.y - d.y * actual, z: focus.z - d.z * actual },
    target: focus,
    dist: actual,
  };
}

export function firstPersonPose(eye: V3, yaw: number, pitch: number): Pose {
  const d = lookDir(yaw, pitch);
  return { pos: eye, target: { x: eye.x + d.x, y: eye.y + d.y, z: eye.z + d.z } };
}

export const SEATED_YAW_RANGE = 1.75;
export const SEATED_PITCH_MIN = -0.9;
export const SEATED_PITCH_MAX = 0.6;

/** 入座时视线只能在座位朝向左右约 100°、上下有限的范围内。 */
export function clampSeatedLook(yaw: number, pitch: number, seatYaw: number): { yaw: number; pitch: number } {
  const off = clamp(wrapAngle(yaw - seatYaw), -SEATED_YAW_RANGE, SEATED_YAW_RANGE);
  return { yaw: seatYaw + off, pitch: clamp(pitch, SEATED_PITCH_MIN, SEATED_PITCH_MAX) };
}

const mix3 = (a: V3, b: V3, k: number): V3 => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k });

export function mixPose(a: Pose, b: Pose, k: number): Pose {
  return { pos: mix3(a.pos, b.pos, k), target: mix3(a.target, b.target, k) };
}
```

`src/camera/rig.ts`:

```ts
import { type Vec2 } from "../layout";
import { type Nav } from "../nav/nav";
import { clamp, clampSeatedLook, distance, firstPersonPose, mixPose, thirdPersonPose, type Pose } from "./math";

export type CamMode = "third" | "first";

const DRAG = 0.005; // 弧度 / 像素
const THIRD_PITCH: [number, number] = [-1.1, -0.05];
const FIRST_PITCH: [number, number] = [-1.2, 1.2];
const DIST: [number, number] = [1.6, 5];
const THIRD_DEFAULT_PITCH = -0.35;
const FIRST_DEFAULT_PITCH = -0.1;
const SEATED_DEFAULT_PITCH = -0.12;
const FOLLOW_RATE = 9; // 越大过渡越快；9 约等于 0.5 秒到位
const HIDE_AVATAR_WITHIN = 0.9;

export class CameraRig {
  mode: CamMode = "third";
  yaw = 0;
  pitch = THIRD_DEFAULT_PITCH;
  dist = 3.6;
  private seatYaw: number | null = null;
  private current: Pose | null = null;

  toggle(): CamMode {
    this.mode = this.mode === "third" ? "first" : "third";
    this.pitch = this.mode === "third" ? THIRD_DEFAULT_PITCH : FIRST_DEFAULT_PITCH;
    return this.mode;
  }

  /** dx, dy 是指针位移（像素）。第三人称是"绕着角色转"，第一人称是"抓着画面拖"。 */
  drag(dx: number, dy: number): void {
    if (this.mode === "third") {
      this.yaw -= dx * DRAG;
      this.pitch = clamp(this.pitch - dy * DRAG, ...THIRD_PITCH);
      return;
    }
    this.yaw += dx * DRAG;
    this.pitch = clamp(this.pitch + dy * DRAG, ...FIRST_PITCH);
    if (this.seatYaw !== null) {
      const c = clampSeatedLook(this.yaw, this.pitch, this.seatYaw);
      this.yaw = c.yaw;
      this.pitch = c.pitch;
    }
  }

  /** delta 是滚轮像素量，正数拉远。 */
  zoom(delta: number): void {
    this.dist = clamp(this.dist * (1 + delta * 0.001), ...DIST);
  }

  enterSeat(seatYaw: number): void {
    this.seatYaw = seatYaw;
    this.mode = "first";
    this.yaw = seatYaw;
    this.pitch = SEATED_DEFAULT_PITCH;
  }

  leaveSeat(): void {
    this.seatYaw = null;
    this.mode = "third";
    this.pitch = THIRD_DEFAULT_PITCH;
  }

  /** 下一次 update 直接跳到目标位姿，不做过渡。 */
  snap(): void {
    this.current = null;
  }

  update(dt: number, player: { pos: Vec2; eyeY: number }, wallNav: Nav): { pose: Pose; hideAvatar: boolean } {
    const eye = { x: player.pos.x, y: player.eyeY, z: player.pos.z };
    const target: Pose =
      this.mode === "first"
        ? firstPersonPose(eye, this.yaw, this.pitch)
        : thirdPersonPose({ x: eye.x, y: eye.y - 0.15, z: eye.z }, this.yaw, this.pitch, this.dist, wallNav);
    const k = this.current ? 1 - Math.exp(-dt * FOLLOW_RATE) : 1;
    this.current = mixPose(this.current ?? target, target, k);
    return { pose: this.current, hideAvatar: distance(this.current.pos, eye) < HIDE_AVATAR_WITHIN };
  }
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/camera`
Expected: 8 + 6 = 14 passed。

- [ ] **Step 5: 提交**

```bash
git add src/camera
git commit -m "feat(camera): pose math with wall and ceiling avoidance, rig with third/first/seated modes"
```

---

### Task 6: 输入 `input.ts`

**Files:**
- Create: `src/input/input.ts`
- Test: `src/input/input.test.ts`

- [ ] **Step 1: 写失败的测试**

`src/input/input.test.ts`:

```ts
import { describe, expect, test, vi } from "vitest";
import { Input } from "./input";

const fire = (target: EventTarget, type: string, props: Record<string, unknown> = {}) => {
  const e = Object.assign(new Event(type, { cancelable: true }), props);
  target.dispatchEvent(e);
  return e;
};

function setup(typing = false) {
  const win = new EventTarget();
  const el = new EventTarget();
  const input = new Input(win, el, () => typing);
  return { win, el, input };
}

describe("keyboard", () => {
  test("WASD and arrow keys form an axis; opposite keys cancel", () => {
    const { win, input } = setup();
    fire(win, "keydown", { code: "KeyW" });
    fire(win, "keydown", { code: "ArrowRight" });
    expect(input.axis()).toEqual({ x: 1, z: 1 });
    fire(win, "keydown", { code: "KeyA" });
    expect(input.axis()).toEqual({ x: 0, z: 1 });
    fire(win, "keyup", { code: "KeyW" });
    expect(input.axis()).toEqual({ x: 0, z: 0 });
  });

  test("losing focus releases every key", () => {
    const { win, input } = setup();
    fire(win, "keydown", { code: "KeyS" });
    fire(win, "blur");
    expect(input.axis()).toEqual({ x: 0, z: 0 });
  });

  test("onKey fires once per press and ignores repeats and modifier chords", () => {
    const { win, input } = setup();
    const onKey = vi.fn();
    input.onKey = onKey;
    fire(win, "keydown", { code: "KeyV" });
    fire(win, "keydown", { code: "KeyV", repeat: true });
    fire(win, "keydown", { code: "KeyR", ctrlKey: true });
    expect(onKey.mock.calls).toEqual([["KeyV"]]);
  });

  test("keys are ignored while typing in a text field", () => {
    const { win, input } = setup(true);
    const onKey = vi.fn();
    input.onKey = onKey;
    fire(win, "keydown", { code: "KeyW" });
    expect(input.axis()).toEqual({ x: 0, z: 0 });
    expect(onKey).not.toHaveBeenCalled();
  });
});

describe("pointer", () => {
  test("a press and release without moving is a click", () => {
    const { win, el, input } = setup();
    const onClick = vi.fn();
    const onDrag = vi.fn();
    input.onClick = onClick;
    input.onDrag = onDrag;
    fire(el, "pointerdown", { button: 0, clientX: 100, clientY: 100 });
    fire(win, "pointermove", { clientX: 102, clientY: 101 });
    fire(win, "pointerup", { button: 0, clientX: 102, clientY: 101 });
    expect(onClick.mock.calls).toEqual([[102, 101]]);
    expect(onDrag).not.toHaveBeenCalled();
  });

  test("moving past the threshold is a drag and suppresses the click", () => {
    const { win, el, input } = setup();
    const onClick = vi.fn();
    const onDrag = vi.fn();
    input.onClick = onClick;
    input.onDrag = onDrag;
    fire(el, "pointerdown", { button: 0, clientX: 100, clientY: 100 });
    fire(win, "pointermove", { clientX: 120, clientY: 100 });
    fire(win, "pointermove", { clientX: 125, clientY: 103 });
    fire(win, "pointerup", { button: 0, clientX: 125, clientY: 103 });
    expect(onDrag.mock.calls).toEqual([[20, 0], [5, 3]]);
    expect(onClick).not.toHaveBeenCalled();
  });

  test("other mouse buttons do nothing", () => {
    const { win, el, input } = setup();
    const onClick = vi.fn();
    input.onClick = onClick;
    fire(el, "pointerdown", { button: 2, clientX: 1, clientY: 1 });
    fire(win, "pointerup", { button: 2, clientX: 1, clientY: 1 });
    expect(onClick).not.toHaveBeenCalled();
  });

  test("moving with no button down reports hover", () => {
    const { win, input } = setup();
    const onHover = vi.fn();
    input.onHover = onHover;
    fire(win, "pointermove", { clientX: 7, clientY: 9 });
    expect(onHover.mock.calls).toEqual([[7, 9]]);
  });

  test("wheel is normalised to pixels and the page does not scroll", () => {
    const { el, input } = setup();
    const onWheel = vi.fn();
    input.onWheel = onWheel;
    const e = fire(el, "wheel", { deltaY: 3, deltaMode: 1 });
    fire(el, "wheel", { deltaY: 120, deltaMode: 0 });
    expect(onWheel.mock.calls).toEqual([[48], [120]]);
    expect(e.defaultPrevented).toBe(true);
  });
});

test("dispose removes every listener", () => {
  const { win, el, input } = setup();
  const onClick = vi.fn();
  input.onClick = onClick;
  input.dispose();
  fire(win, "keydown", { code: "KeyW" });
  fire(el, "pointerdown", { button: 0, clientX: 1, clientY: 1 });
  fire(win, "pointerup", { button: 0, clientX: 1, clientY: 1 });
  expect(input.axis()).toEqual({ x: 0, z: 0 });
  expect(onClick).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/input`
Expected: FAIL，报找不到模块 `./input`。

- [ ] **Step 3: 写实现**

`src/input/input.ts`:

```ts
export type Axis = { x: number; z: number };

const DRAG_THRESHOLD = 5; // 像素；小于它算点击
type AnyEvent = Event & Record<string, any>;

function typingInTextField(): boolean {
  const el = typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null);
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

export class Input {
  onClick: ((clientX: number, clientY: number) => void) | null = null;
  onDrag: ((dx: number, dy: number) => void) | null = null;
  onHover: ((clientX: number, clientY: number) => void) | null = null;
  onWheel: ((deltaPixels: number) => void) | null = null;
  onKey: ((code: string) => void) | null = null;

  private readonly keys = new Set<string>();
  private pointer: { x: number; y: number; dragging: boolean } | null = null;
  private readonly cleanup: Array<() => void> = [];

  /** win 收键盘和指针移动 / 抬起；el（画布）收按下和滚轮。 */
  constructor(win: EventTarget, el: EventTarget, isTyping: () => boolean = typingInTextField) {
    const on = (target: EventTarget, type: string, fn: (e: AnyEvent) => void, opts?: AddEventListenerOptions) => {
      const handler = fn as EventListener;
      target.addEventListener(type, handler, opts);
      this.cleanup.push(() => target.removeEventListener(type, handler, opts));
    };

    on(win, "keydown", (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping()) return;
      this.keys.add(e.code);
      this.onKey?.(e.code);
    });
    on(win, "keyup", (e) => this.keys.delete(e.code));
    on(win, "blur", () => {
      this.keys.clear();
      this.pointer = null;
    });

    on(el, "pointerdown", (e) => {
      if (e.button !== 0) return;
      this.pointer = { x: e.clientX, y: e.clientY, dragging: false };
    });
    on(win, "pointermove", (e) => {
      const p = this.pointer;
      if (!p) {
        this.onHover?.(e.clientX, e.clientY);
        return;
      }
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      if (!p.dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      p.dragging = true;
      p.x = e.clientX;
      p.y = e.clientY;
      this.onDrag?.(dx, dy);
    });
    on(win, "pointerup", (e) => {
      const p = this.pointer;
      this.pointer = null;
      if (p && !p.dragging && e.button === 0) this.onClick?.(e.clientX, e.clientY);
    });
    on(win, "pointercancel", () => {
      this.pointer = null;
    });
    on(
      el,
      "wheel",
      (e) => {
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
        this.onWheel?.(e.deltaY * unit);
      },
      { passive: false },
    );
  }

  /** x：右为正；z：前为正。 */
  axis(): Axis {
    const has = (...codes: string[]) => codes.some((c) => this.keys.has(c));
    return {
      x: (has("KeyD", "ArrowRight") ? 1 : 0) - (has("KeyA", "ArrowLeft") ? 1 : 0),
      z: (has("KeyW", "ArrowUp") ? 1 : 0) - (has("KeyS", "ArrowDown") ? 1 : 0),
    };
  }

  dispose(): void {
    for (const off of this.cleanup) off();
    this.cleanup.length = 0;
    this.keys.clear();
    this.pointer = null;
  }
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/input`
Expected: 10 passed。

- [ ] **Step 5: 提交**

```bash
git add src/input
git commit -m "feat(input): keyboard axis, click vs drag, hover, wheel"
```

---

### Task 7: 太阳方向与探针摆位

探针的坐标不许手写：它们从布局和太阳方向推出来，并且用单测证明"该晒到的晒得到、该在阴影里的在阴影里"。这样以后改窗户或太阳角度，探针要么跟着走、要么测试变红，不会安静地量到别的东西。

**Files:**
- Create: `src/env/sun.ts`, `src/app/probes.ts`
- Test: `src/env/sun.test.ts`, `src/app/probes.test.ts`

- [ ] **Step 1: 写失败的测试**

`src/env/sun.test.ts`:

```ts
import { expect, test } from "vitest";
import { LAYOUT } from "../layout";
import { sunDir, sunlit } from "./sun";

test("sunDir is a unit vector pointing up, towards the sea and a little east", () => {
  const d = sunDir();
  expect(Math.hypot(d.x, d.y, d.z)).toBeCloseTo(1);
  expect(d.y).toBeGreaterThan(0.5);
  expect(d.z).toBeGreaterThan(d.x);
  expect(d.x).toBeGreaterThan(0);
});

test("the floor behind a south window is sunlit", () => {
  expect(sunlit(LAYOUT, { x: 7.75, y: 0, z: 8.9 })).toBe(true);
});

test("deep in the room, and behind a pier between windows, is in shade", () => {
  expect(sunlit(LAYOUT, { x: 7.5, y: 0, z: 5.0 })).toBe(false);
  expect(sunlit(LAYOUT, { x: 6.2, y: 0, z: 7.6 })).toBe(false);
});

test("the open terrace is sunlit; the low rail does not shade it", () => {
  expect(sunlit(LAYOUT, { x: 18, y: 0, z: 8.5 })).toBe(true);
});
```

`src/app/probes.test.ts`:

```ts
import { describe, expect, test } from "vitest";
import { LAYOUT } from "../layout";
import { sunDir, sunlit } from "../env/sun";
import { refPlacement, sphereProbes } from "./probes";

const ref = refPlacement(LAYOUT);
const L = sunDir();
const dot = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => a.x * b.x + a.y * b.y + a.z * b.z;

describe("refPlacement", () => {
  test("the sphere and all four cube corners stand in a sun patch", () => {
    expect(sunlit(LAYOUT, { ...ref.sphere.center, y: 0 })).toBe(true);
    const h = ref.cube.size / 2;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1])
        expect(sunlit(LAYOUT, { x: ref.cube.center.x + sx * h, y: 0, z: ref.cube.center.z + sz * h })).toBe(true);
  });

  test("floorSun is lit; floorShade and wallShade are not", () => {
    expect(sunlit(LAYOUT, ref.probes.floorSun)).toBe(true);
    expect(sunlit(LAYOUT, ref.probes.floorShade)).toBe(false);
    expect(sunlit(LAYOUT, ref.probes.wallShade)).toBe(false);
  });

  test("cubeShadow would be lit by the building alone, and its sun ray passes through the cube", () => {
    const p = ref.probes.cubeShadow;
    expect(sunlit(LAYOUT, p)).toBe(true);
    const h = ref.cube.size / 2;
    let through = false;
    for (let s = 0; s < 3 && !through; s += 0.02) {
      const q = { x: p.x + L.x * s, y: p.y + L.y * s, z: p.z + L.z * s };
      through =
        Math.abs(q.x - ref.cube.center.x) < h && Math.abs(q.z - ref.cube.center.z) < h && q.y > 0 && q.y < ref.cube.size;
    }
    expect(through).toBe(true);
  });

  test("the reference camera is inside the library", () => {
    const lib = LAYOUT.rooms.find((r) => r.id === "library")!.rect;
    const c = ref.camera.pos;
    expect(c.x > lib.x0 + 0.3 && c.x < lib.x1 - 0.3 && c.z > lib.z0 + 0.3 && c.z < lib.z1 - 0.3).toBe(true);
    expect(c.y).toBeLessThan(3.2);
  });
});

test("sphere probes are on the surface, face the camera, and sit on the lit and dark sides", () => {
  const { sphereLit, sphereDark } = sphereProbes(ref.sphere.center, ref.sphere.radius, ref.camera.pos, L);
  const c = ref.sphere.center;
  const toCam = { x: ref.camera.pos.x - c.x, y: ref.camera.pos.y - c.y, z: ref.camera.pos.z - c.z };
  const camLen = Math.hypot(toCam.x, toCam.y, toCam.z);
  for (const [p, wantLit] of [[sphereLit, true], [sphereDark, false]] as const) {
    const n = { x: (p.x - c.x) / ref.sphere.radius, y: (p.y - c.y) / ref.sphere.radius, z: (p.z - c.z) / ref.sphere.radius };
    expect(Math.hypot(n.x, n.y, n.z)).toBeCloseTo(1);
    expect(dot(n, toCam) / camLen).toBeGreaterThan(0.3); // 朝着相机
    if (wantLit) expect(dot(n, L)).toBeGreaterThan(0.5);
    else expect(dot(n, L)).toBeLessThan(-0.2);
  }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/env src/app`
Expected: FAIL，报找不到模块 `./sun` 和 `./probes`。

- [ ] **Step 3: 写实现**

`src/env/sun.ts`:

```ts
import { DIMS, type Layout } from "../layout";
import { type V3 } from "../camera/math";

/** 方位角从 +z（南，朝海）向 +x（东）量；晴朗上午，太阳在东南偏南。 */
export const SUN = { azimuthDeg: 25, elevationDeg: 42 } as const;

/** 从场景指向太阳的单位向量。 */
export function sunDir(): V3 {
  const az = (SUN.azimuthDeg * Math.PI) / 180;
  const el = (SUN.elevationDeg * Math.PI) / 180;
  return { x: Math.sin(az) * Math.cos(el), y: Math.sin(el), z: Math.cos(az) * Math.cos(el) };
}

function solidAt(layout: Layout, p: V3): boolean {
  const half = DIMS.wallThickness / 2;
  for (const w of layout.walls) {
    const along = w.axis === "x" ? p.x : p.z;
    const across = w.axis === "x" ? p.z : p.x;
    if (Math.abs(across - w.at) > half || along < w.from || along > w.to || p.y > w.height) continue;
    const inOpening = w.openings.some((o) => along > o.from && along < o.to && p.y > o.sill && p.y < o.head);
    if (!inOpening) return true;
  }
  for (const r of layout.rooms) {
    if (r.ceiling === null) continue;
    if (p.y >= r.ceiling && p.y <= r.ceiling + 0.2 && p.x >= r.rect.x0 && p.x <= r.rect.x1 && p.z >= r.rect.z0 && p.z <= r.rect.z1) return true;
  }
  return false;
}

/** 只考虑建筑外壳（墙、门窗、天花板）时，p 点是否被阳光直射。用于摆探针和测试，不用于渲染。 */
export function sunlit(layout: Layout, p: V3): boolean {
  const d = sunDir();
  for (let s = 0.08; ; s += 0.04) {
    const q = { x: p.x + d.x * s, y: p.y + d.y * s, z: p.z + d.z * s };
    if (q.y > 4.2) return true;
    if (solidAt(layout, q)) return false;
  }
}
```

`src/app/probes.ts`:

```ts
import { DIMS, type Layout } from "../layout";
import { type Pose, type V3 } from "../camera/math";
import { SUN } from "../env/sun";

export type RefPlacement = {
  sphere: { center: V3; radius: number };
  cube: { center: V3; size: number };
  camera: Pose;
  probes: { floorSun: V3; floorShade: V3; cubeShadow: V3; wallShade: V3 };
};

/**
 * 灯光参考场景的摆位，全部由布局和太阳方向推出：
 * 球和方块站在南墙第 3 扇窗的光斑里；floorSun 在第 2 扇窗的光斑里（离两件参考物远，不会被挡）；
 * floorShade 在光斑北边的阴影地面；cubeShadow 在方块投到光斑里的影子上；wallShade 在西墙内侧。
 * 相机在参考物的东北上方朝西南看，这样方块不会挡住它自己的影子。
 */
export function refPlacement(layout: Layout): RefPlacement {
  const south = layout.walls.find((w) => w.id === "lib-s")!;
  const west = layout.walls.find((w) => w.id === "lib-w")!;
  const o2 = south.openings[1]!;
  const o3 = south.openings[2]!;
  const tanAz = Math.tan((SUN.azimuthDeg * Math.PI) / 180);
  const z = south.at - 1.7;
  const shift = (south.at - z) * tanAz; // 光斑相对窗洞向西的偏移
  const lo = o3.from - shift;
  const hi = o3.to - shift;

  const sphere = { center: { x: lo + 0.55, y: 0.25, z }, radius: 0.25 };
  const cube = { center: { x: hi - 0.85, y: 0.5, z }, size: 1 };
  return {
    sphere,
    cube,
    camera: {
      pos: { x: cube.center.x + 2.2, y: 2.6, z: z - 2.6 },
      target: { x: lo + 0.6, y: 0.3, z: z - 0.7 },
    },
    probes: {
      floorSun: { x: (o2.from + o2.to) / 2 - shift, y: 0, z },
      floorShade: { x: (o2.from + o2.to) / 2 + 0.2, y: 0, z: south.at - 3.7 },
      cubeShadow: { x: cube.center.x - 1.1 * tanAz, y: 0, z: z - 1.1 },
      wallShade: { x: west.at + DIMS.wallThickness / 2 + 0.005, y: 1.5, z: south.at - 2.0 },
    },
  };
}

const norm = (v: V3): V3 => {
  const l = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / l, y: v.y / l, z: v.z / l };
};

/**
 * 球面上的亮面与暗面探针。两个点都必须"在表面上"且"朝着相机"：
 * 亮面取光方向与相机方向的角平分线；暗面取明暗交界线上朝相机的那一点，再往背光方向偏一点。
 * （不能用 球心 - 光方向：那个点在球的背面，投影到屏幕上落在被照亮的正面。）
 */
export function sphereProbes(center: V3, radius: number, cameraPos: V3, toSun: V3): { sphereLit: V3; sphereDark: V3 } {
  const C = norm({ x: cameraPos.x - center.x, y: cameraPos.y - center.y, z: cameraPos.z - center.z });
  const L = norm(toSun);
  const cd = C.x * L.x + C.y * L.y + C.z * L.z;
  const lit = norm({ x: L.x + C.x, y: L.y + C.y, z: L.z + C.z });
  const perp = norm({ x: C.x - L.x * cd, y: C.y - L.y * cd, z: C.z - L.z * cd });
  const dark = norm({ x: perp.x - L.x * 0.35, y: perp.y - L.y * 0.35, z: perp.z - L.z * 0.35 });
  const at = (n: V3): V3 => ({ x: center.x + n.x * radius, y: center.y + n.y * radius, z: center.z + n.z * radius });
  return { sphereLit: at(lit), sphereDark: at(dark) };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/env src/app`
Expected: 4 + 5 = 9 passed。

- [ ] **Step 5: 提交**

```bash
git add src/env src/app/probes.ts src/app/probes.test.ts
git commit -m "feat(env): sun direction, shell sunlight test, layout-derived lighting probes"
```

---

### Task 8: 环境层（色板、卡通材质、渲染器、灯、背景）

这一层需要 WebGL，没有单元测试；本任务用类型检查验收，画面在 Task 10 之后由截图和灯光门验收。**灯只在这一层创建，其他目录不得出现 `Light`。**

**Files:**
- Create: `src/env/palette.ts`, `src/env/toon.ts`, `src/env/renderer.ts`, `src/env/lights.ts`, `src/env/backdrop.ts`

- [ ] **Step 1: 写色板和卡通材质**

`src/env/palette.ts`:

```ts
/** 全项目的颜色都从这里取。渲染器不做 tone mapping，所以这些值就是最终落到屏幕上的"基准色"。 */
export const PALETTE = {
  sky: 0xbfe6f5,
  sea: 0x4fb7c9,
  sand: 0xf1dfb8,
  wall: 0xfaf3e3,
  ceiling: 0xfffaf0,
  floor: 0xd9a766,
  deck: 0xcfa77a,
  outline: 0x4a3426,
  refGrey: 0x808080,
  /** 占位物专用：故意选一个不属于最终色板的淡紫色，一眼看得出是临时的。 */
  placeholder: 0xc9b8e8,
  placeholderAvatar: 0xa794d6,
} as const;
```

`src/env/toon.ts`:

```ts
import * as THREE from "three";

let ramp: THREE.DataTexture | null = null;

/**
 * 两级渐变贴图：背光 = 0，受光 = 1。只有两级——
 * 第三级会在阴影边缘的每一个半影像素上渲染出来，变成到处都是的"中间色带"。
 */
export function twoStepRamp(): THREE.DataTexture {
  if (!ramp) {
    ramp = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]), 2, 1, THREE.RGBAFormat);
    ramp.minFilter = THREE.NearestFilter;
    ramp.magFilter = THREE.NearestFilter;
    ramp.generateMipmaps = false;
    ramp.needsUpdate = true;
  }
  return ramp;
}

const cache = new Map<number, THREE.MeshToonMaterial>();

/** 按颜色缓存的两级卡通材质。相同颜色共用一个材质实例。 */
export function toonMaterial(color: number): THREE.MeshToonMaterial {
  let m = cache.get(color);
  if (!m) {
    m = new THREE.MeshToonMaterial({ color, gradientMap: twoStepRamp() });
    cache.set(color, m);
  }
  return m;
}
```

- [ ] **Step 2: 写渲染器和灯**

`src/env/renderer.ts`:

```ts
import * as THREE from "three";

export function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  // 平涂卡通风：颜色来自色板，必须原样到达屏幕，所以不做 tone mapping。
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // 场景静态：阴影贴图只在需要时手动更新一次（renderer.shadowMap.needsUpdate = true）。
  renderer.shadowMap.autoUpdate = false;
  // 手动 reset，这样 renderer.info 报的是完整一帧的数字。
  renderer.info.autoReset = false;
  return renderer;
}
```

`src/env/lights.ts`:

```ts
import * as THREE from "three";
import { sunDir } from "./sun";

/**
 * 灯光强度。three r155+ 的漫反射会除以 π：强度 1.0 的平行光打在白色表面上只有约 0.32 的线性亮度。
 * 这里是起始值，最终值由灯光门（npm run gate）确定；改动后必须重跑灯光门。
 *   sun  —— 太阳，唯一投影的灯，负责窗格光斑
 *   hemi —— 天光 + 地面反光，负责室内整体亮度
 *   fill —— 从西北上方来的无影补光，模拟房间内的反弹光，让背阴处仍有形体
 */
export const LIGHT = { sun: 1.9, hemi: 1.3, fill: 0.57 };
export type LightName = keyof typeof LIGHT;

export type Lights = {
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  fill: THREE.DirectionalLight;
  /** 把某盏灯设为它基准强度的 k 倍（测量用，k = 0 即关掉）。 */
  scale(name: LightName, k: number): void;
};

/** bounds：阴影相机要覆盖的范围（建筑中心和半边长，单位米）。 */
export function createLights(scene: THREE.Scene, bounds: { cx: number; cz: number; half: number }): Lights {
  const d = sunDir();
  const sun = new THREE.DirectionalLight(0xfff1d6, LIGHT.sun);
  sun.name = "sun";
  sun.position.set(bounds.cx + d.x * 40, d.y * 40, bounds.cz + d.z * 40);
  sun.target.position.set(bounds.cx, 0, bounds.cz);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const cam = sun.shadow.camera;
  cam.left = -bounds.half;
  cam.right = bounds.half;
  cam.top = bounds.half;
  cam.bottom = -bounds.half;
  cam.near = 1;
  cam.far = 90;
  cam.updateProjectionMatrix();
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;

  const hemi = new THREE.HemisphereLight(0xfdf6e8, 0xf3e6cf, LIGHT.hemi);
  hemi.name = "hemi";

  const fill = new THREE.DirectionalLight(0xfff4e0, LIGHT.fill);
  fill.name = "fill";
  fill.position.set(bounds.cx - 20, 30, bounds.cz - 20);
  fill.target.position.set(bounds.cx, 0, bounds.cz);

  scene.add(sun, sun.target, hemi, fill, fill.target);
  const byName = { sun, hemi, fill };
  return {
    sun,
    hemi,
    fill,
    scale(name, k) {
      byName[name].intensity = LIGHT[name] * k;
    },
  };
}
```

- [ ] **Step 3: 写背景占位**

`src/env/backdrop.ts`:

```ts
import * as THREE from "three";
import { PALETTE } from "./palette";

/** M1 的窗外占位：纯色天空、一片沙、一片海。M2 换成 shader 海和真正的沙滩。 */
export function createBackdrop(scene: THREE.Scene): void {
  scene.background = new THREE.Color(PALETTE.sky);
  const flat = (name: string, color: number, w: number, d: number, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color }));
    mesh.name = name;
    mesh.position.set(x, y, z);
    scene.add(mesh);
  };
  flat("backdrop-sand", PALETTE.sand, 300, 80, 11.5, -0.03, 5); // z 从 -35 到 45
  flat("backdrop-sea", PALETTE.sea, 600, 400, 11.5, -0.02, 232); // z 从 32 到 432
}
```

- [ ] **Step 4: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无错误。若 `THREE.PCFShadowMap` 或某个属性在 r187 里改名，按 `node_modules/three/src/constants.js` 和对应类的实际定义修正。

- [ ] **Step 5: 提交**

```bash
git add src/env
git commit -m "feat(env): palette, two-step toon material, renderer, lights and placeholder backdrop"
```

---

### Task 9: 内容层（外壳、占位家具、拾取、参考场景、占位小人）

**Files:**
- Create: `src/world/shell.ts`, `src/world/graybox.ts`, `src/world/picking.ts`, `src/world/refscene.ts`, `src/avatar/placeholder.ts`
- Test: `src/world/world.test.ts`

- [ ] **Step 1: 写失败的测试**

`src/world/world.test.ts`（three.js 的几何和射线不需要 WebGL，可以在 node 里跑）:

```ts
import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { LAYOUT } from "../layout";
import { buildGraybox, buildSeatProxies } from "./graybox";
import { Picker } from "./picking";
import { buildShell, wallBoxes } from "./shell";

const wall = (id: string) => LAYOUT.walls.find((w) => w.id === id)!;

describe("wallBoxes", () => {
  test("a solid wall is one box of full height and thickness", () => {
    expect(wallBoxes(wall("lib-n"))).toEqual([{ min: [0, 0, -0.1], max: [14, 3.6, 0.1] }]);
  });

  test("a wall along z swaps the axes", () => {
    expect(wallBoxes(wall("rail-e"))).toEqual([{ min: [22.9, 0, 6.5], max: [23.1, 1.0, 10] }]);
  });

  test("windows leave a sill box and a lintel box; no box enters an opening", () => {
    const w = wall("lib-s");
    const boxes = wallBoxes(w);
    expect(boxes).toHaveLength(5 + 4 + 4); // 5 段实墙 + 4 个窗台 + 4 个窗楣
    for (const o of w.openings)
      for (const b of boxes) {
        const overlapsAlong = b.min[0] < o.to - 1e-6 && b.max[0] > o.from + 1e-6;
        const overlapsHeight = b.min[1] < o.head - 1e-6 && b.max[1] > o.sill + 1e-6;
        expect(overlapsAlong && overlapsHeight).toBe(false);
      }
  });

  test("a door has a lintel but no sill", () => {
    const boxes = wallBoxes(wall("mid"));
    const overDoor = boxes.filter((b) => b.min[2] === 3.5 && b.max[2] === 5.9);
    expect(overDoor).toEqual([{ min: [13.9, 2.4, 3.5], max: [14.1, 3.6, 5.9] }]);
  });
});

describe("buildShell", () => {
  test("every floor faces up", () => {
    const shell = buildShell(LAYOUT);
    expect(shell.floors).toHaveLength(3);
    for (const f of shell.floors) {
      const n = f.geometry.getAttribute("normal");
      for (let i = 0; i < n.count; i++) expect(n.getY(i)).toBeGreaterThan(0.9);
    }
  });
});

describe("Picker", () => {
  const shell = buildShell(LAYOUT);
  const graybox = buildGraybox(LAYOUT);
  const proxies = buildSeatProxies(LAYOUT);
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 100);
  const picker = new Picker(camera, shell.floors, [shell.walls, shell.ceilings, graybox], proxies.children);

  const look = (from: [number, number, number], to: [number, number, number], up: [number, number, number] = [0, 1, 0]) => {
    camera.up.set(...up);
    camera.position.set(...from);
    camera.lookAt(...to);
    camera.updateMatrixWorld(true);
    return picker.pick(0, 0);
  };

  test("looking down at a chair picks its seat", () => {
    expect(look([1.6, 3, 8.85], [1.6, 0, 8.85], [0, 0, -1])).toEqual({ kind: "seat", seatId: "win-1" });
  });

  test("looking down at open floor picks the floor point", () => {
    const p = look([1.2, 3, 6.5], [1.2, 0, 6.5], [0, 0, -1]);
    expect(p?.kind).toBe("floor");
    if (p?.kind === "floor") {
      expect(p.point.x).toBeCloseTo(1.2);
      expect(p.point.z).toBeCloseTo(6.5);
    }
  });

  test("a wall or a table top picks nothing", () => {
    expect(look([3, 1.5, 6.8], [0, 1.5, 6.8])).toBeNull();
    expect(look([4.6, 3, 5.0], [4.6, 0, 5.0], [0, 0, -1])).toBeNull();
  });

  test("a seat hidden behind a wall is not picked", () => {
    // 从休息室隔着中墙的实心段（门洞南侧）看向自习室长桌 B 的座位
    expect(look([15.5, 1.0, 6.0], [10.6, 0.6, 5.95])).toBeNull();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/world`
Expected: FAIL，报找不到模块。

- [ ] **Step 3: 写外壳**

`src/world/shell.ts`:

```ts
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { DIMS, type Layout, type Wall } from "../layout";
import { PALETTE } from "../env/palette";
import { toonMaterial } from "../env/toon";

export type Box = { min: [number, number, number]; max: [number, number, number] };

/** 把一面墙切成若干盒子：开口两侧是整高实墙，窗下是窗台，开口上方是楣。 */
export function wallBoxes(wall: Wall): Box[] {
  const half = DIMS.wallThickness / 2;
  const out: Box[] = [];
  const add = (a: number, b: number, y0: number, y1: number) => {
    if (b - a < 1e-6 || y1 - y0 < 1e-6) return;
    out.push(
      wall.axis === "x"
        ? { min: [a, y0, wall.at - half], max: [b, y1, wall.at + half] }
        : { min: [wall.at - half, y0, a], max: [wall.at + half, y1, b] },
    );
  };
  let cursor = wall.from;
  for (const o of wall.openings) {
    add(cursor, o.from, 0, wall.height);
    add(o.from, o.to, 0, o.sill);
    add(o.from, o.to, o.head, wall.height);
    cursor = o.to;
  }
  add(cursor, wall.to, 0, wall.height);
  return out;
}

export function boxGeometry(b: Box): THREE.BufferGeometry {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  return new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}

export type Shell = { group: THREE.Group; floors: THREE.Mesh[]; walls: THREE.Mesh; ceilings: THREE.Mesh };

export function buildShell(layout: Layout): Shell {
  const group = new THREE.Group();
  group.name = "shell";
  const half = DIMS.wallThickness / 2;

  const walls = new THREE.Mesh(mergeGeometries(layout.walls.flatMap(wallBoxes).map(boxGeometry)), toonMaterial(PALETTE.wall));
  walls.name = "walls";
  // 室内场景：墙和天花板必须投影，阳光才只能从门窗进来，窗格光斑才会出现。
  walls.castShadow = true;
  walls.receiveShadow = true;

  const slabs = layout.rooms
    .filter((r) => r.ceiling !== null)
    .map((r) =>
      boxGeometry({
        min: [r.rect.x0 - half, r.ceiling!, r.rect.z0 - half],
        max: [r.rect.x1 + half, r.ceiling! + 0.2, r.rect.z1 + half],
      }),
    );
  const ceilings = new THREE.Mesh(mergeGeometries(slabs), toonMaterial(PALETTE.ceiling));
  ceilings.name = "ceilings";
  ceilings.castShadow = true;
  ceilings.receiveShadow = true;

  const floors = layout.rooms.map((r) => {
    const w = r.rect.x1 - r.rect.x0;
    const d = r.rect.z1 - r.rect.z0;
    const geo = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(r.rect.x0 + w / 2, 0, r.rect.z0 + d / 2);
    const normal = geo.getAttribute("normal");
    for (let i = 0; i < normal.count; i++) if (normal.getY(i) < 0.9) throw new Error(`floor ${r.id}: normal ${i} is not +y`);
    const mesh = new THREE.Mesh(geo, toonMaterial(r.id === "terrace" ? PALETTE.deck : PALETTE.floor));
    mesh.name = `floor-${r.id}`;
    mesh.receiveShadow = true;
    return mesh;
  });

  group.add(walls, ceilings, ...floors);
  return { group, floors, walls, ceilings };
}
```

- [ ] **Step 4: 写占位家具、拾取代理和悬停圈**

`src/world/graybox.ts`:

```ts
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { type Layout, type Seat } from "../layout";
import { PALETTE } from "../env/palette";
import { toonMaterial } from "../env/toon";
import { boxGeometry } from "./shell";

/** 这些分组的座位是独立的椅子，需要画占位椅；沙发和躺椅的座位在家具本体上，不另画。 */
const CHAIR_GROUPS = new Set(["win", "tblA", "tblB", "read", "stool"]);

function chairGeometries(seat: Seat): THREE.BufferGeometry[] {
  const h = seat.seatHeight;
  // 本地坐标里 +z 是前方：椅背在 -z 一侧。
  const slab = new THREE.BoxGeometry(0.44, 0.06, 0.44).translate(0, h - 0.03, 0);
  const back = new THREE.BoxGeometry(0.44, 0.45, 0.06).translate(0, h + 0.225, -0.22);
  const base = new THREE.BoxGeometry(0.3, h - 0.06, 0.3).translate(0, (h - 0.06) / 2, 0);
  return [slab, back, base].map((g) => g.rotateY(seat.yaw).translate(seat.pos.x, 0, seat.pos.z));
}

/** 所有占位家具合并成一个网格、一次绘制调用。M2 会用 Blender 家具替换它。 */
export function buildGraybox(layout: Layout): THREE.Mesh {
  const geos: THREE.BufferGeometry[] = [];
  for (const o of layout.obstacles) {
    geos.push(boxGeometry({ min: [o.rect.x0, 0, o.rect.z0], max: [o.rect.x1, o.height, o.rect.z1] }));
  }
  for (const s of layout.seats) {
    if (CHAIR_GROUPS.has(s.group)) geos.push(...chairGeometries(s));
    else if (s.group === "bean") geos.push(new THREE.BoxGeometry(0.7, s.seatHeight, 0.7).translate(s.pos.x, s.seatHeight / 2, s.pos.z));
  }
  const mesh = new THREE.Mesh(mergeGeometries(geos), toonMaterial(PALETTE.placeholder));
  mesh.name = "graybox";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * 每个座位一个看不见的拾取盒（比椅子略大，把椅子包在里面）。
 * 这个 Group 不加入场景，只给射线用，所以不产生绘制调用。
 */
export function buildSeatProxies(layout: Layout): THREE.Group {
  const group = new THREE.Group();
  group.name = "seat-proxies";
  const geo = new THREE.BoxGeometry(0.62, 1.25, 0.62);
  const mat = new THREE.MeshBasicMaterial();
  for (const s of layout.seats) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(s.pos.x, 0.625, s.pos.z);
    m.userData.seatId = s.id;
    group.add(m);
  }
  group.updateMatrixWorld(true);
  return group;
}

/** 悬停在可入座的座位上时显示的地面圆环。 */
export function createHoverRing(): THREE.Mesh {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.34, 0.42, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false }),
  );
  ring.name = "hover-ring";
  ring.position.y = 0.02;
  ring.renderOrder = 10;
  ring.visible = false;
  return ring;
}
```

`src/world/picking.ts`:

```ts
import * as THREE from "three";
import { type Vec2 } from "../layout";

export type Pick = { kind: "seat"; seatId: string } | { kind: "floor"; point: Vec2 } | null;

/** 座位拾取盒被家具挡住不超过这么远时仍算点中座位（例如沙发座位在沙发盒子里面）。 */
const SEAT_BEHIND_TOLERANCE = 0.8;

export class Picker {
  private readonly ray = new THREE.Raycaster();
  private readonly targets: THREE.Object3D[];

  /** floors：可以点击行走的地面；blockers：墙、天花板、家具（挡住点击）；proxies：座位拾取盒。 */
  constructor(
    private readonly camera: THREE.Camera,
    private readonly floors: THREE.Object3D[],
    blockers: THREE.Object3D[],
    proxies: THREE.Object3D[],
  ) {
    this.targets = [...floors, ...blockers, ...proxies];
  }

  /** ndcX, ndcY ∈ [-1, 1]，y 向上为正。调用前相机的 matrixWorld 必须是最新的。 */
  pick(ndcX: number, ndcY: number): Pick {
    this.ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hits = this.ray.intersectObjects(this.targets, false);
    const first = hits[0];
    if (!first) return null;
    for (const h of hits) {
      if (h.distance - first.distance > SEAT_BEHIND_TOLERANCE) break;
      const id = h.object.userData.seatId;
      if (typeof id === "string") return { kind: "seat", seatId: id };
    }
    if (this.floors.includes(first.object)) return { kind: "floor", point: { x: first.point.x, z: first.point.z } };
    return null;
  }
}
```

- [ ] **Step 5: 写参考场景和占位小人**

`src/world/refscene.ts`:

```ts
import * as THREE from "three";
import { type RefPlacement } from "../app/probes";
import { PALETTE } from "../env/palette";
import { toonMaterial, twoStepRamp } from "../env/toon";

function checker(): THREE.CanvasTexture {
  const size = 256;
  const cells = 4;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  for (let j = 0; j < cells; j++)
    for (let i = 0; i < cells; i++) {
      ctx.fillStyle = (i + j) % 2 ? "#5a5a5a" : "#f2f2f2";
      ctx.fillRect((i * size) / cells, (j * size) / cells, size / cells, size / cells);
    }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 灯光参考物：0.5 m 中灰球（读形体和明暗）+ 1 m 棋盘格方块（读尺度和投影）。只在 ?ref=1 下出现。 */
export function buildRefScene(ref: RefPlacement): THREE.Group {
  const group = new THREE.Group();
  group.name = "refscene";
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(ref.sphere.radius, 48, 32), toonMaterial(PALETTE.refGrey));
  sphere.name = "ref-sphere";
  sphere.position.set(ref.sphere.center.x, ref.sphere.center.y, ref.sphere.center.z);
  const s = ref.cube.size;
  const cube = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), new THREE.MeshToonMaterial({ map: checker(), gradientMap: twoStepRamp() }));
  cube.name = "ref-cube";
  cube.position.set(ref.cube.center.x, ref.cube.center.y, ref.cube.center.z);
  for (const m of [sphere, cube]) {
    m.castShadow = true;
    m.receiveShadow = true;
  }
  group.add(sphere, cube);
  return group;
}
```

`src/avatar/placeholder.ts`:

```ts
import * as THREE from "three";
import { DIMS, type Vec2 } from "../layout";
import { PALETTE } from "../env/palette";
import { toonMaterial } from "../env/toon";

export type PlaceholderAvatar = {
  group: THREE.Group;
  /** eyeY：当前眼睛高度（站立 1.25，坐下更低）；整个小人随它下沉。 */
  update(state: { pos: Vec2; yaw: number }, eyeY: number, visible: boolean): void;
};

/** M1 的临时小人：胶囊身体 + 球头 + 一个标出正面的小鼻子。M3 换成真正的角色。 */
export function createPlaceholderAvatar(): PlaceholderAvatar {
  const group = new THREE.Group();
  group.name = "avatar";
  const mat = toonMaterial(PALETTE.placeholderAvatar);
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.45, 6, 16), mat);
  body.position.y = 0.425;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 24, 16), mat);
  head.position.y = DIMS.avatarHeight - 0.3;
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.12), toonMaterial(PALETTE.outline));
  nose.position.set(0, DIMS.avatarHeight - 0.3, 0.32);
  group.add(body, head, nose);
  return {
    group,
    update(state, eyeY, visible) {
      group.position.set(state.pos.x, eyeY - DIMS.eyeStand, state.pos.z);
      group.rotation.y = state.yaw;
      group.visible = visible;
    },
  };
}
```

- [ ] **Step 6: 跑测试确认通过**

Run: `npx vitest run src/world`
Expected: 4 + 1 + 4 = 9 passed。

Run: `npx tsc --noEmit`
Expected: 无错误。

- [ ] **Step 7: 提交**

```bash
git add src/world src/avatar
git commit -m "feat(world): layout-driven shell, placeholder furniture, seat picking, reference scene, placeholder avatar"
```

---

### Task 10: 应用装配（store、文案、HUD、机位、主循环、测量钩子）

**Files:**
- Create: `src/app/store.ts`, `src/app/shots.ts`, `src/i18n/strings.ts`, `src/ui/App.tsx`, `src/ui/mount.tsx`, `src/ui/style.css`
- Modify: `src/app/main.ts`（整个替换）
- Test: `src/app/store.test.ts`, `src/app/shots.test.ts`, `src/i18n/strings.test.ts`

- [ ] **Step 1: 写失败的测试**

`src/app/store.test.ts`:

```ts
import { expect, test, vi } from "vitest";
import { createStore } from "./store";

test("set notifies subscribers with a new state object", () => {
  const store = createStore({ a: 1, b: "x" });
  const fn = vi.fn();
  store.subscribe(fn);
  const before = store.get();
  store.set({ a: 2 });
  expect(fn).toHaveBeenCalledTimes(1);
  expect(store.get()).toEqual({ a: 2, b: "x" });
  expect(store.get()).not.toBe(before);
});

test("a set that changes nothing does not notify", () => {
  const store = createStore({ a: 1, b: "x" });
  const fn = vi.fn();
  store.subscribe(fn);
  store.set({ a: 1 });
  expect(fn).not.toHaveBeenCalled();
});

test("unsubscribe stops notifications", () => {
  const store = createStore({ a: 1 });
  const fn = vi.fn();
  const off = store.subscribe(fn);
  off();
  store.set({ a: 2 });
  expect(fn).not.toHaveBeenCalled();
});
```

`src/i18n/strings.test.ts`:

```ts
import { expect, test } from "vitest";
import { STRINGS, detectLang, t } from "./strings";

test("both languages define exactly the same keys, none empty", () => {
  expect(Object.keys(STRINGS.en).sort()).toEqual(Object.keys(STRINGS.zh).sort());
  for (const lang of ["zh", "en"] as const) for (const v of Object.values(STRINGS[lang])) expect(v.length).toBeGreaterThan(0);
});

test("detectLang picks Chinese for zh locales and English otherwise", () => {
  expect(detectLang("zh-CN")).toBe("zh");
  expect(detectLang("ZH-tw")).toBe("zh");
  expect(detectLang("en-US")).toBe("en");
  expect(detectLang("ja")).toBe("en");
  expect(detectLang(undefined)).toBe("en");
});

test("t looks up a string", () => {
  expect(t("en", "stand")).toBe("Stand up");
  expect(t("zh", "stand")).toBe("起身");
});
```

`src/app/shots.test.ts`:

```ts
import { expect, test } from "vitest";
import { DIMS, LAYOUT, seatById } from "../layout";
import { buildNav, isFree } from "../nav/nav";
import { SHOT_NAMES, shotPose } from "./shots";

const wallNav = buildNav(LAYOUT, { radius: 0.2, wallsOnly: true });

test("every shot camera is inside the building, below the ceiling, and looks somewhere else", () => {
  for (const name of SHOT_NAMES) {
    const p = shotPose(name, LAYOUT, wallNav);
    expect(isFree(wallNav, p.pos.x, p.pos.z), name).toBe(true);
    expect(p.pos.y, name).toBeLessThan(3.4);
    expect(p.pos.y, name).toBeGreaterThan(0.5);
    expect(Math.hypot(p.target.x - p.pos.x, p.target.y - p.pos.y, p.target.z - p.pos.z), name).toBeGreaterThan(0.5);
  }
});

test("seated shots sit at the seat's eye point and look where the seat faces", () => {
  const seat = seatById("win-4");
  const p = shotPose("seated-window", LAYOUT, wallNav);
  expect(p.pos).toEqual({ x: seat.pos.x, y: seat.seatHeight + DIMS.eyeSeatOffset, z: seat.pos.z });
  expect(p.target.z).toBeGreaterThan(p.pos.z); // win-4 面朝 +z（海）
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/app src/i18n`
Expected: 新增的三个测试文件 FAIL（找不到模块）；`probes.test.ts` 仍然通过。

- [ ] **Step 3: 写 store、文案、机位**

`src/app/store.ts`:

```ts
import { type CamMode } from "../camera/rig";
import { type Lang } from "../i18n/strings";
import { type Phase } from "../player/controller";

export type Store<T> = {
  get(): T;
  set(patch: Partial<T>): void;
  subscribe(fn: (state: T) => void): () => void;
};

/** 极简可订阅 store。set 的值与现有值全等时不通知，所以可以放心每帧调用。 */
export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const subs = new Set<(state: T) => void>();
  return {
    get: () => state,
    set(patch) {
      let changed = false;
      for (const k of Object.keys(patch) as Array<keyof T>) if (state[k] !== patch[k]) changed = true;
      if (!changed) return;
      state = { ...state, ...patch };
      for (const fn of [...subs]) fn(state);
    },
    subscribe(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
  };
}

export type UiState = { lang: Lang; mode: CamMode; phase: Phase; hover: boolean };
```

`src/i18n/strings.ts`:

```ts
export type Lang = "zh" | "en";

export const STRINGS = {
  zh: {
    hintMove: "WASD 或点击地面移动 · 点击座位入座 · 按住拖拽转动视角",
    hintSit: "点击入座",
    hintSeated: "按住拖拽环顾四周",
    stand: "起身",
    viewFirst: "第一人称",
    viewThird: "第三人称",
  },
  en: {
    hintMove: "WASD or click the floor to move · click a seat to sit · drag to look around",
    hintSit: "Click to sit",
    hintSeated: "Drag to look around",
    stand: "Stand up",
    viewFirst: "First person",
    viewThird: "Third person",
  },
} as const;

export type StringKey = keyof typeof STRINGS.zh;

export const detectLang = (browserLang: string | undefined): Lang => (browserLang?.toLowerCase().startsWith("zh") ? "zh" : "en");

export const t = (lang: Lang, key: StringKey): string => STRINGS[lang][key];
```

`src/app/shots.ts`:

```ts
import { DIMS, seatById, type Layout, type RoomId } from "../layout";
import { firstPersonPose, thirdPersonPose, type Pose } from "../camera/math";
import { type Nav } from "../nav/nav";

/** 固定复审机位。全部由布局推出：布局改了，机位跟着走。（参考场景的机位在 probes.ts 里。） */
export const SHOT_NAMES = [
  "library-overview",
  "seated-window",
  "seated-longtable",
  "reading-corner",
  "lounge-window",
  "terrace",
  "wall",
  "third-person",
] as const;
export type ShotName = (typeof SHOT_NAMES)[number];

export const isShotName = (name: string): name is ShotName => (SHOT_NAMES as readonly string[]).includes(name);

function seated(seatId: string): Pose {
  const s = seatById(seatId);
  return firstPersonPose({ x: s.pos.x, y: s.seatHeight + DIMS.eyeSeatOffset, z: s.pos.z }, s.yaw, -0.08);
}

export function shotPose(name: ShotName, layout: Layout, wallNav: Nav): Pose {
  const room = (id: RoomId) => layout.rooms.find((r) => r.id === id)!.rect;
  switch (name) {
    case "library-overview": {
      const r = room("library");
      return {
        pos: { x: r.x0 + 0.7, y: 2.5, z: r.z0 + 0.8 },
        target: { x: r.x0 + (r.x1 - r.x0) * 0.68, y: 0.6, z: r.z0 + (r.z1 - r.z0) * 0.8 },
      };
    }
    case "seated-window":
      return seated("win-4");
    case "seated-longtable":
      return seated("tblA-n-2");
    case "reading-corner": {
      const seats = layout.seats.filter((s) => s.group === "read");
      const cx = seats.reduce((a, s) => a + s.pos.x, 0) / seats.length;
      const cz = seats.reduce((a, s) => a + s.pos.z, 0) / seats.length;
      return { pos: { x: cx + 2.4, y: 1.6, z: cz + 1.6 }, target: { x: cx, y: 0.6, z: cz } };
    }
    case "lounge-window": {
      const r = room("lounge");
      return { pos: { x: r.x0 + 0.8, y: 1.5, z: r.z0 + 0.8 }, target: { x: r.x0 + (r.x1 - r.x0) * 0.7, y: 0.9, z: r.z1 } };
    }
    case "terrace": {
      const r = room("terrace");
      return { pos: { x: r.x0 + 0.6, y: 1.5, z: r.z0 + 0.5 }, target: { x: r.x1 - 1.5, y: 0.6, z: r.z1 - 0.6 } };
    }
    case "wall": {
      const s = layout.spots.find((p) => p.id === "wall")!;
      return { pos: { x: s.stand.x - 1.6, y: 1.4, z: s.stand.z }, target: { x: s.stand.x + 0.7, y: 1.4, z: s.stand.z } };
    }
    case "third-person": {
      const { pos, yaw } = layout.spawn;
      return thirdPersonPose({ x: pos.x, y: DIMS.eyeStand - 0.15, z: pos.z }, yaw, -0.35, 3.6, wallNav);
    }
  }
}
```

- [ ] **Step 4: 跑这三个测试确认通过**

Run: `npx vitest run src/app src/i18n`
Expected: store 3 + shots 2 + strings 3 + probes 5 = 13 passed。

- [ ] **Step 5: 写 HUD**

`src/ui/style.css`:

```css
html,
body {
  margin: 0;
  height: 100%;
  overflow: hidden;
  background: #bfe6f5;
  font-family: "Nunito", "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
}

#scene {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  display: block;
  touch-action: none;
}

/* UI 层本身不拦截指针，只有按钮拦截，这样拖拽和点击能落到画布上。 */
#ui {
  position: fixed;
  inset: 0;
  pointer-events: none;
}

.hud .btn {
  pointer-events: auto;
  position: absolute;
  border: 0;
  border-radius: 999px;
  padding: 10px 18px;
  font: inherit;
  font-size: 14px;
  color: #4a3426;
  background: rgba(255, 250, 240, 0.92);
  box-shadow: 0 2px 8px rgba(74, 52, 38, 0.18);
  cursor: pointer;
}

.hud .btn:hover {
  background: #fffaf0;
}

.hud .view {
  top: 16px;
  right: 16px;
}

.hud .stand {
  bottom: 64px;
  left: 50%;
  transform: translateX(-50%);
}

.hud .hint {
  position: absolute;
  bottom: 18px;
  left: 50%;
  transform: translateX(-50%);
  padding: 6px 14px;
  border-radius: 999px;
  font-size: 13px;
  color: #4a3426;
  background: rgba(255, 250, 240, 0.8);
  white-space: nowrap;
}
```

`src/ui/App.tsx`:

```tsx
import { useEffect, useState } from "preact/hooks";
import { type Store, type UiState } from "../app/store";
import { t, type StringKey } from "../i18n/strings";

export type UiActions = { onStand(): void; onToggleView(): void };

export function App({ store, actions }: { store: Store<UiState>; actions: UiActions }) {
  const [s, setS] = useState(store.get());
  useEffect(() => store.subscribe(setS), [store]);
  const tr = (key: StringKey) => t(s.lang, key);
  // 点完按钮立刻失焦，否则之后按空格 / 回车会再次触发这个按钮。
  const press = (fn: () => void) => (e: MouseEvent) => {
    (e.currentTarget as HTMLElement).blur();
    fn();
  };
  const hint: StringKey = s.phase === "seated" ? "hintSeated" : s.hover ? "hintSit" : "hintMove";
  return (
    <div class="hud">
      <button class="btn view" data-testid="view" onClick={press(actions.onToggleView)}>
        {tr(s.mode === "third" ? "viewFirst" : "viewThird")} (V)
      </button>
      {s.phase === "seated" && (
        <button class="btn stand" data-testid="stand" onClick={press(actions.onStand)}>
          {tr("stand")}
        </button>
      )}
      <div class="hint" data-testid="hint">
        {tr(hint)}
      </div>
    </div>
  );
}
```

`src/ui/mount.tsx`:

```tsx
import { render } from "preact";
import { type Store, type UiState } from "../app/store";
import { App, type UiActions } from "./App";
import "./style.css";

export function mountUi(root: HTMLElement, store: Store<UiState>, actions: UiActions): void {
  render(<App store={store} actions={actions} />, root);
}
```

- [ ] **Step 6: 写主入口（整个替换 `src/app/main.ts`）**

```ts
import * as THREE from "three";
import { DIMS, LAYOUT, forward, seatById } from "../layout";
import { buildNav } from "../nav/nav";
import { PlayerController, type Phase } from "../player/controller";
import { CameraRig, type CamMode } from "../camera/rig";
import { type Pose } from "../camera/math";
import { Input } from "../input/input";
import { createBackdrop } from "../env/backdrop";
import { createLights, type LightName } from "../env/lights";
import { createRenderer } from "../env/renderer";
import { sunDir } from "../env/sun";
import { buildGraybox, buildSeatProxies, createHoverRing } from "../world/graybox";
import { Picker } from "../world/picking";
import { buildRefScene } from "../world/refscene";
import { buildShell } from "../world/shell";
import { createPlaceholderAvatar } from "../avatar/placeholder";
import { detectLang } from "../i18n/strings";
import { mountUi } from "../ui/mount";
import { refPlacement, sphereProbes } from "./probes";
import { isShotName, shotPose } from "./shots";
import { createStore, type UiState } from "./store";

type Sample = { r: number; g: number; b: number; luma: number; sd: number; onScreen: boolean };
type Point = [number, number, number];

declare global {
  interface Window {
    /** 启动完成（第一帧已渲染）后 resolve；启动抛错则 reject。 */
    __ready: Promise<void>;
    /** 切到命名机位并冻结模拟。返回 false 表示机位名无效。 */
    __shot(name: string): boolean;
    /** 在当前机位渲染一帧，读取各世界点投影处半径 radius 像素圆盘内的平均颜色。 */
    __measure(points: Record<string, Point>, radius?: number): Record<string, Sample>;
    __frameStats(): { mean: number; pctOver253: number; pctUnder40: number };
    __info(): { calls: number; triangles: number };
    __state(): { phase: Phase; seatId: string | null; mode: CamMode; x: number; z: number };
    __setLight(name: LightName, k: number): void;
    /** 仅 ?ref=1：灯光探针的世界坐标（球面探针依赖当前相机位置，先调 __shot("ref")）。 */
    __refProbes(): Record<string, Point>;
    /** 座位在页面上的坐标（CSS 像素），给端到端测试点击用。 */
    __seatScreen(seatId: string): { x: number; y: number };
    /** 页面坐标处会拾取到什么："seat:<id>" / "floor" / "none"。 */
    __pickAt(x: number, y: number): string;
  }
}

let resolveReady!: () => void;
let rejectReady!: (e: unknown) => void;
window.__ready = new Promise<void>((res, rej) => {
  resolveReady = res;
  rejectReady = rej;
});

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function boot(): void {
  const params = new URLSearchParams(location.search);
  const refMode = params.get("ref") === "1";
  const canvas = document.getElementById("scene") as HTMLCanvasElement;
  const uiRoot = document.getElementById("ui") as HTMLElement;

  // ── 环境层 ──
  const renderer = createRenderer(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.05, 600);
  createBackdrop(scene);
  const xs = LAYOUT.rooms.flatMap((r) => [r.rect.x0, r.rect.x1]);
  const zs = LAYOUT.rooms.flatMap((r) => [r.rect.z0, r.rect.z1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const lights = createLights(scene, { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, half: Math.max(x1 - x0, z1 - z0) / 2 + 3 });

  // ── 内容层 ──
  const shell = buildShell(LAYOUT);
  scene.add(shell.group);
  const ref = refPlacement(LAYOUT);
  const graybox = refMode ? null : buildGraybox(LAYOUT);
  if (graybox) scene.add(graybox);
  if (refMode) scene.add(buildRefScene(ref));
  const proxies = buildSeatProxies(LAYOUT);
  const avatar = createPlaceholderAvatar();
  if (!refMode) scene.add(avatar.group);
  const ring = createHoverRing();
  scene.add(ring);
  renderer.shadowMap.needsUpdate = true; // 静态场景：阴影只算这一次

  // ── 应用层 ──
  const nav = buildNav(LAYOUT);
  const wallNav = buildNav(LAYOUT, { radius: 0.2, wallsOnly: true });
  const player = new PlayerController(nav, LAYOUT);
  const rig = new CameraRig();
  rig.yaw = LAYOUT.spawn.yaw;
  const store = createStore<UiState>({ lang: detectLang(navigator.language), mode: rig.mode, phase: "free", hover: false });
  const input = new Input(window, canvas);
  const picker = new Picker(camera, shell.floors, [shell.walls, shell.ceilings, ...(graybox ? [graybox] : [])], refMode ? [] : proxies.children);
  let frozen = false;

  const applyPose = (pose: Pose) => {
    camera.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
    camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
    camera.updateMatrixWorld(true);
  };
  const render = () => {
    renderer.info.reset();
    renderer.render(scene, camera);
  };
  const resize = () => {
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  };
  const toNdc = (clientX: number, clientY: number) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((clientX - r.left) / r.width) * 2 - 1, y: -((clientY - r.top) / r.height) * 2 + 1 };
  };
  const pickAt = (clientX: number, clientY: number) => {
    const n = toNdc(clientX, clientY);
    return picker.pick(n.x, n.y);
  };
  const canChooseSeat = () => player.state.phase === "free" || player.state.phase === "path";

  input.onClick = (x, y) => {
    if (frozen) return;
    const p = pickAt(x, y);
    if (!p) return;
    if (p.kind === "seat") player.sitAt(p.seatId);
    else player.walkTo(p.point);
  };
  input.onHover = (x, y) => {
    if (frozen) return;
    const p = pickAt(x, y);
    const overSeat = p?.kind === "seat" && canChooseSeat();
    ring.visible = overSeat;
    if (overSeat && p?.kind === "seat") {
      const s = seatById(p.seatId);
      ring.position.set(s.pos.x, 0.02, s.pos.z);
    }
    canvas.style.cursor = overSeat ? "pointer" : "default";
    store.set({ hover: overSeat });
  };
  input.onDrag = (dx, dy) => {
    if (!frozen) rig.drag(dx, dy);
  };
  input.onWheel = (delta) => {
    if (!frozen) rig.zoom(delta);
  };
  input.onKey = (code) => {
    if (code === "KeyV" && !frozen) rig.toggle();
  };

  mountUi(uiRoot, store, { onStand: () => player.stand(), onToggleView: () => rig.toggle() });
  if (refMode) uiRoot.style.display = "none";

  const eyeY = () => {
    const s = player.state;
    const seat = s.seatId ? seatById(s.seatId) : null;
    const seatedEye = (seat?.seatHeight ?? DIMS.seatHeight) + DIMS.eyeSeatOffset;
    return DIMS.eyeStand + (seatedEye - DIMS.eyeStand) * s.sit;
  };

  const step = (dt: number) => {
    // 键盘方向相对相机朝向：前 = (sin yaw, cos yaw)，右 = (-cos yaw, sin yaw)
    const a = input.axis();
    const f = forward(rig.yaw);
    player.setMoveInput(f.x * a.z - Math.cos(rig.yaw) * a.x, f.z * a.z + Math.sin(rig.yaw) * a.x);
    for (const ev of player.update(dt)) {
      if (ev.type === "sat") rig.enterSeat(seatById(ev.seatId).yaw);
      if (ev.type === "stood") rig.leaveSeat();
    }
    if (!canChooseSeat()) ring.visible = false;
    const y = eyeY();
    const cam = rig.update(dt, { pos: player.state.pos, eyeY: y }, wallNav);
    applyPose(cam.pose);
    avatar.update(player.state, y, !cam.hideAvatar);
    store.set({ mode: rig.mode, phase: player.state.phase });
  };

  // ── 测量钩子 ──
  const readFrame = () => {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const buf = new Uint8Array(w * h * 4);
    render();
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf); // 必须紧跟 render，同一个任务内缓冲区还在
    return { buf, w, h };
  };

  window.__shot = (name) => {
    const pose = name === "ref" && refMode ? ref.camera : isShotName(name) ? shotPose(name, LAYOUT, wallNav) : null;
    if (!pose) return false;
    frozen = true;
    uiRoot.style.display = "none";
    ring.visible = false;
    avatar.update(player.state, eyeY(), true);
    applyPose(pose);
    render();
    return true;
  };
  window.__measure = (points, radius = 3) => {
    const { buf, w, h } = readFrame();
    const out: Record<string, Sample> = {};
    for (const [name, p] of Object.entries(points)) {
      const v = new THREE.Vector3(p[0], p[1], p[2]).project(camera);
      const onScreen = Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && v.z > -1 && v.z < 1;
      const cx = Math.round((v.x * 0.5 + 0.5) * w);
      const cy = Math.round((v.y * 0.5 + 0.5) * h);
      let n = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      let l1 = 0;
      let l2 = 0;
      for (let dy = -radius; dy <= radius; dy++)
        for (let dx = -radius; dx <= radius; dx++) {
          const px = cx + dx;
          const py = cy + dy;
          if (dx * dx + dy * dy > radius * radius || px < 0 || py < 0 || px >= w || py >= h) continue;
          const i = (py * w + px) * 4;
          const l = luma(buf[i]!, buf[i + 1]!, buf[i + 2]!);
          r += buf[i]!;
          g += buf[i + 1]!;
          b += buf[i + 2]!;
          l1 += l;
          l2 += l * l;
          n++;
        }
      const m = n ? l1 / n : 0;
      out[name] = n
        ? { r: r / n, g: g / n, b: b / n, luma: m, sd: Math.sqrt(Math.max(0, l2 / n - m * m)), onScreen }
        : { r: 0, g: 0, b: 0, luma: 0, sd: 0, onScreen: false };
    }
    return out;
  };
  window.__frameStats = () => {
    const { buf, w, h } = readFrame();
    let sum = 0;
    let over = 0;
    let under = 0;
    for (let i = 0; i < buf.length; i += 4) {
      const l = luma(buf[i]!, buf[i + 1]!, buf[i + 2]!);
      sum += l;
      if (l >= 253) over++;
      if (l < 40) under++;
    }
    const n = w * h;
    return { mean: sum / n, pctOver253: (over / n) * 100, pctUnder40: (under / n) * 100 };
  };
  window.__info = () => {
    render();
    return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
  };
  window.__state = () => ({
    phase: player.state.phase,
    seatId: player.state.seatId,
    mode: rig.mode,
    x: player.state.pos.x,
    z: player.state.pos.z,
  });
  window.__setLight = (name, k) => lights.scale(name, k);
  window.__refProbes = () => {
    const sp = sphereProbes(ref.sphere.center, ref.sphere.radius, { x: camera.position.x, y: camera.position.y, z: camera.position.z }, sunDir());
    const all = { ...ref.probes, ...sp };
    return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, [v.x, v.y, v.z] as Point]));
  };
  window.__seatScreen = (seatId) => {
    const s = seatById(seatId);
    const v = new THREE.Vector3(s.pos.x, 0.9, s.pos.z).project(camera);
    const r = canvas.getBoundingClientRect();
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
  };
  window.__pickAt = (x, y) => {
    const p = pickAt(x, y);
    return !p ? "none" : p.kind === "seat" ? `seat:${p.seatId}` : "floor";
  };

  // ── 主循环 ──
  resize();
  window.addEventListener("resize", resize);
  step(0);
  render();
  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (!frozen) step(dt);
    render();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

try {
  boot();
  resolveReady();
} catch (e) {
  rejectReady(e);
  throw e;
}
```

- [ ] **Step 7: 全量测试、类型检查、构建**

Run: `npm test`
Expected: 全部通过（layout 7、nav 14、player 10、camera 14、input 10、sun 4、probes 5、world 9、store 3、shots 2、strings 3，共 81）。

Run: `npm run build`
Expected: 类型检查通过，`dist/` 生成。

- [ ] **Step 8: 在浏览器里看一眼**

Run: `npm run dev`，用浏览器打开终端里给出的本地地址。

应该看到：奶油色的房间、淡紫色占位家具和椅子、一个淡紫色胶囊小人、地板上有窗格形状的亮斑、窗外是纯色的沙和海。逐项确认：

1. WASD 能走，朝向跟着移动方向转，撞墙会贴着滑。
2. 点地面会自动走过去；点椅子会走过去坐下，镜头推到第一人称，出现"起身"按钮。
3. 按 `V` 或右上角按钮能在两种视角间平滑切换（入座时也能切）。
4. 第三人称按住拖拽：往右拖，画面向右转。第一人称按住拖拽：像抓着画面拖。
5. 贴着墙站时第三人称镜头会前推，不穿墙。
6. 浏览器控制台没有报错和警告。

若某一项不符，先修到符合再继续；拖拽方向不符合第 4 条时，只改 `src/camera/rig.ts` 里 `drag` 的正负号并同步改 `rig.test.ts` 的期望值。看完按 Ctrl+C 停掉 dev server。

- [ ] **Step 9: 提交**

```bash
git add src
git commit -m "feat(app): boot, play loop, HUD, named shots and measurement hooks"
```

---

### Task 11: 截图、灯光门、预算门的脚本

**Files:**
- Create: `tools/lib/harness.mjs`, `tools/capture.mjs`, `tools/gate.mjs`, `tools/gate.json`

这些脚本用本机已安装的 Chrome（`channel: "chrome"`），不下载 Playwright 自带的浏览器。三条必须遵守的规矩已经写进 `harness.mjs`：服务器监听随机端口并处理 `error` 事件；`pageerror` 监听在 `goto` 之前挂上；"等就绪"和"第一个页面错误"赛跑，报错时打印堆栈而不是傻等超时。

- [ ] **Step 1: 写 `tools/lib/harness.mjs`**

```js
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIST = path.join(ROOT, "dist");
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".glb": "model/gltf-binary",
  ".mp3": "audio/mpeg",
};

/** 把 dist/ 当静态站点服务在随机端口上，并确认服务的确实是这个项目的构建产物。 */
export function serveDist() {
  if (!fs.existsSync(path.join(DIST, "index.html"))) throw new Error("dist/index.html missing: run `npm run build` first");
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
      const file = path.join(DIST, rel === "/" ? "index.html" : rel);
      if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", async () => {
      const url = `http://127.0.0.1:${server.address().port}`;
      try {
        const html = await (await fetch(url + "/")).text();
        if (!html.includes("<title>Seaside Study Room</title>")) throw new Error("served page is not this project");
        // 负面探针：dist/ 里不该有 package.json；如果有，说明服务的是仓库根目录。
        if ((await fetch(url + "/package.json")).status !== 404) throw new Error("serving the repo root, not dist/");
        resolve({ url, close: () => new Promise((r) => server.close(r)) });
      } catch (e) {
        server.close();
        reject(e);
      }
    });
  });
}

/** 打开页面并等它启动完成。页面抛错会立刻让这个函数 reject，并带上堆栈。 */
export async function openPage(url, { width = 1280, height = 720 } = {}) {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--use-angle=default", "--enable-gpu", "--ignore-gpu-blocklist"],
  });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const errors = [];
  let fail;
  const failed = new Promise((_, rej) => (fail = rej));
  failed.catch(() => {});
  // 必须在 goto 之前挂：module script 在 load 事件之前就执行了。
  page.on("pageerror", (e) => {
    errors.push(String(e.stack ?? e));
    fail(new Error("page error: " + String(e.stack ?? e)));
  });
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") errors.push(`[console.${m.type()}] ${m.text()}`);
  });
  let timer;
  const timeout = new Promise((_, rej) => (timer = setTimeout(() => rej(new Error("page not ready after 20s")), 20000)));
  try {
    await Promise.race([page.goto(url), failed, timeout]);
    await Promise.race([
      page.evaluate(() => {
        if (!window.__ready) throw new Error("window.__ready is missing: boot threw before the hooks were installed");
        return window.__ready;
      }),
      failed,
      timeout,
    ]);
  } catch (e) {
    await browser.close();
    throw e;
  } finally {
    clearTimeout(timer);
  }
  const gpu = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "unknown";
  });
  return { browser, page, errors, gpu };
}
```

- [ ] **Step 2: 写 `tools/capture.mjs`**

```js
// 用法：npm run build && npm run shots
// 把每个固定机位截成 shots/<name>.png，外加灯光参考场景 shots/ref.png。
import fs from "node:fs";
import path from "node:path";
import { openPage, serveDist } from "./lib/harness.mjs";

const SHOTS = ["library-overview", "seated-window", "seated-longtable", "reading-corner", "lounge-window", "terrace", "wall", "third-person"];
const out = path.resolve("shots");
fs.mkdirSync(out, { recursive: true });

const server = await serveDist();
let code = 0;
try {
  const main = await openPage(server.url + "/");
  console.log("GPU:", main.gpu);
  if (/swiftshader/i.test(main.gpu)) console.warn("WARNING: software rendering; shots are still valid but slow");
  for (const name of SHOTS) {
    const ok = await main.page.evaluate((n) => window.__shot(n), name);
    if (!ok) throw new Error("unknown shot: " + name);
    await main.page.screenshot({ path: path.join(out, name + ".png") });
    console.log("shot", name);
  }
  if (main.errors.length) throw new Error("page reported errors:\n" + main.errors.join("\n"));
  await main.browser.close();

  const ref = await openPage(server.url + "/?ref=1");
  if (!(await ref.page.evaluate(() => window.__shot("ref")))) throw new Error("ref shot unavailable");
  await ref.page.screenshot({ path: path.join(out, "ref.png") });
  console.log("shot ref");
  if (ref.errors.length) throw new Error("ref page reported errors:\n" + ref.errors.join("\n"));
  await ref.browser.close();
} catch (e) {
  console.error(e);
  code = 1;
}
await server.close();
process.exit(code);
```

- [ ] **Step 3: 写 `tools/gate.json`**

亮度是 sRGB 字节值的 luma（0–255）。`probes` 是单点区间；`ladders` 断言两个探针的差（两个探针一起漂时单点区间发现不了，差值能）；`warmth` 断言 R−B；`maxProbeSd` 是"探针没有跨在边界上"的合理性检查。

```json
{
  "notes": "M1 初次锁灯的目标值。区间只允许在计划的 Task 12 里修改，并在这里写明原因；之后任何里程碑都不得为了让门变绿而放宽。",
  "maxProbeSd": 10,
  "probes": {
    "floorSun": [175, 225],
    "floorShade": [120, 165],
    "cubeShadow": [110, 170],
    "wallShade": [150, 205],
    "sphereLit": [165, 215],
    "sphereDark": [100, 150]
  },
  "ladders": [
    ["floorSun", "floorShade", 35, 80],
    ["floorSun", "cubeShadow", 35, 90],
    ["sphereLit", "sphereDark", 35, 90]
  ],
  "warmth": [["sphereDark", -4, 40]],
  "frames": {
    "ref": { "pctOver253Max": 1.0, "pctUnder40Max": 0.5 },
    "library-overview": { "meanMin": 140, "pctOver253Max": 1.0, "pctUnder40Max": 0.5 }
  },
  "budget": { "shot": "library-overview", "callsMax": 60, "trianglesMax": 150000 }
}
```

- [ ] **Step 4: 写 `tools/gate.mjs`**

```js
// 用法：npm run build && npm run gate
// 灯光门（参考场景的探针读数）+ 预算门（绘制调用与三角面）。任何一条不过，退出码为 1。
import fs from "node:fs";
import { openPage, serveDist } from "./lib/harness.mjs";

const gate = JSON.parse(fs.readFileSync(new URL("./gate.json", import.meta.url), "utf8"));
const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};
const f1 = (n) => n.toFixed(1);

function checkFrame(name, stats) {
  const g = gate.frames[name];
  if (g.meanMin !== undefined) check(stats.mean >= g.meanMin, `${name}: mean luma ${f1(stats.mean)} ≥ ${g.meanMin}`);
  check(stats.pctOver253 <= g.pctOver253Max, `${name}: ${stats.pctOver253.toFixed(2)}% pixels ≥ 253 (max ${g.pctOver253Max}%)`);
  check(stats.pctUnder40 <= g.pctUnder40Max, `${name}: ${stats.pctUnder40.toFixed(2)}% pixels < 40 (max ${g.pctUnder40Max}%)`);
}

const server = await serveDist();
let code = 0;
try {
  // ── 灯光门 ──
  const ref = await openPage(server.url + "/?ref=1");
  console.log("GPU:", ref.gpu);
  console.log("\nLighting gate (reference scene)");
  const m = await ref.page.evaluate(() => {
    if (!window.__shot("ref")) throw new Error("ref shot unavailable");
    return { samples: window.__measure(window.__refProbes()), frame: window.__frameStats() };
  });
  for (const [name, [lo, hi]] of Object.entries(gate.probes)) {
    const s = m.samples[name];
    if (!s) {
      check(false, `${name}: probe missing`);
      continue;
    }
    check(s.onScreen, `${name}: on screen`);
    check(s.sd <= gate.maxProbeSd, `${name}: sd ${f1(s.sd)} ≤ ${gate.maxProbeSd} (not straddling an edge)`);
    check(s.luma >= lo && s.luma <= hi, `${name}: luma ${f1(s.luma)} in [${lo}, ${hi}]   rgb(${f1(s.r)}, ${f1(s.g)}, ${f1(s.b)})`);
  }
  for (const [a, b, lo, hi] of gate.ladders) {
    const d = m.samples[a].luma - m.samples[b].luma;
    check(d >= lo && d <= hi, `ladder ${a} − ${b} = ${f1(d)} in [${lo}, ${hi}]`);
  }
  for (const [name, lo, hi] of gate.warmth) {
    const d = m.samples[name].r - m.samples[name].b;
    check(d >= lo && d <= hi, `warmth ${name} R−B = ${f1(d)} in [${lo}, ${hi}]`);
  }
  checkFrame("ref", m.frame);

  // 逐灯归零：只是诊断，不参与判定。调灯之前先看这张表，别心算。
  console.log("\nPer-light contribution (luma lost when the light is switched off)");
  const names = Object.keys(gate.probes);
  console.log("  light  " + names.map((n) => n.padStart(11)).join(""));
  for (const light of ["sun", "hemi", "fill"]) {
    const off = await ref.page.evaluate((l) => {
      window.__setLight(l, 0);
      const s = window.__measure(window.__refProbes());
      window.__setLight(l, 1);
      return s;
    }, light);
    console.log("  " + light.padEnd(7) + names.map((n) => f1(m.samples[n].luma - off[n].luma).padStart(11)).join(""));
  }
  if (ref.errors.length) check(false, "ref page reported errors:\n" + ref.errors.join("\n"));
  await ref.browser.close();

  // ── 预算门 ──
  console.log("\nBudget gate");
  const main = await openPage(server.url + "/");
  const b = await main.page.evaluate((shot) => {
    if (!window.__shot(shot)) throw new Error("unknown shot " + shot);
    return { info: window.__info(), frame: window.__frameStats() };
  }, gate.budget.shot);
  check(b.info.calls > 3, `${gate.budget.shot}: ${b.info.calls} draw calls is a plausible reading (> 3)`);
  check(b.info.calls <= gate.budget.callsMax, `${gate.budget.shot}: ${b.info.calls} draw calls ≤ ${gate.budget.callsMax}`);
  check(b.info.triangles <= gate.budget.trianglesMax, `${gate.budget.shot}: ${b.info.triangles} triangles ≤ ${gate.budget.trianglesMax}`);
  checkFrame(gate.budget.shot, b.frame);
  if (main.errors.length) check(false, "main page reported errors:\n" + main.errors.join("\n"));
  await main.browser.close();
} catch (e) {
  console.error(e);
  code = 1;
}
await server.close();
console.log(fails.length ? `\n${fails.length} check(s) failed` : "\nall checks passed");
process.exit(code || (fails.length ? 1 : 0));
```

- [ ] **Step 5: 跑截图脚本**

Run: `npm run build`
Run: `npm run shots`
Expected: 打印 `GPU:` 一行（应是本机显卡名，不是 SwiftShader），随后 9 行 `shot ...`，`shots/` 下有 9 张 PNG，退出码 0。

用 Read 工具逐张看一遍截图，确认每张都拍到了机位名所说的东西（例如 `seated-window` 是坐在窗边台前看向窗外，`terrace` 能看到躺椅占位盒和栏杆）。有哪张拍到的是墙或空地，回到 `src/app/shots.ts` 修那个机位的推导，重新构建再拍。

- [ ] **Step 6: 跑一次门，只确认脚本本身能工作**

Run: `npm run gate`
Expected: 脚本完整跑完，打印探针读数、逐灯贡献表和预算数字。**这一步灯光区间不过是正常的**（灯还没调，Task 12 处理）；但以下几条现在就必须是 ok：每个探针 `on screen`、每个探针的 `sd` 检查、预算门的三条。

若某个探针不在画面里或 `sd` 过大：那是探针或参考机位的问题，不是灯的问题。看 `shots/ref.png` 找原因，修 `src/app/probes.ts`（并保持 `probes.test.ts` 通过）。

- [ ] **Step 7: 提交**

```bash
git add tools
git commit -m "chore(tools): static server harness, fixed-shot capture, lighting and budget gates"
```

---

### Task 12: 锁灯（让灯光门变绿）

灯要在放真正的内容之前定死。本任务只允许改 `src/env/lights.ts` 里的 `LIGHT` 三个数和灯的颜色、`src/env/palette.ts` 里墙 / 地板 / 天花板的颜色；必要时可以改 `tools/gate.json` 的区间，但必须在它的 `notes` 里写明原因。

**Files:**
- Modify: `src/env/lights.ts`, 可能还有 `src/env/palette.ts`, `tools/gate.json`

- [ ] **Step 1: 量现状**

Run: `npm run build`
Run: `npm run gate`

把输出里的探针读数和"逐灯贡献表"记下来。同时用 Read 工具看 `shots/ref.png`（先 `npm run shots`），对照下面五条目视判据：

1. 方块落在地上：它在光斑里投出一块清楚的影子。
2. 球有形体：亮面和暗面分得开，暗面不是死黑。
3. 光斑读得出来：窗格形状的亮斑和周围的阴影地面明显是两个值。
4. 白不脏：墙面是明亮的奶油色，不是灰。
5. 没有大片过曝（纯白一片）。

- [ ] **Step 2: 按规则调，每次只动一个数**

目标含义：`floorShade` 和 `wallShade` 代表"室内不压抑"（阴影里也要亮）；`floorSun − floorShade` 代表"光斑读得出来"；`sphereLit − sphereDark` 代表"有形体"；`pctOver253` 代表"不过曝"。

| 现象 | 动哪个数 |
|---|---|
| `floorShade`、`wallShade`、`sphereDark` 都偏暗（或都偏亮） | `LIGHT.hemi` 按比例加（减） |
| 只有 `floorSun` 和 `sphereLit` 不在区间，或 `floorSun − floorShade` 梯子不过 | `LIGHT.sun` |
| `floorShade` 在区间但 `wallShade` 偏暗（地面受 fill、这面墙不受） | 提高 `LIGHT.hemi` 并等量降低 `LIGHT.fill` |
| `sphereLit − sphereDark` 太小 | 降低 `LIGHT.hemi`，或提高 `LIGHT.sun` |
| `pctOver253` 超标 | 先看 `shots/ref.png` 哪里白成一片；是受光的墙面就把 `PALETTE.wall` 调暗半档（例如 `0xf3ecdc`），是地板就降 `LIGHT.sun` |
| `sphereDark` 的 R−B 小于 -4（阴影发蓝） | 把半球光的两个颜色调暖 |

换算提示：卡通材质下，强度为 `I` 的灯给白色表面的线性亮度约为 `I / π`；线性 0.5 约等于 sRGB 188，线性 0.25 约等于 sRGB 137。以"逐灯贡献表"里的实测为准，不要心算。

每改一次：`npm run build`，再 `npm run gate`。重复直到灯光门和预算门全部 `ok`。

若某个区间与五条目视判据冲突（例如画面看着已经明亮舒服，但某个读数差几级），可以改 `tools/gate.json` 里那一个区间，并在 `notes` 末尾追加一句：改了哪个区间、从多少到多少、为什么。不要为了省事整体放宽。

- [ ] **Step 3: 把定下来的数写进注释**

在 `src/env/lights.ts` 的 `LIGHT` 上方注释里追加一段"锁定于 M1"，写上最终三个强度和当时六个探针的读数（从 `npm run gate` 输出抄），例如：

```ts
// 锁定于 M1（<日期>）：sun <值> / hemi <值> / fill <值>
// 读数：floorSun <值>，floorShade <值>，cubeShadow <值>，wallShade <值>，sphereLit <值>，sphereDark <值>
```

- [ ] **Step 4: 回归**

Run: `npm test`
Expected: 81 passed。

Run: `npm run shots`
Expected: 9 张截图重新生成。用 Read 工具看 `library-overview.png` 和 `seated-window.png`：室内明亮，地板上有窗格光斑，没有死黑角落，没有整片纯白。

- [ ] **Step 5: 提交**

```bash
git add src/env tools/gate.json
git commit -m "feat(env): lock the lighting rig against the reference scene"
```

---

### Task 13: 端到端脚本

**Files:**
- Create: `tools/e2e.mjs`

- [ ] **Step 1: 写脚本**

`tools/e2e.mjs`:

```js
// 用法：npm run build && npm run e2e
// 用真实的键盘和鼠标走一遍：走路 → 点座位入座 → 切视角 → 起身 → 点地面走。
import { openPage, serveDist } from "./lib/harness.mjs";

const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};

const server = await serveDist();
let code = 0;
try {
  const { browser, page, errors } = await openPage(server.url + "/");
  const state = () => page.evaluate(() => window.__state());
  // 注意：waitForFunction 的第二个参数是传给函数的 arg，options 必须放第三个。
  const until = (fn) => page.waitForFunction(fn, undefined, { timeout: 30000 });
  const hold = async (key, ms) => {
    await page.keyboard.down(key);
    await page.waitForTimeout(ms);
    await page.keyboard.up(key);
  };

  let s = await state();
  check(s.phase === "free" && s.mode === "third", "starts free, in third person");

  // 键盘走路：出生时面朝 +x，W 应该让 x 变大。
  const x0 = s.x;
  await hold("KeyW", 800);
  s = await state();
  check(s.x - x0 > 0.8, `W walks forward: moved ${(s.x - x0).toFixed(2)} m along +x`);

  // 点击座位入座。
  const seatId = "win-4";
  const pt = await page.evaluate((id) => window.__seatScreen(id), seatId);
  const picked = await page.evaluate(([x, y]) => window.__pickAt(x, y), [pt.x, pt.y]);
  check(picked === `seat:${seatId}`, `the seat is clickable from here (pick = ${picked})`);
  await page.mouse.click(pt.x, pt.y);
  await until(() => window.__state().phase === "seated");
  s = await state();
  check(s.seatId === seatId, `seated at ${seatId}`);
  check(s.mode === "first", "sitting down switches to first person");
  const standBtn = page.locator('[data-testid="stand"]');
  check(await standBtn.isVisible(), "the stand button is shown");

  // 入座时也能切视角。
  await page.keyboard.press("KeyV");
  check((await state()).mode === "third", "V switches to third person while seated");
  await page.keyboard.press("KeyV");
  check((await state()).mode === "first", "V switches back to first person");

  // 负例：入座时按方向键不会离开座位。
  await hold("KeyW", 400);
  s = await state();
  check(s.phase === "seated" && s.seatId === seatId, "movement keys do nothing while seated");

  // 起身。
  await standBtn.click();
  await until(() => window.__state().phase === "free");
  s = await state();
  check(s.seatId === null && s.mode === "third", "standing up frees the seat and returns to third person");
  check(!(await standBtn.isVisible()), "the stand button is hidden again");

  // 点击地面行走：在屏幕下半部找一个确实是地面的点。
  await page.waitForTimeout(800); // 等镜头过渡完
  const candidates = [[640, 650], [400, 650], [880, 650], [640, 560]];
  let floorPt = null;
  for (const [x, y] of candidates) {
    if ((await page.evaluate(([a, b]) => window.__pickAt(a, b), [x, y])) === "floor") {
      floorPt = [x, y];
      break;
    }
  }
  check(floorPt !== null, "found a floor point on screen");
  if (floorPt) {
    const before = await state();
    await page.mouse.click(floorPt[0], floorPt[1]);
    await page.waitForTimeout(1500);
    const after = await state();
    const moved = Math.hypot(after.x - before.x, after.z - before.z);
    check(moved > 0.3, `clicking the floor walks there: moved ${moved.toFixed(2)} m`);
  }

  check(errors.length === 0, "no page errors or console warnings" + (errors.length ? ":\n" + errors.join("\n") : ""));
  await browser.close();
} catch (e) {
  console.error(e);
  code = 1;
}
await server.close();
console.log(fails.length ? `\n${fails.length} check(s) failed` : "\nall checks passed");
process.exit(code || (fails.length ? 1 : 0));
```

- [ ] **Step 2: 跑脚本**

Run: `npm run build`
Run: `npm run e2e`
Expected: 每一行都是 `ok`，最后 `all checks passed`，退出码 0。

失败时的处理：

- "the seat is clickable from here" 失败且 pick 是 `none` 或别的座位：说明从当前镜头看 `win-4` 被挡住或不在画面内。这是测试选点的问题，把 `seatId` 换成 `__pickAt` 能点中的另一个窗边座位，不要改拾取逻辑。
- 等待 `seated` 超时：在脚本里临时打印 `await state()`，看卡在哪个阶段；卡在 `path` 说明寻路或状态机有问题，回到对应的单元测试补一条能复现的用例再修。
- "no page errors or console warnings" 失败：逐条看是什么。是我们代码的问题就修；确认是 three.js 或浏览器的无害提示时，才允许在 `harness.mjs` 的 console 监听里按**完整文本**精确过滤，并加注释说明。

- [ ] **Step 3: 提交**

```bash
git add tools/e2e.mjs
git commit -m "test(e2e): walk, sit, switch views, stand and click-to-walk with real input"
```

---

### Task 14: 灰盒构图的 critic 循环

灰盒阶段要定的是**空间**：比例、布局、动线、入座时能不能看到海、镜头好不好用。这些没有能跑的断言，交给没有上下文的眼睛判断。占位物的颜色和简陋程度不在评审范围内。

**Files:**
- Create: `docs/critic-brief.md`
- Modify: 视 critic 意见而定，通常是 `src/layout.ts`、`src/app/shots.ts`、`src/camera/*.ts`

- [ ] **Step 1: 写评审须知 `docs/critic-brief.md`**

```markdown
# 评审须知（critic brief）

每一位 critic 开始前**完整读完本文件**。每轮评审结束后，新的结论追加到第 3 节。

## 1. 场景是什么

"海景自习室"：一个 cozy、明亮的 Q 版 3D 网页小游戏。玩家在海边的自习室里选座位坐下专注，累了去休息室或露台看海。
完整设计见 `docs/superpowers/specs/2026-11-23-seaside-study-room-singleplayer-design.md`，美术目标见其 §4.2。

当前阶段：**M1 灰盒**。只有按布局生成的房间和占位物，目的是把空间关系定下来。

## 2. 参考素材

本项目没有外部参考图。评判依据是设计文档 §4.1（布局）和 §4.2（美术简报）里与空间有关的部分：
明亮不压抑、不空旷冷清、不拥挤杂乱、坐下能看到海。

## 3. 已接受的设计决定（不要翻案）

1. 淡紫色盒子、淡紫色胶囊小人、纯色的海和沙都是**临时占位物**，颜色和细节不评。M2 换成真正的家具和海景，M3 换成真正的角色。
2. 现在没有描边、没有贴图、没有装饰物、没有 NPC。"空"到什么程度算问题：只评**家具占位盒之间的空间关系**，不评"缺少细节"。
3. 窗和门现在是直角开口；拱形窗是 M2 的事。玻璃暂时不画。
4. 着色是两级卡通着色，阴影边缘是硬的，这是风格选择。
5. 布局的硬约束：自习室 24 个学习座位（窗边 8、两张长桌各 6、阅读角 4）；休息室有茶水台、分享墙、沙发、懒人沙发、面海吧台椅；露台有 3 张躺椅。可以建议挪位置、改尺寸、改间距，不能删掉这些功能。
6. 小人身高 1.4 m（Q 版），站立眼高 1.25 m，入座眼高约 1.02 m。

## 4. 已知工具限制

- 截图是 1280×720、无头 Chrome。
- `third-person` 机位里小人贴近西墙，镜头被墙前推，这是出生点的真实情况。

## 5. 看什么、能量什么

截图在 `shots/` 目录：

| 文件 | 内容 |
|---|---|
| `library-overview.png` | 自习室全景（从西北角高处看向东南） |
| `seated-window.png` | 坐在窗边位的第一人称视角 |
| `seated-longtable.png` | 坐在长桌位、面朝海的第一人称视角 |
| `reading-corner.png` | 阅读角 |
| `lounge-window.png` | 休息室，看向落地窗 |
| `terrace.png` | 露台 |
| `wall.png` | 分享墙所在的东墙 |
| `third-person.png` | 出生点的第三人称视角 |
| `ref.png` | 灯光参考场景（中灰球 + 棋盘格方块） |

只读源码可以帮你把观察落到数字上：`src/layout.ts`（所有尺寸和坐标，坐标约定写在文件头）、`src/app/shots.ts`（机位）、`tools/gate.json`（灯光目标值）。能落到几何或数字的观察，请尽量落到几何或数字。

## 6. 评分维度与输出格式

对下面六项各打 1–10 分：

1. **尺度与比例**：房间、家具、小人、门窗之间的比例是否可信、是否舒服
2. **布局与动线**：过道宽度、拥挤或空旷、从入口到各处是否顺
3. **入座视角**：坐下后是否看得到海、桌面是否在视野里、视线有没有被不该挡的东西挡住
4. **光影读数**：是否明亮、窗格光斑是否读得出来、有没有死黑或过曝
5. **机位与镜头**：全景是否读得清空间、第三人称构图是否可用
6. **技术瑕疵**：闪烁重叠的面、漏光、悬浮、穿插、比例明显错误

**通过条件：六项都 ≥ 8，且没有阻断性问题。**

固定输出格式：

    VERDICT: SATISFIED / NOT SATISFIED
    SCORES: 尺度 n / 布局 n / 入座视角 n / 光影 n / 镜头 n / 瑕疵 n
    TOP ISSUES:
      1. [截图名 + 画面区域] 现象 → 具体修法（挪到哪、改成多少米、删什么）
      ...
    NICE-TO-HAVES: 便宜的打磨项
    WHAT ALREADY WORKS: 下一轮不许破坏的东西
```

- [ ] **Step 2: 确认截图是最新的**

Run: `npm run build`
Run: `npm run shots`
Run: `npm run gate`
Expected: 9 张截图；门全绿。

- [ ] **Step 3: 开第一轮 critic**

用 Agent 工具开一个 `general-purpose` 子 agent，prompt 原文如下（不要加任何实现过程的描述）：

```
你是一位 3D 场景美术评审。项目在 C:\dev\seaside-study-room。
先完整阅读 docs/critic-brief.md，然后用 Read 工具逐张查看 shots/ 目录下的全部 9 张截图。
你可以只读地查看 src/layout.ts、src/app/shots.ts、tools/gate.json 来把观察落到数字上，不要修改任何文件，不要运行任何命令。
按 critic-brief 第 6 节的固定格式输出评审结果。只报你在截图里真实看到的现象；每条 TOP ISSUE 都要写明截图名、画面区域和具体修法。
```

记下它的 agent 名称，后续轮次用 SendMessage 发给同一个 critic。

- [ ] **Step 4: 用 `/loop` 迭代到通过**

若第一轮已经 `SATISFIED` 且六项都 ≥ 8，跳到 Step 5。否则调用 `loop` skill（不带间隔，自定节奏），prompt 为：

```
海景自习室 M1 灰盒 critic 循环的一轮：
1. 读上一轮 critic 的 TOP ISSUES。对每一条，先自己复核原因（看截图、查 layout.ts 的数字；现象可信，critic 猜的机制不一定对），再决定修法。先做便宜且不影响别处的。
2. 修改（通常是 src/layout.ts、src/app/shots.ts、src/camera/*.ts；不许为了让测试通过而删测试）。凡是能写成数字的结论，同时加一条单元测试断言（例如"过道宽度 ≥ X"）。
3. 跑 npm test、npm run build、npm run shots、npm run gate、npm run e2e，全部通过。改了窗户或太阳角度时，probes.test.ts 必须仍然通过。
4. 把本轮定下来的结论追加到 docs/critic-brief.md 第 3 节（带数字），提交一次。
5. 立刻用 SendMessage 把"本轮改了什么"发给同一个 critic，请它重新看 shots/ 并按固定格式评审；若它的会话已过期，就开一个新的 general-purpose agent，用与第一轮相同的 prompt。
6. 若结果是 SATISFIED 且六项都 ≥ 8：结束循环。否则安排下一轮。
若连续三轮分数不动：下一轮只问 critic "只列挡路的问题，不要愿望清单"。
```

每一轮的提交信息形如 `fix(layout): critic round <n> — <一句话概括>`。

- [ ] **Step 5: 换一位全新的 critic 做验收**

陪跑几轮的 critic 会对残留问题看习惯。开一个**新的** `general-purpose` agent，用 Step 3 的 prompt 原文。

- 它给出 `SATISFIED` 且六项都 ≥ 8：通过。把它 NICE-TO-HAVES 里便宜的条目顺手做掉（做完重跑 Step 2 的三条命令）。
- 否则：把它的 TOP ISSUES 当作新一轮，回到 Step 4 的循环；修完后再开一位新的 critic 验收。

- [ ] **Step 6: 提交**

```bash
git add -A
git commit -m "docs: critic brief with decisions accepted during the M1 graybox review"
```

---

### Task 15: 收尾（文档、经验沉淀、里程碑验收）

**Files:**
- Create: `README.md`
- Create: `C:\Users\jimmy\.claude\skills\building-threejs-scenes\references\walkable-game-scenes.md`
- Modify: `C:\Users\jimmy\.claude\skills\building-threejs-scenes\SKILL.md`（参考文件列表加一行）

- [ ] **Step 1: 写 `README.md`**

```markdown
# Seaside Study Room · 海景自习室

单人版 cozy 3D 网页自习室。设计文档在 `docs/superpowers/specs/`，实施计划在 `docs/superpowers/plans/`。

| 命令 | 作用 |
|---|---|
| `npm run dev` | 本地开发 |
| `npm test` | 单元测试 |
| `npm run build` | 类型检查 + 构建到 `dist/` |
| `npm run shots` | 固定机位截图到 `shots/`（先 build） |
| `npm run gate` | 灯光门 + 预算门（先 build） |
| `npm run e2e` | 端到端：走路、入座、切视角、起身（先 build） |

网址参数：`?ref=1` 进入灯光参考场景（中灰球 + 棋盘格方块）。

约定：`src/layout.ts` 是场景唯一数据源；灯只在 `src/env/` 里创建；改灯或改墙面 / 地板颜色之后必须重跑 `npm run gate`。
```

- [ ] **Step 2: 完整验收一遍**

Run: `npm test`
Expected: 全部通过（数量 ≥ 81；critic 循环里可能新增了断言）。

Run: `npm run build`
Run: `npm run gate`
Run: `npm run e2e`
Expected: 三条都以退出码 0 结束，`gate` 和 `e2e` 的最后一行是 `all checks passed`。

Run: `git grep -n "Light(" -- src ":!src/env"`
Expected: 没有输出（灯只在环境层创建）。

- [ ] **Step 3: 把经验写回 skill**

新建 `C:\Users\jimmy\.claude\skills\building-threejs-scenes\references\walkable-game-scenes.md`。**只写这一里程碑里真实量到、真实踩到的东西**，没发生的不写。结构固定为：

```markdown
# 可走动的游戏场景（第一 / 第三人称）

来源：seaside-study-room M1（<日期>，海景自习室灰盒：布局表 + 网格寻路 + 两种镜头 + 入座）。

## 这个 skill 里哪些原样适用
（列出照做且有效的条目，例如先锁灯、探针从布局推出、固定机位、critic 循环；每条一句话 + 本次的实测数字）

## 展台 / 画廊场景没有、游戏场景需要补的
（寻路网格与相机避墙共用一份布局、座位拾取代理不进场景、入座时的视角限制等；每条写清做法和为什么）

## 两级卡通材质 + NoToneMapping 的室内灯光
（本次锁定的三盏灯强度、逐灯贡献表的实测读数、调灯时哪条规则起了作用）

## 这一轮踩到的坑
（每条按"你会以为 → 实测"的格式；包括 critic 报过、最后查明真因的条目）

## critic 循环记录
（轮数、每轮分数、每轮的主要问题类型）
```

然后在 `SKILL.md` 的"参考文件"列表末尾加一行：

```markdown
- `references/walkable-game-scenes.md` —— **场景要让玩家走进去、坐下、切换第一 / 第三人称时读这个**：布局表驱动的寻路与相机避墙、座位拾取、两级卡通室内灯光的实测数字、灰盒阶段的 critic 评分维度
```

若本里程碑里发现 skill 现有内容有误或过时（例如某条建议在 three r187 下不成立），直接在原处修正，并在新文件的"踩到的坑"里记一笔。

- [ ] **Step 4: 提交并打标签**

```bash
git add README.md
git commit -m "docs: readme with commands and conventions"
git tag m1-graybox
```

（skill 文件不在本仓库里，不需要提交。）

- [ ] **Step 5: 向项目所有者汇报**

汇报内容：能做什么（走、寻路、入座、起身、切视角）、测试与门的最终数字（测试数、六个探针读数、绘制调用和三角面数）、critic 循环的轮数和最终分数、截图所在目录、写回 skill 的要点，以及 M2（场景美术）开始前需要对方确认的事项（若 critic 循环里改动了设计文档 §4.1 的布局数字，列出改了什么）。

