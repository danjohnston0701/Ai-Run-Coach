package live.airuncoach.airuncoach.network.model

import com.google.gson.annotations.SerializedName
import live.airuncoach.airuncoach.domain.model.GroupRun
import live.airuncoach.airuncoach.domain.model.RunSession

/** Wrapper returned by GET /api/group-runs */
data class GroupRunsResponse(
    @SerializedName("groupRuns") val groupRuns: List<GroupRun>?,
    @SerializedName("count") val count: Int = 0,
    @SerializedName("total") val total: Int = 0
)

/** POST /api/group-runs request body */
data class CreateGroupRunRequest(
    @SerializedName("name") val name: String,
    @SerializedName("description") val description: String,
    @SerializedName("meetingPoint") val meetingPoint: String?,
    @SerializedName("meetingLat") val meetingLat: Double?,
    @SerializedName("meetingLng") val meetingLng: Double?,
    @SerializedName("distance") val distance: Double,
    @SerializedName("dateTime") val dateTime: String,
    @SerializedName("maxParticipants") val maxParticipants: Int = 10,
    @SerializedName("isPublic") val isPublic: Boolean = true
)

/** POST /api/group-runs/:id/invite request body */
data class InviteFriendsRequest(
    @SerializedName("userIds") val userIds: List<String>
)

/** POST /api/group-runs/:id/respond request body */
data class GroupRunRespondRequest(
    @SerializedName("response") val response: String // "accepted" | "declined"
)

/** POST /api/group-runs/:id/complete request body */
data class GroupRunCompleteRequest(
    @SerializedName("runId") val runId: String
)

/** GET /api/group-runs/:id/results */
data class GroupRunResultsResponse(
    @SerializedName("groupRunId") val groupRunId: String,
    @SerializedName("groupRunName") val groupRunName: String?,
    @SerializedName("results") val results: List<GroupRunParticipantResult>,
    @SerializedName("finishedCount") val finishedCount: Int? = null,
    @SerializedName("totalCount") val totalCount: Int? = null
)

/**
 * A single participant's result in a group run.
 *
 * [runSession] is the participant's full RunSession record, populated by the backend by
 * joining the group run participant list with the individual run documents.
 * This replaces the old [stats] summary object — we use the real run record so the table
 * can display all the same rich metrics as the individual run history (pace, HR, cadence,
 * elevation gain/loss, calories, etc.) without duplicating any fields.
 */
data class GroupRunParticipantResult(
    @SerializedName("userId") val userId: String,
    @SerializedName("userName") val userName: String,
    @SerializedName("profilePic") val profilePic: String?,
    @SerializedName("runId") val runId: String?,
    @SerializedName("completedAt") val completedAt: String?,
    @SerializedName("isCurrentUser") val isCurrentUser: Boolean,
    /** Server-ranked position (pace, runners who covered the group distance first); null = unranked. */
    @SerializedName("rank") val rank: Int? = null,
    /** "not_started" | "running" | "finished" */
    @SerializedName("status") val status: String? = null,
    /** Full run record — backend should populate by looking up the run by [runId]. */
    @SerializedName("runSession") val runSession: RunSession?
)

/** GET /api/group-runs/by-run/:runId — look up which group run a specific run belongs to */
data class GroupRunLookupResponse(
    @SerializedName("groupRunId") val groupRunId: String,
    @SerializedName("groupRunName") val groupRunName: String?
)

/** POST /api/group-runs/:id/debrief — AI narrative post-run group debrief */
data class GroupRunDebriefResponse(
    @SerializedName("debrief") val debrief: String,
    @SerializedName("rank") val rank: Int? = null,
    @SerializedName("totalFinishers") val totalFinishers: Int? = null
)

// ─── Race Predictor ──────────────────────────────────────────────────────────

/** GET /api/runs/:runId/race-predictions */
data class RacePredictionsResponse(
    @SerializedName("sourceRunId") val sourceRunId: String,
    @SerializedName("sourceDistanceKm") val sourceDistanceKm: Double,
    @SerializedName("sourceDurationSeconds") val sourceDurationSeconds: Int,
    @SerializedName("sourcePace") val sourcePace: String,
    @SerializedName("predictions") val predictions: List<RacePrediction>,
    @SerializedName("disclaimer") val disclaimer: String
)

data class RacePrediction(
    @SerializedName("race") val race: String,
    @SerializedName("distanceKm") val distanceKm: Double,
    @SerializedName("predictedTimeSeconds") val predictedTimeSeconds: Int,
    @SerializedName("predictedTime") val predictedTime: String,
    @SerializedName("predictedPace") val predictedPace: String,
    @SerializedName("reliable") val reliable: Boolean
)

// ─── Training Load / Recovery ─────────────────────────────────────────────────

/** GET /api/fitness/current/:userId */
data class TrainingLoadResponse(
    @SerializedName("ctl") val ctl: Double,           // Chronic Training Load (fitness)
    @SerializedName("atl") val atl: Double,           // Acute Training Load (fatigue)
    @SerializedName("tsb") val tsb: Double,           // Training Stress Balance (form)
    @SerializedName("status") val status: String,     // optimal / maintaining / productive / overtrained / detraining / no_data
    @SerializedName("trainingLoad") val trainingLoad: Double? = null,
    @SerializedName("injuryRisk") val injuryRisk: String? = null,
    @SerializedName("rampRate") val rampRate: Double? = null,
    @SerializedName("recommendations") val recommendations: List<String>? = null,
    @SerializedName("message") val message: String? = null
) {
    /** Human-readable recovery status */
    fun recoveryLabel(): String = when (status) {
        "optimal"     -> "Race Ready"
        "maintaining" -> "Maintaining"
        "productive"  -> "Building Fitness"
        "overtrained" -> "Overreached"
        "detraining"  -> "Too Easy"
        else          -> "No Data"
    }
    fun recoveryEmoji(): String = when (status) {
        "optimal"     -> "🟢"
        "maintaining" -> "🔵"
        "productive"  -> "🟡"
        "overtrained" -> "🔴"
        "detraining"  -> "⚪"
        else          -> "⚫"
    }
}

/** POST /api/group-runs/now — the setup screen's Group Run switch (routes-group-runs-now.ts). */
data class GroupRunNowRequest(
    @SerializedName("participantIds") val participantIds: List<String>,
    @SerializedName("distanceKm") val distanceKm: Float?,
    @SerializedName("activityType") val activityType: String,
)

data class GroupRunNowResponse(
    @SerializedName("id") val id: String,
    @SerializedName("invited") val invited: List<String>? = null,
    @SerializedName("reused") val reused: Boolean? = null,
)
