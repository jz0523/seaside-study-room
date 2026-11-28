import { DIMS, type Layout, type Rect, type Vec2 } from "../layout";

export type Nav = { cell: number; cols: number; rows: number; blocked: Uint8Array };
export type NavOptions = {
  /** 角色半径，障碍按它外扩。 */
  radius?: number;
  /** 只保留全高墙：给相机避墙用，忽略家具和矮栏杆。 */
  wallsOnly?: boolean;
  /** 和 wallsOnly 一起用：门洞也当墙（坐着的第三人称镜头不穿过门洞到别的房间去）。 */
  solidDoors?: boolean;
  /** 和 wallsOnly 一起用：高度不低于它（米）的家具也挡（书架、梯子、落地灯：坐着的第三人称镜头不贴进去）。 */
  tallObstacles?: number;
};

const CELL = 0.1;

/** 坐标转格子下标；加一点容差，避免 0.3 / 0.1 = 2.9999999999999996 这类整倍数被判进前一格。 */
const cellOf = (v: number, cell: number) => Math.floor(v / cell + 1e-9);

const inRect = (r: Rect, x: number, z: number, pad = 0) =>
  x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;

export function buildNav(layout: Layout, opts: NavOptions = {}): Nav {
  const radius = opts.radius ?? DIMS.playerRadius;
  const wallsOnly = opts.wallsOnly ?? false;
  const tall = wallsOnly ? opts.tallObstacles : undefined;
  const cols = Math.round(Math.max(...layout.rooms.map((r) => r.rect.x1)) / CELL);
  const rows = Math.round(Math.max(...layout.rooms.map((r) => r.rect.z1)) / CELL);
  const blocked = new Uint8Array(cols * rows);
  // 保守判定：isFree 把整个 0.1 m 的格子当作可走，而格子是按中心点判的，
  // 所以外扩量再加半格，保证格内任意一点都不会比配置的间距更靠近墙或家具。
  const pad = DIMS.wallThickness / 2 + radius + CELL / 2;
  const obstaclePad = radius + CELL / 2;

  // 墙的实心段：只有门洞可以通过，窗不行。openings 必须按位置排序且互不重叠（layout.test.ts 保证）。
  const spans: Array<{ axis: "x" | "z"; at: number; from: number; to: number }> = [];
  for (const w of layout.walls) {
    if (wallsOnly && w.height < 2) continue;
    let cursor = w.from;
    for (const o of w.openings) {
      if (o.kind !== "door" || opts.solidDoors) continue;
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
      if (!b && !wallsOnly) b = layout.obstacles.some((o) => inRect(o.rect, x, z, obstaclePad));
      else if (!b && tall !== undefined) b = layout.obstacles.some((o) => o.height >= tall && inRect(o.rect, x, z, obstaclePad));
      blocked[j * cols + i] = b ? 1 : 0;
    }
  }
  if (!wallsOnly) {
    // 封掉从出生点走不到的孤岛，免得点击被吸附进去后寻路失败。
    const start = cellOf(layout.spawn.pos.z, CELL) * cols + cellOf(layout.spawn.pos.x, CELL);
    if (blocked[start]) throw new Error("spawn is not walkable");
    const reached = new Uint8Array(cols * rows);
    const stack = [start];
    reached[start] = 1;
    while (stack.length) {
      const n = stack.pop()!;
      const x = n % cols;
      const z = Math.floor(n / cols);
      const visit = (m: number) => {
        if (blocked[m] || reached[m]) return;
        reached[m] = 1;
        stack.push(m);
      };
      if (x > 0) visit(n - 1);
      if (x < cols - 1) visit(n + 1);
      if (z > 0) visit(n - cols);
      if (z < rows - 1) visit(n + cols);
    }
    for (let k = 0; k < blocked.length; k++) if (!reached[k]) blocked[k] = 1;
  }
  return { cell: CELL, cols, rows, blocked };
}

export function isFree(nav: Nav, x: number, z: number): boolean {
  const i = cellOf(x, nav.cell);
  const j = cellOf(z, nav.cell);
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
  const ci = cellOf(p.x, nav.cell);
  const cj = cellOf(p.z, nav.cell);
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

/**
 * 返回拉直后的路径点（不含起点，末点就是目标）；不可达返回 null。
 * 若 from 本身不可走，路径从 0.5 m 内最近的可走格出发，而不是从 from 出发；目标同理吸附到 1 m 内最近的可走格。
 */
export function findPath(nav: Nav, from: Vec2, to: Vec2): Vec2[] | null {
  const start = nearestFree(nav, from, 0.5);
  const goal = nearestFree(nav, to, 1);
  if (!start || !goal) return null;
  if (segmentFree(nav, start, goal)) return [goal];

  const { cols, rows, cell, blocked } = nav;
  const index = (p: Vec2) => cellOf(p.z, cell) * cols + cellOf(p.x, cell);
  const s = index(start);
  const g = index(goal);
  const gx = g % cols;
  const gz = Math.floor(g / cols);
  const cost = new Float64Array(cols * rows).fill(Infinity);
  const score = new Float64Array(cols * rows);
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
