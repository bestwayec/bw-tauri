// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { get } from "@/lib/api";
import CenterOverview from "./CenterOverview";

vi.mock("@/lib/api", () => ({ get: vi.fn(), post: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("says the lab list is unavailable instead of showing an empty list as real data", async () => {
  vi.mocked(get).mockRejectedValue({ code: "NOT_FOUND", status: 404, message: "Not found" });
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<CenterOverview onNavigate={() => undefined} />));
  const alert = container.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("Lab status could not be loaded");
  expect(alert?.textContent).toContain("does not provide it yet");
  act(() => root.unmount());
});
