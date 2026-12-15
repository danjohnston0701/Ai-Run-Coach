package live.airuncoach.airuncoach.network.model

/**
 * Badges — `GET /api/badges`, `GET /api/runs/{id}/badges`, `POST /api/badges/seen`
 * (server/routes-badges.ts; catalog and engine in server/badges.ts). The server decides every
 * badge, so both apps show the same ones. Icon keys map to icons in `ui/components/BadgeMedal.kt`.
 */
data class BadgeView(
    val id: String,
    val name: String,
    val description: String,
    val category: String,
    val categoryLabel: String,
    val tier: String,            // bronze | silver | gold | platinum | legendary
    val points: Int,
    val icon: String,
    val earned: Boolean,
    val earnedAt: String?,
    val runId: String?,
    val isNew: Boolean,
    val secret: Boolean,
    val progress: Double,        // 0–1
    val progressText: String?,
    val rarityPercent: Double
)

data class BadgeSummary(
    val earned: Int,
    val total: Int,
    val points: Int,
    val maxPoints: Int,
    val newCount: Int
)

data class BadgeCategory(val id: String, val label: String)

data class BadgeCabinetResponse(
    val summary: BadgeSummary,
    val categories: List<BadgeCategory>,
    val badges: List<BadgeView>,
    val recent: List<BadgeView>,
    val nextUp: List<BadgeView>
)

/** A personal best from server/achievements-service.ts. */
data class RunPersonalBest(
    val type: String,
    val title: String,
    val description: String,
    val icon: String?,
    val backgroundColor: String?,
    val category: String?,
    val previousBestPaceMinPerKm: Double?,
    val improvementPercent: Double?
)

data class RunBadgesResponse(
    val runId: String,
    val earnedOnRun: List<BadgeView>,
    val personalBests: List<RunPersonalBest>?,
    val nextUp: List<BadgeView>,
    val summary: BadgeSummary
)

data class MarkBadgesSeenRequest(val badgeIds: List<String>?)
