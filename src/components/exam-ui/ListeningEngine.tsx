import { useEffect, useRef, useState } from "react";
import { useBlobMedia } from "@/lib/media";
import { getVolume, setVolume, VOLUME_EVENT } from "@/lib/volume";
import { fmtCountdown, parseAudioStartSec } from "./model";

const REVIEW_SEC = 45;

/** Play a short, gentle 520 Hz → 660 Hz test chime through WebAudio at `volume` (0..100). */
export function playHeadphoneTestTone(volume: number): boolean {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;
    const ctx = new AudioCtx();
    const gain = ctx.createGain();
    const level = Math.max(0.02, Math.min(1, volume / 100)) * 0.18;
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(level, ctx.currentTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(520, ctx.currentTime);
    osc.frequency.setValueAtTime(660, ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.48);
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 650);
    return true;
  } catch {
    return false;
  }
}

type Props = {
  /** Remote group audio URL (may include ?attemptId= for replay counting). */
  src: string | null;
  title: string;
  /** Timed exam: play once, no pause/seek, then a review countdown. */
  strict: boolean;
  /** Optional part timestamp in seconds (or via stimulusRef JSON {"startSec": ...}). */
  audioStartSec?: number | null;
  stimulusRef?: string | Record<string, unknown> | null;
  onEnded?: () => void;
  onReviewComplete?: () => void;
};

/**
 * Seek an HTMLAudioElement-like object to the resolved start timestamp (if any).
 * Exported as a pure helper for unit testing.
 */
export function seekAudioToPartStart(
  audio: { currentTime: number } | null | undefined,
  audioStartSec?: number | null,
  stimulusRef?: string | Record<string, unknown> | null,
): number | null {
  const startSec = parseAudioStartSec(audioStartSec, stimulusRef);
  if (startSec == null || !audio) return startSec;
  try {
    audio.currentTime = startSec;
  } catch {
    /* ignore if media not yet seekable */
  }
  return startSec;
}

/**
 * Listening audio engine. Strict mode mirrors the real test (play once,
 * volume only, review countdown, auto-advance hook); practice mode keeps
 * native controls with unlimited replay. Supports single-audio part timestamps.
 */
export default function ListeningEngine({
  src,
  title,
  strict,
  audioStartSec,
  stimulusRef,
  onEnded,
  onReviewComplete,
}: Props) {
  const media = useBlobMedia(src);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [started, setStarted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [ready, setReady] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [reviewLeft, setReviewLeft] = useState<number | null>(null);
  const [vol, setVol] = useState(() => getVolume());
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [toneStatus, setToneStatus] = useState<string | null>(null);
  const doneRef = useRef(false);
  const lastTimeRef = useRef(0);
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  const onReviewRef = useRef(onReviewComplete);
  onReviewRef.current = onReviewComplete;

  const resolvedStartSec = parseAudioStartSec(audioStartSec, stimulusRef);

  useEffect(() => {
    setStarted(false);
    setEnded(false);
    setBuffering(false);
    setReady(false);
    setCurrentTime(0);
    setDuration(0);
    setReviewLeft(null);
    setPlaybackError(null);
    doneRef.current = false;
    lastTimeRef.current = 0;
  }, [src]);

  // Keep local slider and <audio> element synced with TopBar volume slider.
  useEffect(() => {
    const sync = () => {
      const next = getVolume();
      setVol(next);
      if (audioRef.current) audioRef.current.volume = next / 100;
    };
    window.addEventListener(VOLUME_EVENT, sync);
    return () => window.removeEventListener(VOLUME_EVENT, sync);
  }, []);

  // Warn if audio output device disconnects or changes during playback.
  useEffect(() => {
    const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!md || typeof md.addEventListener !== "function") return;
    const onDeviceChange = () => {
      if (started && !ended) {
        setPlaybackError("Audio output device changed. Check your headphones and click Resume if sound stopped.");
      }
    };
    md.addEventListener("devicechange", onDeviceChange);
    return () => md.removeEventListener("devicechange", onDeviceChange);
  }, [started, ended]);

  // When switching parts on a shared single audio track (or when startSec changes),
  // automatically seek to the part's start timestamp.
  useEffect(() => {
    if (resolvedStartSec != null && audioRef.current) {
      seekAudioToPartStart(audioRef.current, resolvedStartSec);
    }
  }, [resolvedStartSec, title, media.url]);

  useEffect(() => {
    if (reviewLeft == null) return;
    if (reviewLeft <= 0) {
      if (!doneRef.current) {
        doneRef.current = true;
        onReviewRef.current?.();
      }
      return;
    }
    const id = window.setTimeout(() => setReviewLeft((v) => (v == null ? v : v - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [reviewLeft]);

  function changeVol(v: number) {
    setVol(v);
    setVolume(v); // syncs the TopBar slider via VOLUME_EVENT
    if (audioRef.current) audioRef.current.volume = v / 100;
  }

  function handleTestSound() {
    const ok = playHeadphoneTestTone(vol);
    setToneStatus(ok ? "Test tone played — adjust volume if needed." : "Audio context unavailable on this device.");
    window.setTimeout(() => setToneStatus(null), 3200);
  }

  async function playOnce() {
    const el = audioRef.current;
    if (!el || started) return;
    setStarted(true);
    setPlaybackError(null);
    try {
      el.volume = getVolume() / 100;
      if (resolvedStartSec != null) {
        seekAudioToPartStart(el, resolvedStartSec);
      }
      await el.play();
    } catch {
      setStarted(false);
      setPlaybackError("Could not start audio playback. Check your sound settings and click Play again.");
    }
  }

  function handleEnded() {
    setEnded(true);
    setBuffering(false);
    onEndedRef.current?.();
    if (strict) setReviewLeft(REVIEW_SEC); // Official 45s review buffer before auto-transition
  }

  function handleLoadedMetadata() {
    setReady(true);
    if (audioRef.current && audioRef.current.duration && !isNaN(audioRef.current.duration)) {
      setDuration(audioRef.current.duration);
    }
    if (resolvedStartSec != null && audioRef.current) {
      seekAudioToPartStart(audioRef.current, resolvedStartSec);
    }
  }

  function handleTimeUpdate() {
    if (!audioRef.current) return;
    const cur = audioRef.current.currentTime;
    setCurrentTime(cur);
    lastTimeRef.current = cur;
    if (audioRef.current.duration && !isNaN(audioRef.current.duration)) {
      setDuration(audioRef.current.duration);
    }
  }

  function handleAudioError(e: React.SyntheticEvent<HTMLAudioElement, Event>) {
    setBuffering(false);
    const mediaError = (e.currentTarget as HTMLAudioElement).error;
    let message = "Audio playback interrupted. Check your headphones or sound settings.";
    if (mediaError) {
      if (mediaError.code === 2) {
        message = "Network error while loading audio. Retrying...";
      } else if (mediaError.code === 3) {
        message = "Audio decode error. Please resume playback.";
      }
    }
    setPlaybackError(message);
  }

  // Anti-tamper: prevent pausing while playing in strict mode
  function handlePause() {
    if (strict && started && !ended && audioRef.current) {
      void audioRef.current.play().catch(() => undefined);
    }
  }

  // Anti-tamper: prevent manual seeking in strict mode
  function handleSeeking() {
    if (strict && started && !ended && audioRef.current) {
      if (Math.abs(audioRef.current.currentTime - lastTimeRef.current) > 2) {
        audioRef.current.currentTime = lastTimeRef.current;
      }
    }
  }

  if (!src) {
    return (
      <p className="exam-audio-empty">
        No audio attached to this part. Answer from the material below.
      </p>
    );
  }
  if (media.loading) {
    return (
      <p className="exam-audio-empty" role="status">
        Loading audio…
      </p>
    );
  }
  if (media.error || !media.url) {
    return (
      <p className="exam-audio-error" role="alert">
        Audio failed to load: {media.error ?? "Unknown media error."}
      </p>
    );
  }

  if (!strict) {
    return (
      <div className="exam-audio">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="exam-audio-title">{title}</p>
          <div className="flex items-center gap-2">
            {resolvedStartSec != null && (
              <span className="text-[11px] font-mono text-[var(--ex-muted)]">
                Part start: {fmtCountdown(resolvedStartSec * 1000)}
              </span>
            )}
            <button type="button" onClick={handleTestSound} className="exam-btn-ghost exam-btn-xs">
              🎧 Test sound
            </button>
          </div>
        </div>
        {toneStatus && (
          <p role="status" className="text-[11px] text-[var(--ex-success)] mt-1">
            {toneStatus}
          </p>
        )}
        {/* eslint-disable-next-line jsx-a11y/media-has-caption -- captions track below */}
        <audio
          ref={audioRef}
          controls
          src={media.url}
          preload="none"
          onLoadedMetadata={handleLoadedMetadata}
          onEnded={handleEnded}
          onError={handleAudioError}
          className="exam-audio-el"
        >
          <track kind="captions" />
        </audio>
      </div>
    );
  }

  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  return (
    <div className="exam-audio exam-audio-strict">
      {/* Hidden element: no native controls means no pause/seek UI. */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- captions track below */}
      <audio
        ref={audioRef}
        src={media.url}
        preload="auto"
        controlsList="nodownload noplaybackrate"
        onLoadedMetadata={handleLoadedMetadata}
        onCanPlay={() => {
          setReady(true);
          setBuffering(false);
        }}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => setBuffering(false)}
        onTimeUpdate={handleTimeUpdate}
        onPause={handlePause}
        onSeeking={handleSeeking}
        onEnded={handleEnded}
        onError={handleAudioError}
        onContextMenu={(e) => e.preventDefault()}
      >
        <track kind="captions" />
      </audio>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <p className="exam-audio-title">{title}</p>
          <span
            className="text-[10px] font-semibold px-2 py-0.5 rounded-full border"
            style={{
              background: buffering ? "var(--ex-warn-bg)" : "var(--ex-success-bg)",
              color: buffering ? "var(--ex-warn)" : "var(--ex-success)",
              borderColor: buffering ? "var(--ex-warn-line)" : "var(--ex-success)",
            }}
            role="status"
          >
            {ended ? "Completed" : buffering ? "Buffering…" : started ? "Playing" : ready ? "Audio ready" : "Preparing…"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {resolvedStartSec != null && (
            <span className="text-[11px] font-mono text-[var(--ex-muted)]">
              Part start: {fmtCountdown(resolvedStartSec * 1000)}
            </span>
          )}
          {!started && (
            <button
              type="button"
              onClick={handleTestSound}
              className="exam-btn-ghost exam-btn-xs"
              title="Play a brief test tone to check your headphones before starting the recording"
            >
              🎧 Test sound
            </button>
          )}
        </div>
      </div>

      {toneStatus && (
        <p role="status" className="text-[11px] text-[var(--ex-success)] mt-1">
          {toneStatus}
        </p>
      )}

      {playbackError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 my-2 px-3 py-1.5 rounded-xl border text-xs"
          style={{
            background: "var(--ex-warn-bg)",
            borderColor: "var(--ex-warn-line)",
            color: "var(--ex-warn)",
          }}
        >
          <span>⚠️ {playbackError}</span>
          <button
            type="button"
            onClick={async () => {
              setPlaybackError(null);
              if (audioRef.current && !ended) {
                try {
                  await audioRef.current.play();
                } catch {
                  setPlaybackError("Unable to resume playback. Please verify your audio output device.");
                }
              }
            }}
            className="underline font-semibold ml-auto"
          >
            Qayta ijro etish (Resume)
          </button>
        </div>
      )}

      {/* Real-time Tamper-Proof Progress Bar */}
      <div className="w-full my-2 pointer-events-none select-none">
        <div className="w-full bg-[var(--ex-line)] rounded-full h-2 overflow-hidden">
          <div
            className="h-full transition-all duration-150 ease-linear rounded-full"
            style={{ width: `${progressPct}%`, background: "var(--ex-accent)" }}
          />
        </div>
        <div className="flex justify-between items-center text-[10px] font-mono text-[var(--ex-muted)] mt-1">
          <span>{fmtCountdown(currentTime * 1000)}</span>
          <span>{duration > 0 ? fmtCountdown(duration * 1000) : "--:--"}</span>
        </div>
      </div>

      <div className="exam-audio-row flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => void playOnce()}
          disabled={started}
          className={`exam-btn-primary px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            started ? "opacity-60 cursor-not-allowed" : "active:scale-95"
          }`}
        >
          {started ? (ended ? "Audio completed (played once)" : "Playing… (tamper-proof)") : "▶ Play audio (strictly once)"}
        </button>
        <label className="exam-vol flex items-center gap-1.5 text-xs text-[var(--ex-ink)]">
          🔊
          <input
            type="range"
            min={0}
            max={100}
            value={vol}
            onChange={(e) => changeVol(Number(e.target.value))}
            aria-label="Volume"
            className="exam-range-sm"
          />
          <span className="font-mono text-[11px] text-[var(--ex-muted)] w-8">{vol}%</span>
        </label>
        {reviewLeft != null && reviewLeft > 0 && (
          <span
            className="exam-review px-3 py-1 rounded-lg border text-xs font-mono font-bold"
            style={{
              background: "var(--ex-warn-bg)",
              borderColor: "var(--ex-warn-line)",
              color: "var(--ex-warn)",
            }}
            aria-live="polite"
          >
            Review: {fmtCountdown(reviewLeft * 1000)} (Auto-next)
          </span>
        )}
      </div>
      <p className="exam-audio-note text-[11px] text-[var(--ex-muted)] mt-1">
        In this official section, the recording plays <strong>strictly once</strong>. Seeking and pausing are disabled.
      </p>
    </div>
  );
}
