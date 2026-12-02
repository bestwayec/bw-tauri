# BESTWAY Desktop 2.0 — Remaining Blockers

Everything here needs a credential, a device, a backend change or an owner decision that was not available in
the engineering session (cloud Linux container + GitHub-hosted runners).

| # | Blocker | Why it blocks | Needed from | Evidence |
|---|---|---|---|---|
| B-01 | **Windows Authenticode signing** is not configured (`bundle.windows.certificateThumbprint`/`signCommand` unset). | SmartScreen warns "Windows protected your PC" on download; schools may block unsigned installers. Distinct from Tauri updater signing (minisign, configured). | Owner: an existing code-signing certificate (OV/EV) or signing service. No replacement identity was generated. | `src-tauri/tauri.conf.json` |
| B-02 | **Published `v1.0.12/latest.json` lists only macOS Intel.** | Windows, Linux and Apple Silicon 1.0.x installs get no auto-update until a new release publishes a complete manifest. | Release owner: publish the next release through `release-desktop.yml` (it verifies all platforms and signatures). | F-13 in the audit |
| B-03 | **Release API origin must be in the production CSP.** | `validate-release.mjs` now refuses a release whose `vars.VITE_API_URL` origin the CSP does not allow. The variable could not be read from this session (Actions variables API refused). | Release owner: confirm `VITE_API_URL=https://api.bestwayec.uz/v1`, or add the real origin to `app.security.csp` (`connect-src` and `media-src`). | `tools/validate-release.mjs` |
| B-04 | ~~Real-backend acceptance.~~ **Resolved** | Verified locally against `bestwayec/bestway @ 3d7ad76` + PostgreSQL 16 over HTTPS (`e2e/real-backend/desktop-acceptance.cjs`: **49/49 passed**) and natively on Windows (`windows-native-acceptance.yml` run `46908333401`: **12/12 passed** on installed NSIS WebView2 app). | — | `docs/DESKTOP_2_TEST_RESULTS.md` |
| B-05 | ~~Backend routes missing (`teacher/results`, `admin/labs`, `admin/broadcast`, `exam-desktop/heartbeat`).~~ **Resolved** | Desktop switched to existing role-checked Django endpoints (`GET /mock/attempts`, `GET /mock/live-rooms`, `POST /notifications/broadcast`) and unused heartbeat client removed; verified in real-backend acceptance (`routes` 9/9 passed). No backend PR needed. | — | Commits `77b1a09`, `6ce555a` |
| B-06 | **Physical hardware validation.** | Not available: 4 GB Windows 10 PC with HDD, real microphones/headphones, multi-monitor, power-cut test, physical keyboard test of forwarded Windows accessibility chords. | QA lab. | Test matrix |
| B-07 | **macOS**: Developer ID signing and notarization; install/launch on Intel and Apple Silicon; Force Quit behaviour (F-02). | Release workflow uses ad-hoc signing; no macOS hardware in this session. | Apple Developer account + macOS runner/device. | `release-desktop.yml` |
| B-08 | **Linux packages**: AppImage/DEB install-and-launch on a desktop distribution, PipeWire/PulseAudio microphone. | Only built and inspected in the release workflow; not installed on a desktop. | QA on Ubuntu/Mint (X11 and Wayland). | — |
| B-09 | **Android** signing secrets and signed-APK upgrade acceptance (pre-existing, `docs/ANDROID_SECURITY_GATE.md`). | Cannot verify secrets or upgrade from this session. | Release owner + device/emulator with the prior signed APK. | — |
| B-10 | **Version 2.0.0 not cut.** | Gates B-01…B-03 and B-06…B-09 remain open; source stays at `1.0.12`. Bump the five version files together when the owner signs off on the remaining release gates. | Release owner. | Release checklist |

No iOS build exists in this repository; iOS is not advertised as supported.
