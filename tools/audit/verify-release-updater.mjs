// Verifies a published release's updater artifacts with the release tooling:
//   node tools/audit/verify-release-updater.mjs <tag> <dir-with-downloaded-assets> [published-latest.json]
// 1. every updater bundle's .sig verifies (minisign) against plugins.updater.pubkey,
// 2. buildUpdaterManifest assembles a complete manifest from those assets,
// 3. verifyUpdaterManifest accepts it and, if given, judges the manifest that was actually published.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { buildUpdaterManifest, verifyUpdaterManifest, UPDATER_PLATFORMS } from '../updater-manifest.mjs';
import { verifyMinisign } from '../minisign-verify.mjs';

const [tag, dir, published] = process.argv.slice(2);
const version = tag.replace(/^v|^bestway-app-v/, '');
const pubkey = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).plugins.updater.pubkey;
const assets = readdirSync(dir).map((name, id) => ({ id, name, state: 'uploaded', size: statSync(path.join(dir, name)).size }));
const report = { tag, signatures: {}, candidate: null, published: null };
let failed = false;
for (const { platform, bundle } of UPDATER_PLATFORMS) {
  const file = assets.find((a) => bundle.test(a.name) && !a.name.endsWith('.sig'));
  if (!file) { report.signatures[platform] = 'bundle missing'; failed = true; continue; }
  const result = verifyMinisign(readFileSync(path.join(dir, file.name)), readFileSync(path.join(dir, `${file.name}.sig`), 'utf8'), pubkey);
  report.signatures[platform] = result.ok ? `verified (${file.name})` : `FAILED: ${result.reason}`;
  if (!result.ok) failed = true;
}
const manifest = await buildUpdaterManifest({ version, tag, repository: 'bestwayec/bw-tauri', assets,
  readSignature: (a) => readFileSync(path.join(dir, a.name), 'utf8') });
verifyUpdaterManifest(manifest, version);
report.candidate = { version: manifest.version, platforms: Object.keys(manifest.platforms) };
if (published) {
  try { verifyUpdaterManifest(JSON.parse(readFileSync(published, 'utf8')), version); report.published = 'accepted'; }
  catch (e) { report.published = `REJECTED: ${e.message}`; }
}
console.log(JSON.stringify(report, null, 1));
process.exitCode = failed ? 1 : 0;
