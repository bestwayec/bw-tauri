# BESTWAY Desktop 2.0 — Test Matrix

Status values: **VERIFIED** (executed with evidence in this effort) · **IMPLEMENTED BUT UNVERIFIED** · **BLOCKED**
· **FAILED** · **NOT APPLICABLE**. "Mock" means the repository mock backend (`tools/mock-server`), not BestWay
production.

## Platform matrix

| Platform | Build | Install | Launch | Auth | Exam flows | Microphone | Status |
|---|---|---|---|---|---|---|---|
| Windows 11 x64 (hosted runner) | CI NSIS build | silent install over published 1.0.12 into a Unicode/space path, uninstall | window + WebView2 | — | — | — | VERIFIED (CI only) |
| Windows 10 x64 physical, 4 GB | — | — | — | — | — | — | BLOCKED (B-06) |
| Linux x64 (Ubuntu 22.04 runner) | `cargo check/clippy/test` | — | — | — | — | — | VERIFIED (build/tests only) |
| Linux desktop AppImage/DEB | release workflow only | — | — | — | — | — | BLOCKED (B-08) |
| macOS Intel / Apple Silicon | release workflow only | — | — | — | — | — | BLOCKED (B-07) |
| Android (WebView wrapper) | CI assemble + emulator launch | — | — | — | — | — | VERIFIED (CI emulator launch); signing BLOCKED (B-09) |
| iOS | — | — | — | — | — | — | NOT APPLICABLE (not implemented) |
| Browser (Chromium, mock backend) | Vite | — | — | password login | writing outage/restart, speaking retention, classroom exams | synthetic | VERIFIED |

## Acceptance requirements

| Requirement | Status | Evidence |
|---|---|---|
| Windows installer builds | VERIFIED | Windows validation runs on this branch |
| Installed app launches | VERIFIED (hosted runner) | step summary: first window ~280 ms |
| Install over published 1.0.12 in a Unicode/space path, single instance, uninstall keeps WebView2 data | VERIFIED (hosted runner; same version number, not a version upgrade) | Windows validation run 46683398067 |
| Version upgrade 1.0.12 → 2.0.0 with a signed updater | BLOCKED | needs the version bump and a release (B-10, B-02) |
| Production API configuration correct | VERIFIED (config) | default `https://api.bestwayec.uz/v1`; CSP + release gate |
| Authentication and session persistence | VERIFIED (unit + browser mock); native keyring on Windows CI | `session.rs` tests on Windows (47 passed), `e2e/student.spec.ts` |
| IELTS and Multilevel flows on the real backend | BLOCKED | B-04 |
| Offline recovery protects answers | VERIFIED (browser mock) | e2e "writing draft survives an API outage and restart"; soak; F-05/F-11 tests |
| Speaking recordings durable | VERIFIED (browser, synthetic media) | e2e "speaking storage retains an interrupted upload"; strict-durability test |
| Physical microphone validation | BLOCKED | B-06 |
| Teacher and group features remain functional | VERIFIED (unit/DOM tests); real backend BLOCKED | 531 unit tests; B-04 |
| No known unresolved P0 security/data-integrity defect | VERIFIED for defects found | `DESKTOP_2_AUDIT.md` |
| Required automated tests pass | VERIFIED | `DESKTOP_2_TEST_RESULTS.md` |
| Release signatures and artifacts verified before publication | IMPLEMENTED (pipeline); not exercised | B-01, B-02 |
| Linux locked exam accepts typing (F-01) | VERIFIED (X11 protocol repro); desktop session BLOCKED | `tools/audit/x11-keyboard-grab-repro.py` |
| Windows accessibility chords during exam (F-03) | IMPLEMENTED BUT UNVERIFIED on a physical keyboard | policy unit tests on Windows CI |
| macOS Force Quit available (F-02) | IMPLEMENTED BUT UNVERIFIED | B-07 |
| No restart during an exam from the updater (F-04) | VERIFIED (DOM test) | `UpdateNotifier.dom.test.tsx` |
| Layouts at 360×640, 768×1024, 1280×720, 1366×768, 1920×1080 | VERIFIED (browser): no horizontal overflow on login, dashboard and writing runner; FAILED usability at 360×640 runner (F-18, open) | `tools/audit/layout-check.cjs`, `docs/screenshots/desktop2/` |
| 60-minute exam stability | VERIFIED (browser, mock backend); lab hardware BLOCKED | `docs/evidence/desktop2-exam-soak-60min.json` |
