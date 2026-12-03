# BESTWAY Desktop 2.1 — Progress Ledger

- **Baseline branch & commit:** `main` @ `d6fb6cdac2f389a3bc205a9797783503f275a148` (PR #42 merged `2026-12-02T15:30:25Z`), version `1.0.12`.
- **Working branch:** `feat/bestway-desktop-2-1-professional-cbt`
- **Backend reference:** `bestwayec/bestway` @ `3d7ad76` (read-only local clone with PostgreSQL 16 + Prisma + Django).

## Phase Tracker

| Phase | Title | Status | Checkpoint / Notes |
|---|---|---|---|
| 0 | Start from Latest Merged Baseline | Done | Synced `origin/main` (`d6fb6cd`), created `feat/bestway-desktop-2-1-professional-cbt`; baseline `tsc`, Vitest (69 files / 533 tests), and tool tests (57/57) green; audited exam UI, `PassagePane`, `ExamRunner`, `widgets`, `styles.css`, and Android `MainActivity.kt`. |
| 1 | Product Design & Visual System | In Progress | Capturing baseline `before` screenshots across all 9 exam screens; implementing reusable semantic tokens for dashboard & 4 contrast themes (`app`, `standard`, `dark`, `grey`). |
| 2 | Annotation Engine 2.0 | Pending | Range-based deterministic character-offset engine (`src/lib/annotations.ts`), 4 highlight colors, underline, strikethrough, editable range-linked notes, undo/redo, durable strict-IndexedDB + account/attempt isolation, legacy phrase migration, and static prompt/instruction support. |
| 3 | Unified Exam Shell | Pending | Cohesive header/workspace/footer across IELTS CDI & Multilevel DTM, truthful multi-tier save status (`Saved`, `Saved on device · syncing…`, `Offline — saved on device`), zero layout shift, memoized runner state. |
| 4 | Reading Experience | Pending | Split/narrow tabbed Passage-Questions view with preserved scroll & split ratio, static question stem annotations, keyboard-accessible controls across all 12+ question types. |
| 5 | Listening Experience | Pending | Pre-exam headphone test tone, buffering/network status, audio output device-change handling, strict vs practice separation, theme-safe styling. |
| 6 | Writing Experience | Pending | Clean academic prose typography, Task 1/Task 2 prompt + editor split, strict-mode grammar/spellcheck suppression, zero-interference caret/IME/undo, live word progress. |
| 7 | Speaking Experience | Pending | Clear mock-vs-examiner notice, microphone input selector (`enumerateDevices`), readiness meter, waveform, prep/recording timers, durable upload progress & retry. |
| 8 | Exam Lobby & Exam Journey | Pending | Candidate/exam summary, readiness & audio check, verified timed vs practice rules, collapsible optional CBT interface tutorial, clear submission receipt. |
| 9 | Accessibility & Responsive Design | Pending | Verify 7 viewports (`360x640`..`1920x1080`), narrow Reading Passage/Questions tabs, keyboard navigation, WCAG 2.2 AA contrast & non-color state cues. |
| 10 | Windows Professional Experience | Pending | Extend `e2e/native/windows-real-backend.cjs` to test Annotation Engine 2.0 & exam navigation on installed NSIS WebView2 app in CI. |
| 11 | Linux Professional Experience | Pending | Build Linux `.deb` / binary on Ubuntu 24.04 with WebKitGTK 4.1; run native Xvfb + WebKitGTK smoke validation. |
| 12 | Android Exam Experience | Pending | Enhance `MainActivity.kt` (`FLAG_KEEP_SCREEN_ON` in exam mode, `AudioManager` focus, non-destructive network reconnect handling); run `:app:testReleaseUnitTest` & `:app:assembleRelease`. |
| 13 | Performance Engineering | Pending | Measure baseline vs 2.1 annotation rendering, bundle chunks (confirm zero Three.js / `ClickSpark` in exam workspace), IndexedDB throughput, and 60-minute soak (`SOAK_MINUTES=60`). |
| 14 | Visual QA & Real Functional QA | Pending | Capture `after` screenshots (all 9 screens + themes + mobile), extend `e2e/real-backend/desktop-acceptance.cjs` with real user-driven annotation E2E, run against production build + real Django/PostgreSQL. |
| 15 | Release & Security Review | Pending | Verify CSP, Tauri capabilities, account & annotation isolation, tree-shaken acceptance bridge, `npm audit`, `cargo audit`, `validate-release.mjs`. |
| 16 | Final Delivery | Pending | Complete `docs/DESKTOP_21_*.md` suite, push branch, open Draft PR against `main`, verify all hosted GitHub Actions green, deliver final Uzbek report. |
