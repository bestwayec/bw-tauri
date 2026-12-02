# BESTWAY Desktop 2.0 — Security Report

Scope: defensive review of the Tauri desktop client (`src/`, `src-tauri/`), its capabilities and release
tooling, plus a configuration review of the Android WebView wrapper. No backend changes.

## Changes

| ID | Area | Before | After | Evidence |
|---|---|---|---|---|
| F-07 | CSP | `connect-src`/`media-src` allowed `https://*` and `localhost` in production | BestWay API/site origins only; dev origins in `devCsp` | `tools/validate-release.test.mjs` |
| F-07 | Release gate | none | release refused if `VITE_API_URL` origin is not in the production CSP, or the CSP contains dev/wildcard origins | `assertCspAllowsBackend` tests |
| F-08 | Opener scope | invalid pattern made the whole scope unusable; intended scope was any `https://` URL | valid patterns: BestWay site/API, `github.com/bestwayec/bw-tauri/releases/**`, loopback | `browser::tests::opener_capability_url_patterns_parse_and_stay_narrow` |
| F-08 | `open_system_browser` | BestWay hosts + loopback | adds `www.bestwayec.uz` and the exact releases path | `browser::tests` |
| F-09 | `download_offline_video` | any HTTPS URL, redirects followed, no size cap | BestWay media hosts (+ configured API host), no redirects, 4 GiB cap | `encryption::tests` |
| F-02/F-03 | Exam lockdown | blocked macOS Force Quit/log out; Windows blocked accessibility chords and Task Manager | emergency and accessibility paths kept; hook still records no keys | `lockdown::tests` |
| F-01 | Linux | system-wide keyboard grab | removed | `tools/audit/x11-keyboard-grab-repro.py` |

## Reviewed without change

- **IPC surface.** All app commands are registered in `lib.rs`. Session commands never return the refresh
  token to the webview (`SessionSnapshot`). `auth_refresh`/`auth_logout` validate the destination against the
  configured backend before sending a token (`session::auth_endpoint_for`, tested). `probe_download_url` is
  limited to HTTPS release hosts. `get_offline_device_fingerprint` returns a hostname-derived identifier (low
  sensitivity; no UI caller). No shell, filesystem or arbitrary-path command is exposed.
- **Path validation.** `offline_media::video_filename` and `media_path` canonicalize and confine to the
  offline video directory (tested).
- **Authentication storage.** OS credential store only, verified by read-back; memory-only fallback; legacy
  plaintext `session.json` migrated and deleted. Browser builds use AES-GCM encrypted storage.
- **TLS.** No code disables certificate verification. `reqwest` uses rustls; auth and media clients do not
  follow redirects.
- **Updater.** Signed with minisign; public key in `tauri.conf.json`; endpoint is the GitHub `latest.json`.
  The publish job verifies every signature and every required platform before making a release public.
- **Deep links.** Only the app schemes are forwarded from second-instance argv (`is_callback_arg`, tested);
  OAuth state/PKCE handling is covered by `oauth-parity.test.ts` and `oauth-deeplink.test.ts`.
- **Logging.** Tokens are not logged (`session.rs` comments and tests; keyring errors carry no secret).
- **Android wrapper** (`android/`): `allowBackup=false`, `usesCleartextTraffic=false`, file and content access
  disabled in the WebView, permission requests limited to approved HTTPS origins, covered by
  `tools/android-security.test.mjs`. One exported activity (launcher + app schemes). Third-party cookies are
  accepted for the site WebView (unchanged; site-login dependency).

## Dependency audits

| Tool | Result |
|---|---|
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm audit` | 0 vulnerabilities |
| `cargo audit` | see `docs/DESKTOP_2_TEST_RESULTS.md` |

## Residual risks

- `img-src` still allows any HTTPS image (teacher-authored content may reference external images). An image URL
  can carry data out; restricting it needs a decision on external images.
- `style-src 'unsafe-inline'` remains for React style attributes and motion (documented in `vite.config.ts`).
- Windows Authenticode signing is not configured: SmartScreen will warn on first download (see blockers).
- `process:allow-restart` and the updater are available to the webview by design.
