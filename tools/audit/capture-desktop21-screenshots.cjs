// Captures deterministic screenshots of the 9 core BestWay CBT screens
// (Login, Dashboard, Exam Lobby, Reading, Listening, Writing, Speaking, Review & Submit, Results)
// against the running production preview + real Django backend.
//
//   APP_URL=http://127.0.0.1:1442 API_URL=https://127.0.0.1:8443/v1 \
//   OUT=docs/screenshots/desktop21/before TLS_SPKI_PIN=... node tools/audit/capture-desktop21-screenshots.cjs
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const APP = process.env.APP_URL || 'http://127.0.0.1:1442';
const API = process.env.API_URL || 'https://127.0.0.1:8443/v1';
const DB = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/bestway_acceptance_local';
const OUT = process.env.OUT || 'docs/screenshots/desktop21/before';
const PW = 'LocalDev-2026!';
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });

async function registerStudent(program = 'IELTS') {
  const phone = '+99895' + String(Date.now()).slice(-7);
  const res = await fetch(`${API}/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'CBT Candidate', phone, password: PW, role: 'student' }),
  }).then((r) => r.json());
  execFileSync('psql', [
    DB.replace(/\?.*$/, ''),
    '-c',
    `update "StudentProfile" set "activeProgram"='${program}' where "userId"='${res.data.user.id}'`,
  ]);
  return { phone, id: res.data.user.id };
}

async function skipCamera(page) {
  const btn = page.getByRole('button', { name: 'Continue without camera' });
  if (await btn.waitFor({ timeout: 8000 }).then(() => true, () => false)) {
    await btn.click();
  }
}

async function setLightTheme(page) {
  const lightBtn = page.locator('[data-contrast-option="standard"]').first();
  if (await lightBtn.count()) {
    await lightBtn.evaluate((el) => el.click());
    await sleep(250);
  }
}

async function setAppTheme(page) {
  const appBtn = page.locator('[data-contrast-option="app"]').first();
  if (await appBtn.count()) {
    await appBtn.evaluate((el) => el.click());
    await sleep(250);
  }
}

(async () => {
  const args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
  if (process.env.TLS_SPKI_PIN) args.push(`--ignore-certificate-errors-spki-list=${process.env.TLS_SPKI_PIN}`);
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args,
  });
  try {
    const student = await registerStudent('IELTS');
    const context = await browser.newContext({
      viewport: { width: 1366, height: 820 },
      permissions: ['microphone'],
      reducedMotion: 'reduce',
    });
    context.setDefaultTimeout(25_000);
    const page = await context.newPage();

    // 1. Login
    await page.goto(`${APP}/`);
    await page.getByRole('button', { name: 'Sign in manually' }).waitFor();
    await sleep(500);
    await shot(page, '01-login');

    // Sign in -> 2. Dashboard
    await page.getByRole('button', { name: 'Sign in manually' }).click();
    await page.getByRole('textbox', { name: 'Phone number' }).fill(student.phone);
    await page.getByLabel('Password', { exact: true }).fill(PW);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: /^Exams/ }).first().waitFor();
    await sleep(800);
    await shot(page, '02-dashboard');

    // 3. Exam Lobby (Section Picker)
    await page.getByRole('button', { name: /^Exams/ }).first().click();
    const sw = page.getByRole('button', { name: /Switch to IELTS/ });
    if (await sw.isVisible().catch(() => false)) await sw.click();
    const ieltsStart = page.locator("xpath=//*[contains(normalize-space(text()),'IELTS Academic Mock Test 1')]/ancestor::*[.//button[normalize-space()='Start →']][1]//button[normalize-space()='Start →']").first();
    await ieltsStart.waitFor();
    await ieltsStart.click();
    await page.getByRole('dialog').waitFor();
    await sleep(300);
    await shot(page, '03-exam-lobby');

    // 4. Reading (Dark App + Standard Light + High Contrast)
    await page.getByRole('button', { name: /Reading Only/ }).click();
    await skipCamera(page);
    await page.locator('.exam-passage, .exam-input, .exam-opt').first().waitFor();
    await sleep(400);
    await shot(page, '04-reading-dark');
    await setLightTheme(page);
    await shot(page, '04b-reading-light');
    const hcBtn = page.locator('[data-contrast-option="dark"]');
    if (await hcBtn.isVisible().catch(() => false)) {
      await hcBtn.click();
      await sleep(250);
      await shot(page, '04c-reading-high-contrast');
    }
    await setLightTheme(page);

    // 8. Review & Submit (captured in Standard Light to expose/verify contrast!)
    await page.getByRole('button', { name: /Review & Submit/ }).first().click();
    await page.getByRole('dialog', { name: /Submit section/i }).waitFor();
    await sleep(300);
    await shot(page, '08-review-submit-light');
    await setAppTheme(page);
    await shot(page, '08b-review-submit-dark');

    // Submit Reading -> 9. Results
    await page.getByRole('dialog', { name: /Submit section/i }).getByRole('button', { name: /Submit/i }).last().click();
    await sleep(3500);
    await shot(page, '09-results');

    // 5. Listening
    const mlStudent = await registerStudent('IELTS');
    const ctx2 = await browser.newContext({
      viewport: { width: 1366, height: 820 },
      permissions: ['microphone'],
      reducedMotion: 'reduce',
    });
    const p2 = await ctx2.newPage();
    await p2.goto(`${APP}/`);
    await p2.getByRole('button', { name: 'Sign in manually' }).click();
    await p2.getByRole('textbox', { name: 'Phone number' }).fill(mlStudent.phone);
    await p2.getByLabel('Password', { exact: true }).fill(PW);
    await p2.getByRole('button', { name: 'Sign in', exact: true }).click();
    await p2.getByRole('button', { name: /^Exams/ }).first().click();
    const ieltsTimed = p2.locator("xpath=//*[contains(normalize-space(text()),'IELTS Academic Mock Test 1')]/ancestor::*[.//button[contains(normalize-space(),'Timed')]][1]//button[contains(normalize-space(),'Timed')]").first();
    await ieltsTimed.click();
    await p2.getByRole('button', { name: /Listening Only/ }).click();
    await skipCamera(p2);
    await p2.locator('.exam-audio, .exam-q').first().waitFor();
    await sleep(500);
    await shot(p2, '05-listening');
    await ctx2.close();

    // 6. Writing & 7. Speaking
    const wsStudent = await registerStudent('MULTILEVEL');
    const ctx3 = await browser.newContext({
      viewport: { width: 1366, height: 820 },
      permissions: ['microphone'],
      reducedMotion: 'reduce',
    });
    const p3 = await ctx3.newPage();
    await p3.goto(`${APP}/`);
    await p3.getByRole('button', { name: 'Sign in manually' }).click();
    await p3.getByRole('textbox', { name: 'Phone number' }).fill(wsStudent.phone);
    await p3.getByLabel('Password', { exact: true }).fill(PW);
    await p3.getByRole('button', { name: 'Sign in', exact: true }).click();
    await p3.getByRole('button', { name: /^Exams/ }).first().click();
    const wsStart = p3.locator("xpath=//*[contains(normalize-space(text()),'Writing & Speaking Mastery')]/ancestor::*[.//button[normalize-space()='Start →']][1]//button[normalize-space()='Start →']").first();
    await wsStart.click();
    await p3.getByRole('button', { name: /Writing Only/ }).click();
    await skipCamera(p3);
    await p3.getByRole('textbox', { name: /Answer for question/ }).first().waitFor();
    await sleep(400);
    await shot(p3, '06-writing-dark');
    await setLightTheme(p3);
    await shot(p3, '06b-writing-light');
    await setAppTheme(p3);
    await ctx3.close();

    const spStudent = await registerStudent('MULTILEVEL');
    const ctx4 = await browser.newContext({
      viewport: { width: 1366, height: 820 },
      permissions: ['microphone'],
      reducedMotion: 'reduce',
    });
    const p4 = await ctx4.newPage();
    await p4.goto(`${APP}/`);
    await p4.getByRole('button', { name: 'Sign in manually' }).click();
    await p4.getByRole('textbox', { name: 'Phone number' }).fill(spStudent.phone);
    await p4.getByLabel('Password', { exact: true }).fill(PW);
    await p4.getByRole('button', { name: 'Sign in', exact: true }).click();
    await p4.getByRole('button', { name: /^Exams/ }).first().click();
    const spStart = p4.locator("xpath=//*[contains(normalize-space(text()),'Writing & Speaking Mastery')]/ancestor::*[.//button[normalize-space()='Start →']][1]//button[normalize-space()='Start →']").first();
    await spStart.click();
    await p4.getByRole('button', { name: /Speaking Only/ }).click();
    await skipCamera(p4);
    await p4.locator('.exam-miccheck, .exam-q').first().waitFor();
    await sleep(400);
    await shot(p4, '07-speaking');
    await ctx4.close();

    await context.close();
    console.log('Captured screenshots in', OUT);
  } finally {
    await browser.close();
  }
})();
