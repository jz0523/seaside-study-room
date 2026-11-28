/**
 * 界面截图机位（计划批次 E2 要的 ui-focus-card、ui-focus-hud、ui-done-ask，外加这批自查用的几张）：
 * 3D 画面冻在一个固定机位（__shot），界面用固定的假数据显示（固定的名字、事项、时钟），所以截图是确定的。
 * 不走真实的专注流程、不写存档：只往 store 里放这一张图要的状态。tools/capture.mjs 按 UI_SHOT_NAMES 逐个截（五种语言各一张）。
 */
import { type Lang, t } from "../i18n/strings";
import { PLAYER_HOLD_MS } from "../actors/seats";
import { localCalendar } from "../game/calendar";
import { CHECKIN_SECONDS } from "../game/checkin";
import { createSave, type DayRecord, type Save, type Task, type WallNote } from "../game/save";
import { type ShotName } from "./shots";
import { type UiState } from "./store";

export const UI_SHOT_NAMES = [
  "ui-entry",
  "ui-focus-card",
  "ui-focus-hud",
  "ui-done-ask",
  "ui-still-there",
  "ui-stamp",
  "ui-return-seat",
  "ui-toast",
  "ui-storage-notice",
  "ui-props-reading",
  // M4 批次 D：我的主页（"记录"页 + 左栏的换装；"设置"页）、便利贴面板
  "ui-profile",
  "ui-profile-settings",
  "ui-wall",
] as const;
/**
 * 只给手机 / 平板截图用的两张（2026-11-28，tools/capture.mjs 的 m-portrait-* / m-landscape-*）：出生点第三人称（触屏上带摇杆）、
 * 坐在窗边的第一人称（没在专注：竖屏也要看得到海和帆船）。不在 UI_SHOT_NAMES 里：桌面的界面截图不多出这两张。
 */
export const MOBILE_UI_SHOT_NAMES = ["ui-spawn", "ui-seated-window"] as const;
export type UiShotName = (typeof UI_SHOT_NAMES)[number] | (typeof MOBILE_UI_SHOT_NAMES)[number];
export const isUiShotName = (s: string): s is UiShotName => (UI_SHOT_NAMES as readonly string[]).includes(s) || (MOBILE_UI_SHOT_NAMES as readonly string[]).includes(s);

/** 截图里的"现在"：2026-11-26 15:30 UTC（从 UTC−10 到 UTC+8 都还是 11 月 26 日：盖章上的日期按本地时区显示）。 */
export const UI_SHOT_NOW = Date.UTC(2026, 10, 26, 15, 30);
// 名字是词表里同一对下标 [0, 0] 的五种拼法（names.ts）
const NAME: Record<Lang, string> = { zh: "困困松果", "zh-Hant": "睏睏松果", ja: "ねむねむまつぼっくり", ko: "졸린 솔방울", en: "Sleepy Pine" };
const TASK: Record<Lang, string> = { zh: "线性代数 第三章", "zh-Hant": "微積分 第三章", ja: "線形代数 第3章", ko: "선형대수 3장", en: "Linear algebra, ch. 3" };
/** ui-return-seat 里保留着的座位（从 third-person 机位看得到它面前的窗台面）。 */
export const UI_SHOT_SEAT = "win-4";

const S = 1000;
const quiet: Partial<UiState> = {
  entered: true,
  ready: true,
  progress: 1,
  hover: false,
  volatile: false,
  still: true,
  hoverTaken: false,
  panel: null,
  focusing: false,
  focusText: null,
  focusStartMs: null,
  doneText: null,
  doneSeconds: 0,
  askExpireMs: null,
  reservedSeat: null,
  reservedUntilMs: null,
  stampSeq: 0,
  toastSeq: 0,
  toastKey: null,
  cardPrefill: "",
  nowMs: UI_SHOT_NOW,
  hoverSpot: null,
  overlay: null,
  profileTab: "records",
  // M5 批次 B：截图冻结时画质固定在 high；别的标签页的提示不显示
  qualityTier: "high",
  renderScale: 1,
  otherTab: false,
};

const DAY = 86_400_000;
const DEMO_TASKS: Record<Lang, { done: Array<[string, number, number]>; progress: Array<[string, number]> }> = {
  // [文字, 用时（秒）, 几天前完成]
  zh: {
    done: [
      ["线性代数 第三章", 5400, 0],
      ["雅思听力 Section 2", 1860, 0],
      ["读完《海边的卡夫卡》", 7320, 1],
      ["整理错题本", 2700, 3],
    ],
    progress: [
      ["论文初稿 · 引言", 3060],
      ["日语五十音", 1260],
    ],
  },
  "zh-Hant": {
    done: [
      ["微積分 第三章", 5400, 0],
      ["多益聽力 Part 2", 1860, 0],
      ["讀完《海邊的卡夫卡》", 7320, 1],
      ["整理錯題本", 2700, 3],
    ],
    progress: [
      ["期末報告 · 前言", 3060],
      ["學測英文單字", 1260],
    ],
  },
  ja: {
    done: [
      ["線形代数 第3章", 5400, 0],
      ["TOEIC リスニング Part 2", 1860, 0],
      ["『海辺のカフカ』を読み終える", 7320, 1],
      ["間違いノートの整理", 2700, 3],
    ],
    progress: [
      ["レポート下書き · 序論", 3060],
      ["漢字検定 2級", 1260],
    ],
  },
  ko: {
    done: [
      ["선형대수 3장", 5400, 0],
      ["토익 LC Part 2", 1860, 0],
      ["『해변의 카프카』 다 읽기", 7320, 1],
      ["오답 노트 정리", 2700, 3],
    ],
    progress: [
      ["과제 보고서 · 서론", 3060],
      ["수능 영단어", 1260],
    ],
  },
  en: {
    done: [
      ["Linear algebra, ch. 3", 5400, 0],
      ["IELTS listening, part 2", 1860, 0],
      ["Finish 'Kafka on the Shore'", 7320, 1],
      ["Tidy up my mistakes notebook", 2700, 3],
    ],
    progress: [
      ["Thesis draft: introduction", 3060],
      ["Japanese kana", 1260],
    ],
  },
};
const DEMO_NOTES: Record<Lang, Array<[string, number]>> = {
  zh: [
    ["第一次在这里学到天黑，窗外的晚霞好好看。", 3],
    ["明天考试，大家祝我好运！", 1],
  ],
  "zh-Hant": [
    ["第一次在這裡讀到天黑，窗外的晚霞好美。", 3],
    ["明天考學測，大家祝我好運！", 1],
  ],
  ja: [
    ["初めて暗くなるまでここで勉強しました。窓の外の夕焼けがきれいでした。", 3],
    ["明日は試験。みんな、応援してね！", 1],
  ],
  ko: [
    ["처음으로 해 질 때까지 여기서 공부했어요. 창밖 노을이 정말 예뻤어요.", 3],
    ["내일 시험이에요. 모두 행운을 빌어 주세요!", 1],
  ],
  en: [
    ["Stayed until dark for the first time. The sunset over the sea was lovely.", 3],
    ["Exam tomorrow, wish me luck!", 1],
  ],
};

/**
 * 主页 / 便利贴面板截图用的假存档（确定的：同样的语言、同一个时区给出同样的存档）：近 5 个月零零散散的专注记录（最近 6 天每天都打了卡），
 * 今天完成了两件、之前完成了两件、两件进行中，墙上有两张自己贴的便利贴。日期按浏览器本地时区算（和主页一样）。
 */
export function demoSave(lang: Lang): Save {
  const cal = localCalendar();
  const base = createSave({ random: () => 0.37, lang });
  const daily: Record<string, DayRecord> = {};
  for (let k = 0; k < 150; k++) {
    // 0–5 天前：每天都过了打卡线；更早的按一个固定的序列，有空着的日子、有长有短
    const r = (k * 7919 + 104729) % 97;
    const seconds = k <= 5 ? [7260, 4500, 2100, 6600, 3000, 1800][k]! : r < 40 ? 0 : r < 55 ? 900 + r * 10 : r < 75 ? 1800 + r * 25 : r < 90 ? 3600 + r * 60 : 3 * 3600 + r * 40;
    if (seconds > 0) daily[cal.dayKey(UI_SHOT_NOW - k * DAY)] = { focusSeconds: seconds, checkedIn: seconds >= CHECKIN_SECONDS };
  }
  const t = DEMO_TASKS[lang];
  const tasks: Task[] = [
    ...t.done.map(([text, sec, ago], i): Task => ({ id: `t-demo-d${i}`, text, createdMs: UI_SHOT_NOW - (ago + 2) * DAY, doneMs: UI_SHOT_NOW - ago * DAY - (i + 1) * 3_600_000, totalSeconds: sec })),
    ...t.progress.map(([text, sec], i): Task => ({ id: `t-demo-p${i}`, text, createdMs: UI_SHOT_NOW - (i + 1) * DAY, doneMs: null, totalSeconds: sec })),
  ];
  const wallNotes: WallNote[] = DEMO_NOTES[lang].map(([text, color], i) => ({ id: `n-demo-${i}`, text, color, createdMs: UI_SHOT_NOW - (i + 1) * 3_600_000 }));
  return {
    ...base,
    profile: { ...base.profile, name: NAME[lang], avatar: { hair: 5, hairColor: 0, skin: 0, top: 4, bottom: 2, acc: ["headphones"] } },
    settings: { ...base.settings, pomodoro: "25/5" },
    daily,
    tasks,
    wallNotes,
  };
}

export type UiShotSpec = {
  pose: ShotName;
  state: Partial<UiState>;
  /** 玩家头顶的气泡（第三人称机位才看得到）。 */
  bubble: { title: string; text: string } | null;
  /** 要在 3D 里保留（摆占座道具）的座位。 */
  reserve: string | null;
};

/**
 * seq：每次调用传一个新的数（卡片的 key、盖章 / 提示的序号），保证这一次真的重新挂载。
 * 每一张都带同一份假存档（demoSave(lang)：名字、外观、记录）和它的名字：界面 critic 第 1 轮看到左上角的头像还是上一张图留下的名字
 * （先截中文、再截英文时英文版显示"困"），玩家的外观也和主页预览对不上——state 里不写的字段会沿用上一张。应用层按存档里的外观给玩家换装。
 */
export function uiShotSpec(name: UiShotName, lang: Lang, seq: number): UiShotSpec {
  const save = demoSave(lang);
  const who = { save, playerName: save.profile.name };
  const seated = { ...quiet, ...who, lang, phase: "seated" as const, mode: "first" as const };
  const free = { ...quiet, ...who, lang, phase: "free" as const, mode: "third" as const };
  const focus = (sinceMs: number) => ({ focusing: true, focusText: TASK[lang], focusStartMs: UI_SHOT_NOW - sinceMs });
  const restBubble = { title: NAME[lang], text: `☕ ${t(lang, "resting")}` };
  switch (name) {
    case "ui-entry":
      return { pose: "library-overview", state: { ...free, entered: false }, bubble: null, reserve: null };
    case "ui-focus-card":
      return { pose: "seated-window", state: { ...seated, panel: "card", cardSeq: seq, cardPrefill: TASK[lang] }, bubble: null, reserve: null };
    case "ui-focus-hud":
      return { pose: "seated-longtable", state: { ...seated, ...focus((20 * 60 + 34) * S) }, bubble: null, reserve: null };
    case "ui-done-ask":
      return { pose: "seated-window", state: { ...seated, panel: "doneAsk", doneText: TASK[lang], doneSeconds: 26 * 60 + 12 }, bubble: null, reserve: null };
    case "ui-still-there":
      return { pose: "seated-longtable", state: { ...seated, ...focus((3 * 3600 + 18) * S), panel: "stillThere", askExpireMs: UI_SHOT_NOW + (9 * 60 + 42) * S }, bubble: null, reserve: null };
    case "ui-stamp":
      return { pose: "seated-window", state: { ...seated, ...focus((25 * 60 + 1) * S), stampSeq: seq }, bubble: null, reserve: null };
    case "ui-return-seat":
      return { pose: "third-person", state: { ...free, reservedSeat: UI_SHOT_SEAT, reservedUntilMs: UI_SHOT_NOW + PLAYER_HOLD_MS - (39 * S) }, bubble: restBubble, reserve: UI_SHOT_SEAT };
    case "ui-toast":
      return { pose: "third-person", state: { ...free, toastSeq: seq, toastKey: "pomoBack" }, bubble: restBubble, reserve: null };
    case "ui-props-reading":
      // 阅读角的小圆桌放不下本子：杯子在桌上，本子摊在扶手椅的坐垫上（world/seatProps.ts）
      return { pose: "reading-corner", state: { ...free, reservedSeat: "read-s", reservedUntilMs: UI_SHOT_NOW + PLAYER_HOLD_MS }, bubble: null, reserve: "read-s" };
    case "ui-storage-notice":
      return { pose: "third-person", state: { ...free, volatile: true }, bubble: restBubble, reserve: null };
    case "ui-profile":
    case "ui-profile-settings": {
      const tab = name === "ui-profile" ? "records" : "settings";
      return { pose: "third-person", state: { ...free, overlay: "profile", overlaySeq: seq, profileTab: tab }, bubble: null, reserve: null };
    }
    case "ui-wall":
      return { pose: "wall", state: { ...free, overlay: "wall", overlaySeq: seq }, bubble: null, reserve: null };
    case "ui-spawn":
      return { pose: "third-person", state: free, bubble: restBubble, reserve: null };
    case "ui-seated-window":
      return { pose: "seated-window", state: seated, bubble: null, reserve: null };
  }
}
