// /coach/:teamId/players/:userId — one player's weekly training and run list.
import { useEffect, useState } from "react";
import { useLocation, useRoute } from "wouter";
import { ArrowLeft } from "lucide-react";
// Chart colours are the theme's (client/src/index.css) as hex: SVG fill/stroke attributes can't read CSS variables.
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { authFetch } from "@/lib/session";
import { Spinner } from "@/pages/JoinTeam";
import { Page, fmtMinutes, lastRunLabel } from "@/pages/Coach";

type Week = { weekStart: string; km: number; minutes: number; runs: number; avgHeartRate: number | null };
type Run = {
  id: string; name: string | null; km: number; durationSeconds: number; avgPace: string | null;
  avgHeartRate: number | null; maxHeartRate: number | null; cadence: number | null; completedAt: string | null;
  activityType: string | null; recordingSource: string | null;
};
type PlayerData = { userId: string; name: string; email: string; group: string | null; joinedAt: string; weeks: Week[]; runs: Run[] };

const NZ = "Pacific/Auckland";
export const fmtDuration = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.round(s % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
};
export const fmtRunDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-NZ", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: NZ }) : "";
const sourceLabel = (s: string | null) =>
  !s ? "" : s.includes("garmin") ? "Garmin" : s.includes("apple") ? "Apple Watch" : s.includes("wear_os") ? "Galaxy Watch" : s === "strava_import" ? "Strava" : s === "health_import" ? "Health" : "Phone";

export default function CoachPlayer() {
  const [, params] = useRoute("/coach/:teamId/players/:userId");
  const [, setLocation] = useLocation();
  const [data, setData] = useState<PlayerData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!params) return;
    authFetch(`/api/coach/teams/${params.teamId}/players/${params.userId}`).then(async (r) => {
      if (r.status === 401) { setLocation("/coach"); return; }
      if (!r.ok) { setError("This player isn't on your team, or has left it."); return; }
      setData((await r.json()).player);
    }).catch(() => setError("Couldn't load this player."));
  }, [params?.teamId, params?.userId]); // eslint-disable-line react-hooks/exhaustive-deps

  const back = (
    <button onClick={() => setLocation("/coach")} className="flex items-center gap-2 text-muted-foreground hover:text-foreground mb-6 text-sm">
      <ArrowLeft className="w-4 h-4" /> Squad
    </button>
  );
  if (error) return <Page>{back}<p className="text-muted-foreground">{error}</p></Page>;
  if (!data) return <Page>{back}<Spinner /></Page>;

  const chart = data.weeks.map((w) => ({
    ...w,
    label: new Date(w.weekStart + "T00:00:00Z").toLocaleDateString("en-NZ", { day: "numeric", month: "short", timeZone: "UTC" }),
  }));
  const last4 = data.weeks.slice(-4);
  const avgWeekMin = Math.round(last4.reduce((s, w) => s + w.minutes, 0) / Math.max(1, last4.length));

  return (
    <Page wide>
      {back}
      <div className="mb-6">
        <h1 className="text-3xl font-display font-bold text-primary uppercase tracking-wider">{data.name}</h1>
        <p className="text-muted-foreground text-sm">
          {data.group ? `${data.group} · ` : ""}Last run {lastRunLabel(data.runs[0]?.completedAt ?? null).toLowerCase()}
          {" · "}averaging {fmtMinutes(avgWeekMin)} a week over the last 4 weeks
        </p>
      </div>

      <div className="rounded-lg border border-border p-4 mb-6">
        <div className="text-sm font-semibold mb-3">Minutes per week (last 12 weeks)</div>
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chart} margin={{ top: 4, right: 4, left: -16, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#1e293b" />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#94a3b8" }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 11, fill: "#94a3b8" }} tickLine={false} axisLine={false} allowDecimals={false} />
              <Tooltip
                cursor={{ fill: "#374151", opacity: 0.4 }}
                contentStyle={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 8, fontSize: 12 }}
                formatter={(_v: any, _n: any, item: any) => [
                  `${fmtMinutes(item.payload.minutes)} · ${item.payload.km} km · ${item.payload.runs} run${item.payload.runs === 1 ? "" : "s"}` +
                  (item.payload.avgHeartRate ? ` · avg HR ${item.payload.avgHeartRate}` : ""), `Week of ${item.payload.label}`]}
                labelFormatter={() => ""}
              />
              <Bar dataKey="minutes" fill="#00d5ff" radius={[3, 3, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="text-sm font-semibold mb-2">Runs</div>
      {data.runs.length === 0 ? (
        <p className="text-muted-foreground py-8 text-center">No runs yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="text-muted-foreground border-b border-border">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Date</th>
                <th className="px-3 py-2 text-left font-medium">Run</th>
                <th className="px-3 py-2 text-right font-medium">km</th>
                <th className="px-3 py-2 text-right font-medium">Time</th>
                <th className="px-3 py-2 text-right font-medium">Pace /km</th>
                <th className="px-3 py-2 text-right font-medium">Avg HR</th>
                <th className="px-3 py-2 text-right font-medium">Max HR</th>
                <th className="px-3 py-2 text-left font-medium">Recorded on</th>
              </tr>
            </thead>
            <tbody>
              {data.runs.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40 cursor-pointer"
                  onClick={() => setLocation(`/coach/${params!.teamId}/runs/${r.id}`)}>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtRunDate(r.completedAt)}</td>
                  <td className="px-3 py-2">{r.name || (r.activityType === "walk" ? "Walk" : "Run")}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.km.toFixed(2)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtDuration(r.durationSeconds || 0)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.avgPace || "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.avgHeartRate || "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.maxHeartRate || "—"}</td>
                  <td className="px-3 py-2">{sourceLabel(r.recordingSource)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Page>
  );
}
