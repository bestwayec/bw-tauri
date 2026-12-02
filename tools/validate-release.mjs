import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function requireHttps(env, name, api = false) {
  const value = env[name];
  if (!value) throw new Error(`${name} is required for a desktop release`);
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || host.startsWith('127.') || host === '0.0.0.0' ||
      (api && url.pathname.replace(/\/+$/, '') !== '/v1')) {
    throw new Error(`${name} must be a remote HTTPS URL${api ? ' ending in /v1' : ''} without credentials, query or fragment`);
  }
}

/** Sources listed by one CSP directive (empty when the directive is absent). */
export function cspSources(csp, directive) {
  for (const part of String(csp ?? '').split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name === directive) return sources;
  }
  return [];
}

/**
 * The production CSP names the backend origins explicitly. A release built
 * for an API origin the CSP does not allow would start, then fail every
 * request; refuse to build it instead.
 */
export function assertCspAllowsBackend(csp, apiUrl) {
  const origin = new URL(apiUrl).origin;
  const connect = cspSources(csp, 'connect-src');
  const media = cspSources(csp, 'media-src');
  if (!connect.includes(origin) || !media.includes(origin)) {
    throw new Error(`The production CSP (tauri.conf.json app.security.csp) must allow ${origin} in connect-src and media-src`);
  }
  for (const directive of ['connect-src', 'media-src', 'img-src']) {
    if (cspSources(csp, directive).some((source) => /localhost:|127\.0\.0\.1|^http:\/\/\*|^https:\/\/\*$/.test(source))) {
      throw new Error(`The production CSP must not allow development or wildcard origins in ${directive}`);
    }
  }
}

export function validateRelease(env, versions, options = {}) {
  if (env.VITE_E2E_ACCEPTANCE_BRIDGE) {
    throw new Error('VITE_E2E_ACCEPTANCE_BRIDGE must never be set in a release build');
  }
  requireHttps(env, 'VITE_API_URL', true);
  requireHttps(env, 'VITE_WEB_URL');
  if (options.csp !== undefined) assertCspAllowsBackend(options.csp, env.VITE_API_URL);
  const mode = env.DESKTOP_RELEASE_MODE || 'manual_installer';
  if (!['manual_installer', 'signed_updater'].includes(mode)) {
    throw new Error('DESKTOP_RELEASE_MODE must be manual_installer or signed_updater');
  }
  if (mode === 'signed_updater' && !env.TAURI_SIGNING_PRIVATE_KEY?.trim()) {
    throw new Error('TAURI_SIGNING_PRIVATE_KEY is required for signed updater artifacts');
  }
  const { packageVersion, tauriVersion, cargoVersion } = versions;
  if (!packageVersion || packageVersion !== tauriVersion || packageVersion !== cargoVersion ||
      ![`bestway-app-v${packageVersion}`, `v${packageVersion}`].includes(env.GITHUB_REF_NAME)) {
    throw new Error('Release tag and package, Tauri and Cargo versions must match');
  }
  return {
    mode,
    // Updater JSON is assembled centrally in the publish job across all
    // platforms to prevent the parallel-build race condition on GitHub Releases.
    includeUpdaterJson: false,
    args: mode === 'manual_installer' ? '--config src-tauri/tauri.manual-installer.conf.json' : '',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const tauri = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
  const cargo = readFileSync('src-tauri/Cargo.toml', 'utf8').match(/^version = "([^"]+)"/m)?.[1];
  const release = validateRelease(process.env, {
    packageVersion: pkg.version, tauriVersion: tauri.version, cargoVersion: cargo,
  }, { csp: tauri.app?.security?.csp ?? '' });
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT,
      `mode=${release.mode}\nincludeUpdaterJson=${release.includeUpdaterJson}\nargs=${release.args}\n`);
  }
  console.log(`Desktop release configuration validated (${release.mode})`);
}
