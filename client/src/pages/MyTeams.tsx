// /teams — the teams you're on, and leaving one (ends your coaches' access and any sponsorship).
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { authFetch, getAuthToken } from "@/lib/session";
import { AuthForm, Spinner } from "@/pages/JoinTeam";
import { Page } from "@/pages/Coach";

type Membership = { team: { id: string; name: string; sponsorUntil: string | null; sponsorTier: string | null }; role: string; sponsored: boolean };

export default function MyTeams() {
  const [signedIn, setSignedIn] = useState(!!getAuthToken());
  const [teams, setTeams] = useState<Membership[] | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await authFetch("/api/teams/mine").catch(() => null);
    if (r?.status === 401) { setSignedIn(false); return; }
    setTeams(r?.ok ? await r.json() : []);
  }, []);
  useEffect(() => { if (signedIn) load(); }, [signedIn, load]);

  const leave = async (m: Membership) => {
    const r = await authFetch(`/api/teams/${m.team.id}/leave`, { method: "POST" });
    if (!r.ok) { toast.error("Couldn't leave the team. Please try again."); return; }
    toast.success(`You've left ${m.team.name}`);
    setConfirm(null);
    load();
  };

  return (
    <Page>
      <p className="text-xs uppercase tracking-widest text-muted-foreground mb-1">Ai Run Coach</p>
      <h1 className="text-3xl font-display font-bold text-primary uppercase tracking-wider mb-6">My teams</h1>
      {!signedIn ? (
        <div className="max-w-md"><AuthForm initialMode="login" onSignedIn={() => setSignedIn(true)} /></div>
      ) : teams === null ? <Spinner /> : teams.length === 0 ? (
        <p className="text-muted-foreground">You're not on any team.</p>
      ) : (
        <div className="space-y-3">
          {teams.map((m) => (
            <div key={m.team.id} className="rounded-lg border border-border p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold">{m.team.name}</div>
                  <div className="text-sm text-muted-foreground">
                    {m.role === "coach" ? "Coach" : "Player: your coaches can see your training"}
                  </div>
                </div>
                {confirm !== m.team.id && <Button variant="outline" onClick={() => setConfirm(m.team.id)}>Leave</Button>}
              </div>
              {confirm === m.team.id && (
                <div className="mt-3 text-sm">
                  <p className="mb-3">
                    {m.role === "coach"
                      ? "You'll stop seeing this team's players."
                      : `Your coaches will stop seeing your training straight away.${m.sponsored ? " Your free subscription from the team ends too." : ""}`}
                  </p>
                  <div className="flex gap-2">
                    <Button variant="destructive" onClick={() => leave(m)}>Leave {m.team.name}</Button>
                    <Button variant="outline" onClick={() => setConfirm(null)}>Cancel</Button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Page>
  );
}
