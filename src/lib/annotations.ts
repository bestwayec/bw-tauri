/**
 * BestWay Annotation Engine 2.0 — pure, framework-free core.
 *
 * Annotations are exact character ranges `[start, end)` measured in UTF-16
 * code units over a *canonical* copy of the source text (see `canonicalText`).
 * Offsets never split a surrogate pair, so emoji / astral characters stay whole.
 *
 * Every document is scoped by account + attempt namespace + source id, and is
 * stamped with a content hash so a revised passage never silently shifts
 * highlights onto the wrong words: on a hash mismatch spans are re-anchored by
 * quote + context, and anything ambiguous is preserved as "unanchored" instead
 * of being guessed or deleted.
 */
import { offlineGet, offlinePut } from "./offline-store";

export type HighlightColor = "yellow" | "blue" | "green" | "pink";
export type AnnotationKind = "highlight" | "underline" | "strikethrough" | "note";

export const HIGHLIGHT_COLORS: readonly HighlightColor[] = ["yellow", "blue", "green", "pink"];

export interface AnnotationSpan {
  id: string;
  start: number;
  end: number;
  quote: string;
  prefix: string;
  suffix: string;
  kind: AnnotationKind;
  color?: HighlightColor;
  /** Free-text note attached to the range (always present for kind = "note"). */
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export interface StickyMarginNote {
  id: string;
  quote: string;
  comment: string;
  createdAt: string;
}

export interface UnanchoredAnnotation {
  quote: string;
  kind: AnnotationKind;
  color?: HighlightColor;
  note?: string;
  reason: "ambiguous" | "missing";
}

export interface AnnotationDoc {
  v: 2;
  sourceId: string;
  contentHash: string;
  spans: AnnotationSpan[];
  /** Free-standing margin notes (legacy sticky notes are kept verbatim). */
  sticky: StickyMarginNote[];
  /** Private scratchpad text — never graded. */
  scratch: string;
  unanchored: UnanchoredAnnotation[];
}

export interface TextRange {
  start: number;
  end: number;
}

const CONTEXT = 24;

/* ───────────────────────────── text model ───────────────────────────── */

/** Split a passage into trimmed, non-empty paragraphs (same rule the UI has always used). */
export function splitParagraphs(text: string): string[] {
  return (text ?? "")
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export interface ParagraphSlice {
  text: string;
  start: number;
  end: number;
}

/**
 * Canonical coordinate space for a passage: paragraphs joined by "\n\n".
 * Returns the canonical text and each paragraph's slice within it.
 */
export function canonicalText(text: string): { text: string; paragraphs: ParagraphSlice[] } {
  const paras = splitParagraphs(text);
  const slices: ParagraphSlice[] = [];
  let pos = 0;
  for (let i = 0; i < paras.length; i++) {
    if (i > 0) pos += 2;
    slices.push({ text: paras[i], start: pos, end: pos + paras[i].length });
    pos += paras[i].length;
  }
  return { text: paras.join("\n\n"), paragraphs: slices };
}

/** 32-bit FNV-1a over UTF-16 code units, hex encoded. */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;
/** Zero-width joiner / variation selectors / skin-tone modifiers keep emoji sequences intact. */
const isJoiner = (text: string, i: number) => {
  const c = text.charCodeAt(i);
  if (c === 0x200d || (c >= 0xfe00 && c <= 0xfe0f)) return true;
  if (isHigh(c) && i + 1 < text.length) {
    const cp = ((c - 0xd800) << 10) + (text.charCodeAt(i + 1) - 0xdc00) + 0x10000;
    return cp >= 0x1f3fb && cp <= 0x1f3ff;
  }
  return false;
};

/**
 * Clamp a range to the text, order it, keep surrogate pairs and joined emoji
 * sequences whole, and trim surrounding whitespace. Returns null when empty.
 */
export function normalizeRange(text: string, a: number, b: number): TextRange | null {
  let start = Math.max(0, Math.min(a, b, text.length));
  let end = Math.min(text.length, Math.max(a, b, 0));
  if (start > 0 && isLow(text.charCodeAt(start)) && isHigh(text.charCodeAt(start - 1))) start--;
  if (end < text.length && isLow(text.charCodeAt(end)) && isHigh(text.charCodeAt(end - 1))) end++;
  // Extend through ZWJ / variation selector / modifier tails.
  while (end < text.length && (isJoiner(text, end) || (text.charCodeAt(end - 1) === 0x200d))) {
    end += isHigh(text.charCodeAt(end)) ? 2 : 1;
  }
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  return end > start ? { start, end } : null;
}

/** Clamp + keep surrogate pairs whole, without trimming whitespace (used for carved fragments). */
function clampRange(text: string, a: number, b: number): TextRange | null {
  let start = Math.max(0, Math.min(a, text.length));
  let end = Math.min(text.length, Math.max(b, 0));
  if (start > 0 && isLow(text.charCodeAt(start)) && isHigh(text.charCodeAt(start - 1))) start--;
  if (end < text.length && isLow(text.charCodeAt(end)) && isHigh(text.charCodeAt(end - 1))) end++;
  return end > start ? { start, end } : null;
}

/* ───────────────────────────── doc helpers ───────────────────────────── */

export function emptyDoc(sourceId: string, text: string): AnnotationDoc {
  return { v: 2, sourceId, contentHash: hashText(text), spans: [], sticky: [], scratch: "", unanchored: [] };
}

let idCounter = 0;
export function newId(prefix = "a"): string {
  idCounter = (idCounter + 1) % 1_000_000;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function makeSpan(
  text: string,
  r: TextRange,
  kind: AnnotationKind,
  extra: { color?: HighlightColor; note?: string; id?: string; createdAt?: number; now?: number } = {},
): AnnotationSpan {
  const now = extra.now ?? Date.now();
  return {
    id: extra.id ?? newId(kind[0]),
    start: r.start,
    end: r.end,
    quote: text.slice(r.start, r.end),
    prefix: text.slice(Math.max(0, r.start - CONTEXT), r.start),
    suffix: text.slice(r.end, r.end + CONTEXT),
    kind,
    ...(kind === "highlight" ? { color: extra.color ?? "yellow" } : {}),
    ...(extra.note !== undefined ? { note: extra.note } : {}),
    createdAt: extra.createdAt ?? now,
    updatedAt: now,
  };
}

/** Remove `[start,end)` from spans matching `pred`, keeping outside fragments. */
function carve(
  text: string,
  spans: AnnotationSpan[],
  r: TextRange,
  pred: (s: AnnotationSpan) => boolean,
  now: number,
): AnnotationSpan[] {
  const out: AnnotationSpan[] = [];
  for (const s of spans) {
    if (!pred(s) || s.end <= r.start || s.start >= r.end) {
      out.push(s);
      continue;
    }
    if (s.kind === "note") continue; // notes are atomic: carving removes the whole anchor
    if (s.start < r.start) {
      const left = clampRange(text, s.start, r.start);
      if (left) out.push(makeSpan(text, left, s.kind, { color: s.color, id: s.id, createdAt: s.createdAt, now }));
    }
    if (s.end > r.end) {
      const right = clampRange(text, r.end, s.end);
      if (right) out.push(makeSpan(text, right, s.kind, { color: s.color, createdAt: s.createdAt, now }));
    }
  }
  return out;
}

const byStart = (a: AnnotationSpan, b: AnnotationSpan) => a.start - b.start || a.end - b.end || a.createdAt - b.createdAt;

/**
 * Apply a highlight / underline / strikethrough to an exact range.
 * - Highlights: the new colour replaces any highlight inside the range (deterministic, last-wins).
 * - Underline / strikethrough: merged with touching spans of the same kind (no duplicates).
 */
export function applyMark(
  doc: AnnotationDoc,
  text: string,
  range: TextRange,
  kind: "highlight" | "underline" | "strikethrough",
  color: HighlightColor = "yellow",
  now = Date.now(),
): AnnotationDoc {
  const r = normalizeRange(text, range.start, range.end);
  if (!r) return doc;
  if (kind === "highlight") {
    const exact = doc.spans.find((s) => s.kind === "highlight" && s.start === r.start && s.end === r.end && s.color === color);
    if (exact) return doc;
    const rest = carve(text, doc.spans, r, (s) => s.kind === "highlight", now);
    return { ...doc, spans: [...rest, makeSpan(text, r, "highlight", { color, now })].sort(byStart) };
  }
  let start = r.start;
  let end = r.end;
  const keep: AnnotationSpan[] = [];
  let createdAt = now;
  for (const s of doc.spans) {
    if (s.kind === kind && s.start <= end && s.end >= start) {
      start = Math.min(start, s.start);
      end = Math.max(end, s.end);
      createdAt = Math.min(createdAt, s.createdAt);
    } else keep.push(s);
  }
  const merged = makeSpan(text, { start, end }, kind, { createdAt, now });
  const existing = doc.spans.find((s) => s.kind === kind && s.start === start && s.end === end);
  if (existing && keep.length === doc.spans.length - 1) return doc;
  return { ...doc, spans: [...keep, merged].sort(byStart) };
}

/** Attach a note to an exact range (a dotted anchor in the text + an editable card). */
export function addRangeNote(doc: AnnotationDoc, text: string, range: TextRange, note: string, now = Date.now()): {
  doc: AnnotationDoc;
  id: string | null;
} {
  const r = normalizeRange(text, range.start, range.end);
  if (!r) return { doc, id: null };
  const span = makeSpan(text, r, "note", { note, now });
  return { doc: { ...doc, spans: [...doc.spans, span].sort(byStart) }, id: span.id };
}

export function updateNote(doc: AnnotationDoc, id: string, note: string, now = Date.now()): AnnotationDoc {
  let changed = false;
  const spans = doc.spans.map((s) => {
    if (s.id !== id || s.note === note) return s;
    changed = true;
    return { ...s, note, updatedAt: now };
  });
  return changed ? { ...doc, spans } : doc;
}

export function removeSpan(doc: AnnotationDoc, id: string): AnnotationDoc {
  const spans = doc.spans.filter((s) => s.id !== id);
  return spans.length === doc.spans.length ? doc : { ...doc, spans };
}

/**
 * Clear marks inside a selection. Only the selected characters lose their
 * marks — fragments outside the selection (and other occurrences of the same
 * word) are untouched. Notes overlapping the selection are kept unless
 * `includeNotes` is set, so a stray "Clear" never destroys user writing.
 */
export function clearRange(doc: AnnotationDoc, text: string, range: TextRange, includeNotes = false, now = Date.now()): AnnotationDoc {
  const r = normalizeRange(text, range.start, range.end);
  if (!r) return doc;
  const spans = carve(text, doc.spans, r, (s) => includeNotes || s.kind !== "note", now);
  const same = spans.length === doc.spans.length && spans.every((s, i) => s === doc.spans[i]);
  return same ? doc : { ...doc, spans: spans.sort(byStart) };
}

/** Spans covering a single caret offset (used when the candidate clicks an existing mark). */
export function spansAt(doc: AnnotationDoc, offset: number): AnnotationSpan[] {
  return doc.spans.filter((s) => s.start <= offset && offset < s.end);
}

export function clearAllMarks(doc: AnnotationDoc): AnnotationDoc {
  const spans = doc.spans.filter((s) => s.kind === "note");
  return spans.length === doc.spans.length ? doc : { ...doc, spans };
}

/* ───────────────────────────── rendering ───────────────────────────── */

export interface AnnotatedSegment {
  start: number;
  end: number;
  text: string;
  color?: HighlightColor;
  highlightId?: string;
  underline: boolean;
  strikethrough: boolean;
  noteIds: string[];
  /** True for the first segment of a note span — where the note badge is drawn. */
  noteStartIds: string[];
}

/**
 * Split `[sliceStart, sliceEnd)` of `text` at every annotation boundary.
 * Overlap rules are deterministic: the most recently updated highlight wins
 * the colour; underline / strikethrough / notes compose independently.
 */
export function buildSegments(
  text: string,
  spans: readonly AnnotationSpan[],
  sliceStart = 0,
  sliceEnd = text.length,
): AnnotatedSegment[] {
  if (sliceEnd <= sliceStart) return [];
  const local = spans.filter((s) => s.end > sliceStart && s.start < sliceEnd);
  const cuts = new Set<number>([sliceStart, sliceEnd]);
  for (const s of local) {
    cuts.add(Math.max(sliceStart, s.start));
    cuts.add(Math.min(sliceEnd, s.end));
  }
  const points = [...cuts].sort((a, b) => a - b);
  const out: AnnotatedSegment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (b <= a) continue;
    let hl: AnnotationSpan | undefined;
    let underline = false;
    let strikethrough = false;
    const noteIds: string[] = [];
    const noteStartIds: string[] = [];
    for (const s of local) {
      if (s.start > a || s.end < b) continue;
      if (s.kind === "highlight") {
        if (!hl || s.updatedAt > hl.updatedAt || (s.updatedAt === hl.updatedAt && s.createdAt >= hl.createdAt)) hl = s;
      } else if (s.kind === "underline") underline = true;
      else if (s.kind === "strikethrough") strikethrough = true;
      else if (s.kind === "note") {
        noteIds.push(s.id);
        if (s.start === a) noteStartIds.push(s.id);
      }
    }
    out.push({
      start: a,
      end: b,
      text: text.slice(a, b),
      color: hl?.color,
      highlightId: hl?.id,
      underline,
      strikethrough,
      noteIds,
      noteStartIds,
    });
  }
  return out;
}

/* ───────────────────────────── anchoring ───────────────────────────── */

function allIndexes(text: string, quote: string): number[] {
  const out: number[] = [];
  if (!quote) return out;
  let at = text.indexOf(quote);
  while (at !== -1) {
    out.push(at);
    at = text.indexOf(quote, at + 1);
  }
  return out;
}

function commonSuffixLen(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}
function commonPrefixLen(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/**
 * Re-anchor a span onto revised text by quote + prefix/suffix context.
 * Returns null when the quote is missing or when two candidates tie (ambiguous).
 */
export function reanchor(text: string, span: Pick<AnnotationSpan, "quote" | "prefix" | "suffix">): TextRange | null {
  const hits = allIndexes(text, span.quote);
  if (hits.length === 0) return null;
  if (hits.length === 1) return { start: hits[0], end: hits[0] + span.quote.length };
  const scored = hits
    .map((at) => ({
      at,
      score:
        commonSuffixLen(text.slice(Math.max(0, at - CONTEXT), at), span.prefix) +
        commonPrefixLen(text.slice(at + span.quote.length, at + span.quote.length + CONTEXT), span.suffix),
    }))
    .sort((x, y) => y.score - x.score);
  if (scored[0].score === 0 || scored[0].score === scored[1].score) return null;
  return { start: scored[0].at, end: scored[0].at + span.quote.length };
}

/** Bring a stored doc in line with the current text revision. */
export function reconcileDoc(doc: AnnotationDoc, text: string): AnnotationDoc {
  const hash = hashText(text);
  if (doc.contentHash === hash) return doc;
  const spans: AnnotationSpan[] = [];
  const unanchored = [...doc.unanchored];
  for (const s of doc.spans) {
    if (text.slice(s.start, s.end) === s.quote && reanchor(text, s)?.start === s.start) {
      spans.push(makeSpan(text, s, s.kind, { color: s.color, note: s.note, id: s.id, createdAt: s.createdAt, now: s.updatedAt }));
      continue;
    }
    const r = reanchor(text, s);
    if (r) spans.push(makeSpan(text, r, s.kind, { color: s.color, note: s.note, id: s.id, createdAt: s.createdAt, now: s.updatedAt }));
    else
      unanchored.push({
        quote: s.quote,
        kind: s.kind,
        color: s.color,
        note: s.note,
        reason: allIndexes(text, s.quote).length ? "ambiguous" : "missing",
      });
  }
  return { ...doc, contentHash: hash, spans: spans.sort(byStart), unanchored };
}

/* ───────────────────────────── legacy v1 ───────────────────────────── */

/** Desktop ≤ 2.0 phrase-based shape (kept for server sync + migration). */
export interface LegacyPassageMarks {
  highlights: string[];
  highlightColors?: Record<string, HighlightColor>;
  underlines?: string[];
  strikethroughs?: string[];
  stickyNotes?: StickyMarginNote[];
  note: string;
}

/**
 * Convert v1 phrase marks. A phrase that occurs exactly once becomes an exact
 * range; a repeated phrase is *not* guessed — it is preserved as unanchored so
 * the candidate can see and re-apply it. Sticky notes and scratchpad text are
 * always carried over verbatim.
 */
export function migrateLegacy(legacy: LegacyPassageMarks, sourceId: string, text: string, now = Date.now()): AnnotationDoc {
  let doc = emptyDoc(sourceId, text);
  const place = (phrases: string[] | undefined, kind: "highlight" | "underline" | "strikethrough") => {
    for (const raw of phrases ?? []) {
      if (typeof raw !== "string") continue;
      const phrase = raw.trim();
      if (!phrase) continue;
      const color = kind === "highlight" ? legacy.highlightColors?.[raw] ?? legacy.highlightColors?.[phrase] ?? "yellow" : undefined;
      const hits = allIndexes(text, phrase);
      if (hits.length === 1) {
        doc = applyMark(doc, text, { start: hits[0], end: hits[0] + phrase.length }, kind, color, now);
      } else {
        doc.unanchored.push({ quote: phrase, kind, color, reason: hits.length ? "ambiguous" : "missing" });
      }
    }
  };
  place(legacy.highlights, "highlight");
  place(legacy.underlines, "underline");
  place(legacy.strikethroughs, "strikethrough");
  doc.sticky = Array.isArray(legacy.stickyNotes) ? legacy.stickyNotes.filter((n) => n && typeof n.id === "string") : [];
  doc.scratch = typeof legacy.note === "string" ? legacy.note : "";
  return doc;
}

/** Project a v2 doc back to the phrase shape the legacy `/tests` marks endpoint accepts. */
export function toLegacyMarks(doc: AnnotationDoc): LegacyPassageMarks {
  const highlights: string[] = [];
  const highlightColors: Record<string, HighlightColor> = {};
  const underlines: string[] = [];
  const strikethroughs: string[] = [];
  for (const s of doc.spans) {
    if (s.kind === "highlight" && !highlights.includes(s.quote)) {
      highlights.push(s.quote);
      highlightColors[s.quote] = s.color ?? "yellow";
    } else if (s.kind === "underline" && !underlines.includes(s.quote)) underlines.push(s.quote);
    else if (s.kind === "strikethrough" && !strikethroughs.includes(s.quote)) strikethroughs.push(s.quote);
  }
  return { highlights, highlightColors, underlines, strikethroughs, stickyNotes: doc.sticky, note: doc.scratch };
}

export function parseLegacy(raw: string | null): LegacyPassageMarks | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<LegacyPassageMarks>;
    if (!p || typeof p !== "object") return null;
    return {
      highlights: Array.isArray(p.highlights) ? p.highlights.filter((h) => typeof h === "string") : [],
      highlightColors: p.highlightColors && typeof p.highlightColors === "object" ? p.highlightColors : {},
      underlines: Array.isArray(p.underlines) ? p.underlines.filter((u) => typeof u === "string") : [],
      strikethroughs: Array.isArray(p.strikethroughs) ? p.strikethroughs.filter((s) => typeof s === "string") : [],
      stickyNotes: Array.isArray(p.stickyNotes)
        ? p.stickyNotes.filter((n): n is StickyMarginNote => !!n && typeof n === "object" && typeof n.id === "string" && typeof n.comment === "string")
        : [],
      note: typeof p.note === "string" ? p.note : "",
    };
  } catch {
    return null;
  }
}

/* ───────────────────────────── persistence ───────────────────────────── */

export const ANNOTATION_NAMESPACE = "annotations.v2";

export function docStorageKey(accountId: string, scope: string, sourceId: string): string {
  return `bw.anno.v2.${accountId || "anon"}.${scope}.${sourceId}`;
}

function validSpan(s: unknown): s is AnnotationSpan {
  const x = s as AnnotationSpan;
  return (
    !!x &&
    typeof x.id === "string" &&
    Number.isInteger(x.start) &&
    Number.isInteger(x.end) &&
    x.end > x.start &&
    typeof x.quote === "string" &&
    (x.kind === "highlight" || x.kind === "underline" || x.kind === "strikethrough" || x.kind === "note")
  );
}

export function parseDoc(raw: string | null, sourceId: string): AnnotationDoc | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<AnnotationDoc>;
    if (!p || p.v !== 2 || p.sourceId !== sourceId) return null;
    return {
      v: 2,
      sourceId,
      contentHash: typeof p.contentHash === "string" ? p.contentHash : "",
      spans: Array.isArray(p.spans)
        ? p.spans.filter(validSpan).map((s) => ({
            ...s,
            prefix: typeof s.prefix === "string" ? s.prefix : "",
            suffix: typeof s.suffix === "string" ? s.suffix : "",
            createdAt: Number(s.createdAt) || 0,
            updatedAt: Number(s.updatedAt) || 0,
          }))
        : [],
      sticky: Array.isArray(p.sticky) ? p.sticky.filter((n) => n && typeof n.id === "string") : [],
      scratch: typeof p.scratch === "string" ? p.scratch : "",
      unanchored: Array.isArray(p.unanchored) ? p.unanchored.filter((u) => u && typeof u.quote === "string") : [],
    };
  } catch {
    return null;
  }
}

/**
 * Synchronous load: v2 cache → legacy v1 migration → empty. Always reconciled
 * against the current text so offsets are valid before first paint.
 */
export function loadDocSync(opts: {
  accountId: string;
  scope: string;
  sourceId: string;
  text: string;
  legacyKey?: string;
}): AnnotationDoc {
  const key = docStorageKey(opts.accountId, opts.scope, opts.sourceId);
  let stored: AnnotationDoc | null = null;
  try {
    stored = parseDoc(localStorage.getItem(key), opts.sourceId);
  } catch {
    stored = null;
  }
  if (stored) return reconcileDoc(stored, opts.text);
  if (opts.legacyKey) {
    let legacyRaw: string | null = null;
    try {
      legacyRaw = localStorage.getItem(opts.legacyKey);
    } catch {
      legacyRaw = null;
    }
    const legacy = parseLegacy(legacyRaw);
    if (legacy) return migrateLegacy(legacy, opts.sourceId, opts.text);
  }
  return emptyDoc(opts.sourceId, opts.text);
}

/** Async durable read (IndexedDB) used when the localStorage cache was lost. */
export async function loadDocDurable(accountId: string, scope: string, sourceId: string, text: string): Promise<AnnotationDoc | null> {
  const raw = await offlineGet(ANNOTATION_NAMESPACE, docStorageKey(accountId, scope, sourceId)).catch(() => null);
  const doc = parseDoc(raw, sourceId);
  return doc ? reconcileDoc(doc, text) : null;
}

export function isEmptyDoc(doc: AnnotationDoc): boolean {
  return doc.spans.length === 0 && doc.sticky.length === 0 && !doc.scratch && doc.unanchored.length === 0;
}

/** Write-through: synchronous localStorage cache + durable IndexedDB copy. */
export function saveDoc(accountId: string, scope: string, doc: AnnotationDoc): Promise<boolean> {
  const key = docStorageKey(accountId, scope, doc.sourceId);
  const json = JSON.stringify(doc);
  try {
    localStorage.setItem(key, json);
  } catch {
    /* quota / private mode — IndexedDB copy below still applies */
  }
  return offlinePut(ANNOTATION_NAMESPACE, key, json).catch(() => false);
}

/* ───────────────────────────── history ───────────────────────────── */

export interface History<T> {
  past: T[];
  present: T;
  future: T[];
}

export const HISTORY_LIMIT = 100;

export function historyPush<T>(h: History<T>, next: T): History<T> {
  if (next === h.present) return h;
  const past = [...h.past, h.present];
  if (past.length > HISTORY_LIMIT) past.shift();
  return { past, present: next, future: [] };
}
export function historyUndo<T>(h: History<T>): History<T> {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
}
export function historyRedo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}
