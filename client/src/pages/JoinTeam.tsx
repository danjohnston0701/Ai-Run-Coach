// /join/:code — a player (or coach) joins a team from the invite link. See server/teams.ts.
import { useCallback, useEffect, useState } from "react";
import { useRoute, useLocation } from "wouter";
import { Check, ShieldCheck, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { AppDownloadLinks } from "@/components/AppDownloadLinks";
import { authFetch, getSignedInUser, saveSession, signOut } from "@/lib/session";

type Invite = {
  team: { id: string; name: string; sponsorTier: string | null; sponsorUntil: string | null };
  role: "player" | "coach";
  sponsorActive: boolean;
  consentItems: string[];
  membership: { role: string } | null;
};

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-NZ", { day: "numeric", month: "long", year: "numeric", timeZone: "Pacific/Auckland" }) : "";
const tierName = (t: string | null) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : "");

export default function JoinTeam() {
  const [, params] = useRoute("/join/:code");
  const [, setLocation] = useLocation();
  const code = params?.code ?? "";
  const [invite, setInvite] = useState<Invite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState(getSignedInUser());
  const [consent, setConsent] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joined, setJoined] = useState<{ sponsored: boolean; role: string } | null>(null);

  const load = useCallback(async () => {
    const r = await authFetch(`/api/teams/invite/${encodeURIComponent(code)}`).catch(() => null);
    if (!r) { setError("Couldn't reach Ai Run Coach. Check your connection and try again."); return; }
    if (r.status === 404) { setError("This invite link isn't valid. Ask your coach for a new one."); return; }
    if (!r.ok) { setError("Couldn't load this invite. Please try again."); return; }
    setInvite(await r.json());
  }, [code]);

  useEffect(() => { load(); }, [load, user?.id]);

  const join = async () => {
    setJoining(true);
    try {
      const r = await authFetch("/api/teams/join", { method: "POST", body: JSON.stringify({ code, consent }) });
      const data = await r.json().catch(() => ({}));
      if (r.status === 401) { signOut(); setUser(null); toast.error("Please sign in again."); return; }
      if (!r.ok || !data.success) { toast.error(data.error || "Couldn't join the team."); return; }
      setJoined({ sponsored: !!data.sponsored, role: data.role });
    } finally {
      setJoining(false);
    }
  };

  if (error) return <Shell><p className="text-muted-foreground text-center">{error}</p></Shell>;
  if (!invite) return <Shell><Spinner /></Shell>;

  const alreadyIn = !!invite.membership && (invite.membership.role === invite.role || invite.membership.role === "coach");
  // A coach who opens the players' link stays a coach (server keeps the role), so show what they are.
  const isCoach = (joined?.role ?? (alreadyIn ? invite.membership!.role : invite.role)) === "coach";

  if (joined || alreadyIn) {
    return (
      <Shell>
        <div className="text-center">
          <div className="mx-auto mb-4 w-12 h-12 rounded-full bg-primary/15 flex items-center justify-center">
            <Check className="w-6 h-6 text-primary" />
          </div>
          <h1 className="text-3xl font-display font-bold text-primary uppercase tracking-wider mb-2">
            {isCoach ? "You're a coach" : "You're in"}
          </h1>
          <p className="text-muted-foreground mb-6">
            {isCoach
              ? `You're a coach of ${invite.team.name}.`
              : `You're on the ${invite.team.name} squad.`}
            {!isCoach && joined?.sponsored && invite.team.sponsorUntil
              ? ` Your free ${tierName(invite.team.sponsorTier)} subscription runs until ${fmtDate(invite.team.sponsorUntil)}.`
              : ""}
          </p>
        </div>
        {isCoach ? (
          <Button className="w-full" onClick={() => setLocation("/coach")}>Open the coach console</Button>
        ) : (
          <>
            <ol className="space-y-3 text-sm mb-6 list-decimal pl-5">
              <li>Download Ai Run Coach on your phone.</li>
              <li>Sign in with <span className="font-semibold">{user?.email}</span>.</li>
              <li>Run. Your coaches see your runs as they're saved, from the phone or your watch.</li>
            </ol>
            <AppDownloadLinks />
            <p className="text-xs text-muted-foreground text-center mt-6">
              You can leave the team at any time at airuncoach.live/teams.
            </p>
          </>
        )}
      </Shell>
    );
  }

  return (
    <Shell>
      <div className="flex items-center gap-3 mb-1 text-muted-foreground text-sm">
        <Users className="w-4 h-4" /> {isCoach ? "Coach invite" : "Team invite"}
      </div>
      <h1 className="text-3xl font-display font-bold text-primary uppercase tracking-wider mb-3">{invite.team.name}</h1>

      {isCoach ? (
        <p className="text-muted-foreground mb-6">
          You've been invited to coach this team. You'll see the runs of every player who joins and agrees to share.
        </p>
      ) : (
        <>
          <p className="text-muted-foreground mb-4">
            Join the squad to train with your own AI running coach.
            {invite.sponsorActive && invite.team.sponsorUntil && (
              <> Ai Run Coach is sponsoring the team, so you get <span className="text-foreground font-semibold">
                {tierName(invite.team.sponsorTier)} free until {fmtDate(invite.team.sponsorUntil)}</span>.</>
            )}
          </p>
          <div className="rounded-lg border border-border p-4 mb-6">
            <div className="flex items-center gap-2 font-semibold mb-2">
              <ShieldCheck className="w-4 h-4 text-primary" /> What your coaches will see
            </div>
            <ul className="text-sm text-muted-foreground space-y-1 list-disc pl-5">
              {invite.consentItems.map((c) => <li key={c}>{c}</li>)}
            </ul>
            <p className="text-xs text-muted-foreground mt-3">
              Only coaches of this team can see it. Leave the team at any time and they lose access straight away.
            </p>
          </div>
        </>
      )}

      {!user ? (
        <AuthForm onSignedIn={() => setUser(getSignedInUser())} />
      ) : (
        <>
          <p className="text-sm text-muted-foreground mb-4">
            Signed in as <span className="text-foreground">{user.email}</span>.{" "}
            <button className="underline" onClick={() => { signOut(); setUser(null); }}>Not you?</button>
          </p>
          {!isCoach && (
            <label className="flex items-start gap-3 mb-4 cursor-pointer">
              <Checkbox checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-0.5" data-testid="checkbox-consent" />
              <span className="text-sm">I agree to share my training with the coaches of {invite.team.name}.</span>
            </label>
          )}
          <Button className="w-full" disabled={joining || (!isCoach && !consent)} onClick={join} data-testid="button-join-team">
            {joining ? "Joining…" : isCoach ? "Join as coach" : "Join the team"}
          </Button>
        </>
      )}
    </Shell>
  );
}

export function AuthForm({ onSignedIn, initialMode = "signup" }: { onSignedIn: () => void; initialMode?: "signup" | "login" }) {
  const [mode, setMode] = useState<"signup" | "login">(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = mode === "signup"
        ? { name, email, password, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }
        : { email, password };
      const r = await fetch(mode === "signup" ? "/api/auth/register" : "/api/auth/login", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.token) {
        toast.error(data.error || (mode === "signup" ? "Couldn't create your account." : "Wrong email or password."));
        return;
      }
      saveSession(data);
      onSignedIn();
    } catch {
      toast.error("Couldn't reach Ai Run Coach. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="flex gap-2 mb-2">
        {(["signup", "login"] as const).map((m) => (
          <button key={m} type="button" onClick={() => setMode(m)}
            className={`flex-1 py-2 rounded-md text-sm border ${mode === m ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground"}`}>
            {m === "signup" ? "Create account" : "I have an account"}
          </button>
        ))}
      </div>
      {mode === "signup" && (
        <div><Label htmlFor="name">Name</Label>
          <Input id="name" value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" /></div>
      )}
      <div><Label htmlFor="email">Email</Label>
        <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></div>
      <div><Label htmlFor="password">Password</Label>
        <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8}
          autoComplete={mode === "signup" ? "new-password" : "current-password"} />
        {mode === "signup" && <p className="text-xs text-muted-foreground mt-1">At least 8 characters. You'll use this to sign in on the app.</p>}
      </div>
      <Button type="submit" className="w-full" disabled={busy}>
        {busy ? "Please wait…" : mode === "signup" ? "Create account" : "Sign in"}
      </Button>
    </form>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-md mx-auto px-4 py-10">
        <p className="text-xs uppercase tracking-widest text-muted-foreground mb-8">Ai Run Coach</p>
        {children}
      </div>
    </div>
  );
}

export function Spinner() {
  return (
    <div className="flex justify-center py-16">
      <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
    </div>
  );
}
