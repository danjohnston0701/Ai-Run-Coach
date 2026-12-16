package live.airuncoach.airuncoach.viewmodel

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import live.airuncoach.airuncoach.data.SessionManager
import live.airuncoach.airuncoach.network.ApiService
import live.airuncoach.airuncoach.network.model.BlockStatus
import live.airuncoach.airuncoach.network.model.CompleteWorkoutRequest
import live.airuncoach.airuncoach.network.model.TrainingPlanDetails
import live.airuncoach.airuncoach.network.model.TrainingPlanProgress
import live.airuncoach.airuncoach.network.model.TrainingPlanSummary
import live.airuncoach.airuncoach.network.model.TodayWorkoutResponse
import live.airuncoach.airuncoach.network.model.PausePlanRequest
import live.airuncoach.airuncoach.network.model.ResumePlanInfo
import live.airuncoach.airuncoach.network.model.WeekProgress
import retrofit2.HttpException
import javax.inject.Inject

sealed class PlansListState {
    object Loading : PlansListState()
    data class Success(val plans: List<TrainingPlanSummary>) : PlansListState()
    data class Error(val message: String) : PlansListState()
    object Empty : PlansListState()
}

sealed class PlanDetailState {
    object Loading : PlanDetailState()
    data class Success(
        val details: TrainingPlanDetails,
        val progress: TrainingPlanProgress,
        val todayWorkout: TodayWorkoutResponse?
    ) : PlanDetailState()
    data class Error(val message: String) : PlanDetailState()
}

@HiltViewModel
class TrainingPlanViewModel @Inject constructor(
    private val apiService: ApiService,
    private val sessionManager: SessionManager
) : ViewModel() {

    private val _plansListState = MutableStateFlow<PlansListState>(PlansListState.Loading)
    val plansListState: StateFlow<PlansListState> = _plansListState.asStateFlow()

    private val _planDetailState = MutableStateFlow<PlanDetailState>(PlanDetailState.Loading)
    val planDetailState: StateFlow<PlanDetailState> = _planDetailState.asStateFlow()

    private val _actionLoading = MutableStateFlow(false)
    val actionLoading: StateFlow<Boolean> = _actionLoading.asStateFlow()

    private val _actionError = MutableStateFlow<String?>(null)
    val actionError: StateFlow<String?> = _actionError.asStateFlow()

    // Emits true when a cancel action completes successfully — the screen observes
    // this to trigger onNavigateBack() only after the list has been refreshed.
    private val _planActionSuccess = MutableStateFlow(false)
    val planActionSuccess: StateFlow<Boolean> = _planActionSuccess.asStateFlow()

    fun clearPlanActionSuccess() { _planActionSuccess.value = false }

    /** One-shot user-facing message (e.g. "Injury saved"); the screen shows it and clears it. */
    private val _infoMessage = MutableStateFlow<String?>(null)
    val infoMessage: StateFlow<String?> = _infoMessage.asStateFlow()
    fun clearInfoMessage() { _infoMessage.value = null }

    /**
     * "Add injury" from the Coaching Programme screen. Saves to the user's injury history
     * (the same endpoint the Profile → Health & Injuries screen uses — this dialog used to
     * close without saving anything) and reloads the plan. The plan itself adapts on the
     * next run save (server-side reassessment reads injury history), so [recalculate] only
     * changes the confirmation copy.
     */
    fun addInjury(planId: String, injury: live.airuncoach.airuncoach.domain.model.Injury, recalculate: Boolean) {
        viewModelScope.launch {
            _actionLoading.value = true
            try {
                apiService.addInjury(injury)
                _infoMessage.value = if (recalculate)
                    "Injury saved — your coach will adapt upcoming sessions around it."
                else
                    "Injury saved to your profile."
                loadPlanDetail(planId)
            } catch (e: Exception) {
                android.util.Log.e("TrainingPlanViewModel", "Failed to add injury: ${e.message}")
                _actionError.value = "Couldn't save that injury — please try again."
            } finally {
                _actionLoading.value = false
            }
        }
    }

    // Tab selection: 0=Active, 1=Completed, 2=Cancelled
    private val _selectedTab = MutableStateFlow(0)
    val selectedTab: StateFlow<Int> = _selectedTab.asStateFlow()

    // Pending adaptations count for current plan
    private val _pendingAdaptationsCount = MutableStateFlow(0)
    val pendingAdaptationsCount: StateFlow<Int> = _pendingAdaptationsCount.asStateFlow()

    // Rolling block status — null means not loaded yet or plan is fully generated
    private val _blockStatus = MutableStateFlow<BlockStatus?>(null)
    val blockStatus: StateFlow<BlockStatus?> = _blockStatus.asStateFlow()

    private val _nextBlockTriggering = MutableStateFlow(false)
    val nextBlockTriggering: StateFlow<Boolean> = _nextBlockTriggering.asStateFlow()

    // Tracks the current in-flight loadPlanDetail job so we can cancel it when a newer
    // request arrives (e.g. completeWorkout triggers a reload while a lifecycle-based
    // reload is already in-flight, preventing stale data from overwriting fresh data).
    private var planDetailJob: Job? = null

    init {
        loadUserPlans("active")
    }

    fun selectTab(index: Int) {
        _selectedTab.value = index
        val statusMap = mapOf(0 to "active", 1 to "completed", 2 to "cancelled")
        loadUserPlans(statusMap[index] ?: "active")
    }

    /**
     * Immediately remove a single plan from the current [plansListState] without a network call.
     * Called by the plan detail route in MainScreen to update the LIST ViewModel the moment a plan
     * is cancelled — before navigation back — so the cancelled plan never flashes in the list.
     */
    fun removePlanFromList(planId: String) {
        val current = _plansListState.value
        if (current is PlansListState.Success) {
            val updated = current.plans.filterNot { it.id == planId }
            _plansListState.value = if (updated.isEmpty()) PlansListState.Empty else PlansListState.Success(updated)
        }
    }

    fun loadUserPlans(status: String = "active") {
        viewModelScope.launch {
            _plansListState.value = PlansListState.Loading
            try {
                val userId = sessionManager.getUserId() ?: return@launch
                val plans = apiService.getUserTrainingPlans(userId, status)
                _plansListState.value = if (plans.isEmpty()) PlansListState.Empty
                else PlansListState.Success(plans)
            } catch (e: HttpException) {
                _plansListState.value = PlansListState.Error("Failed to load plans (${e.code()})")
            } catch (e: Exception) {
                Log.e("TrainingPlanVM", "Error loading plans: ${e.message}", e)
                _plansListState.value = PlansListState.Error(e.message ?: "Unknown error")
            }
        }
    }

    fun loadPendingAdaptationsCount(planId: String) {
        viewModelScope.launch {
            try {
                val response = apiService.getPendingAdaptations(planId)
                _pendingAdaptationsCount.value = response.adaptations.size
            } catch (e: Exception) {
                Log.w("TrainingPlanVM", "Failed to load pending adaptations count: ${e.message}")
                _pendingAdaptationsCount.value = 0
            }
        }
    }

    // Guards the screen's auto-open-adaptations effect. Lives here (not as a Composable
    // `remember`) because this ViewModel is scoped to the training_plan back-stack entry and
    // survives pushing/popping adaptation_review on top of it, whereas `remember` state is
    // torn down and reset to its initial value every time the screen is disposed while
    // adaptation_review is on top — which previously let the effect re-fire on the stale
    // pre-refresh pendingAdaptationsCount the instant the user popped back, bouncing them
    // straight back into adaptation_review even though the live count was already 0.
    private var hasAutoOpenedAdaptations = false

    fun tryConsumeAutoOpenAdaptations(): Boolean {
        if (hasAutoOpenedAdaptations) return false
        hasAutoOpenedAdaptations = true
        return true
    }

    fun loadBlockStatus(planId: String) {
        viewModelScope.launch {
            try {
                val status = apiService.getBlockStatus(planId)
                // Only surface if this is a rolling plan with weeks not yet generated
                _blockStatus.value = if (status.isRolling && !status.isFullyGenerated) status else null
            } catch (e: Exception) {
                Log.w("TrainingPlanVM", "Block status fetch failed: ${e.message}")
                _blockStatus.value = null
            }
        }
    }

    fun triggerNextBlock(planId: String) {
        viewModelScope.launch {
            _nextBlockTriggering.value = true
            try {
                apiService.triggerNextBlock(planId)
                // Re-check status after a short delay (server generates in background)
                kotlinx.coroutines.delay(2000)
                loadBlockStatus(planId)
            } catch (e: Exception) {
                Log.e("TrainingPlanVM", "Failed to trigger next block: ${e.message}")
            } finally {
                _nextBlockTriggering.value = false
            }
        }
    }

    /** @param silent keep the plan on screen while reloading (the poll while the rest of the plan is built). */
    fun loadPlanDetail(planId: String, silent: Boolean = false) {
        // Cancel any in-flight load before starting a new one so the latest call always wins.
        // This prevents a stale lifecycle-triggered reload from overwriting fresh data that
        // was returned by a reload triggered after completeWorkout finishes.
        planDetailJob?.cancel()
        planDetailJob = viewModelScope.launch {
            Log.d("TrainingPlanVM", "📋 Loading plan detail for planId=$planId...")
            if (!silent || _planDetailState.value !is PlanDetailState.Success) {
                _planDetailState.value = PlanDetailState.Loading
            }
            try {
                // Wrap each async block in its own try-catch to prevent structured
                // concurrency from propagating the exception past the outer try-catch.
                val detailsDeferred = async {
                    Log.d("TrainingPlanVM", "📋 Fetching plan details...")
                    try {
                        apiService.getTrainingPlanDetails(planId)
                    } catch (e: Exception) {
                        Log.e("TrainingPlanVM", "Details fetch failed: ${e.message}")
                        throw e  // rethrow so await() delivers it to the outer catch
                    }
                }
                val progressDeferred = async {
                    // Give progress a 10s window — it can be slow on new plans.
                    // If it times out or errors we synthesize it from the details.
                    Log.d("TrainingPlanVM", "📊 Fetching plan progress...")
                    withTimeoutOrNull(10_000L) {
                        try {
                            val prog = apiService.getTrainingPlanProgress(planId)
                            Log.d("TrainingPlanVM", "📊 Progress fetched: ${prog.currentWeek}/${prog.totalWeeks} weeks")
                            prog
                        } catch (e: Exception) {
                            Log.w("TrainingPlanVM", "Progress fetch failed (${e.message}), will synthesize")
                            null
                        }
                    }
                }

                // Await details first — if this throws, cancel progress too
                val details = try {
                    detailsDeferred.await()
                } catch (e: kotlinx.coroutines.CancellationException) {
                    // Job was cancelled (new reload superseded this one) — exit silently.
                    throw e
                } catch (e: Exception) {
                    progressDeferred.cancel()
                    Log.e("TrainingPlanVM", "Error loading plan detail: ${e.message}", e)
                    // A failed background reload keeps the plan on screen; the next poll retries.
                    if (!silent) _planDetailState.value = PlanDetailState.Error("Unable to load plan. Please try again.")
                    return@launch
                }

                Log.d("TrainingPlanVM", "✅ Details loaded: ${details.weeks.size} weeks, ${details.weeks.sumOf { it.workouts.size }} workouts")
                val progress = progressDeferred.await() ?: synthesizeProgress(details)
                Log.d("TrainingPlanVM", "✅ Progress: ${progress.completedWorkouts}/${progress.totalWorkouts} workouts done")
                val userTimezone = java.util.TimeZone.getDefault().id
                val today = try { apiService.getTodayWorkout(planId, userTimezone) } catch (_: Exception) { null }
                Log.d("TrainingPlanVM", "✅ Today workout: ${today?.workout?.description ?: "None"}")
                _planDetailState.value = PlanDetailState.Success(details, progress, today)
                Log.d("TrainingPlanVM", "✅ Plan detail state updated")
                
                // Load pending adaptations count + rolling block status
                loadPendingAdaptationsCount(planId)
                loadBlockStatus(planId)
            } catch (e: kotlinx.coroutines.CancellationException) {
                // Job was cancelled (new reload superseded this one) — exit silently without
                // touching _planDetailState so the screen keeps its current content until
                // the newer job completes.
                throw e
            } catch (e: Exception) {
                Log.e("TrainingPlanVM", "Unexpected error loading plan detail: ${e.message}", e)
                if (!silent) _planDetailState.value = PlanDetailState.Error("Something went wrong. Please try again.")
            }
        }
    }

    /**
     * Builds a [TrainingPlanProgress] directly from the plan details when the
     * /progress endpoint is unavailable or too slow. Counts completed workouts
     * by reading the isCompleted flag already present in the details response.
     */
    private fun synthesizeProgress(details: TrainingPlanDetails): TrainingPlanProgress {
        val totalWorkouts = details.weeks.sumOf { it.workouts.size }
        val completedWorkouts = details.weeks.sumOf { week -> week.workouts.count { it.isCompleted } }
        return TrainingPlanProgress(
            planId = details.plan.id,
            currentWeek = details.plan.currentWeek,
            totalWeeks = details.plan.totalWeeks,
            goalType = details.plan.goalType,
            targetDistance = details.plan.targetDistance,
            targetTime = details.plan.targetTime,
            status = details.plan.status,
            completedWorkouts = completedWorkouts,
            totalWorkouts = totalWorkouts,
            overallCompletion = if (totalWorkouts > 0) completedWorkouts.toDouble() / totalWorkouts else 0.0,
            weeks = details.weeks.map { week ->
                val weekCompleted = week.workouts.count { it.isCompleted }
                WeekProgress(
                    weekNumber = week.weekNumber,
                    weekDescription = week.weekDescription,
                    totalDistance = week.totalDistance,
                    focusArea = week.focusArea,
                    intensityLevel = week.intensityLevel,
                    totalWorkouts = week.workouts.size,
                    completedWorkouts = weekCompleted,
                    completionRate = if (week.workouts.isNotEmpty()) weekCompleted.toDouble() / week.workouts.size else 0.0
                )
            }
        )
    }

    fun completeWorkout(workoutId: String, runId: String? = null, planId: String) {
        viewModelScope.launch {
            _actionLoading.value = true
            try {
                Log.d("TrainingPlanVM", "Marking workout $workoutId as complete...")
                val response = apiService.completeWorkout(workoutId, CompleteWorkoutRequest(runId))
                
                if (!response.isSuccessful) {
                    Log.e("TrainingPlanVM", "❌ Completion failed: ${response.code()} ${response.message()}")
                    val errorBody = response.errorBody()?.string()
                    Log.e("TrainingPlanVM", "Error body: $errorBody")
                    _actionError.value = "Failed to complete: HTTP ${response.code()}"
                    return@launch
                }
                
                val body = response.body()
                Log.d("TrainingPlanVM", "✅ Workout marked complete — isCompleted=${body?.isCompleted}, progress=${body?.planProgress?.completedWorkouts}/${body?.planProgress?.totalWorkouts}")
                // Reload plan detail to reflect updated state
                Log.d("TrainingPlanVM", "✅ Reloading plan details for planId=$planId...")
                loadPlanDetail(planId)
            } catch (e: Exception) {
                Log.e("TrainingPlanVM", "Error completing workout: ${e.message}", e)
                _actionError.value = "Could not mark workout complete: ${e.message}"
            } finally {
                _actionLoading.value = false
            }
        }
    }

    fun skipWorkout(workoutId: String, planId: String) {
        viewModelScope.launch {
            _actionLoading.value = true
            try {
                apiService.skipWorkout(workoutId)
                loadPlanDetail(planId)
            } catch (e: Exception) {
                _actionError.value = "Could not skip workout: ${e.message}"
            } finally {
                _actionLoading.value = false
            }
        }
    }

    fun pausePlan(planId: String) {
        viewModelScope.launch {
            try {
                apiService.updatePlanStatus(planId, mapOf("status" to "paused"))
                loadUserPlans()
            } catch (e: Exception) {
                _actionError.value = "Failed to pause plan: ${e.message}"
            }
        }
    }

    fun abandonPlan(planId: String) {
        viewModelScope.launch {
            _actionLoading.value = true
            try {
                val response = apiService.updatePlanStatus(planId, mapOf("status" to "cancelled"))
                if (!response.isSuccessful) {
                    throw Exception("Server returned ${response.code()}: ${response.errorBody()?.string()}")
                }
                // Signal success — MainScreen observes this and calls removePlanFromList() on the
                // LIST ViewModel (the separate instance scoped to Screen.AiPlans) BEFORE navigating
                // back, so the cancelled plan is never visible when the list screen regains focus.
                Log.d("TrainingPlanVM", "✅ Plan cancelled successfully")
                _planActionSuccess.value = true
            } catch (e: Exception) {
                Log.e("TrainingPlanVM", "❌ Failed to cancel plan: ${e.message}", e)
                _actionError.value = "Failed to cancel plan: ${e.message}"
            } finally {
                _actionLoading.value = false
            }
        }
    }

    // ── Pause / resume ────────────────────────────────────────────────────────
    private val _resumePreview = MutableStateFlow<ResumePlanInfo?>(null)
    val resumePreview: StateFlow<ResumePlanInfo?> = _resumePreview.asStateFlow()

    fun pausePlan(planId: String, reason: String?) {
        viewModelScope.launch {
            _actionLoading.value = true
            try {
                val response = apiService.pausePlan(planId, PausePlanRequest(reason))
                if (!response.isSuccessful) throw Exception("Server returned ${response.code()}")
                _infoMessage.value = "Plan paused. Nothing is scheduled until you resume."
                loadPlanDetail(planId, silent = true)
            } catch (e: Exception) {
                Log.e("TrainingPlanVM", "Failed to pause plan: ${e.message}", e)
                _actionError.value = "Couldn't pause your plan. Please try again."
            } finally {
                _actionLoading.value = false
            }
        }
    }

    /** What resuming today would do, for the Resume dialog (null while loading or on failure). */
    fun loadResumePreview(planId: String) {
        _resumePreview.value = null
        viewModelScope.launch {
            _resumePreview.value = try { apiService.getResumePreview(planId) } catch (e: Exception) {
                Log.w("TrainingPlanVM", "Resume preview failed: ${e.message}")
                ResumePlanInfo(message = "Your plan picks up on your usual days.")
            }
        }
    }

    fun resumePlan(planId: String) {
        viewModelScope.launch {
            _actionLoading.value = true
            try {
                val result = apiService.resumePlan(planId)
                _infoMessage.value = result.message ?: "Welcome back. Your plan is active again."
                loadPlanDetail(planId, silent = true)
            } catch (e: Exception) {
                Log.e("TrainingPlanVM", "Failed to resume plan: ${e.message}", e)
                _actionError.value = "Couldn't resume your plan. Please try again."
            } finally {
                _actionLoading.value = false
            }
        }
    }

    /** New training days from next week on (server/plan-training-days.ts). */
    fun changeTrainingDays(planId: String, days: List<Int>, longRunDay: Int?, onDone: () -> Unit) {
        viewModelScope.launch {
            _actionLoading.value = true
            try {
                val result = apiService.changeTrainingDays(planId, live.airuncoach.airuncoach.network.model.TrainingDaysRequest(days, longRunDay))
                _infoMessage.value = result.message ?: "Your training days are updated."
                loadPlanDetail(planId, silent = true)
                onDone()
            } catch (e: Exception) {
                Log.e("TrainingPlanVM", "Failed to change training days: ${e.message}", e)
                _actionError.value = "Couldn't change your training days. Please try again."
            } finally {
                _actionLoading.value = false
            }
        }
    }

    fun deletePlan(planId: String) {
        viewModelScope.launch {
            _actionLoading.value = true
            try {
                val response = apiService.deleteTrainingPlan(planId)
                if (!response.isSuccessful) {
                    throw Exception("Server returned ${response.code()}: ${response.errorBody()?.string()}")
                }
                // ⚡ Immediately reload the plans list to reflect the deletion
                // This ensures the UI updates before navigation back
                Log.d("TrainingPlanVM", "✅ Plan deleted successfully. Reloading plans list...")
                val currentStatus = when (_selectedTab.value) {
                    0 -> "active"
                    1 -> "completed"
                    2 -> "cancelled"
                    else -> "active"
                }
                loadUserPlans(currentStatus)
                // Signal success after list is reloaded
                _planActionSuccess.value = true
            } catch (e: Exception) {
                Log.e("TrainingPlanVM", "❌ Failed to delete plan: ${e.message}", e)
                _actionError.value = "Failed to delete plan: ${e.message}"
            } finally {
                _actionLoading.value = false
            }
        }
    }

    fun rescheduleWeekSessions(
        planId: String,
        weekNumber: Int,
        updates: List<live.airuncoach.airuncoach.network.model.WorkoutScheduleUpdate>
    ) {
        viewModelScope.launch {
            _actionLoading.value = true
            try {
                val request = live.airuncoach.airuncoach.network.model.RescheduleSessionsRequest(
                    weekNumber = weekNumber,
                    updates = updates
                )
                val response = apiService.rescheduleWeekSessions(planId, request)
                if (!response.isSuccessful) {
                    throw Exception("Server returned ${response.code()}: ${response.errorBody()?.string()}")
                }
                Log.d("TrainingPlanVM", "✅ Week $weekNumber rescheduled successfully")
                // Reload plan detail to reflect updated schedule
                loadPlanDetail(planId)
            } catch (e: Exception) {
                Log.e("TrainingPlanVM", "❌ Failed to reschedule sessions: ${e.message}", e)
                _actionError.value = "Failed to reschedule: ${e.message}"
            } finally {
                _actionLoading.value = false
            }
        }
    }

    fun clearActionError() { _actionError.value = null }
}
