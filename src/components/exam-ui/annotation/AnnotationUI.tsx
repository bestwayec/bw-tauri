import { Fragment, useEffect, useRef } from "react";
import { buildSegments, HIGHLIGHT_COLORS, type AnnotationSpan, type HighlightColor } from "@/lib/annotations";
import type { Annotator } from "./useAnnotator";

const COLOR_LABEL: Record<HighlightColor, string> = {
  yellow: "Yellow",
  blue: "Blue",
  green: "Green",
  pink: "Pink",
};
const COLOR_KEY: Record<HighlightColor, string> = { yellow: "H", blue: "B", green: "G", pink: "P" };

/**
 * Render `[start, end)` of `text` as annotated leaves. Each leaf carries
 * `data-anno-off` so DOM selections map back to exact canonical offsets.
 * Pure React output — no imperative DOM mutation, no Highlight API.
 */
export function AnnotatedRun(props: {
  text: string;
  spans: readonly AnnotationSpan[];
  start: number;
  end: number;
  onNoteClick?: (id: string) => void;
}) {
  const segs = buildSegments(props.text, props.spans, props.start, props.end);
  return (
    <>
      {segs.map((s) => {
        const marked = Boolean(s.color || s.underline || s.strikethrough || s.noteIds.length);
        const cls = [
          s.color ? `exam-mark exam-mark-${s.color}` : "",
          s.underline ? "anno-ul" : "",
          s.strikethrough ? "anno-st" : "",
          s.noteIds.length ? "anno-noted" : "",
        ]
          .filter(Boolean)
          .join(" ");
        const leafProps = {
          "data-anno-off": s.start,
          "data-anno-marked": marked ? "1" : undefined,
          "data-anno-id": s.highlightId,
          className: cls || undefined,
        };
        return (
          <Fragment key={s.start}>
            {s.noteStartIds.map((id) => {
              const note = props.spans.find((x) => x.id === id)?.note ?? "";
              return (
                <button
                  key={id}
                  type="button"
                  data-anno-ignore=""
                  className="anno-note-badge"
                  aria-label={`Note: ${note}`}
                  title={note}
                  onMouseUp={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onNoteClick?.(id);
                  }}
                />
              );
            })}
            {s.color ? <mark {...leafProps}>{s.text}</mark> : <span {...leafProps}>{s.text}</span>}
          </Fragment>
        );
      })}
    </>
  );
}

/** Floating, keyboard-accessible annotation toolbar. */
export function AnnotationToolbar({ a }: { a: Annotator }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const t = a.toolbar;
  if (!t) return null;
  return (
    <div
      ref={ref}
      className="anno-toolbar"
      data-anno-ignore=""
      data-placement={t.placement}
      role="toolbar"
      aria-label="Text tools"
      style={{ left: t.x, top: t.y }}
      onMouseDown={(e) => e.preventDefault()}
      onMouseUp={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        const items = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? []);
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = items[(i + (e.key === "ArrowRight" ? 1 : -1) + items.length) % items.length];
        next?.focus();
        e.preventDefault();
      }}
    >
      {HIGHLIGHT_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          className={`anno-swatch anno-swatch-${c}`}
          onClick={() => a.mark("highlight", c)}
          title={`Highlight ${COLOR_LABEL[c]} (Alt+${COLOR_KEY[c]})`}
          aria-label={`Highlight ${COLOR_LABEL[c]}`}
        >
          <span aria-hidden="true" />
          <span className="anno-swatch-label">{COLOR_LABEL[c]}</span>
        </button>
      ))}
      <span className="anno-sep" aria-hidden="true" />
      <button type="button" className="anno-tool" onClick={() => a.mark("underline")} title="Underline (Alt+U)">
        <u>Underline</u>
      </button>
      <button type="button" className="anno-tool" onClick={() => a.mark("strikethrough")} title="Strike through (Alt+S)">
        <s>Strike</s>
      </button>
      <button type="button" className="anno-tool" onClick={() => a.startNote()} title="Add note (Alt+N)">
        + Note
      </button>
      <button type="button" className="anno-tool" onClick={() => a.clear()} title="Clear marks in selection (Alt+C)">
        Clear
      </button>
      <span className="anno-sep" aria-hidden="true" />
      <button type="button" className="anno-tool" onClick={a.undo} disabled={!a.canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
        ↶
      </button>
      <button type="button" className="anno-tool" onClick={a.redo} disabled={!a.canRedo} title="Redo (Ctrl+Y)" aria-label="Redo">
        ↷
      </button>
    </div>
  );
}

/** Small dialog for adding or editing a range note. */
export function NoteEditor({ a, text }: { a: Annotator; text: string }) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const ed = a.editor;
  useEffect(() => {
    if (ed) ref.current?.focus();
  }, [ed?.id, ed?.range?.start]);
  if (!ed) return null;
  const quote = ed.range ? text.slice(ed.range.start, ed.range.end) : "";
  return (
    <div className="anno-note-editor" data-anno-ignore="" role="dialog" aria-label={ed.id ? "Edit note" : "Add note"} onMouseUp={(e) => e.stopPropagation()}>
      {quote && <blockquote className="anno-note-quote">“{quote.length > 120 ? `${quote.slice(0, 120)}…` : quote}”</blockquote>}
      <textarea
        ref={ref}
        rows={3}
        value={ed.value}
        aria-label="Note text"
        placeholder="Write a private note…"
        onChange={(e) => a.setEditor({ ...ed, value: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            a.saveNote();
          } else if (e.key === "Escape") {
            e.preventDefault();
            a.setEditor(null);
          }
        }}
        className="exam-input"
      />
      <div className="anno-note-actions">
        {ed.id && (
          <button
            type="button"
            className="exam-btn-ghost exam-btn-xs"
            onClick={() => {
              a.deleteSpan(ed.id as string);
              a.setEditor(null);
            }}
          >
            Delete note
          </button>
        )}
        <span style={{ flex: 1 }} />
        <button type="button" className="exam-btn-ghost exam-btn-xs" onClick={() => a.setEditor(null)}>
          Cancel
        </button>
        <button type="button" className="exam-btn-primary exam-btn-xs" onClick={a.saveNote}>
          Save note
        </button>
      </div>
    </div>
  );
}
