import { SHELF, type Layout, type Rect } from "../layout";
import { type AssetId } from "./assetSpecs";
import { type Placement } from "./placements";

/**
 * 书架上的东西怎么摆（纯函数，不碰 three.js；尺寸读 SHELF 和布局的书架矩形）。
 * 资产的几个平面见 blender/README.md 的"书架的几个平面"：书排的书脊前口在本地 z = +0.095，
 * 层板前沿在书架正面平面往里 3.5 cm，书脊再退 SHELF.row.setback → 书排原点在正面平面往里 ROW_BACK。
 */
const ROW_FRONT = 0.095; // 书排资产里书脊前口平面的本地 z（blender 的 BOOK_ROW_FRONT）
const BOARD_FRONT = 0.035; // 层板前沿比书架正面平面退进多少（blender 的 SHELF_BOARD_FRONT）
/** 书排原点比书架正面平面退进多少：0.035 + 0.04 + 0.095 = 0.17。 */
export const ROW_BACK = BOARD_FRONT + SHELF.row.setback + ROW_FRONT;
/** 垂叶绿植的盆心比层板前沿退进多少（≤ 0.10：藤从层板外面垂下去，见 blender/README.md 的"坐标"）。 */
const TRAILING_BACK = BOARD_FRONT + 0.08;
/** 半排的宽度（manifest：e 0.79、f 0.64）。e 靠左放（右端有一本斜靠的书），f 靠右放。 */
export const HALF_ROW = { book_row_e: 0.79, book_row_f: 0.64 } as const;
/** 两侧立板之间的净宽。 */
export const SHELF_CLEAR = SHELF.bay - 2 * SHELF.side;
/** 可以放摆件的格（见 shelfPlacements 的说明）里，大约每多少格有一格是"半排 + 摆件"；全部 55 格里约每 11 格一格。 */
const DECOR_EVERY = 6;
const SEED = 24; // 挑过的：5 件摆件（3 个画框、2 盆垂叶绿植）分在 5 个不同的跨里，e / f 都用到

const FULL = ["book_row_a", "book_row_b", "book_row_c", "book_row_d"] as const;
type Full = (typeof FULL)[number];

export type ShelfBay = {
  /** 属于哪个障碍物（bookshelf / bookshelf-west）、第几跨。 */
  obstacle: string;
  index: number;
  /** 跨的占地中心和朝向（正面朝 (sin yaw, cos yaw)）。 */
  x: number;
  z: number;
  yaw: number;
};

/** 确定性的整数哈希 → [0, 1)。不用 Math.random：同一个布局每次摆出来的书架必须一样（截图、帧哈希、测试都靠它）。 */
export function cellHash(bay: number, level: number, salt = 0): number {
  let h = (SEED + bay * 374761393 + level * 668265263 + salt * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** 北墙的书架矩形沿 x 切成 SHELF.bay 宽的跨（yaw 0，正面朝 +z）；西墙那一跨转 90°（正面朝 +x）。 */
export function shelfBays(layout: Layout): ShelfBay[] {
  const out: ShelfBay[] = [];
  const north = layout.obstacles.find((o) => o.id === "bookshelf");
  if (north) {
    const n = Math.round((north.rect.x1 - north.rect.x0) / SHELF.bay);
    for (let i = 0; i < n; i++) out.push({ obstacle: north.id, index: i, x: north.rect.x0 + SHELF.bay * (i + 0.5), z: (north.rect.z0 + north.rect.z1) / 2, yaw: 0 });
  }
  const west = layout.obstacles.find((o) => o.id === "bookshelf-west");
  if (west) {
    const n = Math.round((west.rect.z1 - west.rect.z0) / SHELF.bay);
    for (let i = 0; i < n; i++) out.push({ obstacle: west.id, index: i, x: (west.rect.x0 + west.rect.x1) / 2, z: west.rect.z0 + SHELF.bay * (i + 0.5), yaw: Math.PI / 2 });
  }
  return out;
}

const overlapsX = (r: Rect, x0: number, x1: number) => r.x0 < x1 && x0 < r.x1;

/**
 * 书架（每跨一件 bookshelf_bay）和每层层板上的东西。
 *   每格一排书：a–d 里按哈希挑，不和左边一跨同层、下面一层同跨的那排重样；
 *   可以放摆件的格里约每 6 格有一格换成半排（e 靠左 / f 靠右）+ 空出那一半上的一件摆件（画框 / 垂叶绿植轮流）。
 * 不放摆件的格：
 *   北墙第 0 跨（西墙那一跨挡在它前面，垂下来的藤会插进去）和西墙那一跨；
 *   梯子的 x 范围碰到的跨（梯子靠在那里）；
 * 垂叶绿植只放 levels[2]、levels[3]（藤垂 0.6 m：放 levels[1] 藤尾会搭到矮柜台口上；再高就看不见了），别的层轮到它时改放画框；
 * 摆件放在离壁灯（跨缝上）远的那一半：跨的哪一侧有壁灯，半排就靠那一侧。
 */
export function shelfPlacements(layout: Layout): Placement[] {
  const out: Placement[] = [];
  const bays = shelfBays(layout);
  const ladder = layout.obstacles.find((o) => o.id === "ladder")?.rect;
  const sconceXs = layout.decor.filter((d) => d.asset === "sconce_wall").map((d) => d.pos.x);
  const dz = SHELF.depth / 2; // 跨中心 → 正面平面
  /** 跨的本地坐标（x 沿正面向右，z 朝房间）→ 世界。 */
  const place = (b: ShelfBay, asset: AssetId, lx: number, y: number, lz: number, replaces: string | null = null): Placement => {
    const c = Math.cos(b.yaw);
    const s = Math.sin(b.yaw);
    return { asset, x: b.x + lx * c + lz * s, y, z: b.z - lx * s + lz * c, yaw: b.yaw, replaces };
  };
  const chosen = new Map<string, Full>();
  let lastWasPlant = true; // 第一件摆件是画框
  for (const [bi, b] of bays.entries()) {
    out.push(place(b, "bookshelf_bay", 0, 0, 0, b.obstacle));
    const north = b.yaw === 0;
    const x0 = b.x - SHELF.bay / 2;
    const x1 = b.x + SHELF.bay / 2;
    const noDecor = !north || b.index === 0 || (ladder !== undefined && overlapsX(ladder, x0, x1));
    const sconceLeft = north && sconceXs.some((x) => Math.abs(x - x0) < 0.2);
    const sconceRight = north && sconceXs.some((x) => Math.abs(x - x1) < 0.2);
    SHELF.levels.forEach((y, k) => {
      if (!noDecor && cellHash(bi, k) < 1 / DECOR_EVERY) {
        // 半排靠有壁灯的一侧（摆件在另一半）；两侧都没有壁灯就由哈希决定
        const rowLeft = sconceLeft ? true : sconceRight ? false : cellHash(bi, k, 1) < 0.5;
        const row = rowLeft ? "book_row_e" : "book_row_f";
        const w = HALF_ROW[row];
        const off = (SHELF.row.width - w) / 2;
        out.push(place(b, row, rowLeft ? -off : off, y, dz - ROW_BACK));
        // 空出的那一半：从半排的内端到另一侧立板
        const edge = rowLeft ? -off + w / 2 : off - w / 2;
        const side = rowLeft ? SHELF_CLEAR / 2 : -SHELF_CLEAR / 2;
        const cx = (edge + side) / 2;
        const plant = !lastWasPlant && (k === 2 || k === 3);
        lastWasPlant = plant;
        if (plant) out.push(place(b, "plant_trailing", cx, y, dz - TRAILING_BACK));
        else out.push(place(b, "picture_frame", cx, y, dz - ROW_BACK));
        return;
      }
      const left = bi > 0 && bays[bi - 1]!.obstacle === b.obstacle ? chosen.get(`${bi - 1}|${k}`) : undefined;
      const below = chosen.get(`${bi}|${k - 1}`);
      const options = FULL.filter((r) => r !== left && r !== below);
      const row = options[Math.floor(cellHash(bi, k, 2) * options.length)]!;
      chosen.set(`${bi}|${k}`, row);
      out.push(place(b, row, 0, y, dz - ROW_BACK));
    });
  }
  return out;
}
