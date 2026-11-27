import { describe, expect, it } from "vitest";
import { LAYOUT, type Seat } from "../layout";
import { type AssetId } from "./assetSpecs";
import { PROP_GAP, PROP_MARGIN, PROP_REACH, boxOf, corners, decorOn, onSurface, seatPropTable, surfaceInFront } from "./seatProps";

const study = LAYOUT.seats.filter((s) => s.kind === "study");
const table = seatPropTable(LAYOUT);

/** 道具中心在座位坐标系里的位置：along = 沿座位朝向，lat = 横向（右手为正）。 */
const local = (seat: Seat, p: { x: number; z: number }) => {
  const dx = p.x - seat.pos.x;
  const dz = p.z - seat.pos.z;
  return { along: dx * Math.sin(seat.yaw) + dz * Math.cos(seat.yaw), lat: -dx * Math.cos(seat.yaw) + dz * Math.sin(seat.yaw) };
};
const overlap = (a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>, gap: number) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.z0 < b.z1 + gap && b.z0 < a.z1 + gap;

describe("seat props (open notebook + cup on a held seat)", () => {
  it("every study seat has a table in front of it and gets props", () => {
    expect(study.length).toBe(24);
    for (const s of study) {
      expect(surfaceInFront(s, LAYOUT), s.id).not.toBeNull();
      expect(table.has(s.id), s.id).toBe(true);
    }
    expect([...table.keys()].every((id) => LAYOUT.seats.find((s) => s.id === id)?.kind === "study")).toBe(true);
  });

  it("window seats use the window counter, long-table seats their table, reading seats the side table", () => {
    for (const s of study) {
      const want = s.group === "win" ? "counter-window" : s.group === "tblA" ? "table-a" : s.group === "tblB" ? "table-b" : "side-table";
      expect(table.get(s.id)!.surface.id, s.id).toBe(want);
    }
  });

  it("props lie inside the table top, at table height, right in front of the seat", () => {
    for (const s of study) {
      const p = table.get(s.id)!;
      const items = p.bookOnSeat ? [p.cup] : [p.book, p.cup];
      for (const it of items) {
        expect(it.y, `${s.id} ${it.asset}`).toBeCloseTo(p.surface.height, 6);
        for (const c of corners(it.asset, it.x, it.z, it.yaw)) expect(onSurface(p.surface, c, PROP_MARGIN - 1e-9), `${s.id} ${it.asset} corner off the table`).toBe(true);
        const l = local(s, it);
        expect(l.along, `${s.id} ${it.asset} is in front`).toBeGreaterThan(0.2);
        expect(l.along, `${s.id} ${it.asset} within reach`).toBeLessThan(PROP_REACH + 0.3);
        expect(Math.abs(l.lat), `${s.id} ${it.asset} lateral offset`).toBeLessThan(0.45);
      }
      if (!p.bookOnSeat) expect(Math.abs(local(s, p.book).lat), `${s.id} the notebook is centred on the seat`).toBeLessThanOrEqual(0.12 + 1e-9);
    }
  });

  it("props never overlap the decor already on that table, nor each other, nor the props of another seat on the same table", () => {
    const placed = [...table.values()];
    for (const p of placed) {
      const decor = decorOn(p.surface, LAYOUT.decor).map((d) => ({ id: d.id, box: boxOf(d.asset as AssetId, d.pos.x, d.pos.z, d.yaw) }));
      const mine = (p.bookOnSeat ? [p.cup] : [p.book, p.cup]).map((it) => boxOf(it.asset, it.x, it.z, it.yaw));
      for (const b of mine) for (const d of decor) expect(overlap(b, d.box, PROP_GAP - 1e-9), `${p.seatId} hits ${d.id}`).toBe(false);
      if (mine.length === 2) expect(overlap(mine[0]!, mine[1]!, PROP_GAP - 1e-9), `${p.seatId} book vs cup`).toBe(false);
      for (const q of placed) {
        if (q === p || q.surface.id !== p.surface.id) continue;
        const theirs = (q.bookOnSeat ? [q.cup] : [q.book, q.cup]).map((it) => boxOf(it.asset, it.x, it.z, it.yaw));
        for (const a of mine) for (const b of theirs) expect(overlap(a, b, 0), `${p.seatId} vs ${q.seatId}`).toBe(false);
      }
    }
  });

  it("the window counter and long tables get the notebook on the table; only the four reading armchairs (tiny round table with a book stack in the middle) get it on the cushion", () => {
    const onSeat = [...table.values()].filter((p) => p.bookOnSeat).map((p) => p.seatId).sort();
    expect(onSeat).toEqual(["read-e", "read-n", "read-s", "read-w"]);
    for (const id of onSeat) {
      const p = table.get(id)!;
      const s = study.find((x) => x.id === id)!;
      expect(p.book.x).toBeCloseTo(s.pos.x, 6);
      expect(p.book.z).toBeCloseTo(s.pos.z, 6);
      expect(p.book.y).toBeGreaterThan(s.seatHeight);
      expect(p.book.y).toBeLessThan(s.seatHeight + 0.05);
    }
  });

  it("the notebook faces the sitter (yaw = seat yaw + pi, slightly turned) like the coffee-table book", () => {
    for (const p of table.values()) {
      const s = study.find((x) => x.id === p.seatId)!;
      const d = Math.atan2(Math.sin(p.book.yaw - s.yaw - Math.PI), Math.cos(p.book.yaw - s.yaw - Math.PI));
      expect(Math.abs(d), p.seatId).toBeLessThan(0.1);
    }
  });
});
