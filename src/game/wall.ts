/**
 * 分享墙（规格 6.4，本地版）：约 15 张预置的 NPC 便利贴（五种语言各一套，按当前语言显示；繁体、日文、韩文换成了当地学生的口吻和考试）+ 玩家自己贴的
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
  { id: "preset-1", color: 0, npc: 0, text: { zh: "备考第 12 天，今天把错题本从头过了一遍。", "zh-Hant": "準備學測第 12 天，今天把錯題本從頭看了一遍。", ja: "試験勉強12日目。今日は間違いノートを最初から見直しました。", ko: "시험 준비 12일째. 오늘은 오답 노트를 처음부터 다시 봤어요.", en: "Day 12 of exam prep. Went through my whole mistakes notebook today." } },
  { id: "preset-2", color: 2, npc: 1, text: { zh: "终于读完了一本小说，合上书的时候窗外的海好安静。", "zh-Hant": "終於讀完一本小說，闔上書的時候窗外的海好安靜。", ja: "やっと小説を一冊読み終えました。本を閉じたとき、窓の外の海がとても静かでした。", ko: "드디어 소설 한 권을 다 읽었어요. 책을 덮을 때 창밖 바다가 참 조용했어요.", en: "Finally finished a novel. The sea was so calm when I closed the book." } },
  { id: "preset-3", color: 1, npc: 2, text: { zh: "连续打卡第 30 天！奖励自己一块小蛋糕。", "zh-Hant": "連續打卡第 30 天！犒賞自己一塊小蛋糕。", ja: "30日連続達成！ごほうびに小さなケーキを。", ko: "30일 연속 출석! 나에게 작은 케이크 하나 선물.", en: "30-day streak! Treating myself to a little cake." } },
  { id: "preset-4", color: 3, npc: 3, text: { zh: "背单词的朋友们，一起加油呀。", "zh-Hant": "背多益單字的朋友們，一起加油喔。", ja: "TOEIC の単語を覚えているみなさん、いっしょにがんばろう。", ko: "토익 단어 외우는 분들, 우리 같이 힘내요.", en: "To everyone memorising vocab: we've got this." } },
  { id: "preset-5", color: 4, npc: 4, text: { zh: "今天只学了一个小时，但也算数的。", "zh-Hant": "今天只讀了一個小時，但也算數的。", ja: "今日は1時間だけ。でも、ちゃんと一歩です。", ko: "오늘은 한 시간밖에 못 했지만, 그래도 한 거예요.", en: "Only studied for an hour today, but it still counts." } },
  { id: "preset-6", color: 0, npc: 5, text: { zh: "论文初稿写完啦，明天再慢慢改。", "zh-Hant": "期末報告初稿寫完了，明天再慢慢改。", ja: "レポートの下書きが書けました。直すのはまた明日。", ko: "과제 보고서 초안 완성! 고치는 건 내일 천천히.", en: "First draft of my thesis is done. Edits can wait till tomorrow." } },
  { id: "preset-7", color: 2, npc: 0, text: { zh: "茶水台的茶很好喝，休息的时候来一杯吧。", "zh-Hant": "茶水台的茶很好喝，休息的時候來一杯吧。", ja: "お茶コーナーのお茶、おいしいです。休憩のときにどうぞ。", ko: "티 코너의 차가 정말 맛있어요. 쉴 때 한 잔 마셔 봐요.", en: "The tea here is lovely. Grab a cup on your break." } },
  { id: "preset-8", color: 1, npc: 1, text: { zh: "线性代数终于有点开窍了！", "zh-Hant": "微積分終於有點開竅了！", ja: "線形代数、やっとわかってきた！", ko: "선형대수가 드디어 좀 이해되기 시작했어요!", en: "Linear algebra is finally starting to click!" } },
  { id: "preset-9", color: 3, npc: 2, text: { zh: "下周考试，今天先把公式都整理好了。", "zh-Hant": "下週期中考，今天先把公式都整理好了。", ja: "来週は試験。今日は公式を全部まとめました。", ko: "다음 주 시험이라 오늘은 공식을 전부 정리했어요.", en: "Exam next week. Got all my formulas sorted today." } },
  { id: "preset-10", color: 4, npc: 3, text: { zh: "读书笔记第 8 篇，抄下了一句很喜欢的话。", "zh-Hant": "讀書心得第 8 篇，抄下了一句很喜歡的話。", ja: "読書ノート8回目。好きな一文を書き写しました。", ko: "독서록 8번째. 마음에 드는 문장을 하나 옮겨 적었어요.", en: "Reading notes, entry 8: copied down a line I really love." } },
  { id: "preset-11", color: 0, npc: 4, text: { zh: "学累了就去露台看看海，回来会清醒很多。", "zh-Hant": "讀累了就去露台看看海，回來會清醒很多。", ja: "疲れたらテラスで海をながめると、すっきりします。", ko: "공부하다 지치면 테라스에서 바다를 보고 와요. 머리가 맑아져요.", en: "When I get tired I go look at the sea from the terrace. Works every time." } },
  { id: "preset-12", color: 2, npc: 5, text: { zh: "今天的目标：做完 20 道题。完成！", "zh-Hant": "今天的目標：寫完 20 題。完成！", ja: "今日の目標：問題を20問。達成！", ko: "오늘의 목표: 문제 20개 풀기. 완료!", en: "Today's goal: 20 practice problems. Done!" } },
  { id: "preset-13", color: 1, npc: 0, text: { zh: "第一次来这里自习，感觉好舒服。", "zh-Hant": "第一次來這裡自習，感覺好舒服。", ja: "ここで自習するのは初めて。すごく落ち着きます。", ko: "여기서 처음 공부해 봤는데 정말 편안해요.", en: "First time studying here. It feels so cosy." } },
  { id: "preset-14", color: 3, npc: 1, text: { zh: "给坐在窗边的你：今天也辛苦啦。", "zh-Hant": "給坐在窗邊的你：今天也辛苦了。", ja: "窓辺に座っているあなたへ：今日もおつかれさま。", ko: "창가에 앉은 당신에게: 오늘도 수고했어요.", en: "To whoever is sitting by the window: you're doing great today." } },
  { id: "preset-15", color: 4, npc: 2, text: { zh: "日语五十音终于背熟了，下一站：单词。", "zh-Hant": "日文五十音終於背熟了，下一站：單字。", ja: "漢字検定の過去問、1回分おわり。次は TOEIC！", ko: "수능 국어 기출 한 회 끝! 다음은 수학.", en: "Finally know my Japanese kana by heart. Next stop: vocabulary." } },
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
