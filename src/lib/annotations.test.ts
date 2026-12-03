// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  addRangeNote,
  applyMark,
  buildSegments,
  canonicalText,
  clearAllMarks,
  clearRange,
  docStorageKey,
  emptyDoc,
  hashText,
  historyPush,
  historyRedo,
  historyUndo,
  loadDocSync,
  migrateLegacy,
  normalizeRange,
  parseDoc,
  reanchor,
  reconcileDoc,
  removeSpan,
  saveDoc,
  toLegacyMarks,
  updateNote,
  type AnnotationDoc,
} from "./annotations";

const TEXT = "The water rose. The water fell. Then the water was still.";
const nth = (text: string, word: string, n: number) => {
  let at = -1;
  for (let i = 0; i <= n; i++) at = text.indexOf(word, at + 1);
  return { start: at, end: at + word.length };
};

describe("Annotation Engine 2.0 — range model", () => {
  it("highlighting one repeated word marks only that occurrence", () => {
    const r = nth(TEXT, "water", 1);
    const doc = applyMark(emptyDoc("p", TEXT), TEXT, r, "highlight", "yellow");
    const marked = buildSegments(TEXT, doc.spans).filter((s) => s.color);
    expect(marked).toHaveLength(1);
    expect(marked[0]).toMatchObject({ start: r.start, end: r.end, text: "water" });
  });

  it("orders reversed (backward) ranges and trims whitespace", () => {
    const r = nth(TEXT, "rose", 0);
    expect(normalizeRange(TEXT, r.end, r.start - 1)).toEqual(r);
  });

  it("supports single-character and partial-word ranges", () => {
    let doc = applyMark(emptyDoc("p", TEXT), TEXT, { start: 4, end: 5 }, "highlight", "pink");
    doc = applyMark(doc, TEXT, { start: 6, end: 9 }, "underline");
    const segs = buildSegments(TEXT, doc.spans);
    expect(segs.find((s) => s.color === "pink")?.text).toBe("w");
    expect(segs.find((s) => s.underline)?.text).toBe("ter");
  });

  it("never splits surrogate pairs or emoji ZWJ sequences", () => {
    const t = "Go 👩‍💻 now 😀!";
    const emojiStart = t.indexOf("👩");
    // start in the middle of the first surrogate pair, end mid-sequence
    const r = normalizeRange(t, emojiStart + 1, emojiStart + 3);
    expect(r).not.toBeNull();
    expect(t.slice(r!.start, r!.end)).toBe("👩‍💻");
    const s2 = t.indexOf("😀");
    expect(t.slice(...Object.values(normalizeRange(t, s2 + 1, s2 + 2)!) as [number, number])).toBe("😀");
  });

  it("resolves overlapping highlights deterministically (latest wins) and composes underline/strike", () => {
    let doc = applyMark(emptyDoc("p", TEXT), TEXT, { start: 0, end: 15 }, "highlight", "yellow", 1);
    doc = applyMark(doc, TEXT, { start: 4, end: 9 }, "highlight", "blue", 2);
    doc = applyMark(doc, TEXT, { start: 2, end: 12 }, "strikethrough", "yellow", 3);
    const segs = buildSegments(TEXT, doc.spans, 0, 15);
    expect(segs.map((s) => [s.text, s.color ?? null, s.strikethrough])).toEqual([
      ["Th", "yellow", false],
      ["e ", "yellow", true],
      ["water", "blue", true],
      [" ro", "yellow", true],
      ["se.", "yellow", false],
    ]);
  });

  it("merges touching underlines instead of stacking duplicates", () => {
    let doc = applyMark(emptyDoc("p", TEXT), TEXT, { start: 0, end: 9 }, "underline");
    doc = applyMark(doc, TEXT, { start: 4, end: 15 }, "underline");
    const again = applyMark(doc, TEXT, { start: 0, end: 15 }, "underline");
    expect(doc.spans.filter((s) => s.kind === "underline")).toHaveLength(1);
    expect(again).toBe(doc);
  });

  it("clearing a selection removes only selected characters and keeps other occurrences", () => {
    let doc = emptyDoc("p", TEXT);
    for (let i = 0; i < 3; i++) doc = applyMark(doc, TEXT, nth(TEXT, "water", i), "highlight", "green");
    doc = clearRange(doc, TEXT, nth(TEXT, "water", 1));
    const marked = buildSegments(TEXT, doc.spans).filter((s) => s.color).map((s) => s.start);
    expect(marked).toEqual([nth(TEXT, "water", 0).start, nth(TEXT, "water", 2).start]);
  });

  it("clear keeps fragments outside the selection and never deletes notes by default", () => {
    let doc = applyMark(emptyDoc("p", TEXT), TEXT, { start: 0, end: 15 }, "highlight");
    doc = addRangeNote(doc, TEXT, { start: 4, end: 9 }, "key word").doc;
    doc = clearRange(doc, TEXT, { start: 4, end: 9 });
    expect(doc.spans.filter((s) => s.kind === "highlight").map((s) => s.quote)).toEqual(["The ", " rose."]);
    expect(doc.spans.find((s) => s.kind === "note")?.note).toBe("key word");
    expect(clearAllMarks(doc).spans.map((s) => s.kind)).toEqual(["note"]);
  });

  it("adds, edits and removes range notes", () => {
    const { doc, id } = addRangeNote(emptyDoc("p", TEXT), TEXT, nth(TEXT, "fell", 0), "past tense");
    expect(id).toBeTruthy();
    const edited = updateNote(doc, id!, "verb");
    expect(edited.spans[0].note).toBe("verb");
    expect(removeSpan(edited, id!).spans).toHaveLength(0);
  });

  it("supports multi-paragraph ranges in canonical coordinates", () => {
    const { text, paragraphs } = canonicalText("First para here.\n\n  Second para there.  \n\nThird.");
    expect(paragraphs.map((p) => text.slice(p.start, p.end))).toEqual(["First para here.", "Second para there.", "Third."]);
    const doc = applyMark(emptyDoc("p", text), text, { start: 6, end: paragraphs[1].start + 6 }, "highlight");
    const p0 = buildSegments(text, doc.spans, paragraphs[0].start, paragraphs[0].end).filter((s) => s.color);
    const p1 = buildSegments(text, doc.spans, paragraphs[1].start, paragraphs[1].end).filter((s) => s.color);
    expect(p0.map((s) => s.text)).toEqual(["para here."]);
    expect(p1.map((s) => s.text)).toEqual(["Second"]);
  });

  it("undo / redo walk history and a new edit clears redo", () => {
    let h = { past: [] as AnnotationDoc[], present: emptyDoc("p", TEXT), future: [] as AnnotationDoc[] };
    const a = applyMark(h.present, TEXT, { start: 0, end: 3 }, "highlight");
    h = historyPush(h, a);
    const b = applyMark(a, TEXT, { start: 4, end: 9 }, "highlight", "blue");
    h = historyPush(h, b);
    h = historyUndo(h);
    expect(h.present).toBe(a);
    h = historyRedo(h);
    expect(h.present).toBe(b);
    h = historyUndo(historyUndo(h));
    expect(h.present.spans).toHaveLength(0);
    h = historyPush(h, applyMark(h.present, TEXT, { start: 10, end: 14 }, "underline"));
    expect(h.future).toHaveLength(0);
  });

  it("handles rapid edits without corrupting ranges", () => {
    let doc = emptyDoc("p", TEXT);
    for (let i = 0; i < 500; i++) {
      const s = (i * 7) % (TEXT.length - 5);
      doc = applyMark(doc, TEXT, { start: s, end: s + 5 }, i % 3 === 0 ? "underline" : "highlight", (["yellow", "blue", "green", "pink"] as const)[i % 4], i);
      if (i % 11 === 0) doc = clearRange(doc, TEXT, { start: s, end: s + 2 }, false, i);
    }
    for (const s of doc.spans) {
      expect(s.end).toBeGreaterThan(s.start);
      expect(TEXT.slice(s.start, s.end)).toBe(s.quote);
    }
    const segs = buildSegments(TEXT, doc.spans);
    expect(segs.map((s) => s.text).join("")).toBe(TEXT);
  });
});

describe("Annotation Engine 2.0 — revisions & legacy migration", () => {
  it("re-anchors by quote + context when the passage revision changes", () => {
    const doc = applyMark(emptyDoc("p", TEXT), TEXT, nth(TEXT, "water", 2), "highlight", "blue");
    const revised = "Intro. " + TEXT;
    const next = reconcileDoc(doc, revised);
    expect(next.contentHash).toBe(hashText(revised));
    expect(next.spans[0].start).toBe(nth(revised, "water", 2).start);
    expect(next.unanchored).toHaveLength(0);
  });

  it("moves spans to unanchored instead of guessing when the quote disappears", () => {
    const doc = applyMark(emptyDoc("p", TEXT), TEXT, nth(TEXT, "still", 0), "highlight");
    const next = reconcileDoc(doc, "Completely different text.");
    expect(next.spans).toHaveLength(0);
    expect(next.unanchored[0]).toMatchObject({ quote: "still", reason: "missing" });
  });

  it("reanchor refuses ambiguous ties", () => {
    expect(reanchor("ab ab", { quote: "ab", prefix: "", suffix: "" })).toBeNull();
  });

  it("migrates unique legacy phrases to exact ranges and preserves ambiguous ones + notes", () => {
    const legacy = {
      highlights: ["rose", "water"],
      highlightColors: { rose: "pink" as const },
      underlines: ["still"],
      strikethroughs: [],
      stickyNotes: [{ id: "n1", quote: "water", comment: "keep me", createdAt: "10:00" }],
      note: "scratch text",
    };
    const doc = migrateLegacy(legacy, "passage:p1", TEXT);
    expect(doc.spans.map((s) => [s.kind, s.quote, s.color ?? null])).toEqual([
      ["highlight", "rose", "pink"],
      ["underline", "still", null],
    ]);
    expect(doc.unanchored).toEqual([{ quote: "water", kind: "highlight", color: "yellow", reason: "ambiguous" }]);
    expect(doc.sticky[0].comment).toBe("keep me");
    expect(doc.scratch).toBe("scratch text");
    expect(toLegacyMarks(doc).highlights).toEqual(["rose"]);
  });
});

describe("Annotation Engine 2.0 — scoped persistence", () => {
  beforeEach(() => localStorage.clear());

  it("isolates documents by account and attempt", async () => {
    const doc = applyMark(emptyDoc("passage:p1", TEXT), TEXT, { start: 0, end: 3 }, "highlight");
    await saveDoc("acct-A", "examui.marks.mock.att1", doc);
    const same = loadDocSync({ accountId: "acct-A", scope: "examui.marks.mock.att1", sourceId: "passage:p1", text: TEXT });
    const otherAccount = loadDocSync({ accountId: "acct-B", scope: "examui.marks.mock.att1", sourceId: "passage:p1", text: TEXT });
    const otherAttempt = loadDocSync({ accountId: "acct-A", scope: "examui.marks.mock.att2", sourceId: "passage:p1", text: TEXT });
    expect(same.spans).toHaveLength(1);
    expect(otherAccount.spans).toHaveLength(0);
    expect(otherAttempt.spans).toHaveLength(0);
    expect(docStorageKey("acct-A", "s", "x")).not.toBe(docStorageKey("acct-B", "s", "x"));
  });

  it("migrates from the legacy v1 key when no v2 doc exists", () => {
    localStorage.setItem("examui.marks.mock.att1.p1", JSON.stringify({ highlights: ["rose"], note: "n" }));
    const doc = loadDocSync({
      accountId: "acct-A",
      scope: "examui.marks.mock.att1",
      sourceId: "passage:p1",
      text: TEXT,
      legacyKey: "examui.marks.mock.att1.p1",
    });
    expect(doc.spans[0].quote).toBe("rose");
    expect(doc.scratch).toBe("n");
  });

  it("rejects malformed or foreign documents", () => {
    expect(parseDoc("{not json", "x")).toBeNull();
    expect(parseDoc(JSON.stringify({ v: 2, sourceId: "other", spans: [] }), "x")).toBeNull();
    const parsed = parseDoc(JSON.stringify({ v: 2, sourceId: "x", spans: [{ id: 1 }, { id: "ok", start: 0, end: 2, quote: "Th", kind: "highlight" }] }), "x");
    expect(parsed?.spans.map((s) => s.id)).toEqual(["ok"]);
  });
});
