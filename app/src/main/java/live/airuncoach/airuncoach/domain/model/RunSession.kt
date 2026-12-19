package live.airuncoach.airuncoach.domain.model

import com.google.gson.annotations.SerializedName
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.abs

data class RunSession(
    val id: String,
    val startTime: Long,
    val endTime: Long?,
    val duration: Long, // milliseconds
    val distance: Double, // meters
    val averageSpeed: Float, // m/s
    val maxSpeed: Float, // m/s
    val averagePace: String?, // min/km format - nullable as API may not always provide
    val currentPace: String? = null, // Real-time/instant pace from recent GPS data
    val calories: Int,
    val cadence: Int, // steps per minute
    val heartRate: Int, // beats per minute
    val routePoints: List<LocationPoint>,
    val kmSplits: List<KmSplit>,
    val isStruggling: Boolean = false,
    val phase: CoachingPhase = CoachingPhase.GENERIC,
    
    // Weather data captured at run start - CRITICAL for weather impact analysis
    val weatherAtStart: WeatherData?,
    val weatherAtEnd: WeatherData?,
    
    // Terrain analysis data - for route similarity comparison
    val totalElevationGain: Double, // meters climbed
    val totalElevationLoss: Double, // meters descended
    val averageGradient: Float, // percentage
    val maxGradient: Float, // percentage
    val terrainType: TerrainType? = null, // flat, hilly, mountainous — nullable for old runs
    
    // Route identification for comparison
    val routeHash: String?, // Hash of route coordinates for similarity matching
    val routeName: String?, // User-defined or auto-generated route name
    
    // External sync source (e.g., "garmin", "strava", null for native runs)
    val externalSource: String? = null,
    val externalId: String? = null,

    // User-selected activity for this session: "run" or "walk".
    val sessionType: String = "run",
    
    // Garmin upload tracking (for Ai Run Coach runs uploaded TO Garmin)
    val uploadedToGarmin: Boolean? = null,
    val garminActivityId: String? = null,
    
    // Garmin device information (if run was from or enriched with Garmin data)
    val garminDeviceName: String? = null,
    // Links this run to its Garmin companion (watch) session for deterministic server-side
    // merge/enrichment — avoids the fuzzy distance-tolerance match on duplicate uploads.
    val garminCompanionSessionId: String? = null,
    
    // TRUE if run was enriched with Garmin data (HR, cadence, elevation, etc.)
    val hasGarminData: Boolean = false,

    val isActive: Boolean = false,

    // Post-run UX + analysis context
    val name: String? = null, // user-facing run name (editable)
    val difficulty: String? = null, // backend-provided difficulty (easy/moderate/hard)
    val userComments: String? = null, // user's self-assessment / notes
    val strugglePoints: List<StrugglePoint> = emptyList(), // detected pace-drop events

    // Optional time-series data (present for some sources like Garmin)
    // Keep nullable to avoid Gson setting non-null lists to null when fields are absent.
    val heartRateData: List<Int>? = null,
    val paceData: List<Double>? = null,

    // AI coaching notes captured during the run (optional)
    val aiCoachingNotes: List<AiCoachingNote> = emptyList(),
    // Whether the AI coach was on for this session. Null when the phone never took part (a run
    // saved by the watch on its own) — the phone always records true/false, including when it
    // patches its context onto a watch-saved run. See isWatchOnlySession.
    val aiCoachEnabled: Boolean? = null,

    // Run goals for target tracking (optional)
    val targetDistance: Double? = null, // kilometers
    val targetTime: Long? = null, // milliseconds
    val wasTargetAchieved: Boolean? = null,
    
    // Training plan context (if this run is part of a coached plan)
    val linkedWorkoutId: String? = null, // ID of the planned workout this run executes
    val linkedPlanId: String? = null, // ID of the training plan this run belongs to
    val planProgressWeek: Int? = null, // Which week of the plan (1-12)
    val planProgressWeeks: Int? = null, // Total weeks in the plan
    val workoutType: String? = null, // "easy", "tempo", "intervals", "long_run", etc.
    val workoutIntensity: String? = null, // "z1", "z2", "z3", "z4", "z5"
    val workoutDescription: String? = null, // e.g., "Zone 2 aerobic building session"
    // "count" / "leave_open" — see PlanSessionChoice / runs.plan_session_choice
    val planSessionChoice: String? = null,
    // Phased sessions: the timeline as run (runs.session_phases), for the summary's session chart.
    val sessionPhases: List<SessionPhaseRecord>? = null,
    // Effort score worked out by the server (server/effort-score.ts); null from older servers / lists.
    val effortScore: ServerEffortScore? = null,
    
    // Group run context (if this run is part of a group run)
    val groupRunId: String? = null, // ID of the group run this run belongs to

    // Extended metrics (from server)
    val avgSpeed: Float? = null, // m/s - override for avg moving speed
    val movingTime: Long? = null, // seconds
    val elapsedTime: Long? = null, // seconds (includes pauses)
    val maxCadence: Int? = null, // spm
    val avgStrideLength: Float? = null, // meters
    val minElevation: Double? = null, // meters
    val maxElevation: Double? = null, // meters
    val steepestIncline: Float? = null, // percent
    val steepestDecline: Float? = null, // percent
    val totalSteps: Int? = null, // total steps taken during the run (from step counter)
    val activeCalories: Int? = null, // kcal
    val restingCalories: Int? = null, // kcal
    val estSweatLoss: Float? = null, // liters
    val minHeartRate: Int? = null, // bpm

    // ── Running Dynamics (from Garmin companion watch) ────────────────────────
    val avgGroundContactTime: Float? = null,     // ms – avg foot contact per step (200-300ms normal)
    val minGroundContactTime: Float? = null,     // ms – best GCT during run
    val maxGroundContactTime: Float? = null,     // ms – worst GCT during run
    val avgGroundContactBalance: Float? = null,  // % – left/right symmetry (50% = perfect)
    val avgVerticalOscillation: Float? = null,   // cm – avg torso bounce (6-8cm efficient)
    val maxVerticalOscillation: Float? = null,   // cm – worst bounce reading
    val avgVerticalRatio: Float? = null,         // % – oscillation / stride ratio (8-10% efficient)
    val minStrideLength: Float? = null,          // m – shortest stride (e.g. steep uphill)
    val maxStrideLength: Float? = null,          // m – longest stride

    // ── Training Effect & Recovery ────────────────────────────────────────────
    val aerobicTrainingEffect: Float? = null,    // 0-5
    val anaerobicTrainingEffect: Float? = null,  // 0-5
    val trainingEffectLabel: String? = null,     // "Recovery"|"Base"|"Tempo"|"Threshold"|"VO2 Max"
    val recoveryTimeMinutes: Int? = null,        // minutes until fully recovered
    val vo2MaxEstimate: Float? = null,           // ml/kg/min estimated from this run

    // ── Power & Respiration (device-dependent, null if unsupported) ───────────
    val avgRunningPower: Int? = null,            // watts – average running power
    val maxRunningPower: Int? = null,            // watts – peak running power
    val avgRespirationRate: Float? = null,       // breaths/min – average respiration

    // ── Environmental (from Garmin GPS) ──────────────────────────────────────
    val avgAmbientPressure: Float? = null,       // Pa – barometric pressure
    val avgBearing: Float? = null,               // degrees – average heading

    // ── Time-series data from watch (for graphs) ──────────────────────────────
    val groundContactTimeData: List<Float>? = null,    // GCT per 2s sample
    val groundContactBalanceData: List<Float>? = null, // balance per 2s sample
    val verticalOscillationData: List<Float>? = null,  // VO per 2s sample
    val verticalRatioData: List<Float>? = null,        // VR per 2s sample
    val strideLengthData: List<Float>? = null,         // stride per 2s sample
    val cadenceData: List<Int>? = null,                // cadence per 2s sample
    val altitudeData: List<Float>? = null,             // altitude per GPS sample
    val bearingData: List<Float>? = null,              // bearing per sample
    val runningPowerData: List<Int>? = null,           // running power per 2s sample
    val respirationRateData: List<Float>? = null,      // respiration rate per 2s sample

    // ── Heart Rate Zone breakdown (pre-computed by server, more accurate than derived) ──
    val avgHeartRateZone: Int? = null,       // 1-5 average HR zone for the run
    val timeInZone1: Int? = null,            // seconds in Zone 1
    val timeInZone2: Int? = null,            // seconds in Zone 2
    val timeInZone3: Int? = null,            // seconds in Zone 3
    val timeInZone4: Int? = null,            // seconds in Zone 4
    val timeInZone5: Int? = null,            // seconds in Zone 5

    // Run achievements and milestones
    // Nullable to allow Gson to handle older JSON without this field
    val achievements: List<RunAchievement>? = null // Personal bests and milestone badges
) {
    fun getDistanceInKm(): Double = distance / 1000.0
    
    fun getFormattedDuration(): String {
        val seconds = (duration / 1000) % 60
        val minutes = (duration / (1000 * 60)) % 60
        val hours = (duration / (1000 * 60 * 60))
        
        return if (hours > 0) {
            String.format("%02d:%02d:%02d", hours, minutes, seconds)
        } else {
            String.format("%02d:%02d", minutes, seconds)
        }
    }
    
    fun getDifficultyLevel(): String {
        // Use elevation gain per km as the primary metric - this reflects the
        // actual climbing effort regardless of route shape (out-and-back vs loop)
        if (distance <= 0 || totalElevationGain <= 0) {
            return "flat"
        }

        // totalElevationGain is in metres, distance is in metres
        // elevationPerKm = metres gained per km of running
        val elevationPerKm = totalElevationGain / (distance / 1000.0)

        // Calibrated for road/trail running using real-world reference points:
        //   flat    < 8 m/km  — marathon courses, towpaths, park runs
        //   rolling 8–20 m/km — gentle undulations, Surrey Hills road loop
        //   hilly   20–40 m/km — noticeable hills, typical fell-race approach
        //   steep   40–70 m/km — challenging terrain, Snowdon via Pyg Track (~60 m/km)
        //   extreme > 70 m/km — mountain/technical trail, race-standard ascent
        return when {
            elevationPerKm < 8.0  -> "flat"
            elevationPerKm < 20.0 -> "rolling"
            elevationPerKm < 40.0 -> "hilly"
            elevationPerKm < 70.0 -> "steep"
            else                  -> "extreme"
        }
    }
    
    fun getFormattedDate(): String {
        val date = Date(startTime)
        val format = SimpleDateFormat("dd/MM/yyyy", Locale.getDefault())
        return format.format(date)
    }
    
    // @Serializable data class below
    
    /**
     * Calculates route similarity score with another run (0.0 to 1.0)
     * Used for weather impact analysis - compare similar routes with different weather
     */
    fun calculateRouteSimilarity(other: RunSession): Float {
        // Route hash exact match
        if (routeHash != null && routeHash == other.routeHash) {
            return 1.0f
        }
        
        var similarityScore = 0f
        var factors = 0
        
        // Distance similarity (within 10%)
        val distanceDiff = abs(distance - other.distance) / distance
        if (distanceDiff < 0.1) {
            similarityScore += (1 - distanceDiff * 10).toFloat()
            factors++
        }
        
        // Elevation gain similarity (within 20%)
        if (totalElevationGain > 0 && other.totalElevationGain > 0) {
            val elevationDiff = abs(totalElevationGain - other.totalElevationGain) / totalElevationGain
            if (elevationDiff < 0.2) {
                similarityScore += (1 - elevationDiff * 5).toFloat()
                factors++
            }
        }
        
        // Terrain type match
        if (terrainType == other.terrainType) {
            similarityScore += 1.0f
            factors++
        }
        
        return if (factors > 0) similarityScore / factors else 0f
    }
}

enum class TerrainType {
    @SerializedName("FLAT", alternate = ["flat", "Flat"])
    FLAT,           // < 2% average gradient
    @SerializedName("ROLLING", alternate = ["rolling", "Rolling"])
    ROLLING,        // 2-5% average gradient
    @SerializedName("HILLY", alternate = ["hilly", "Hilly"])
    HILLY,          // 5-10% average gradient
    @SerializedName("MOUNTAINOUS", alternate = ["mountainous", "Mountainous"])
    MOUNTAINOUS     // > 10% average gradient
}

/**
 * Recorded on a watch with no phone-side session: no live coaching happened, but the run is
 * fully analysed after sync. Garmin / Wear OS: saved by the watch's own session/end with nothing
 * from the phone patched on (the phone always sets aiCoachEnabled and adds coaching notes when it
 * took part). Apple Watch: the iPhone uploads an un-mirrored standalone workout as
 * workoutType "watch_standalone".
 */
val RunSession.isWatchOnlySession: Boolean
    get() {
        if (workoutType == "watch_standalone") return true
        val watchSaved = externalSource == "garmin_companion" || externalSource == "wearos_companion"
        // Gson leaves absent lists null despite the Kotlin default, hence the null-safe check.
        @Suppress("SENSELESS_COMPARISON")
        val noNotes = aiCoachingNotes == null || aiCoachingNotes.isEmpty()
        return watchSaved && aiCoachEnabled == null && noNotes
    }
