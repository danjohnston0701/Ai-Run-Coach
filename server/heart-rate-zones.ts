/**
 * Heart Rate Zone Utilities — the ONE definition of the zone model on the server.
 *
 * Zones are % of max HR, anchored on Jack Daniels' running bands (easy 65–79%, threshold
 * 88–92%), not the generic 50/60/70/80/90 fitness split. Checked against every runner with
 * HR + DOB on 2026-12-03: their slowest third of runs averaged 67–86% of max (median ~77%),
 * so the old Zone 2 (60–70%) put nearly every genuinely easy run in Zone 3 and the coach told
 * runners to slow down when they were already easy (Pizzardini's plan: Z2 101–118 bpm at 56).
 *
 * The same boundaries are mirrored, and must change together, in:
 *   Android  domain/model/HeartRateZone.kt (HeartRateZones.ZONE_BOUNDS) — every app screen uses it
 *   shared   RunAnalytics.kt
 *   iOS      HeartRateZoneModel.swift; Apple Watch WatchWorkoutManager.calculateZone
 *   Garmin   RunView.mc _hrZone;  Wear  RunScreenState.hrZone
 *
 * Max HR estimation (most accurate → least accurate):
 *   1. Observed peaks from run history — can only RAISE the age estimate (up to +25)
 *   2. Tanaka formula: 208 − 0.7 × age
 */

/** Lower bound of zones 1–5 and the top of zone 5, as fractions of max HR. */
export const ZONE_BOUNDS = [0.55, 0.68, 0.79, 0.87, 0.93, 1.0] as const;

/** Tanaka max HR for an age, or null when the age is missing or implausible. */
export function tanakaMaxHR(age: number | null | undefined): number | null {
  if (age == null || !Number.isFinite(age) || age < 10 || age > 100) return null;
  return Math.round(208 - 0.7 * age);
}

/**
 * Age in whole years from a stored DOB. Reads ISO ("1970-11-21", with or without a time) and
 * the day-first "19/10/1976" that apps wrote until mid-2026 (19 accounts; `new Date()` reads
 * that as NaN, or month-first when the day is ≤ 12). Returns null when unreadable/implausible.
 */
export function ageFromDob(dob: unknown, at: Date = new Date()): number | null {
  if (dob == null || dob === "") return null;
  let y: number, m: number, d: number;
  const s = dob instanceof Date ? dob.toISOString() : String(dob).trim();
  let match = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) { y = +match[1]; m = +match[2]; d = +match[3]; }
  else if ((match = s.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})$/))) { d = +match[1]; m = +match[2]; y = +match[3]; }
  else {
    const t = new Date(s);
    if (isNaN(t.getTime())) return null;
    y = t.getUTCFullYear(); m = t.getUTCMonth() + 1; d = t.getUTCDate();
  }
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  let age = at.getUTCFullYear() - y;
  if (at.getUTCMonth() + 1 < m || (at.getUTCMonth() + 1 === m && at.getUTCDate() < d)) age--;
  return age >= 5 && age <= 110 ? age : null;
}

/** Zone 1–5 for a heart rate. Below Zone 1's floor still counts as Zone 1. */
export function zoneForHR(hr: number, maxHR: number): number {
  if (!(hr > 0) || !(maxHR > 0)) return 1;
  const pct = hr / maxHR;
  for (let z = 5; z >= 2; z--) if (pct >= ZONE_BOUNDS[z - 1]) return z;
  return 1;
}

/**
 * Max HR for zones, used by plan generation, enrichment and session coaching alike (they
 * used to differ: generation took run AVERAGES as peaks, enrichment run MAXES). Each run's
 * peak (its average when no peak was recorded) can only raise the age estimate.
 */
export function estimateMaxHR(
  runs: Array<{ maxHeartRate?: number | null; avgHeartRate?: number | null }>,
  age: number | null | undefined,
): { maxHR: number; source: "run history" | "Tanaka formula" | "default" } {
  const peaks = runs.map(r => r.maxHeartRate ?? r.avgHeartRate ?? 0);
  const tanaka = tanakaMaxHR(age);
  if (tanaka == null) return { maxHR: 190, source: "default" };
  const maxHR = HeartRateZones.estimateMaxHRFromHistory(peaks, age as number);
  return { maxHR, source: maxHR > tanaka ? "run history" : "Tanaka formula" };
}

export class HeartRateZones {
  /**
   * Calculate max heart rate using the Tanaka formula (208 - 0.7 × age).
   * More accurate than 220-age for trained runners, especially over 40.
   */
  static getMaxHeartRate(age: number): number {
    return tanakaMaxHR(age) ?? 190;
  }

  /**
   * Estimate max HR from recent run history.
   * Uses the 99th-percentile of observed peak HRs — a single outlier run
   * often captures a true near-max effort.
   *
   * @param peakHRsFromRuns  Array of peak/max HR values recorded in recent runs
   * @param age              Athlete age (used as fallback if data is insufficient)
   * @returns Estimated maxHR in BPM
   */
  static estimateMaxHRFromHistory(peakHRsFromRuns: number[], age: number): number {
    // Need at least 3 runs with HR data for a meaningful estimate
    const validPeaks = peakHRsFromRuns.filter(hr => hr > 100 && hr < 230);
    if (validPeaks.length < 3) {
      return HeartRateZones.getMaxHeartRate(age);
    }

    // Sort descending and take the 95th-percentile peak to avoid outlier spikes
    const sorted = [...validPeaks].sort((a, b) => b - a);
    const p95Index = Math.max(0, Math.floor(sorted.length * 0.05));
    const observedMax = sorted[p95Index];

    // A training run's peak is a lower bound on max HR, never evidence it is lower than the
    // formula: someone who only runs easy never gets near it. Emma (2026-10) peaked at 160 on
    // easy club runs; using that as max HR put her easy runs (avg 127–155) in Zone 4–5.
    // Observed peaks can raise the estimate (up to +25), not lower it.
    const formulaMax = HeartRateZones.getMaxHeartRate(age);
    const clampedMax = Math.max(formulaMax, Math.min(formulaMax + 25, observedMax));

    return Math.round(clampedMax);
  }

  /**
   * Estimate lactate threshold HR (LTHR) from run history.
   * LTHR is typically ~85-92% of max HR for well-trained runners.
   * If pace/HR data is available, uses a pace-weighted estimate.
   *
   * @param avgHRsFromRuns  Array of { avgHR, avgPaceSecs } from recent runs
   * @param maxHR           Athlete max HR
   * @returns Estimated LTHR in BPM, or null if insufficient data
   */
  static estimateLTHRFromHistory(
    avgHRsFromRuns: Array<{ avgHR: number; avgPaceSecs: number }>,
    maxHR: number
  ): number | null {
    const validRuns = avgHRsFromRuns.filter(r => r.avgHR > 100 && r.avgPaceSecs > 0);
    if (validRuns.length < 5) return null;

    // Find runs where HR is in the z3-z4 range as threshold zone proxy
    const thresholdRuns = validRuns.filter(r => {
      const hrPct = r.avgHR / maxHR;
      return hrPct >= ZONE_BOUNDS[2] && hrPct <= ZONE_BOUNDS[4];
    });

    if (thresholdRuns.length < 2) return null;

    // Average HR from threshold-zone runs — a rough LTHR proxy
    const avgThresholdHR = thresholdRuns.reduce((sum, r) => sum + r.avgHR, 0) / thresholdRuns.length;
    return Math.round(avgThresholdHR);
  }

  /**
   * Get HR range for a specific zone
   * Returns { min: number, max: number } in BPM
   */
  static getZoneRange(zoneNumber: number, maxHR: number): { min: number; max: number } {
    const z = zoneNumber >= 1 && zoneNumber <= 5 ? zoneNumber : 2;
    return {
      min: Math.round(maxHR * ZONE_BOUNDS[z - 1]),
      max: Math.round(maxHR * ZONE_BOUNDS[z]),
    };
  }

  /**
   * Get zone description and effort level
   */
  static getZoneDescription(zoneNumber: number): {
    name: string;
    description: string;
    effortLabel: string;
  } {
    const descriptions: Record<number, any> = {
      1: {
        name: "Zone 1: Active Recovery",
        description: "Very easy, restorative running. Perfect for recovery days.",
        effortLabel: "Very easy - you should feel relaxed",
      },
      2: {
        name: "Zone 2: Endurance/Aerobic",
        description: "Comfortable, sustainable pace. The talk test zone.",
        effortLabel: "Easy - you can comfortably hold a conversation",
      },
      3: {
        name: "Zone 3: Steady/Marathon",
        description: "Steady, purposeful effort. Can speak in short sentences.",
        effortLabel: "Moderate - can speak but feel effort",
      },
      4: {
        name: "Zone 4: Threshold",
        description: "Comfortably hard, tempo/threshold effort. Speaking in short phrases only.",
        effortLabel: "Comfortably hard - short phrases only",
      },
      5: {
        name: "Zone 5: VO2 Max",
        description: "Hard interval effort up to maximum.",
        effortLabel: "Maximum - breathing maximal, cannot speak",
      },
    };

    return descriptions[zoneNumber] || descriptions[2];
  }

  /**
   * Get generic pace range guidance for a zone (beginner/intermediate/advanced)
   */
  static getZonePaceGuidance(zoneNumber: number, fitnessLevel: string): string {
    // Generic guidance based on fitness level
    const guidance: Record<number, Record<string, string>> = {
      1: {
        beginner: "10-13 min/km",
        intermediate: "8-10 min/km",
        advanced: "6-8 min/km",
      },
      2: {
        beginner: "9-12 min/km",
        intermediate: "7-9 min/km",
        advanced: "5.5-7 min/km",
      },
      3: {
        beginner: "7-10 min/km",
        intermediate: "5.5-7.5 min/km",
        advanced: "4.5-6 min/km",
      },
      4: {
        beginner: "6-8 min/km",
        intermediate: "4.5-6 min/km",
        advanced: "3.5-5 min/km",
      },
      5: {
        beginner: "5-7 min/km",
        intermediate: "3.5-5 min/km",
        advanced: "2.5-4 min/km",
      },
    };

    return (
      guidance[zoneNumber]?.[fitnessLevel.toLowerCase()] ||
      guidance[zoneNumber]?.intermediate ||
      "Unknown"
    );
  }
}
