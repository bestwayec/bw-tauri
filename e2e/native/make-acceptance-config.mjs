// Writes the Tauri config overlay for the native acceptance build ONLY: the production CSP with the
// CI-only backend origin added to connect-src/media-src, and no updater artifacts. Never used for a release.
//   node e2e/native/make-acceptance-config.mjs <origin> <out.json>
import { readFileSync, writeFileSync } from 'node:fs';
const [origin, out] = process.argv.slice(2);
if (!/^https:\/\/[a-z0-9.-]+\.test$/.test(origin || '')) throw new Error('Acceptance origin must be an https://*.test host');
const base = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const csp = base.app.security.csp.split(';').map((part) => {
  const trimmed = part.trim();
  return /^(connect-src|media-src) /.test(trimmed) ? `${trimmed} ${origin}` : trimmed;
}).join('; ');
const windows = (base.app?.windows ?? []).map((win, idx) =>
  idx === 0 ? { ...win, additionalBrowserArgs: '--remote-debugging-port=9222' } : win,
);
writeFileSync(out, JSON.stringify({ bundle: { createUpdaterArtifacts: false }, app: { windows, security: { csp } } }, null, 2));
console.log(`acceptance overlay written: ${out}`);
