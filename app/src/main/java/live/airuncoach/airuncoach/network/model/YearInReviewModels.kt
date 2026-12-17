package live.airuncoach.airuncoach.network.model

/**
 * GET /api/year-in-review (server/routes-year-in-review.ts): the runner's calendar year, shown on
 * My Data → Your year and shared through the year share cards. Field names mirror YearInReview in
 * server/year-in-review.ts.
 */
data class YearInReviewResponse(
    val year: Int,
    val years: List<Int> = emptyList(),
    val review: YearInReview,
    val templates: List<ShareTemplate> = emptyList(),
)

data class YearInReview(
    val year: Int,
    val inProgress: Boolean = false,
    val activities: Int = 0,
    val runs: Int = 0,
    val walks: Int = 0,
    val km: Double = 0.0,
    val seconds: Double = 0.0,
    val climbM: Double = 0.0,
    val monthKm: List<Double> = emptyList(),
    val weekdayCount: List<Int> = emptyList(),
    val timeOfDay: List<YearTimeOfDay> = emptyList(),
    val activeWeeks: Int = 0,
    val weeksSoFar: Int = 0,
    val bestWeekStreak: Int = 0,
    val bestWeekKm: Double = 0.0,
    val longest: YearLongest? = null,
    val biggestClimb: YearClimb? = null,
    val bests: List<YearBest> = emptyList(),
    val planSessions: Int = 0,
    val favouriteRoute: YearRoute? = null,
    val badges: List<YearBadge> = emptyList(),
    val badgePoints: Int = 0,
    val firstDate: String? = null,
)

data class YearTimeOfDay(val label: String, val count: Int)
data class YearLongest(val km: Double, val date: String, val name: String?)
data class YearClimb(val m: Double, val date: String, val name: String?)
data class YearBest(val label: String, val seconds: Double, val date: String)
data class YearRoute(val name: String, val count: Int)
data class YearBadge(val name: String, val tier: String, val icon: String, val points: Int, val date: String)
