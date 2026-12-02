# BESTWAY Desktop 2.0 — Engineering Audit

Starting point: `main` at `88b9bde16f07905271f21b98510acbc9c76a4933` (PR #41 merged), version `1.0.12` in
`package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`. Latest published stable release: `v1.0.12`.
Backend reference: `bestwayec/bestway` at `3d7ad7671a9d9991ffd20affe98b98709598e296` (read-only clone).

Severity: **P0** security / exam data loss · **P1** major exam, install or auth failure · **P2** performance,
compatibility, UX · **P3** maintainability.

Earlier audit work (`docs/WINDOWS_2X_*`, `docs/APPS_2X_*`, `docs/BESTWAY_NEXT_*`) was checked against the current
source rather than redone. Items found correct are listed at the end.

## Confirmed findings

### F-01 · P1 · Linux X11: students could not type during a locked exam
- **Where:** `src-tauri/src/lockdown.rs` `apply_linux_lockdown` (before: lines 328–393).
- **Root cause:** a second X connection (`x11rb::connect`) called `XGrabKeyboard` on the root window with
  `owner_events=false`. An X server delivers a grabbed keyboard only to the grabbing client, so the exam
  window (GTK/WebKit connection) received no key presses while the exam was locked. Wayland ignored the grab.
- **Reproduction:** `tools/audit/x11-keyboard-grab-repro.py` under Xvfb. Without the grab the focused window gets
  1 KeyPress; with the grab it gets 0 (run 2026-12-01, exit 0 = defect reproduced).
- **Fix:** grab removed. Linux lockdown is fullscreen + always-on-top + focus-loss reporting. `x11rb`
  `allow-unsafe-code` feature dropped (`as-raw-xcb-connection` leaves the lockfile).
- **Regression evidence:** repro script; Linux `cargo check/clippy/test` in CI.

### F-02 · P1 · macOS: Force Quit and log out/shut down disabled during exams
- **Where:** `lockdown.rs` `apply_macos_lockdown`.
- **Root cause:** `DisableForceQuit | DisableSessionTermination` presentation options. If the app hung, the
  student had no OS-level way out except the power button.
- **Fix:** both options removed. Dock/menu bar hiding and process-switch blocking remain.
- **Verification:** compile-level only (no macOS hardware in this run). Status: IMPLEMENTED BUT UNVERIFIED.

### F-03 · P2 · Windows: accessibility shortcuts swallowed; Win chords leaked letters into answers
- **Where:** `lockdown.rs` `windows_hook::ll_hook`.
- **Root cause:** the low-level hook swallowed every Win key event. Win+U, Win+Ctrl+Enter (Narrator),
  Win+Ctrl+O (on-screen keyboard), Win+Plus/Minus/Esc (Magnifier) could not start during an exam, and
  Win+D or Win+R typed a bare `d` or `r` into the focused answer. Ctrl+Shift+Esc (Task Manager) was also blocked.
- **Fix:** pure, unit-tested `lock_key_action` policy. Accessibility chords are replayed with `SendInput`,
  injected input (assistive software) is never blocked, other Win chords are dropped, and Ctrl+Shift+Esc passes.
  The hook still records nothing.
- **Verification:** `cargo check --target x86_64-pc-windows-msvc` in an isolated crate; 4 policy tests; Windows
  CI `cargo test` (47 passed). A physical keyboard test of the forwarded chords is still outstanding.

### F-04 · P1 · An update could install and restart the app during an exam
- **Where:** `src/components/UpdateNotifier.tsx`.
- **Root cause:** after the student clicked **Download & update**, `downloadAndInstall()` ran to completion even if
  an exam started while the package was downloading. On Windows the install step closes the app.
- **Fix:** `download()` then `install()`. When the download finishes during an exam, the toast waits and shows
  **Install & restart** after the exam.
- **Regression test:** `src/components/UpdateNotifier.dom.test.tsx` (fails on the old component).

### F-05 · P0 · Answers and speaking takes reported as stored could be lost on power loss
- **Where:** `src/lib/offline-store.ts`, `src/lib/durable-recordings.ts`.
- **Root cause:** Chromium (WebView2) commits IndexedDB with *relaxed* durability by default, so a transaction can
  complete before the data reaches the disk. Takes were then marked "durable".
- **Fix:** every IndexedDB write transaction requests `{ durability: 'strict' }`.
- **Regression tests:** `src/lib/offline-indexeddb.test.ts` (strict-durability tests for answers and takes).
  A physical power-cut test was not performed.

### F-06 · P2 · Offline store cost on low-end PCs
- **Where:** `src/lib/offline-store.ts`, `src/lib/offline-exam.ts`.
- **Root cause:** IndexedDB was opened and closed for every operation (every keystroke). Listing a namespace read
  the whole store, so the 10-second answer sync loaded every cached exam payload on each tick.
- **Fix:** one cached connection (reopened on `versionchange`/`close`), key-range listing and purge, coalesced
  per-question answer writes (order preserved, newest value wins).
- **Measured:** see `docs/DESKTOP_2_PERFORMANCE_REPORT.md` (sync tick ~24 ms → ~0.5 ms; 200-keystroke burst
  ~73 ms → ~4 ms in headless Chromium).

### F-07 · P2 · Production CSP allowed any HTTPS origin and localhost
- **Where:** `src-tauri/tauri.conf.json` `app.security.csp`.
- **Root cause:** `connect-src https://* http://localhost:*` and `media-src https://* …` in the shipped app.
- **Fix:** production `connect-src` and `media-src` name the BestWay API/site origins; localhost moved to `devCsp`.
  `img-src` keeps `https:` for teacher-authored images. `tools/validate-release.mjs` refuses a release whose
  `VITE_API_URL` origin the CSP does not allow, and refuses dev/wildcard origins.
- **Regression tests:** `tools/validate-release.test.mjs`.

### F-08 · P1 · The opener scope never parsed, so the manual installer link could not open
- **Where:** `src-tauri/capabilities/default.json`, `mobile.json`; `src-tauri/src/browser.rs`.
- **Root cause:** `http://localhost:**` is an invalid glob (`**` must be a whole path component). Tauri rejects
  the whole `opener:allow-open-url` scope when one entry fails, so `openUrl` failed for every URL and the app
  fell back to `open_system_browser`, which only allowed bestwayec.uz. The update toast's GitHub installer link
  could never open. The scope also allowed any `https://` URL.
- **Fix:** valid, narrow patterns (BestWay site/API, `github.com/bestwayec/bw-tauri/releases/**`, loopback).
  The native fallback also accepts the releases path.
- **Regression test:** `browser::tests::opener_capability_url_patterns_parse_and_stay_narrow` parses every entry
  with the same `glob` crate. It fails on the old capability file.

### F-09 · P2 · Native video download accepted any URL with no size limit
- **Where:** `src-tauri/src/encryption.rs` (`download_offline_video` command; no UI caller today).
- **Fix:** BestWay media hosts (plus the configured API host) only, no redirects, 4 GiB cap.
- **Regression test:** `encryption::tests::video_downloads_require_tls_except_development_loopback` (extended).

### F-10 · P2 · Teacher results and lab status showed an empty list when the server lacked the data
- **Where:** `src/pages/StudentResults.tsx`, `src/pages/CenterOverview.tsx`.
- **Root cause:** `GET /v1/teacher/results` and `GET /v1/admin/labs` have no route in the current backend; the
  pages swallowed the 404.
- **Fix:** visible alert. **Backend blocker:** routes are missing (see blockers).
- **Regression test:** `src/pages/CenterOverview.dom.test.tsx`.

### F-11 · P1 · Essay editor: acknowledged essays reappeared as unsynchronized; a cleared essay came back
- **Where:** `src/components/exam-ui/widgets.tsx` `EssayWidget`.
- **Root cause:** a second 3-second autosave inside the editor re-wrote the essay into the pending-answer mirror
  after the runner had saved it and cleared the mirror on server acknowledgement. It also copied every essay to
  `examui.essay.*` localStorage keys that were never removed, filling the quota the runner's crash queue uses on
  shared PCs. Its "restore if empty" effect brought old text back whenever the student cleared the editor.
- **Found by:** the browser exam soak (`tools/audit/exam-soak.spec.ts`), reproduced on the original code too.
- **Fix:** the runner is the single owner of essay durability; legacy keys are removed with the attempt cache.
- **Regression tests:** `src/components/exam-ui/EssayWidget.dom.test.tsx` (two tests fail on the old widget).

### F-12 · P2 · Windows installer configuration implicit; installer downloaded the WebView2 bootstrapper
- **Fix:** explicit per-user NSIS install (no administrator prompt) and an embedded WebView2 bootstrapper.
  Windows CI now upgrades the published v1.0.12 installer in a path with spaces and Uzbek letters, checks the
  version, checks single-instance handoff and silent uninstall.

### F-13 · Release · Published `v1.0.12/latest.json` lists only `darwin-x86_64`
- **Evidence:** downloaded 2026-12-01: platforms `darwin-x86_64`, `darwin-x86_64-app`; `pub_date` 2026-11-11.
- **Impact:** Windows, Linux and Apple Silicon installs of 1.0.x find no update entry at
  `releases/latest/download/latest.json`.
- **Status:** the pipeline (PR #33: single aggregation, signature verification, required-platform check) prevents
  a repeat; the broken manifest stays live until a new complete release is published. BLOCKED (release owner).

### F-14 · P3 · `cargo fmt --check` failed on `main`
- **Fix:** formatted; CI now runs `cargo fmt --check`.

### F-15 · P3 · Backend contract gaps with no runtime effect
- `POST /exam-desktop/heartbeat` has no backend route; `startHeartbeat` has no caller.
- `POST /v1/admin/broadcast` has no backend route; the page reports the error.

### F-16 · P2 · Failed update download opened a browser over a running exam
- **Where:** `UpdateNotifier.tsx` fallback after a failed signed download (found in self-review of F-04).
- **Fix:** the installer page opens only when no exam is active. **Test:** `UpdateNotifier.dom.test.tsx`.

### F-17 · P2 · Rust dependency advisories
- `cargo audit`: RUSTSEC-2026-0592 (`url` 2.5.8, stack overflow in `Url::origin` on nested `blob:` URLs) and
  RUSTSEC-2026-0594 (`cookie` 0.18.2); RUSTSEC-2026-0486 (`rustix` 1.1.4, unsound).
- **Fix:** lockfile-only patch updates (`url` 2.5.9, `cookie` 0.18.3, `rustix` 1.1.6). `cargo audit`: 0 vulnerabilities.

### F-18 · P2 · OPEN · Exam runner at the minimum window size (360×640)
- **Evidence:** `docs/screenshots/desktop2/writing-runner-360x640.png` (`tools/audit/layout-check.cjs`). No
  horizontal overflow, but the exam toolbar and the fixed bottom navigation leave about 60 px for the question;
  the essay box starts below the fold.
- **Not fixed here:** needs a design decision (collapsible toolbar / non-fixed footer on narrow windows).
  1280×720 and larger are unaffected.

## Summary of fixed defects

| Severity | Fixed | IDs |
|---|---|---|
| P0 | 1 | F-05 |
| P1 | 5 | F-01, F-02, F-04, F-08, F-11 |
| P2 | 8 | F-03, F-06, F-07, F-09, F-10, F-12, F-16, F-17 |
| P3 | 1 | F-14 |
| Open | 3 | F-13 (release owner), F-15 (backend), F-18 (design) |

## Checked and found correct (no change)
- Tokens only in the OS credential store with read-back; memory-only fallback; legacy plaintext migration
  (`session.rs`). Session JSON is far below the Windows Credential Manager limit (1280 UTF-16 units).
- Refresh single-flight in Rust and JS; definitive-verdict-only logout; account switch clears query cache and
  exam state (`App.tsx`).
- Runner autosave: serialized saves, compare-before-clear, **Saved** only after a validated server receipt
  (`mocks.ts` `saveMockAnswer`/`bulkMockAnswers`), duplicate-submit guards, flush before submit.
- Speaking takes released only after the upload response (`multilevel-media.tsx`).
- Desktop endpoints match backend routes except F-10/F-15 (51 call sites compared).
- `npm audit`: 0 vulnerabilities (production and development).
- Android WebView wrapper: `allowBackup=false`, cleartext disabled, file/content access disabled.
