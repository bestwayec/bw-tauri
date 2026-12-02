import { describe, expect, it } from "vitest";
import { summarizeAttempts, toResultRows } from "./admin-results";

describe("toResultRows", () => {
  it("maps finished attempts only and never invents scores", () => {
    const rows = toResultRows([
      { id: "a", status: "in_progress", examType: "multilevel" },
      { id: "b", status: "graded", examType: "ielts_academic", studentName: "Ali", sectionBands: { reading: 6.5, writing: null }, overallBand: 6, antiCheatCount: 0, isOfficial: true },
      { id: "c", status: "grading", examType: "multilevel", standardScores: { listening: 52 }, overallScore: null, antiCheatCount: 0 },
      { id: "d", status: "submitted", examType: "multilevel", antiCheatCount: 3 },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["b", "c", "d"]);
    expect(rows[0]).toMatchObject({ program: "IELTS", reading: 6.5, writing: null, listening: null, overall: 6, status: "certified" });
    expect(rows[1]).toMatchObject({ program: "MULTILEVEL", listening: 52, overall: null, status: "awaiting_grade" });
    expect(rows[2]).toMatchObject({ status: "flagged", cheatFlagsCount: 3, studentName: "—" });
  });
});

describe("summarizeAttempts", () => {
  it("counts only what the server returned", () => {
    const now = new Date("2026-12-02T10:00:00");
    const s = summarizeAttempts([
      { id: "1", examType: "multilevel", status: "graded", startedAt: "2026-12-02T08:00:00", submittedAt: "2026-12-02T09:00:00", antiCheatCount: 1 },
      { id: "2", examType: "ielts_academic", status: "in_progress", startedAt: "2026-12-01T08:00:00" },
    ], true, now);
    expect(s).toEqual({ sampleSize: 2, sampleIsPartial: true, startedToday: 1, submittedToday: 1, inProgress: 1, withIntegrityEvents: 1, ielts: 1, multilevel: 1 });
  });
});
