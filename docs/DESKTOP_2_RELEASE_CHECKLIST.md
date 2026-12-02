# BESTWAY Desktop 2.0 — Release Checklist

Mark an item only with evidence (CI run link, device log, screenshot). Do not publish while a **Required** item
is open.

## Source and version
- [ ] Required — PR merged to `main` after review; CI, Browser exam recovery and Windows installer validation green.
- [ ] Required — Version bumped together in `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`,
      `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (e.g. `2.0.0`), tag `v2.0.0` on that commit.
- [ ] Required — `vars.VITE_API_URL` = `https://api.bestwayec.uz/v1` (or CSP updated; `validate-release.mjs` enforces).
- [ ] Required — `vars.DESKTOP_RELEASE_MODE` = `signed_updater`; `TAURI_SIGNING_PRIVATE_KEY` (+ password) present.

## Windows (first priority)
- [ ] Required — Authenticode signing configured with the organisation's existing certificate (B-01), or an
      explicit owner decision to ship unsigned with SmartScreen instructions.
- [ ] Required — Clean Windows 10 22H2 and Windows 11 x64: download → install (no admin prompt) → launch →
      sign in → start and submit an IELTS and a Multilevel attempt.
- [ ] Required — Upgrade from 1.0.12 keeps the signed-in session and settings.
- [ ] Required — Installed app with the network unplugged: starts, shows offline state, resumes queued answers.
- [ ] Recommended — 4 GB RAM / HDD lab PC: cold start time, idle working set (app + WebView2), 60-minute exam.

## Exams and data integrity
- [x] Required — Real-backend run of `e2e/real-backend/*` with synthetic accounts against `bestwayec/bestway @ 3d7ad76` + PostgreSQL 16 (`49/49` passed over HTTPS on production preview build).
- [ ] Required — Speaking: record, interrupt (close app), reopen, upload; teacher sees the take (synthetic 30s WAV upload verified; physical microphone remains B-06).
- [x] Required — Pull the network during typing; reconnect; server holds the final text (verified both in Chromium 49/49 real-backend suite and installed Windows NSIS WebView2 app in run `46908333401`, 12/12 passed).
- [ ] Recommended — Power-cut test during a writing section (F-05).

## Updater
- [ ] Required — Publish job produced one `latest.json` with `windows-x86_64`, `linux-x86_64`, `darwin-x86_64`,
      `darwin-aarch64` and verified signatures (fixes B-02).
- [ ] Required — An installed 1.0.12 Windows client updates to the candidate.
- [ ] Required — Start an exam during an update download: no restart until the exam ends (F-04).

## Other platforms
- [ ] macOS Intel + Apple Silicon install, microphone prompt, Force Quit available (B-07).
- [ ] Linux AppImage and DEB on X11 and Wayland: typing works in a locked exam (F-01), microphone works (B-08).
- [ ] Android signed APK upgrade (B-09).

## Rollback
1. Mark the bad GitHub release as pre-release or draft. `releases/latest` then serves the previous stable
   `latest.json`. Clients on the bad version stay there; clients on older versions stop being offered it.
2. Ship a fix as a higher version (the updater never downgrades). Use a patch bump, e.g. `2.0.1`.
3. For machines that must go back immediately, run the previous installer (`allowDowngrades` is left at the
   Tauri default `true`, so an older NSIS installer can install over a newer one). Student data stays in
   `%APPDATA%\uz.bestwayec.app`.
