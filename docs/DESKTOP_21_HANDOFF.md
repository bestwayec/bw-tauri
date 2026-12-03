# BESTWAY Desktop 2.1 — Cross-Model Engineering Handoff

## 1. Repository & Branch State
- **Repository**: `https://github.com/bestwayec/bw-tauri`
- **Branch**: `feat/bestway-desktop-2-1-professional-cbt` (branched cleanly from `origin/main` at `d6fb6cdac2f389a3bc205a9797783503f275a148`, PR #42 merged)
- **Version**: `1.0.12` (unchanged across `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `android/app/build.gradle`, `MainActivity.kt`)
- **Checkpoint #1 Commit**: `ef03d08` (Annotation Engine 2.0 core + design tokens + baseline audit + 13 `before` screenshots)

## 2. Modified & Added Files
- **Annotation Engine 2.0**:
  - `src/lib/annotations.ts` (exact UTF-16 range engine, surrogate/ZWJ safety, overlap carving/merging, segment builder, FNV-1a revision re-anchoring, safe legacy v1 migration, account+attempt scoped `localStorage` + `strict`-durability IndexedDB persistence, 100-step history)
  - `src/lib/annotation-dom.ts` (cross-WebView DOM `Range` ↔ canonical offset resolver using `data-anno-off` leaves + `data-anno-ignore` badges, viewport-clamped toolbar placement)
  - `src/components/exam-ui/annotation/useAnnotator.ts` (selection/click/touch `selectionchange` hook, keyboard shortcuts `Alt+H/B/G/P/U/S/N/C`, `Ctrl+Z/Y`, `Esc`)
  - `src/components/exam-ui/annotation/AnnotationUI.tsx` (`AnnotatedRun`, accessible `role="toolbar"`, `NoteEditor`)
  - `src/components/exam-ui/annotation/AnnotatableText.tsx` (static prompt/instruction annotator)
  - `src/components/exam-ui/PassagePane.tsx` (rebuilt on Annotation Engine 2.0)
  - `src/lib/annotations.test.ts` (19 unit tests) & `src/components/exam-ui/PassagePane.dom.test.tsx` (6 jsdom Selection tests)
- **Professional CBT UI, Accessibility & Performance**:
  - `src/styles.css` (structured `--ex-*` design tokens for all 4 contrast themes, annotation mark styling with non-color cues, `prefers-reduced-motion`, `:focus-visible`, coarse-pointer 40px touch targets)
  - `src/components/exam-ui/SubmitConfirmModal.tsx` (theme-safe contrast fix D21-04)
  - `src/components/exam-ui/widgets.tsx` (theme-safe `MatchingWidget` & `EssayWidget`, academic prose typography, progress bar, Grammarly suppression, `strictTimed` OCR hide)
  - `src/components/exam-ui/QuestionGroup.tsx` (static prompt/instruction annotations via `AnnotatableText` + `strictTimed` wiring)
  - `src/components/exam-ui/ListeningEngine.tsx` (WebAudio `playHeadphoneTestTone`, `Audio ready`/`Buffering…` indicator, `VOLUME_EVENT` sync, `devicechange` warning, theme-safe classes)
  - `src/lib/audio-capture.ts` & `src/components/exam-ui/MicCheck.tsx` (`listAudioInputs()`, preferred mic device selection, recorded-mock vs live-examiner clarity banner)
  - `src/components/exam-ui/ExamRunner.tsx` & `src/pages/MockExam.tsx` (memoized `writableIds`, `integrityNote` folded into `.exam-shell`, narrow-screen `Passage + Questions` / `Passage only` / `Questions only` switcher with scroll retention, Help shortcuts)
  - `src/components/exam-ui/MockSectionPicker.tsx` (mode rules strip + optional collapsible CBT Interface & Highlighter Guide)
  - `src/App.tsx` (lazy-loaded `LoginBackdrop` so WebGL/`ogl` never enters authenticated/exam sessions)
- **Cross-Platform & QA**:
  - `android/app/src/main/java/uz/bestwayec/app/MainActivity.kt` (`FLAG_KEEP_SCREEN_ON`, `AudioManager` focus, `ConnectivityManager.NetworkCallback`, non-destructive `shouldReloadOnRetry`)
  - `android/app/src/test/java/uz/bestwayec/app/ExamModeTest.kt` (new JUnit tests)
  - `e2e/real-backend/desktop-acceptance.cjs` (3 new real-interaction Annotation Engine 2.0 checks on IELTS Reading)
  - `e2e/native/windows-real-backend.cjs` (native Windows WebView2 exact-range highlight + `taskkill /F` crash survival check)
  - `tools/audit/capture-desktop21-screenshots.cjs` + `docs/screenshots/desktop21/{before,after}/*.png` (26 screenshots)
  - `docs/DESKTOP_21_{AUDIT,PROGRESS,DESIGN_SYSTEM,ANNOTATION_ARCHITECTURE,TEST_RESULTS,PERFORMANCE_REPORT,PLATFORM_MATRIX,HANDOFF,FINAL_REPORT}.md`

## 3. Architectural Decisions
- **Pure-React `<mark>`/`<span>` rendering over CSS Custom Highlight API**: Guarantees identical behavior across Windows WebView2, Linux WebKitGTK 4.1, and Android WebView without fragile imperative DOM mutations.
- **No silent guessing on legacy v1 phrase migration**: Unique phrases convert to exact ranges; ambiguous/repeated phrases preserve in `doc.unanchored` alongside all user `sticky` notes and `scratch` text.
- **Android Remote WebView Boundary**: Android loads `https://bestwayec.uz/?platform=mobile_app` rather than local `dist/`; native shell improvements (`FLAG_KEEP_SCREEN_ON`, audio focus, non-destructive offline recovery) ship immediately in the APK, while the web Annotation Engine 2.0 touch UX takes effect on Android once deployed to `bestwayec.uz`.

## 4. Exact Verification Commands & Results
- `npm run lint` → PASS
- `npm test` → 71/71 files, 568/568 tests PASS
- `node --test tools/*.test.mjs` → 57/57 PASS
- `cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test --lib` → 46/46 PASS
- `npm run test:e2e` → 7/7 PASS
- `tools/audit/exam-layout-check.cjs` → 21/21 PASS (0 px horizontal overflow)
- `e2e/real-backend/desktop-acceptance.cjs` → **52/52 PASS, 0 FAIL**
- `SOAK_MINUTES=3 npx playwright test --config tools/audit/soak.playwright.config.ts --trace off` → PASS (43.0 MB heap, 146 DOM nodes, 0 unsynced)
- `gradle -p android :app:testReleaseUnitTest :app:assembleRelease --no-daemon` → BUILD SUCCESSFUL
- `VITE_API_URL=https://api.bestwayec.uz/v1 VITE_WEB_URL=https://bestwayec.uz npm run tauri build -- --bundles deb` + `xvfb-run` smoke → PASS (`Bestway App_1.0.12_amd64.deb`, 5.7 MB)
- `npm audit --omit=dev` → 0 vulnerabilities

## 5. Background Processes & Cleanup
All temporary local daemons (Django `8011`, TLS proxy `8443`, Vite preview `1442`) have been stopped cleanly.

## 6. Known Limitations / Follow-Up Items for Next Cycle
1. Full 60-minute soak (`SOAK_MINUTES=60`) can be run overnight if desired (3-minute Desktop 2.1 soak + 60-minute PR #42 baseline both passed).
2. Physical Android device / KVM emulator testing and physical 4 GB RAM school PC hardware testing were not performed inside the cloud VM.
3. Remote web deployment (`bestwayec.uz`) is required for Android WebView users to receive the web-side Annotation Engine 2.0 touch improvements (native Kotlin shell improvements are ready in this PR).
4. Stable release signing (`TAURI_SIGNING_PRIVATE_KEY`) and merge remain gated on maintainer approval (Draft PR only, per policy).
