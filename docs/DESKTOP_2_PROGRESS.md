# BESTWAY Desktop 2.0 — Progress Ledger

- Starting commit: `88b9bde16f07905271f21b98510acbc9c76a4933` (`main`, PR #41), version `1.0.12`.
- Working branch: `claude/gracious-darwin-fn85k6`. The session's Git policy allows pushing only to this
  branch, so it is used instead of the requested `feat/bestway-desktop-2-production-hardening`.
- Draft PR: https://github.com/bestwayec/bw-tauri/pull/42

| Phase | Status | Notes |
|---|---|---|
| 0 Sync | Done | Local = `origin/main`; no local changes; CI green on `main`; last stable `v1.0.12`; open PRs: none. |
| 1 Source audit | Done | Findings F-01…F-15 in `DESKTOP_2_AUDIT.md`. |
| 2 Backend compatibility | Done (static) | 51 desktop call sites compared with Django routes; live API unreachable (B-04). |
| 3 Windows installer | Done (CI) | Explicit per-user NSIS, embedded WebView2 bootstrapper, upgrade/Unicode/single-instance/uninstall CI. Authenticode: B-01. |
| 4 Auth/session | Reviewed | No defect found; existing tests pass on Windows Credential Manager in CI. |
| 5 Exam engine | Reviewed + F-11 | Server-ack gated **Saved**, duplicate-submit guards verified; real-backend matrix blocked. |
| 6 Offline integrity | Done | F-05 strict durability, F-06 store performance, F-11 essay double-writer. |
| 7 Listening/Writing/Speaking | Partly | Writing fixes (F-11); speaking durability (F-05); physical devices blocked. |
| 8 Exam mode | Done | F-01 Linux, F-02 macOS, F-03 Windows. |
| 9 Security | Done | F-07 CSP + release gate, F-08 opener scope, F-09 media download; npm audit 0. |
| 10 Performance | Done (browser/CI) | IndexedDB benchmark, 60-minute browser soak, Windows CI startup; no lab hardware. |
| 11 UI/UX | Minimal | Only the alerts from F-10 and the update toast states; no redesign. |
| 12 Cross-platform | Partly | Linux/Windows/Android CI; macOS/Linux desktop/devices blocked. |
| 13 Updater/release | Done (analysis) | F-04; F-13 manifest history; pipeline already aggregates and verifies. No version bump (B-10). |
| 14 Tests/CI | Done | See `DESKTOP_2_TEST_RESULTS.md`; `cargo fmt --check` added to CI. |
| 15 Review | Done | Diff reviewed; see final report. |
| 16 PR | Draft | PR stays Draft while release gates are open. |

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
