// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let account = "acct-A";
vi.mock("@/lib/session-store", () => ({
  useSessionStore: (sel: (s: { profile: { id: string } }) => unknown) => sel({ profile: { id: account } }),
}));

import PassagePane from "./PassagePane";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PASSAGE = "Water is vital. Water is scarce.\n\nSecond paragraph about water and 😀 emoji.";

let container: HTMLDivElement;
let root: Root;

function render(fontSize = 16, storageKey = "examui.marks.mock.att1") {
  act(() => {
    root.render(
      <PassagePane partKey="p1" passageText={PASSAGE} fontSize={fontSize} storageKey={storageKey} noteOpen onToggleNote={() => undefined} />,
    );
  });
}

function leafAt(off: number): Text {
  const el = Array.from(container.querySelectorAll<HTMLElement>("[data-anno-off]")).find((e) => {
    const s = Number(e.dataset.annoOff);
    return s <= off && off <= s + (e.textContent?.length ?? 0);
  });
  if (!el?.firstChild) throw new Error(`no leaf at ${off}`);
  return el.firstChild as Text;
}

async function select(start: number, end: number, backward = false) {
  const a = leafAt(start);
  const b = leafAt(end);
  const aOff = start - Number(a.parentElement!.dataset.annoOff);
  const bOff = end - Number(b.parentElement!.dataset.annoOff);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  if (backward) {
    sel.collapse(b, bOff);
    sel.extend(a, aOff);
  } else {
    const r = document.createRange();
    r.setStart(a, aOff);
    r.setEnd(b, bOff);
    sel.addRange(r);
  }
  const passage = container.querySelector(".exam-passage")!;
  await act(async () => {
    passage.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 5));
  });
}

function click(label: string) {
  const btn = Array.from(container.querySelectorAll("button")).find(
    (b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label,
  );
  if (!btn) throw new Error(`no button ${label}`);
  act(() => btn.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

const marks = () => Array.from(container.querySelectorAll("mark")).map((m) => [m.getAttribute("data-anno-off"), m.textContent]);

beforeEach(() => {
  localStorage.clear();
  account = "acct-A";
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("PassagePane — Annotation Engine 2.0 in the DOM", () => {
  it("highlights only the selected occurrence of a repeated word", async () => {
    render();
    await select(16, 21);
    expect(container.querySelector('[role="toolbar"]')).not.toBeNull();
    click("Highlight Yellow");
    expect(marks()).toEqual([["16", "Water"]]);
  });

  it("maps backward selections to the same range", async () => {
    render();
    await select(0, 5, true);
    click("Highlight Pink");
    expect(marks()).toEqual([["0", "Water"]]);
    expect(container.querySelector("mark")?.className).toContain("exam-mark-pink");
  });

  it("supports multi-paragraph selection, undo and redo", async () => {
    render();
    const p2 = PASSAGE.indexOf("Second") - 0; // canonical offsets equal raw here (no trimming needed)
    await select(25, p2 + 6);
    click("Highlight Green");
    expect(marks().map((m) => m[1])).toEqual(["scarce.", "Second"]);
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true })));
    expect(marks()).toEqual([]);
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "y", ctrlKey: true })));
    expect(marks().map((m) => m[1])).toEqual(["scarce.", "Second"]);
  });

  it("keeps annotations across rerenders and persists per account + attempt", async () => {
    render();
    await select(9, 14);
    click("Highlight Blue");
    render(20); // font-size change → rerender
    expect(marks()).toEqual([["9", "vital"]]);
    // A different account on the same machine sees nothing.
    act(() => root.unmount());
    root = createRoot(container);
    account = "acct-B";
    render();
    expect(marks()).toEqual([]);
    // A different attempt for the original account sees nothing either.
    act(() => root.unmount());
    root = createRoot(container);
    account = "acct-A";
    render(16, "examui.marks.mock.att2");
    expect(marks()).toEqual([]);
    act(() => root.unmount());
    root = createRoot(container);
    render();
    expect(marks()).toEqual([["9", "vital"]]);
  });

  it("adds and edits a range note without touching the passage text", async () => {
    render();
    await select(0, 5);
    click("+ Note");
    const ta = container.querySelector<HTMLTextAreaElement>('[aria-label="Note text"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(ta, "subject");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    click("Save note");
    expect(container.querySelector(".anno-note-badge")?.getAttribute("aria-label")).toBe("Note: subject");
    expect(container.querySelector(".exam-passage")!.textContent).toContain("Water is vital.");
    expect(container.querySelector(".anno-note-list")?.textContent).toContain("subject");
  });

  it("migrates a legacy phrase without highlighting every occurrence", () => {
    localStorage.setItem(
      "examui.marks.mock.att1.p1",
      JSON.stringify({ highlights: ["Water", "vital"], note: "keep", stickyNotes: [{ id: "s1", quote: "", comment: "old pin", createdAt: "" }] }),
    );
    render();
    expect(marks()).toEqual([["9", "vital"]]);
    expect(container.textContent).toContain("could not be placed exactly");
    expect(container.textContent).toContain("old pin");
    expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Scratchpad"]')!.value).toBe("keep");
  });
});
