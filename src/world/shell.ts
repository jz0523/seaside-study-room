import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { DIMS, TRIM, type Layout, type Wall } from "../layout";
import { celDeferredMaterial } from "../env/cel";
import { deferToTier } from "../env/renderOrder";

export type Box = { min: [number, number, number]; max: [number, number, number] };

/** 墙的解析模型（测试和 shellSolidAt 用；渲染的墙网格是 wallSurface，只含外表面）。把一面墙切成若干盒子：开口两侧是整高实墙，窗下是窗台，开口上方是楣；开口规格一致的墙改切成连续的窗台带 / 楣带加立柱。 */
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
  const first = wall.openings[0];
  // 所有开口的窗台与楣高相同：整面墙切成连续的下带 / 上带，立柱只填 sill..head，
  // 这样扶手顶面（y = height）只属于一个盒子，不会出现共面接缝。
  if (first && wall.openings.every((o) => o.sill === first.sill && o.head === first.head)) {
    add(wall.from, wall.to, 0, first.sill);
    add(wall.from, wall.to, first.head, wall.height);
    let c = wall.from;
    for (const o of wall.openings) {
      add(c, o.from, first.sill, first.head);
      c = o.to;
    }
    add(c, wall.to, first.sill, first.head);
    return out;
  }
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

/**
 * 一面墙单独看时，只输出"实体与空气之间"的面：两侧长面（开口处挖空）、顶面、两端面、
 * 开口的两个侧壁 / 窗台顶面 / 楣底面，以及只在实心段下方的底面（门槛下不放底面）。
 * 墙内部没有任何重合面或内部面：阴影通道渲染背面且带正偏移，阳光面下方若有内部面，
 * 会在 4–10 mm 的条带里给自己投影，出现虚线接缝（见 env/lights.ts 的美术规则）。
 * 所有面的法线都从实体指向空气（拾取只射前向面）。包围的实体与 wallBoxes 的并集完全相同（测试逐点核对）。
 * 只有 position 与 normal 两个属性（水彩材质不用 uv）。
 * opts.railTop（只给白漆木栏杆用）：扶手顶面的两条长边倒 TRIM.railTop.chamfer 的 45° 角（含两端面的顶角），每根立柱（两个开口之间和两端的实心段）正上方加一个小帽（盒子，只含外表面，帽子底下的顶面按帽子的范围断开，没有内部面）。
 * 加了倒角和帽之后实体不再等于 wallBoxes 的盒子并集，所以只在渲染时开；解析模型（碰撞、日照）仍用盒子，差别在 1.5 cm 以内。
 */
export function wallSurface(wall: Wall, opts: { railTop?: boolean } = {}): THREE.BufferGeometry {
  const half = DIMS.wallThickness / 2;
  const pos: number[] = [];
  const nor: number[] = [];
  type V = [number, number, number];
  // 局部坐标 (u 沿墙, y 向上, n 垂直墙面) → 世界坐标 / 世界方向
  const w = (u: number, y: number, n: number): V => (wall.axis === "x" ? [u, y, wall.at + n] : [wall.at + n, y, u]);
  const dir = (u: number, y: number, n: number): V => (wall.axis === "x" ? [u, y, n] : [n, y, u]);
  const quad = (a: V, b: V, c: V, d: V, want: V) => {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as V;
    const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as V;
    const g = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const flip = g[0]! * want[0] + g[1]! * want[1] + g[2]! * want[2] < 0; // 按期望法线决定绕向
    const tris = flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d];
    for (const v of tris) {
      pos.push(...v);
      nor.push(...want);
    }
  };
  // 两个长侧面上的 u×y 矩形
  const side = (u0: number, u1: number, y0: number, y1: number) => {
    if (u1 - u0 < 1e-6 || y1 - y0 < 1e-6) return;
    quad(w(u0, y0, half), w(u1, y0, half), w(u1, y1, half), w(u0, y1, half), dir(0, 0, 1));
    quad(w(u0, y0, -half), w(u1, y0, -half), w(u1, y1, -half), w(u0, y1, -half), dir(0, 0, -1));
  };
  // 水平面（顶 / 底 / 窗台 / 楣底）
  const flat = (u0: number, u1: number, y: number, up: boolean) => {
    if (u1 - u0 < 1e-6) return;
    quad(w(u0, y, -half), w(u1, y, -half), w(u1, y, half), w(u0, y, half), dir(0, up ? 1 : -1, 0));
  };
  // 垂直于墙长的面（端面 / 侧壁）
  const cap = (u: number, y0: number, y1: number, sign: 1 | -1) => {
    if (y1 - y0 < 1e-6) return;
    quad(w(u, y0, -half), w(u, y0, half), w(u, y1, half), w(u, y1, -half), dir(sign, 0, 0));
  };

  const ops = [...wall.openings].sort((a, b) => a.from - b.from);
  // 按高度分层：每层里被开口占据的区间挖掉，剩下的是实心区间；
  // 相邻层区间相同的矩形再竖向合并（均匀窗洞的墙因此是连续的窗台带 / 楣带加立柱）。
  const ys = [...new Set([0, wall.height, ...ops.flatMap((o) => [o.sill, o.head])])].sort((x, y) => x - y);
  const rects: Array<{ u0: number; u1: number; y0: number; y1: number }> = [];
  let ground: Array<[number, number]> = []; // 贴地（y = 0）为实心的区间
  for (let i = 0; i + 1 < ys.length; i++) {
    const ya = ys[i]!;
    const yb = ys[i + 1]!;
    let cursor = wall.from;
    const solid: Array<[number, number]> = [];
    for (const o of ops) {
      if (o.sill > ya + 1e-6 || o.head < yb - 1e-6) continue; // 这个开口没有贯穿本层
      if (o.from - cursor > 1e-6) solid.push([cursor, o.from]);
      cursor = Math.max(cursor, o.to);
    }
    if (wall.to - cursor > 1e-6) solid.push([cursor, wall.to]);
    if (i === 0) ground = solid;
    for (const [u0, u1] of solid) {
      const prev = rects.find((r) => r.u0 === u0 && r.u1 === u1 && Math.abs(r.y1 - ya) < 1e-6);
      if (prev) prev.y1 = yb;
      else rects.push({ u0, u1, y0: ya, y1: yb });
    }
  }
  const rt = opts.railTop ? TRIM.railTop : null;
  const ch = rt ? rt.chamfer : 0;
  for (const r of rects) side(r.u0, r.u1, r.y0, rt && Math.abs(r.y1 - wall.height) < 1e-6 ? r.y1 - ch : r.y1);
  for (const o of ops) {
    if (o.sill > 1e-6) flat(o.from, o.to, o.sill, true); // 窗台顶面
    if (o.head < wall.height - 1e-6) flat(o.from, o.to, o.head, false); // 楣底面
    cap(o.from, o.sill, o.head, 1); // 侧壁，法线朝开口内
    cap(o.to, o.sill, o.head, -1);
  }
  for (const [u0, u1] of ground) flat(u0, u1, 0, false);
  if (!rt) {
    flat(wall.from, wall.to, wall.height, true);
    cap(wall.from, 0, wall.height, -1);
    cap(wall.to, 0, wall.height, 1);
  } else {
    const h = wall.height;
    const hn = half - ch;
    const inv = Math.SQRT1_2;
    // 两条长边的 45° 斜面
    quad(w(wall.from, h - ch, -half), w(wall.to, h - ch, -half), w(wall.to, h, -hn), w(wall.from, h, -hn), dir(0, inv, -inv));
    quad(w(wall.from, h - ch, half), w(wall.to, h - ch, half), w(wall.to, h, hn), w(wall.from, h, hn), dir(0, inv, inv));
    // 两端面：矩形（到 h − ch）加顶角收窄的梯形
    for (const [u, sign] of [[wall.from, -1], [wall.to, 1]] as const) {
      cap(u, 0, h - ch, sign);
      quad(w(u, h - ch, -half), w(u, h - ch, half), w(u, h, hn), w(u, h, -hn), dir(sign, 0, 0));
    }
    // 立柱帽：每个"开口之间 / 墙端到第一个开口"的实心段上方
    const bounds = [wall.from, ...ops.flatMap((o) => [o.from, o.to]), wall.to];
    const caps: Array<[number, number]> = [];
    for (let i = 0; i < bounds.length; i += 2) {
      const a = bounds[i]!;
      const b = bounds[i + 1]!;
      if (b - a < 1e-6) continue;
      caps.push([Math.max(wall.from, a - rt.capMargin), Math.min(wall.to, b + rt.capMargin)]);
    }
    const dn = rt.capHalfDepth;
    const top = (u0: number, u1: number, n0: number, n1: number, y: number) => {
      if (u1 - u0 < 1e-6 || n1 - n0 < 1e-6) return;
      quad(w(u0, y, n0), w(u1, y, n0), w(u1, y, n1), w(u0, y, n1), dir(0, 1, 0));
    };
    let cursor = wall.from;
    for (const [c0, c1] of caps) {
      top(cursor, c0, -hn, hn, h);
      top(c0, c1, -hn, -dn, h); // 帽子两侧露出的扶手顶面
      top(c0, c1, dn, hn, h);
      const yc = h + rt.capHeight;
      top(c0, c1, -dn, dn, yc);
      quad(w(c0, h, -dn), w(c1, h, -dn), w(c1, yc, -dn), w(c0, yc, -dn), dir(0, 0, -1));
      quad(w(c0, h, dn), w(c1, h, dn), w(c1, yc, dn), w(c0, yc, dn), dir(0, 0, 1));
      quad(w(c0, h, -dn), w(c0, h, dn), w(c0, yc, dn), w(c0, yc, -dn), dir(-1, 0, 0));
      quad(w(c1, h, -dn), w(c1, h, dn), w(c1, yc, dn), w(c1, yc, -dn), dir(1, 0, 0));
      cursor = c1;
    }
    top(cursor, wall.to, -hn, hn, h);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  return geo;
}

export function boxGeometry(b: Box): THREE.BufferGeometry {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  return new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}

/** walls：每种饰面一个网格（灰泥、白漆木栏杆），只含布局里实际用到的饰面。 */
export type Shell = { group: THREE.Group; floors: THREE.Mesh[]; walls: THREE.Mesh[]; ceilings: THREE.Mesh };

/** 饰面 → 材质。 */
const FINISH_SLOT = { plaster: "wall", rail: "woodWhite" } as const;

/** planks：室内地板和露台用拼缝变体（参考场景不开：拼缝会抬高探针的方差）。 */
export function buildShell(layout: Layout, opts: { planks?: boolean } = {}): Shell {
  const planks = opts.planks ?? false;
  const group = new THREE.Group();
  group.name = "shell";
  const walls = (["plaster", "rail"] as const).flatMap((finish) => {
    const list = layout.walls.filter((w) => (w.finish ?? "plaster") === finish);
    if (list.length === 0) return [];
    const geo = mergeGeometries(list.map((w) => wallSurface(w, { railTop: finish === "rail" })));
    if (!geo) throw new Error(`shell: mergeGeometries failed for ${finish} walls (incompatible attributes)`);
    const mesh = new THREE.Mesh(geo, celDeferredMaterial(FINISH_SLOT[finish]));
    mesh.name = `walls-${finish}`;
    // 室内场景：墙和天花板必须投影，阳光才只能从门窗进来，窗格光斑才会出现。
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return [mesh];
  });

  // 天花板板精确等于房间矩形（与 shellSolidAt 一致，灯光探针依赖它），不向墙外悬出。
  const slabs = layout.rooms.flatMap((r) =>
    r.ceiling === null
      ? []
      : [
          boxGeometry({
            min: [r.rect.x0, r.ceiling, r.rect.z0],
            max: [r.rect.x1, r.ceiling + DIMS.ceilingSlab, r.rect.z1],
          }),
        ],
  );
  const ceilingGeo = mergeGeometries(slabs);
  if (!ceilingGeo) throw new Error("shell: mergeGeometries failed for ceilings (incompatible attributes)");
  const ceilings = new THREE.Mesh(ceilingGeo, celDeferredMaterial("ceiling"));
  ceilings.name = "ceilings";
  ceilings.castShadow = true;
  ceilings.receiveShadow = true;

  const floors = layout.rooms.map((r) => {
    const w = r.rect.x1 - r.rect.x0;
    const d = r.rect.z1 - r.rect.z0;
    const geo = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(r.rect.x0 + w / 2, 0, r.rect.z0 + d / 2);
    const normal = geo.getAttribute("normal");
    for (let i = 0; i < normal.count; i++) if (normal.getY(i) < 0.9) throw new Error(`floor ${r.id}: normal ${i} is not +y`);
    const mesh = new THREE.Mesh(geo, celDeferredMaterial(r.id === "terrace" ? "deck" : "floor", planks ? "planks" : "plain"));
    mesh.name = `floor-${r.id}`;
    mesh.receiveShadow = true;
    return mesh;
  });

  // 外壳是屏幕上最大、着色最贵的面（地板 16 个阴影取样点），而且大半被家具、窗帘、墙裙挡住：推迟到它们之后画（env/renderOrder.ts）。
  // 原来的先后是墙、天花板、地板；deferToTier 把它反过来，先地板后墙。材质必须是 celDeferredMaterial（depthFunc = LESS）。
  deferToTier("shell", [...walls, ceilings, ...floors]);
  group.add(...walls, ceilings, ...floors);
  return { group, floors, walls, ceilings };
}
