// /import/strava — bring a runner's Strava history in from their Strava archive (the zip Strava
// emails from Settings › My Account › "Download or delete your account"). Replaced the Strava API
// import, retired 2026-12-10. The zip is read in the browser (client/src/lib/strava-archive.ts):
// only runs and walks are sent, photos and everything else stay on the device. The apps link here
// from Connected Devices. Server: POST /api/runs/import-health with source "strava_archive".
import { useRef, useState } from "react";
import { Check, FileArchive, Lock, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { AuthForm } from "@/pages/JoinTeam";
import { authFetch, getSignedInUser, signOut } from "@/lib/session";
import type { ImportWorkout } from "@/lib/strava-archive";

const BATCH = 10;

type Phase =
  | { kind: "choose" }
  | { kind: "reading"; step: "index" | "files"; fraction: number; fileName: string }
  | { kind: "ready"; workouts: ImportWorkout[]; skipped: number; fileName: string }
  | { kind: "uploading"; done: number; total: number }
  | { kind: "done"; imported: number; alreadyHad: number; notImported: number }
  | { kind: "failed"; message: string };

export default function ImportStrava() {
  const [user, setUser] = useState(getSignedInUser());
  const [phase, setPhase] = useState<Phase>({ kind: "choose" });
  const input = useRef<HTMLInputElement>(null);

  const read = async (file: File) => {
    setPhase({ kind: "reading", step: "index", fraction: 0, fileName: file.name });
    try {
      // Loaded on demand: the FIT decoder and unzip code only matter on this page.
      const { readStravaArchive } = await import("@/lib/strava-archive");
      const result = await readStravaArchive(file, (step, fraction) =>
        setPhase({ kind: "reading", step, fraction, fileName: file.name }));
      setPhase({ kind: "ready", workouts: result.workouts, skipped: result.skipped, fileName: file.name });
    } catch (e: any) {
      setPhase({ kind: "failed", message: e?.message || "Couldn't read that file. Choose the .zip Strava emailed you." });
    }
  };

  const upload = async (workouts: ImportWorkout[]) => {
    let imported = 0, alreadyHad = 0, notImported = 0;
    for (let i = 0; i < workouts.length; i += BATCH) {
      setPhase({ kind: "uploading", done: i, total: workouts.length });
      const batch = workouts.slice(i, i + BATCH);
      let r: Response | null = null;
      for (let attempt = 0; attempt < 3 && !r?.ok; attempt++) {
        r = await authFetch("/api/runs/import-health", {
          method: "POST", body: JSON.stringify({ source: "strava_archive", workouts: batch }),
        }).catch(() => null);
        if (r && (r.status === 401 || r.status === 402 || r.status === 400)) break;
        if (!r?.ok) await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
      }
      const data = r ? await r.json().catch(() => ({})) : {};
      if (r?.status === 401) { signOut(); setUser(null); toast.error("Please sign in again."); setPhase({ kind: "choose" }); return; }
      if (!r?.ok || !data.success) {
        setPhase({ kind: "failed", message: (data.error || "The import stopped part way. Choose the file again to carry on: what's already in won't be added twice.") +
          (imported ? ` (${imported} imported so far.)` : "") });
        return;
      }
      imported += data.imported ?? 0;
      alreadyHad += data.duplicates ?? 0;
      notImported += data.invalid ?? 0;
    }
    setPhase({ kind: "done", imported, alreadyHad, notImported });
  };

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-md mx-auto px-4 py-10">
        <p className="text-xs uppercase tracking-widest text-muted-foreground mb-8">Ai Run Coach</p>
        <h1 className="text-3xl font-display font-bold text-primary uppercase tracking-wider mb-3">Import your Strava history</h1>
        <p className="text-muted-foreground mb-6">
          Bring every run and walk you've logged on Strava into Ai Run Coach, so your coach, your plans and your
          personal bests start from your real history.
        </p>

        {!user ? (
          <>
            <p className="text-sm mb-4">Sign in with your Ai Run Coach account first.</p>
            <AuthForm initialMode="login" onSignedIn={() => setUser(getSignedInUser())} />
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground mb-6">
              Signed in as <span className="text-foreground">{user.email}</span>.{" "}
              <button className="underline" onClick={() => { signOut(); setUser(null); }}>Not you?</button>
            </p>

            {phase.kind === "choose" && (
              <>
                <ol className="space-y-3 text-sm mb-6 list-decimal pl-5">
                  <li>
                    On the Strava website, go to{" "}
                    <a className="underline text-primary" href="https://www.strava.com/athlete/delete_your_account" target="_blank" rel="noreferrer">
                      Settings › My Account › Download or Delete Your Account
                    </a>{" "}
                    and tap <span className="font-semibold">Request your archive</span>. (Don't delete anything.)
                  </li>
                  <li>Strava emails you a download link, usually within a few hours.</li>
                  <li>Download the .zip, then choose it below. It can be large; that's fine.</li>
                </ol>
                <input ref={input} type="file" accept=".zip,application/zip" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ""; }} />
                <Button className="w-full" onClick={() => input.current?.click()} data-testid="button-choose-archive">
                  <FileArchive className="w-4 h-4 mr-2" /> Choose your Strava archive
                </Button>
                <div className="flex gap-2 text-xs text-muted-foreground mt-6">
                  <Lock className="w-4 h-4 shrink-0" />
                  <p>
                    The file is opened on this device. Only your runs and walks are sent to Ai Run Coach (times, distance,
                    heart rate, route); photos and everything else stay here. Your coach uses them to tailor your training.
                  </p>
                </div>
              </>
            )}

            {phase.kind === "reading" && (
              <div>
                <p className="text-sm mb-3">
                  {phase.step === "index" ? "Opening your archive…" : "Reading your runs and walks…"}
                </p>
                <Progress value={Math.round(((phase.step === "index" ? 0 : 0.5) + phase.fraction / 2) * 100)} />
                <p className="text-xs text-muted-foreground mt-3">{phase.fileName}. A big archive can take a minute; keep this page open.</p>
              </div>
            )}

            {phase.kind === "ready" && (
              phase.workouts.length === 0 ? (
                <div>
                  <p className="mb-4">We didn't find any runs or walks in this archive.</p>
                  <Button variant="outline" className="w-full" onClick={() => setPhase({ kind: "choose" })}>Choose another file</Button>
                </div>
              ) : (
                <div>
                  <p className="mb-1">
                    Found <span className="font-semibold">{phase.workouts.length}</span> runs and walks
                    {phase.workouts.length > 1 && <> from {new Date(phase.workouts[phase.workouts.length - 1].startTime).toLocaleDateString(undefined, { month: "short", year: "numeric" })} to {new Date(phase.workouts[0].startTime).toLocaleDateString(undefined, { month: "short", year: "numeric" })}</>}.
                  </p>
                  <p className="text-sm text-muted-foreground mb-6">
                    Anything already in Ai Run Coach is skipped, so nothing is added twice.
                    {phase.skipped > 0 && ` ${phase.skipped} had no time or distance and will be left out.`}
                  </p>
                  <Button className="w-full" onClick={() => upload(phase.workouts)} data-testid="button-import-archive">
                    <Upload className="w-4 h-4 mr-2" /> Import {phase.workouts.length} {phase.workouts.length === 1 ? "activity" : "activities"}
                  </Button>
                </div>
              )
            )}

            {phase.kind === "uploading" && (
              <div>
                <p className="text-sm mb-3">Importing {Math.min(phase.done, phase.total)} of {phase.total}…</p>
                <Progress value={Math.round((phase.done / Math.max(phase.total, 1)) * 100)} />
                <p className="text-xs text-muted-foreground mt-3">Keep this page open until it finishes.</p>
              </div>
            )}

            {phase.kind === "done" && (
              <div className="text-center">
                <div className="mx-auto mb-4 w-12 h-12 rounded-full bg-primary/15 flex items-center justify-center">
                  <Check className="w-6 h-6 text-primary" />
                </div>
                <p className="text-lg font-semibold mb-2">
                  {phase.imported > 0 ? `Imported ${phase.imported} ${phase.imported === 1 ? "activity" : "activities"}` : "You're up to date"}
                </p>
                <p className="text-sm text-muted-foreground">
                  {phase.alreadyHad > 0 && `${phase.alreadyHad} ${phase.alreadyHad === 1 ? "was" : "were"} already in Ai Run Coach. `}
                  {phase.notImported > 0 && `${phase.notImported} ${phase.notImported === 1 ? "was" : "were"} too short to count (under 200 m or a minute). `}
                  Open the app to see them in your run history.
                </p>
              </div>
            )}

            {phase.kind === "failed" && (
              <div>
                <p className="text-sm text-destructive mb-4">{phase.message}</p>
                <Button variant="outline" className="w-full" onClick={() => setPhase({ kind: "choose" })}>Try again</Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

