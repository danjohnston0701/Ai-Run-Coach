// Regular sessions (club runs, parkrun) stored on the plan (2026-12-18).
//
// The runner lists them on the generate screen, but they only ever reached block 1's prompt:
// nothing was saved, so the next block, a change of training days and the text rewrite didn't
// know about them. Daniel's plan (Wed/Fri/Sun + Saturday parkrun) had Friday's session called
// "Post-Parkrun Recovery… the day after parkrun", and Friday–Saturday–Sunday was three running
// days in a row with nothing saying so.
//
// Days here are Monday-first 1–7 like the rest of the plan code. The apps send 0 = Sun … 6 = Sat.
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export interface StoredRegularSession {
  name: string;
  dayOfWeek: number;              // 1 = Mon … 7 = Sun
  time?: string;                  // "08:00"
  distanceKm?: number;
  countsTowardWeeklyTotal: boolean;
}

/** From the generate request (0 = Sun … 6 = Sat) to what the plan stores. */
export function toStoredRegularSessions(input: Array<{ name: string; dayOfWeek: number; timeHour?: number; timeMinute?: number; distanceKm?: number; countsTowardWeeklyTotal?: boolean }> = []): StoredRegularSession[] {
  return input
    .filter(s => s && typeof s.name === "string" && s.name.trim() && Number.isInteger(Number(s.dayOfWeek)))
    .map(s => ({
      name: s.name.trim().slice(0, 80),
      dayOfWeek: Number(s.dayOfWeek) === 0 ? 7 : Math.min(7, Math.max(1, Number(s.dayOfWeek))),
      ...(s.timeHour != null ? { time: `${String(s.timeHour).padStart(2, "0")}:${String(s.timeMinute ?? 0).padStart(2, "0")}` } : {}),
      ...(Number(s.distanceKm) > 0 ? { distanceKm: Number(s.distanceKm) } : {}),
      countsTowardWeeklyTotal: !!s.countsTowardWeeklyTotal,
    }));
}

/** What's stored on a plan (JSONB, may be null or junk). */
export function readRegularSessions(raw: unknown): StoredRegularSession[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((s: any) => s && typeof s.name === "string" && Number(s.dayOfWeek) >= 1 && Number(s.dayOfWeek) <= 7)
    .map((s: any) => ({ name: s.name, dayOfWeek: Number(s.dayOfWeek), time: s.time, distanceKm: s.distanceKm, countsTowardWeeklyTotal: !!s.countsTowardWeeklyTotal }));
}

/** "parkrun (Saturday 08:00, 5 km)". */
export const describeRegularSession = (s: StoredRegularSession) =>
  `${s.name} (${DAY_NAMES[s.dayOfWeek - 1]}${s.time ? ` ${s.time}` : ""}${s.distanceKm ? `, ${s.distanceKm} km` : ""})`;

/** Next-block prompt section (block 1 has its own, from the request). */
export function regularSessionsPrompt(list: StoredRegularSession[], daysPerWeek: number): string {
  if (!list.length) return "";
  return `
━━━ REGULAR SESSIONS IN THIS ATHLETE'S WEEK ━━━
${list.map(s => `- "${s.name}": ${DAY_NAMES[s.dayOfWeek - 1]} (dayOfWeek ${s.dayOfWeek})${s.time ? ` at ${s.time}` : ""}${s.distanceKm ? `, ${s.distanceKm} km` : ""} — ${s.countsTowardWeeklyTotal
    ? `counts toward the ${daysPerWeek} sessions a week: schedule a session named after it on that day`
    : "the athlete runs it anyway: do NOT schedule a coached session that day, and treat it as a hard effort when placing the days around it"}`).join("\n")}
`;
}

/**
 * Regular sessions that aren't plan sessions (the runner does them on top) as stand-in hard
 * sessions for spacing: a quality session never lands the day before or after them. Pinned and
 * locked; callers remove them again (`__regular`).
 */
export function regularStandIns(list: StoredRegularSession[]): any[] {
  return list.filter(s => !s.countsTowardWeeklyTotal)
    .map(s => ({ workoutType: "tempo", effortLabel: "regular_session", dayOfWeek: s.dayOfWeek, description: s.name, isCompleted: true, __regular: true }));
}

/** Days the runner runs anyway on top of the plan. */
export const extraRunDays = (list: StoredRegularSession[]) =>
  [...new Set(list.filter(s => !s.countsTowardWeeklyTotal).map(s => s.dayOfWeek))];

/**
 * Three or more running days in a row once regular sessions are added to the plan days
 * (Sunday → Monday counts). Returns a sentence for the runner, or null.
 */
export function threeInARowNote(planDays: number[], list: StoredRegularSession[]): string | null {
  const extra = extraRunDays(list).filter(d => !planDays.includes(d));
  if (!extra.length) return null;
  const all = new Set([...planDays, ...extra].map(d => (d - 1) % 7));
  const runs: number[][] = [];
  for (let start = 0; start < 7; start++) {
    if (!all.has(start) || all.has((start + 6) % 7)) continue; // start of a streak
    const streak = [start];
    while (streak.length < 7 && all.has((streak[streak.length - 1] + 1) % 7)) streak.push((streak[streak.length - 1] + 1) % 7);
    if (streak.length >= 3) runs.push(streak);
  }
  const streak = runs.find(r => r.some(o => extra.includes(o + 1)));
  if (!streak) return null;
  const names = list.filter(s => !s.countsTowardWeeklyTotal && streak.includes(s.dayOfWeek - 1)).map(s => `${s.name} on ${DAY_NAMES[s.dayOfWeek - 1]}`);
  return `With ${names.join(" and ")}, ${DAY_NAMES[streak[0]]} to ${DAY_NAMES[streak[streak.length - 1]]} is ${streak.length} running days in a row. The sessions next to it stay easy, but a rest day in that stretch would help your legs recover.`;
}
