import { LANGS, type Lang } from "../i18n/strings";
import { randomInt } from "./rng";

/**
 * 名字 = 形容词 + 名词（规格 3.6："困困松果" / "Sleepy Pine"）。五份词表一一对应（同一下标是同一个意思），
 * 所以 NPC 的名字可以存成一对下标、按当前语言显示；玩家的名字在首次进入时按当时的语言生成一次，之后是用户的文字、不翻译。
 * 拼法：简体、繁体、日文直接连写（"睏睏松果"、"ねむねむまつぼっくり"），韩文和英文中间一个空格（"졸린 솔방울"、"Sleepy Pine"）。
 * 每种拼法都不超过 16 字（NAME_MAX；names.test.ts 逐个检查）。
 */
export const NAME_ADJECTIVES: Record<Lang, readonly string[]> = {
  zh: ["困困", "软软", "暖暖", "甜甜", "圆圆", "小小", "静静", "乖乖", "胖胖", "呆呆", "晴晴", "蓬蓬", "悠悠", "亮亮", "糯糯", "跳跳", "毛毛", "香香", "绵绵", "闪闪", "好奇", "安安", "轻轻", "萌萌"],
  // 台湾说法：想睡是"睏"
  "zh-Hant": ["睏睏", "軟軟", "暖暖", "甜甜", "圓圓", "小小", "靜靜", "乖乖", "胖胖", "呆呆", "晴晴", "蓬蓬", "悠悠", "亮亮", "糯糯", "跳跳", "毛毛", "香香", "綿綿", "閃閃", "好奇", "安安", "輕輕", "萌萌"],
  // 拟态词为主，读起来像昵称（连写："もちもちおにぎり"）
  ja: ["ねむねむ", "ふわふわ", "ぽかぽか", "あまあま", "まんまる", "ちび", "しずしず", "いいこ", "ころころ", "ぽやぽや", "はればれ", "もこもこ", "のんびり", "ぴかぴか", "もちもち", "ぴょんぴょん", "ふさふさ", "ほかほか", "ふかふか", "きらきら", "きょろきょろ", "おっとり", "そよそよ", "にこにこ"],
  // 形容词的冠形词形（"졸린 솔방울"）
  ko: ["졸린", "보드라운", "따뜻한", "달콤한", "동그란", "조그만", "조용한", "착한", "통통한", "꿈꾸는", "해맑은", "뽀송한", "느긋한", "환한", "말랑한", "발랄한", "복슬복슬한", "고소한", "폭신한", "반짝이는", "궁금한", "차분한", "산뜻한", "귀여운"],
  en: ["Sleepy", "Soft", "Cozy", "Sweet", "Round", "Tiny", "Quiet", "Gentle", "Chubby", "Dreamy", "Sunny", "Puffy", "Mellow", "Bright", "Squishy", "Bouncy", "Fuzzy", "Toasty", "Cuddly", "Sparkly", "Curious", "Calm", "Breezy", "Lovely"],
};

export const NAME_NOUNS: Record<Lang, readonly string[]> = {
  zh: ["松果", "汤圆", "海豹", "团子", "贝壳", "海鸥", "布丁", "云朵", "橘子", "栗子", "水母", "刺猬", "企鹅", "柠檬", "小熊", "兔子", "蘑菇", "饭团", "海星", "奶糖", "椰子", "麻薯", "松鼠", "小猫"],
  "zh-Hant": ["松果", "湯圓", "海豹", "糰子", "貝殼", "海鷗", "布丁", "雲朵", "橘子", "栗子", "水母", "刺蝟", "企鵝", "檸檬", "小熊", "兔子", "蘑菇", "飯糰", "海星", "奶糖", "椰子", "麻糬", "松鼠", "小貓"],
  ja: ["まつぼっくり", "しらたま", "アザラシ", "おだんご", "かいがら", "カモメ", "プリン", "くも", "みかん", "マロン", "クラゲ", "ハリネズミ", "ペンギン", "レモン", "こぐま", "うさぎ", "きのこ", "おにぎり", "ヒトデ", "キャラメル", "ココナッツ", "おもち", "リス", "こねこ"],
  ko: ["솔방울", "만두", "물개", "경단", "조개", "갈매기", "푸딩", "구름", "귤", "밤톨", "해파리", "고슴도치", "펭귄", "레몬", "곰돌이", "토끼", "버섯", "주먹밥", "불가사리", "캐러멜", "코코넛", "찹쌀떡", "다람쥐", "냥이"],
  en: ["Pine", "Dumpling", "Seal", "Dango", "Shell", "Gull", "Pudding", "Cloud", "Orange", "Chestnut", "Jelly", "Hedgehog", "Penguin", "Lemon", "Cub", "Bunny", "Mushroom", "Riceball", "Starfish", "Toffee", "Coconut", "Mochi", "Squirrel", "Kitten"],
};

/** 一个名字 = [形容词下标, 名词下标]。 */
export type NameParts = readonly [adjective: number, noun: number];

/** 形容词和名词之间放空格的语言。 */
const SPACED: ReadonlySet<Lang> = new Set<Lang>(["ko", "en"]);

/** 某对下标在某种语言下的名字（简繁日直接连写，韩英中间一个空格）。 */
export function nameOf(parts: NameParts, lang: Lang): string {
  const adj = NAME_ADJECTIVES[lang][parts[0]] ?? NAME_ADJECTIVES[lang][0]!;
  const noun = NAME_NOUNS[lang][parts[1]] ?? NAME_NOUNS[lang][0]!;
  return SPACED.has(lang) ? `${adj} ${noun}` : adj + noun;
}

/**
 * 全部生成得出来的名字 → 它的那对下标（五种拼法都在；第一次用时建一次）。
 * 同一串字在两种语言里都拼得出来时（繁简同形，例如"暖暖松果"），按 LANGS 的顺序先登记的那一种说了算（简体在繁体前面）；
 * 词表一一对应，同形的那几个词在两种语言里的下标也相同，所以结果是同一对下标（names.test.ts 检查没有真正的歧义）。
 */
let generated: Map<string, NameParts> | null = null;
const generatedNames = (): Map<string, NameParts> => {
  if (generated) return generated;
  generated = new Map();
  for (const lang of LANGS) {
    for (let a = 0; a < NAME_ADJECTIVES[lang].length; a++)
      for (let n = 0; n < NAME_NOUNS[lang].length; n++) {
        const name = nameOf([a, n], lang);
        if (!generated.has(name)) generated.set(name, [a, n]);
      }
  }
  return generated;
};

/** 这个名字是不是词表生成的（任一语言的拼法）：是 → 那对下标，不是（玩家自己起的）→ null。 */
export const parseGeneratedName = (name: string): NameParts | null => generatedNames().get(name.trim()) ?? null;

/**
 * 玩家的名字按当前语言怎么显示（界面 critic 第 1 轮）：存档里是首次进入时按当时的语言生成的一串字；
 * 它若正是词表里的某个"形容词 + 名词"（任一语言的拼法），就按当前语言重新拼（切到英文时"困困松果"显示成"Sleepy Pine"、切到日文时显示成"ねむねむまつぼっくり"）；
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
