/**
 * DOM ↔ canonical-offset mapping for Annotation Engine 2.0.
 *
 * Rendered text lives in `<span data-anno-off="N">` leaves whose text node
 * starts at canonical offset N. UI chrome inside the root (paragraph letters,
 * note badges) is marked `data-anno-ignore` and contributes no characters.
 * Works with any Selection/Range implementation (WebView2, WebKitGTK,
 * Android WebView, jsdom) — no CSS Custom Highlight API required.
 */
import type { TextRange } from "./annotations";

interface Leaf {
  node: Text;
  off: number;
}

function leafOf(node: Node, root: Element): Leaf | null {
  if (node.nodeType !== Node.TEXT_NODE) return null;
  let el = node.parentElement;
  while (el && el !== root) {
    if (el.hasAttribute("data-anno-ignore")) return null;
    const raw = el.getAttribute("data-anno-off");
    if (raw !== null) return { node: node as Text, off: Number(raw) };
    el = el.parentElement;
  }
  return null;
}

export function collectLeaves(root: Element): Leaf[] {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out: Leaf[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const leaf = leafOf(n, root);
    if (leaf) out.push(leaf);
  }
  return out;
}

/** Map one DOM boundary point to a canonical offset. */
export function pointToOffset(root: Element, node: Node, offset: number, leaves = collectLeaves(root), bias: "start" | "end" = "start"): number | null {
  if (!leaves.length) return null;
  const direct = leafOf(node, root);
  if (direct) return direct.off + Math.min(offset, direct.node.length);
  // Element boundary, ignored chrome, or whitespace between leaves: snap to the
  // nearest leaf in document order.
  const probe = root.ownerDocument.createRange();
  try {
    probe.setStart(node, offset);
  } catch {
    return null;
  }
  for (let i = 0; i < leaves.length; i++) {
    const cmp = probe.comparePoint(leaves[i].node, 0);
    if (cmp >= 0) {
      // Leaf i is after the point.
      if (bias === "end" && i > 0) return leaves[i - 1].off + leaves[i - 1].node.length;
      return leaves[i].off;
    }
  }
  const last = leaves[leaves.length - 1];
  return last.off + last.node.length;
}

/** Map a DOM Range inside `root` to a canonical `[start, end)` range. */
export function rangeToOffsets(root: Element, range: Range): TextRange | null {
  if (!root.contains(range.commonAncestorContainer)) {
    // Allow selections that start/end on the root itself.
    if (range.commonAncestorContainer !== root) return null;
  }
  const leaves = collectLeaves(root);
  const start = pointToOffset(root, range.startContainer, range.startOffset, leaves, "start");
  const end = pointToOffset(root, range.endContainer, range.endOffset, leaves, "end");
  if (start === null || end === null) return null;
  return start <= end ? { start, end } : { start: end, end: start };
}

/** Read the current window selection as canonical offsets, if it lies in `root`. */
export function selectionOffsets(root: Element | null): { range: TextRange; rect: DOMRect } | null {
  if (!root) return null;
  const sel = root.ownerDocument.defaultView?.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const r = sel.getRangeAt(0);
  if (!root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return null;
  const range = rangeToOffsets(root, r);
  if (!range || range.end <= range.start) return null;
  const rect = typeof r.getBoundingClientRect === "function" ? r.getBoundingClientRect() : new DOMRect();
  return { range, rect };
}

/**
 * Place a floating toolbar near `anchor` without leaving `host`'s visible
 * area: above the selection when there is room, otherwise below; clamped
 * horizontally so it never clips on narrow screens.
 */
export function placeToolbar(
  anchor: { left: number; top: number; bottom: number; width: number },
  host: { left: number; top: number; width: number; scrollTop?: number },
  size: { width: number; height: number },
  margin = 8,
): { x: number; y: number; placement: "above" | "below" } {
  const relLeft = anchor.left - host.left;
  const relTop = anchor.top - host.top + (host.scrollTop ?? 0);
  const relBottom = anchor.bottom - host.top + (host.scrollTop ?? 0);
  const centered = relLeft + anchor.width / 2 - size.width / 2;
  const x = Math.max(margin, Math.min(centered, host.width - size.width - margin));
  const aboveY = relTop - size.height - margin;
  const viewportTop = host.scrollTop ?? 0;
  if (aboveY >= viewportTop + margin) return { x, y: aboveY, placement: "above" };
  return { x, y: relBottom + margin, placement: "below" };
}
