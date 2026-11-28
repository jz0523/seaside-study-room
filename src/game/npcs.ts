/**
 * NPC 的资料（规格 6.3；批次 C 的模拟器用）：名字、外观、预置专注内容。只是数据，不含行为。
 *
 * - 外观是手挑的 14 套（够 10–14 个 NPC）：彼此不重样（任意两套至少有两项看得出的不同）、都不是玩家的默认外观、
 *   发色以自然色为主，上衣色每种最多出现两次。
 * - 名字用和玩家同一套词表，存成一对下标、按当前语言显示；同一批 NPC 的形容词和名词都不重复。
 * - 专注内容每种语言各 22 条（同一下标对应同一个 NPC 的"那一件事"），每个 NPC 分到不同的一条，按当前语言显示。
 * - 同一个种子总是生成同一批 NPC（截图可复现）。
 */
import { type AvatarSpec } from "../avatar/looks";
import { type Lang } from "../i18n/strings";
import { NAME_ADJECTIVES, NAME_NOUNS, type NameParts, nameOf } from "./names";
import { createRng, shuffled } from "./rng";

// 项目所有者 2026-11-26：6 个就够了（规格原来是 12 个，10–14 可调）。外观表仍留 14 套，最多可调到 NPC_COUNT_MAX。
export const NPC_COUNT = 6;
export const NPC_COUNT_MIN = 4;
export const NPC_COUNT_MAX = 14;
/** 默认种子（截图和正式运行都用它）。 */
export const NPC_SEED = 20261126;

/** 手挑的 14 套外观：发型 short/bob/twinTails/ponytail/curly/long；发色 brown/black/chestnut/flaxen/greyBlue/pink；上衣 cream/coral/sage/seaTeal/sky/rose/ochre/lilac；裤子 mist/denim/sand/sageGrey/cocoa/warmGrey。 */
export const NPC_LOOKS: readonly AvatarSpec[] = [
  { hair: 1, hairColor: 1, skin: 1, top: 3, bottom: 2, acc: ["glasses"] },
  { hair: 3, hairColor: 2, skin: 0, top: 1, bottom: 1, acc: [] },
  { hair: 0, hairColor: 1, skin: 2, top: 2, bottom: 4, acc: ["headphones"] },
  { hair: 5, hairColor: 0, skin: 1, top: 7, bottom: 5, acc: [] },
  { hair: 4, hairColor: 3, skin: 0, top: 4, bottom: 0, acc: ["glasses"] },
  { hair: 2, hairColor: 0, skin: 1, top: 5, bottom: 2, acc: [] },
  { hair: 0, hairColor: 2, skin: 3, top: 6, bottom: 1, acc: ["beanie"] },
  { hair: 3, hairColor: 1, skin: 2, top: 0, bottom: 3, acc: ["headphones"] },
  { hair: 4, hairColor: 1, skin: 3, top: 3, bottom: 5, acc: [] },
  { hair: 5, hairColor: 4, skin: 0, top: 0, bottom: 4, acc: ["glasses"] },
  { hair: 1, hairColor: 3, skin: 1, top: 2, bottom: 0, acc: ["beanie"] },
  { hair: 0, hairColor: 0, skin: 2, top: 4, bottom: 3, acc: ["glasses", "headphones"] },
  { hair: 2, hairColor: 5, skin: 0, top: 7, bottom: 1, acc: [] },
  { hair: 3, hairColor: 0, skin: 3, top: 1, bottom: 5, acc: ["glasses"] },
];

/**
 * NPC 的预置专注内容（同一下标中英同义；都 ≤ 40 字；除经典名著外不提真实书名和品牌）。
 * 英文每条 ≤ 21 个字符（界面 critic 第 1 轮）：气泡的状态行里内容最多放得下这么多（ui/bubble.ts 的 bubbleMax("en")，计时到 59:59），不被截成 "Coding assig…"。
 * 繁体、日文、韩文（2026-11-28）：不逐条直译，换成当地学生常做的事（台湾：學測、多益、期末報告；日本：TOEIC、漢字検定、レポート；
 * 韩国：토익、수능、과제），同一下标大致是同一类事。每条宽度 ≤ 6.5 个全角（bubble.test.ts 检查）：计时到 59:59 时整条放得进气泡。
 */
export const NPC_FOCUS_TEXTS: Record<Lang, readonly string[]> = {
  zh: [
    "线性代数 · 第 3 章",
    "背单词",
    "读《小王子》",
    "英语阅读练习",
    "高数习题",
    "写论文 · 引言",
    "复习有机化学",
    "读《简·爱》",
    "日语五十音",
    "整理课堂笔记",
    "编程作业",
    "历史 · 期末复习",
    "画速写",
    "读《红楼梦》· 第 5 回",
    "概率论 · 条件概率",
    "写读书笔记",
    "物理 · 电磁学",
    "准备面试",
    "经济学原理",
    "法语听力",
    "读《老人与海》",
    "统计学作业",
  ],
  "zh-Hant": [
    "微積分 第3章",
    "背多益單字",
    "讀《小王子》",
    "英文閱讀",
    "學測數學",
    "寫期末報告",
    "複習有機化學",
    "讀《簡愛》",
    "日文五十音",
    "整理上課筆記",
    "程式作業",
    "歷史期末考",
    "畫速寫",
    "讀《紅樓夢》",
    "機率習題",
    "寫讀書心得",
    "物理 電磁學",
    "準備面試",
    "經濟學原理",
    "法文聽力",
    "《老人與海》",
    "統計學作業",
  ],
  ja: [
    "線形代数 3章",
    "英単語",
    "星の王子さま",
    "TOEIC対策",
    "微積分の問題",
    "レポート作成",
    "有機化学 復習",
    "古文の予習",
    "ハングル",
    "ノート整理",
    "コーディング",
    "日本史の期末",
    "デッサン",
    "源氏物語",
    "確率の問題",
    "読書感想文",
    "物理 電磁気",
    "面接の準備",
    "経済学入門",
    "フランス語",
    "漢字検定",
    "統計の宿題",
  ],
  ko: [
    "선형대수 3장",
    "토익 단어",
    "어린 왕자",
    "영어 독해",
    "수능 수학",
    "과제 보고서",
    "유기화학 복습",
    "제인 에어",
    "히라가나",
    "노트 정리",
    "코딩 과제",
    "한국사 기말",
    "크로키 연습",
    "홍루몽 5회",
    "확률 문제",
    "독서록 쓰기",
    "물리 전자기",
    "면접 준비",
    "경제학 원론",
    "프랑스어 듣기",
    "노인과 바다",
    "통계학 숙제",
  ],
  en: [
    "Linear algebra Ch. 3",
    "Vocabulary review",
    "The Little Prince",
    "English reading",
    "Calculus problem set",
    "Thesis · introduction",
    "Organic chemistry",
    "Reading Jane Eyre",
    "Japanese kana",
    "Tidying lecture notes",
    "Coding assignment",
    "History · finals",
    "Sketching practice",
    "Red Chamber · Ch. 5",
    "Probability problems",
    "Writing reading notes",
    "Physics · E&M",
    "Interview prep",
    "Economics basics",
    "French listening",
    "Old Man and the Sea",
    "Statistics homework",
  ],
};

export type NpcProfile = {
  /** `npc-0` … */
  id: string;
  name: NameParts;
  look: AvatarSpec;
  /** NPC_FOCUS_TEXTS 的下标。 */
  focus: number;
};

/** 用种子生成 count 个 NPC 的资料（count 夹在 1..14）。外观按 NPC_LOOKS 的顺序取前 count 套；名字和专注内容由种子决定、彼此不重复。 */
export function generateNpcProfiles(seed: number = NPC_SEED, count: number = NPC_COUNT): NpcProfile[] {
  const n = Math.max(1, Math.min(NPC_LOOKS.length, Math.floor(count)));
  const random = createRng(seed);
  const adjs = shuffled(NAME_ADJECTIVES.zh.map((_, i) => i), random);
  const nouns = shuffled(NAME_NOUNS.zh.map((_, i) => i), random);
  const focus = shuffled(NPC_FOCUS_TEXTS.zh.map((_, i) => i), random);
  return Array.from({ length: n }, (_, i) => ({
    id: `npc-${i}`,
    name: [adjs[i]!, nouns[i]!] as const,
    look: { ...NPC_LOOKS[i]!, acc: [...NPC_LOOKS[i]!.acc] },
    focus: focus[i]!,
  }));
}

export const npcName = (p: NpcProfile, lang: Lang): string => nameOf(p.name, lang);
export const npcFocusText = (p: NpcProfile, lang: Lang): string => NPC_FOCUS_TEXTS[lang][p.focus] ?? NPC_FOCUS_TEXTS[lang][0]!;
