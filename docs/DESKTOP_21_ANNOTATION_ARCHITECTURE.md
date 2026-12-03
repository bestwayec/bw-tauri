# BESTWAY Desktop 2.1 — Annotation Engine 2.0 Architecture

## 1. Problem Solved (D21-01, D21-02, D21-03)

Desktop ≤ 2.0 stored annotations in [`PassagePane.tsx`](../src/components/exam-ui/PassagePane.tsx) as plain phrase strings (`highlights: string[]`) and rendered them via `text.indexOf(phrase)` inside every paragraph. Consequently:
1. Highlighting one occurrence of a repeated word (e.g., `"water"` or `"the"`) highlighted **every occurrence in the entire passage**.
2. Clearing one highlight deleted any matching substring across the whole passage.
3. Multi-paragraph selections, 1-character selections, undo/redo, 4-color UI selection, editable range notes, static question-stem annotations, account isolation, and strict-durability IndexedDB persistence were missing.

## 2. Exact-Range Data Model ([`src/lib/annotations.ts`](../src/lib/annotations.ts))

Every annotatable surface uses a **canonical coordinate space** built by `canonicalText(raw)` (normalized `\n\n`-joined trimmed paragraphs with exact `[paraStart, paraEnd)` slices):

```ts
export interface AnnotationSpan {
  id: string;
  start: number;        // inclusive UTF-16 code-unit offset (never splits surrogate pairs)
  end: number;          // exclusive UTF-16 code-unit offset
  quote: string;        // exact text slice at creation
  prefix: string;       // up to 24 chars before start for revision re-anchoring
  suffix: string;       // up to 24 chars after end for revision re-anchoring
  kind: "highlight" | "underline" | "strikethrough" | "note";
  color?: "yellow" | "blue" | "green" | "pink";
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AnnotationDoc {
  v: 2;
  sourceId: string;     // e.g. "passage:<partKey>", "q:<questionId>", "instr:<partKey>"
  contentHash: string;  // 32-bit FNV-1a hex hash of canonical text
  spans: AnnotationSpan[];
  sticky: StickyMarginNote[];
  scratch: string;
  unanchored: UnanchoredAnnotation[];
}
```

### Deterministic Semantics
- **Surrogate-pair & Emoji ZWJ safety (`normalizeRange`)**: Clamps and orders backward selections (`start > end`), snaps out of UTF-16 surrogate pairs (`0xD800–0xDFFF`), extends through ZWJ (`0x200D`), variation selectors (`0xFE00–0xFE0F`), and Fitzpatrick skin-tone modifiers (`U+1F3FB–U+1F3FF`), and trims leading/trailing whitespace.
- **Overlap resolution (`applyMark`, `buildSegments`)**:
  - Highlights: new highlight carves overlapped ranges of existing highlights (`last-wins`), keeping outside fragments intact.
  - Underline / Strikethrough: touching/overlapping spans of the same kind merge cleanly without stacking duplicates.
  - Notes: anchored independently with dotted underline + clickable inline badge; `clearRange` preserves user notes by default unless explicitly deleted.
- **Pure-React cross-engine rendering (`AnnotatedRun`)**: Splits each paragraph slice `[para.start, para.end)` at exact span boundaries into `<mark>`/`<span>` leaves carrying `data-anno-off="<offset>"`. Zero imperative DOM mutations and zero dependency on Chromium-only `CSS.highlights` — guaranteed identical behavior on **Windows WebView2**, **Linux WebKitGTK**, and **Android WebView**.

## 3. DOM Selection & Viewport-Aware Toolbar ([`src/lib/annotation-dom.ts`](../src/lib/annotation-dom.ts))

- `rangeToOffsets(root, range)` walks text nodes inside `[data-annotatable-root="true"]`, ignoring UI chrome marked `data-anno-ignore` (paragraph letters `A/B/C`, inline note badges, floating toolbar).
- `placeToolbar(...)` positions the `role="toolbar"` menu above the selection when space allows, flips below when near the top edge (or on touch pointers so OS selection handles don't collide), and clamps horizontally inside the pane width.
- Supports mouse drag, reverse drag, Shift+Arrow keyboard selection, touch long-press (`selectionchange`), click-on-existing-mark editing, `Escape` dismissal, and `Alt+H/B/G/P/U/S/N/C` + `Ctrl/Cmd+Z` / `Ctrl/Cmd+Y` (100-step undo/redo history, strictly disabled when focus is inside `<input>`/`<textarea>`).

## 4. Scoped Persistence & Safe Legacy v1 Migration

- **Storage key**: `bw.anno.v2.<accountId>.<scope>.<sourceId>` where `accountId` comes from `useSessionStore` (`profile.id`) and `scope` contains the `attemptId` (`examui.marks.mock.<attemptId>` or `examui.marks.tests.<attemptId>`). Switching accounts or attempts isolates all annotations completely.
- **Write-through durability**: Synchronous `localStorage` write for zero-lag first paint + asynchronous `strict`-durability IndexedDB write (`offlinePut('annotations.v2', key, json)`). If `localStorage` is evicted after a crash, `loadDocDurable()` restores from IndexedDB automatically.
- **Safe Legacy v1 Migration (`migrateLegacy`)**:
  - Phrases occurring **exactly once** in the canonical text upgrade seamlessly to exact `[start, end)` spans.
  - **Ambiguous/repeated phrases are never guessed**: they are preserved in `doc.unanchored` and surfaced in the Margin Notes drawer so no candidate data is lost or mis-placed.
  - All `stickyNotes` and `scratch` text are carried over verbatim.
- **Revision Re-anchoring (`reconcileDoc`)**: If `contentHash` changes between sessions, each span is re-anchored via exact `quote` + `prefix`/`suffix` context scoring; tied or missing spans move safely to `unanchored`.
- **Static Question Prompts & Instructions ([`AnnotatableText.tsx`](../src/components/exam-ui/annotation/AnnotatableText.tsx))**: Wired into [`QuestionGroup.tsx`](../src/components/exam-ui/QuestionGroup.tsx) strictly around static instruction/prompt text — never wrapping `<input>`, `<textarea>`, `<select>`, or answer option labels, leaving scoring and input handling 100% untouched.
