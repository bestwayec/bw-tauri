import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  canonicalText,
  toLegacyMarks,
  type AnnotationDoc,
  type HighlightColor,
  type LegacyPassageMarks,
  type StickyMarginNote,
} from "@/lib/annotations";
import { AnnotatedRun, AnnotationToolbar, NoteEditor } from "./annotation/AnnotationUI";
import { useAnnotator } from "./annotation/useAnnotator";

export type { HighlightColor, StickyMarginNote };

/** Phrase-shaped marks still accepted by the legacy `/tests` marks endpoint. */
export type PassageMarks = LegacyPassageMarks;

type Props = {
  partKey: string;
  passageText: string;
  fontSize: number;
  /** Storage scope, e.g. `examui.marks.mock.<attemptId>` (also the v1 legacy key prefix). */
  storageKey: string;
  /** Optional server sync (legacy tests flow). Mock flow omits it. */
  onPersist?: (partKey: string, marks: PassageMarks) => void;
  noteOpen: boolean;
  onToggleNote: () => void;
};

/**
 * Reading passage with paragraph letters (A, B, C…) and Annotation Engine 2.0:
 * exact-range highlights in four colours, underline, strikethrough, range
 * notes, undo/redo and a private notes drawer. Annotations are scoped to the
 * signed-in account + attempt + passage and persisted to localStorage and
 * strict-durability IndexedDB.
 */
export default function PassagePane(p: Props) {
  const canon = useMemo(() => canonicalText(p.passageText), [p.passageText]);
  const onPersist = p.onPersist;
  const onChange = useCallback(
    (doc: AnnotationDoc) => {
      if (!onPersist) return;
      onPersist(p.partKey, toLegacyMarks(doc));
    },
    [onPersist, p.partKey],
  );
  const a = useAnnotator({
    scope: p.storageKey,
    sourceId: `passage:${p.partKey}`,
    text: canon.text,
    legacyKey: `${p.storageKey}.${p.partKey}`,
    onChange,
  });
  const doc = a.doc;
  const rangeNotes = doc.spans.filter((s) => s.kind === "note");
  const markCount = doc.spans.length - rangeNotes.length;

  // Scratchpad: keystrokes are cached immediately and folded into one history entry.
  const [scratch, setScratch] = useState(doc.scratch);
  const scratchTimer = useRef<number | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  useEffect(() => setScratch(doc.scratch), [doc.scratch]);
  useEffect(() => () => {
    if (scratchTimer.current) window.clearTimeout(scratchTimer.current);
  }, []);
  const onScratch = (value: string) => {
    setScratch(value);
    if (scratchTimer.current) window.clearTimeout(scratchTimer.current);
    scratchTimer.current = window.setTimeout(() => {
      if (value !== docRef.current.scratch) a.commit({ ...docRef.current, scratch: value });
    }, 400);
  };

  const addSticky = (comment: string) => {
    const c = comment.trim();
    if (!c) return;
    const entry: StickyMarginNote = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      quote: "",
      comment: c,
      createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
    a.commit({ ...doc, sticky: [...doc.sticky, entry] });
  };

  return (
    <div className="exam-passagewrap">
      <div
        ref={a.rootRef}
        {...a.rootHandlers}
        data-annotatable-root="true"
        className="exam-passage"
        style={{ fontSize: p.fontSize }}
      >
        {canon.paragraphs.map((para, i) => (
          <div key={para.start} className="exam-para">
            <span className="exam-para-letter" aria-hidden="true" data-anno-ignore="">
              {String.fromCharCode(65 + (i % 26))}
            </span>
            <p>
              <AnnotatedRun text={canon.text} spans={doc.spans} start={para.start} end={para.end} onNoteClick={(id) => {
                a.editNote(id);
              }} />
            </p>
          </div>
        ))}
        <AnnotationToolbar a={a} />
        <NoteEditor a={a} text={canon.text} />
      </div>
      {p.noteOpen && (
        <div className="exam-notebox" role="region" aria-label="Margin notes and highlights">
          <div className="anno-drawer-head">
            <p className="exam-notehead">
              Notes &amp; annotations ({rangeNotes.length + doc.sticky.length})
            </p>
            <div className="anno-drawer-actions">
              <button type="button" className="exam-btn-ghost exam-btn-xs" onClick={a.undo} disabled={!a.canUndo}>
                Undo
              </button>
              <button type="button" className="exam-btn-ghost exam-btn-xs" onClick={a.redo} disabled={!a.canRedo}>
                Redo
              </button>
              {markCount > 0 && (
                <button type="button" onClick={a.clearAll} className="exam-btn-ghost exam-btn-xs">
                  Clear {markCount} mark{markCount === 1 ? "" : "s"}
                </button>
              )}
            </div>
          </div>

          {(rangeNotes.length > 0 || doc.sticky.length > 0) && (
            <ul className="anno-note-list">
              {rangeNotes.map((n) => (
                <li key={n.id} className="anno-note-card">
                  <blockquote className="anno-note-quote">“{n.quote.length > 90 ? `${n.quote.slice(0, 90)}…` : n.quote}”</blockquote>
                  <div className="anno-note-row">
                    <span className="anno-note-text">{n.note}</span>
                    <button type="button" className="exam-btn-ghost exam-btn-xs" onClick={() => a.editNote(n.id)}>
                      Edit
                    </button>
                    <button type="button" aria-label="Delete note" className="exam-btn-ghost exam-btn-xs" onClick={() => a.deleteSpan(n.id)}>
                      ✕
                    </button>
                  </div>
                </li>
              ))}
              {doc.sticky.map((item) => (
                <li key={item.id} className="anno-note-card">
                  {item.quote && <blockquote className="anno-note-quote">“{item.quote}”</blockquote>}
                  <div className="anno-note-row">
                    <span className="anno-note-text">{item.comment}</span>
                    <button
                      type="button"
                      onClick={() => a.commit({ ...doc, sticky: doc.sticky.filter((x) => x.id !== item.id) })}
                      aria-label="Delete margin note"
                      className="exam-btn-ghost exam-btn-xs"
                    >
                      ✕
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {doc.unanchored.length > 0 && (
            <div className="anno-unanchored" role="note">
              <p className="exam-notehead">Earlier marks that could not be placed exactly</p>
              <ul>
                {doc.unanchored.map((u, i) => (
                  <li key={`${u.quote}-${i}`}>
                    “{u.quote}” <span className="anno-muted">({u.kind}{u.note ? ` — ${u.note}` : ""})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <form
            className="anno-sticky-form"
            onSubmit={(e) => {
              e.preventDefault();
              const input = e.currentTarget.elements.namedItem("sticky") as HTMLInputElement;
              addSticky(input.value);
              input.value = "";
            }}
          >
            <input name="sticky" type="text" placeholder="Add a margin note…" aria-label="Margin note" className="exam-input text-xs" />
            <button type="submit" className="exam-btn-primary exam-btn-xs shrink-0">
              + Pin
            </button>
          </form>

          <p className="exam-notehead">Scratchpad (private — not graded)</p>
          <textarea
            value={scratch}
            onChange={(e) => onScratch(e.target.value)}
            rows={3}
            placeholder="Type notes about this passage…"
            aria-label="Scratchpad"
            className="exam-notearea"
          />
        </div>
      )}
    </div>
  );
}
