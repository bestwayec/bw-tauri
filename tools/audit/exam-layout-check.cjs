// Exam runner layout check at the required viewports, against a running desktop dev server + backend.
//   APP_URL=http://127.0.0.1:1441 API_URL=http://127.0.0.1:8011/v1 OUT=dir LABEL=before|after \
//   NODE_PATH=$(npm root -g) node tools/audit/exam-layout-check.cjs
// For each viewport it records whether the timer, Review & Submit, part navigation and the first answer
// field are on screen, and how many pixels of answer field are visible without scrolling the page.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const APP = process.env.APP_URL || 'http://127.0.0.1:1441';
const API = process.env.API_URL || 'http://127.0.0.1:8011/v1';
const OUT = process.env.OUT || 'layout';
const LABEL = process.env.LABEL || 'run';
const SIZES = [[360, 640], [390, 844], [768, 1024], [1024, 768], [1280, 720], [1366, 768], [1920, 1080]];
fs.mkdirSync(OUT, { recursive: true });

async function register() {
  const phone = '+99896' + String(Date.now()).slice(-7);
  const r = await fetch(API + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Layout Student', phone, password: 'LocalDev-2026!', role: 'student' }) }).then((x) => x.json());
  // Fixture: make Multilevel the active track (loopback acceptance database only).
  require('node:child_process').execFileSync('psql', [process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/bestway_acceptance_local',
    '-c', `update "StudentProfile" set "activeProgram"='MULTILEVEL' where "userId"='${r.data.user.id}'`]);
  return phone;
}

async function openRunner(page, phone, title, section, mode) {
  await page.goto(APP + '/');
  await page.getByRole('button', { name: 'Sign in manually' }).click();
  await page.getByRole('textbox', { name: 'Phone number' }).fill(phone);
  await page.getByLabel('Password', { exact: true }).fill('LocalDev-2026!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const exams = page.getByRole('button', { name: /^Exams/ }).first();
  if (!(await exams.isVisible().catch(() => false))) await page.getByRole('button', { name: /menu|navigation/i }).first().click().catch(() => undefined);
  await exams.click();
  await page.locator(`xpath=//*[contains(normalize-space(text()),${JSON.stringify(title)})]/ancestor::*[.//button[normalize-space()='Start →']][1]//button[normalize-space()='Start →']`).first().click();
  await page.getByRole('button', { name: new RegExp(`${section} Only`) }).click();
  const cam = page.getByRole('button', { name: 'Continue without camera' });
  if (await cam.waitFor({ timeout: 10000 }).then(() => true, () => false)) await cam.click();
  await page.locator('[aria-label^="Answer for question"], .exam-opt').first().waitFor({ timeout: 20000 });
  if (mode) await page.getByRole('button', { name: mode, exact: true }).first().click().catch(() => undefined);
}

async function measure(page) {
  return page.evaluate(() => {
    const vh = window.innerHeight, vw = window.innerWidth;
    const on = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= vh + 1 && r.right <= vw + 1; };
    const byText = (re) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent || ''));
    const answer = document.querySelector('[aria-label^="Answer for question"], .exam-opt');
    const ar = answer?.getBoundingClientRect();
    const timer = [...document.querySelectorAll('*')].find((el) => el.children.length === 0 && /^(\d{1,2}:\d{2}(:\d{2})?|Practice · no time limit)$/.test((el.textContent || '').trim()));
    return {
      timerOnScreen: on(timer),
      submitOnScreen: on(byText(/Review & Submit/)),
      nextOnScreen: on(byText(/Next Part|Next →/)),
      answerOnScreen: on(answer),
      answerVisiblePx: ar ? Math.max(0, Math.min(ar.bottom, vh) - Math.max(ar.top, 0)) : 0,
      horizontalOverflowPx: Math.max(0, document.documentElement.scrollWidth - vw),
    };
  });
}

(async () => {
  const args = process.env.TLS_SPKI_PIN ? [`--ignore-certificate-errors-spki-list=${process.env.TLS_SPKI_PIN}`] : [];
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined, args });
  const report = [];
  for (const [title, section, mode] of [['Multi-Level CEFR CBT Mock 1', 'Reading', 'DTM'], ['Multi-Level CEFR CBT Mock 1', 'Reading', 'CDI'], ['Writing & Speaking Mastery', 'Writing', null]]) {
    const phone = await register();
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await ctx.newPage();
    await openRunner(page, phone, title, section, mode);
    for (const [w, h] of SIZES) {
      await page.evaluate(() => document.fullscreenElement && document.exitFullscreen()).catch(() => undefined);
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(600);
      const name = `${LABEL}-${section.toLowerCase()}${mode ? '-' + mode.toLowerCase() : ''}-${w}x${h}`;
      await page.screenshot({ path: path.join(OUT, `${name}.png`) });
      const before = await measure(page);
      // Reachability: scroll the first answer field into view; the bars must stay on screen with it.
      await page.locator('[aria-label^="Answer for question"], .exam-opt').first().scrollIntoViewIfNeeded().catch(() => undefined);
      const after = await measure(page);
      await page.screenshot({ path: path.join(OUT, `${name}-answer.png`) });
      report.push({ view: `${section}${mode ? ' ' + mode : ''}`, size: `${w}x${h}`, ...before,
        reachable: after.answerVisiblePx >= 40 && after.timerOnScreen && after.submitOnScreen && after.nextOnScreen });
    }
    await ctx.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, `${LABEL}.json`), JSON.stringify(report, null, 1));
  for (const r of report) console.log(JSON.stringify(r));
})();
