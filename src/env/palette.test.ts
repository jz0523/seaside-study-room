import { describe, expect, it } from "vitest";
import { AVATAR_PALETTE, FLAT, NO_CAST_SLOTS, NO_OUTLINE_SLOTS, PENUMBRA, PENUMBRA_SLOTS, SHEER_SLOTS, SLOTS, WOOD_SLOTS, type Cel, type SlotName, type Tone2 } from "./palette";

const rgb = (hex: number) => ({ r: (hex >> 16) & 255, g: (hex >> 8) & 255, b: hex & 255 });
const luma = (hex: number) => {
  const { r, g, b } = rgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const entries = Object.entries(SLOTS) as Array<[SlotName, Cel]>;
/** 冷色或中性槽位：不要求 R ≥ B。 */
const COOL: ReadonlySet<SlotName> = new Set(["fabricSage", "leaf", "petalBlue", "petalLilac", "bookBlue", "bookTeal", "seaCloth", "refGrey", "placeholder", "placeholderAvatar", "clothMist"]);

describe("sheer slots", () => {
  it("fabricSheer is the brightest cloth: its shade band is lighter than the cream curtain and its deep band is at least luma 205", () => {
    expect(luma(SLOTS.fabricSheer.shade)).toBeGreaterThan(luma(SLOTS.fabricCream.shade) + 15);
    expect(luma(SLOTS.fabricSheer.deep)).toBeGreaterThanOrEqual(205);
    expect(luma(SLOTS.fabricSheer.lit)).toBeGreaterThanOrEqual(235);
  });
  it("sheer slots do not cast and are not outlined, and are exactly the slots celFor gives the sheer variant", () => {
    expect([...NO_CAST_SLOTS]).toEqual(["fabricSheer", "fabricSheerFold"]);
    expect([...NO_OUTLINE_SLOTS]).toEqual(["fabricSheer", "fabricSheerFold"]);
    expect([...SHEER_SLOTS]).toEqual(["fabricSheer", "fabricSheerFold"]);
  });
  it("fabricSheerFold (pleat valleys) is a darker step of the sheer: every band is darker than the same band of fabricSheer, and the valley stays light (deep luma >= 170)", () => {
    for (const band of ["lit", "shade", "deep"] as const) expect(luma(SLOTS.fabricSheerFold[band]), band).toBeLessThan(luma(SLOTS.fabricSheer[band]));
    expect(SLOTS.fabricSheerFold).toEqual({ lit: 0xf2d3a4, shade: 0xe6bd88, deep: 0xd9ab74 });
    expect(luma(SLOTS.fabricSheerFold.deep)).toBeGreaterThanOrEqual(170); // 褶谷只是更深一档，不是灰
  });
  it("woodPanel (the counter's back panel) is a wood slot whose deep band reads like the reference (#b06521 on the north-facing panel of ref 2): within 25 per channel", () => {
    const d = rgb(SLOTS.woodPanel.deep);
    const ref = rgb(0xb06521);
    expect(Math.max(Math.abs(d.r - ref.r), Math.abs(d.g - ref.g), Math.abs(d.b - ref.b))).toBeLessThanOrEqual(25);
    expect(WOOD_SLOTS.has("woodPanel")).toBe(true);
    expect(luma(SLOTS.woodPanel.deep)).toBeGreaterThan(luma(SLOTS.woodDark.deep));
  });
});

describe("acceptance round 6: whites stay white in back-light, the rail is white paint", () => {
  it("porcelain and white petals are the brightest things in the room even in the deep band (seen from inside, the vases are always back-lit): deep luma >= 226 for ceramic, >= 224 for petalWhite, shade >= 232, and the blue petals' deep band is #8fb0e0", () => {
    expect(luma(SLOTS.ceramic.deep)).toBeGreaterThanOrEqual(226);
    expect(luma(SLOTS.ceramic.shade)).toBeGreaterThanOrEqual(232);
    expect(luma(SLOTS.petalWhite.deep)).toBeGreaterThanOrEqual(224);
    expect(luma(SLOTS.petalWhite.shade)).toBeGreaterThanOrEqual(232);
    expect(SLOTS.petalWhite.shade).toBe(0xf3f0e2);
    expect(SLOTS.petalWhite.deep).toBe(0xe6e2d0);
    expect(SLOTS.petalBlue.deep).toBe(0x8fb0e0);
    expect(SLOTS.ceramic.shade).toBe(0xf2ebdc);
  });
  it("the white-painted rail separates from the sand by hue, not by darkness: shade and deep are near-neutral (R−B <= 20, sand dry is 63), light (luma >= 200), and the deep band is slightly cool", () => {
    const sand = rgb(FLAT.sandDry);
    expect(sand.r - sand.b).toBeGreaterThanOrEqual(60);
    for (const band of ["shade", "deep"] as const) {
      const c = rgb(SLOTS.woodWhite[band]);
      expect(c.r - c.b, band).toBeLessThanOrEqual(20);
      expect(luma(SLOTS.woodWhite[band]), band).toBeGreaterThanOrEqual(200);
    }
    expect(SLOTS.woodWhite.shade).toBe(0xe6dfd6);
    expect(SLOTS.woodWhite.deep).toBe(0xd3ccc9);
    const d = rgb(SLOTS.woodWhite.deep);
    expect(d.b - d.g).toBeGreaterThan(-6); // 阴影偏冷：蓝与绿几乎一样高，不再是偏黄的米色
  });
});

describe("M2b: table top and book spines", () => {
  it("woodTable is a wood slot with the counter's warm penumbra (the table top catches leaf shadows like the counter does); sunlit it is woodHoney, out of the sun it is the lightest wood in the room (M2b round 1: the reference's table tops are its brightest wood)", () => {
    expect(SLOTS.woodTable.lit).toBe(SLOTS.woodHoney.lit);
    for (const band of ["shade", "deep"] as const) {
      expect(luma(SLOTS.woodTable[band]) - luma(SLOTS.woodHoney[band]), band).toBeGreaterThanOrEqual(15);
      expect(luma(SLOTS.woodTable[band]) - luma(SLOTS.woodHoney[band]), band).toBeLessThanOrEqual(30);
    }
    expect(luma(SLOTS.woodTable.deep)).toBeGreaterThanOrEqual(luma(SLOTS.woodHoney.shade) - 6); // 桌面最暗的一档也和别的木头的 shade 差不多亮
    expect(WOOD_SLOTS.has("woodTable")).toBe(true);
    expect([...PENUMBRA_SLOTS]).toContain("woodTable");
    expect(PENUMBRA.woodTable).toBe(PENUMBRA.woodCounter);
  });
  it("the six spine colours read apart in the shade band (books on the north wall are never sunlit): pairwise max channel difference >= 28, shade luma within 150-215 (not black, not brighter than the wall), deep still a colour (luma >= 120)", () => {
    const SPINES = ["bookBlue", "bookRose", "bookOchre", "bookTeal", "bookWine", "fabricCream"] as const;
    for (let i = 0; i < SPINES.length; i++)
      for (let j = i + 1; j < SPINES.length; j++) {
        const a = rgb(SLOTS[SPINES[i]!].shade);
        const b = rgb(SLOTS[SPINES[j]!].shade);
        expect(Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b)), `${SPINES[i]} vs ${SPINES[j]}`).toBeGreaterThanOrEqual(28);
      }
    for (const s of SPINES) {
      expect(luma(SLOTS[s].shade), s).toBeGreaterThanOrEqual(150);
      expect(luma(SLOTS[s].shade), s).toBeLessThanOrEqual(215);
      expect(luma(SLOTS[s].deep), s).toBeGreaterThanOrEqual(120);
      expect(luma(SLOTS[s].shade), s).toBeLessThan(luma(SLOTS.wall.shade));
    }
  });
});

describe("M2c: lounge and terrace cloth, the palm trunk", () => {
  it("linen is a cream that reads against the cream wall: every band darker than the wall's and greyer (smaller R-B) than fabricCream, but warmer than woodWhite and still light (shade luma >= 195)", () => {
    for (const band of ["lit", "shade", "deep"] as const) {
      expect(luma(SLOTS.linen[band]), band).toBeLessThan(luma(SLOTS.wall[band]) - 4);
      const l = rgb(SLOTS.linen[band]);
      const w = rgb(SLOTS.woodWhite[band]);
      expect(l.r - l.b, `${band} warmer than woodWhite`).toBeGreaterThan(w.r - w.b + 10);
    }
    const [l, c] = [rgb(SLOTS.linen.shade), rgb(SLOTS.fabricCream.shade)];
    expect(l.r - l.b).toBeLessThan(c.r - c.b);
    expect(luma(SLOTS.linen.shade)).toBeGreaterThanOrEqual(195);
  });
  it("seaCloth grows out of the near-shore water: a blue-green (G and B above R in every band) that is greyer than FLAT.seaGreen and darker than the wall, so it is the room's cool accent", () => {
    const sat = (hex: number) => {
      const { r, g, b } = rgb(hex);
      return (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(r, g, b);
    };
    for (const band of ["lit", "shade", "deep"] as const) {
      const c = rgb(SLOTS.seaCloth[band]);
      expect(Math.min(c.g, c.b) - c.r, band).toBeGreaterThanOrEqual(30);
      expect(Math.abs(c.g - c.b), `${band}: between green and blue`).toBeLessThanOrEqual(12);
      expect(sat(SLOTS.seaCloth[band]), band).toBeLessThan(sat(FLAT.seaGreen) * 0.7);
      expect(luma(SLOTS.seaCloth[band]), band).toBeLessThan(luma(SLOTS.wall[band]));
    }
  });
  it("palmTrunk is a grey-brown: lighter and greyer than woodDark in every band", () => {
    for (const band of ["lit", "shade", "deep"] as const) {
      const [p, d] = [rgb(SLOTS.palmTrunk[band]), rgb(SLOTS.woodDark[band])];
      expect(luma(SLOTS.palmTrunk[band]), band).toBeGreaterThan(luma(SLOTS.woodDark[band]) + 15);
      expect(p.r - p.b, band).toBeLessThan(d.r - d.b);
    }
  });
});

describe("M3: the avatar's default colours", () => {
  it("skin is a warm light tone whose shade and deep bands go peach, not grey: R > G > B in every band, R - B grows from lit to deep, and the shade stays light (luma >= 190)", () => {
    const gap = (hex: number) => rgb(hex).r - rgb(hex).b;
    for (const band of ["lit", "shade", "deep"] as const) {
      const c = rgb(SLOTS.skin[band]);
      expect(c.r, band).toBeGreaterThan(c.g);
      expect(c.g, band).toBeGreaterThan(c.b);
    }
    expect(gap(SLOTS.skin.shade)).toBeGreaterThan(gap(SLOTS.skin.lit) + 15);
    expect(gap(SLOTS.skin.deep)).toBeGreaterThanOrEqual(gap(SLOTS.skin.shade));
    expect(luma(SLOTS.skin.shade)).toBeGreaterThanOrEqual(190);
  });
  it("the cream top reads against the skin in every band (>= 15 luma lighter: a sleeve does not melt into the arm; at least 24 in the two back-lit bands the player mostly sees), where fabricCream and linen would not (within 15 of the skin in the shade band)", () => {
    for (const band of ["lit", "shade", "deep"] as const) expect(luma(SLOTS.clothCream[band]) - luma(SLOTS.skin[band]), band).toBeGreaterThanOrEqual(15);
    for (const other of ["fabricCream", "linen"] as const) expect(Math.abs(luma(SLOTS[other].shade) - luma(SLOTS.skin.shade)), other).toBeLessThan(15);
    for (const band of ["shade", "deep"] as const) expect(luma(SLOTS.clothCream[band]) - luma(SLOTS.skin[band]), band).toBeGreaterThanOrEqual(24);
    const c = rgb(SLOTS.clothCream.shade);
    expect(c.r - c.b).toBeGreaterThanOrEqual(40); // 仍然是奶油色，不是白
  });
  it("the mist-blue trousers grow out of bookBlue: the same hue order (B > G > R), greyer and darker in every band", () => {
    const sat = (hex: number) => {
      const { r, g, b } = rgb(hex);
      return (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(r, g, b);
    };
    for (const band of ["lit", "shade", "deep"] as const) {
      const c = rgb(SLOTS.clothMist[band]);
      expect(c.b, band).toBeGreaterThan(c.g);
      expect(c.g, band).toBeGreaterThan(c.r);
      expect(luma(SLOTS.clothMist[band]), band).toBeLessThan(luma(SLOTS.bookBlue[band]));
      expect(sat(SLOTS.clothMist[band]), band).toBeLessThanOrEqual(sat(SLOTS.bookBlue[band]) + 0.02);
    }
  });
  it("hair is a warm brown that is not a black blob from behind (deep luma >= 75) and still darker than the honey wood it stands in front of; the face ink is the darkest slot; the blush is the skin of the same band pushed toward pink, only a little darker (8-20 luma)", () => {
    const h = rgb(SLOTS.hairBrown.shade);
    expect(h.r > h.g && h.g > h.b).toBe(true);
    expect(luma(SLOTS.hairBrown.deep)).toBeGreaterThanOrEqual(75);
    for (const band of ["lit", "shade", "deep"] as const) expect(luma(SLOTS.hairBrown[band]), band).toBeLessThan(luma(SLOTS.woodHoney[band]) - 25);
    for (const [name, c] of entries) if (name !== "faceInk") expect(luma(c.deep), name).toBeGreaterThan(luma(SLOTS.faceInk.lit));
    for (const band of ["lit", "shade", "deep"] as const) {
      const [b, s] = [rgb(SLOTS.blush[band]), rgb(SLOTS.skin[band])];
      const d = luma(SLOTS.skin[band]) - luma(SLOTS.blush[band]);
      expect(d, band).toBeGreaterThanOrEqual(8);
      expect(d, band).toBeLessThanOrEqual(20);
      expect(s.g - b.g, `${band}: less green than the skin`).toBeGreaterThanOrEqual(10);
      expect(Math.abs(s.r - b.r), `${band}: same red`).toBeLessThanOrEqual(2);
    }
  });
});

describe("palette contract", () => {
  it("every slot steps down lit → shade → deep by at least 6 luma", () => {
    for (const [name, c] of entries) {
      expect(luma(c.lit) - luma(c.shade), `${name} lit−shade`).toBeGreaterThanOrEqual(6);
      expect(luma(c.shade) - luma(c.deep), `${name} shade−deep`).toBeGreaterThanOrEqual(6);
    }
  });
  it("no colour clips: every channel ≤ 250 (so the gate's ≥ 253 check only ever sees bugs)", () => {
    const all: Array<[string, number]> = [
      ...entries.flatMap(([n, c]): Array<[string, number]> => [[`${n}.lit`, c.lit], [`${n}.shade`, c.shade], [`${n}.deep`, c.deep]]),
      ...Object.entries(FLAT),
    ];
    for (const [name, hex] of all) {
      const { r, g, b } = rgb(hex);
      expect(Math.max(r, g, b), name).toBeLessThanOrEqual(250);
    }
  });
  it("no dead black: every band of every slot has luma ≥ 60", () => {
    for (const [name, c] of entries) expect(luma(c.deep), name).toBeGreaterThanOrEqual(60);
  });
  it("warm slots never turn bluish in shade (R ≥ B in all three bands)", () => {
    for (const [name, c] of entries) {
      if (COOL.has(name)) continue;
      for (const hex of [c.lit, c.shade, c.deep]) expect(rgb(hex).r, name).toBeGreaterThanOrEqual(rgb(hex).b);
    }
  });
  // 下面几条来自参考图的实测（计划第 0.5 节）：主色是饱和的蜂蜜色木头，明暗对比大，天和海是饱和的蓝。
  it("reference — wood is saturated honey and its sunlit / shaded sides are far apart", () => {
    for (const slot of ["woodHoney", "floor"] as const) {
      const s = rgb(SLOTS[slot].shade);
      expect(luma(SLOTS[slot].lit) - luma(SLOTS[slot].shade), `${slot} lit−shade`).toBeGreaterThanOrEqual(45);
      expect(luma(SLOTS[slot].lit) - luma(SLOTS[slot].shade), `${slot} lit−shade`).toBeLessThanOrEqual(85);
      expect(s.r - s.b, `${slot} shade R−B`).toBeGreaterThanOrEqual(90);
      expect(luma(SLOTS[slot].shade), `${slot} shade luma`).toBeGreaterThanOrEqual(135);
      expect(luma(SLOTS[slot].shade), `${slot} shade luma`).toBeLessThanOrEqual(170);
    }
  });
  it("reference — plaster and curtains are warm cream, lighter than the wood around them", () => {
    for (const slot of ["wall", "ceiling", "fabricCream", "fabricSheer"] as const) {
      const s = rgb(SLOTS[slot].shade);
      expect(luma(SLOTS[slot].shade), slot).toBeGreaterThanOrEqual(205);
      expect(s.r - s.b, `${slot} R−B`).toBeGreaterThanOrEqual(45);
      expect(luma(SLOTS[slot].shade), slot).toBeGreaterThan(luma(SLOTS.woodHoney.lit));
    }
  });
  it("reference — the sky and the far sea are saturated blue, the sea pales toward the shore", () => {
    expect(rgb(FLAT.skyTop).b - rgb(FLAT.skyTop).r).toBeGreaterThanOrEqual(110);
    expect(rgb(FLAT.seaFar).b - rgb(FLAT.seaFar).r).toBeGreaterThanOrEqual(120);
    expect(luma(FLAT.seaFar)).toBeLessThan(luma(FLAT.seaMid));
    expect(luma(FLAT.seaMid)).toBeLessThan(luma(FLAT.seaNear));
    expect(luma(FLAT.skyTop)).toBeLessThan(luma(FLAT.skyHorizon));
    expect(luma(FLAT.sandWet)).toBeLessThan(luma(FLAT.sandDry));
    expect(luma(FLAT.cloudShade)).toBeLessThan(luma(FLAT.cloud));
  });
  it("reference — the clouds are near-white (the lit colour is bright enough before the paint layer darkens it)", () => {
    expect(luma(FLAT.cloud)).toBeGreaterThanOrEqual(245);
    expect(Math.max(...Object.values(rgb(FLAT.cloud)))).toBeLessThanOrEqual(250);
  });
  it("reference — the shallow water leans green-turquoise and the wave stroke is a deeper blue than the far sea", () => {
    const sg = rgb(FLAT.seaGreen);
    expect(sg.g, "seaGreen G > B").toBeGreaterThan(sg.b);
    expect(sg.g - sg.r, "seaGreen G − R").toBeGreaterThanOrEqual(100);
    expect(rgb(FLAT.seaMid).g - rgb(FLAT.seaMid).b, "seaMid is bluer than seaGreen").toBeLessThan(sg.g - sg.b);
    expect(luma(FLAT.seaStroke)).toBeLessThan(luma(FLAT.seaFar));
    expect(rgb(FLAT.seaStroke).b - rgb(FLAT.seaStroke).r).toBeGreaterThanOrEqual(130);
  });
  it("reference — seaDeep is the deeper blue of the far sea under the horizon: darker and no less blue than seaFar, 12–20 luma below it", () => {
    expect(luma(FLAT.seaDeep)).toBeLessThan(luma(FLAT.seaFar) - 12);
    expect(luma(FLAT.seaDeep)).toBeGreaterThan(luma(FLAT.seaFar) - 20);
    expect(rgb(FLAT.seaDeep).b - rgb(FLAT.seaDeep).r).toBeGreaterThanOrEqual(rgb(FLAT.seaFar).b - rgb(FLAT.seaFar).r);
  });
  it("reference — the ink line is a warm dark brown", () => {
    const o = rgb(FLAT.outline);
    expect(o.r).toBeGreaterThan(o.g);
    expect(o.g).toBeGreaterThan(o.b);
  });
  it("the outline is dark and no two slots are the same triple, except the board-variant aliases of woodHoney", () => {
    expect(luma(FLAT.outline)).toBeLessThanOrEqual(80);
    // woodCounter（台面）、woodWainscot（墙裙底板）与 woodHoney 同色：单独的槽位只为了有自己的板变体（env/cel.ts）。别名必须与 woodHoney 逐值相等，其余槽位互不相同。
    // woodTable（长桌桌面）在 M2b 第 1 轮之后有自己的背光色（更亮），不再是别名。
    const ALIASES: SlotName[] = ["woodCounter", "woodWainscot"];
    for (const a of ALIASES) expect(SLOTS[a], a).toEqual(SLOTS.woodHoney);
    const rest = entries.filter(([n]) => !ALIASES.includes(n));
    const seen = new Set(rest.map(([, c]) => `${c.lit}/${c.shade}/${c.deep}`));
    expect(seen.size).toBe(rest.length);
  });
});

describe("M3 batch C: the avatar's colour palettes (AVATAR_PALETTE)", () => {
  const sat = (hex: number) => {
    const { r, g, b } = rgb(hex);
    return (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(r, g, b);
  };
  const dist = (a: number, b: number) => Math.hypot(rgb(a).r - rgb(b).r, rgb(a).g - rgb(b).g, rgb(a).b - rgb(b).b);
  const P = AVATAR_PALETTE;
  const groups: Array<[string, readonly Tone2[], number]> = [["hair", P.hair, 0.62], ["skin", P.skin, 0.5], ["top", P.top, 0.43], ["bottom", P.bottom, 0.4]];

  it("has 6 hair colours, 4 skin tones, 8 tops and 6 bottoms; entry 0 of each is the default look and equals the batch A slots (brown hair, the skin slot with its blush, cream top, mist trousers); shoes are woodWhite", () => {
    expect([P.hair.length, P.skin.length, P.top.length, P.bottom.length]).toEqual([6, 4, 8, 6]);
    const two = (slot: SlotName) => ({ lit: SLOTS[slot].lit, shade: SLOTS[slot].shade });
    expect(P.hair[0]).toEqual(two("hairBrown"));
    expect(P.skin[0]).toEqual({ ...two("skin"), blush: two("blush") });
    expect(P.top[0]).toEqual(two("clothCream"));
    expect(P.bottom[0]).toEqual(two("clothMist"));
    expect(P.shoes).toEqual(two("woodWhite"));
  });

  it("every colour is soft: channels <= 250, the shade band is the same hue 12-50 luma darker, saturation in the range of the scene's cloth (hair <= 0.62, tops <= 0.43, bottoms <= 0.40), and the colours of a group are told apart (>= 25 apart in RGB)", () => {
    for (const [name, tones, maxSat] of groups) {
      tones.forEach((t, i) => {
        for (const hex of [t.lit, t.shade]) for (const ch of Object.values(rgb(hex))) expect(ch, `${name} ${i}`).toBeLessThanOrEqual(250);
        const d = luma(t.lit) - luma(t.shade);
        expect(d, `${name} ${i}: shade darker`).toBeGreaterThanOrEqual(12);
        expect(d, `${name} ${i}: shade not much darker`).toBeLessThanOrEqual(50);
        expect(sat(t.lit), `${name} ${i}: saturation`).toBeLessThanOrEqual(maxSat);
        // 同一个色相：最弱的通道在两带里是同一个，受光带里最强的通道在背光带里也是最强的（差 6 级以内算并列：海青的 G 和 B）
        const order = (hex: number) => Object.entries(rgb(hex)).sort((a, b) => b[1] - a[1]);
        if (sat(t.lit) > 0.12) {
          expect(order(t.shade)[2]![0], `${name} ${i}: weakest channel`).toBe(order(t.lit)[2]![0]);
          const strongest = order(t.lit)[0]![0] as "r" | "g" | "b";
          expect(order(t.shade)[0]![1] - rgb(t.shade)[strongest], `${name} ${i}: strongest channel`).toBeLessThanOrEqual(6);
        }
        for (let j = 0; j < i; j++) expect(dist(t.lit, tones[j]!.lit), `${name} ${j} vs ${i}`).toBeGreaterThanOrEqual(25);
      });
    }
  });

  it("the four skin tones run from light to deep, all warm (R > G > B), each with its own blush: the skin of the same band pushed toward pink (less green, a little darker)", () => {
    P.skin.forEach((s, i) => {
      for (const band of ["lit", "shade"] as const) {
        const c = rgb(s[band]);
        expect(c.r > c.g && c.g > c.b, `skin ${i} ${band} warm`).toBe(true);
        const b = rgb(s.blush[band]);
        const d = luma(s[band]) - luma(s.blush[band]);
        expect(c.g - b.g, `skin ${i} ${band}: blush less green`).toBeGreaterThanOrEqual(10);
        expect(b.r, `skin ${i} ${band}: blush at least as red`).toBeGreaterThanOrEqual(c.r - 2);
        expect(d, `skin ${i} ${band}`).toBeGreaterThanOrEqual(5);
        expect(d, `skin ${i} ${band}`).toBeLessThanOrEqual(22);
      }
      if (i > 0) expect(luma(s.lit), `skin ${i} deeper than ${i - 1}`).toBeLessThan(luma(P.skin[i - 1]!.lit) - 10);
    });
    expect(luma(P.skin[3]!.shade)).toBeGreaterThanOrEqual(110); // 最深的一档也不发灰发黑
  });

  it("no hair colour is a black blob from behind (shade luma >= 65: the player mostly sees the back of the head in shade) and every hair colour is told apart from every skin tone (>= 30 apart in RGB; the ink outline does the rest)", () => {
    P.hair.forEach((h, i) => {
      expect(luma(h.shade), `hair ${i}`).toBeGreaterThanOrEqual(65);
      P.skin.forEach((s, j) => expect(dist(h.lit, s.lit), `hair ${i} vs skin ${j}`).toBeGreaterThanOrEqual(30));
    });
  });
});
