import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addRangeNote,
  applyMark,
  clearAllMarks,
  clearRange,
  historyPush,
  historyRedo,
  historyUndo,
  isEmptyDoc,
  loadDocDurable,
  loadDocSync,
  removeSpan,
  saveDoc,
  spansAt,
  updateNote,
  type AnnotationDoc,
  type HighlightColor,
  type History,
  type TextRange,
} from "@/lib/annotations";
import { placeToolbar, pointToOffset, selectionOffsets } from "@/lib/annotation-dom";
import { useSessionStore } from "@/lib/session-store";

/** Only the most recently used annotator reacts to Ctrl+Z / Alt+H etc. */
let activeAnnotator: string | null = null;

export interface ToolbarState {
  range: TextRange;
  x: number;
  y: number;
  placement: "above" | "below";
  /** Set when opened by clicking an existing mark rather than selecting text. */
  fromMark: boolean;
}

export interface NoteEditorState {
  id: string | null;
  range: TextRange | null;
  value: string;
}

export interface UseAnnotatorOptions {
  /** Storage scope, e.g. `examui.marks.mock.<attemptId>`. */
  scope: string;
  sourceId: string;
  /** Canonical text the offsets refer to. */
  text: string;
  /** Legacy v1 localStorage key to migrate from (passages only). */
  legacyKey?: string;
  onChange?: (doc: AnnotationDoc) => void;
}

const TOOLBAR_SIZE = { width: 360, height: 44 };

function isEditableTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']"));
}

export function useAnnotator(o: UseAnnotatorOptions) {
  const accountId = useSessionStore((s) => s.profile?.id ?? "anon");
  const myId = useMemo(() => `${o.scope}::${o.sourceId}::${Math.random().toString(36).slice(2, 8)}`, [o.scope, o.sourceId]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const load = useCallback(
    () => loadDocSync({ accountId, scope: o.scope, sourceId: o.sourceId, text: o.text, legacyKey: o.legacyKey }),
    [accountId, o.scope, o.sourceId, o.text, o.legacyKey],
  );
  const [hist, setHist] = useState<History<AnnotationDoc>>(() => ({ past: [], present: load(), future: [] }));
  const histRef = useRef(hist);
  histRef.current = hist;
  const [toolbar, setToolbar] = useState<ToolbarState | null>(null);
  const [editor, setEditor] = useState<NoteEditorState | null>(null);
  const onChangeRef = useRef(o.onChange);
  onChangeRef.current = o.onChange;
  const pointerType = useRef<string>("mouse");

  // Reload on account / attempt / source / revision change; never leak state across scopes.
  useEffect(() => {
    const fresh = load();
    setHist({ past: [], present: fresh, future: [] });
    setToolbar(null);
    setEditor(null);
    let alive = true;
    if (isEmptyDoc(fresh)) {
      // localStorage may have been evicted after a crash — recover the durable copy.
      void loadDocDurable(accountId, o.scope, o.sourceId, o.text).then((d) => {
        if (alive && d && !isEmptyDoc(d) && isEmptyDoc(histRef.current.present)) {
          setHist({ past: [], present: d, future: [] });
        }
      });
    }
    return () => {
      alive = false;
    };
  }, [load, accountId, o.scope, o.sourceId, o.text]);

  const persist = useCallback(
    (doc: AnnotationDoc) => {
      void saveDoc(accountId, o.scope, doc);
      try {
        onChangeRef.current?.(doc);
      } catch {
        /* best-effort server sync */
      }
    },
    [accountId, o.scope],
  );

  const commit = useCallback(
    (next: AnnotationDoc) => {
      const cur = histRef.current;
      if (next === cur.present) return;
      const h = historyPush(cur, next);
      histRef.current = h;
      setHist(h);
      persist(next);
    },
    [persist],
  );

  const undo = useCallback(() => {
    const h = historyUndo(histRef.current);
    if (h === histRef.current) return;
    histRef.current = h;
    setHist(h);
    persist(h.present);
  }, [persist]);
  const redo = useCallback(() => {
    const h = historyRedo(histRef.current);
    if (h === histRef.current) return;
    histRef.current = h;
    setHist(h);
    persist(h.present);
  }, [persist]);

  const doc = hist.present;
  const text = o.text;

  const dismiss = useCallback(() => {
    setToolbar(null);
  }, []);

  const clearSelection = () => {
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      /* noop */
    }
  };

  const openFor = useCallback(
    (range: TextRange, rect: { left: number; top: number; bottom: number; width: number }, fromMark: boolean) => {
      const root = rootRef.current;
      if (!root) return;
      const host = root.getBoundingClientRect();
      const width = Math.min(TOOLBAR_SIZE.width, Math.max(200, host.width - 16));
      const pos = placeToolbar(rect, { left: host.left, top: host.top, width: host.width }, { width, height: TOOLBAR_SIZE.height });
      // Touch: native selection handles/action bar sit above the text — prefer below.
      const placement = pointerType.current === "touch" ? "below" : pos.placement;
      const y = placement === "below" && pos.placement === "above" ? rect.bottom - host.top + 8 : pos.y;
      setToolbar({ range, x: pos.x, y, placement, fromMark });
      activeAnnotator = myId;
    },
    [myId],
  );

  const readSelection = useCallback(() => {
    const s = selectionOffsets(rootRef.current);
    if (!s) return false;
    openFor(s.range, s.rect, false);
    return true;
  }, [openFor]);

  /** Mouse/touch/keyboard selection finished inside the root. */
  const onSelectEnd = useCallback(
    (e?: { target: EventTarget | null; clientX?: number; clientY?: number }) => {
      activeAnnotator = myId;
      window.setTimeout(() => {
        if (readSelection()) return;
        // Plain click: open tools for an existing mark under the pointer.
        const root = rootRef.current;
        const target = e?.target as HTMLElement | null;
        const leaf = target?.closest?.("[data-anno-off]") as HTMLElement | null;
        if (!root || !leaf || !root.contains(leaf) || !leaf.dataset.annoMarked) {
          setToolbar(null);
          return;
        }
        let offset = Number(leaf.dataset.annoOff);
        const pos = typeof document.caretRangeFromPoint === "function" && e?.clientX !== undefined
          ? document.caretRangeFromPoint(e.clientX, e.clientY ?? 0)
          : null;
        if (pos) offset = pointToOffset(root, pos.startContainer, pos.startOffset) ?? offset;
        const hits = spansAt(histRef.current.present, offset).filter((s) => s.kind !== "note");
        if (!hits.length) {
          setToolbar(null);
          return;
        }
        const start = Math.min(...hits.map((h) => h.start));
        const end = Math.max(...hits.map((h) => h.end));
        openFor({ start, end }, leaf.getBoundingClientRect(), true);
      }, pointerType.current === "touch" ? 120 : 0);
    },
    [myId, openFor, readSelection],
  );

  // Android/iOS long-press selection arrives via selectionchange, not mouseup.
  useEffect(() => {
    let t: number | null = null;
    const onSel = () => {
      if (pointerType.current !== "touch") return;
      if (t) window.clearTimeout(t);
      t = window.setTimeout(() => {
        readSelection();
      }, 350);
    };
    document.addEventListener("selectionchange", onSel);
    return () => {
      document.removeEventListener("selectionchange", onSel);
      if (t) window.clearTimeout(t);
    };
  }, [readSelection]);

  const mark = useCallback(
    (kind: "highlight" | "underline" | "strikethrough", color: HighlightColor = "yellow", range?: TextRange) => {
      const r = range ?? toolbar?.range;
      if (!r) return;
      commit(applyMark(histRef.current.present, text, r, kind, color));
      clearSelection();
      setToolbar(null);
    },
    [commit, text, toolbar],
  );

  const clear = useCallback(
    (range?: TextRange) => {
      const r = range ?? toolbar?.range;
      if (!r) return;
      commit(clearRange(histRef.current.present, text, r));
      clearSelection();
      setToolbar(null);
    },
    [commit, text, toolbar],
  );

  const startNote = useCallback(
    (range?: TextRange) => {
      const r = range ?? toolbar?.range;
      if (!r) return;
      setEditor({ id: null, range: r, value: "" });
      clearSelection();
      setToolbar(null);
    },
    [toolbar],
  );

  const editNote = useCallback((id: string) => {
    const s = histRef.current.present.spans.find((x) => x.id === id);
    if (s) setEditor({ id, range: { start: s.start, end: s.end }, value: s.note ?? "" });
    activeAnnotator = myId;
  }, [myId]);

  const saveNote = useCallback(() => {
    if (!editor) return;
    const value = editor.value.trim();
    const cur = histRef.current.present;
    if (editor.id) {
      commit(value ? updateNote(cur, editor.id, value) : removeSpan(cur, editor.id));
    } else if (editor.range && value) {
      commit(addRangeNote(cur, text, editor.range, value).doc);
    }
    setEditor(null);
  }, [commit, editor, text]);

  const deleteSpan = useCallback((id: string) => commit(removeSpan(histRef.current.present, id)), [commit]);
  const clearAll = useCallback(() => commit(clearAllMarks(histRef.current.present)), [commit]);

  // Keyboard: shortcuts act on the current selection in *this* annotator only.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (activeAnnotator === myId) {
          setToolbar(null);
          setEditor(null);
        }
        return;
      }
      if (isEditableTarget(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && activeAnnotator === myId) {
        const k = e.key.toLowerCase();
        if (k === "z" && !e.shiftKey) {
          e.preventDefault();
          undo();
          return;
        }
        if (k === "y" || (k === "z" && e.shiftKey)) {
          e.preventDefault();
          redo();
          return;
        }
      }
      if (!e.altKey || mod) return;
      const s = selectionOffsets(rootRef.current);
      const range = s?.range ?? (activeAnnotator === myId ? toolbar?.range : undefined);
      if (!range) return;
      const k = e.key.toLowerCase();
      const map: Record<string, () => void> = {
        h: () => mark("highlight", "yellow", range),
        b: () => mark("highlight", "blue", range),
        g: () => mark("highlight", "green", range),
        p: () => mark("highlight", "pink", range),
        u: () => mark("underline", "yellow", range),
        s: () => mark("strikethrough", "yellow", range),
        n: () => startNote(range),
        c: () => clear(range),
      };
      if (map[k]) {
        e.preventDefault();
        activeAnnotator = myId;
        map[k]();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clear, mark, myId, redo, startNote, toolbar, undo]);

  const rootHandlers = {
    onPointerDown: (e: React.PointerEvent) => {
      pointerType.current = e.pointerType || "mouse";
      activeAnnotator = myId;
    },
    onMouseUp: (e: React.MouseEvent) => onSelectEnd(e),
    onTouchEnd: (e: React.TouchEvent) => {
      pointerType.current = "touch";
      onSelectEnd({ target: e.target });
    },
    onKeyUp: (e: React.KeyboardEvent) => {
      if (e.shiftKey && e.key.startsWith("Arrow")) onSelectEnd({ target: e.target });
    },
  };

  return {
    rootRef,
    rootHandlers,
    doc,
    commit,
    toolbar,
    dismiss,
    editor,
    setEditor,
    mark,
    clear,
    clearAll,
    startNote,
    editNote,
    saveNote,
    deleteSpan,
    undo,
    redo,
    canUndo: hist.past.length > 0,
    canRedo: hist.future.length > 0,
  };
}

export type Annotator = ReturnType<typeof useAnnotator>;
