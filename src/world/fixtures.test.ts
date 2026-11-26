import { describe, expect, it } from "vitest";
import { LAYOUT } from "../layout";
import { FIXTURES } from "./fixtures";

describe("fixtures", () => {
  it("pins the documented pick radii", () => {
    expect(FIXTURES.chair.pickRadius).toBe(0.35);
    expect(FIXTURES.chairLow.pickRadius).toBe(0.35);
    expect(FIXTURES.armchair.pickRadius).toBe(0.52); // 盖住真模型的半对角 0.507（椅背、扶手外侧也点得中）
    expect(FIXTURES.stool.pickRadius).toBe(0.35);
    expect(FIXTURES.bean.pickRadius).toBe(0.5);
    expect(FIXTURES.sofa.pickRadius).toBe(0.75);
    expect(FIXTURES.lounger.pickRadius).toBe(1.15);
  });
  it("fixtures whose seat is part of a larger piece put the hover ring at the approach point", () => {
    for (const f of ["sofa", "bean", "lounger"] as const) expect(FIXTURES[f].ringAt).toBe("approach");
    for (const f of ["chair", "chairLow", "armchair", "stool"] as const) expect(FIXTURES[f].ringAt).toBe("seat");
  });
  it("every seat in the layout uses a known fixture and groups never mix fixtures", () => {
    const byGroup = new Map<string, string>();
    for (const s of LAYOUT.seats) {
      expect(FIXTURES[s.fixture]).toBeDefined();
      expect(byGroup.get(s.group) ?? s.fixture).toBe(s.fixture);
      byGroup.set(s.group, s.fixture);
    }
  });
});
