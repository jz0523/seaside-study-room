import { describe, expect, it } from "vitest";
import { AVATAR_PALETTE } from "../env/palette";
import { ACCESSORIES, DEFAULT_AVATAR, HAIR_STYLES, LINEUP_LOOKS, LOOK_COUNTS, PALETTE_NAMES, lookOf, parseLook, validateLook } from "./looks";
import { DEFAULT_LOOK } from "./material";

describe("avatar looks (spec 5.4): the appearance data, its default and its validation", () => {
  it("the default look is short brown hair, cream top, mist-blue trousers, white shoes, no accessories - and it maps to the colours batch A and B used (DEFAULT_LOOK)", () => {
    expect(DEFAULT_AVATAR).toEqual({ hair: 0, hairColor: 0, skin: 0, top: 0, bottom: 0, acc: [] });
    expect(HAIR_STYLES[DEFAULT_AVATAR.hair]).toBe("short");
    expect([PALETTE_NAMES.hair[0], PALETTE_NAMES.top[0], PALETTE_NAMES.bottom[0]]).toEqual(["brown", "cream", "mist"]);
    expect(lookOf(DEFAULT_AVATAR)).toEqual(DEFAULT_LOOK);
  });

  it("the palettes have 6 hair colours, 4 skins, 8 tops, 6 bottoms, six hair styles and three accessories; every colour has a name", () => {
    expect(LOOK_COUNTS).toEqual({ hair: 6, hairColor: 6, skin: 4, top: 8, bottom: 6 });
    expect([...ACCESSORIES]).toEqual(["glasses", "headphones", "beanie"]);
    expect(PALETTE_NAMES.hair.length).toBe(AVATAR_PALETTE.hair.length);
    expect(PALETTE_NAMES.skin.length).toBe(AVATAR_PALETTE.skin.length);
    expect(PALETTE_NAMES.top.length).toBe(AVATAR_PALETTE.top.length);
    expect(PALETTE_NAMES.bottom.length).toBe(AVATAR_PALETTE.bottom.length);
  });

  it("validateLook keeps a legal look as it is (a fresh object) and sorts / dedupes the accessories", () => {
    const look = { hair: 5, hairColor: 5, skin: 3, top: 7, bottom: 5, acc: ["beanie", "glasses", "beanie"] };
    const v = validateLook(look);
    expect(v).toEqual({ hair: 5, hairColor: 5, skin: 3, top: 7, bottom: 5, acc: ["glasses", "beanie"] });
    expect(v).not.toBe(look);
    expect(validateLook(DEFAULT_AVATAR)).toEqual(DEFAULT_AVATAR);
  });

  it("validateLook falls back to the default field by field: out of range, negative, fractional, the wrong type, missing; unknown accessories are dropped; junk becomes the default look", () => {
    expect(validateLook({ hair: 6, hairColor: -1, skin: 1.5, top: "3", bottom: null, acc: ["hat", "glasses", 7] })).toEqual({ ...DEFAULT_AVATAR, acc: ["glasses"] });
    expect(validateLook({ hair: 3, top: 8, bottom: 6, skin: 4, hairColor: 6 })).toEqual({ ...DEFAULT_AVATAR, hair: 3 });
    expect(validateLook({ hair: Number.NaN, skin: Infinity, acc: "glasses" })).toEqual(DEFAULT_AVATAR);
    for (const junk of [null, undefined, 42, "look", [], () => 0]) expect(validateLook(junk)).toEqual(DEFAULT_AVATAR);
    // 越界的外观换算成颜色时也不会读出 undefined
    const look = lookOf({ hair: 99, hairColor: 99, skin: 99, top: 99, bottom: 99, acc: [] });
    expect(look).toEqual(DEFAULT_LOOK);
  });

  it("lookOf picks the two bands of each palette entry; the blush follows the skin tone; shoes stay white", () => {
    const look = lookOf({ hair: 1, hairColor: 4, skin: 3, top: 2, bottom: 5, acc: [] });
    expect(look.hair).toEqual(AVATAR_PALETTE.hair[4]);
    expect(look.skin).toEqual({ lit: AVATAR_PALETTE.skin[3]!.lit, shade: AVATAR_PALETTE.skin[3]!.shade });
    expect(look.blush).toEqual(AVATAR_PALETTE.skin[3]!.blush);
    expect(look.top).toEqual(AVATAR_PALETTE.top[2]);
    expect(look.bottom).toEqual(AVATAR_PALETTE.bottom[5]);
    expect(look.shoes).toEqual(AVATAR_PALETTE.shoes);
  });

  it("parseLook reads ?look=hair.hairColor.skin.top.bottom.letters and validates it", () => {
    expect(parseLook(null)).toEqual(DEFAULT_AVATAR);
    expect(parseLook("")).toEqual(DEFAULT_AVATAR);
    expect(parseLook("3.2.1.4.0.gh")).toEqual({ hair: 3, hairColor: 2, skin: 1, top: 4, bottom: 0, acc: ["glasses", "headphones"] });
    expect(parseLook("5")).toEqual({ ...DEFAULT_AVATAR, hair: 5 });
    expect(parseLook("9.x.1..2.bz")).toEqual({ ...DEFAULT_AVATAR, skin: 1, bottom: 2, acc: ["beanie"] });
  });

  it("the lineup's eight looks start with the default and cover every hair style, accessory (worn alone and stacked), hair colour, skin tone, top and bottom", () => {
    expect(LINEUP_LOOKS.length).toBe(8);
    expect(LINEUP_LOOKS[0]).toEqual(DEFAULT_AVATAR);
    for (const l of LINEUP_LOOKS) expect(validateLook(l)).toEqual(l);
    const seen = (key: "hair" | "hairColor" | "skin" | "top" | "bottom") => new Set(LINEUP_LOOKS.map((l) => l[key])).size;
    expect([seen("hair"), seen("hairColor"), seen("skin"), seen("top"), seen("bottom")]).toEqual([6, 6, 4, 8, 6]);
    for (const a of ACCESSORIES) expect(LINEUP_LOOKS.some((l) => l.acc.includes(a)), a).toBe(true);
    const stacks = LINEUP_LOOKS.filter((l) => l.acc.length === 2).map((l) => l.acc.join("+")).sort();
    expect(stacks).toEqual(["glasses+beanie", "glasses+headphones", "headphones+beanie"]);
  });
});
