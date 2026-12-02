import * as exam from './VARIANT/offline-exam';
import * as store from './VARIANT/offline-store';
(window as any).bench = async () => {
  const payload = JSON.stringify({ sections: 'x'.repeat(2_000_000) });
  for (let i = 0; i < 6; i++) await exam.cacheExamPayload(`attempt-${i}`, payload); // cached exams of earlier attempts
  const t0 = performance.now();
  for (let i = 0; i < 200; i++) await exam.cacheAnswer('attempt-0', 'essay', 'w'.repeat(i * 10));
  const sequentialMs = performance.now() - t0;
  const t1 = performance.now();
  await Promise.all(Array.from({ length: 200 }, (_, i) => exam.cacheAnswer('attempt-0', 'q' + (i % 5), 'a'.repeat(i))));
  const burstMs = performance.now() - t1;
  const t2 = performance.now();
  for (let i = 0; i < 20; i++) await exam.readPendingAnswers('attempt-0');
  const listMs = (performance.now() - t2) / 20;
  const pending = await exam.readPendingAnswers('attempt-0');
  const essay = pending.find((p) => p.questionId === 'essay')?.response.length;
  return { sequentialMs, burstMs, listMs, pending: pending.length, essayLen: essay, backend: store.offlineStoreBackend() };
};
