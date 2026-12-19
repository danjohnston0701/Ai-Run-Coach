package live.airuncoach.airuncoach.domain.model

/**
 * The server's effort score for a run (server/effort-score.ts, on GET /api/runs/:id): how hard the
 * session was for this runner, from their own threshold pace, grade-adjusted speed, heart rate and
 * the hard work in it (reps, time at threshold). Replaces the phone's old formula, which scored
 * interval sessions as easy. factors are [label, value] pairs, shown as given.
 * iOS `ServerEffortScore` (APIModels.swift) and web `EffortScore` are the same shape.
 */
data class ServerEffortScore(
    val version: Int = 1,
    val score: Int,
    val label: String,
    val factors: List<List<String>> = emptyList(),
)
