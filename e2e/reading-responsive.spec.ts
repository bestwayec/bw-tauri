import { expect, test } from '@playwright/test';

const VIEWPORTS = [
  { name: '1024x768', width: 1024, height: 768 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1920x1080', width: 1920, height: 1080 },
] as const;

test('Reading ExamRunner renders cleanly without horizontal overflow across target Windows viewports and keyboard shortcuts', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    deviceScaleFactor: 1.5,
  });
  const page = await context.newPage();

  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('Synthetic refusal', 'NotAllowedError');
    };
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in manually' }).click();
  await page.getByRole('textbox', { name: 'Phone number' }).fill('+998900000010');
  await page.getByLabel('Password', { exact: true }).fill('Student123!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Exams/ }).first()).toBeVisible();

  await page.getByRole('button', { name: /^Exams/ }).first().click();
  await expect(page.getByRole('heading', { name: 'My Exam Track' })).toBeVisible({ timeout: 15_000 });
  const switchIelts = page.getByRole('button', { name: /Switch to IELTS/ });
  if (await switchIelts.isVisible()) {
    await switchIelts.click();
  }
  await expect(page.getByText('Mock Server Full Test', { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Start →', exact: true }).last().click();
  await page.getByRole('button', { name: /Reading Only/ }).click();
  await page.getByRole('button', { name: 'Continue without camera' }).click();

  const submitBtn = page.getByRole('button', { name: 'Review & Submit', exact: true });
  await expect(submitBtn).toBeVisible();

  // Exit browser fullscreen if engaged by kiosk mode so Chromium allows viewport bounds resizing
  await page.evaluate(async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
    }
  });

  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    }));
    expect(metrics.scrollWidth, `No horizontal overflow at ${vp.name}`).toBeLessThanOrEqual(metrics.innerWidth + 1);
    await expect(submitBtn).toBeVisible();
    await expect(page.getByRole('separator', { name: 'Resize panes' })).toBeVisible();
  }

  // Test keyboard navigation shortcut Alt+ArrowRight and Alt+F flag toggle
  await page.keyboard.press('Alt+ArrowRight');
  await expect(page.getByRole('button', { name: /Question 2,.*current/ })).toBeVisible();
  await page.keyboard.press('Alt+F');
  await expect(page.getByRole('button', { name: /Question 2,.*flagged/ })).toBeVisible();

  // Submit the practice reading attempt cleanly so no active resume session lingers,
  // then restore Multilevel track so subsequent tests see clean server track state.
  await page.getByRole('button', { name: 'Review & Submit', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Submit/ }).click();
  await expect(page.getByRole('button', { name: /^Exams/ }).first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: /^Exams/ }).first().click();
  await expect(page.getByRole('heading', { name: 'My Exam Track' })).toBeVisible({ timeout: 15_000 });
  const switchMultilevel = page.getByRole('button', { name: /Switch to Multilevel/ });
  if (await switchMultilevel.isVisible()) {
    await switchMultilevel.click();
  }

  await context.close();
});
