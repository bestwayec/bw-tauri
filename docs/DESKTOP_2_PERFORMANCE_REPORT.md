# BESTWAY Desktop 2.0 — Performance Report

Three kinds of measurement are kept separate. **No physical Windows school hardware was available**, so the
targets for 4 GB / HDD / 1366×768 machines are not claimed as met.

| Environment | What | Source |
|---|---|---|
| A. Headless Chromium 1243 (Linux container, 4 vCPU, overlay disk) | IndexedDB offline store, old vs new | `tools/audit/indexeddb-bench.*`, `docs/evidence/desktop2-indexeddb-bench.json` |
| B. Chromium + Vite dev server + mock backend | 60-minute typing soak in a real IELTS Writing runner | `tools/audit/exam-soak.spec.ts`, `docs/evidence/desktop2-exam-soak-60min.json` |
| C. GitHub-hosted `windows-latest` | Installed NSIS app: first window, host working set, WebView2 start | `windows-validation.yml` step summary |

## A. Offline store (F-06), median of 3 runs

Setup: six cached exam payloads of 2 MB each in the store (as after several attempts), then exam traffic.

| Operation | `main` 88b9bde | This branch | Change |
|---|---|---|---|
| Sync tick: list one attempt's pending answers | 24.07 ms | 0.46 ms | ~52× faster; no longer reads 12 MB per tick |
| 200 keystrokes fired without waiting (fast typing) | 72.8 ms | 3.8 ms | ~19× faster (coalesced writes) |
| 200 writes, each awaited before the next | 115.2 ms | 178.5 ms | 55% slower: price of `strict` durability (F-05) |

The slower awaited case is the cost of a real disk flush per committed write. Typing never waits for it, and
coalescing keeps at most one durable write in flight per question, so an HDD's slower flush lowers how often
the mirror is rewritten, not how fast typing responds. Container disks flush far faster than an HDD; the
absolute numbers will be higher on lab PCs.

## B. 60-minute exam soak (browser)

Result: see the table appended below when the run finishes, and the raw samples in `docs/evidence/`.

## C. Installed Windows app (GitHub-hosted runner)

| Run | Commit | First window | Host process working set* | WebView2 ready |
|---|---|---|---|---|
| `main` baseline (run 45864248475) | 88b9bde | 277 ms | 27.1 MiB | 1161 ms |
| this branch (run 46677523396) | 1d7b9bd | 280 ms | 27.2 MiB | 1187 ms |

\* `bestway-app.exe` only; WebView2 child processes are not included, so this is **not** the combined working
set the 150–250 MB target refers to. The runner has no HDD, a server CPU and no GPU constraints.

No regression is visible between baseline and branch (differences are within run-to-run noise).

## Not changed (already in place on `main`)

Route-level code splitting (`App.tsx` lazy routes), lazy three.js splash/backdrop with a low-end fallback
(`device-capability.ts`, `webgl.ts`), reduced-motion handling in the boot splash, `vendor-*` chunks. The
three.js chunk (924 kB, 250 kB gzip) loads only for the decorative splash/backdrop on capable devices.

## Not measured

- Cold start to usable UI on a 4 GB Windows 10 PC with HDD.
- Combined idle working set (app + WebView2) on reference hardware.
- Idle CPU on reference hardware.
These need the QA lab (blocker B-06).
