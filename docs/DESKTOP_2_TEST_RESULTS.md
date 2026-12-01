# BESTWAY Desktop 2.0 — Test Results

All results below were produced in this effort. Nothing was skipped or disabled to make a suite pass.

## Local (Linux cloud container, Node 22.23.5, Rust 1.97.0)

| Command | Exit | Result |
|---|---|---|
| `npm ci` | 0 | installed |
| `npx tsc --noEmit` (`npm run lint`) | 0 | no errors |
| `npx vitest run` (`npm test`) | 0 | 68 files, **532 passed**, 0 failed, 0 skipped (baseline on `main`: 65 files, 520 passed) |
| `npm run build` | 0 | built |
| `node --test tools/*.test.mjs` | 0 | **52 passed**, 0 failed (baseline 50) |
| `npx playwright test` (mock backend, Chromium 1243) | 0 | **7 passed** |
| `cargo fmt --check` | 0 | clean (failed on `main`) |
| `cargo audit` | 0 | **0 vulnerabilities**, 11 warnings (unmaintained/yanked/unsound transitive Tauri/GTK crates without a fixed release) |
| `npm audit` / `npm audit --omit=dev` | 0 | 0 vulnerabilities |
| `tools/audit/x11-keyboard-grab-repro.py` (Xvfb) | 0 | defect F-01 reproduced (1 vs 0 key presses) |
| Windows hook `cargo check --target x86_64-pc-windows-msvc` (isolated crate) | 0 | compiles; 4 key-policy tests pass |
| Browser/capability and media URL tests (isolated crates) | 0 | 5 + 1 passed; capability test fails on the old file |
| IndexedDB benchmark (headless Chromium) | 0 | `docs/evidence/desktop2-indexeddb-bench.json` |
| 60-minute exam soak (`tools/audit/exam-soak.spec.ts`) | 0 | passed (rerun; the first attempt failed by timeout, see performance report): heap 32–58 MB, no growth trend, 0 unsynchronized answers |

**Environment limits:** the full Tauri crate does not build in the container (WebKitGTK packages could not be
installed: the Ubuntu archive returned HTTP 503 through the session proxy), so `cargo check/clippy/test` of the
whole crate ran on GitHub-hosted runners. No Android SDK in the container (Android ran in CI).

## GitHub Actions on this branch (PR #42)

| Commit | CI (TS + Linux Rust + Android) | Browser exam recovery | Windows installer validation |
|---|---|---|---|
| 8bec6a9 | success | success | success |
| 1d7b9bd | success | success | success (Rust 47 passed; first window 280 ms) |
| 772fbad | success | success | success (upgrade from 1.0.12 into a Unicode/space path, single-instance, uninstall) |
| fc3dbf9 | success | success | success |
| f18635d | success (incl. new `cargo fmt --check`) | success | success |
| 3c2c8c7 | success | success | success |
| 4f71dbf / 08e0594 | success | success | success (details below) |

Windows validation details (run 46683398067, `windows-latest`):
- Rust: 47 passed (baseline `main`: 41).
- Published `v1.0.12` installer installed silently into `…\Bestway Native Acceptance Oʻzbek`, then the
  candidate installed over it. Both are version 1.0.12 because the version was not bumped, so this proves
  reinstall over the published build in a Unicode/space path, **not** a version-number upgrade.
- First window 277 ms; host process working set 27.2 MiB; WebView2 ready 695 ms.
- A second launch exits and hands over to the running instance.
- Silent uninstall removes the program and **keeps** `%LOCALAPPDATA%\uz.bestwayec.app` (WebView2 profile with
  the IndexedDB answer mirror). `%APPDATA%\uz.bestwayec.app` did not exist before or after (not created during
  the short launch).

Windows Rust tests run against the real Windows Credential Manager (`session.rs` native tests).

## Not executed

- Real-backend E2E (`e2e/real-backend/*`): backend unreachable from the session; no authorized test accounts (B-04).
- Physical-device tests (microphone, headphones, multi-monitor, power cut, 4 GB HDD PC) (B-06).
- macOS and Linux desktop install tests (B-07, B-08).
- Android signed-upgrade test (B-09).
