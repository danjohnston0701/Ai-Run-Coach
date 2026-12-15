// Tells the team the moment an AI provider refuses calls for lack of credit (2026-12-15:
// the Anthropic balance ran out and every plan task failed silently until a log check).
// One email to SUPPORT_NOTIFICATION_EMAIL and a push to every admin, at most once per
// provider every ALERT_EVERY_MS per process (a deploy may repeat it if it's still failing,
// which is useful). Never throws: the caller's own error handling stays as it was.
import type { PlanAiProvider } from "./plan-ai";

const ALERT_EVERY_MS = 6 * 60 * 60 * 1000;
const lastAlertAt = new Map<PlanAiProvider, number>();

/** True when the error means the account is out of credit/quota (not a one-off failure). */
export function isCreditError(provider: PlanAiProvider, err: unknown): boolean {
  const e = err as { status?: number; code?: string; error?: { error?: { message?: string }; code?: string; type?: string }; message?: string };
  const text = `${e?.message ?? ""} ${e?.error?.error?.message ?? ""}`.toLowerCase();
  if (provider === "anthropic") return text.includes("credit balance");
  // OpenAI: 429 with code insufficient_quota ("You exceeded your current quota").
  return e?.code === "insufficient_quota" || e?.error?.code === "insufficient_quota" || text.includes("exceeded your current quota");
}

const BILLING: Record<PlanAiProvider, { name: string; url: string }> = {
  anthropic: { name: "Anthropic", url: "https://console.anthropic.com/settings/billing" },
  openai: { name: "OpenAI", url: "https://platform.openai.com/settings/organization/billing" },
};

export function reportAiProviderError(provider: PlanAiProvider, task: string, err: unknown): void {
  if (!isCreditError(provider, err)) return;
  const now = Date.now();
  if (now - (lastAlertAt.get(provider) ?? 0) < ALERT_EVERY_MS) return;
  lastAlertAt.set(provider, now);
  void sendAlert(provider, task).catch(e => console.error("[AI credit alert] could not send:", e));
}

async function sendAlert(provider: PlanAiProvider, task: string): Promise<void> {
  const { name, url } = BILLING[provider];
  const title = `${name} is out of credit`;
  const body = `Plan AI calls are failing (first: ${task}). Top up at ${url}`;
  console.error(`[AI credit alert] ${title} — ${body}`);

  const { sendInternalEmail } = await import("./email-service");
  const { sendFirebasePush } = await import("./notification-service");
  const { db } = await import("./db");
  const { users } = await import("@shared/schema");
  const { eq } = await import("drizzle-orm");

  const results = await Promise.allSettled([
    sendInternalEmail({
      subject: `⚠️ ${title}: plan AI is failing`,
      text:
        `${name} refused a plan AI call (task: ${task}) because the account has no credit left.\n\n` +
        `Until it's topped up, every plan task on ${name} fails: new plans, next blocks, daily enrichment, ` +
        `reassessments, one-off sessions and Run Compare analyses. In-run coaching isn't affected.\n\n` +
        `Top up (and consider auto-reload): ${url}\n` +
        `Or switch PLAN_AI_PROVIDER in Railway to the other provider for now.\n\n` +
        `Failed enrichment retries at the next daily run (06:00 UTC). This alert repeats at most every 6 hours.`,
      html:
        `<p><strong>${name}</strong> refused a plan AI call (task: <code>${task}</code>) because the account has no credit left.</p>` +
        `<p>Until it's topped up, every plan task on ${name} fails: new plans, next blocks, daily enrichment, reassessments, ` +
        `one-off sessions and Run Compare analyses. In-run coaching isn't affected.</p>` +
        `<p><a href="${url}">Top up</a> (and consider auto-reload), or switch <code>PLAN_AI_PROVIDER</code> in Railway to the other provider for now.</p>` +
        `<p>Failed enrichment retries at the next daily run (06:00 UTC). This alert repeats at most every 6 hours.</p>`,
    }),
    (async () => {
      const admins = await db.select({ id: users.id }).from(users).where(eq(users.isAdmin, true));
      await Promise.all(admins.map(a => sendFirebasePush(a.id, title, body, { type: "admin_alert" })));
    })(),
  ]);
  for (const r of results) if (r.status === "rejected") console.error("[AI credit alert] channel failed:", r.reason);
}
