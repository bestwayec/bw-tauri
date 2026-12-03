# BESTWAY Desktop 2.1 — Automated & Visual QA Test Results

Branch: `feat/bestway-desktop-2-1-professional-cbt` (branched from `d6fb6cd` / PR #42).

## Summary Matrix

| Suite | Command | Result | Key Evidence |
|---|---|---|---|
| **TypeScript Type Check** | `npm run lint` (`tsc --noEmit`) | **PASS** | 0 errors |
| **Frontend Unit & DOM Tests** | `npm test` (Vitest) | **PASS — 71/71 files, 568/568 tests** | Includes 19 new Annotation Engine 2.0 core tests (`annotations.test.ts`) + 6 DOM selection tests (`PassagePane.dom.test.tsx`) |
| **Tooling & Release Tests** | `node --test tools/*.test.mjs` | **PASS — 57/57 tests** | Version sync, updater manifest, Android/Windows tooling |
| **Rust Format, Clippy & Unit Tests** | `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test --lib` | **PASS — 46/46 tests** | 0 warnings, 0 failures |
| **Browser Playwright E2E** | `npm run test:e2e` | **PASS — 7/7 tests** | Auth, offline vocab, writing crash recovery, speaking upload |
| **7-Viewport Responsive Layout** | `tools/audit/exam-layout-check.cjs` (`360x640`, `390x844`, `768x1024`, `1024x768`, `1280x720`, `1366x768`, `1920x1080`) | **PASS — 21/21 layouts** | `timerOnScreen: true`, `submitOnScreen: true`, `nextOnScreen: true`, `horizontalOverflowPx: 0`, `reachable: true` across Reading DTM, Reading CDI & Writing |
| **Real Django + PostgreSQL Acceptance** | `e2e/real-backend/desktop-acceptance.cjs` (production bundle `dist/` via HTTPS TLS proxy `8443` → Django `8011` + PostgreSQL 16) | **PASS — 52/52 checks, 0 failed** | Includes 3 new real-interaction Annotation Engine 2.0 checks on IELTS Reading (`stepwells` occurs 4×, only 1 marked; `Ctrl+Z` undo → 0; `Ctrl+Y` redo → 1) + full Writing/Speaking/Listening/Timeout/Grading/Vocab/Live PIN/Account Isolation |
| **Desktop 2.1 Soak Test** | `SOAK_MINUTES=3 npx playwright test --config tools/audit/soak.playwright.config.ts --trace off` | **PASS** | JS heap stable at **43.0 MB** (`37.3 → 43.0`), DOM nodes flat (**145 → 146**), **0** unsynced IndexedDB answers |
| **Annotation Engine 2.0 Benchmark** | 6,686-char / 8-para passage + 60 overlapping marks | **PASS** | `applyMark × 60`: **2.71 ms**; full-passage `buildSegments`: **0.46 ms** |
| **Android Unit Tests & APK Build** | `gradle -p android :app:testReleaseUnitTest :app:assembleRelease --no-daemon` | **PASS — BUILD SUCCESSFUL** | Includes new `ExamModeTest.kt`; built `app-release-unsigned.apk` (5.3 MB) |
| **Linux Native DEB + WebKitGTK 4.1 Smoke** | `npm run tauri build -- --bundles deb` + `xvfb-run timeout 6s ./src-tauri/target/release/bestway-app` | **PASS** | Built `Bestway App_1.0.12_amd64.deb` (5.7 MB, `libwebkit2gtk-4.1-0`), crash-free Xvfb launch (`exit 124`) |
| **Clean Prod Build & Bridge Tree-Shake** | `VITE_API_URL=https://api.bestwayec.uz/v1 VITE_WEB_URL=https://bestwayec.uz npm run build && ! rg -q "__BW_ACCEPTANCE__" dist/` | **PASS** | `main`: **219.72 kB** (`69.37 kB` gzip); `__BW_ACCEPTANCE__` absent |
| **Security & Release Validation** | `npm audit --omit=dev` & `GITHUB_REF_NAME=v1.0.12 ... node tools/validate-release.mjs` | **PASS** | **0 vulnerabilities**; versions consistent (`1.0.12`) |
| **Windows Native NSIS WebView2 E2E** | `e2e/native/windows-real-backend.cjs` (hosted `windows-latest` CI job on Draft PR) | **Pending CI on final push** | Extended with WebView2 exact-range highlight + `taskkill /F` crash-recovery persistence checks |

## Visual QA Evidence (`before` vs `after`)
- Baseline (`d6fb6cd`): 13 screenshots in [`docs/screenshots/desktop21/before/`](./screenshots/desktop21/before/)
- Desktop 2.1: 13 screenshots in [`docs/screenshots/desktop21/after/`](./screenshots/desktop21/after/)
- Visually confirmed fixes:
  - `08-review-submit-light.png`: Unreadable white-on-white modal heading, legend, and matrix fixed cleanly using `--ex-*` tokens.
  - `06b-writing-light.png`: Monospace essay textarea replaced with prose typography + word-count progress bar; dark external integrity strip folded cleanly into `.exam-shell`.
  - `05-listening.png`: `Audio ready` badge, `🎧 Test sound` button, and live volume percentage added.
  - `07-speaking.png`: Recorded-mock clarity copy + microphone input `<select>` verified.
  - `03-exam-lobby.png`: Mode rules summary + collapsible optional CBT Interface & Highlighter Guide verified.
