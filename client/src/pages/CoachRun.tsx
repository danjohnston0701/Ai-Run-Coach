// /coach/:teamId/runs/:runId — one of a player's runs, read through GET /api/runs/:id
// (run-access.ts lets a team coach in) and GET /api/runs/:id/analysis.
import { useEffect, useMemo, useRef, useState } from "react";
import { useRoute } from "wouter";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { ArrowLeft } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { authFetch } from "@/lib/session";
import { Spinner } from "@/pages/JoinTeam";
import { Page } from "@/pages/Coach";
import { fmtDuration, fmtRunDate } from "@/pages/CoachPlayer";

type Point = { latitude: number; longitude: number; timestamp?: number; heartRate?: number | null };

export default function CoachRun() {
  const [, params] = useRoute("/coach/:teamId/runs/:runId");
  const [run, setRun] = useState<any | null>(null);
  const [analysis, setAnalysis] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!params) return;
    authFetch(`/api/runs/${params.runId}`).then(async (r) => {
      if (!r.ok) { setError("This run isn't available. The player may have left the team."); return; }
      setRun(await r.json());
    }).catch(() => setError("Couldn't load this run."));
    authFetch(`/api/runs/${params.runId}/analysis`).then(async (r) => {
      if (r.ok) setAnalysis(await r.json());
    }).catch(() => {});
  }, [params?.runId]); // eslint-disable-line react-hooks/exhaustive-deps

  const back = (
    <button onClick={() => window.history.back()} className="flex items-center gap-2 text-muted-foreground hover:text-foreground mb-6 text-sm">
      <ArrowLeft className="w-4 h-4" /> Back
    </button>
  );
  if (error) return <Page>{back}<p className="text-muted-foreground">{error}</p></Page>;
  if (!run) return <Page>{back}<Spinner /></Page>;

  // GET /api/runs/:id answers distance in metres and duration in milliseconds (transformRunForAndroid).
  const km = (Number(run.distance) || 0) / 1000;
  const seconds = (Number(run.duration) || 0) / 1000;
  const pace = typeof run.averagePace === "string" && !run.averagePace.startsWith("0'00") ? run.averagePace : null;
  const points: Point[] = Array.isArray(run.routePoints) ? run.routePoints.filter((p: Point) => p && p.latitude && p.longitude) : [];
  const splits: any[] = Array.isArray(run.kmSplits) ? run.kmSplits : [];
  const a = analysis?.analysis ?? null;
  // The run reply has no max HR field; take it from the series the watch or strap recorded.
  const hrSeries = [...(Array.isArray(run.heartRateData) ? run.heartRateData : []), ...points.map((p) => p.heartRate ?? 0)]
    .map(Number).filter((v) => v > 0 && v < 250);
  const maxHr = hrSeries.length ? Math.max(...hrSeries) : null;

  const stats: [string, string][] = [
    ["Distance", `${km.toFixed(2)} km`],
    ["Time", fmtDuration(seconds)],
    ["Pace", pace ? `${pace.replace(/\/km$/, "")} /km` : "—"],
    ["Avg HR", run.heartRate ? `${run.heartRate} bpm` : "—"],
    ["Max HR", maxHr ? `${maxHr} bpm` : "—"],
    ["Cadence", run.cadence ? `${run.cadence} spm` : "—"],
    ["Climb", run.totalElevationGain ? `${Math.round(run.totalElevationGain)} m` : "—"],
    ["Calories", run.calories ? String(Math.round(run.calories)) : "—"],
  ];

  return (
    <Page wide>
      {back}
      <h1 className="text-3xl font-display font-bold text-primary uppercase tracking-wider">{run.name || "Run"}</h1>
      <p className="text-muted-foreground text-sm mb-6">{fmtRunDate(run.startTime ? new Date(run.startTime).toISOString() : null)}</p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-border p-3">
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="text-xl font-display font-bold tabular-nums">{value}</div>
          </div>
        ))}
      </div>

      {points.length > 1 && <RunMap points={points} />}
      <HeartRateChart points={points} series={run.heartRateData} durationSeconds={seconds} />

      <div className="grid md:grid-cols-2 gap-6">
        {splits.length > 0 && (
          <div>
            <div className="text-sm font-semibold mb-2">Splits</div>
            <div className="rounded-lg border border-border overflow-hidden">
              <table className="w-full text-sm">
                <thead className="text-muted-foreground border-b border-border">
                  <tr><th className="px-3 py-2 text-left font-medium">km</th><th className="px-3 py-2 text-right font-medium">Pace</th>
                    <th className="px-3 py-2 text-right font-medium">Avg HR</th></tr>
                </thead>
                <tbody>
                  {splits.map((s, i) => (
                    <tr key={i} className="border-b border-border last:border-0">
                      <td className="px-3 py-1.5">{s.km ?? i + 1}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{s.pace || "—"}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{s.heartRate || s.avgHeartRate || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {a && (
          <div>
            <div className="text-sm font-semibold mb-2">AI analysis</div>
            <div className="rounded-lg border border-border p-4 text-sm space-y-3">
              {a.summary && <p>{a.summary}</p>}
              <List title="Went well" items={a.highlights} />
              <List title="Hard parts" items={a.struggles} />
              <List title="Next time" items={a.improvementTips} />
            </div>
          </div>
        )}
      </div>
    </Page>
  );
}

function List({ title, items }: { title: string; items?: string[] }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return (
    <div>
      <div className="text-xs uppercase tracking-wider text-muted-foreground mb-1">{title}</div>
      <ul className="list-disc pl-5 space-y-0.5">{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </div>
  );
}

function RunMap({ points }: { points: Point[] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current) return;
    const m = L.map(box.current, { zoomControl: true, attributionControl: true });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap contributors", maxZoom: 19 }).addTo(m);
    const line = L.polyline(points.map((p) => [p.latitude, p.longitude] as [number, number]), { color: "#00d4ff", weight: 4 }).addTo(m);
    m.fitBounds(line.getBounds(), { padding: [16, 16] });
    return () => { m.remove(); };
  }, [points]);
  return <div ref={box} className="h-72 rounded-lg overflow-hidden border border-border mb-6" />;
}

function HeartRateChart({ points, series, durationSeconds }: { points: Point[]; series: unknown; durationSeconds: number }) {
  const data = useMemo(() => {
    const t0 = points[0]?.timestamp;
    const fromPoints = points.filter((p) => (p.heartRate ?? 0) > 0 && typeof p.timestamp === "number");
    if (fromPoints.length > 10 && t0) {
      const step = Math.max(1, Math.floor(fromPoints.length / 300));
      return fromPoints.filter((_, i) => i % step === 0).map((p) => ({ min: (p.timestamp! - t0) / 60000, hr: p.heartRate }));
    }
    const hr = Array.isArray(series) ? (series as number[]).filter((v) => v > 0) : [];
    if (hr.length > 10 && durationSeconds > 0) return hr.map((v, i) => ({ min: (i / hr.length) * durationSeconds / 60, hr: v }));
    return [];
  }, [points, series, durationSeconds]);
  if (data.length === 0) return null;
  return (
    <div className="rounded-lg border border-border p-4 mb-6">
      <div className="text-sm font-semibold mb-3">Heart rate</div>
      <div className="h-48">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 4, right: 4, left: -16, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="#1e293b" />
            <XAxis dataKey="min" type="number" domain={[0, "dataMax"]} tickFormatter={(v) => `${Math.round(v)}′`}
              tick={{ fontSize: 11, fill: "#94a3b8" }} tickLine={false} axisLine={false} />
            <YAxis domain={["dataMin - 5", "dataMax + 5"]} tick={{ fontSize: 11, fill: "#94a3b8" }}
              tickLine={false} axisLine={false} allowDecimals={false} />
            <Tooltip contentStyle={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 8, fontSize: 12 }}
              formatter={(v: any) => [`${v} bpm`, "HR"]} labelFormatter={(v: any) => `${Math.floor(v)} min ${Math.round((v % 1) * 60)} s`} />
            <Line type="monotone" dataKey="hr" stroke="#ff3355" dot={false} strokeWidth={1.5} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
