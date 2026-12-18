/**
 * How often the live coach says the runner's name (Daniel, 2026-12-19: "the use of the user's
 * name is a bit excessive"). Each cue is written on its own, and the runner profile invites the
 * AI to use the name, so ~5 cues in 6 opened with it ("Daniel, your cadence is…").
 *
 * The server remembers when a spoken cue last contained the runner's first name, and each live
 * cue's prompt says either "don't use the name this time" or "you may use it once". The AI's
 * reply is never edited; this only steers the prompt. With cues every 1.5–3 minutes and an
 * 8-minute gap, the name comes up roughly once every three or four cues.
 *
 * In memory per server instance: on a restart, or a cue answered by another instance, the worst
 * case is the name being allowed one cue early.
 */
import { firstNameOf } from "./utils/first-name";

export const NAME_REUSE_GAP_MS = 8 * 60_000;

const lastNameSpokenAt = new Map<string, number>();

function mentions(text: string | undefined | null, firstName: string): boolean {
  if (!text) return false;
  const escaped = firstName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}])${escaped}($|[^\\p{L}])`, "iu").test(text);
}

/** The prompt line for this cue, or "" when the runner's name isn't known. */
export function nameUseRule(
  userId: string | null | undefined,
  runnerName: string | null | undefined,
  recentMessages?: unknown,
  now = Date.now(),
): string {
  const firstName = firstNameOf(runnerName);
  if (!firstName) return "";
  const last = userId ? lastNameSpokenAt.get(String(userId)) : undefined;
  const recent = Array.isArray(recentMessages) ? recentMessages.slice(-2).map(String) : [];
  const usedRecently = (last !== undefined && now - last < NAME_REUSE_GAP_MS) || recent.some((m) => mentions(m, firstName));
  return usedRecently
    ? `\n\nNAME: Do not use the runner's name (${firstName}) in this message. You said it recently, and hearing it in every cue sounds unnatural.`
    : `\n\nNAME: Use the runner's first name (${firstName}) once in this message, where it sounds natural (it doesn't have to come first).`;
}

/** Call with every cue that is about to be spoken. */
export function noteCueSpoken(
  userId: string | null | undefined,
  runnerName: string | null | undefined,
  text: string | null | undefined,
  now = Date.now(),
): void {
  const firstName = firstNameOf(runnerName);
  if (!userId || !firstName || !mentions(text, firstName)) return;
  lastNameSpokenAt.set(String(userId), now);
  if (lastNameSpokenAt.size > 5000) {
    for (const [id, at] of lastNameSpokenAt) if (now - at > NAME_REUSE_GAP_MS) lastNameSpokenAt.delete(id);
  }
}
