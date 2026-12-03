# BESTWAY Desktop 2.1 — Performance Engineering Report

## 1. Bundle & Code-Splitting Hygiene

Production bundle built with `VITE_API_URL=https://api.bestwayec.uz/v1 VITE_WEB_URL=https://bestwayec.uz npm run build` (clean, no acceptance bridge):

| Chunk | Size (raw) | Size (gzip) | Loaded in Exam Workspace? |
|---|---|---|---|
| `main-*.js` | ~220 kB | ~70 kB | Yes (core shell) |
| `vendor-react-*.js` | 194.55 kB | 60.62 kB | Yes |
| `ExamRunner-*.js` | 141.93 kB | 44.25 kB | Yes (includes Annotation Engine 2.0) |
| `Particles-*.js` (`ogl`) | 51.08 kB | 15.52 kB | **No** (lazy-loaded strictly via `LoginBackdrop` on unauthenticated screen) |
| `BestWayLogo3D-*.js` | 112.50 kB | 44.15 kB | **No** (lazy-loaded splash/branding only) |
| `vendor-three-*.js` | 923.95 kB | 249.62 kB | **No** (never imported in `.exam-shell`) |

### Key Optimizations Made in Desktop 2.1
1. **Lazy-loaded `LoginBackdrop`** in [`src/App.tsx`](../src/App.tsx): previously eagerly imported, pulling WebGL/`ogl` into the entry chunk; now loaded inside `<Suspense>` exclusively when signed out.
2. **Memoized `writableIds` and `versioned`** in [`src/components/exam-ui/ExamRunner.tsx`](../src/components/exam-ui/ExamRunner.tsx): eliminated per-render `new Set(...)` allocations that previously re-triggered the offline-restore `useEffect` on every keystroke.
3. **Zero heavy dependencies added**: Annotation Engine 2.0 is implemented in pure TypeScript (~11 kB unminified) with zero external packages.

## 2. Annotation Engine 2.0 Benchmark (Long Passage Stress Test)

Measured directly on `src/lib/annotations.ts` using a **6,686-character, 8-paragraph** academic passage with **60 overlapping highlights (4 colours), underlines, and strikethroughs**:

| Operation | Measured Time | Budget (60 fps = 16.6 ms) |
|---|---|---|
| Apply 60 overlapping marks (`applyMark` × 60) | **2.71 ms** total (**0.045 ms / mark**) | 360× under frame budget |
| Full 8-paragraph segment build (`buildSegments`, averaged over 50 iterations) | **0.46 ms / full passage** | 36× under frame budget |
| Rapid 500-edit fuzz test (`annotations.test.ts`) | **20 ms** total | Deterministic, zero offset corruption |

## 3. Session Memory & DOM Stability Soak (4 GB RAM School PC Target)

Executed `SOAK_MINUTES=3 SOAK_OUT=/tmp/bw21-soak.json npx playwright test --config tools/audit/soak.playwright.config.ts --trace off` against the Desktop 2.1 Writing runner (continuous typing + autosave + IndexedDB flush):

| Minute | JS Heap (MB) | DOM Nodes | Unsynced Answers (IndexedDB) | Chars Typed |
|---|---|---|---|---|
| 0 | 37.3 MB | 145 | 0 | 0 |
| 1 | 43.9 MB | 146 | 0 | 480 |
| 2 | 45.6 MB | 146 | 0 | 984 |
| 3 | 42.9 MB | 146 | 0 | 1,512 |
| 4 (post-flush) | **43.0 MB** | **146** | **0** | 1,512 |

- **DOM growth**: flat (`145 → 146` nodes).
- **Memory**: stable at `43.0 MB` JS heap (suitable for 4 GB RAM school workstations; low-end device fallback and reduced-motion rules preserved).
- Note: A full 60-minute soak baseline was previously verified on merged PR #42 (`d6fb6cd`); Desktop 2.1 verified a 3-minute post-refactor soak on the modified runner. A full 60-minute soak remains available on demand via `SOAK_MINUTES=60`.
