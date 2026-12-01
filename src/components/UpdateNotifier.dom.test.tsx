// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import UpdateNotifier from "./UpdateNotifier";
import { takeSignedUpdate, type SignedUpdate } from "@/lib/version";

const relaunch = vi.fn(async () => undefined);
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: () => relaunch() }));
vi.mock("@/lib/version", () => ({
  dismissVersion: vi.fn(),
  probeDownloadUrl: vi.fn(async () => true),
  takeSignedUpdate: vi.fn(),
}));
const openInBrowser = vi.fn(async (_url: string) => undefined);
vi.mock("@/lib/oauth", () => ({ openInBrowser: (url: string) => openInBrowser(url) }));
vi.mock("@/lib/ui-prefs", () => ({ getAppLanguage: () => "en", onUiPrefsChange: () => () => undefined }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const update = { current: "1.0.12", latest: "2.0.0", downloadUrl: null, source: "updater" as const };

let container: HTMLDivElement;
let root: Root;

function render(deferInstall: boolean) {
  act(() => {
    root.render(<UpdateNotifier update={update} onClose={() => undefined} deferInstall={deferInstall} />);
  });
}

function actionButton(): HTMLButtonElement | null {
  return [...container.querySelectorAll("button")].find((b) => !b.getAttribute("aria-label")) ?? null;
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  relaunch.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("UpdateNotifier during an exam", () => {
  it("never installs a package whose download finished after an exam started", async () => {
    let finishDownload!: () => void;
    const signed: SignedUpdate = {
      version: "2.0.0",
      currentVersion: "1.0.12",
      downloadAndInstall: vi.fn(async () => undefined),
      download: vi.fn(() => new Promise<void>((resolve) => { finishDownload = resolve; })),
      install: vi.fn(async () => undefined),
    };
    vi.mocked(takeSignedUpdate).mockReturnValue(signed);

    render(false);
    await act(async () => actionButton()!.click());
    expect(signed.download).toHaveBeenCalledTimes(1);

    // The student opens an exam while the package is still downloading.
    render(true);
    await act(async () => finishDownload());

    expect(signed.install).not.toHaveBeenCalled();
    expect(signed.downloadAndInstall).not.toHaveBeenCalled();
    expect(relaunch).not.toHaveBeenCalled();
    expect(container.textContent).toContain("You can install it after the exam");
    expect(actionButton()).toBeNull();

    // Exam over: the student chooses when to install and restart.
    render(false);
    expect(actionButton()!.textContent).toBe("Install & restart");
    await act(async () => actionButton()!.click());
    expect(signed.install).toHaveBeenCalledTimes(1);
    expect(relaunch).toHaveBeenCalledTimes(1);
  });

  it("installs right after download when no exam is active", async () => {
    const signed: SignedUpdate = {
      version: "2.0.0",
      currentVersion: "1.0.12",
      downloadAndInstall: vi.fn(async () => undefined),
      download: vi.fn(async () => undefined),
      install: vi.fn(async () => undefined),
    };
    vi.mocked(takeSignedUpdate).mockReturnValue(signed);
    render(false);
    await act(async () => actionButton()!.click());
    expect(signed.install).toHaveBeenCalledTimes(1);
    expect(relaunch).toHaveBeenCalledTimes(1);
  });
});

it("does not open the installer page in a browser over an exam when the download fails", async () => {
  let failDownload!: (e: Error) => void;
  const signed: SignedUpdate = {
    version: "2.0.0",
    currentVersion: "1.0.12",
    downloadAndInstall: vi.fn(async () => undefined),
    download: vi.fn(() => new Promise<void>((_, reject) => { failDownload = reject; })),
    install: vi.fn(async () => undefined),
  };
  vi.mocked(takeSignedUpdate).mockReturnValue(signed);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const withInstaller = { ...update, downloadUrl: "https://github.com/bestwayec/bw-tauri/releases/download/v2.0.0/x.exe" };
  act(() => root.render(<UpdateNotifier update={withInstaller} onClose={() => undefined} deferInstall={false} />));
  await act(async () => actionButton()!.click());
  act(() => root.render(<UpdateNotifier update={withInstaller} onClose={() => undefined} deferInstall />));
  await act(async () => failDownload(new Error("network")));
  expect(openInBrowser).not.toHaveBeenCalled();
});
