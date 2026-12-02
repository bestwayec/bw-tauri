// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { EssayWidget } from "./widgets";
import type { UIQuestion } from "./model";

vi.mock("./WritingImageOcr", () => ({ default: () => null }));
vi.mock("@/lib/offline-exam", async (original) => ({
  ...(await original<typeof import("@/lib/offline-exam")>()),
  cacheAnswer: vi.fn(async () => true),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const q = { id: "task-2", prompt: "Task 2 essay", kind: "essay" } as unknown as UIQuestion;

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

it("lets a student clear the essay instead of restoring old text", async () => {
  // A copy written by builds up to 1.0.12.
  localStorage.setItem("examui.essay.attempt-1.task-2", "My previous draft");
  const onChange = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<EssayWidget q={q} value="" onChange={onChange} fontSize={16} minWords={250} attemptId="attempt-1" />));
  expect(onChange).not.toHaveBeenCalled();
  act(() => root.unmount());
});

it("keeps no second copy of the essay: the runner owns durable autosave", async () => {
  vi.useFakeTimers();
  const { cacheAnswer } = await import("@/lib/offline-exam");
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<EssayWidget q={q} value="An essay" onChange={() => undefined} fontSize={16} minWords={250} attemptId="attempt-1" />));
  await act(async () => { vi.advanceTimersByTime(10_000); });
  expect(cacheAnswer).not.toHaveBeenCalled();
  expect(localStorage.getItem("examui.essay.attempt-1.task-2")).toBeNull();
  act(() => root.unmount());
});

it("removes legacy essay copies when a finished attempt is cleared", async () => {
  const offline = await vi.importActual<typeof import("@/lib/offline-exam")>("@/lib/offline-exam");
  localStorage.setItem("examui.essay.attempt-1.task-1", "a");
  localStorage.setItem("examui.essay.attempt-1.task-2", "b");
  localStorage.setItem("examui.essay.attempt-2.task-1", "other attempt");
  await offline.clearAttemptCache("attempt-1");
  expect(localStorage.getItem("examui.essay.attempt-1.task-1")).toBeNull();
  expect(localStorage.getItem("examui.essay.attempt-1.task-2")).toBeNull();
  expect(localStorage.getItem("examui.essay.attempt-2.task-1")).toBe("other attempt");
});
