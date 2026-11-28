import { useMemo, useRef, useState } from "preact/hooks";
import { NOTE_PALETTE } from "../env/palette";
import { generateNpcProfiles, npcName } from "../game/npcs";
import { LIMITS, WALL_TEXT_MAX, type Save } from "../game/save";
import { graphemeCount, normalizeMultiline } from "../game/text";
import { wallItems, type AddNoteResult } from "../game/wall";
import { type Lang, type StringKey } from "../i18n/strings";
import { ConfirmDelete, Sheet, translator } from "./common";
import { fill } from "./format";
import { hash01 } from "../world/wallNotes";

export type PostResult = Exclude<AddNoteResult, { ok: true }>["reason"] | null;
export type WallActions = { onClose(): void; onPost(text: string, color: number): PostResult; onDeleteNote(id: string): void };

const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
const NOTE_NAMES: StringKey[] = ["noteYellow", "notePink", "noteMint", "noteSky", "noteApricot"];
/** 预置便利贴的署名：对应 NPC 的名字（固定种子，和场景里的 NPC 是同一批人）。 */
const NPCS = generateNpcProfiles();

/**
 * 便利贴面板（规格 6.4）：分享墙的 2D 版。上面是全部便利贴（卡片网格：文字、颜色、署名——预置的署名是写它的 NPC，玩家的是"我"；
 * 自己的有"撕掉"按钮，二次确认），下面是张贴区（≤ 100 字的多行输入、5 个颜色圆点、"贴上去"、字数）。贴上去之后 3D 墙上马上多一张（main.ts 重建贴片）。
 */
export function WallPanel({ lang, save, actions: a, touch = false }: { lang: Lang; save: Save; actions: WallActions; touch?: boolean }) {
  const tr = translator(lang);
  const items = useMemo(() => wallItems(save, lang), [save, lang]);
  const [text, setText] = useState("");
  const [color, setColor] = useState(0);
  const [error, setError] = useState<PostResult>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const clean = normalizeMultiline(text);
  const count = graphemeCount(clean);
  const tooLong = count > WALL_TEXT_MAX;
  const full = save.wallNotes.length >= LIMITS.wallNotes;
  const canPost = clean !== "" && !tooLong && !full;
  const post = () => {
    if (!canPost) return;
    const r = a.onPost(text, color);
    setError(r);
    if (r === null) {
      setText("");
      box.current?.focus({ preventScroll: true });
    }
  };
  const warn = tooLong ? tr("wallTooLong") : full || error === "full" ? tr("wallFull") : null;
  return (
    <Sheet label={tr("wallTitle")} testid="wall" onClose={a.onClose} closeLabel={tr("close")} class="wall" initialFocus={touch ? undefined : box}>
      <header class="wall-head">
        <h2>{tr("wallTitle")}</h2>
        <p class="sub">
          {tr("wallSub")}
          <span class="wall-count" data-testid="wall-count">
            {fill(tr("wallCount"), { n: items.length })}
          </span>
        </p>
      </header>
      <div class="wall-board" data-testid="wall-notes">
        {items.map((it) => (
          <article
            key={it.id}
            class={`note${it.mine ? " mine" : ""}`}
            data-note={it.id}
            style={{ "--note": hex(NOTE_PALETTE.notes[it.color] ?? NOTE_PALETTE.notes[0]), "--tilt": `${((hash01(it.id, 3) * 2 - 1) * 1.6).toFixed(2)}deg` }}
          >
            <i class="note-pin" aria-hidden="true" />
            <p class="note-text">{it.text}</p>
            <footer class="note-foot">
              <span class="note-by">— {it.mine ? tr("wallMe") : NPCS[it.npc ?? 0] ? npcName(NPCS[it.npc ?? 0]!, lang) : ""}</span>
              {it.mine && <ConfirmDelete label={tr("wallDelete")} ask={tr("wallDeleteAsk")} confirm={tr("wallDelete")} cancel={tr("cancel")} onConfirm={() => a.onDeleteNote(it.id)} testid="note-delete" />}
            </footer>
          </article>
        ))}
      </div>
      <div class="compose" style={{ "--note": hex(NOTE_PALETTE.notes[color]!) }}>
        <textarea
          ref={box}
          class={`compose-text${tooLong ? " bad" : ""}`}
          data-testid="wall-input"
          rows={3}
          value={text}
          maxLength={WALL_TEXT_MAX * 4}
          placeholder={tr("wallPlaceholder")}
          spellcheck={false}
          onInput={(e) => {
            setText((e.currentTarget as HTMLTextAreaElement).value);
            setError(null);
          }}
          onKeyDown={(e) => {
            // Ctrl / ⌘ + 回车 = 贴上去（单独的回车是换行）
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) {
              e.preventDefault();
              post();
            }
          }}
        />
        <div class="compose-bar">
          <div class="dots" role="radiogroup" aria-label={tr("wallColor")}>
            {NOTE_PALETTE.notes.map((c, i) => (
              <button key={i} class={`dot${i === color ? " on" : ""}`} role="radio" aria-checked={i === color} aria-label={tr(NOTE_NAMES[i]!)} title={tr(NOTE_NAMES[i]!)} data-testid={`wall-color-${i}`} style={{ "--sw": hex(c) }} onClick={() => setColor(i)} />
            ))}
          </div>
          <span class={`count${tooLong ? " warn" : ""}`} data-testid="wall-chars">
            {count}/{WALL_TEXT_MAX}
          </span>
          {warn && (
            <span class="warn" data-testid="wall-warn">
              {warn}
            </span>
          )}
          <button class="btn primary" data-testid="wall-post" disabled={!canPost} onClick={post}>
            {tr("wallPost")}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
