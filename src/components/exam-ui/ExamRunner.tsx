import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getVolume, setVolume, VOLUME_EVENT } from "@/lib/volume";
import { isDefinitiveLogout, useSessionStore, verdictOf } from "@/lib/session-store";
import { transitionExamPhase, type ExamPhase } from "@/lib/exam-state";
import BlobImage from "@/components/exam/BlobImage";
import GappedContent, { gapNumbersIn, hasGappedDocument } from "@/components/exam/GappedContent";
import BottomNav from "./BottomNav";
import ListeningEngine from "./ListeningEngine";
import { MultilevelListening, type MediaPhase } from '@/components/exam/multilevel-media';
import { post } from '@/lib/api';
import { flushBeforeSubmission } from '@/lib/exam-submission';
import { fetchAuthenticatedMedia } from '@/lib/media';
import MicCheck from "./MicCheck";
import PassagePane, { type PassageMarks } from "./PassagePane";
import QuestionGroup from "./QuestionGroup";
import SubmitConfirmModal from "./SubmitConfirmModal";
import { ErrorBoundary } from "@/components/common/ErrorBoundary";
import { getExamTheme, setExamTheme } from "@/lib/ui-prefs";
import TopBar, { type SaveState } from "./TopBar";
import {
  isAnswered,
  mergeAudioDone,
  nextUnanswered,
  remainingMs,
  serverOffsetMs,
  type ContrastTheme,
  type SimulatorMode,
  type UIPart,
} from "./model";
import { answerRuleHint, exceedsAnswerConstraint, type AnswerRule } from '@/lib/objective-answers';
import type { CheatScope } from '@/lib/cheat';
import { releaseKioskLockdown, useLockdown, type LockdownCheatEvent } from '@/hooks/useLockdown';
import {
  cacheAnswerDurable,
  cacheTimerSeconds,
  clearAttemptCache,
  readPendingAnswersStrict,
  recordUnacceptedAnswers,
  resolvePendingAnswers,
  startOfflineSync,
  type AnswerDurabilityState,
} from '@/lib/offline-exam';
import { clearSecurityLog, logLockdownEvent, type SecurityLogEntry } from '@/lib/proctoring';
import { useAntiCheatGuard } from '@/hooks/useAntiCheatGuard';
import AntiCheatWarningModal from '@/components/AntiCheatWarningModal';
import { useProctorSnapshots } from '@/hooks/useProctorSnapshots';
import { useViewportWidth } from '@/hooks/useViewportWidth';
import {
  examLayout,
  nudgeSplit,
  readSplit,
  SPLIT_DEFAULT,
  SPLIT_MAX,
  SPLIT_MIN,
  splitColumns,
  splitValueText,
  writeSplit,
} from '@/lib/exam-layout';

export interface ExamRunnerProps {
  attemptId: string;
  candidateName: string | null;
  sectionTitle: string;
  skill: string;
  timed: boolean;
  /** Simulator layout & palette mode: 'cdi' (IELTS CDI) or 'dtm' (Multi-Level DTM). */
  simulatorMode?: SimulatorMode;
  serverTime: string;
  /** Server ISO deadline for this section, or null when untimed. */
  deadlineIso: string | null;
  parts: UIPart[];
  initialAnswers: Record<string, string>;
  initialAudioDone?: Record<string, boolean>;
  storageKey: string;
  showVolume: boolean;
  submitLabel: string;
  saveOne: (qid: string, value: string) => Promise<void>;
  saveMany: (items: Array<{ questionId: string; response: string; editedAt?: number }>) => Promise<{ stale?: Record<string, string> } | void>;
  /** Performs submit AND parent navigation. Returns 'advanced' on mid-exam section transition. */
  submit: () => Promise<void | 'advanced'>;
  onSpeakBlob?: (qid: string, blob: Blob) => void;
  speakNote?: (qid: string) => string | null;
  persistMarks?: (partKey: string, marks: PassageMarks) => void;
  onExit: () => void;
  /** Optional back navigation (mock section picker). */
  onBack?: () => void;
  /** Engage CBT lockdown while running. @default true */
  lockdown?: boolean;
  /** 6-digit live room PIN (if student joined via teacher PIN room). */
  roomPin?: string;
  /** Optional callback fired on lockdown cheat/focus-loss events. */
  onCheat?: (event: LockdownCheatEvent) => void;
  /** Random webcam integrity snapshots after explicit camera consent. @default false */
  proctoring?: boolean;
  /** Every security event (snapshot, blocked camera, focus loss) as it is logged. */
  onSecurityEvent?: (entry: SecurityLogEntry) => void;
}

function friendlyError(e: unknown): string {
  if (typeof e === "object" && e !== null) {
    const { code, message } = e as { code?: unknown; message?: unknown };
    if (typeof message === "string" && message) {
      return typeof code === "string" && code ? `${message} (${code})` : message;
    }
  }
  if (e instanceof Error && e.message) return e.message;
  return "Request failed. Check connection.";
}

function errorCode(e: unknown): string | undefined {
  return verdictOf(e);
}

/** Persisted offline answer queue (survives reloads/crashes mid-exam). */
function queueKey(attemptId: string): string {
  return `examui.queue.${attemptId}`;
}

function loadQueue(
  attemptId: string,
  accountId?: string | null,
): { answers: Record<string, string>; dirty: string[] } {
  try {
    const raw = localStorage.getItem(queueKey(attemptId));
    if (!raw) return { answers: {}, dirty: [] };
    const p = JSON.parse(raw) as { accountId?: unknown; answers?: unknown; dirty?: unknown };
    if (accountId && typeof p.accountId === "string" && p.accountId !== accountId) {
      return { answers: {}, dirty: [] };
    }
    return {
      answers:
        p.answers && typeof p.answers === "object"
          ? (p.answers as Record<string, string>)
          : {},
      dirty: Array.isArray(p.dirty) ? p.dirty.filter((x): x is string => typeof x === "string") : [],
    };
  } catch {
    return { answers: {}, dirty: [] };
  }
}

/** Only unacknowledged local edits can supersede the server snapshot. */
export function restoreAnswers(
  initialAnswers: Record<string, string>,
  queue: { answers: Record<string, string>; dirty: string[] },
  writableIds?: ReadonlySet<string>,
): Record<string, string> {
  const merged = { ...initialAnswers };
  for (const id of queue.dirty) {
    const value = queue.answers[id];
    if (typeof value === 'string' && (!writableIds || writableIds.has(id))) merged[id] = value;
  }
  return merged;
}

/** Keep retrying after the deadline until submission succeeds or the runner unmounts. */
export function startDeadlineMonitor(onTick: () => number | null, onExpired: () => void): () => void {
  let nextRetry = 0;
  const id = window.setInterval(() => {
    const remaining = onTick();
    if (remaining == null || remaining > 0 || Date.now() < nextRetry) return;
    nextRetry = Date.now() + 10_000;
    onExpired();
  }, 1000);
  return () => window.clearInterval(id);
}

/**
 * Auth errors during an attempt must NEVER navigate away. Definitive session
 * verdicts surface a re-login modal over the exam (answers stay intact);
 * everything else is a banner + queued retry.
 */
export function notifyExamAuthIssue(e: unknown): boolean {
  if (!isDefinitiveLogout(errorCode(e))) return false;
  try {
    window.dispatchEvent(new CustomEvent("exam:reauth-required"));
  } catch {
    /* ignore */
  }
  return true;
}

/**
 * Unified IELTS exam runner (mock + legacy flows). Split-pane reading with
 * a draggable divider, question tabs + jump buttons, server-time deadlines,
 * offline-tolerant autosave, and a light-by-default theme.
 */
export default function ExamRunner(p: ExamRunnerProps) {
  const cheatScope: CheatScope = p.skill === "test" ? "tests" : "mock";
  const handleCheat = useCallback(
    (event: LockdownCheatEvent) => {
      p.onCheat?.(event);
      if (!p.attemptId) return;
      // One call does both halves of the audit: the durable local security
      // trail (survives offline) and the invigilator's flag-cheat panel.
      void logLockdownEvent(p.attemptId, event, undefined, cheatScope).catch(() => undefined);
    },
    [p.attemptId, p.onCheat, cheatScope],
  );
  useLockdown({
    locked: p.lockdown ?? true,
    onCheat: handleCheat,
  });
  // Background integrity snapshots: one frame every 10-15 minutes, logged
  // locally and forwarded to the invigilator. Silent by design — a blocked or
  // missing camera must never interrupt the attempt.
  useProctorSnapshots({
    attemptId: p.attemptId,
    active: p.proctoring === true && !!p.attemptId,
    onEvent: p.onSecurityEvent,
  });

  // Forward-ref for automatic submission on 3 strikes or proctor termination
  const doSubmitRef = useRef<(auto: boolean) => Promise<void>>(() => Promise.resolve());

  const activeRoomPin =
    p.roomPin ||
    (typeof sessionStorage !== "undefined"
      ? sessionStorage.getItem(`bestway.live_pin.${p.attemptId}`) ||
        sessionStorage.getItem("bestway.active_live_pin") ||
        undefined
      : undefined);

  // Desktop Anti-Cheat Kiosk Guard & Real-Time Telemetry (Phase 30)
  const antiCheat = useAntiCheatGuard({
    enabled: p.lockdown ?? true,
    attemptId: p.attemptId,
    roomPin: activeRoomPin,
    currentQuestion: 1,
    currentSection: p.skill,
    timeRemaining: undefined,
    maxStrikes: 3,
    onViolation: (_strikes, _reason) => {
      p.onCheat?.("window:blur");
      void logLockdownEvent(p.attemptId, "window:blur", undefined, cheatScope).catch(() => undefined);
    },
    onTerminated: () => {
      void doSubmitRef.current(true);
    },
  });


  const currentAccountId = useSessionStore((s) => s.profile?.id ?? null);
  const versioned = p.parts.some((part) => part.questions.some((q) => q.guidance));
  const writableIds = useMemo(
    () => new Set(p.parts.flatMap((part) => part.questions.map((q) => q.id))),
    [p.parts],
  );
  const [partIdx, setPartIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>(() => {
    // Merge the persisted offline queue: only ids that were still unsaved
    // (dirty) overlay the server snapshot — saved answers are authoritative.
    try {
      return restoreAnswers(
        p.initialAnswers,
        loadQueue(p.attemptId, useSessionStore.getState().profile?.id ?? null),
        versioned ? writableIds : undefined,
      );
    } catch {
      return p.initialAnswers;
    }
  });
  const [audioDone, setAudioDone] = useState<Record<string, boolean>>(() => p.initialAudioDone ?? {});
  useEffect(() => {
    const saved = (event: Event) => { const detail=(event as CustomEvent<{attemptId:string;questionId:string}>).detail; if(detail?.attemptId===p.attemptId) setAudioDone((previous)=>({...previous,[detail.questionId]:true})); };
    window.addEventListener('multilevel:recording-uploaded',saved); return()=>window.removeEventListener('multilevel:recording-uploaded',saved);
  },[p.attemptId]);
  // An uploaded take makes its question answered: keep the palette, the part
  // counters and the submit summary in sync with the recordings the parent
  // has already stored on the server.
  const initialAudioDone = p.initialAudioDone;
  useEffect(() => {
    setAudioDone((previous) => mergeAudioDone(previous, initialAudioDone));
  }, [initialAudioDone]);
  const [flags, setFlags] = useState<Record<string, boolean>>(() => ({}));
  const [currentQ, setCurrentQ] = useState(0);
  const [fontSize, setFontSize] = useState(17);
  // Follows the app theme (dark shell) unless the student picked another
  // contrast; the choice is remembered for the next section.
  const [contrastTheme, setContrastThemeState] = useState<ContrastTheme>(() => getExamTheme());
  const setContrastTheme = useCallback((next: ContrastTheme | ((c: ContrastTheme) => ContrastTheme)) => {
    setContrastThemeState((current) => {
      const value = typeof next === "function" ? next(current) : next;
      setExamTheme(value);
      return value;
    });
  }, []);
  const dark = contrastTheme === "dark";
  const [simulatorMode, setSimulatorMode] = useState<SimulatorMode>(
    () => p.simulatorMode ?? (versioned ? "dtm" : "cdi"),
  );
  const [helpOpen, setHelpOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [volume, setVolumeState] = useState(() => getVolume());
  const [saveState, setSaveState] = useState<SaveState>("checking");
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timeUp, setTimeUp] = useState(false);
  const [leftWidth, setLeftWidth] = useState(() => readSplit(p.attemptId));
  const [staleConflicts, setStaleConflicts] = useState<Record<string, { local: string; server: string }>>({});

  const dirty = useRef<Set<string>>(
    new Set(
      (() => {
        try {
          return loadQueue(p.attemptId, useSessionStore.getState().profile?.id ?? null).dirty.filter(
            (id) => !versioned || writableIds.has(id),
          );
        } catch {
          return [];
        }
      })(),
    ),
  );
  const editedAtRef = useRef<Record<string, number>>({});
  const localDurabilityRef = useRef<AnswerDurabilityState>("locally_persisted");
  const answersRef = useRef(answers);
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);
  const persistTimer = useRef<number | null>(null);

  // Multilevel writes synchronously so a section remount or immediate reload
  // cannot cancel the last keystroke's persistence timer.
  function persistQueue(): boolean {
    if (persistTimer.current) window.clearTimeout(persistTimer.current);
    try {
      if (dirty.current.size === 0) localStorage.removeItem(queueKey(p.attemptId));
      else {
        const snap: Record<string, string> = {};
        for (const id of dirty.current) snap[id] = answersRef.current[id] ?? "";
        localStorage.setItem(
          queueKey(p.attemptId),
          JSON.stringify({
            ...(currentAccountId ? { accountId: currentAccountId } : {}),
            answers: snap,
            dirty: [...dirty.current],
          }),
        );
      }
      return true;
    } catch {
      return false;
    }
  }

  // Offline-first restore: an answer given while the connection was down lives
  // only in the local mirror, so bring it back into the exam. The server
  // snapshot is older than unacknowledged local edits.
  const recoveredRef = useRef(false);
  useEffect(() => {
    if (recoveredRef.current || !p.attemptId) return;
    let alive = true;
    void (async () => {
      try {
        const result = await readPendingAnswersStrict(p.attemptId, currentAccountId);
        if (!alive) return;
        recoveredRef.current = true;
        if (!result.ok) {
          localDurabilityRef.current = "persistence_failed";
          setSaveState("persistence_failed");
          setError(
            `Local offline storage could not be read (${result.error ?? "read failed"}). Keep this window open and verify your answers.`,
          );
        }
        const pending = result.answers;
        if (pending.length === 0) {
          if (result.ok) setSaveState(dirty.current.size ? "saving" : "saved");
          return;
        }
        const restored: Record<string, string> = {};
        for (const item of pending) {
          if (versioned && !writableIds.has(item.questionId)) continue;
          if (typeof item.editedAt === "number") editedAtRef.current[item.questionId] = item.editedAt;
          // Do not overwrite edits typed while IndexedDB recovery was pending.
          if (dirty.current.has(item.questionId)) continue;
          restored[item.questionId] = item.response;
        }
        const ids = Object.keys(restored);
        if (ids.length === 0) {
          if (result.ok) setSaveState(dirty.current.size ? "saving" : "saved");
          return;
        }
        answersRef.current = { ...answersRef.current, ...restored };
        for (const id of ids) dirty.current.add(id);
        setAnswers((current) => ({ ...current, ...restored }));
        if (result.ok) setSaveState("saving");
        persistQueue();
      } catch {
        if (alive) {
          localDurabilityRef.current = "persistence_failed";
          setSaveState("persistence_failed");
        }
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per attempt mount to restore pending offline edits
  }, [p.attemptId, p.initialAnswers, versioned, writableIds, currentAccountId]);

  useEffect(
    () => () => {
      if (persistTimer.current) window.clearTimeout(persistTimer.current);
      if (flushTimer.current) window.clearTimeout(flushTimer.current);
    },
    [],
  );
  const flushTimer = useRef<number | null>(null);

  // Debounced autosave: flush ~800ms after the last keystroke (batched via
  // /answers), on top of the 15s interval + part-change + submit flushes.
  function scheduleFlush() {
    if (flushTimer.current) window.clearTimeout(flushTimer.current);
    flushTimer.current = window.setTimeout(() => {
      void flush().catch(() => undefined);
    }, 800);
  }
  const submittingRef = useRef(false);
  const submittedRef = useRef(false);
  const dividerRef = useRef<HTMLDivElement | null>(null);

  // Clock skew measured once from the server timestamp in the start payload.
  const offsetMs = useMemo(() => serverOffsetMs(p.serverTime), [p.serverTime]);
  const [remaining, setRemaining] = useState<number | null>(() =>
    remainingMs(p.deadlineIso, offsetMs),
  );

  const allQuestions = useMemo(() => p.parts.flatMap((part) => part.questions), [p.parts]);
  const total = allQuestions.length;
  const answeredArr = useMemo(
    () => allQuestions.map((q) => isAnswered(answers[q.id], audioDone[q.id] ?? false)),
    [allQuestions, answers, audioDone],
  );
  const flaggedArr = useMemo(() => allQuestions.map((q) => flags[q.id] ?? false), [allQuestions, flags]);
  const uploadNotes = useMemo(() => {
    const out: Record<string, string> = {};
    if (!p.speakNote) return out;
    for (const q of allQuestions) {
      const note = p.speakNote(q.id);
      if (note) out[q.id] = note;
    }
    return out;
  }, [allQuestions, p]);

  const part = p.parts[partIdx] ?? null;
  const viewportWidth = useViewportWidth();
  const isMapMatching = Boolean(
    part?.imageUrl &&
      (part.questions.some((q) => q.kind === "map_label") ||
        part.label.toLowerCase().includes("part 4") ||
        part.label.toLowerCase().includes("map")),
  );
  const hasPassageOrSplitMaterial = Boolean(
    part?.passageText ||
      isMapMatching ||
      (p.skill === "writing" && part?.instructions),
  );
  const layout = examLayout(hasPassageOrSplitMaterial, viewportWidth, simulatorMode);
  const split = layout === "split";

  // ---- autosave (debounced per answer, bulk flush, offline queue) ----
  const saveInFlight = useRef<Promise<void> | null>(null);
  const flush = useCallback(async function flushQueue(): Promise<void> {
    if (saveInFlight.current) { await saveInFlight.current; return flushQueue(); }
    const ids = [...dirty.current];
    if (ids.length === 0) return;
    setSaveState("saving");
    const payload = ids.map((id) => ({
      questionId: id,
      response: answersRef.current[id] ?? "",
      editedAt: editedAtRef.current[id] ?? (Date.now() + offsetMs),
    }));
    const operation = (async () => {
    try {
      let bulkResult: { stale?: Record<string, string> } | void = undefined;
      if (payload.length === 1) await p.saveOne(payload[0].questionId, payload[0].response);
      else bulkResult = await p.saveMany(payload);
      const staleMap = bulkResult && typeof bulkResult === "object" && bulkResult.stale && typeof bulkResult.stale === "object"
        ? bulkResult.stale
        : null;
      const acknowledgedItems: Array<{ questionId: string; response: string }> = [];
      for (const item of payload) {
        if (staleMap && item.questionId in staleMap) {
          setStaleConflicts((prev) => ({
            ...prev,
            [item.questionId]: { local: item.response, server: staleMap[item.questionId] },
          }));
          continue;
        }
        if (answersRef.current[item.questionId] === item.response) {
          dirty.current.delete(item.questionId);
        }
        acknowledgedItems.push({ questionId: item.questionId, response: item.response });
      }
      persistQueue();
      // The server holds these now — drop the offline mirror entries.
      if (acknowledgedItems.length > 0) {
        void resolvePendingAnswers(p.attemptId, acknowledgedItems).catch(() => undefined);
      }
      if (staleMap && Object.keys(staleMap).length > 0) {
        localDurabilityRef.current = "conflict_detected";
        setSaveState("conflict_detected");
        return;
      }
      if (dirty.current.size === 0) {
        try {
          localStorage.removeItem(queueKey(p.attemptId));
        } catch {
          /* ignore */
        }
        localDurabilityRef.current = "server_acknowledged";
        setSaveState(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "saved");
      }
    } catch (e) {
      const code = errorCode(e);
      if (code === "MOCK_TIME_UP" || code === "TEST_TIME_UP" || code === "MOCK_SECTION_TIME_UP") {
        void recordUnacceptedAnswers(
          p.attemptId,
          payload.map(({ questionId, response }) => ({ questionId, response })),
          String(code),
        ).catch(() => undefined);
        setError(
          "The server deadline expired before your latest offline edits could be accepted. Unaccepted local edits were preserved for audit.",
        );
      }
      for (const id of ids) dirty.current.add(id);
      const queueOk = persistQueue();
      if (!queueOk && (localDurabilityRef.current === "memory_only" || localDurabilityRef.current === "persistence_failed")) {
        setSaveState(localDurabilityRef.current);
      } else {
        setSaveState(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "error");
      }
      notifyExamAuthIssue(e);
      throw e;
    }
    })();
    saveInFlight.current = operation;
    try { await operation; } finally { saveInFlight.current = null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- persistQueue reads stable refs
  }, [p, offsetMs]);

  useEffect(() => {
    const handleOnline = () => {
      void flush().catch(() => undefined);
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [p.attemptId, p.saveMany, flush]);

  function setAnswer(qid: string, value: string, immediate = false) {
    if (submittingRef.current || submittedRef.current) return;
    const editedAt = Date.now() + offsetMs;
    editedAtRef.current[qid] = editedAt;
    answersRef.current = { ...answersRef.current, [qid]: value };
    dirty.current.add(qid);
    setStaleConflicts((prev) => {
      if (!(qid in prev)) return prev;
      const next = { ...prev };
      delete next[qid];
      return next;
    });
    const queueOk = persistQueue();
    // Mirror every answer locally the moment it is typed, before any request:
    // this survives a reload or a crash with no network at all.
    void cacheAnswerDurable(p.attemptId, qid, value, {
      editedAt,
      accountId: currentAccountId ?? undefined,
    }).then((res) => {
      if (!res.ok) {
        const nextState = res.state === "memory_only" && !queueOk ? "memory_only" : !queueOk ? "persistence_failed" : "locally_persisted";
        localDurabilityRef.current = nextState;
        if (nextState === "memory_only" || nextState === "persistence_failed") {
          setSaveState(nextState);
          setError(
            `Disk storage unavailable (${res.error ?? "quota/error"}). Answers are in memory only — do not close the app until online sync succeeds.`,
          );
        }
      } else {
        localDurabilityRef.current = "locally_persisted";
      }
    }).catch(() => undefined);
    setAnswers((a) => (a[qid] === value ? a : { ...a, [qid]: value }));
    if (allQuestions.some((q) => q.guidance)) { setSaveState('saving'); scheduleFlush(); return; }
    if (immediate) {
      setSaveState("saving");
      void flush().catch((e: unknown) => {
        if (!notifyExamAuthIssue(e)) setError(friendlyError(e));
      });
    } else {
      dirty.current.add(qid);
      setSaveState("saving");
      persistQueue();
      scheduleFlush();
    }
  }

  // Background sync worker: flush the queue immediately, then every 10s, and
  // the instant connectivity returns. A failing flush is silent (the answers
  // stay mirrored locally) — the indicator just shows they are not saved yet.
  useEffect(() => {
    return startOfflineSync({
      attemptId: p.attemptId,
      flush: () => flush(),
      onState: (state) => {
        if (localDurabilityRef.current === "memory_only" || localDurabilityRef.current === "persistence_failed") {
          if (dirty.current.size > 0) {
            setSaveState(localDurabilityRef.current);
            return;
          }
        }
        if (localDurabilityRef.current === "conflict_detected" && Object.keys(staleConflicts).length > 0) {
          setSaveState("conflict_detected");
          return;
        }
        if (state === "offline") setSaveState("offline");
        else if (state === "pending") {
          if (saveInFlight.current) setSaveState("saving");
          else if (dirty.current.size > 0) setSaveState("error");
          else if (!recoveredRef.current) setSaveState("checking");
        }
        else if (recoveredRef.current && dirty.current.size === 0) {
          setSaveState(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "saved");
        }
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- staleConflicts checked for sync indicator only
  }, [flush, p.attemptId]);

  // ---- countdown (server-corrected) + auto-submit ----
  const doSubmit = useCallback(
    async (auto: boolean) => {
      if (submittingRef.current || submittedRef.current) return;
      submittingRef.current = true;
      setSubmitting(true);
      setSaveState("submitting");
      setError(null);
      try {
        // Flush every unsaved draft first: the server must hold the final
        // answers before the submit call is made.
        await flushBeforeSubmission(flush, { versioned, auto }, (e) => setError(friendlyError(e)));
        submittedRef.current = true;
        const outcome = await p.submit();
        if (outcome === 'advanced') {
          // Section transition in full_test: keep attempt cache, security trail, and kiosk lock active.
          submittedRef.current = false;
          submittingRef.current = false;
          setSubmitting(false);
          setSaveState("saved");
          return;
        }
        // The attempt is handed in: forget the local copies of its exam, its
        // mirrored answers and its security trail so the next attempt starts clean.
        void clearAttemptCache(p.attemptId).catch(() => undefined);
        void clearSecurityLog(p.attemptId).catch(() => undefined);
        // Submission succeeded (and navigation is in flight) — drop the kiosk
        // lockdown immediately instead of waiting for the runner to unmount.
        releaseKioskLockdown();
      } catch (e) {
        submittedRef.current = false;
        submittingRef.current = false;
        setSubmitting(false);
        if (!notifyExamAuthIssue(e)) setError(friendlyError(e));
        else setError("Session expired — sign in again to finish submitting. Your answers are queued.");
      }
    },
    [flush, p, versioned],
  );

  useEffect(() => {
    doSubmitRef.current = doSubmit;
  }, [doSubmit]);

  /** Manual submit opens the confirmation summary; the timer submits directly. */
  const requestSubmit = useCallback(() => {
    if (submittingRef.current || submittedRef.current) return;
    if (total === 0) {
      setError("Savollar mavjud emas yoki yuklanmadi (0/0). Topshirish imkonsiz.");
      return;
    }
    setConfirmOpen(true);
  }, [total]);

  useEffect(() => {
    if (p.deadlineIso == null) return;
    const refreshRemaining = () => {
      const r = remainingMs(p.deadlineIso, offsetMs);
      setRemaining(r);
      if (r != null) {
        void cacheTimerSeconds(p.attemptId, Math.max(0, Math.floor(r / 1000))).catch(() => undefined);
      }
      if (r != null && r <= 0 && !submittingRef.current && !submittedRef.current) {
        setTimeUp(true);
        void doSubmit(true);
      }
      return r;
    };
    refreshRemaining();
    const stopMonitor = startDeadlineMonitor(refreshRemaining, () => {
      setTimeUp(true);
      void doSubmit(true);
    });
    // Immediate resync after minimize, restore, or OS sleep/suspend.
    const onWake = () => {
      if (document.visibilityState === "visible") refreshRemaining();
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", refreshRemaining);
    return () => {
      stopMonitor();
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", refreshRemaining);
    };
  }, [p.deadlineIso, offsetMs, doSubmit, p.attemptId]);

  // ---- navigation ----
  function gotoPart(i: number, qGlobal?: number) {
    const clamped = Math.min(Math.max(0, i), p.parts.length - 1);
    setPartIdx(clamped);
    if (qGlobal != null) {
      setCurrentQ(qGlobal);
      requestAnimationFrame(() => {
        document.getElementById(`q-${allQuestions[qGlobal]?.number}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }

  function jumpQ(globalIndex: number) {
    let acc = 0;
    for (let i = 0; i < p.parts.length; i++) {
      const len = p.parts[i].questions.length;
      if (globalIndex < acc + len) {
        gotoPart(i, globalIndex);
        return;
      }
      acc += len;
    }
  }

  function stepPart(dir: -1 | 1) {
    const next = Math.min(p.parts.length - 1, Math.max(0, partIdx + dir));
    if (next === partIdx) return;
    void flush().catch((e: unknown) => setError(friendlyError(e)));
    setPartIdx(next);
    // Focus the first question of the new part.
    let acc = 0;
    for (let i = 0; i < next; i++) acc += p.parts[i].questions.length;
    setCurrentQ(acc);
    window.scrollTo({ top: 0 });
  }

  function toggleFlagById(qid: string) {
    setFlags((f) => ({ ...f, [qid]: !f[qid] }));
  }

  // ---- volume mirror (TopBar slider <-> engine) ----
  useEffect(() => {
    const onVol = (e: Event) => setVolumeState((e as CustomEvent<number>).detail);
    window.addEventListener(VOLUME_EVENT, onVol);
    return () => window.removeEventListener(VOLUME_EVENT, onVol);
  }, []);

  // ---- draggable divider ----
  useEffect(() => {
    const bar = dividerRef.current;
    if (!bar) return;
    let dragging = false;
    const pct = (clientX: number) => {
      const box = bar.parentElement?.getBoundingClientRect();
      if (!box || box.width <= 0) return;
      setLeftWidth(Math.min(70, Math.max(30, Math.round(((clientX - box.left) / box.width) * 100))));
    };
    const move = (e: MouseEvent) => dragging && pct(e.clientX);
    const touch = (e: TouchEvent) => {
      if (dragging && e.touches[0]) pct(e.touches[0].clientX);
    };
    const down = (e: MouseEvent) => {
      e.preventDefault();
      dragging = true;
    };
    const up = () => {
      dragging = false;
    };
    bar.addEventListener("mousedown", down);
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    window.addEventListener("touchmove", touch, { passive: true });
    window.addEventListener("touchend", up);
    return () => {
      bar.removeEventListener("mousedown", down);
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      window.removeEventListener("touchmove", touch);
      window.removeEventListener("touchend", up);
    };
  }, [split]);

  // Remember the pane split per attempt: it is a study preference, so it must
  // survive part navigation and a reload. Debounced — a drag must not write on
  // every frame.
  useEffect(() => {
    const id = window.setTimeout(() => writeSplit(p.attemptId, leftWidth), 300);
    return () => window.clearTimeout(id);
  }, [leftWidth, p.attemptId]);

  // Keyboard exam navigation: Alt+ArrowLeft/Right steps questions, Alt+F flags current question.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || total === 0) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        jumpQ(Math.min(total - 1, currentQ + 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        jumpQ(Math.max(0, currentQ - 1));
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        const q = allQuestions[currentQ];
        if (q) toggleFlagById(q.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- uses currentQ/total/allQuestions
  }, [currentQ, total, allQuestions]);

  const examPhase: ExamPhase = useMemo(() => {
    let phase: ExamPhase = "loading";
    phase = transitionExamPhase(phase, "RECOVER_START");
    if (recoveredRef.current) phase = transitionExamPhase(phase, "RECOVER_DONE");
    if (saveState === "offline") phase = transitionExamPhase(phase, "DISCONNECT");
    if (submitting) phase = transitionExamPhase(phase, "SUBMIT_START");
    if (submittedRef.current) phase = transitionExamPhase(phase, "SUBMIT_COMPLETE");
    return phase;
  }, [saveState, submitting]);

  if (!part) {
    return (
      <section className="exam-empty">
        <p>This section has no parts yet.</p>
      </section>
    );
  }

  const gapped = hasGappedDocument(part.contentHtml);
  const gappedNums = gapped && part.contentHtml ? new Set(gapNumbersIn(part.contentHtml)) : new Set<number>();
  const cardQuestions = gapped ? part.questions.filter((q) => !gappedNums.has(q.number)) : part.questions;

  return (
    <div
      className="exam-shell"
      onContextMenu={(e) => e.preventDefault()}
      data-exam-theme={contrastTheme === "standard" ? "light" : contrastTheme}
      data-contrast-theme={contrastTheme}
      data-simulator-mode={simulatorMode}
      data-exam-phase={examPhase}
    >
      <TopBar
        back={p.onBack ? { label: "Sections", onClick: p.onBack } : null}
        candidateName={p.candidateName}
        sectionTitle={p.sectionTitle}
        partLabel={part.label}
        skill={p.skill}
        remainingMs={remaining}
        timeUp={timeUp}
        volumeVisible={p.showVolume}
        volume={volume}
        onVolume={(v) => setVolume(v)}
        fontSize={fontSize}
        onFontSize={(px) => setFontSize(Math.min(20, Math.max(14, px)))}
        dark={dark}
        onToggleDark={() => setContrastTheme((c) => (c === "dark" ? "standard" : "dark"))}
        contrastTheme={contrastTheme}
        onContrastThemeChange={setContrastTheme}
        simulatorMode={simulatorMode}
        onSimulatorModeChange={setSimulatorMode}
        noteOpen={noteOpen}
        onToggleNote={() => setNoteOpen((v) => !v)}
        saveState={saveState}
        onRetrySave={() => { void flush().catch(() => undefined); }}
        onHelp={() => setHelpOpen(true)}
        onExit={p.onExit}
        onSubmit={requestSubmit}
        partsNav={{
          parts: p.parts.map((prt, i) => ({ label: prt.label, active: i === partIdx })),
          onSelect: (idx) => gotoPart(idx),
        }}
      />

      {timeUp && (
        <p className="exam-timeup" role="alert">
          Time is up — submitting now. Your saved answers are safe.
        </p>
      )}

      {part?.audioUrl && (
        <div className="shrink-0 border-b border-[var(--ex-line)] bg-[var(--ex-pane)] px-4 py-2 z-20">
          {part.multilevelAudio ? (
            <MultilevelListening
              key={`${part.multilevelAudio.attemptId}:${part.multilevelAudio.groupId}`}
              prepare={() => post<MediaPhase>(`/mock/attempts/${part.multilevelAudio!.attemptId}/listening/${part.multilevelAudio!.groupId}/prepare`, {})}
              play={() => post<MediaPhase>(`/mock/attempts/${part.multilevelAudio!.attemptId}/listening/${part.multilevelAudio!.groupId}/play`, {})}
              load={() => fetchAuthenticatedMedia(part.audioUrl!)}
            />
          ) : (
            <ListeningEngine
              src={part.audioUrl}
              title={part.title ?? part.label}
              strict={part.strictAudio}
              playbackKey={`${p.attemptId}:${part.key}`}
              {...(part.audioStartSec != null ? { audioStartSec: part.audioStartSec } : {})}
              {...(part.stimulusRef != null ? { stimulusRef: part.stimulusRef } : {})}
              onReviewComplete={() => stepPart(1)}
            />
          )}
        </div>
      )}

      {p.skill === "speaking" && <MicCheck />}

      <main className="exam-body">
        <ErrorBoundary fallbackTitle={`Part ${partIdx + 1} savollarini ko'rsatishda xatolik yuz berdi`}>
          {split ? (
          <div className="exam-split" style={{ gridTemplateColumns: splitColumns(leftWidth) }}>
            <div className="exam-pane exam-pane-left">
              <div className="exam-pane-head">
                <span>{part.title ?? part.label}</span>
                <button type="button" onClick={() => setNoteOpen((v) => !v)} aria-pressed={noteOpen} className="exam-btn-ghost exam-btn-xs">
                  {noteOpen ? "Hide notes" : "Notes"}
                </button>
              </div>
              <div className="exam-pane-scroll">
                {part.passageText ? (
                  <PassagePane
                    partKey={part.key}
                    passageText={part.passageText}
                    fontSize={fontSize}
                    storageKey={p.storageKey}
                    onPersist={p.persistMarks}
                    noteOpen={noteOpen}
                    onToggleNote={() => setNoteOpen((v) => !v)}
                  />
                ) : isMapMatching && part.imageUrl ? (
                  <div className="flex flex-col items-center justify-center p-4">
                    <BlobImage
                      src={part.imageUrl}
                      alt="Map / Diagram"
                      className="exam-figure max-h-[75vh] w-auto object-contain rounded-xl border border-white/10"
                    />
                    {part.instructions && (
                      <p className="exam-group-instr mt-3" style={{ fontSize }}>
                        {part.instructions}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {part.instructions && (
                      <p className="exam-group-instr" style={{ fontSize }}>
                        {part.instructions}
                      </p>
                    )}
                    <PassagePane
                      partKey={part.key}
                      passageText={part.instructions ?? `${part.label} stimulus & margin notes.`}
                      fontSize={fontSize}
                      storageKey={p.storageKey}
                      onPersist={p.persistMarks}
                      noteOpen={noteOpen}
                      onToggleNote={() => setNoteOpen((v) => !v)}
                    />
                  </div>
                )}
              </div>
            </div>
            <div
              ref={dividerRef}
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label="Resize panes"
              aria-valuenow={leftWidth}
              aria-valuemin={SPLIT_MIN}
              aria-valuemax={SPLIT_MAX}
              aria-valuetext={splitValueText(leftWidth)}
              title="Drag to resize · arrow keys to nudge · double-click to reset"
              onDoubleClick={() => setLeftWidth(SPLIT_DEFAULT)}
              onKeyDown={(e) => {
                const next = nudgeSplit(e.key, leftWidth);
                if (next === leftWidth) return;
                e.preventDefault();
                setLeftWidth(next);
              }}
              className="exam-divider"
            />
            <div className="exam-pane exam-pane-right">
              <div className="exam-pane-scroll">
                <PartQuestions
                  part={part}
                  attemptId={p.attemptId}
                  gapped={gapped}
                  cardQuestions={cardQuestions}
                  answers={answers}
                  flags={flags}
                  uploadNotes={uploadNotes}
                  fontSize={fontSize}
                  hideAudio={Boolean(part?.audioUrl)}
                  isMapMatching={isMapMatching}
                  onAnswer={setAnswer}
                  onToggleFlag={toggleFlagById}
                  onSpeakBlob={p.onSpeakBlob}
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="exam-single">
            {layout === "stacked" && part.passageText && (
              <section className="exam-stack-passage" aria-label="Passage">
                <div className="exam-pane-head">
                  <span>{part.title ?? part.label}</span>
                  <button
                    type="button"
                    onClick={() => setNoteOpen((v) => !v)}
                    aria-pressed={noteOpen}
                    className="exam-btn-ghost exam-btn-xs"
                  >
                    {noteOpen ? "Hide notes" : "Notes"}
                  </button>
                </div>
                <div className="exam-stack-passage-body">
                  <PassagePane
                    partKey={part.key}
                    passageText={part.passageText}
                    fontSize={fontSize}
                    storageKey={p.storageKey}
                    onPersist={p.persistMarks}
                    noteOpen={noteOpen}
                    onToggleNote={() => setNoteOpen((v) => !v)}
                  />
                </div>
              </section>
            )}
            <PartQuestions
              part={part}
              attemptId={p.attemptId}
              gapped={gapped}
              cardQuestions={cardQuestions}
              answers={answers}
              flags={flags}
              uploadNotes={uploadNotes}
              fontSize={fontSize}
              hideAudio={Boolean(part?.audioUrl)}
              isMapMatching={false}
              onAnswer={setAnswer}
              onToggleFlag={toggleFlagById}
              onSpeakBlob={p.onSpeakBlob}
            />
          </div>
        )}
        </ErrorBoundary>
      </main>

      {Object.keys(staleConflicts).length > 0 && (
        <div role="alert" className="mx-4 mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
          <p className="font-bold text-[color:var(--ex-flag)]">
            Sync conflict detected: a newer answer was saved on the server from another session.
          </p>
          <div className="mt-2 space-y-1.5">
            {Object.entries(staleConflicts).map(([qid, pair]) => (
              <div key={qid} className="flex flex-wrap items-center justify-between gap-2 rounded bg-black/20 px-2.5 py-1.5">
                <span className="truncate">
                  Q{allQuestions.find((q) => q.id === qid)?.number ?? qid}: Server="{pair.server.slice(0, 60)}" vs Local="{pair.local.slice(0, 60)}"
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    className="rounded bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white"
                    onClick={() => {
                      answersRef.current = { ...answersRef.current, [qid]: pair.server };
                      setAnswers((prev) => ({ ...prev, [qid]: pair.server }));
                      dirty.current.delete(qid);
                      persistQueue();
                      void resolvePendingAnswers(p.attemptId, [{ questionId: qid, response: pair.local }]).catch(() => undefined);
                      setStaleConflicts((prev) => {
                        const next = { ...prev };
                        delete next[qid];
                        if (Object.keys(next).length === 0) {
                          localDurabilityRef.current = "server_acknowledged";
                          setSaveState("saved");
                        }
                        return next;
                      });
                    }}
                  >
                    Use server answer
                  </button>
                  <button
                    type="button"
                    className="rounded bg-amber-600 px-2 py-0.5 text-[11px] font-semibold text-white"
                    onClick={() => setAnswer(qid, pair.local, true)}
                  >
                    Keep mine &amp; overwrite
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="exam-error">
          {error}
        </p>
      )}

      <BottomNav
        parts={p.parts.map((x) => ({
          label: x.label,
          answered: x.questions.filter((q) => isAnswered(answers[q.id], audioDone[q.id] ?? false)).length,
          total: x.questions.length,
        }))}
        currentPart={partIdx}
        onPart={(i) => gotoPart(i)}
        answered={answeredArr}
        flagged={flaggedArr}
        currentQ={currentQ}
        onJumpQ={jumpQ}
        onToggleFlag={(gi) => {
          const q = allQuestions[gi];
          if (q) toggleFlagById(q.id);
        }}
        onPrev={() => stepPart(-1)}
        onNext={() => {
          const nxt = nextUnanswered(total, currentQ, answeredArr);
          if (nxt != null) jumpQ(nxt);
          else stepPart(1);
        }}
        canPrev={partIdx > 0}
        isLastPart={partIdx >= p.parts.length - 1}
        submitting={submitting}
        submitLabel={p.submitLabel}
        onSubmit={requestSubmit}
        simulatorMode={simulatorMode}
      />

      <SubmitConfirmModal
        open={confirmOpen}
        answered={answeredArr.filter(Boolean).length}
        total={total}
        flagged={flaggedArr.filter(Boolean).length}
        unansweredNumbers={allQuestions.filter((_, i) => !answeredArr[i]).map((q) => q.number)}
        questions={allQuestions.map((q, i) => ({
          number: q.number,
          globalIndex: i,
          answered: Boolean(answeredArr[i]),
          flagged: Boolean(flaggedArr[i]),
        }))}
        onJumpToQuestion={(_num, idx) => jumpQ(idx)}
        submitting={submitting}
        submitLabel={p.submitLabel}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          void doSubmit(false);
        }}
      />

      {helpOpen && (
        <div className="exam-help" role="dialog" aria-label="Exam help" onClick={() => setHelpOpen(false)}>
          <div className="exam-help-card" onClick={(e) => e.stopPropagation()}>
            <h2>How this exam works</h2>
            <ul>
              <li>Use the number buttons below to jump between questions.</li>
              <li>Flag questions to review them before submitting.</li>
              <li>Answers save automatically — watch the Saved indicator.</li>
              <li>Listening audio in timed sections plays once only.</li>
            </ul>
            <button type="button" onClick={() => setHelpOpen(false)} className="exam-btn-primary">
              Close
            </button>
          </div>
        </div>
      )}

      {/* Multi-Monitor Alert Block */}
      {antiCheat.hasMultiMonitor && (
        <div
          className="fixed inset-0 z-[999999] flex items-center justify-center bg-black/95 p-4 backdrop-blur-lg"
          role="alertdialog"
        >
          <div className="w-full max-w-md rounded-3xl border border-amber-500/50 bg-[#0B0F17] p-8 text-center text-white shadow-2xl">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
              <svg className="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
                <line x1="8" y1="21" x2="16" y2="21" />
                <line x1="12" y1="17" x2="12" y2="21" />
              </svg>
            </div>
            <h3 className="text-xl font-bold text-white mb-2">Qo'shimcha Monitor Aniqlondi</h3>
            <p className="text-xs text-gray-300 leading-relaxed mb-6">
              Imtihon faqat 1 ta monitor bilan o'tkaziladi. Iltimos, ikkinchi monitorni uzing!
            </p>
            <button
              type="button"
              onClick={() => void antiCheat.recheckMonitors()}
              className="w-full rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-3 px-6 shadow-lg transition cursor-pointer"
            >
              Qayta tekshirish
            </button>
          </div>
        </div>
      )}

      <AntiCheatWarningModal
        isOpen={antiCheat.isWarningOpen}
        strikesCount={antiCheat.strikesCount}
        maxStrikes={3}
        countdown={antiCheat.countdown}
        isTerminated={antiCheat.isTerminated}
        onDismiss={antiCheat.dismissWarning}
      />
    </div>
  );
}

/** Per-part material + questions (split right pane or single column). */
export function PartQuestions(props: {
  part: UIPart;
  attemptId?: string;
  gapped: boolean;
  cardQuestions: UIPart["questions"];
  answers: Record<string, string>;
  flags: Record<string, boolean>;
  uploadNotes: Record<string, string>;
  fontSize: number;
  hideAudio?: boolean;
  isMapMatching?: boolean;
  onAnswer: (qid: string, value: string, immediate?: boolean) => void;
  onToggleFlag: (qid: string) => void;
  onSpeakBlob?: (qid: string, blob: Blob) => void;
}) {
  const { part } = props;
  const onAnswer = props.onAnswer;
  const questionsById = new Map(part.questions.map((q) => [q.id, q]));
  return (
    <div>
      {!props.hideAudio && part.audioUrl && (
        part.multilevelAudio ? <MultilevelListening
          key={`${part.multilevelAudio.attemptId}:${part.multilevelAudio.groupId}`}
          prepare={() => post<MediaPhase>(`/mock/attempts/${part.multilevelAudio!.attemptId}/listening/${part.multilevelAudio!.groupId}/prepare`, {})}
          play={() => post<MediaPhase>(`/mock/attempts/${part.multilevelAudio!.attemptId}/listening/${part.multilevelAudio!.groupId}/play`, {})}
          load={() => fetchAuthenticatedMedia(part.audioUrl!)}
        /> : <ListeningEngine
          src={part.audioUrl}
          title={part.title ?? part.label}
          strict={part.strictAudio}
          playbackKey={props.attemptId ? `${props.attemptId}:${part.key}` : undefined}
          {...(part.audioStartSec != null ? { audioStartSec: part.audioStartSec } : {})}
          {...(part.stimulusRef != null ? { stimulusRef: part.stimulusRef } : {})}
        />
      )}
      {part.imageUrl && !props.isMapMatching && !part.questions.some((q) => q.kind === "map_label") && (
        <BlobImage src={part.imageUrl} alt="" className="exam-figure" />
      )}
      {props.gapped && part.contentHtml && (
        <div className="exam-gapped-card">
          <GappedContent
            contentHtml={part.contentHtml}
            questions={part.questions}
            renderGap={({ number, question }) =>
              question ? (
                <span className="exam-gap">
                  <span className="exam-gapnum">{number}</span>
                  <GapInput
                    qid={question.id}
                    number={number}
                    value={props.answers[question.id] ?? ""}
                    wordLimit={questionsById.get(question.id)?.wordLimit ?? null}
                    answerRule={questionsById.get(question.id)?.answerRule}
                    fontSize={props.fontSize}
                    onChange={(v) => onAnswer(question.id, v)}
                  />
                </span>
              ) : (
                <span className="exam-gap-orphan" role="alert">
                  Q{number}
                </span>
              )
            }
          />
        </div>
      )}
      <QuestionGroup
        part={part}
        attemptId={props.attemptId}
        only={props.gapped ? props.cardQuestions : undefined}
        answers={props.answers}
        flags={props.flags}
        uploadNotes={props.uploadNotes}
        fontSize={props.fontSize}
        onAnswer={onAnswer}
        onToggleFlag={props.onToggleFlag}
        onSpeakBlob={props.onSpeakBlob}
      />
    </div>
  );
}

/** Inline gap input with word-limit hint. */
function GapInput(props: {
  qid: string;
  number: number;
  value: string;
  wordLimit: number | null;
  answerRule?: AnswerRule | null;
  fontSize: number;
  onChange: (v: string) => void;
}) {
  const over = exceedsAnswerConstraint(props.value, props);
  return (
    <input
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
      aria-label={`Answer for question ${props.number}`}
      autoComplete="off"
      spellCheck={false}
      aria-invalid={over || undefined}
      title={answerRuleHint(props) ?? undefined}
      className={`exam-gapinput${over ? " exam-input-over" : ""}`}
      style={{ fontSize: props.fontSize }}
    />
  );
}
