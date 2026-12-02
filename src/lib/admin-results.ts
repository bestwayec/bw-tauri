/**
 * Center-wide exam data from the BestWay backend's existing, role-scoped
 * endpoints (no desktop-only routes):
 * - GET /mock/attempts      teacher: attempts of their assignments; admin: all
 * - GET /mock/live-rooms    live exam rooms the caller may monitor
 * - POST /notifications/broadcast   admin/super_admin notification broadcast
 */
import { get, post } from "./api";

export interface MockAttemptSummary {
  id: string;
  examId?: string;
  examTitle?: string | null;
  examType?: string | null;
  studentId?: string;
  studentName?: string | null;
  status?: string;
  startedAt?: string | null;
  submittedAt?: string | null;
  finishedAt?: string | null;
  sectionBands?: Record<string, number | null> | null;
  standardScores?: Record<string, number | null> | null;
  overallBand?: number | null;
  overallScore?: number | null;
  cefrLevel?: string | null;
  antiCheatCount?: number | null;
  isOfficial?: boolean;
}

export interface LiveRoomSummary {
  id: string;
  pin?: string;
  title?: string | null;
  examTitle?: string | null;
  teacherName?: string | null;
  groupName?: string | null;
  status?: string;
  participantsCount?: number;
  endsAt?: string | null;
}

export interface ResultRow {
  id: string;
  studentId: string;
  studentName: string;
  examTitle: string;
  program: "IELTS" | "MULTILEVEL";
  date: string;
  listening: number | null;
  reading: number | null;
  writing: number | null;
  speaking: number | null;
  overall: number | null;
  cefrLevel: string | null;
  cheatFlagsCount: number;
  status: "certified" | "scored" | "flagged" | "awaiting_grade";
}

const SCORED = new Set(["submitted", "grading", "graded", "finished", "completed", "scored"]);

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** One results row per finished attempt; in-progress attempts are not results. */
export function toResultRows(attempts: MockAttemptSummary[]): ResultRow[] {
  return attempts
    .filter((a) => typeof a?.id === "string" && SCORED.has(String(a.status)))
    .map((a) => {
      const multilevel = a.examType === "multilevel";
      const scores = (multilevel ? a.standardScores : a.sectionBands) ?? a.sectionBands ?? a.standardScores ?? {};
      const skill = (name: string) => num(scores?.[name]);
      const flags = Math.max(0, Number(a.antiCheatCount) || 0);
      return {
        id: a.id,
        studentId: a.studentId ?? "",
        studentName: a.studentName?.trim() || "—",
        examTitle: a.examTitle?.trim() || "—",
        program: multilevel ? "MULTILEVEL" : "IELTS",
        date: a.submittedAt ?? a.finishedAt ?? a.startedAt ?? "",
        listening: skill("listening"),
        reading: skill("reading"),
        writing: skill("writing"),
        speaking: skill("speaking"),
        overall: num(multilevel ? (a.overallScore ?? a.overallBand) : (a.overallBand ?? a.overallScore)),
        cefrLevel: a.cefrLevel ?? null,
        cheatFlagsCount: flags,
        status: flags > 0 ? "flagged" : a.status === "grading" ? "awaiting_grade" : a.isOfficial ? "certified" : "scored",
      };
    });
}

export interface CenterSummary {
  sampleSize: number;
  sampleIsPartial: boolean;
  startedToday: number;
  submittedToday: number;
  inProgress: number;
  withIntegrityEvents: number;
  ielts: number;
  multilevel: number;
}

function sameLocalDay(iso: string | null | undefined, now: Date): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  return !Number.isNaN(d.getTime()) && d.toDateString() === now.toDateString();
}

/** Figures computed only from attempts the server returned (never estimated). */
export function summarizeAttempts(attempts: MockAttemptSummary[], partial: boolean, now = new Date()): CenterSummary {
  return {
    sampleSize: attempts.length,
    sampleIsPartial: partial,
    startedToday: attempts.filter((a) => sameLocalDay(a.startedAt, now)).length,
    submittedToday: attempts.filter((a) => sameLocalDay(a.submittedAt ?? a.finishedAt, now)).length,
    inProgress: attempts.filter((a) => a.status === "in_progress").length,
    withIntegrityEvents: attempts.filter((a) => (Number(a.antiCheatCount) || 0) > 0).length,
    ielts: attempts.filter((a) => a.examType && a.examType !== "multilevel").length,
    multilevel: attempts.filter((a) => a.examType === "multilevel").length,
  };
}

export const ATTEMPT_PAGE = 100;

/** The latest attempts the caller may see; `partial` when the server had more than one page. */
export async function fetchRecentAttempts(signal?: AbortSignal): Promise<{ items: MockAttemptSummary[]; partial: boolean }> {
  const res = await get<unknown>("/mock/attempts", { limit: ATTEMPT_PAGE, page: 1 }, { signal });
  const items = Array.isArray(res)
    ? res
    : Array.isArray((res as { items?: unknown })?.items) ? (res as { items: unknown[] }).items : null;
  if (!items) throw { code: "SCHEMA_MISMATCH", message: "Unexpected attempt list", status: 502 };
  return { items: items as MockAttemptSummary[], partial: items.length >= ATTEMPT_PAGE };
}

export async function fetchLiveRooms(signal?: AbortSignal): Promise<LiveRoomSummary[]> {
  const res = await get<unknown>("/mock/live-rooms", undefined, { signal });
  if (!Array.isArray(res)) throw { code: "SCHEMA_MISMATCH", message: "Unexpected live room list", status: 502 };
  return res as LiveRoomSummary[];
}

/** Admin notification broadcast (POST /notifications/broadcast). */
export function broadcastToStudents(text: string): Promise<unknown> {
  return post("/notifications/broadcast", { audience: "role", role: "student", text: text.trim() });
}
