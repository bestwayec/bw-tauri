/**
 * Offline exam cache + background answer sync.
 *
 * The exam payload (questions, passages, media URLs) is cached the moment an
 * attempt starts, so a restart or drop-out does not need the network to rebuild
 * the runner. Answers are mirrored locally per question and a 10-second worker
 * flushes them to the server, silently when the student is offline and
 * automatically as soon as the connection returns.
 */
import { offlineDelete, offlineDeleteIfValue, offlineGet, offlineList, offlinePut, offlinePurge } from './offline-store';

/** Background sync cadence while an attempt is open. */
export const OFFLINE_SYNC_INTERVAL_MS = 10_000;

/** What the runner shows for the sync indicator. */
export type OfflineSyncState = 'synced' | 'pending' | 'offline';

const EXAM_NAMESPACE = 'exam';
const TIMER_NAMESPACE = 'timer';
const answersNamespace = (attemptId: string) => `answers.${attemptId}`;

function isOnline(): boolean {
  try {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
  } catch {
    return true;
  }
}

/** Cache the whole shaped exam for this attempt (sections → groups → questions). */
export async function cacheExamPayload(attemptId: string, payload: unknown): Promise<boolean> {
  try {
    return await offlinePut(EXAM_NAMESPACE, attemptId, JSON.stringify(payload));
  } catch {
    return false;
  }
}

/** The cached exam payload, or null when nothing (readable) is stored. */
export async function readCachedExam<T = unknown>(attemptId: string): Promise<T | null> {
  try {
    const raw = await offlineGet(EXAM_NAMESPACE, attemptId);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

// Preserve keystroke order even when separate IndexedDB opens finish out of order.
const answerWrites = new Map<string, Promise<boolean>>();

// Orphan-write guard: once an attempt is finished/purged, in-flight answer
// mirrors must not recreate records for it. `clearAttemptCache` bumps the
// generation (and drops a tombstone); `cacheAnswer` compares its generation at
// commit time and skips writes that raced with the purge.
const answerGenerations = new Map<string, number>();
const PURGED = -1;

/** Current generation for an attempt's answer mirror (-1 = purged/tombstoned). */
export function answerGeneration(attemptId: string): number {
  return answerGenerations.get(attemptId) ?? 0;
}

/**
 * Stable per-attempt batch id used as the `Idempotency-Key` for offline flush
 * retries: repeated POSTs of the same batch are deduplicated server-side by
 * backends that enforce it, and simply ignored by those that do not.
 */
export function syncBatchId(attemptId: string): string {
  const gen = answerGeneration(attemptId);
  let id = syncBatchIds.get(attemptId);
  if (!id) {
    try {
      id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${attemptId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    } catch {
      id = `${attemptId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    }
    syncBatchIds.set(attemptId, id);
  }
  return gen === PURGED ? `${id}-r${Date.now().toString(36)}` : id;
}
const syncBatchIds = new Map<string, string>();

/** Mirror one answer locally before it reaches the server. */
export async function cacheAnswer(
  attemptId: string,
  questionId: string,
  response: string,
): Promise<boolean> {
  const key = `${attemptId}:${questionId}`;
  // Fast path: the attempt was already finished/purged — never resurrect it.
  if (answerGeneration(attemptId) === PURGED) return false;
  const previous = answerWrites.get(key) ?? Promise.resolve(true);
  const entry = JSON.stringify({ questionId, response, at: Date.now() });
  const generation = answerGeneration(attemptId);
  const write = previous.catch(() => false).then(async () => {
    // A purge may have landed while this write was queued; re-check first.
    if (answerGeneration(attemptId) !== generation) return false;
    return offlinePut(answersNamespace(attemptId), questionId, entry);
  });
  answerWrites.set(key, write);
  try { return await write; }
  catch { return false; }
  finally { if (answerWrites.get(key) === write) answerWrites.delete(key); }
}

/** A locally mirrored answer that the server has not acknowledged yet. */
export interface MirroredAnswer {
  questionId: string;
  response: string;
  at?: number;
}

/**
 * The mirrored (not yet acknowledged) answers, oldest write first.
 *
 * Read on mount by the runner: an answer a student gave while the connection
 * was down exists only here, so it must be restored into the exam instead of
 * silently disappearing.
 */
export async function readPendingAnswers(attemptId: string): Promise<MirroredAnswer[]> {
  const entries = await offlineList(answersNamespace(attemptId));
  const out: MirroredAnswer[] = [];
  for (const entry of entries) {
    try {
      const parsed = JSON.parse(entry.value) as Partial<MirroredAnswer>;
      if (typeof parsed?.questionId !== 'string' || typeof parsed.response !== 'string') continue;
      out.push({
        questionId: parsed.questionId,
        response: parsed.response,
        ...(typeof parsed.at === 'number' ? { at: parsed.at } : {}),
      });
    } catch {
      /* a corrupt mirror entry must never break the restore path */
    }
  }
  return out.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
}

/** How many locally mirrored answers have not been acknowledged yet. */
export async function pendingAnswerCount(attemptId: string): Promise<number> {
  return (await offlineList(answersNamespace(attemptId))).length;
}

/** Drop exactly the answers the server acknowledged; returns how many went. */
export async function resolvePendingAnswers(
  attemptId: string,
  acknowledged: Array<{ questionId: string; response: string }>,
): Promise<number> {
  const synced = new Map(acknowledged.map(answer => [answer.questionId, answer.response]));
  const pending = await offlineList(answersNamespace(attemptId));
  let removed = 0;
  for (const entry of pending) {
    if (!synced.has(entry.key)) continue;
    try {
      const current = JSON.parse(entry.value) as MirroredAnswer;
      if (current.response !== synced.get(entry.key)) continue;
      if (await offlineDeleteIfValue(answersNamespace(attemptId), entry.key, entry.value)) removed++;
    } catch { /* keep unreadable entries rather than delete unacknowledged data */ }
  }
  return removed;
}

/** Cache the remaining timer seconds locally for an attempt. */
export async function cacheTimerSeconds(attemptId: string, seconds: number): Promise<boolean> {
  try {
    return await offlinePut(TIMER_NAMESPACE, attemptId, JSON.stringify({ attemptId, seconds, at: Date.now() }));
  } catch {
    return false;
  }
}

/** Timer anchor: server deadline (preferred) or a local seconds snapshot. */
export interface TimerAnchor {
  /** Server ISO deadline anchored to `serverTime`, when one was provided. */
  deadlineIso: string | null;
  /** Locally mirrored remaining seconds at snapshot time. */
  seconds: number;
  /** Monotonic-ish wall clock of the snapshot (ms epoch). */
  at: number;
  /** Server clock at snapshot time (ISO), used to neutralize client skew. */
  serverTime: string | null;
}

const CLOCK_JUMP_TOLERANCE_MS = 5 * 60_000;

/**
 * Anchor a restored exam countdown.
 *
 * When the app can reach the server (`serverDeadlineIso` + `serverNowIso` are
 * available — e.g. from the attempt/session ping) the countdown is recomputed
 * from the *server* clock so a tampered or drifted local clock cannot extend
 * the exam. Otherwise fall back to the locally cached snapshot, clamping the
 * elapsed estimate against a sane maximum so a backwards local-clock jump
 * cannot inflate the remaining time (fail-safe: shorter, never longer).
 */
export function anchorRestoredTimer(
  cached: { seconds: number; at: number; serverTime?: string | null } | null,
  options: { serverDeadlineIso?: string | null; serverNowIso?: string | null } = {},
): TimerAnchor | null {
  const serverDeadline = options.serverDeadlineIso ?? null;
  if (serverDeadline && !Number.isNaN(new Date(serverDeadline).getTime())) {
    const serverNow = options.serverNowIso ? new Date(options.serverNowIso).getTime() : Date.now();
    const remainingSec = Number.isFinite(serverNow)
      ? Math.max(0, Math.floor((new Date(serverDeadline).getTime() - serverNow) / 1000))
      : cached?.seconds ?? 0;
    return {
      deadlineIso: serverDeadline,
      seconds: remainingSec,
      at: Date.now(),
      serverTime: options.serverNowIso ?? null,
    };
  }
  if (!cached || !Number.isFinite(cached.seconds)) return null;
  // Local fallback: estimate elapsed since the snapshot, but never trust a
  // negative or absurd jump in the wall clock.
  const rawElapsedMs = Date.now() - cached.at;
  const elapsedMs = Math.min(Math.max(rawElapsedMs, 0), CLOCK_JUMP_TOLERANCE_MS * 12);
  const seconds = Math.max(0, Math.round(cached.seconds - elapsedMs / 1000));
  return {
    deadlineIso: new Date(Date.now() + seconds * 1000).toISOString(),
    seconds,
    at: Date.now(),
    serverTime: cached.serverTime ?? null,
  };
}

/** Read the locally cached timer as a full snapshot (seconds + capture time). */
export async function readCachedTimerSnapshot(attemptId: string): Promise<{ seconds: number; at: number; serverTime: string | null } | null> {
  try {
    const raw = await offlineGet(TIMER_NAMESPACE, attemptId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<{ seconds: number; at: number; serverTime: string }>;
    if (typeof parsed?.seconds !== 'number' || !Number.isFinite(parsed.seconds)) return null;
    return {
      seconds: parsed.seconds,
      at: typeof parsed.at === 'number' && Number.isFinite(parsed.at) ? parsed.at : Date.now(),
      serverTime: typeof parsed.serverTime === 'string' ? parsed.serverTime : null,
    };
  } catch {
    return null;
  }
}

/** Read the locally cached timer seconds, or null if none stored. */
export async function readCachedTimerSeconds(attemptId: string): Promise<number | null> {
  const snapshot = await readCachedTimerSnapshot(attemptId);
  return snapshot ? snapshot.seconds : null;
}

/**
 * Flush all pending offline answers for this attempt in bulk.
 * Returns the count of answers successfully synchronized.
 *
 * `sendBulk` receives the stable `syncBatchId` so callers can attach it as the
 * `Idempotency-Key` header on the retry POST (ignored by backends that do not
 * support idempotency yet — fully backward-compatible).
 */
export async function flushOfflineSyncQueue(
  attemptId: string,
  // `batchId` is undefined for callers that predate idempotency keys; the
  // stable syncBatchId is still consumed internally for the resolve step.
  sendBulk: (answers: Array<{ questionId: string; response: string }>, batchId?: string) => Promise<void>,
): Promise<number> {
  const pending = await readPendingAnswers(attemptId);
  if (pending.length === 0) return 0;
  // Purged attempts must never be resurrected by a late background flush.
  if (answerGeneration(attemptId) === PURGED) return 0;
  const payload = pending.map((item) => ({ questionId: item.questionId, response: item.response }));
  await sendBulk(payload, syncBatchId(attemptId));
  // Retire the batch id only after server acknowledgement so retries of an
  // unacknowledged flush keep the same Idempotency-Key. A write that raced
  // with this flush (typed mid-upload) re-queues under a fresh batch instead.
  syncBatchIds.delete(attemptId);
  await resolvePendingAnswers(attemptId, payload);
  return payload.length;
}

/** Forget everything cached for a finished attempt. */
export async function clearAttemptCache(attemptId: string): Promise<void> {
  // Tombstone first: queued/in-flight mirror writes observe the bumped
  // generation and drop themselves instead of recreating orphan records.
  answerGenerations.set(attemptId, PURGED);
  syncBatchIds.delete(attemptId);
  await offlineDelete(EXAM_NAMESPACE, attemptId).catch(() => false);
  await offlineDelete(TIMER_NAMESPACE, attemptId).catch(() => false);
  await offlinePurge(answersNamespace(attemptId)).catch(() => undefined);
}

/**
 * Start the background sync worker for one attempt.
 *
 * - flushes immediately, then every `intervalMs` (default 10s)
 * - flushes again as soon as the window reports it is back online
 * - never throws and never runs two flushes at once; a failed flush while
 *   online reports `'pending'`, while offline it reports `'offline'`
 * - returns a cleanup function that stops the interval and the listeners
 */
export function startOfflineSync(opts: {
  attemptId: string;
  flush: () => Promise<void>;
  onState?: (state: OfflineSyncState) => void;
  intervalMs?: number;
}): () => void {
  const { flush, onState, intervalMs, attemptId } = opts;
  let inFlight = false;
  let stopped = false;

  async function run(force = false): Promise<void> {
    if (stopped || inFlight) return;
    if (!force && !isOnline()) {
      onState?.('offline');
      return;
    }
    inFlight = true;
    try {
      await flush();
      if (!stopped) onState?.('synced');
    } catch {
      // Offline answers are already mirrored locally — report, never throw.
      if (!stopped) onState?.(isOnline() ? 'pending' : 'offline');
    } finally {
      inFlight = false;
    }
  }

  // Answers left over from a previous run are pending until the first flush.
  void pendingAnswerCount(attemptId).then((count) => {
    if (!stopped && count > 0) onState?.('pending');
  });

  const timer = setInterval(() => {
    void run();
  }, intervalMs ?? OFFLINE_SYNC_INTERVAL_MS);
  const onOnline = () => {
    void run(true);
  };
  const onOffline = () => {
    onState?.('offline');
  };
  try {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
    }
  } catch {
    /* no window (server rendering / node tests) */
  }

  void run();

  return () => {
    stopped = true;
    clearInterval(timer);
    try {
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      }
    } catch {
      /* ignore */
    }
  };
}
