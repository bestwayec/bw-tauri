# BESTWAY Desktop 2.0 — Progress Ledger

- Starting commit: `88b9bde16f07905271f21b98510acbc9c76a4933` (`main`, PR #41), version `1.0.12`.
- Working branch: `claude/gracious-darwin-fn85k6`. The session's Git policy allows pushing only to this
  branch, so it is used instead of the requested `feat/bestway-desktop-2-production-hardening`.
- Draft PR: https://github.com/bestwayec/bw-tauri/pull/42

| Phase | Status | Notes |
|---|---|---|
| 0 Sync | Done | Local = `origin/main`; no local changes; CI green on `main`; last stable `v1.0.12`; open PRs: none. |
| 1 Source audit | Done | Findings F-01…F-15 in `DESKTOP_2_AUDIT.md`. |
| 2 Backend compatibility | Done (verified) | Verified live against `bestwayec/bestway @ 3d7ad76` + PostgreSQL 16 (49/49 passed); B-04 & B-05 resolved with no backend PR required. |
| 3 Windows installer | Done (CI + native) | Explicit per-user NSIS, embedded WebView2 bootstrapper, upgrade/Unicode/single-instance/uninstall CI, plus 12/12 native WebView2 real-backend acceptance (run `46908333401`). Authenticode: B-01. |
| 4 Auth/session | Done (verified) | Real-backend sign-in, logout, account switching, and Windows Credential Manager crash-recovery verified natively. |
| 5 Exam engine | Done (verified) | Server-ack gated **Saved**, duplicate-submit guards, resume server deadlines, assignment linkage, IELTS/Multilevel/Live PIN verified against real backend. |
| 6 Offline integrity | Done (verified) | F-05 strict durability, F-06 store performance, F-11 essay double-writer; crash recovery verified both in Chromium and installed Windows WebView2. |
| 7 Listening/Writing/Speaking | Verified (synthetic) | Writing, Listening authenticated media stream, and Speaking 30s WAV upload verified against real backend; physical devices remain B-06. |
| 8 Exam mode | Done | F-01 Linux, F-02 macOS, F-03 Windows. |
| 9 Security | Done | F-07 CSP + release gate, F-08 opener scope, F-09 media download, `minisign-verify.mjs`, `VITE_E2E_ACCEPTANCE_BRIDGE` release guard; npm/cargo audit 0. |
| 10 Performance | Done (browser/CI) | IndexedDB benchmark, 60-minute browser soak, Windows CI startup; no physical 4 GB lab hardware (B-06). |
| 11 UI/UX | Done | F-18 responsive exam layout verified 21/21 (`360×640`–`1920×1080`, `0 px` overflow). |
| 12 Cross-platform | Partly | Linux/Windows/Android CI green; macOS/Linux desktop/devices remain B-07/B-08/B-09. |
| 13 Updater/release | Done | F-04; F-13 manifest history; `minisign-verify.mjs` verifies signatures against app pubkey. Version stays `1.0.12` (B-10) until owner release gates pass. |
| 14 Tests/CI | Done | All 6/6 PR #42 checks green (`ci`, `rust`, `android`, `browser`, `windows-x64`, `windows-native-real-backend`). |
| 15 Review | Done | Diff reviewed; see `DESKTOP_2_FINAL_REPORT.md`. |
| 16 PR | Ready for review | PR #42 stays Draft/unmerged for manual review until release gates are signed off. |

## Continuation checkpoint

To reproduce locally (Linux):

```bash
npm ci
```

```bash
npx tsc --noEmit && npx vitest run && npm run build
```

```bash
node --test tools/*.test.mjs
```

```bash
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=<chromium> npx playwright test --trace off
```

```bash
SOAK_MINUTES=60 npx playwright test --config tools/audit/soak.playwright.config.ts --trace off
```

```bash
cd src-tauri && cargo fmt --check && cargo clippy && cargo test
```

Remaining work is listed in `DESKTOP_2_REMAINING_BLOCKERS.md`.
