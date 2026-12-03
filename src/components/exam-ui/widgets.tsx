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
      className="exam-select rounded-lg border border-[var(--ex-line-strong)] bg-[var(--ex-field)] px-3 py-2 text-[var(--ex-ink)] font-medium focus:border-[var(--ex-accent)] focus:outline-none"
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

/**
 * Essay editor with live word count, minimum target indicators and handwriting
 * OCR (practice mode only — suppressed in strict timed mode). Durability is
 * owned by the exam runner (`setAnswer`): every change is queued in localStorage
 * and mirrored to IndexedDB until the server acknowledges it.
 */
export function EssayWidget({
  q,
  value,
  onChange,
  fontSize,
  minWords,
  attemptId,
  strictTimed = false,
}: WidgetProps & { minWords: number | null; attemptId?: string; strictTimed?: boolean }) {
  const targetWords = minWords ?? (/task\s*2|part\s*2|essay/i.test(`${q.prompt}`) ? 250 : 150);
  const words = countWords(value);
  const chars = value.length;
  const isTargetMet = words >= targetWords;
  const pct = Math.min(100, Math.round((words / Math.max(1, targetWords)) * 100));

  return (
    <div className="space-y-2.5">
      {!strictTimed && (
        <WritingImageOcr
          attemptId={attemptId}
          questionId={q.id}
          currentText={value}
          onExtractedText={(ocrText, mode) => {
            const next =
              mode === "append" && value.trim()
                ? `${value.trim()}\n\n${ocrText}`
                : ocrText;
            onChange(next, true);
          }}
        />
      )}
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={14}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        data-gramm="false"
        data-gramm_editor="false"
        data-enable-grammarly="false"
        aria-label={`Answer for question ${q.number}`}
        className="exam-essay w-full rounded-xl border border-[var(--ex-line-strong)] bg-[var(--ex-field)] p-4 text-[var(--ex-ink)] focus:border-[var(--ex-accent)] focus:outline-none leading-relaxed"
        style={{ fontSize, fontFamily: "var(--ex-font-prose)", lineHeight: 1.65 }}
        placeholder="Type your essay response here…"
      />
      <div className="w-full h-1.5 rounded-full overflow-hidden bg-[var(--ex-line)]" aria-hidden="true">
        <div
          className="h-full transition-all duration-150"
          style={{
            width: `${pct}%`,
            background: isTargetMet ? "var(--ex-success)" : "var(--ex-warn-line)",
          }}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 border"
            style={{
              background: isTargetMet ? "var(--ex-success-bg)" : "var(--ex-warn-bg)",
              color: isTargetMet ? "var(--ex-success)" : "var(--ex-warn)",
              borderColor: isTargetMet ? "var(--ex-success)" : "var(--ex-warn-line)",
            }}
          >
            <span
              className="w-2 h-2 rounded-full"
              style={{ background: isTargetMet ? "var(--ex-success)" : "var(--ex-warn-line)" }}
              aria-hidden="true"
            />
            {words} / {targetWords} words {isTargetMet ? "— Target met ✓" : `(${targetWords - words} more needed)`}
          </span>
          <span className="text-[11px] text-[var(--ex-muted)] hidden sm:inline">
            {chars} chars · Task 1 ≥ 150 · Task 2 ≥ 250
          </span>
        </div>
        <p className="exam-count text-xs font-mono text-[var(--ex-muted)]">
          Saved locally &amp; synced automatically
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
