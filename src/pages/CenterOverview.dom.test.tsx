// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { get } from "@/lib/api";
import CenterOverview from "./CenterOverview";

vi.mock("@/lib/api", () => ({ get: vi.fn(), post: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render() {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<CenterOverview onNavigate={() => undefined} />));
  return { container, done: () => act(() => root.unmount()) };
}

it("says what failed instead of showing invented center figures", async () => {
  vi.mocked(get).mockRejectedValue({ code: "NOT_FOUND", status: 404, message: "Not found" });
  const { container, done } = await render();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("could not be loaded");
  for (const invented of ["114", "98.2%", "4 total computer labs", "Across 3 active labs", "100%"]) {
    expect(container.textContent).not.toContain(invented);
  }
  done();
});

it("shows the server's attempts and live rooms", async () => {
  const today = new Date().toISOString();
  vi.mocked(get).mockImplementation(async (path: string) => {
    if (path === "/mock/attempts") return [
      { id: "a1", examType: "multilevel", status: "graded", startedAt: today, submittedAt: today, antiCheatCount: 2 },
      { id: "a2", examType: "ielts_academic", status: "in_progress", startedAt: today, antiCheatCount: 0 },
    ];
    if (path === "/mock/live-rooms") return [{ id: "r1", pin: "123456", title: "Room A", examTitle: "Mock", teacherName: "T", status: "active", participantsCount: 3 }];
    throw new Error(path);
  });
  const { container, done } = await render();
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).toContain("Room A");
  expect(container.textContent).toContain("3 joined · PIN 123456");
  expect(container.textContent).toContain("1 in progress");
  expect(container.textContent).toContain("50% (1)");
  done();
});
