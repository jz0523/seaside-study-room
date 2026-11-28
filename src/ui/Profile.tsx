import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type AvatarPreview } from "../avatar/preview";
import { ACCESSORIES, HAIR_STYLES, type Accessory, type AvatarSpec } from "../avatar/looks";
import { AVATAR_PALETTE } from "../env/palette";
import { localCalendar } from "../game/calendar";
import { focusStats, heatmap } from "../game/checkin";
import { type SettingsPatch } from "../game/profile";
import { NAME_MAX, POMODORO_MODES, QUALITY_SETTINGS, type PomodoroMode, type QualitySetting, type Save } from "../game/save";
import { QUALITY, type QualityTier } from "../app/quality";
import { completedByDay, inProgressTasks } from "../game/tasks";
import { addDays } from "../game/calendar";
import { graphemeCount, normalizeLine } from "../game/text";
import { displayName } from "../game/names";
import { HTML_LANG, LANGS, LANG_NAMES, type Lang, type StringKey } from "../i18n/strings";
import { ConfirmDelete, Sheet, translator } from "./common";
import { durationText, fill } from "./format";
import { Heatmap, shortDate } from "./Heatmap";
import { AccIcon, HairIcon } from "./icons";

/** 主页的 3D 预览由应用层给（它手里有角色的 GLB）；模型没加载出来时为 null。 */
export type PreviewFactory = (canvas: HTMLCanvasElement, spec: AvatarSpec) => AvatarPreview;
export type ProfileTab = "records" | "settings";
export type RenameResult = "empty" | "tooLong" | null;
export type ProfileActions = {
  onClose(): void;
  onRename(name: string): RenameResult;
  onLook(spec: AvatarSpec): void;
  onLang(lang: Lang): void;
  onSettings(patch: SettingsPatch): void;
  onCompleteTask(id: string): void;
  onDeleteTask(id: string): void;
};

/** 日期全部按浏览器本地时区（和打卡、热力图同一个日历）。 */
const CAL = localCalendar();
const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
const HAIR_KEYS: Record<(typeof HAIR_STYLES)[number], StringKey> = { short: "hairShort", bob: "hairBob", twinTails: "hairTwinTails", ponytail: "hairPonytail", curly: "hairCurly", long: "hairLong" };
const ACC_KEYS: Record<Accessory, StringKey> = { glasses: "accGlasses", headphones: "accHeadphones", beanie: "accBeanie" };
const POMO_LABEL: Record<PomodoroMode, string | null> = { off: null, "25/5": "25 / 5", "50/10": "50 / 10" };
const QUALITY_LABEL: Record<QualitySetting, StringKey> = { auto: "qualityAuto", high: "qualityHigh", medium: "qualityMedium", low: "qualityLow" };
/** 现在用的画质档（设置为"自动"时会变）和内部渲染的像素占屏幕原生像素的比例。 */
export type QualityNow = { tier: QualityTier; scale: number };

/**
 * 我的主页（规格 3.6）：盖在 3D 画面上的大面板，两栏。
 *   左栏（"我"）：名字（≤ 16 字，回车或离开输入框时保存；空或超长给提示、不保存）、可拖拽旋转的 3D 预览、换装（发型 6、发色 6、肤色 4、上衣 8、裤子 6、配饰多选 3）。
 *     换装的每一下都立刻作用到预览和场景里的角色上并存档（onLook）。
 *   右栏两个标签页："记录"（今日 / 本周 / 累计 / 连续打卡、学习日历、进行中、完成记录）和"设置"（语言、番茄钟、专注时帧率、三个音量）。
 * 面板打开时 3D 画面不接收点击（遮罩）和键盘（main.ts 的 Input.blocked）。
 */
export function Profile({
  lang,
  save,
  nowMs,
  tab: initialTab,
  preview,
  quality,
  actions: a,
  touch = false,
}: {
  lang: Lang;
  save: Save;
  nowMs: number;
  tab: ProfileTab;
  preview: PreviewFactory | null;
  quality: QualityNow;
  actions: ProfileActions;
  /** 触屏设备（2026-11-28）：设置里多一项"画面帧率"。 */
  touch?: boolean;
}) {
  const tr = translator(lang);
  const [tab, setTab] = useState<ProfileTab>(initialTab);
  return (
    <Sheet label={tr("profileTitle")} testid="profile" onClose={a.onClose} closeLabel={tr("close")} class="profile">
      <div class="pf-cols">
        <section class="pf-left" aria-label={tr("dressTitle")}>
          <NameField lang={lang} name={displayName(save.profile.name, lang)} onRename={a.onRename} />
          <Stage lang={lang} spec={save.profile.avatar} preview={preview} />
          <Dress lang={lang} spec={save.profile.avatar} onLook={a.onLook} />
        </section>
        <section class="pf-right">
          <div class="tabs" role="tablist">
            {(["records", "settings"] as const).map((t) => (
              <button key={t} role="tab" class={`tab${tab === t ? " on" : ""}`} aria-selected={tab === t} data-testid={`profile-tab-${t}`} onClick={() => setTab(t)}>
                {tr(t === "records" ? "tabRecords" : "tabSettings")}
              </button>
            ))}
          </div>
          <div class="pf-scroll" role="tabpanel">
            {tab === "records" ? <Records lang={lang} save={save} nowMs={nowMs} actions={a} /> : <Settings lang={lang} save={save} quality={quality} touch={touch} onLang={a.onLang} onSettings={a.onSettings} />}
          </div>
        </section>
      </div>
    </Sheet>
  );
}

function NameField({ lang, name, onRename }: { lang: Lang; name: string; onRename(name: string): RenameResult }) {
  const tr = translator(lang);
  const [text, setText] = useState(name);
  const [saved, setSaved] = useState(false);
  useEffect(() => setText(name), [name]);
  const clean = normalizeLine(text);
  const problem: RenameResult = clean === "" ? "empty" : graphemeCount(clean) > NAME_MAX ? "tooLong" : null;
  const commit = () => {
    if (clean === name) return;
    if (onRename(text) === null) setSaved(true);
  };
  return (
    <div class="pf-name">
      <label class={`field name-field${problem ? " bad" : ""}`}>
        <span class="sr-only">{tr("nameLabel")}</span>
        <input
          data-testid="profile-name"
          type="text"
          value={text}
          maxLength={NAME_MAX * 4}
          autoComplete="off"
          spellcheck={false}
          aria-invalid={problem !== null}
          onInput={(e) => {
            setText((e.currentTarget as HTMLInputElement).value);
            setSaved(false);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.isComposing) {
              e.preventDefault();
              commit();
            }
          }}
        />
        <svg class="pen" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 13l1-3.2L10.6 3.2a1.2 1.2 0 0 1 1.7 0l.5.5a1.2 1.2 0 0 1 0 1.7L6.2 12 3 13z" />
        </svg>
      </label>
      <div class="field-meta">
        <span class={problem ? "warn" : saved ? "ok" : ""} data-testid="profile-name-note">
          {problem === "empty" ? tr("nameEmpty") : problem === "tooLong" ? tr("nameTooLong") : saved ? tr("nameSaved") : tr("nameHint")}
        </span>
        <span class={`count${problem === "tooLong" ? " warn" : ""}`}>
          {graphemeCount(clean)}/{NAME_MAX}
        </span>
      </div>
    </div>
  );
}

/** 3D 预览：独立的小渲染器（avatar/preview.ts），面板打开时建、关掉时释放。按住拖拽或用左右方向键转。 */
function Stage({ lang, spec, preview }: { lang: Lang; spec: AvatarSpec; preview: PreviewFactory | null }) {
  const tr = translator(lang);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef<AvatarPreview | null>(null);
  const drag = useRef<{ x: number; id: number } | null>(null);
  // 建在 layout 阶段：界面截图机位在两帧之后就截，preview 必须已经画好
  useLayoutEffect(() => {
    if (!preview || !canvas.current) return;
    const p = preview(canvas.current, spec);
    live.current = p;
    return () => {
      live.current = null;
      p.dispose();
    };
  }, [preview]);
  const key = `${spec.hair}.${spec.hairColor}.${spec.skin}.${spec.top}.${spec.bottom}.${spec.acc.join("")}`;
  useEffect(() => live.current?.setSpec(spec), [key]);
  const turn = (d: number) => live.current?.setYaw(live.current.yaw() + d);
  return (
    <div class="pf-stage">
      {preview ? (
        <canvas
          ref={canvas}
          class="pf-canvas"
          data-testid="profile-preview"
          tabIndex={0}
          aria-label={tr("previewHint")}
          onPointerDown={(e) => {
            drag.current = { x: e.clientX, id: e.pointerId };
            (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d || d.id !== e.pointerId) return;
            turn((e.clientX - d.x) * 0.012);
            d.x = e.clientX;
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") turn(-0.3);
            else if (e.key === "ArrowRight") turn(0.3);
          }}
        />
      ) : (
        <div class="pf-canvas none">{tr("previewNone")}</div>
      )}
      <span class="pf-stage-hint" aria-hidden="true">
        <svg viewBox="0 0 20 12">
          <path d="M3 6h14M3 6l3-3M3 6l3 3M17 6l-3-3M17 6l-3 3" />
        </svg>
        {tr("previewHint")}
      </span>
    </div>
  );
}

function Swatches({ label, colors, value, testid, onPick, lang }: { label: string; colors: readonly number[]; value: number; testid: string; onPick(i: number): void; lang: Lang }) {
  const tr = translator(lang);
  return (
    <div class="dress-row">
      <span class="dress-label">{label}</span>
      <div class="dress-opts" role="radiogroup" aria-label={label}>
        {colors.map((c, i) => (
          <button
            key={i}
            class={`swatch${i === value ? " on" : ""}`}
            role="radio"
            aria-checked={i === value}
            aria-label={fill(tr("colorN"), { n: i + 1 })}
            data-testid={`${testid}-${i}`}
            style={{ "--sw": hex(c) }}
            onClick={() => i !== value && onPick(i)}
          />
        ))}
      </div>
    </div>
  );
}

function Dress({ lang, spec, onLook }: { lang: Lang; spec: AvatarSpec; onLook(spec: AvatarSpec): void }) {
  const tr = translator(lang);
  const set = (patch: Partial<AvatarSpec>) => onLook({ ...spec, ...patch });
  const toggle = (acc: Accessory) => set({ acc: spec.acc.includes(acc) ? spec.acc.filter((x) => x !== acc) : ACCESSORIES.filter((x) => x === acc || spec.acc.includes(x)) });
  const hairColor = hex(AVATAR_PALETTE.hair[spec.hairColor]?.lit ?? AVATAR_PALETTE.hair[0].lit);
  const skin = hex(AVATAR_PALETTE.skin[spec.skin]?.lit ?? AVATAR_PALETTE.skin[0].lit);
  return (
    <div class="dress" style={{ "--hair": hairColor, "--skin": skin }}>
      <div class="dress-row">
        <span class="dress-label">{tr("lookHair")}</span>
        <div class="dress-opts" role="radiogroup" aria-label={tr("lookHair")}>
          {HAIR_STYLES.map((h, i) => (
            <button key={h} class={`chip-ic${i === spec.hair ? " on" : ""}`} role="radio" aria-checked={i === spec.hair} aria-label={tr(HAIR_KEYS[h])} title={tr(HAIR_KEYS[h])} data-testid={`look-hair-${i}`} onClick={() => i !== spec.hair && set({ hair: i })}>
              <HairIcon style={i} />
            </button>
          ))}
        </div>
      </div>
      <Swatches lang={lang} label={tr("lookHairColor")} colors={AVATAR_PALETTE.hair.map((t) => t.lit)} value={spec.hairColor} testid="look-hairColor" onPick={(i) => set({ hairColor: i })} />
      <Swatches lang={lang} label={tr("lookSkin")} colors={AVATAR_PALETTE.skin.map((t) => t.lit)} value={spec.skin} testid="look-skin" onPick={(i) => set({ skin: i })} />
      <Swatches lang={lang} label={tr("lookTop")} colors={AVATAR_PALETTE.top.map((t) => t.lit)} value={spec.top} testid="look-top" onPick={(i) => set({ top: i })} />
      <Swatches lang={lang} label={tr("lookBottom")} colors={AVATAR_PALETTE.bottom.map((t) => t.lit)} value={spec.bottom} testid="look-bottom" onPick={(i) => set({ bottom: i })} />
      <div class="dress-row">
        <span class="dress-label">{tr("lookAcc")}</span>
        <div class="dress-opts" role="group" aria-label={tr("lookAcc")}>
          {ACCESSORIES.map((acc) => {
            const on = spec.acc.includes(acc);
            return (
              <button key={acc} class={`chip-ic${on ? " on" : ""}`} aria-pressed={on} aria-label={tr(ACC_KEYS[acc])} title={tr(ACC_KEYS[acc])} data-testid={`look-acc-${acc}`} onClick={() => toggle(acc)}>
                <AccIcon acc={acc} />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Records({ lang, save, nowMs, actions: a }: { lang: Lang; save: Save; nowMs: number; actions: ProfileActions }) {
  const tr = translator(lang);
  const tpl = { m: tr("durM"), h: tr("durH"), hm: tr("durHM") };
  const dur = (s: number) => durationText(s, tpl);
  // 存档每 15 秒心跳一次就是一个新对象；按"存档 + 分钟"算一次就够
  const minute = Math.floor(nowMs / 60_000);
  const stats = useMemo(() => focusStats(save, nowMs, CAL), [save, minute]);
  const days = useMemo(() => heatmap(save, nowMs, CAL), [save, minute]);
  const progress = useMemo(() => inProgressTasks(save), [save]);
  const done = useMemo(() => completedByDay(save, CAL), [save]);
  const today = CAL.dayKey(nowMs);
  const dayName = (d: string) => (d === today ? tr("dateToday") : d === addDays(today, -1) ? tr("dateYesterday") : shortDate(lang, d));
  const tiles: Array<[StringKey, string, string]> = [
    ["statToday", dur(stats.todaySeconds), "today"],
    ["statWeek", dur(stats.weekSeconds), "week"],
    ["statTotal", dur(stats.totalSeconds), "total"],
    ["statStreak", fill(tr("streakDays"), { n: stats.streak }), "streak"],
  ];
  return (
    <div class="records">
      <div class="stats">
        {tiles.map(([k, v, id]) => (
          <div key={id} class={`stat${id === "streak" && stats.checkedInToday ? " lit" : ""}`} data-testid={`stat-${id}`}>
            <span class="stat-label">{tr(k)}</span>
            <span class="stat-value">{v}</span>
          </div>
        ))}
      </div>
      <div class="card">
        <div class="card-head">
          <h3>{tr("calendarTitle")}</h3>
          <span class="card-sub">{tr("calendarHint")}</span>
        </div>
        <Heatmap lang={lang} days={days} />
      </div>
      <div class="card">
        <div class="card-head">
          <h3>{tr("recordsProgress")}</h3>
          <span class="card-sub">{progress.length || ""}</span>
        </div>
        {progress.length === 0 ? (
          <p class="empty">{tr("recordsNoProgress")}</p>
        ) : (
          <ul class="tasks" data-testid="tasks-progress">
            {progress.map((t) => (
              <li key={t.id} class="task" data-task={t.text}>
                <span class="task-dot" aria-hidden="true" />
                <span class="task-text">{t.text}</span>
                <span class="task-time">{dur(t.totalSeconds)}</span>
                <span class="task-acts">
                  <button class="link-btn strong" data-testid="task-done" onClick={() => a.onCompleteTask(t.id)}>
                    {tr("taskMarkDone")}
                  </button>
                  <ConfirmDelete label={tr("taskDelete")} ask={tr("taskDeleteAsk")} confirm={tr("taskDelete")} cancel={tr("cancel")} onConfirm={() => a.onDeleteTask(t.id)} testid="task-delete" />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div class="card">
        <div class="card-head">
          <h3>{tr("recordsDone")}</h3>
        </div>
        {done.length === 0 ? (
          <p class="empty">{tr("recordsNoDone")}</p>
        ) : (
          <div data-testid="tasks-done">
            {done.map((g) => (
              <div key={g.day} class="done-day">
                <h4>{dayName(g.day)}</h4>
                <ul class="tasks">
                  {g.tasks.map((t) => (
                    <li key={t.id} class="task done" data-task={t.text}>
                      <svg class="task-check" viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M3.5 8.5l3 3 6-7" />
                      </svg>
                      <span class="task-text">{t.text}</span>
                      <span class="task-time">{dur(t.totalSeconds)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * wide：选项多（五种语言）时用的紧凑排法（style.css 的 .seg.wide：按钮不设最小宽度、两边留白小一点）。
 * 选项的 lang：这个选项的文字是哪种语言（语言按钮"日本語""繁體中文"按各自的字形和字体显示，style.css 的 .seg button[lang]）。
 */
function Segmented<T extends string | number>({ label, value, options, onPick, testid, wide = false }: { label: string; value: T; options: ReadonlyArray<{ v: T; text: string; lang?: string }>; onPick(v: T): void; testid: string; wide?: boolean }) {
  return (
    <div class={wide ? "seg wide" : "seg"} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.v)} lang={o.lang} role="radio" aria-checked={o.v === value} class={o.v === value ? "on" : ""} data-testid={`${testid}-${o.v}`} onClick={() => o.v !== value && onPick(o.v)}>
          {o.text}
        </button>
      ))}
    </div>
  );
}

function Settings({ lang, save, quality, touch, onLang, onSettings }: { lang: Lang; save: Save; quality: QualityNow; touch: boolean; onLang(l: Lang): void; onSettings(p: SettingsPatch): void }) {
  const tr = translator(lang);
  const s = save.settings;
  const vols: Array<["music" | "waves" | "rain", StringKey]> = [
    ["music", "volMusic"],
    ["waves", "volWaves"],
    ["rain", "volRain"],
  ];
  return (
    <div class="settings">
      <div class="set-row">
        <span class="set-label">{tr("setLang")}</span>
        <Segmented
          label={tr("setLang")}
          testid="set-lang"
          value={lang}
          wide
          options={LANGS.map((l) => ({ v: l, text: LANG_NAMES[l], lang: HTML_LANG[l] }))}
          onPick={onLang}
        />
      </div>
      <div class="set-row">
        <span class="set-label">{tr("setPomodoro")}</span>
        <Segmented label={tr("setPomodoro")} testid="set-pomo" value={s.pomodoro} options={POMODORO_MODES.map((m) => ({ v: m, text: POMO_LABEL[m] ?? tr("pomoOff") }))} onPick={(m) => onSettings({ pomodoro: m })} />
      </div>
      {touch && (
        <div class="set-row">
          {/* 整体帧率（2026-11-28）：触屏设备默认 30（没点过时跟着设备：存档里没有 fps）。桌面不显示这一项（桌面不限） */}
          <span class="set-label">
            {tr("setFpsAll")}
            <small>{tr("setFpsAllHint")}</small>
          </span>
          <Segmented
            label={tr("setFpsAll")}
            testid="set-fps-all"
            value={s.fps ?? 30}
            options={[
              { v: 30, text: "30" },
              { v: 60, text: "60" },
            ]}
            onPick={(v) => onSettings({ fps: v as 30 | 60 })}
          />
        </div>
      )}
      <div class="set-row">
        <span class="set-label">
          {tr("setFps")}
          <small>{tr("setFpsHint")}</small>
        </span>
        <Segmented
          label={tr("setFps")}
          testid="set-fps"
          value={s.focusFps}
          options={[
            { v: 30, text: "30" },
            { v: 60, text: "60" },
          ]}
          onPick={(v) => onSettings({ focusFps: v as 30 | 60 })}
        />
      </div>
      <div class="set-row">
        {/* 画质（M5 批次 B）：现在用的档和它改了什么（app/quality.ts 的档对象：分辨率比例、远处 NPC 的描边和动画） */}
        <span class="set-label">
          {tr("setQuality")}
          <small data-testid="quality-now">{fill(tr(s.quality === "auto" ? "qualityNowAuto" : "qualityNow"), { tier: tr(QUALITY_LABEL[quality.tier]), n: Math.round(quality.scale * 100) })}</small>
          {QUALITY[quality.tier].npcOutlineM < Infinity && <small>{tr("qualityFarNpc")}</small>}
        </span>
        <Segmented label={tr("setQuality")} testid="set-quality" value={s.quality} options={QUALITY_SETTINGS.map((q) => ({ v: q, text: tr(QUALITY_LABEL[q]) }))} onPick={(q) => onSettings({ quality: q })} />
      </div>
      <div class="set-block">
        <span class="set-label">{tr("setVolume")}</span>
        {vols.map(([k, label]) => (
          <label key={k} class="vol">
            <span>{tr(label)}</span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(s.volumes[k] * 100)}
              data-testid={`set-vol-${k}`}
              style={{ "--fill": `${Math.round(s.volumes[k] * 100)}%` }}
              onInput={(e) => onSettings({ volumes: { [k]: Number((e.currentTarget as HTMLInputElement).value) / 100 } })}
            />
            <span class="vol-num">{Math.round(s.volumes[k] * 100)}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
