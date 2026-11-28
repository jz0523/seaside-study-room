/** 主页里改名字、外观、语言、设置（规格 3.6）。都返回新存档；值不合法时原样返回（或给出原因）。 */
import { type AvatarSpec, validateLook } from "../avatar/looks";
import { type Lang, isLang } from "../i18n/strings";
import { type PomodoroMode, type QualitySetting, type Save, type Settings, NAME_MAX, POMODORO_MODES, QUALITY_SETTINGS } from "./save";
import { graphemeCount, normalizeLine } from "./text";

export type NameResult = { ok: true; save: Save } | { ok: false; reason: "empty" | "tooLong" };

/** 改名字：规范化后 1–16 字。 */
export function setName(save: Save, raw: string): NameResult {
  const name = normalizeLine(raw);
  if (!name) return { ok: false, reason: "empty" };
  if (graphemeCount(name) > NAME_MAX) return { ok: false, reason: "tooLong" };
  return { ok: true, save: name === save.profile.name ? save : { ...save, profile: { ...save.profile, name } } };
}

/** 换装：先过 validateLook（越界的项回退默认）。 */
export function setLook(save: Save, look: AvatarSpec): Save {
  return { ...save, profile: { ...save.profile, avatar: validateLook(look) } };
}

export function setLang(save: Save, lang: Lang): Save {
  if (!isLang(lang)) return save;
  return lang === save.profile.lang ? save : { ...save, profile: { ...save.profile, lang } };
}

export type SettingsPatch = { pomodoro?: PomodoroMode; focusFps?: 30 | 60; volumes?: Partial<Settings["volumes"]>; quality?: QualitySetting; fps?: 30 | 60 };

/** 改设置：不合法的项忽略；音量夹到 [0, 1]。 */
export function setSettings(save: Save, patch: SettingsPatch): Save {
  const s = save.settings;
  const vol = (v: number | undefined, old: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : old);
  const next: Settings = {
    pomodoro: patch.pomodoro && POMODORO_MODES.includes(patch.pomodoro) ? patch.pomodoro : s.pomodoro,
    focusFps: patch.focusFps === 30 || patch.focusFps === 60 ? patch.focusFps : s.focusFps,
    volumes: {
      music: vol(patch.volumes?.music, s.volumes.music),
      waves: vol(patch.volumes?.waves, s.volumes.waves),
      rain: vol(patch.volumes?.rain, s.volumes.rain),
    },
    quality: patch.quality && QUALITY_SETTINGS.includes(patch.quality) ? patch.quality : s.quality,
  };
  // 整体帧率（2026-11-28）：只有点过才有这个字段
  const fps = patch.fps === 30 || patch.fps === 60 ? patch.fps : s.fps;
  if (fps !== undefined) next.fps = fps;
  return { ...save, settings: next };
}
