// Native Windows acceptance: the INSTALLED Bestway App (NSIS build, WebView2) against a real BestWay Django
// backend on the same runner. Run by .github/workflows/windows-native-acceptance.yml; not part of the mock suite.
//
// The app is started with WebView2's remote-debugging port so Playwright can drive the real WebView2 window
// (no browser substitute). The backend is reached at https://bestway-native.test through a local TLS proxy
// whose throwaway certificate is trusted only on the CI runner. Persistence is checked in PostgreSQL.
//
//   node e2e/native/windows-real-backend.cjs <app.exe> <report.json>
// env: PSQL (psql.exe), DATABASE_URL, PROXY_CMD (command that starts the TLS proxy), SHOTS (screenshot dir)
const { chromium } = require('@playwright/test');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const [exe, reportPath] = process.argv.slice(2);
const SHOTS = process.env.SHOTS || 'native-shots';
const ORIGIN = 'https://bestway-native.test';
const PW = 'LocalDev-2026!';
let STUDENT = ''; // registered through the real /auth/register at start
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, evidence) => {
  results.push({ name, ok: Boolean(ok), evidence });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${evidence === undefined ? '' : ' :: ' + JSON.stringify(evidence).slice(0, 300)}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function db(sql) {
  const out = execFileSync(process.env.PSQL || 'psql', [process.env.DATABASE_URL, '-At', '-F', '\t', '-c', sql], { encoding: 'utf8' }).trim();
  return out ? out.split(/\r?\n/).map((l) => l.split('\t')) : [];
}
const q = (v) => `'${String(v).replace(/'/g, "''")}'`;

let proxy = null;
function startProxy() { proxy = spawn(process.env.PROXY_CMD, { shell: true, stdio: 'inherit' }); }
function stopProxy() { if (proxy) { try { execFileSync('taskkill', ['/PID', String(proxy.pid), '/T', '/F']); } catch { /* gone */ } proxy = null; } }

let app = null;
const consoleErrors = [];
async function launchApp(port = 9222) {
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` };
  app = spawn(exe, [], { env, detached: false, stdio: 'ignore' });
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) break;
    } catch { /* not yet */ }
    await sleep(500);
  }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  let page = null;
  for (let i = 0; i < 60 && !page; i++) {
    page = browser.contexts().flatMap((c) => c.pages()).find((p) => /tauri\.localhost/.test(p.url())) ?? null;
    if (!page) await sleep(500);
  }
  if (!page) throw new Error('Bestway App WebView2 page not found over CDP');
  page.setDefaultTimeout(30_000);
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(`console.error: ${msg.text()}`); });
  return { browser, page };
}
function killApp() {
  // A hard kill (no graceful shutdown) is the crash scenario.
  if (app) { try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F']); } catch { /* gone */ } app = null; }
}
async function waitForTlsFront(label = 'initial') {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${ORIGIN}/v1/desktop-version`);
      if (res.ok) return res;
      if (i === 39) throw new Error(`TLS front (${label}) returned HTTP ${res.status}`);
    } catch (error) {
      if (i === 39) throw new Error(`TLS front (${label}) not reachable: ${error.cause?.code ?? ''} ${error.cause?.message ?? error.message}`);
    }
    await sleep(500);
  }
  throw new Error(`TLS front (${label}) timed out`);
}
async function signIn(page, phone) {
  await page.getByRole('button', { name: 'Sign in manually' }).click();
  await page.getByRole('textbox', { name: 'Phone number' }).fill(phone);
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: /^Exams/ }).first().waitFor({ timeout: 30_000 });
}
async function skipCamera(page) {
  const b = page.getByRole('button', { name: 'Continue without camera' });
  if (await b.waitFor({ timeout: 10_000 }).then(() => true, () => false)) await b.click();
}
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => undefined);

(async () => {
  let page; let browser;
  try {
    // Verify local Django on 127.0.0.1:8011 directly before starting the TLS proxy so failures are unambiguous.
    const direct = await fetch('http://127.0.0.1:8011/v1/desktop-version').catch((error) => {
      throw new Error(`Django backend on 127.0.0.1:8011 not reachable: ${error.cause?.code ?? ''} ${error.cause?.message ?? error.message}`);
    });
    check('local Django backend is reachable on 127.0.0.1:8011', direct.ok, { status: direct.status });

    startProxy();
    // Wait until the TLS front answers (Python start-up on a cold runner can take a few seconds).
    const ready = await waitForTlsFront('initial');
    check('the backend answers over HTTPS at the CI-only origin', ready?.ok, { status: ready?.status });
    STUDENT = '+99897' + String(Date.now()).slice(-7);
    const reg = await fetch(`${ORIGIN}/v1/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Native Acceptance Student', phone: STUDENT, password: PW, role: 'student' }) });
    check('backend registers a synthetic student over HTTPS', reg.status === 201, { status: reg.status });
    db(`update "StudentProfile" set "activeProgram"='MULTILEVEL' where "userId"=(select id from "User" where phone=${q(STUDENT)})`);
    ({ browser, page } = await launchApp());
    await shot(page, '01-launch');
    check('installed app starts and its WebView2 window loads', /tauri\.localhost/.test(page.url()), { url: page.url() });

    await signIn(page, STUDENT);
    const apiCalls = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\/v1\//.test(n)));
    check('the build talks only to its configured HTTPS API origin', apiCalls.length > 0 && apiCalls.every((n) => n.startsWith('https://bestway-native.test/v1/')), { sample: apiCalls.slice(0, 3) });
    const studentId = db(`select id from "User" where phone=${q(STUDENT)}`).flat()[0];
    check('real sign-in through the backend', Boolean(studentId), { studentId });
    await shot(page, '02-signed-in');

    // Writing autosave in the native WebView2.
    db(`update "MockAttempt" set status='completed' where "studentId"=${q(studentId)} and status='in_progress'`);
    await page.getByRole('button', { name: /^Exams/ }).first().click();
    await page.locator("xpath=//*[contains(normalize-space(text()),'Writing & Speaking Mastery')]/ancestor::*[.//button[normalize-space()='Start →']][1]//button[normalize-space()='Start →']").first().click();
    await page.getByRole('button', { name: /Writing Only/ }).click();
    await skipCamera(page);
    let editor = page.getByRole('textbox', { name: /Answer for question/ }).first();
    await editor.waitFor();
    const stamp = Date.now().toString(36);
    const first = `Native ${stamp}: Public transport reduces traffic and pollution in large cities.`;
    await editor.pressSequentially(first, { delay: 10 });
    await page.getByText('Saved', { exact: true }).first().waitFor({ timeout: 30_000 });
    const attempt = db(`select id from "MockAttempt" where "studentId"=${q(studentId)} and status='in_progress' order by "startedAt" desc limit 1`).flat()[0];
    const saved = db(`select response from "MockAnswer" where "attemptId"=${q(attempt)} and response like ${q(`Native ${stamp}%`)}`).flat()[0];
    check('native autosave reaches PostgreSQL', saved?.trimEnd() === first.trimEnd(), { attempt });

    // Annotation Engine 2.0 check in native Windows WebView2: select exact range in passage,
    // apply Yellow highlight, verify only 1 <mark> is created (no whole-passage phrase duplication).
    const annotatedWord = await page.evaluate(() => {
      const root = document.querySelector('[data-annotatable-root="true"]');
      if (!root) return null;
      const leaf = Array.from(root.querySelectorAll('[data-anno-off]')).find((el) => (el.textContent || '').trim().length >= 8);
      if (!leaf || !leaf.firstChild) return null;
      const text = leaf.textContent || '';
      const match = /\b[A-Za-z]{4,}\b/.exec(text);
      if (!match) return null;
      const range = document.createRange();
      range.setStart(leaf.firstChild, match.index);
      range.setEnd(leaf.firstChild, match.index + match[0].length);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      root.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      return match[0];
    });
    let nativeHighlightApplied = false;
    if (annotatedWord) {
      const yellowBtn = page.getByRole('button', { name: 'Highlight Yellow' }).first();
      if (await yellowBtn.waitFor({ timeout: 5_000 }).then(() => true, () => false)) {
        await yellowBtn.click();
        await sleep(300);
        const markTexts = await page.locator('[data-annotatable-root="true"] mark.exam-mark-yellow').allTextContents();
        nativeHighlightApplied = markTexts.length === 1 && markTexts[0] === annotatedWord;
        check('native WebView2 exact-range highlight marks only the selected span', nativeHighlightApplied, {
          annotatedWord,
          markCount: markTexts.length,
        });
      } else {
        check('native WebView2 annotation toolbar opens on selection', false, { annotatedWord });
      }
    }
    await shot(page, '03-saved');

    // Network failure, then a hard crash of the app while answers are unsynchronized.
    stopProxy();
    const second = ' Offline text written while the server was unreachable.';
    await editor.pressSequentially(second, { delay: 10 });
    await sleep(4000);
    const indicator = await page.locator('text=/Offline|Retry saving|Saving/').first().innerText().catch(() => '');
    check('offline edit is not shown as saved', indicator !== 'Saved', { indicator });
    await shot(page, '04-offline');
    await browser.close().catch(() => undefined);
    killApp();
    await sleep(1500);
    startProxy();
    await waitForTlsFront('reconnect');

    // Restart: the session persists (Windows Credential Manager) and the attempt resumes.
    ({ browser, page } = await launchApp(9222));
    const resume = page.getByRole('button', { name: /Resume|Davom/i }).first();
    const resumed = await resume.waitFor({ timeout: 40_000 }).then(() => true, () => false);
    await shot(page, '05-after-restart');
    check('after a crash and restart the session is restored and the attempt is offered for resume', resumed);
    if (resumed) {
      await resume.click();
      await skipCamera(page);
      editor = page.getByRole('textbox', { name: /Answer for question/ }).first();
      await editor.waitFor();
      const restored = await editor.inputValue();
      check('the offline text is restored from local storage', restored.trimEnd() === (first + second).trimEnd(), { len: restored.length });
      if (nativeHighlightApplied && annotatedWord) {
        const restoredMarks = await page.locator('[data-annotatable-root="true"] mark.exam-mark-yellow').allTextContents();
        check('native WebView2 exact-range highlight survives hard crash and restart', restoredMarks.length === 1 && restoredMarks[0] === annotatedWord, {
          restoredMarks,
        });
      }
      await page.getByText('Saved', { exact: true }).first().waitFor({ timeout: 40_000 }).catch(() => undefined);
      await sleep(1500);
      const final = db(`select response from "MockAnswer" where "attemptId"=${q(attempt)} and response like ${q(`Native ${stamp}%`)}`).flat()[0];
      check('after reconnect the server holds the full text', final?.trimEnd() === (first + second).trimEnd(), { len: final?.length });
      await shot(page, '06-restored');
      await page.getByRole('button', { name: /Review & Submit/ }).click();
      await page.getByRole('dialog').getByRole('button', { name: /Submit|Topshirish/ }).last().click();
      await sleep(5000);
      const status = db(`select status from "MockAttempt" where id=${q(attempt)}`).flat()[0];
      check('submission recorded by the server', status && status !== 'in_progress', { status });
      await shot(page, '07-submitted');
    }
  } catch (error) {
    check('native run completed', false, {
      error: String(error?.message || error).split('\n')[0],
      cause: error?.cause ? `${error.cause.code ?? ''} ${error.cause.message ?? ''}` : undefined,
      consoleErrors: consoleErrors.slice(-10),
    });
    if (page) await shot(page, 'zz-failure');
  } finally {
    await browser?.close().catch(() => undefined);
    killApp();
    stopProxy();
    const summary = { passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length };
    fs.writeFileSync(reportPath, JSON.stringify({ when: new Date().toISOString(), exe, summary, results }, null, 1));
    console.log('SUMMARY', JSON.stringify(summary));
    process.exitCode = summary.failed ? 1 : 0;
  }
})();
