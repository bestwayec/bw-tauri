import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// Types into a real IELTS Writing runner (mock backend) for SOAK_MINUTES and
// samples JS heap, DOM size and unsynchronized answers once a minute.
test('exam runner stays stable while a student types for a full session', async ({ page }) => {
  const minutes = Number(process.env.SOAK_MINUTES || 10);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no camera', 'NotAllowedError'); };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in manually' }).click();
  await page.getByRole('textbox', { name: 'Phone number' }).fill('+998900000010');
  await page.getByLabel('Password', { exact: true }).fill('Student123!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: /^Exams/ }).first().click();
  await page.getByRole('button', { name: /Switch to IELTS/ }).click();
  await expect(page.getByText('Mock Server Full Test', { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Start →', exact: true }).last().click();
  await page.getByRole('button', { name: /Writing Only/ }).click();
  await page.getByRole('button', { name: 'Continue without camera' }).click();
  const editor = page.getByRole('textbox', { name: /Answer for question/ }).first();
  await expect(editor).toBeVisible();

  const samples: Array<Record<string, number | string>> = [];
  const sample = async (minute: number) => {
    const s = await page.evaluate(async () => {
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open('bestway-offline-v1'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
      });
      const keys = await new Promise<IDBValidKey[]>((resolve) => {
        const req = db.transaction('kv').objectStore('kv').getAllKeys(); req.onsuccess = () => resolve(req.result);
      });
      db.close();
      return {
        heapMb: mem ? Math.round(mem.usedJSHeapSize / 1048576 * 10) / 10 : -1,
        domNodes: document.getElementsByTagName('*').length,
        unsyncedAnswers: keys.filter((k) => String(k).startsWith('offline.answers.')).length,
      };
    });
    const text = await editor.inputValue();
    samples.push({ minute, ...s, chars: text.length, at: new Date().toISOString() });
    console.log(JSON.stringify(samples[samples.length - 1]));
    // Written every minute so a failed run still leaves its evidence.
    writeFileSync(process.env.SOAK_OUT || 'test-results/exam-soak.json', JSON.stringify(samples, null, 1));
  };

  const words = 'Students increasingly study online because flexible schedules help them balance work and family. ';
  await sample(0);
  const end = Date.now() + minutes * 60_000;
  let nextSample = Date.now() + 60_000; let minute = 0;
  while (Date.now() < end) {
    await editor.pressSequentially(words.slice(0, 24), { delay: 35 });
    if ((await editor.inputValue()).length > 6000) await editor.fill('');
    await page.waitForTimeout(1500);
    if (Date.now() >= nextSample) { minute++; await sample(minute); nextSample += 60_000; }
  }
  await page.waitForTimeout(3000);
  await sample(minute + 1);
  if (Number(samples[samples.length - 1].unsyncedAnswers) > 0) {
    const detail = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve) => { const r = indexedDB.open('bestway-offline-v1'); r.onsuccess = () => resolve(r.result); });
      const all = await new Promise<Array<{ key: string; value: string }>>((resolve) => { const q = db.transaction('kv').objectStore('kv').getAll(); q.onsuccess = () => resolve(q.result); });
      db.close();
      return all.filter((r) => r.key.startsWith('offline.answers.')).map((r) => ({ key: r.key, len: (JSON.parse(r.value).response as string).length }));
    });
    console.log('LEFTOVER', JSON.stringify(detail), 'editor', (await editor.inputValue()).length, 'status', await page.locator('[aria-live]').allTextContents());
    await page.waitForTimeout(15_000);
    await sample(minute + 2);
  }
  writeFileSync(process.env.SOAK_OUT || 'test-results/exam-soak.json', JSON.stringify(samples, null, 1));
  const first = samples[1] ?? samples[0]; const last = samples[samples.length - 1];
  expect(Number(last.unsyncedAnswers)).toBe(0);
  // No unbounded growth: heap after the session stays within 2x the first-minute heap + 20 MB.
  expect(Number(last.heapMb)).toBeLessThan(Number(first.heapMb) * 2 + 20);
});
