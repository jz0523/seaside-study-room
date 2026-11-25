import { expect, it } from "vitest";
import { DIMS, LAYOUT, SHORE } from "./layout";
import { FLAT, SLOTS } from "./env/palette";

const bytes = (hex: number) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const pretty = (v: unknown) => JSON.stringify(v, null, 2) + "\n";

it("blender/palette.json matches palette.ts (run `npm run exports` after changing the palette)", async () => {
  const slots = Object.fromEntries(Object.entries(SLOTS).map(([k, c]) => [k, { lit: bytes(c.lit), shade: bytes(c.shade), deep: bytes(c.deep) }]));
  const flat = Object.fromEntries(Object.entries(FLAT).map(([k, v]) => [k, bytes(v)]));
  await expect(pretty({ slots, flat })).toMatchFileSnapshot("../blender/palette.json");
});

it("blender/layout.json matches layout.ts (run `npm run exports` after changing the layout)", async () => {
  await expect(pretty({ dims: DIMS, shore: SHORE, ...LAYOUT })).toMatchFileSnapshot("../blender/layout.json");
});
