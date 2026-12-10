package live.airuncoach.airuncoach.domain.model

/**
 * Heart Rate Training Zones with descriptions, pace guidance, and effort levels
 */
data class HeartRateZoneInfo(
    val zone: Int,              // 1-5
    val name: String,           // Zone 1, Zone 2, etc
    val hrPercentMin: Int,      // % of max HR
    val hrPercentMax: Int,
    val description: String,    // What it feels like
    val paceGuidance: String,   // e.g., "Very easy pace - brisk walk to easy jog"
    val benefits: String,       // What you build in this zone
    val effort: String          // Easy, Moderate, Hard, etc
)

object HeartRateZones {
    /**
     * Lower bound of zones 1–5 and the top of zone 5, as fractions of max HR — the ONE zone
     * model in the Android app. Mirrors server/heart-rate-zones.ts ZONE_BOUNDS, iOS
     * HeartRateZoneModel.swift, shared RunAnalytics.kt, Garmin RunView.mc _hrZone and Wear
     * RunScreenState.hrZone: change them all together.
     *
     * Anchored on Jack Daniels' running bands (easy 65–79%, threshold 88–92%). The old generic
     * 60/70/80/90 split put real runners' easy runs (67–86% of max, median ~77%, every runner
     * with HR + DOB on 2026-12-03) in Zone 3, so the coach called genuinely easy runs too hard.
     */
    val ZONE_BOUNDS = doubleArrayOf(0.55, 0.68, 0.79, 0.87, 0.93, 1.0)

    /** Zone 1–5 for a heart rate (below Zone 1's floor still counts as Zone 1). */
    fun zoneFor(hr: Number, maxHr: Number): Int {
        val m = maxHr.toDouble(); val h = hr.toDouble()
        if (h <= 0.0 || m <= 0.0) return 1
        val pct = h / m
        for (z in 5 downTo 2) if (pct >= ZONE_BOUNDS[z - 1]) return z
        return 1
    }

    /** Upper bound in bpm of zone 1–4 (zone 5's is max HR). */
    fun zoneTop(zone: Int, maxHr: Number): Int = (maxHr.toDouble() * ZONE_BOUNDS[zone.coerceIn(1, 5)]).toInt()

    /**
     * Tanaka formula: 208 - (0.7 × age) — significantly more accurate than 220-age,
     * especially for athletes over 40. Validated in a meta-analysis of 351 studies.
     * Server-side calcMaxHR() uses the same formula for consistency.
     */
    fun getMaxHeartRate(age: Int): Int {
        return (208 - (0.7 * age)).toInt()
    }

    fun getZoneInfo(zone: Int): HeartRateZoneInfo {
        return when (zone) {
            1 -> HeartRateZoneInfo(
                zone = 1,
                name = "Zone 1: Active Recovery",
                hrPercentMin = 55,
                hrPercentMax = 68,
                description = "Very easy, restorative running. Perfect for recovery days and easy warm-ups.",
                paceGuidance = "Very easy pace - brisk walk to light jog. You should feel relaxed and energized.",
                benefits = "Promotes blood flow, aids recovery, builds aerobic base without stress",
                effort = "Very Easy"
            )
            2 -> HeartRateZoneInfo(
                zone = 2,
                name = "Zone 2: Endurance/Aerobic",
                hrPercentMin = 68,
                hrPercentMax = 79,
                description = "Comfortable, sustainable effort — about 68–79% of your max heart rate. The \"talk test\" zone: you can hold a full conversation without gasping. Should feel like a 3–4 out of 10 effort. This is genuinely easy, not moderate.",
                paceGuidance = "Easy, conversational pace — typically 1–3 minutes per km slower than your tempo pace, and 90+ seconds slower than your average training pace. Slower than you think. If you cannot speak in full sentences, you have gone too fast.",
                benefits = "Builds aerobic base, improves fat burning, increases capillary density, foundation for all running, conditions the heart",
                effort = "Easy"
            )
            3 -> HeartRateZoneInfo(
                zone = 3,
                name = "Zone 3: Steady",
                hrPercentMin = 79,
                hrPercentMax = 87,
                description = "Challenging but sustainable. Can speak in short sentences only.",
                paceGuidance = "Steady tempo - moderate pace. Can speak but feel effort. Breathy but controlled.",
                benefits = "Increases lactate threshold, improves running economy, builds mental toughness",
                effort = "Moderate to Hard"
            )
            4 -> HeartRateZoneInfo(
                zone = 4,
                name = "Zone 4: Threshold",
                hrPercentMin = 87,
                hrPercentMax = 93,
                description = "Comfortably hard tempo/threshold effort. Short phrases only.",
                paceGuidance = "Tempo pace - comfortably hard. Short phrases only. Breathing is heavy but controlled.",
                benefits = "Increases VO2 max, improves aerobic capacity, builds speed and power",
                effort = "Hard"
            )
            5 -> HeartRateZoneInfo(
                zone = 5,
                name = "Zone 5: VO2 Max",
                hrPercentMin = 93,
                hrPercentMax = 100,
                description = "Maximum intensity, all-out sprint effort. No talking.",
                paceGuidance = "Sprint pace - maximal effort. Breathing maximal, cannot speak at all.",
                benefits = "Peak performance, builds top-end speed, high intensity interval training",
                effort = "Maximum"
            )
            else -> getZoneInfo(2) // Default to Zone 2
        }
    }

    fun getAllZones(): List<HeartRateZoneInfo> {
        return (1..5).map { getZoneInfo(it) }
    }

    /**
     * Calculate target HR zone range for a given zone
     */
    fun getTargetHRRange(zone: Int, maxHR: Int): IntRange {
        val zoneInfo = getZoneInfo(zone)
        val minHR = (maxHR * zoneInfo.hrPercentMin / 100.0).toInt()
        val maxHRZone = (maxHR * zoneInfo.hrPercentMax / 100.0).toInt()
        return minHR..maxHRZone
    }

    /**
     * Estimate zone 2 pace based on user's fitness level and max heart rate
     * Returns pace in min/km
     */
    fun estimateZone2Pace(
        maxHeartRate: Int,
        age: Int,
        fitnessLevel: String // "beginner", "intermediate", "advanced"
    ): Double {
        // Zone 2 bounds: ZONE_BOUNDS[1]..ZONE_BOUNDS[2]
        val zone2HR = maxHeartRate * (ZONE_BOUNDS[1] + ZONE_BOUNDS[2]) / 2 // midpoint of zone 2

        // Base pace multiplier varies by fitness
        val paceMultiplier = when (fitnessLevel.lowercase()) {
            "beginner" -> 1.3    // 10-11 min/km
            "intermediate" -> 1.0 // 7-8 min/km
            "advanced" -> 0.85   // 5.5-6.5 min/km
            else -> 1.0
        }

        // Rough estimate: younger/fitter = faster zone 2
        val ageFactor = (40.0 / age) * 0.5 + 0.75
        return paceMultiplier * ageFactor
    }
}
