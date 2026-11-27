import { type Lang } from "../i18n/strings";
import { randomInt } from "./rng";

/**
 * 名字 = 形容词 + 名词（规格 3.6："困困松果" / "Sleepy Pine"）。中英两份词表一一对应（同一下标是同一个意思），
 * 所以 NPC 的名字可以存成一对下标、按当前语言显示；玩家的名字在首次进入时按当时的语言生成一次，之后是用户的文字、不翻译。
 * 英文形容词 ≤ 7 个字母、名词 ≤ 8 个字母：拼起来（中间一个空格）不超过 16 字（NAME_MAX）。
 */
export const NAME_ADJECTIVES: Record<Lang, readonly string[]> = {
  zh: ["困困", "软软", "暖暖", "甜甜", "圆圆", "小小", "静静", "乖乖", "胖胖", "呆呆", "晴晴", "蓬蓬", "悠悠", "亮亮", "糯糯", "跳跳", "毛毛", "香香", "绵绵", "闪闪", "好奇", "安安", "轻轻", "萌萌"],
  en: ["Sleepy", "Soft", "Cozy", "Sweet", "Round", "Tiny", "Quiet", "Gentle", "Chubby", "Dreamy", "Sunny", "Puffy", "Mellow", "Bright", "Squishy", "Bouncy", "Fuzzy", "Toasty", "Cuddly", "Sparkly", "Curious", "Calm", "Breezy", "Lovely"],
};

export const NAME_NOUNS: Record<Lang, readonly string[]> = {
  zh: ["松果", "汤圆", "海豹", "团子", "贝壳", "海鸥", "布丁", "云朵", "橘子", "栗子", "水母", "刺猬", "企鹅", "柠檬", "小熊", "兔子", "蘑菇", "饭团", "海星", "奶糖", "椰子", "麻薯", "松鼠", "小猫"],
  en: ["Pine", "Dumpling", "Seal", "Dango", "Shell", "Gull", "Pudding", "Cloud", "Orange", "Chestnut", "Jelly", "Hedgehog", "Penguin", "Lemon", "Cub", "Bunny", "Mushroom", "Riceball", "Starfish", "Toffee", "Coconut", "Mochi", "Squirrel", "Kitten"],
};

/** 一个名字 = [形容词下标, 名词下标]。 */
export type NameParts = readonly [adjective: number, noun: number];

/** 某对下标在某种语言下的名字（中文直接连写，英文中间一个空格）。 */
export function nameOf(parts: NameParts, lang: Lang): string {
  const adj = NAME_ADJECTIVES[lang][parts[0]] ?? NAME_ADJECTIVES[lang][0]!;
  const noun = NAME_NOUNS[lang][parts[1]] ?? NAME_NOUNS[lang][0]!;
  return lang === "zh" ? adj + noun : `${adj} ${noun}`;
}

/** 全部生成得出来的名字 → 它的那对下标（中英两种拼法都在；第一次用时建一次）。 */
let generated: Map<string, NameParts> | null = null;
const generatedNames = (): Map<string, NameParts> => {
  if (generated) return generated;
  generated = new Map();
  for (const lang of ["zh", "en"] as const) {
    for (let a = 0; a < NAME_ADJECTIVES[lang].length; a++) for (let n = 0; n < NAME_NOUNS[lang].length; n++) generated.set(nameOf([a, n], lang), [a, n]);
  }
  return generated;
};

/** 这个名字是不是词表生成的（任一语言的拼法）：是 → 那对下标，不是（玩家自己起的）→ null。 */
export const parseGeneratedName = (name: string): NameParts | null => generatedNames().get(name.trim()) ?? null;

/**
 * 玩家的名字按当前语言怎么显示（界面 critic 第 1 轮）：存档里是首次进入时按当时的语言生成的一串字；
 * 它若正是词表里的某个"形容词 + 名词"（中文或英文拼法），就按当前语言重新拼（切到英文时"困困松果"显示成"Sleepy Pine"）；
 * 玩家自己改过的名字原样显示。
 */
export function displayName(name: string, lang: Lang): string {
  const parts = parseGeneratedName(name);
  return parts ? nameOf(parts, lang) : name;
}

/** 随机一对下标。 */
export const randomNameParts = (random: () => number): NameParts => [randomInt(random, NAME_ADJECTIVES.zh.length), randomInt(random, NAME_NOUNS.zh.length)];

/** 随机名字（首次进入时给玩家）。 */
export const randomName = (lang: Lang, random: () => number): string => nameOf(randomNameParts(random), lang);
