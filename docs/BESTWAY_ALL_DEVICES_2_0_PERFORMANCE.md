# Bestway All Devices 2.0 — Performance & Windows 4 GB Benchmark Report

- **Target Priority Platform:** Windows x64 (4 GB RAM Classroom Lab PCs)
- **Measured Host Machine:** `Windows_NT 10.0.19044 (x64)`, `Intel(R) Core(TM) i3-10110U CPU @ 2.10GHz (4 logical processors)`, `Total 3930 MB` RAM (`489 MB` free during Node benchmark run)

---

## 1. Frontend Build & Chunk Isolation (`vite build` + `tools/measure-windows-perf.mjs`)

- **Build Tooling Optimization:** Added `.ts` extension to `./src/lib/api-origin.ts` in `vite.config.ts`, eliminating Vite 8 native config loader warnings (`783 modules transformed`, built in `4.93s`, zero TypeScript errors).
- **Code-Splitting Footprint (`dist/assets`):**
  - `main` bundle (`main-DUV2Vw68.js`): `221.71 kB` (`gzip: 70.37 kB`)
  - `vendor-react` (`vendor-react-Bm7eS150.js`): `194.55 kB` (`gzip: 60.62 kB`)
  - `vendor-tauri` (`vendor-tauri-CApt8M5g.js`): `21.93 kB` (`gzip: 6.00 kB`)
  - `vendor-query` (`vendor-query-C6F1toEo.js`): `41.13 kB` (`gzip: 12.48 kB`)
  - `ExamRunner` (`ExamRunner-CrN9X4FW.js`): `129.90 kB` (`gzip: 39.58 kB` / `126.86 KiB`)
  - `vendor-three` (lazy splash isolated): `923.95 kB` (`gzip: 249.62 kB` / `902.30 KiB`) — **excluded from exam runtime path**
  - `BootSplash` (`BootSplash-zD6yaLN8.js`): `1.61 kB` (`gzip: 0.75 kB` / `1.58 KiB`)
  - `Main` entry (`index-DwtY1ojR.js`): `3.30 kB` (`gzip: 1.59 kB` / `3.23 KiB`)
  - `main-Bt-tz3ug.css`: `143.12 kB` (`gzip: 23.23 kB`)

---

## 2. Measured Script & Storage Latencies (`tools/measure-windows-perf.mjs`)

- **ESM Chunk Evaluation (`exam-types-DSAIXCLl.js`):**
  - Cold evaluation: `74.871 ms`
  - Warm evaluation: `0.068 ms`
- **Synthetic IndexedDB Write Latency (`fake-indexeddb`, 100 sequential writes):**
  - `p50`: `0.096 ms`
  - `p95`: `0.376 ms`
  - `p99`: `2.554 ms`

---

## 3. Lifecycle & Resource-Leak Improvements

1. **Listening Audio Resource Cleanup:** `ListeningEngine.tsx` and `MultilevelListening` (`multilevel-media.tsx`) pause, clear `src`, call `.load()`, and release the exclusive audio lock on unmount/track change, preventing detached `<audio>` decoders from lingering on low-RAM machines.
2. **Timer & Blur Resync Overhead:** `ExamRunner.tsx` recalculates remaining exam duration from monotonic server offset upon `visibilitychange`/`focus` rather than spinning tight high-frequency intervals.
3. **Kiosk Event Debouncing:** `useLockdown.ts` and `useAntiCheatGuard.ts` debounce blur confirmation (150–180ms) and removed cursor-edge `mouseleave` violation storms.

---

## 4. Explicitly Unverified Measurements (Not Fabricated)

Because full local Rust compilation on the 3,930 MB host swapped heavily without producing a packaged `.exe` NSIS install locally (`makensis` is also absent on this host):

| Metric | Status | Note |
| --- | --- | --- |
| Live Tauri Host + Child WebView2 Working Set (`tools/measure-windows-app.ps1`) | **UNVERIFIED** | Run `tools/measure-windows-app.ps1` against an installed Windows build (`windows-validation.yml` CI verifies NSIS install + launch + WebView2 process attachment). |
| Real Writing Editor Keystroke Latency | **UNVERIFIED** | Requires physical display/input profiling on target classroom hardware. |
| 60-Minute Continuous Exam Memory Growth (Soak) | **UNVERIFIED** | Requires end-to-end 60-minute physical desktop exam execution. |
