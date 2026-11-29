// /coach — the coach console's squad screen. Data: GET /api/coach/teams, /api/coach/teams/:id/squad.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { ArrowDown, ArrowUp, Copy, Plus, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authFetch, getAuthToken } from "@/lib/session";
import { AuthForm, Spinner } from "@/pages/JoinTeam";

export type CoachTeam = {
  id: string; name: string; groups: string[]; players: number; inviteCode: string; coachInviteCode: string;
  sponsorUntil: string | null;
};
type Player = {
  userId: string; name: string; email: string; group: string | null;
  week: { km: number; minutes: number; runs: number };
  last28: { km: number; minutes: number; runs: number; avgHeartRate: number | null };
  lastRunAt: string | null;
};

const QUIET_DAYS = 7;
const daysSince = (iso: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 86400000 : Infinity);
export function lastRunLabel(iso: string | null): string {
  if (!iso) return "Never";
  const d = daysSince(iso);
  if (d < 1) return "Today";
  if (d < 2) return "Yesterday";
  return `${Math.floor(d)} days ago`;
}
export const fmtMinutes = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);

type SortKey = "name" | "group" | "weekMin" | "weekKm" | "m28" | "km28" | "hr" | "last";
const SORTS: Record<SortKey, (p: Player) => number | string> = {
  name: (p) => p.name.toLowerCase(),
  group: (p) => (p.group ?? "~").toLowerCase(),
  weekMin: (p) => p.week.minutes,
  weekKm: (p) => p.week.km,
  m28: (p) => p.last28.minutes,
  km28: (p) => p.last28.km,
  hr: (p) => p.last28.avgHeartRate ?? 0,
  last: (p) => -daysSince(p.lastRunAt),
};

/** null = loading, "signin" = not signed in (or the session expired). */
export function useCoachTeams(signedInKey: number) {
  const [teams, setTeams] = useState<CoachTeam[] | null | "signin">(null);
  useEffect(() => {
    if (!getAuthToken()) { setTeams("signin"); return; }
    setTeams(null);
    authFetch("/api/coach/teams").then(async (r) => {
      if (r.status === 401) { setTeams("signin"); return; }
      setTeams(r.ok ? await r.json() : []);
    }).catch(() => setTeams([]));
  }, [signedInKey]);
  return teams;
}

export default function Coach() {
  const [, setLocation] = useLocation();
  const [signedInKey, setSignedInKey] = useState(0);
  const loaded = useCoachTeams(signedInKey);
  const teams = loaded === "signin" ? null : loaded;
  const [teamId, setTeamId] = useState<string | null>(() => {
    try { return localStorage.getItem("coachTeamId"); } catch { return null; }
  });
  const team = teams?.find((t) => t.id === teamId) ?? teams?.[0] ?? null;
  const [players, setPlayers] = useState<Player[] | null>(null);
  const [groups, setGroups] = useState<string[]>([]);
  const [filter, setFilter] = useState<string>("all");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "name", desc: false });

  const load = useCallback(async () => {
    if (!team) return;
    setPlayers(null);
    const r = await authFetch(`/api/coach/teams/${team.id}/squad`).catch(() => null);
    if (!r?.ok) { toast.error("Couldn't load the squad"); setPlayers([]); return; }
    const data = await r.json();
    setPlayers(data.players);
    setGroups(data.team.groups ?? []);
  }, [team?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => {
    const list = (players ?? []).filter((p) =>
      filter === "all" ? true : filter === "none" ? !p.group : filter === "quiet" ? daysSince(p.lastRunAt) >= QUIET_DAYS : p.group === filter);
    const f = SORTS[sort.key];
    return [...list].sort((a, b) => {
      const x = f(a), y = f(b);
      const c = x < y ? -1 : x > y ? 1 : 0;
      return sort.desc ? -c : c;
    });
  }, [players, filter, sort]);

  if (loaded === "signin") {
    return (
      <Page>
        <p className="text-xs uppercase tracking-widest text-muted-foreground mb-1">Ai Run Coach</p>
        <h1 className="text-3xl font-display font-bold text-primary uppercase tracking-wider mb-6">Coach console</h1>
        <div className="max-w-md"><AuthForm initialMode="login" onSignedIn={() => setSignedInKey((k) => k + 1)} /></div>
      </Page>
    );
  }
  if (teams === null) return <Page><Spinner /></Page>;
  if (!team) {
    return (
      <Page>
        <h1 className="text-3xl font-display font-bold text-primary uppercase tracking-wider mb-2">Coach console</h1>
        <p className="text-muted-foreground">You're not a coach on any team yet. Open the coach invite link your team sent you.</p>
      </Page>
    );
  }

  const all = players ?? [];
  const activeThisWeek = all.filter((p) => p.week.runs > 0).length;
  const quiet = all.filter((p) => daysSince(p.lastRunAt) >= QUIET_DAYS).length;
  const weekMinutes = all.reduce((s, p) => s + p.week.minutes, 0);

  const setGroup = async (p: Player, group: string) => {
    const g = group || null;
    setPlayers((ps) => ps?.map((x) => (x.userId === p.userId ? { ...x, group: g } : x)) ?? null);
    const r = await authFetch(`/api/coach/teams/${team.id}/players/${p.userId}`, { method: "PATCH", body: JSON.stringify({ group: g }) });
    if (!r.ok) { toast.error("Couldn't save the group"); load(); }
  };

  const saveGroups = async (next: string[]) => {
    const r = await authFetch(`/api/coach/teams/${team.id}/groups`, { method: "PUT", body: JSON.stringify({ groups: next }) });
    if (!r.ok) { toast.error("Couldn't save the groups"); return; }
    setGroups((await r.json()).groups);
    load();
  };

  const header = (key: SortKey, label: string, right = true) => (
    <th className={`px-3 py-2 font-medium whitespace-nowrap ${right ? "text-right" : "text-left"}`}>
      <button className="inline-flex items-center gap-1 hover:text-foreground"
        onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== "name" && key !== "group" }))}>
        {label}
        {sort.key === key && (sort.desc ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />)}
      </button>
    </th>
  );

  return (
    <Page wide>
      <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
        <div>
          <p className="text-xs uppercase tracking-widest text-muted-foreground mb-1">Coach console</p>
          <h1 className="text-3xl font-display font-bold text-primary uppercase tracking-wider">{team.name}</h1>
        </div>
        <div className="flex items-center gap-2">
          {teams.length > 1 && (
            <select className="bg-background border border-border rounded-md px-2 py-2 text-sm" value={team.id}
              onChange={(e) => { setTeamId(e.target.value); try { localStorage.setItem("coachTeamId", e.target.value); } catch { /* ignore */ } }}>
              {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
          <Button variant="outline" size="icon" onClick={load} aria-label="Refresh"><RefreshCw className="w-4 h-4" /></Button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        <Tile label="Players" value={String(all.length)} />
        <Tile label="Ran this week" value={`${activeThisWeek} of ${all.length}`} />
        <Tile label="Squad minutes this week" value={weekMinutes.toLocaleString()} />
        <Tile label={`Quiet ${QUIET_DAYS}+ days`} value={String(quiet)} warn={quiet > 0} />
      </div>

      <InvitePanel team={team} />

      <div className="flex flex-wrap items-center gap-2 mb-3">
        {[["all", "All"], ...groups.map((g) => [g, g]), ["none", "No group"], ["quiet", `Quiet ${QUIET_DAYS}+ days`]].map(([k, label]) => (
          <button key={k} onClick={() => setFilter(k)}
            className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${filter === k ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:text-foreground"}`}>
            {label}
          </button>
        ))}
        <GroupEditor groups={groups} onSave={saveGroups} />
      </div>

      {players === null ? <Spinner /> : all.length === 0 ? (
        <p className="text-muted-foreground py-12 text-center">No players yet. Share the player link above with the squad.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="text-muted-foreground border-b border-border">
              <tr>
                {header("name", "Player", false)}
                {header("group", "Group", false)}
                {header("weekMin", "This week")}
                {header("weekKm", "km")}
                {header("m28", "Last 4 weeks")}
                {header("km28", "km")}
                {header("hr", "Avg HR")}
                {header("last", "Last run")}
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => {
                const isQuiet = daysSince(p.lastRunAt) >= QUIET_DAYS;
                return (
                  <tr key={p.userId} className="border-b border-border last:border-0 hover:bg-muted/40">
                    <td className="px-3 py-2">
                      <button className="text-left font-medium hover:text-primary whitespace-nowrap" onClick={() => setLocation(`/coach/${team.id}/players/${p.userId}`)}>
                        {p.name}
                      </button>
                    </td>
                    <td className="px-3 py-2">
                      <select className="bg-transparent border border-border rounded px-1 py-0.5 text-sm" value={p.group ?? ""}
                        onChange={(e) => setGroup(p, e.target.value)} aria-label={`Group for ${p.name}`}>
                        <option value="">—</option>
                        {groups.map((g) => <option key={g} value={g}>{g}</option>)}
                      </select>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{fmtMinutes(p.week.minutes)} · {p.week.runs} run{p.week.runs === 1 ? "" : "s"}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{p.week.km.toFixed(1)}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{fmtMinutes(p.last28.minutes)} · {p.last28.runs}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{p.last28.km.toFixed(1)}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{p.last28.avgHeartRate ?? "—"}</td>
                    <td className={`px-3 py-2 text-right whitespace-nowrap ${isQuiet ? "text-amber-500 font-medium" : ""}`}>{lastRunLabel(p.lastRunAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground mt-3">Weeks run Monday to Sunday, New Zealand time. Averages are over the last 4 weeks.</p>
    </Page>
  );
}

function InvitePanel({ team }: { team: CoachTeam }) {
  const [open, setOpen] = useState(false);
  const link = (c: string) => `${window.location.origin}/join/${c}`;
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success("Link copied"), () => toast.error("Couldn't copy"));
  return (
    <div className="rounded-lg border border-border p-4 mb-6">
      <button className="text-sm font-semibold" onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"} invite links</button>
      {open && (
        <div className="mt-3 space-y-3 text-sm">
          {[["Players", team.inviteCode, "Players join, agree to share, and get their free subscription."],
            ["Coaches", team.coachInviteCode, "Only for coaching staff: they'll see every player's training."]].map(([label, c, help]) => (
            <div key={label}>
              <div className="font-medium">{label}</div>
              <div className="flex items-center gap-2 mt-1">
                <code className="flex-1 truncate bg-muted rounded px-2 py-1.5">{link(c)}</code>
                <Button variant="outline" size="icon" onClick={() => copy(link(c))} aria-label={`Copy ${label} link`}><Copy className="w-4 h-4" /></Button>
              </div>
              <p className="text-xs text-muted-foreground mt-1">{help}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function GroupEditor({ groups, onSave }: { groups: string[]; onSave: (g: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  if (!open) return <button className="text-sm text-muted-foreground underline ml-1" onClick={() => setOpen(true)}>Edit groups</button>;
  return (
    <div className="w-full flex flex-wrap items-center gap-2 mt-1 p-3 rounded-lg border border-border">
      {groups.map((g) => (
        <span key={g} className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-muted text-sm">
          {g}
          <button aria-label={`Remove ${g}`} onClick={() => onSave(groups.filter((x) => x !== g))}><X className="w-3 h-3" /></button>
        </span>
      ))}
      <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) { onSave([...groups, draft.trim()]); setDraft(""); } }}>
        <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="e.g. Forwards" className="h-8 w-36" maxLength={40} />
        <Button type="submit" variant="outline" size="icon" className="h-8 w-8" aria-label="Add group"><Plus className="w-4 h-4" /></Button>
      </form>
      <button className="text-sm text-muted-foreground underline ml-auto" onClick={() => setOpen(false)}>Done</button>
    </div>
  );
}

function Tile({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-2xl font-display font-bold tabular-nums ${warn ? "text-amber-500" : ""}`}>{value}</div>
    </div>
  );
}

export function Page({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="min-h-screen bg-background">
      <div className={`${wide ? "max-w-6xl" : "max-w-3xl"} mx-auto px-4 py-8`}>{children}</div>
    </div>
  );
}
