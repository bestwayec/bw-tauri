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
| `4f71dbf` / `08e0594` | success | success | success |
| `4a47e43` (final code) | success (`ci`, `rust`, `android`) | success (`browser`) | success (`windows-x64` + `windows-native-real-backend` **12/12**) |

## Real-backend acceptance (`bestwayec/bestway @ 3d7ad76` + PostgreSQL 16)

- **Production preview build over HTTPS (`e2e/real-backend/desktop-acceptance.cjs`)**: **49/49 passed**, 0 failed, 0 lingering Chromium processes. Covers registration, groups/invite codes, Multilevel Writing autosave + offline crash recovery + assignment linkage, Speaking timed window + rejection of short take + 30s WAV upload/storage, IELTS Reading scoring + authenticated Listening audio streaming, timed exam server deadline auto-submit, exam history, teacher grading + cross-teacher 403/404 isolation, Vocabulary Studio, Live 6-digit PIN room join, account switching isolation, and replacement backend routes.
- **F-18 responsive exam layout (`tools/audit/exam-layout-check.cjs`)**: **21/21 passed** (`360×640`, `390×844`, `768×1024`, `1024×768`, `1280×720`, `1366×768`, `1920×1080` across Reading DTM, Reading CDI, and Writing) — `0 px` horizontal overflow and 100% reachability.
- **Local Rust & Android QA (Ubuntu 24.04)**: `cargo fmt --check`, `cargo clippy`, `cargo test` (**46/46 passed**); `gradle :app:testReleaseUnitTest --no-daemon` (**BUILD SUCCESSFUL**); `node --test tools/*.test.mjs` (**57/57 passed**); `npm run test:e2e` (**7/7 passed**); `npm audit --omit=dev` (**0 vulnerabilities**).

## Native Windows real-backend acceptance (installed NSIS app, run `46908333401`)

- **Job**: `windows-native-real-backend` on `windows-latest` (`4a47e43`), **12/12 passed**, `Uninstall exit 0`.
- Installed NSIS build into Unicode/space path (`Bestway Native Oʻzbek\bestway-app.exe`), connected via WebView2 CDP (`additionalBrowserArgs` in test-only overlay) against real Django + PostgreSQL 16 over HTTPS (`https://bestway-native.test`):
  - Real sign-in over HTTPS, verified all API traffic goes exclusively to configured HTTPS origin.
  - Native Writing autosave persisted to PostgreSQL.
  - Offline edit while TLS proxy stopped showed `Retry saving` (never `Saved`), followed by hard process kill (`taskkill /F`).
  - Restart restored session via Windows Credential Manager, offered Resume dialog, restored offline text from local IndexedDB (`strict` durability), synced full text to PostgreSQL on reconnect, and recorded final submission (`status: grading`).
- **Unsigned test-only installer artifact**: `https://github.com/bestwayec/bw-tauri/actions/runs/46908333401/artifacts/15619470974`
- **Native acceptance evidence artifact**: `https://github.com/bestwayec/bw-tauri/actions/runs/46908333401/artifacts/15619845752`

Windows installer validation details (`windows-validation.yml`, `windows-latest`):
- Rust: 47 passed (baseline `main`: 41), against real Windows Credential Manager.
- Published `v1.0.12` installer installed silently into `…\Bestway Native Acceptance Oʻzbek`, then candidate reinstalled over it; first window ~277 ms; host working set ~27.2 MiB; single-instance handover verified; silent uninstall removes program and preserves `%LOCALAPPDATA%\uz.bestwayec.app`.

## Not executed (requires physical hardware / external credentials)

- Physical-device tests (4 GB RAM / HDD Windows 10 PC, real microphone/headphones, multi-monitor, power cut) (B-06).
- macOS Developer ID signing and hardware validation (B-07).
- Linux desktop AppImage/DEB install and PipeWire/PulseAudio microphone tests (B-08).
- Android signed-APK upgrade test (B-09).
