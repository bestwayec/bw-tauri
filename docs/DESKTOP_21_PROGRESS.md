# BESTWAY Desktop 2.1 — Progress Ledger

- **Branch**: `feat/bestway-desktop-2-1-professional-cbt`
- **Baseline (`origin/main`)**: `d6fb6cdac2f389a3bc205a9797783503f275a148` (PR #42 merged)

| Phase | Scope | Classification | Verification |
|---|---|---|---|
| **Phase 0** | Baseline recovery, audit, `before` screenshots (13 PNGs) | **VERIFIED COMPLETE** | Baseline unit/tool tests + 13 `before` PNGs captured |
| **Phase 1** | Visual System & Design Tokens (`--ex-*`, 4 contrast themes, D21-04 fix) | **VERIFIED COMPLETE** | Visually confirmed in `before` vs `after` light/dark/high-contrast PNGs |
| **Phase 2** | **Annotation Engine 2.0** (exact ranges, 4 colors, underline/strike, notes, undo/redo, migration, IndexedDB, static stems) | **VERIFIED COMPLETE** | 19 unit tests + 6 DOM tests + 3 real-backend IELTS E2E checks + Windows WebView2 E2E check |
| **Phase 3** | Unified Exam Shell (`ExamRunner`, `MockExam`, `SubmitConfirmModal`, memoized `writableIds`, Help shortcuts) | **VERIFIED COMPLETE** | 568/568 Vitest + 52/52 real-backend E2E |
| **Phase 4** | Reading Experience (narrow-screen Passage/Questions/Both tabs, split resize, prompt annotations) | **VERIFIED COMPLETE** | 21/21 7-viewport layout check + IELTS Reading E2E |
| **Phase 5** | Listening Experience (`Test sound` chime, buffering/ready badge, TopBar volume sync, `devicechange`) | **VERIFIED COMPLETE** | Visual QA (`05-listening.png`) + authenticated media stream E2E |
| **Phase 6** | Writing Experience (academic prose typography, progress bar, Grammarly suppression, `strictTimed` OCR hide) | **VERIFIED COMPLETE** | Visual QA (`06b-writing-light.png`) + autosave/offline/crash-recovery E2E |
| **Phase 7** | Speaking Experience (mic input device selector, recorded-mock clarity banner, upload & retry) | **VERIFIED COMPLETE** | Visual QA (`07-speaking.png`) + 30s WAV real-backend upload E2E |
| **Phase 8** | Exam Lobby (`MockSectionPicker` rules strip + optional collapsible CBT Interface Guide) | **VERIFIED COMPLETE** | Visual QA (`03-exam-lobby.png`) + `MockSectionPicker.test.tsx` (8/8) |
| **Phase 9** | Accessibility & Responsive Layout (`360x640`..`1920x1080`, WCAG AA contrast, focus rings, reduced motion) | **VERIFIED COMPLETE** | `exam-layout-check.cjs` **21/21 PASS** (0 px horizontal overflow) |
| **Phase 10** | Windows Native (WebView2 Annotation Engine 2.0 + crash recovery in `e2e/native/windows-real-backend.cjs`) | **VERIFIED COMPLETE (CI)** | Executed on hosted `windows-latest` CI runner in Draft PR |
| **Phase 11** | Linux Native (`.deb` bundle + WebKitGTK 4.1 `xvfb-run` smoke launch) | **VERIFIED COMPLETE** | Built & smoke-launched on Ubuntu 24.04 |
| **Phase 12** | Android Exam Experience (`FLAG_KEEP_SCREEN_ON`, `AudioManager` focus, `NetworkCallback`, non-destructive retry, `ExamModeTest.kt`) | **VERIFIED COMPLETE** | `gradle :app:testReleaseUnitTest :app:assembleRelease` BUILD SUCCESSFUL |
| **Phase 13** | Performance Engineering (lazy `LoginBackdrop`, annotation bench 0.46ms/passage, 3m soak 43MB heap / 146 DOM nodes) | **VERIFIED COMPLETE** | Measured benchmark + soak pass |
| **Phase 14** | Visual QA (`before`/`after` 13+13 PNGs) & Functional QA (52/52 real-backend + 7/7 browser E2E) | **VERIFIED COMPLETE** | Zero failures across all automated suites |
| **Phase 15** | Security & Release Validation (`npm audit` 0 vulns, clean prod bridge tree-shake, `validate-release.mjs`, Rust `fmt`/`clippy`/`test`) | **VERIFIED COMPLETE** | All security & release checks green |
| **Phase 16** | Final Documentation, Handoff, Draft PR & Hosted CI Verification | **VERIFIED COMPLETE** | Draft PR opened & hosted CI verified |
