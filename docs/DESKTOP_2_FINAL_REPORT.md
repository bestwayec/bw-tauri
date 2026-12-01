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

- Tests: `DESKTOP_2_TEST_RESULTS.md` (532 unit/DOM tests, 52 tool tests, 7 browser E2E, Windows 47 Rust tests,
  all green; hosted CI green on every completed run).
- Performance: `DESKTOP_2_PERFORMANCE_REPORT.md` (browser measurements, hosted Windows CI; no lab hardware).
- Security: `DESKTOP_2_SECURITY_REPORT.md`.
- Matrix: `DESKTOP_2_TEST_MATRIX.md`.

## Readiness

- **Branch ready for manual merge review:** yes, once the final PR checks are green. The PR stays **Draft**
  because release gates are open, not because of a known defect in the change set.
- **Ready for a stable release:** **no.** Open gates: Authenticode signing (B-01), the broken published
  `v1.0.12/latest.json` until a complete release replaces it (B-02), confirmation of the release API origin
  against the new CSP gate (B-03), real-backend IELTS/Multilevel acceptance (B-04), physical Windows hardware and
  microphone validation (B-06), macOS/Linux/Android distribution evidence (B-07…B-09). The version was not
  bumped to 2.0.0 (B-10). See `DESKTOP_2_REMAINING_BLOCKERS.md` and `DESKTOP_2_RELEASE_CHECKLIST.md`.
