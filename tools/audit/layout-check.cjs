// Layout check: start `VITE_API_URL=http://127.0.0.1:3103/v1 npx vite --port 1422`, then run from the repo root:
//   NODE_PATH=$(npm root -g) node tools/audit/layout-check.cjs   (restarts the mock server on :3103 per viewport)
const { chromium } = require('playwright');
const { spawn, execSync } = require('child_process');
let mock = null;
async function restartMock() {
  try { execSync("pkill -f 'server.mjs --port=3103'"); } catch {}
  await new Promise((r) => setTimeout(r, 500));
  mock = spawn('node', ['tools/mock-server/server.mjs', '--port=3103'], { cwd: process.cwd(), stdio: 'ignore', detached: true });
  for (let i = 0; i < 40; i++) { try { const r = await fetch('http://127.0.0.1:3103/v1/tests'); if (r.ok) return; } catch {} await new Promise((r) => setTimeout(r, 250)); }
}
(async () => {
  const browser = await chromium.launch();
  const sizes = [[360, 640], [768, 1024], [1280, 720], [1366, 768], [1920, 1080]];
  const out = [];
  for (const [w, h] of sizes) {
    await restartMock();
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no', 'NotAllowedError'); }; });
    const check = async (label) => {
      const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      await page.screenshot({ path: `docs/screenshots/desktop2/${label}-${w}x${h}.png` });
      out.push({ view: label, size: `${w}x${h}`, horizontalOverflowPx: Math.max(0, m.sw - m.iw) });
    };
    await page.goto(process.env.LAYOUT_URL || 'http://127.0.0.1:1422/');
    await page.getByRole('button', { name: 'Sign in manually' }).click();
    await check('login');
    await page.getByRole('textbox', { name: 'Phone number' }).fill('+998900000010');
    await page.getByLabel('Password', { exact: true }).fill('Student123!');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: /^Exams/ }).first().waitFor({ timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(800);
    await check('dashboard');
    try {
      const exams = page.getByRole('button', { name: /^Exams/ }).first();
      if (!(await exams.isVisible())) { const menu = page.getByRole('button', { name: /menu/i }).first(); if (await menu.isVisible()) await menu.click(); }
      await page.getByRole('button', { name: /^Exams/ }).first().click();
      await page.getByRole('button', { name: /Switch to IELTS/ }).click();
      await page.getByText('Mock Server Full Test', { exact: true }).waitFor({ timeout: 20000 });
      await page.getByRole('button', { name: 'Start →', exact: true }).last().click();
      await page.getByRole('button', { name: /Writing Only/ }).click();
      await page.getByRole('button', { name: 'Continue without camera' }).click();
      await page.getByRole('textbox', { name: /Answer for question/ }).first().waitFor({ timeout: 20000 });
      await page.waitForTimeout(500);
      await check('writing-runner');
    } catch (e) { out.push({ view: 'writing-runner', size: `${w}x${h}`, error: String(e).split('\n')[0] }); }
    await ctx.close();
  }
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
  try { execSync("pkill -f 'server.mjs --port=3103'"); } catch {}
})();
