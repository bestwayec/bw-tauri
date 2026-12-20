# Bestway All Devices 2.0 — Security Audit & Verification Report

- **Branch:** `feat/bestway-all-devices-2-0`
- **Baseline:** `88b9bde16f07905271f21b98510acbc9c76a4933` (includes Stage 06 `#39`, PR #40, PR #41)

---

## 1. Security Controls Verified & Hardened in 2.0

| Control Area | Verification & Hardening Implemented | Evidence |
| --- | --- | --- |
| **Token Persistence (`src-tauri/src/session.rs`)** | Native desktop stores access/refresh tokens strictly in OS credential store (`keyring`) with read-back check and zero plaintext `session.json` fallback (memory-only fallback + UI warning notice if keyring is unavailable). | Verified in `src-tauri/src/session.rs`, `src/lib/session-store.test.ts` (11 pass) |
| **Fail-Closed Role Gate (`src/pages/Login.tsx`, `src/lib/auth.ts`)** | Unified token-exchange, OAuth callback, Telegram SSO, and password sign-in flows to enforce `isAllowedClientRole()` + `normalizeRole()` rather than duplicated string allowlists. Unknown/missing roles are rejected fail-closed. | `src/pages/Login.tsx`, `src/lib/auth.ts`, `tsc --noEmit` |
| **Logout & Multi-Student Account Isolation (`src/App.tsx`, `src/lib/offline-exam.ts`, `src/components/exam-ui/ExamRunner.tsx`)** | Mirrored pending answers store `accountId`. Account switching prevents cross-student answer restoration. Logout probes pending offline exam queues/recordings (`examui.queue.*`, `examui.unaccepted.*`, `hasAnyPendingRecordings()`), warns explicitly before sign-out, preserves account-scoped recovery records, and purges account offline vocabulary packs. | `src/lib/offline-exam.test.ts` (14 pass), `src/lib/durable-recordings.test.ts` (5 pass) |
| **Updater Hijack & Exam Restart Prevention (`src/lib/version.ts`, `src/components/UpdateNotifier.tsx`, `src/App.tsx`)** | Added app-level update install lock (`setUpdateInstallBlocked` / `isUpdateInstallBlocked`) synced to `examActive` and checked before `downloadAndInstall` and again before `proc.relaunch()` to close download-to-relaunch race. Added semver prerelease validation (`compareVersions`, `shouldNotifyUpdate`). HTTPS/loopback URL allowlist enforced on installer fallback and native `probe_download_url`. | `src/lib/version.test.ts` (12 pass), `src/lib/update-flow.test.tsx` (8 pass) |
| **Android WebView Hardening (`MainActivity.kt`)** | Replaced eager startup `CAMERA` request in `requestAudioPermission()` with lazy permission request only when a trusted HTTPS origin requests video capture in `onPermissionRequest`. Enforced `isTrustedOrigin(url)` inside `webView.setDownloadListener` before enqueueing downloads or attaching cookies. Synced `APP_VERSION` with `BuildConfig.VERSION_NAME`. | `tools/android-security.test.mjs` (8 pass), `tools/android-oauth.test.mjs` (8 pass) |
| **Kiosk & Anti-Cheat Hardening (`useLockdown.ts`, `useAntiCheatGuard.ts`)** | Reduced false-positive blur/mouseleave strikes via debounced `!document.hasFocus()` verification (150–180ms) while keeping `visibilitychange:hidden` and blocked shortcut protection immediate. Staff roles (`teacher`, `instructor`, `admin`, `super_admin`) disable kiosk lock cleanly. | `src/hooks/useLockdown.test.ts` (5 pass), `src/hooks/useAntiCheatGuard.test.ts` (13 pass) |
| **Redacted Technician Diagnostics (`DeviceReadinessModal.tsx`)** | Diagnostic JSON report exports runtime version, connectivity latency, storage R/W integrity, viewport dimensions, queue/recording pending booleans, and codec support with zero tokens, cookies, passwords, or PII. | `src/components/DeviceReadinessModal.test.tsx` (5 pass) |

---

## 2. Open Security & Signing Blockers

1. **Windows Authenticode Code Signing:** Workflow configures Tauri minisign updater signing, **not** an Authenticode EV/OV certificate (`certificateThumbprint` unset in `tauri.conf.json`). SmartScreen warnings on clean Windows lab PCs remain expected until a Windows Authenticode certificate is configured.
2. **macOS Apple Developer ID & Notarization:** `tauri.conf.json` sets `"signingIdentity": "-"`. macOS `.dmg`/`.app` bundles are ad-hoc signed only and are **not notarized**. Gatekeeper will block un-notarized distribution downloads until Developer ID certificates and notarization credentials are provisioned.
3. **Android Official Release Keystore Verification:** `v1.0.12` GitHub Release published no `.apk` artifact, so certificate fingerprint continuity against a previously shipped APK cannot be verified locally; release builds depend on GitHub secrets (`ANDROID_KEYSTORE_*`).
4. **Browser Fallback Storage Notice:** When run outside Tauri (plain web browser dev/preview), `src/lib/secure-storage.ts` uses AES-GCM with a locally stored device key (obfuscation only, never used in production Tauri builds).
