# BESTWAY Desktop 2.1 — Visual System & Design Tokens

## 1. Design Direction

BestWay Desktop 2.1 preserves the BestWay academic brand (deep slate `#0B0F17`, emerald accent `#10B981`) while introducing a calm, distraction-free computer-based testing (CBT) visual system modeled functionally on official computer-delivered examination workflows (without copying third-party branding).

Core design principles:
- **Content-first exam workspace**: zero decorative WebGL/spark/particle effects inside `.exam-shell`; `LoginBackdrop` is lazy-loaded strictly on unauthenticated routes.
- **Four contrast themes with semantic tokens**: every surface, ink, border, focus indicator, question status, save state, warning banner, modal, and annotation mark resolves from `--ex-*` custom properties defined in [`src/styles.css`](../src/styles.css).
- **Non-color state cues**: answered (`✓`), flagged (`⚑`), unanswered (`○`), and highlight colors (distinct bottom underline shadows for blue/green/pink + dotted underline + badge for range notes) remain distinguishable for color-vision-deficient candidates.
- **Reduced motion & focus visibility**: `@media (prefers-reduced-motion: reduce)` collapses transitions/animations inside `.exam-shell`, and `:focus-visible` renders a `2px solid var(--ex-focus)` ring across all interactive controls.

## 2. Token Architecture (`.exam-shell`)

| Token Group | Token Names | `standard` (Light Paper) | `app` (BestWay Dark) | `dark` (High Contrast) | `grey` (Soft Grey) |
|---|---|---|---|---|---|
| **Surfaces** | `--ex-bg`, `--ex-pane`, `--ex-pane-2`, `--ex-field` | `#f4f4f1`, `#ffffff`, `#fafaf8`, `#ffffff` | `#0B0F17`, `#111827`, `#162033`, `#0f1623` | `#09090b`, `#09090b`, `#18181b`, `#121215` | `#2d3139`, `#353a44`, `#3e4451`, `#262a31` |
| **Typography & Ink** | `--ex-ink`, `--ex-muted` | `#111111`, `#5c5c5c` | `#f3f4f6`, `#9ca3af` | `#fef08a`, `#fafafa` | `#f8fafc`, `#cbd5e1` |
| **Borders & Focus** | `--ex-line`, `--ex-line-strong`, `--ex-focus` | `#d8d8d3`, `#a8a8a1`, `#1d4ed8` | `#243044`, `#3b4a63`, `#60a5fa` | `#3f3f46`, `#a1a1aa`, `#ffffff` | `#4b5563`, `#6b7280`, `#93c5fd` |
| **Semantic Status** | `--ex-success`, `--ex-warn`, `--ex-danger`, `--ex-flag` | `#047857`, `#92400e`, `#b3261e`, `#b35400` | `#34d399`, `#fcd34d`, `#f87171`, `#fbbf24` | `#4ade80`, `#fde047`, `#f87171`, `#fbbf24` | `#6ee7b7`, `#fcd34d`, `#f87171`, `#fbbf24` |
| **Highlights (4)** | `--ex-hl-{yellow,blue,green,pink}-{bg,fg}` | `#fde68a/#422006`, `#bfdbfe/#0c2a5b`, `#bbf7d0/#052e16`, `#fbcfe8/#500724` | Same high-contrast ink-on-pastel pairs (WCAG AAA ≥ 7:1) | Same | Same |
| **Annotation Marks** | `--ex-underline`, `--ex-strike`, `--ex-note` | `#1d4ed8`, `#b91c1c`, `#b45309` | `#60a5fa`, `#f87171`, `#fbbf24` | `#7dd3fc`, `#fca5a5`, `#fde047` | `#93c5fd`, `#fca5a5`, `#fcd34d` |

### Typography & Spacing Scale
- `--ex-font-ui`: `ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif`
- `--ex-font-prose`: `"Segoe UI", "Noto Sans", Roboto, "Helvetica Neue", Arial, sans-serif` (used for Reading passages and Writing essay editors; replaces monospace essay font)
- `--ex-font-mono`: `ui-monospace, "Cascadia Mono", "Consolas", monospace` (timers, counters, question numbers)
- `--ex-leading-prose`: `1.7`
- Spacing & radii: `--ex-space-{1,2,3,4,6}` (`4/8/12/16/24px`), `--ex-radius-sm: 6px`, `--ex-radius: 10px`
- Touch ergonomics: `@media (pointer: coarse)` enforces `40px × 40px` minimum targets on floating annotation toolbar controls.

## 3. Defects Resolved by the Visual System
- **D21-04 (Light/High-Contrast unreadable modals & controls)**: Replaced hardcoded dark Tailwind classes (`text-white`, `bg-black/40`, `bg-[#0B0F17]`, `border-white/10`) in [`SubmitConfirmModal.tsx`](../src/components/exam-ui/SubmitConfirmModal.tsx), [`widgets.tsx`](../src/components/exam-ui/widgets.tsx), [`ListeningEngine.tsx`](../src/components/exam-ui/ListeningEngine.tsx), [`MicCheck.tsx`](../src/components/exam-ui/MicCheck.tsx), and [`ExamRunner.tsx`](../src/components/exam-ui/ExamRunner.tsx).
- **D21-05 (Integrity strip outside `.exam-shell`)**: Moved exam integrity status cleanly inside `.exam-shell` so it inherits contrast theme variables and stops consuming external layout chrome.
- **D21-07 (Narrow-screen Reading navigation)**: Added sticky `Passage + Questions` / `Passage only` / `Questions only` tab switcher in stacked layout (`< 980px`) with per-pane scroll position retention.
