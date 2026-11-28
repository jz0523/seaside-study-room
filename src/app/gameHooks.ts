/**
 * M4 批次 B 的测试钩子（玩法）：读专注流程和存档、拨游戏时钟、立刻跑一次 tick、读渲染计数、占座道具、界面截图机位。
 * 和 hooks.ts 一样只给工具读状态和找坐标用：端到端测试里的动作仍然是真实的点击和按键。
 */
import { type SeatHold, type SeatTable } from "../actors/seats";
import { type NpcInfo } from "../actors/npc";
import { type CrowdFigureInfo } from "../avatar/crowd";
import { type Lang } from "../i18n/strings";
import { type Save } from "../game/save";
import { type Placement } from "../world/placements";
import { type FocusFlow } from "./focus";
import { type Store, type UiState } from "./store";
import { UI_SHOT_NAMES } from "./uiShots";
import { clock } from "./clock";

declare global {
  interface Window {
    /** 界面和专注流程的状态（store 的快照，外加流程的 status 和读档结果）。 */
    __game(): UiState & { status: "focus" | "rest"; load: { status: string; backupKey: string | null; volatile: boolean; writeFailed: boolean } };
    /** 当前存档（深拷贝）。 */
    __save(): Save;
    /** 游戏时钟的"现在"。 */
    __now(): number;
    /** 把游戏时钟往前拨 ms 毫秒（不自动 tick；要立刻生效再调 __tick）。 */
    __advanceClock(ms: number): number;
    /** 立刻跑一次专注流程的 tick（打卡、番茄钟、"还在吗"、心跳、占座到期）并刷新界面和气泡。 */
    __tick(): void;
    /** 主循环的渲染计数（限帧检查用）、现在是否限到 30 fps、标签页是否隐藏。 */
    __perf(): { renders: number; capped: boolean; hidden: boolean; focusFps: 30 | 60; fpsCap: 30 | 60; touch: boolean };
    /** 座位占用表和桌上摆着的占座道具。 */
    __seats(): { holds: SeatHold[]; props: string[]; placements: Placement[]; meshes: number };
    __uiShotNames(): string[];
    /** NPC（M4 批次 C）：每个人的阶段、学习座位（home）、休息去处（stop）、动作、坐在哪、状态、位置、名字、专注内容和开始时刻。 */
    __npcs(): NpcView[];
    /** 角色池里的角色：是不是真角色、是否显示、正在播的片段、位置。 */
    __crowd(): CrowdFigureInfo[];
    /** 界面截图机位：3D 冻在固定机位，界面用固定的假数据（见 uiShots.ts）。返回 false = 名字不认识。 */
    __uiShot(name: string, lang?: Lang): boolean;
    /** 分享墙（M4 批次 D）：软木板上现在贴着几张贴片、贴片网格有几个三角形、是不是一个网格（一次绘制调用）。 */
    __wallNotes(): { count: number; triangles: number; meshes: number };
  }
}

export type NpcView = NpcInfo & { name: string; focusText: string | null; focusStartMs: number | null };

export type GameHookContext = {
  flow: FocusFlow;
  store: Store<UiState>;
  seats: SeatTable;
  props: { shown(): string[]; placements(): Placement[]; meshes(): number };
  load: { status: string; backupKey: string | null; volatile: boolean };
  writeFailed(): boolean;
  tick(): void;
  perf(): { renders: number; capped: boolean; fpsCap: 30 | 60; touch: boolean };
  npcs(): NpcView[];
  crowd(): CrowdFigureInfo[];
  uiShot(name: string, lang: Lang): boolean;
  wallNotes(): { count: number; triangles: number; meshes: number };
};

const NAMES = ["__game", "__save", "__now", "__advanceClock", "__tick", "__perf", "__seats", "__uiShotNames", "__uiShot", "__npcs", "__crowd", "__wallNotes"] as const;

export function installGameHooks(ctx: GameHookContext): () => void {
  window.__game = () => ({ ...ctx.store.get(), status: ctx.flow.status(), load: { ...ctx.load, writeFailed: ctx.writeFailed() } });
  window.__save = () => JSON.parse(JSON.stringify(ctx.flow.save)) as Save;
  window.__now = () => clock.now();
  window.__advanceClock = (ms) => {
    clock.advance(ms);
    return clock.now();
  };
  window.__tick = () => ctx.tick();
  window.__perf = () => ({ ...ctx.perf(), hidden: document.hidden, focusFps: ctx.flow.save.settings.focusFps });
  window.__seats = () => ({ holds: ctx.seats.all(clock.now()), props: ctx.props.shown(), placements: ctx.props.placements(), meshes: ctx.props.meshes() });
  window.__uiShotNames = () => [...UI_SHOT_NAMES];
  window.__uiShot = (name, lang = "zh") => ctx.uiShot(name, lang);
  window.__npcs = () => ctx.npcs();
  window.__crowd = () => ctx.crowd();
  window.__wallNotes = () => ctx.wallNotes();
  return () => {
    for (const n of NAMES) delete (window as unknown as Record<string, unknown>)[n];
  };
}
