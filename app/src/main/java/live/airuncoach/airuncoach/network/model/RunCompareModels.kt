package live.airuncoach.airuncoach.network.model

/**
 * Run Compare — `POST /api/run-compare` and `/api/run-compare/analysis`
 * (server/routes-run-compare.ts, computation in server/run-compare.ts).
 * iOS mirrors these in RunCompareModels.swift; change all three together.
 */
data class RunCompareRequest(val runIds: List<String>)

data class RunCompareResponse(
    val referenceId: String,
    val stepM: Int,
    val runs: List<CompareRun>,
    val analysis: RunCompareAnalysis?,
    val analysisUnavailable: String?
)

data class RunCompareAnalysisResponse(
    val analysis: RunCompareAnalysis,
    val cached: Boolean
)

data class CompareRun(
    val id: String,
    val name: String,
    val date: String?,
    val localDate: String?,
    val localTime: String?,
    val workoutType: String?,
    val recordingSource: String?,
    val knownRouteId: String?,
    val distanceKm: Double,
    val durationSec: Int,
    val avgPaceSec: Int?,
    val avgHr: Int?,
    val maxHr: Int?,
    val avgCadence: Int?,
    val elevationGainM: Int?,
    val weather: CompareWeather?,
    val hasTrack: Boolean,
    val hasHr: Boolean,
    val factors: CompareFactors,
    val training: CompareTraining?,
    val wellness: CompareWellness?,
    val series: List<ComparePoint> = emptyList(),
    val splits: List<CompareSplit> = emptyList(),
    val gap: List<CompareGap> = emptyList(),
    val roles: List<String> = emptyList()
)

data class CompareWeather(
    val temperature: Double?,
    val feelsLike: Double?,
    val humidity: Double?,
    val windSpeed: Double?,
    val condition: String?
)

data class CompareFactors(
    val firstHalfPaceSec: Int?,
    val secondHalfPaceSec: Int?,
    val splitRatio: Double?,
    val kmPaceVariabilityPct: Double?,
    val metresPerBeat: Double?,
    val hrDriftPct: Double?,
    val firstHalfHr: Int?,
    val secondHalfHr: Int?,
    val stoppedSec: Int,
    val climbM: Int?,
    val descentM: Int?
)

data class CompareTraining(
    val runs7d: Int,
    val km7d: Double,
    val runs28d: Int,
    val km28d: Double,
    val avgWeeklyKm42d: Double,
    val longestKm28d: Double,
    val daysSinceLastRun: Double?,
    val hardSessions7d: Int
)

data class CompareWellness(
    val sleepHours: Double?,
    val sleepScore: Int?,
    val stress: Int?,
    val bodyBattery: Int?,
    val hrv: Int?
)

data class ComparePoint(
    val d: Int,
    val t: Int,
    val pace: Int?,
    val hr: Int?,
    val cad: Int?,
    val alt: Double?
)

data class CompareSplit(
    val km: Int,
    val distanceM: Int,
    val timeSec: Int,
    val paceSec: Int,
    val hr: Int?,
    val cadence: Int?,
    val climbM: Int?,
    val descentM: Int?
)

data class CompareGap(val d: Int, val sec: Int)

data class RunCompareAnalysis(
    val headline: String = "",
    val summary: String = "",
    val runVerdicts: List<RunVerdict> = emptyList(),
    val keyMoments: List<KeyMoment> = emptyList(),
    val factors: List<CompareFactor> = emptyList(),
    val takeaways: List<String> = emptyList(),
    val nextSession: String = "",
    val generatedAt: String? = null
)

data class RunVerdict(val runId: String, val verdict: String)
data class KeyMoment(val fromKm: Double, val toKm: Double, val title: String, val detail: String)
data class CompareFactor(val name: String, val impact: String, val direction: String, val detail: String)
