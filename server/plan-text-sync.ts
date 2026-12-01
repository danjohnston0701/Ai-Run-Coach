// Keeps a session's heart-rate wording in line with the zone the server stores for it.
//
// The plan AI writes its own bpm figures into the text ("roughly 125–142 bpm"), but the stored
// zone, which the live coach and the apps use, is worked out by the server from the runner's
// max HR. Ravi (2026-12-01) got "125–142 bpm" in the text of a session whose stored easy zone
// was 107–125. The review pass can't catch it: it never sees the bpm values.
//
// One bpm range in the text → it becomes the stored range. More than one (work and recovery on
// a rep session) is left alone, because we can't tell which is which. No heart-rate source →
// any bracketed aside that mentions bpm is removed.

const BPM_RANGE = /(\d{2,3})\s*(?:–|-|—|to)\s*(\d{2,3})\s*bpm/gi;
const BPM_ASIDE = /\s*\([^()]*\bbpm\b[^()]*\)/gi;

export function alignBpmInText(
  text: string | null | undefined,
  minBpm: number | null | undefined,
  maxBpm: number | null | undefined,
  hasHeartRateSource: boolean,
): string | null | undefined {
  if (!text) return text;
  // No heart-rate source: drop "(about 120–140 bpm if you wear a monitor)".
  if (!hasHeartRateSource) return text.replace(BPM_ASIDE, "");
  if (minBpm == null || maxBpm == null) return text;
  const ranges = text.match(BPM_RANGE);
  if (!ranges || ranges.length !== 1) return text;
  return text.replace(BPM_RANGE, `${Math.round(minBpm)}–${Math.round(maxBpm)} bpm`);
}
