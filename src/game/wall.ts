/**
 * 分享墙（规格 6.4，本地版）：约 15 张预置的 NPC 便利贴（中英各一套，按当前语言显示）+ 玩家自己贴的
 * （≤ 100 字、5 种颜色的索引、只存在本地、可以删自己的；预置的不能删）。颜色本身由界面决定（src/ui/style.css）。
 */
import { type Lang } from "../i18n/strings";
import { type Save, type WallNote, LIMITS, WALL_COLORS, WALL_TEXT_MAX, newId } from "./save";
import { graphemeCount, normalizeMultiline } from "./text";

export type PresetNote = {
  id: string;
  color: number;
  /** 写这张的 NPC（generateNpcProfiles 结果里的下标），界面可以用来署名。 */
  npc: number;
  text: Record<Lang, string>;
};

export const PRESET_NOTES: readonly PresetNote[] = [
  { id: "preset-1", color: 0, npc: 0, text: { zh: "备考第 12 天，今天把错题本从头过了一遍。", en: "Day 12 of exam prep. Went through my whole mistakes notebook today." } },
  { id: "preset-2", color: 2, npc: 1, text: { zh: "终于读完了一本小说，合上书的时候窗外的海好安静。", en: "Finally finished a novel. The sea was so calm when I closed the book." } },
  { id: "preset-3", color: 1, npc: 2, text: { zh: "连续打卡第 30 天！奖励自己一块小蛋糕。", en: "30-day streak! Treating myself to a little cake." } },
  { id: "preset-4", color: 3, npc: 3, text: { zh: "背单词的朋友们，一起加油呀。", en: "To everyone memorising vocab: we've got this." } },
  { id: "preset-5", color: 4, npc: 4, text: { zh: "今天只学了一个小时，但也算数的。", en: "Only studied for an hour today, but it still counts." } },
  { id: "preset-6", color: 0, npc: 5, text: { zh: "论文初稿写完啦，明天再慢慢改。", en: "First draft of my thesis is done. Edits can wait till tomorrow." } },
  { id: "preset-7", color: 2, npc: 6, text: { zh: "茶水台的茶很好喝，休息的时候来一杯吧。", en: "The tea here is lovely. Grab a cup on your break." } },
  { id: "preset-8", color: 1, npc: 7, text: { zh: "线性代数终于有点开窍了！", en: "Linear algebra is finally starting to click!" } },
  { id: "preset-9", color: 3, npc: 8, text: { zh: "下周考试，今天先把公式都整理好了。", en: "Exam next week. Got all my formulas sorted today." } },
  { id: "preset-10", color: 4, npc: 9, text: { zh: "读书笔记第 8 篇，抄下了一句很喜欢的话。", en: "Reading notes, entry 8: copied down a line I really love." } },
  { id: "preset-11", color: 0, npc: 10, text: { zh: "学累了就去露台看看海，回来会清醒很多。", en: "When I get tired I go look at the sea from the terrace. Works every time." } },
  { id: "preset-12", color: 2, npc: 11, text: { zh: "今天的目标：做完 20 道题。完成！", en: "Today's goal: 20 practice problems. Done!" } },
  { id: "preset-13", color: 1, npc: 0, text: { zh: "第一次来这里自习，感觉好舒服。", en: "First time studying here. It feels so cosy." } },
  { id: "preset-14", color: 3, npc: 1, text: { zh: "给坐在窗边的你：今天也辛苦啦。", en: "To whoever is sitting by the window: you're doing great today." } },
  { id: "preset-15", color: 4, npc: 2, text: { zh: "日语五十音终于背熟了，下一站：单词。", en: "Finally know my Japanese kana by heart. Next stop: vocabulary." } },
];

export type WallItem = {
  id: string;
  text: string;
  color: number;
  /** 玩家自己贴的（可以删）。 */
  mine: boolean;
  /** 玩家贴的时刻；预置的为 null。 */
  createdMs: number | null;
  /** 预置便利贴的作者 NPC 下标；玩家的为 null。 */
  npc: number | null;
};

/** 墙上的全部便利贴：玩家自己的（新的在前）在前，然后是预置的。3D 墙面取前若干张。 */
export function wallItems(save: Save, lang: Lang): WallItem[] {
  const mine = save.wallNotes
    .slice()
    .sort((a, b) => b.createdMs - a.createdMs)
    .map((n): WallItem => ({ id: n.id, text: n.text, color: n.color, mine: true, createdMs: n.createdMs, npc: null }));
  const presets = PRESET_NOTES.map((p): WallItem => ({ id: p.id, text: p.text[lang], color: p.color, mine: false, createdMs: null, npc: p.npc }));
  return [...mine, ...presets];
}

export type AddNoteResult = { ok: true; save: Save; note: WallNote } | { ok: false; reason: "empty" | "tooLong" | "badColor" | "full" };

/** 贴一张：规范化后 1–100 字；颜色是 0..4 的整数；玩家的便利贴最多 50 张（满了要先删）。 */
export function addWallNote(save: Save, raw: string, color: number, now: number): AddNoteResult {
  const text = normalizeMultiline(raw);
  if (!text) return { ok: false, reason: "empty" };
  if (graphemeCount(text) > WALL_TEXT_MAX) return { ok: false, reason: "tooLong" };
  if (!Number.isInteger(color) || color < 0 || color >= WALL_COLORS) return { ok: false, reason: "badColor" };
  if (save.wallNotes.length >= LIMITS.wallNotes) return { ok: false, reason: "full" };
  const ids = new Set(save.wallNotes.map((n) => n.id));
  const note: WallNote = { id: newId("n", now, (id) => ids.has(id)), text, color, createdMs: now };
  return { ok: true, save: { ...save, wallNotes: [...save.wallNotes, note] }, note };
}

/** 删自己贴的一张（预置的 id 或不存在的 id → 原样返回）。 */
export function deleteWallNote(save: Save, id: string): Save {
  return save.wallNotes.some((n) => n.id === id) ? { ...save, wallNotes: save.wallNotes.filter((n) => n.id !== id) } : save;
}
