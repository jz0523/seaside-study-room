import { AVATAR_PALETTE } from "../env/palette";
import { type AvatarLook } from "./material";

/**
 * 外观数据（规格 5.4 的 `Avatar` 类型；这里叫 AvatarSpec——`Avatar` 这个名字在 avatar.ts 里是运行时的角色实例）。
 * 纯数据：发型 0–5、四个色板索引、配饰列表。存档、NPC 的随机外观、换装界面（M4）都只认它。
 * 颜色本身在 env/palette.ts 的 AVATAR_PALETTE（颜色只在一处）；这里只有索引、名字和校验。鞋固定白色。
 */
export const ACCESSORIES = ["glasses", "headphones", "beanie"] as const;
export type Accessory = (typeof ACCESSORIES)[number];
export type AvatarSpec = {
  /** 发型 0..5：见 HAIR_STYLES。 */
  hair: number;
  /** 以下四个是色板索引。 */
  hairColor: number;
  skin: number;
  top: number;
  bottom: number;
  acc: readonly Accessory[];
};

/** 发型的名字（顺序 = avatar.glb 里 hair_0 … hair_5，blender/lib/wear.py 的 HAIR_NAMES）。 */
export const HAIR_STYLES = ["short", "bob", "twinTails", "ponytail", "curly", "long"] as const;
/** 色板里每个颜色的名字（顺序 = AVATAR_PALETTE 里的顺序；界面和测试用）。 */
export const PALETTE_NAMES = {
  hair: ["brown", "black", "chestnut", "flaxen", "greyBlue", "pink"],
  skin: ["fair", "light", "tan", "deep"],
  top: ["cream", "coral", "sage", "seaTeal", "sky", "rose", "ochre", "lilac"],
  bottom: ["mist", "denim", "sand", "sageGrey", "cocoa", "warmGrey"],
} as const;
/** 每一项有多少个可选值。 */
export const LOOK_COUNTS = {
  hair: HAIR_STYLES.length,
  hairColor: AVATAR_PALETTE.hair.length,
  skin: AVATAR_PALETTE.skin.length,
  top: AVATAR_PALETTE.top.length,
  bottom: AVATAR_PALETTE.bottom.length,
} as const;

/** 默认外观：短棕发、奶油色上衣、雾蓝色长裤、白鞋、无配饰。 */
export const DEFAULT_AVATAR: AvatarSpec = Object.freeze({ hair: 0, hairColor: 0, skin: 0, top: 0, bottom: 0, acc: Object.freeze([]) as readonly Accessory[] });

const index = (v: unknown, count: number, fallback: number): number => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < count ? v : fallback);

/**
 * 校验一份外观（读存档、读调试参数时用）：每一项不在取值范围里（不是整数、越界、类型不对）就回退到默认外观的那一项；
 * 配饰只留认识的、去重、按 ACCESSORIES 的顺序排。整个不是对象 → 默认外观。总是返回一份新的、合法的 AvatarSpec。
 */
export function validateLook(x: unknown): AvatarSpec {
  const o = (typeof x === "object" && x !== null ? x : {}) as Record<string, unknown>;
  const acc = Array.isArray(o.acc) ? ACCESSORIES.filter((a) => (o.acc as unknown[]).includes(a)) : [];
  return {
    hair: index(o.hair, LOOK_COUNTS.hair, DEFAULT_AVATAR.hair),
    hairColor: index(o.hairColor, LOOK_COUNTS.hairColor, DEFAULT_AVATAR.hairColor),
    skin: index(o.skin, LOOK_COUNTS.skin, DEFAULT_AVATAR.skin),
    top: index(o.top, LOOK_COUNTS.top, DEFAULT_AVATAR.top),
    bottom: index(o.bottom, LOOK_COUNTS.bottom, DEFAULT_AVATAR.bottom),
    acc,
  };
}

/** 外观数据 → 材质用的那组颜色（先过一遍 validateLook：越界的索引不会读出 undefined）。 */
export function lookOf(spec: AvatarSpec): AvatarLook {
  const s = validateLook(spec);
  const skin = AVATAR_PALETTE.skin[s.skin]!;
  return {
    skin: { lit: skin.lit, shade: skin.shade },
    blush: skin.blush,
    top: AVATAR_PALETTE.top[s.top]!,
    bottom: AVATAR_PALETTE.bottom[s.bottom]!,
    shoes: AVATAR_PALETTE.shoes,
    hair: AVATAR_PALETTE.hair[s.hairColor]!,
  };
}

/**
 * 调试参数 ?look=<发型>.<发色>.<肤色>.<上衣>.<裤子>[.<配饰首字母…>]（例：?look=3.2.1.4.0.gh = 高马尾、栗红、第 1 档肤色、天蓝上衣、雾蓝裤子、眼镜 + 耳机）。
 * 配饰：g = glasses，h = headphones，b = beanie。写错的项按 validateLook 回退。null / 空串 = 默认外观。
 */
export function parseLook(text: string | null): AvatarSpec {
  if (!text) return validateLook(DEFAULT_AVATAR);
  const parts = text.split(".");
  const num = (i: number) => (parts[i] !== undefined && /^\d+$/.test(parts[i]!) ? Number(parts[i]) : undefined);
  const letters = parts[5] ?? "";
  return validateLook({ hair: num(0), hairColor: num(1), skin: num(2), top: num(3), bottom: num(4), acc: ACCESSORIES.filter((a) => letters.includes(a[0]!)) });
}

/**
 * avatar-lineup 机位的 8 个角色：第 1 个是默认外观；合起来覆盖 6 款发型、3 件配饰（含叠戴：眼镜 + 耳机、帽子 + 耳机、帽子 + 眼镜）、
 * 6 个发色、4 档肤色、8 个上衣色、6 个裤子色。
 */
export const LINEUP_LOOKS: readonly AvatarSpec[] = [
  DEFAULT_AVATAR,
  { hair: 1, hairColor: 1, skin: 1, top: 1, bottom: 2, acc: ["glasses"] },
  { hair: 2, hairColor: 5, skin: 0, top: 7, bottom: 1, acc: [] },
  { hair: 3, hairColor: 2, skin: 2, top: 3, bottom: 5, acc: ["headphones"] },
  { hair: 4, hairColor: 3, skin: 3, top: 2, bottom: 4, acc: ["glasses", "headphones"] },
  { hair: 5, hairColor: 4, skin: 1, top: 5, bottom: 3, acc: [] },
  { hair: 0, hairColor: 1, skin: 2, top: 6, bottom: 0, acc: ["headphones", "beanie"] },
  { hair: 5, hairColor: 0, skin: 0, top: 4, bottom: 1, acc: ["glasses", "beanie"] },
];
