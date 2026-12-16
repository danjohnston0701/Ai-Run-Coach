package live.airuncoach.airuncoach.utils

import kotlin.math.roundToInt

/**
 * "Heads-up" before the next segment of a planned session: ~15 s (timed segment) or 60–100 m
 * (distance segment) before a rep or a new section starts, the coach says what's coming and how
 * to run it ("Warm-up ends in about 15 seconds. Then rep 1 of 6: 1 minute. Get ready to lift the
 * effort: quick, light steps, tall posture."). Built from the session timeline itself, so every
 * plan gets it whatever the AI wrote, and spoken verbatim (no AI call, so it's on time).
 *
 * Not before a recovery (the rep's own cue already says how long it lasts, and in short reps a
 * warning before every recovery is too much talk), not before the end of the session, never in
 * heart-rate segments (no known end), and not in segments too short to fit a warning between the
 * cue that started them and the next one.
 *
 * The 15 s lead is deliberate: phase-start cues wait for the 15 s gap after any cue, so a warning
 * spoken ~15 s before the change leaves the "rep 3, go" cue on time.
 *
 * Added 2026-12-16 after Ravi's fartlek feedback ("a short heads-up would make it easier to
 * prepare"). iOS `SegmentHeadsUp.swift` is a line-for-line port: change both together.
 */
object SegmentHeadsUp {

    const val TIME_WINDOW_FROM_SEC = 14.0
    const val TIME_WINDOW_TO_SEC = 18.0
    const val DIST_WINDOW_FROM_M = 60.0
    const val DIST_WINDOW_TO_M = 100.0
    const val MIN_TIMED_SEGMENT_SEC = 35.0
    const val MIN_DISTANCE_SEGMENT_M = 200.0

    data class Segment(
        val name: String,
        val isWork: Boolean,
        val repNum: Int,          // 1-indexed within its rep group
        val totalReps: Int,       // 1 for a non-repeating phase
        val durationSec: Double,  // > 0 → ends on time
        val distanceM: Double,    // > 0 (and durationSec == 0) → ends on distance
        val isHr: Boolean = false,
    )

    enum class Kind { WARMUP, COOLDOWN, RECOVERY, WORK, STEADY }

    fun kind(s: Segment): Kind {
        val n = s.name.lowercase()
        return when {
            n.contains("warm") -> Kind.WARMUP
            n.contains("cool") -> Kind.COOLDOWN
            !s.isWork -> Kind.RECOVERY
            s.totalReps > 1 -> Kind.WORK
            else -> Kind.STEADY
        }
    }

    /** True when the warning is due now. [remainingSec] for a timed segment, [remainingM] for a distance one. */
    fun isDue(current: Segment, next: Segment?, remainingSec: Double?, remainingM: Double?): Boolean {
        if (next == null || current.isHr) return false
        if (kind(next) == Kind.RECOVERY || kind(next) == Kind.WARMUP) return false
        return when {
            current.durationSec > 0 -> current.durationSec >= MIN_TIMED_SEGMENT_SEC &&
                remainingSec != null && remainingSec in TIME_WINDOW_FROM_SEC..TIME_WINDOW_TO_SEC
            current.distanceM > 0 -> current.distanceM >= MIN_DISTANCE_SEGMENT_M &&
                remainingM != null && remainingM in DIST_WINDOW_FROM_M..DIST_WINDOW_TO_M
            else -> false
        }
    }

    fun message(current: Segment, next: Segment, isWalk: Boolean): String {
        val curLabel = when (kind(current)) {
            Kind.WARMUP -> "Warm-up"
            Kind.RECOVERY -> "Recovery"
            Kind.WORK -> if (current.repNum == current.totalReps) "Last rep" else "This rep"
            else -> "This section"
        }
        val lead = if (current.durationSec > 0) "$curLabel ends in about 15 seconds."
                   else "$curLabel ends in under 100 metres."
        val measure = measure(next)
        val then = when (kind(next)) {
            Kind.WORK -> "Then rep ${next.repNum} of ${next.totalReps}" + (measure?.let { ": $it." } ?: ".")
            Kind.COOLDOWN -> "Then your cool-down."
            else -> "Then ${displayName(next.name)}" + (measure?.let { ": $it." } ?: ".")
        }
        val n = next.name.lowercase()
        val cue = when (kind(next)) {
            Kind.WORK -> when {
                n.startsWith("run") || n.startsWith("jog") -> "Get ready to jog, nice and relaxed."
                next.repNum == next.totalReps -> "Last one. Get ready to lift the effort."
                next.repNum > 1 -> "Get ready to lift the effort."
                isWalk -> "Get ready to pick up the pace: brisk, quick steps."
                else -> "Get ready to lift the effort: quick, light steps, tall posture."
            }
            Kind.COOLDOWN -> if (isWalk) "Ease down to an easy walk and let your breathing settle."
                             else "Ease down to an easy jog and let your breathing settle."
            else -> "Build into it smoothly rather than sprinting the start."
        }
        return "$lead $then $cue"
    }

    fun measure(s: Segment): String? {
        if (s.isHr) return null
        if (s.durationSec > 0) {
            val t = s.durationSec.roundToInt()
            val m = t / 60
            val sec = t % 60
            return when {
                t < 60 -> "$t seconds"
                sec == 0 -> if (m == 1) "1 minute" else "$m minutes"
                t < 120 -> "$t seconds"
                else -> "$m minutes $sec seconds"
            }
        }
        if (s.distanceM > 0) {
            if (s.distanceM < 1000) return "${(s.distanceM / 10).roundToInt() * 10} metres"
            val km = (s.distanceM / 100).roundToInt() / 10.0
            return if (km == km.toInt().toDouble()) "${km.toInt()} kilometres" else "$km kilometres"
        }
        return null
    }

    private fun displayName(name: String): String =
        name.replace('_', ' ').trim().lowercase().ifEmpty { "the next section" }
}
