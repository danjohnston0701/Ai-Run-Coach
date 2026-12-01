import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, Search, Send } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { getAuthToken } from "@/lib/session";

// Admin "Send push": one notification to one runner (server/routes-admin-push.ts).

const MAX_TITLE = 80;
const MAX_BODY = 240;

interface FoundUser {
  id: string;
  name: string | null;
  email: string | null;
  canPush: boolean;
  appVersion: string | null;
  lastSeen: string | null;
}

const firstName = (name: string | null) => (name ?? "").trim().split(/\s+/)[0] || "there";

export default function AdminSendPush() {
  const [, setLocation] = useLocation();
  const [verified, setVerified] = useState(false);
  const [query, setQuery] = useState("");
  const [user, setUser] = useState<FoundUser | null>(null);
  const [looking, setLooking] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);

  const auth = () => ({ Authorization: `Bearer ${getAuthToken()}` });

  useEffect(() => {
    if (!getAuthToken()) { setLocation("/login"); return; }
    fetch("/api/admin/verify", { headers: auth() })
      .then(r => (r.ok ? setVerified(true) : setLocation("/")))
      .catch(() => setLocation("/"));
  }, [setLocation]);

  async function lookUp(e?: React.FormEvent) {
    e?.preventDefault();
    if (!query.trim()) return;
    setLooking(true);
    setUser(null);
    try {
      const r = await fetch(`/api/admin/push/lookup?q=${encodeURIComponent(query.trim())}`, { headers: auth() });
      const data = await r.json();
      if (!r.ok) { toast.error(data.error ?? "Lookup failed"); return; }
      setUser(data);
    } catch {
      toast.error("Lookup failed");
    } finally {
      setLooking(false);
    }
  }

  function applySupportReply() {
    setTitle("We've replied to your support request");
    setBody(`Hi ${firstName(user?.name ?? null)}, check your email for our reply. It may have landed in Promotions or Spam.`);
  }

  async function send() {
    if (!user) return;
    setSending(true);
    try {
      const r = await fetch("/api/admin/push", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ userId: user.id, title: title.trim(), body: body.trim() }),
      });
      const data = await r.json();
      if (!r.ok) { toast.error(data.error ?? "Send failed"); return; }
      if (data.pushSent) toast.success(`Sent to ${user.name ?? user.email}`);
      else if (data.savedInApp) toast.warning("Push didn't go out, but it's in their in-app notifications");
      else toast.error("Couldn't send it. Check the server logs.");
      if (data.pushSent) { setTitle(""); setBody(""); }
    } catch {
      toast.error("Send failed");
    } finally {
      setSending(false);
    }
  }

  if (!verified) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const canSend = !!user && !!title.trim() && !!body.trim() && title.length <= MAX_TITLE && body.length <= MAX_BODY && !sending;

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-2xl mx-auto px-4 py-8">
        <button
          onClick={() => setLocation("/admin")}
          className="flex items-center gap-2 text-muted-foreground hover:text-foreground mb-8 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="text-sm">Admin</span>
        </button>

        <h1 className="text-3xl font-display font-bold text-primary uppercase tracking-wider mb-2">Send push</h1>
        <p className="text-muted-foreground mb-8">
          One notification to one runner. It's also saved to their in-app notifications.
        </p>

        <Card className="mb-4">
          <CardContent className="pt-6">
            <form onSubmit={lookUp} className="space-y-2">
              <Label htmlFor="push-user">Runner</Label>
              <div className="flex gap-2">
                <Input
                  id="push-user"
                  placeholder="Email or user ID"
                  value={query}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)}
                  autoComplete="off"
                />
                <Button type="submit" variant="secondary" disabled={looking || !query.trim()}>
                  <Search className="w-4 h-4 mr-2" />
                  {looking ? "Finding…" : "Find"}
                </Button>
              </div>
            </form>

            {user && (
              <div className="mt-4 rounded-lg border border-border p-4 text-sm">
                <p className="font-semibold text-foreground">{user.name || "No name"}</p>
                <p className="text-muted-foreground">{user.email}</p>
                <p className="text-muted-foreground mt-1">
                  {user.appVersion ? `App ${user.appVersion}` : "App version unknown"}
                  {user.lastSeen ? ` · last signed in ${new Date(user.lastSeen).toLocaleDateString()}` : ""}
                </p>
                <p className={`mt-2 font-medium ${user.canPush ? "text-green-500" : "text-amber-500"}`}>
                  {user.canPush
                    ? "Can receive push"
                    : "No push registration: it will only appear in their in-app notifications"}
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        {user && (
          <Card>
            <CardContent className="pt-6 space-y-4">
              <Button type="button" variant="outline" size="sm" onClick={applySupportReply}>
                Use "support reply" message
              </Button>

              <div className="space-y-2">
                <div className="flex justify-between">
                  <Label htmlFor="push-title">Title</Label>
                  <span className={`text-xs ${title.length > MAX_TITLE ? "text-red-500" : "text-muted-foreground"}`}>
                    {title.length}/{MAX_TITLE}
                  </span>
                </div>
                <Input id="push-title" value={title} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTitle(e.target.value)} />
              </div>

              <div className="space-y-2">
                <div className="flex justify-between">
                  <Label htmlFor="push-body">Message</Label>
                  <span className={`text-xs ${body.length > MAX_BODY ? "text-red-500" : "text-muted-foreground"}`}>
                    {body.length}/{MAX_BODY}
                  </span>
                </div>
                <Textarea id="push-body" rows={3} value={body} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setBody(e.target.value)} />
              </div>

              <Button className="w-full" onClick={send} disabled={!canSend}>
                <Send className="w-4 h-4 mr-2" />
                {sending ? "Sending…" : `Send to ${user.name || user.email}`}
              </Button>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
