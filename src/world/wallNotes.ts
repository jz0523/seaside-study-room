import * as THREE from "three";
import { DIMS, TRIM, type Layout } from "../layout";
import { NOTE_PALETTE } from "../env/palette";

/**
 * 分享墙的 3D 贴片（M4 批次 D；规格 6.4）：休息室东墙软木板上的便利贴缩略图。
 *
 * - 贴片上不渲染文字：每张一个略带旋转（±NOTE.tilt）的小方片（5 种便利贴色，env/palette.ts 的 NOTE_PALETTE），
 *   上面 3–4 道浅色"字迹"横线和一颗小图钉。
 * - 全部贴片合成一个网格、一次绘制调用（不受光的平涂，顶点色），不描边、不投影、不进阴影贴图（静态阴影早就烘好了，加进来也不会更新）。
 * - 位置在软木板以内排成不重叠的错落网格（noteSlots，纯函数，有单测）：COLS × ROWS 个格子，奇数列整体错开半格的一小截，
 *   每张在格子里再按自己 id 的哈希挪一点、转一点（同一张贴片每次重建都在同样的角度）。
 * - 片离板面 NOTE.lift（≥ 2 mm），字迹线和图钉再往外各让一点：共面的面错开，不靠绘制先后。
 * - 新的在前：调用方传 wallItems() 的结果（玩家的新便利贴在前、然后是预置的），这里取前 NOTE_MAX 张。张贴或删除后调用方重建（rebuild）。
 */
export const NOTE = {
  /** 方片边长（m）。 */
  size: 0.24,
  /** 最大旋转（弧度，±6°）。 */
  tilt: (6 * Math.PI) / 180,
  /** 格子：7 列 × 3 行。 */
  cols: 7,
  rows: 3,
  /** 离软木板边（不含木框）至少多远（m）。 */
  margin: 0.05,
  /** 奇数列整体往下错开多少（m），每张在格子里最多再挪多少（m）。 */
  stagger: 0.05,
  jitter: 0.018,
  /** 片离板面、字迹线离板面、图钉离板面（m）。 */
  lift: 0.004,
  inkLift: 0.0055,
  pinLift: 0.007,
  /** 字迹线的粗细（m）、离片边的留白（m）、图钉半径（m）。 */
  ink: 0.012,
  inkPad: 0.035,
  pin: 0.016,
} as const;
/** 墙上最多贴多少张（规格："最多约 20 张"）。 */
export const NOTE_MAX = 20;

export type NoteSlot = {
  /** 方片中心：沿墙（z）、高度（y）。 */
  z: number;
  y: number;
  /** 绕墙面法线的旋转（弧度，正 = 逆时针，从房间里看）。 */
  angle: number;
};

/** 软木板的板面（不含木框）：沿墙 z0–z1、高 y0–y1、板面所在的 x（房间一侧，休息室在东墙的西侧）。 */
export type Board = { z0: number; z1: number; y0: number; y1: number; x: number };

export function corkBoard(layout: Layout): Board {
  const east = layout.walls.find((w) => w.id === "lounge-e");
  const spot = layout.spots.find((p) => p.id === "wall");
  if (!east || !spot) throw new Error('wallNotes: the layout needs wall "lounge-e" and spot "wall"');
  const K = TRIM.cork;
  return { z0: spot.stand.z - K.width / 2, z1: spot.stand.z + K.width / 2, y0: K.y0, y1: K.y0 + K.height, x: east.at - DIMS.wallThickness / 2 - K.proud };
}

/** 字符串 → [0, 1) 的确定的伪随机数（FNV-1a；salt 区分同一个 id 的几个用途）。 */
export function hash01(id: string, salt: number): number {
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 每张贴片的位置和角度（按 ids 的顺序填格子：从左上开始一行一行往右）。超过 NOTE_MAX 的不排。 */
export function noteSlots(ids: readonly string[], board: Board): NoteSlot[] {
  const n = Math.min(ids.length, NOTE_MAX, NOTE.cols * NOTE.rows);
  const cw = (board.z1 - board.z0 - 2 * NOTE.margin) / NOTE.cols;
  const ch = (board.y1 - board.y0 - 2 * NOTE.margin - NOTE.stagger) / NOTE.rows;
  const out: NoteSlot[] = [];
  for (let i = 0; i < n; i++) {
    const id = ids[i]!;
    const col = i % NOTE.cols;
    const row = Math.floor(i / NOTE.cols);
    const jz = (hash01(id, 1) * 2 - 1) * NOTE.jitter;
    const jy = (hash01(id, 2) * 2 - 1) * NOTE.jitter;
    const z = board.z0 + NOTE.margin + cw * (col + 0.5) + jz;
    // 从上往下排：第 0 行在最上面；奇数列往下错开 stagger
    const y = board.y1 - NOTE.margin - ch * (row + 0.5) - (col % 2 ? NOTE.stagger : 0) + jy;
    out.push({ z, y, angle: (hash01(id, 3) * 2 - 1) * NOTE.tilt });
  }
  return out;
}

/** 旋转之后的方片在墙面上占的轴对齐范围的半宽（m）。 */
export const noteHalfExtent = (angle: number): number => (NOTE.size / 2) * (Math.abs(Math.cos(angle)) + Math.abs(Math.sin(angle)));

export type NoteInput = { id: string; color: number };

/**
 * 全部贴片的几何体（不建索引；每个顶点一个颜色，线性空间）。墙面朝 −x（房间在西侧）：局部坐标 u 沿 +z（从房间里看向右）、v 沿 +y。
 */
export function buildNotesGeometry(notes: readonly NoteInput[], board: Board): THREE.BufferGeometry {
  const slots = noteSlots(
    notes.map((n) => n.id),
    board,
  );
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  const ink = new THREE.Color();
  const inkBase = new THREE.Color(NOTE_PALETTE.ink);
  // 一个旋转过的矩形（局部 u0–u1、v0–v1，相对方片中心），离板面 lift
  const quad = (s: NoteSlot, u0: number, u1: number, v0: number, v1: number, lift: number, color: THREE.Color) => {
    const cs = Math.cos(s.angle);
    const sn = Math.sin(s.angle);
    const x = board.x - lift;
    const at = (u: number, v: number) => [x, s.y + u * sn + v * cs, s.z + u * cs - v * sn];
    const a = at(u0, v0);
    const b = at(u1, v0);
    const d = at(u0, v1);
    const e = at(u1, v1);
    // (u 方向, v 方向) 的逆时针顺序 → 法线朝 −x
    for (const p of [a, b, d, d, b, e]) {
      pos.push(p[0]!, p[1]!, p[2]!);
      col.push(color.r, color.g, color.b);
    }
  };
  const disc = (s: NoteSlot, u: number, v: number, r: number, lift: number, color: THREE.Color) => {
    const cs = Math.cos(s.angle);
    const sn = Math.sin(s.angle);
    const x = board.x - lift;
    const cy = s.y + u * sn + v * cs;
    const cz = s.z + u * cs - v * sn;
    const K = 8;
    for (let k = 0; k < K; k++) {
      const t0 = (k / K) * Math.PI * 2;
      const t1 = ((k + 1) / K) * Math.PI * 2;
      // 中心、t0、t1：从房间里看逆时针（+z 向右、+y 向上）→ 法线朝 −x
      for (const [dz, dy] of [
        [0, 0],
        [Math.cos(t0) * r, Math.sin(t0) * r],
        [Math.cos(t1) * r, Math.sin(t1) * r],
      ] as const) {
        pos.push(x, cy + dy, cz + dz);
        col.push(color.r, color.g, color.b);
      }
    }
  };
  const h = NOTE.size / 2;
  slots.forEach((s, i) => {
    const note = notes[i]!;
    c.setHex(NOTE_PALETTE.notes[note.color] ?? NOTE_PALETTE.notes[0]);
    quad(s, -h, h, -h, h, NOTE.lift, c);
    // 字迹：3 或 4 道，最后一道短一些；从图钉下面开始往下排
    ink.copy(c).lerp(inkBase, 0.35);
    const lines = hash01(note.id, 4) < 0.5 ? 3 : 4;
    const top = h - NOTE.inkPad - 0.02;
    const step = (2 * h - 2 * NOTE.inkPad - 0.02) / 4;
    for (let k = 0; k < lines; k++) {
      const last = k === lines - 1;
      const len = (2 * h - 2 * NOTE.inkPad) * (last ? 0.45 + 0.25 * hash01(note.id, 5 + k) : 0.8 + 0.2 * hash01(note.id, 5 + k));
      const v = top - k * step;
      quad(s, -h + NOTE.inkPad, -h + NOTE.inkPad + len, v - NOTE.ink / 2, v + NOTE.ink / 2, NOTE.inkLift, ink);
    }
    c.setHex(NOTE_PALETTE.pins[i % NOTE_PALETTE.pins.length]!);
    disc(s, 0, h - 0.022, NOTE.pin, NOTE.pinLift, c);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

export type WallNotesMesh = {
  /** 放进场景的网格（对象本身不换：拾取器登记的就是它）。 */
  mesh: THREE.Mesh;
  /** 换上这一组便利贴（取前 NOTE_MAX 张）。 */
  rebuild(notes: readonly NoteInput[]): void;
  /** 现在墙上有几张。 */
  count(): number;
};

/** 墙上的贴片网格：一个网格、一次绘制调用。 */
export function createWallNotes(layout: Layout, notes: readonly NoteInput[]): WallNotesMesh {
  const board = corkBoard(layout);
  const material = new THREE.MeshBasicMaterial({ name: "flat.notes", vertexColors: true, fog: false });
  const mesh = new THREE.Mesh(buildNotesGeometry(notes.slice(0, NOTE_MAX), board), material);
  mesh.name = "wall-notes_nocast";
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  let n = Math.min(notes.length, NOTE_MAX);
  return {
    mesh,
    rebuild(next) {
      const old = mesh.geometry;
      mesh.geometry = buildNotesGeometry(next.slice(0, NOTE_MAX), board);
      old.dispose();
      n = Math.min(next.length, NOTE_MAX);
    },
    count: () => n,
  };
}
