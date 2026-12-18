package live.airuncoach.airuncoach.util

import live.airuncoach.airuncoach.domain.model.RunSetupConfig

/**
 * Temporary holder for RunSetupConfig during navigation
 * Used to pass config from RunSetupScreen to RunSessionScreen
 */
object RunConfigHolder {
    private var config: RunSetupConfig? = null
    
    fun setConfig(newConfig: RunSetupConfig) {
        config = newConfig
    }
    
    fun getConfig(): RunSetupConfig? {
        return config
    }
    
    fun clearConfig() {
        config = null
    }

    /**
     * The planned workout's AI coaching plan, loaded by WorkoutDetailScreen's RunSessionViewModel.
     * The run screen has its own ViewModel instance, so without this a plan session started on the
     * phone ran with no coaching plan at all: no phase cues, no km/halfway/finish lines from the
     * plan, no plan brief (found replaying Daniel's Zone 2 session, 2026-12-18; watch starts were
     * fine because they go through the workout screen's instance). Adopted in setRunConfig().
     */
    @Volatile private var coachingPlan: Pair<String, live.airuncoach.airuncoach.network.model.DynamicSessionCoachingPlan>? = null

    fun setCoachingPlan(workoutId: String, plan: live.airuncoach.airuncoach.network.model.DynamicSessionCoachingPlan?) {
        coachingPlan = plan?.let { workoutId to it }
    }

    fun coachingPlanFor(workoutId: String?): live.airuncoach.airuncoach.network.model.DynamicSessionCoachingPlan? =
        coachingPlan?.takeIf { workoutId != null && it.first == workoutId }?.second
}
