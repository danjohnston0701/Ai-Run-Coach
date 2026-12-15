package live.airuncoach.airuncoach.util

/**
 * The group run the setup screen's Group Run switch created (POST /api/group-runs/now), kept
 * until the run screen picks it up. The setup screen and the run screen each have their own
 * RunSessionViewModel, and several navigation paths (no route, route, watch) rebuild the
 * RunSetupConfig on the way, so the ID travels here rather than through each of them.
 * Only used when the config says it's a group run with the same friends.
 */
object SetupGroupRunHolder {
    @Volatile private var groupRunId: String? = null
    @Volatile private var participants: Set<String> = emptySet()

    fun set(id: String, participantIds: Collection<String>) {
        groupRunId = id
        participants = participantIds.toSet()
    }

    /** The created group run for exactly these friends, if there is one. */
    fun idFor(participantIds: Collection<String>): String? =
        groupRunId?.takeIf { participantIds.isNotEmpty() && participantIds.toSet() == participants }

    fun clear() {
        groupRunId = null
        participants = emptySet()
    }
}
