# BESTWAY Desktop 2.0 — Final Engineering Report

- **Start:** `88b9bde16f07905271f21b98510acbc9c76a4933` (`main`), version 1.0.12.
- **Branch:** `claude/gracious-darwin-fn85k6` → draft PR https://github.com/bestwayec/bw-tauri/pull/42
- **Backend reference:** `bestwayec/bestway` @ `3d7ad76` (read-only; not modified).

## Outcome

15 confirmed defects fixed (P0 1, P1 5, P2 8, P3 1), each with a regression test or a reproducible evidence
script. Details: `DESKTOP_2_AUDIT.md`.

| ID | Sev | Fix |
|---|---|---|
| F-05 | P0 | Answers and speaking takes are written with IndexedDB `strict` durability before they count as stored |
| F-01 | P1 | Linux X11: removed the keyboard grab that stopped students typing in a locked exam |
| F-02 | P1 | macOS: Force Quit and log out are no longer disabled during exams |
| F-04 | P1 | Updates never install or restart the app during an exam |
| F-08 | P1 | Opener scope parses again; the manual installer link opens; scope narrowed |
| F-11 | P1 | Essay editor: single autosave owner; acknowledged essays stay synced; clearing an essay works |
| F-03 | P2 | Windows: accessibility chords forwarded, Ctrl+Shift+Esc available, no letter leaks |
| F-06 | P2 | Offline store: one connection, key-range listing, coalesced writes |
| F-07 | P2 | Production CSP limited to BestWay origins + release gate |
| F-09 | P2 | Native video download restricted to BestWay hosts, size-capped, no redirects |
| F-10 | P2 | Teacher results / lab status report missing backend data instead of an empty list |
| F-12 | P2 | Explicit per-user NSIS install, embedded WebView2 bootstrapper, upgrade CI |
| F-16 | P2 | No browser window over an exam after a failed update download |
| F-17 | P2 | `url`, `cookie`, `rustix` advisories patched |
| F-14 | P3 | `cargo fmt` clean and enforced in CI |

## Evidence

- Tests: `DESKTOP_2_TEST_RESULTS.md` (532+ Vitest unit/DOM tests, 57 tool tests including `minisign-verify` and release CSP/bridge gates, 7 mock browser E2E, **49/49 real-backend acceptance** on production preview build over HTTPS + PostgreSQL 16, **21/21 F-18 responsive layout checks**, **12/12 native Windows installed-app acceptance** in run `46908333401`, Linux 46 Rust tests, Windows 47 Rust tests, Android release unit tests — all 6/6 PR #42 CI checks green).
- Performance: `DESKTOP_2_PERFORMANCE_REPORT.md` (browser measurements, 60-minute soak, hosted Windows CI; no lab hardware).
- Security: `DESKTOP_2_SECURITY_REPORT.md` (`npm audit --omit=dev` 0 vulnerabilities; `cargo audit` 0 vulnerabilities; production CSP & minisign verification enforced).
- Matrix: `DESKTOP_2_TEST_MATRIX.md`.

## Readiness

- **Branch ready for manual merge review:** **yes** — all 6/6 PR #42 checks (`ci`, `rust`, `android`, `browser`, `windows-x64`, `windows-native-real-backend`) are green, B-04 (real-backend acceptance) and B-05 (backend route compatibility) are resolved with zero backend changes required.
- **Ready for a stable `v2.0.0` release:** **not until external owner gates are signed off.** Remaining genuine blockers are external credentials/hardware: Authenticode signing (B-01), replacing published `v1.0.12/latest.json` via the next full release (B-02), confirming `vars.VITE_API_URL` in GitHub Actions against the CSP gate (B-03), physical 4 GB Windows hardware/mic validation (B-06), macOS/Linux/Android distribution signing & hardware evidence (B-07…B-09). Source version remains at `1.0.12` (B-10) until those gates are approved. See `DESKTOP_2_REMAINING_BLOCKERS.md` and `DESKTOP_2_RELEASE_CHECKLIST.md`.
