import { useEffect, useMemo, useState } from "react";
import type { Route } from "@/App";
import {
  broadcastToStudents,
  fetchLiveRooms,
  fetchRecentAttempts,
  summarizeAttempts,
  type LiveRoomSummary,
  type MockAttemptSummary,
} from "@/lib/admin-results";

type Props = {
  onNavigate: (route: Route) => void;
};

/**
 * Center overview built only from server data: recent exam attempts
 * (GET /mock/attempts) and live exam rooms (GET /mock/live-rooms). Earlier
 * builds showed fixed numbers (labs, seats, incidents) that no data backed.
 */
export default function CenterOverview({ onNavigate }: Props) {
  const [attempts, setAttempts] = useState<MockAttemptSummary[]>([]);
  const [partial, setPartial] = useState(false);
  const [rooms, setRooms] = useState<LiveRoomSummary[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let active = true;
    void (async () => {
      const errors: string[] = [];
      const [recent, live] = await Promise.allSettled([fetchRecentAttempts(), fetchLiveRooms()]);
      if (!active) return;
      if (recent.status === "fulfilled") { setAttempts(recent.value.items); setPartial(recent.value.partial); }
      else errors.push(`attempts: ${describeLoadError(recent.reason)}`);
      if (live.status === "fulfilled") setRooms(live.value);
      else errors.push(`live rooms: ${describeLoadError(live.reason)}`);
      setLoadError(errors.length ? errors.join("; ") : null);
      setLoaded(true);
    })();
    return () => { active = false; };
  }, []);
  const summary = useMemo(() => summarizeAttempts(attempts, partial), [attempts, partial]);
  const activeRooms = rooms.filter((room) => room.status === "active" || room.status === "waiting");
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastText, setBroadcastText] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  function triggerToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  }

  async function handleBroadcast(e: React.FormEvent) {
    e.preventDefault();
    if (broadcastText.trim().length < 3) return;
    try {
      await broadcastToStudents(broadcastText);
      triggerToast("Notification sent to all students.");
      setBroadcastText("");
      setBroadcastOpen(false);
    } catch (err: unknown) {
      triggerToast(`Xatolik: Xabar yuborilmadi (${describeLoadError(err)})`);
    }
  }

  const sampleNote = summary.sampleIsPartial ? `latest ${summary.sampleSize} attempts` : `${summary.sampleSize} attempts`;
  const programTotal = summary.ielts + summary.multilevel;
  const share = (n: number) => (programTotal ? Math.round((n / programTotal) * 100) : 0);

  return (
    <div className="space-y-6">
      {loadError && (
        <div role="alert" className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
          Some center data could not be loaded from the server ({loadError}). Figures below cover only what loaded.
        </div>
      )}
      {toast && (
        <div className="fixed right-6 top-6 z-50 flex items-center gap-3 rounded-2xl border border-emerald-500/40 bg-surface/95 px-5 py-3.5 text-sm font-medium text-emerald-300 shadow-2xl backdrop-blur-xl animate-rise">
          <span className="flex h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#10B981]" />
          {toast}
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Center Administration Hub</h1>
          <p className="mt-1 text-xs text-white/50">Exam activity and live rooms reported by the BestWay server.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setBroadcastOpen(true)}
            className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs font-bold text-emerald-300 transition hover:bg-emerald-500/20"
          >
            Notify students
          </button>
          <button type="button" onClick={() => onNavigate("proctoring")} className="btn-brand px-4 py-2 text-xs font-bold">
            Open Live Proctoring
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4" aria-busy={!loaded}>
        <Kpi label="Started today" value={summary.startedToday} note={sampleNote} />
        <Kpi label="Submitted today" value={summary.submittedToday} note={`${summary.inProgress} in progress`} />
        <Kpi label="Attempts with integrity events" value={summary.withIntegrityEvents} note={sampleNote} tone="amber" />
        <Kpi label="Live rooms open" value={activeRooms.length} note={`${rooms.length} rooms listed`} />
      </div>

      <section className="space-y-3">
        <h2 className="text-base font-bold text-white">Live exam rooms</h2>
        {loaded && rooms.length === 0 && !loadError && (
          <p className="rounded-xl border border-white/10 bg-black/20 p-4 text-xs text-white/60">No live exam room is open. Teachers open rooms from Live Proctoring.</p>
        )}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {rooms.map((room) => (
            <div key={room.id} className="card rounded-2xl border border-white/10 p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate font-bold text-white">{room.title || room.examTitle || "Live room"}</h3>
                  <p className="text-xs text-white/50">
                    {room.teacherName ? <>Teacher: <strong className="text-white/80">{room.teacherName}</strong></> : "Teacher not set"}
                    {room.groupName ? ` · ${room.groupName}` : ""}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white/70">{room.status ?? "unknown"}</span>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/5 bg-black/25 p-3 text-xs">
                <span className="truncate text-white/70">{room.examTitle ?? "—"}</span>
                <span className="font-mono font-bold text-white">{room.participantsCount ?? 0} joined{room.pin ? ` · PIN ${room.pin}` : ""}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="card rounded-2xl border border-white/10 p-5">
          <h3 className="font-bold text-white">Exam mode protections in this desktop build</h3>
          <p className="mt-1 text-xs text-white/50">What the app does on a student PC during a locked exam (features, not live telemetry).</p>
          <ul className="mt-4 space-y-3 text-xs">
            {[
              ["Windows keyboard hook", "Blocks Start, Alt+Tab, Alt+F4 and Ctrl+Esc; accessibility shortcuts and Ctrl+Shift+Esc stay available."],
              ["Multi-monitor warning", "Kiosk lock is refused and an integrity event is reported while more than one monitor is attached."],
              ["Screen capture protection", "The window is excluded from screenshots and screen recording where the OS supports it."],
              ["Clipboard", "The clipboard is cleared when the exam locks; copy and paste inside the exam are blocked and reported."],
            ].map(([title, desc]) => (
              <li key={title} className="rounded-xl border border-white/5 bg-black/20 p-3">
                <p className="font-semibold text-white">{title}</p>
                <p className="mt-0.5 text-[11px] text-white/50">{desc}</p>
              </li>
            ))}
          </ul>
        </section>
        <section className="card rounded-2xl border border-white/10 p-5">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-white">Programs in recent attempts</h3>
            <button type="button" onClick={() => onNavigate("studentResults")} className="text-xs font-semibold text-emerald-400 hover:text-emerald-300">
              All Results →
            </button>
          </div>
          <p className="mt-1 text-xs text-white/50">Share of the {sampleNote} by exam program.</p>
          <div className="mt-6 space-y-4">
            {[["IELTS", summary.ielts, "bg-emerald-500"], ["Multilevel (CEFR)", summary.multilevel, "bg-[#10B981]"]].map(([label, count, color]) => (
              <div key={label as string}>
                <div className="flex justify-between text-xs font-semibold">
                  <span className="text-white">{label}</span>
                  <span className="font-mono text-emerald-400">{share(count as number)}% ({count as number})</span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/10">
                  <div className={`h-full rounded-full ${color as string}`} style={{ width: `${share(count as number)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Broadcast Modal */}
      {broadcastOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md">
          <form onSubmit={handleBroadcast} className="card w-full max-w-md rounded-3xl border border-white/15 p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-white">Notify all students</h3>
            <p className="mt-1 text-xs text-white/50">
              Sends a BestWay notification to every student account (server endpoint POST /notifications/broadcast).
            </p>

            <div className="mt-4 space-y-2">
              <label className="text-[11px] font-medium uppercase tracking-wider text-white/40">Announcement Text</label>
              <textarea
                required
                rows={3}
                value={broadcastText}
                onChange={(e) => setBroadcastText(e.target.value)}
                placeholder="E.g., 10 minutes remaining in Section 2. Please make sure all objective answers are selected."
                className="w-full rounded-xl border border-white/10 bg-surface/80 p-3 text-xs text-white placeholder-white/30 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div className="mt-6 flex items-center justify-end gap-2 border-t border-white/10 pt-4">
              <button
                type="button"
                onClick={() => setBroadcastOpen(false)}
                className="rounded-xl border border-white/10 bg-surface px-4 py-2 text-xs font-semibold text-white/70 hover:bg-surface-hover hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-brand px-4 py-2 text-xs font-bold"
              >
                Send notification
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function Kpi({ label, value, note, tone }: { label: string; value: number; note: string; tone?: "amber" }) {
  return (
    <div className="card rounded-2xl p-4">
      <p className="text-xs font-medium uppercase tracking-wider text-white/40">{label}</p>
      <p className={`mt-2 text-3xl font-extrabold ${tone === "amber" ? "text-amber-400" : "text-emerald-400"}`}>{value}</p>
      <p className="mt-2 text-[11px] text-white/45">{note}</p>
    </div>
  );
}

function describeLoadError(error: unknown): string {
  const status = (error as { status?: unknown } | null)?.status;
  const code = (error as { code?: unknown } | null)?.code;
  if (status === 404) return "this server does not provide it yet";
  if (typeof code === "string" && code) return code;
  return error instanceof Error && error.message ? error.message : "request failed";
}
