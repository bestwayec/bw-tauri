import { useId } from "react";
import BlobImage from "@/components/exam/BlobImage";
import SpeakingPane from "@/components/exam/SpeakingPane";
import { MultilevelRecorder, type MediaPhase } from '@/components/exam/multilevel-media';
import { post } from '@/lib/api';
import { uploadMockSpeaking } from '@/lib/mocks';
import { recordingKey } from '@/lib/durable-recordings';
import { countWords } from "@/lib/exam-types";
import { answerRuleHint, exceedsAnswerConstraint, parseMultiSelectAnswer, serializeMultiSelectAnswer } from '@/lib/objective-answers';
import type { RunnerQuestion } from "@/lib/tests";
import type { UIQuestion } from "./model";

export interface WidgetProps {
  q: UIQuestion;
  value: string;
  onChange: (v: string, immediate?: boolean) => void;
  fontSize: number;
}

function Letters({ index }: { index: number }) {
  return <span className="exam-opt-letter">{String.fromCharCode(65 + index)}</span>;
}

/** Single-choice radio list (multiple_choice with options). */
export function RadioWidget({ q, value, onChange, fontSize }: WidgetProps) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={`Question ${q.number}`} className="exam-opts" style={{ fontSize }}>
      {(q.options ?? []).map((o, i) => (
        <label key={i} className={`exam-opt${value === o ? " exam-opt-on" : ""}`}>
          <input
            type="radio"
            name={name}
            checked={value === o}
            onChange={() => onChange(o, true)}
            className="exam-radio"
          />
          <Letters index={i} />
          <span>{o}</span>
        </label>
      ))}
    </div>
  );
}

/** Multi-select checkboxes (backend scores the exact set). */
export function CheckWidget({ q, value, onChange, fontSize }: WidgetProps) {
  const selected = parseMultiSelectAnswer(value, q.options ?? []);
  function toggle(opt: string) {
    const next = selected.includes(opt) ? selected.filter((v) => v !== opt) : [...selected, opt];
    next.sort((a, b) => (q.options ?? []).indexOf(a) - (q.options ?? []).indexOf(b));
    onChange(serializeMultiSelectAnswer(next), true);
  }
  return (
    <div className="exam-opts" style={{ fontSize }}>
      <p className="exam-chooseline" aria-live="polite">
        {selected.length} selected
      </p>
      {(q.options ?? []).map((o, i) => (
        <label key={i} className={`exam-opt${selected.includes(o) ? " exam-opt-on" : ""}`}>
          <input type="checkbox" checked={selected.includes(o)} onChange={() => toggle(o)} className="exam-check" />
          <Letters index={i} />
          <span>{o}</span>
        </label>
      ))}
    </div>
  );
}

function TriState({
  q,
  value,
  onChange,
  fontSize,
  choices,
}: WidgetProps & { choices: [string, string, string] }) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={`Question ${q.number}`} className="exam-tri" style={{ fontSize }}>
      {choices.map((c) => (
        <label key={c} className={`exam-tri-opt${value === c ? " exam-opt-on" : ""}`}>
          <input type="radio" name={name} checked={value === c} onChange={() => onChange(c, true)} className="exam-radio" />
          <span>{c}</span>
        </label>
      ))}
    </div>
  );
}

export function TfngWidget(p: WidgetProps) {
  return <TriState {...p} choices={["TRUE", "FALSE", "NOT GIVEN"]} />;
}

export function YnngWidget(p: WidgetProps) {
  return <TriState {...p} choices={["YES", "NO", "NOT GIVEN"]} />;
}

/** Matching dropdown; options taken by sibling questions are disabled. */
export function MatchingWidget({
  q,
  value,
  onChange,
  fontSize,
  taken,
}: WidgetProps & { taken: string[] }) {
  const defaultOpts = ["A", "B", "C", "D", "E", "F", "G", "H"];
  const options = q.options && q.options.length > 0 ? q.options : defaultOpts;
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value, true)}
      aria-label={`Answer for question ${q.number}`}
      className="exam-select rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 text-white font-medium focus:border-emerald-500 focus:outline-none"
      style={{ fontSize }}
    >
      <option value="">— Choose matching option (A–H) —</option>
      {options.map((o, i) => {
        const letter = String.fromCharCode(65 + i);
        const label = o.startsWith(`${letter}.`) || o === letter ? o : `${letter}. ${o}`;
        return (
          <option key={i} value={o} disabled={taken.includes(o) && value !== o}>
            {label}
          </option>
        );
      })}
    </select>
  );
}

/** Short completion input with live word-limit hint. */
export function ShortWidget({ q, value, onChange, fontSize }: WidgetProps) {
  const words = countWords(value);
  const over = exceedsAnswerConstraint(value, q);
  const hint = answerRuleHint(q);
  return (
    <div>
      {hint && (
        <p className={`exam-limit${over ? " exam-limit-over" : ""}`}>
          {hint}
          {words > 0 && !q.answerRule ? ` — ${words}/${q.wordLimit}` : ""}
          {over ? " — check the answer rule" : ""}
        </p>
      )}
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="off"
        spellCheck={false}
        aria-label={`Answer for question ${q.number}`}
        aria-invalid={over || undefined}
        className={`exam-input${over ? " exam-input-over" : ""}`}
        style={{ fontSize }}
      />
    </div>
  );
}

import WritingImageOcr from "./WritingImageOcr";
import { cacheAnswer } from "@/lib/offline-exam";
import { useEffect, useRef } from "react";

/** Essay editor with live word count, IME safety, immediate local backup, and one-time crash recovery. */
export function EssayWidget({
  q,
  value,
  onChange,
  fontSize,
  minWords,
  attemptId,
}: WidgetProps & { minWords: number | null; attemptId?: string }) {
  const targetWords = minWords ?? (/task\s*2|part\s*2|essay/i.test(`${q.prompt}`) ? 250 : 150);
  const words = countWords(value);
  const isTargetMet = words >= targetWords;
  const lastSavedValue = useRef(value);
  const didRecoverRef = useRef<string | null>(null);
  const isComposingRef = useRef(false);
  const essayStorageKey = attemptId && q.id ? `examui.essay.${attemptId}.${q.id}` : null;

  // Persist to IndexedDB & localStorage every 3 seconds if modified (backup on top of ExamRunner keystroke mirror)
  useEffect(() => {
    if (!attemptId || !q.id || !essayStorageKey) return;
    const interval = window.setInterval(() => {
      if (value !== lastSavedValue.current) {
        lastSavedValue.current = value;
        try {
          if (value === "") {
            localStorage.removeItem(essayStorageKey);
          } else {
            localStorage.setItem(essayStorageKey, value);
          }
          void cacheAnswer(attemptId, q.id, value).catch(() => undefined);
        } catch {
          /* private mode fallback */
        }
      }
    }, 3000);
    return () => window.clearInterval(interval);
  }, [attemptId, q.id, value, essayStorageKey]);

  // One-time crash / reload recovery on initial mount for this question only.
  // Never resurrects text after the candidate intentionally deletes or clears their essay.
  useEffect(() => {
    const scope = essayStorageKey ?? "";
    if (!scope || didRecoverRef.current === scope) return;
    didRecoverRef.current = scope;
    if (value) return;
    try {
      const cached = localStorage.getItem(scope);
      if (cached && cached.trim()) {
        lastSavedValue.current = cached;
        onChange(cached, false);
      }
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional one-time mount recovery per question
  }, [essayStorageKey]);

  function handleTextChange(next: string) {
    // Do NOT mark lastSavedValue here: the 3s interval compares against it to
    // detect unsaved edits. Pre-marking every keystroke made the IndexedDB
    // backup guard permanently false (dead backup).
    if (essayStorageKey && !isComposingRef.current) {
      try {
        if (next === "") localStorage.removeItem(essayStorageKey);
        else localStorage.setItem(essayStorageKey, next);
      } catch {
        /* ignore */
      }
    }
    onChange(next);
  }

  return (
    <div className="space-y-2">
      <WritingImageOcr
        attemptId={attemptId}
        questionId={q.id}
        currentText={value}
        onExtractedText={(ocrText, mode) => {
          const next =
            mode === "append" && value.trim()
              ? `${value.trim()}\n\n${ocrText}`
              : ocrText;
          handleTextChange(next);
          onChange(next, true);
        }}
      />
      <textarea
        value={value}
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={(e) => {
          isComposingRef.current = false;
          handleTextChange(e.currentTarget.value);
        }}
        onChange={(e) => handleTextChange(e.target.value)}
        rows={12}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        aria-label={`Answer for question ${q.number}`}
        className="exam-essay w-full rounded-xl border border-white/10 bg-black/20 p-4 font-mono text-white/90 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500/50 transition-all leading-relaxed"
        style={{ fontSize }}
        placeholder="Type your essay response here…"
      />
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 border transition-all ${
              isTargetMet
                ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                : "bg-amber-500/15 text-amber-400 border-amber-500/30"
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${isTargetMet ? "bg-emerald-400" : "bg-amber-400 animate-pulse"}`} />
            {words} / {targetWords} words {isTargetMet ? "— Target met ✓" : `(${targetWords - words} more needed)`}
          </span>
          <span className="text-[11px] text-white/40 hidden sm:inline">
            (Task 1: 150 words min · Task 2: 250 words min)
          </span>
        </div>
        <p className={`exam-count text-xs font-mono text-white/50`}>
          Auto-saved every 3s
        </p>
      </div>
    </div>
  );
}

export interface SpeakingWidgetProps extends WidgetProps {
  onBlob?: (qid: string, blob: Blob) => void;
  uploadNote?: string | null;
}

/** Speaking keeps the existing recorder flow (timers + upload). */
export function SpeakingWidget({ q, value, onChange, fontSize, onBlob, uploadNote }: SpeakingWidgetProps) {
  const wq: RunnerQuestion = {
    id: q.id,
    section: "speaking",
    type: "speaking_prompt",
    prompt: q.prompt,
    options: null,
    maxScore: q.points,
  };
  return (
    <div>
      {q.guidance && <div className="mb-2 text-sm"><p>{q.guidance.displayLabel ?? `Part ${q.guidance.taskKey}`} · holistic score /{q.guidance.rawMax ?? q.points} across this part’s responses.</p><p>Preparation: {q.guidance.prepSeconds ?? '—'} seconds · response: {q.guidance.responseSeconds ?? '—'} seconds</p>{(q.guidance.speakingProfileVersion ?? q.recordingContext?.profileVersion) && <p className="text-xs opacity-60">{q.guidance.profileLabel ?? q.guidance.speakingProfileVersion ?? q.recordingContext?.profileVersion} · BestWay product timing, not an exact official timing rule.</p>}</div>}
      {q.guidance && q.recordingContext ? <MultilevelRecorder
        attemptId={q.recordingContext.attemptId} questionId={q.id} timed={q.recordingContext.timed} initialHasAudio={q.recordingContext.hasAudio}
        startPhase={() => post<MediaPhase>(`/mock/attempts/${q.recordingContext!.attemptId}/speaking/${q.id}/start`, {})}
        upload={(blob) => uploadMockSpeaking(q.recordingContext!.attemptId, q.id, blob)}
      /> : <SpeakingPane
        q={wq}
        num={q.number}
        fontSize={fontSize}
        onBlob={onBlob ? (blob) => onBlob(q.id, blob) : undefined}
        uploadNote={uploadNote}
        recordingKey={q.recordingContext ? recordingKey(q.recordingContext.attemptId, q.id) : undefined}
      />}
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        placeholder="Notes (optional — teachers grade the recording)…"
        aria-label={`Notes for question ${q.number}`}
        className="exam-notearea"
        style={{ fontSize }}
      />
    </div>
  );
}

/** Map labelling diagram (rendered once per group by QuestionGroup). */
export function MapDiagram({ imageUrl }: { imageUrl: string | null }) {
  if (!imageUrl) return null;
  return (
    <div className="exam-mapimg">
      <BlobImage src={imageUrl} alt="Labelled diagram" className="exam-mapimg-el" />
    </div>
  );
}
