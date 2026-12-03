# BESTWAY Desktop 2.1 — Final Engineering Report

- **Branch**: `feat/bestway-desktop-2-1-professional-cbt`
- **Baseline**: `d6fb6cdac2f389a3bc205a9797783503f275a148` (PR #42 merged)
- **PR Title**: `BESTWAY Desktop 2.1 — Professional CBT Experience, Precision Highlighter and Cross-Platform Exam UX`

## 1. Executive Summary
BestWay Desktop 2.1 upgrades the examination client from the stabilized Desktop 2.0 foundation into a professional, calm, high-contrast computer-based testing (CBT) platform across Windows, Linux, and Android without regressing any backend feature, security control, or acceptance gate.

## 2. Major Engineering Deliverables
1. **Annotation Engine 2.0 (Exact-Range Precision Highlighter)**:
   - Replaced whole-passage phrase matching (`text.indexOf`) with an exact UTF-16 range engine ([`src/lib/annotations.ts`](../src/lib/annotations.ts), [`src/lib/annotation-dom.ts`](../src/lib/annotation-dom.ts), [`src/components/exam-ui/PassagePane.tsx`](../src/components/exam-ui/PassagePane.tsx)).
   - Highlighting one occurrence of a repeated word never highlights other occurrences (verified on IELTS Academic Reading where `"stepwells"` appears 4× and only the 1 selected instance is marked).
   - Supports forward/backward selection, 1-char/partial-word, multi-line/multi-paragraph, emoji/surrogate boundaries, 4 highlight colors (`yellow`, `blue`, `green`, `pink`), underline, strikethrough, editable range notes, single/range/all clear, 100-step undo/redo (`Ctrl+Z`/`Ctrl+Y`), keyboard shortcuts (`Alt+H/B/G/P/U/S/N/C`, `Esc`), touch `selectionchange` + 40px coarse targets, account+attempt scoped `localStorage` + `strict`-durability IndexedDB persistence, safe legacy v1 migration, and static prompt/instruction annotations ([`AnnotatableText.tsx`](../src/components/exam-ui/annotation/AnnotatableText.tsx)).
2. **Professional CBT Visual System & Contrast Fixes**:
   - Defined structured `--ex-*` tokens in [`src/styles.css`](../src/styles.css) across all 4 contrast themes (`standard`, `app`, `dark`, `grey`).
   - Eliminated light-theme readability failures in `SubmitConfirmModal`, `MatchingWidget`, `EssayWidget`, `ListeningEngine`, `MicCheck`, and `ExamRunner` (visually confirmed in `docs/screenshots/desktop21/{before,after}/`).
3. **Reading, Listening, Writing, Speaking & Lobby UX**:
   - **Reading**: Sticky `Passage + Questions` / `Passage only` / `Questions only` switcher on narrow viewports (`< 980px`) with scroll retention + static question prompt annotations.
   - **Listening**: WebAudio `Test sound` headphone chime, `Audio ready` / `Buffering…` indicator, TopBar volume sync, and audio `devicechange` warning.
   - **Writing**: Clean academic prose typography, live word-count progress bar + character stats, Grammarly suppression, and handwriting OCR hidden in strict timed exams.
   - **Speaking**: Microphone input device selector (`listAudioInputs()`), theme-safe processing summary, and explicit copy distinguishing recorded mock Speaking from live human-examiner IELTS Speaking.
   - **Exam Lobby**: Concise strict-timed vs practice rules summary and optional collapsible CBT Interface & Highlighter Guide.
4. **Cross-Platform & Performance**:
   - **Windows**: Extended `e2e/native/windows-real-backend.cjs` to test Annotation Engine 2.0 exact-range highlighting and survival across hard `taskkill /F` crash + restart in real installed NSIS WebView2.
   - **Linux**: Built native `Bestway App_1.0.12_amd64.deb` (5.7 MB, `libwebkit2gtk-4.1-0`) on Ubuntu 24.04 and verified crash-free WebKitGTK launch under `xvfb-run`.
   - **Android**: Upgraded `MainActivity.kt` with `FLAG_KEEP_SCREEN_ON`, `AudioManager` focus, `ConnectivityManager.NetworkCallback`, non-destructive offline retry (`shouldReloadOnRetry`), and JUnit tests (`ExamModeTest.kt`); verified `:app:testReleaseUnitTest` and `:app:assembleRelease`.
   - **Performance**: Lazy-loaded `LoginBackdrop` (WebGL/`ogl` excluded from exam workspace), memoized `writableIds`, benchmarked 6,686-char annotation rendering at **0.46 ms/passage**, and verified stable **43.0 MB** JS heap / **146** DOM nodes / **0** unsynced answers in soak testing.

## 3. Full Documentation Index
- [`docs/DESKTOP_21_AUDIT.md`](./DESKTOP_21_AUDIT.md)
- [`docs/DESKTOP_21_PROGRESS.md`](./DESKTOP_21_PROGRESS.md)
- [`docs/DESKTOP_21_DESIGN_SYSTEM.md`](./DESKTOP_21_DESIGN_SYSTEM.md)
- [`docs/DESKTOP_21_ANNOTATION_ARCHITECTURE.md`](./DESKTOP_21_ANNOTATION_ARCHITECTURE.md)
- [`docs/DESKTOP_21_TEST_RESULTS.md`](./DESKTOP_21_TEST_RESULTS.md)
- [`docs/DESKTOP_21_PERFORMANCE_REPORT.md`](./DESKTOP_21_PERFORMANCE_REPORT.md)
- [`docs/DESKTOP_21_PLATFORM_MATRIX.md`](./DESKTOP_21_PLATFORM_MATRIX.md)
- [`docs/DESKTOP_21_HANDOFF.md`](./DESKTOP_21_HANDOFF.md)
