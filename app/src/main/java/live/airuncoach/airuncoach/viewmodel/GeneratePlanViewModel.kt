package live.airuncoach.airuncoach.viewmodel

import live.airuncoach.airuncoach.util.AppAnalytics
import android.content.Context
import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.google.gson.Gson
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import live.airuncoach.airuncoach.domain.model.Goal
import live.airuncoach.airuncoach.domain.model.Injury
import live.airuncoach.airuncoach.domain.model.InjuryStatus
import live.airuncoach.airuncoach.domain.model.RegularSession
import live.airuncoach.airuncoach.domain.model.User
import live.airuncoach.airuncoach.network.ApiService
import live.airuncoach.airuncoach.network.model.GeneratePlanRequest
import live.airuncoach.airuncoach.network.model.PlanGoalMatchResponse
import live.airuncoach.airuncoach.network.model.PlanGoalRequest
import live.airuncoach.airuncoach.service.GarminWatchManager
import live.airuncoach.airuncoach.service.SamsungWatchManager
import live.airuncoach.airuncoach.network.model.InjuryRequest
import live.airuncoach.airuncoach.network.model.RegularSessionRequest
import live.airuncoach.airuncoach.network.model.UpdateUserRequest
import javax.inject.Inject

sealed class GeneratePlanState {
    object Idle : GeneratePlanState()
    object Generating : GeneratePlanState()
    data class Success(val planId: String) : GeneratePlanState()
    data class Error(val message: String) : GeneratePlanState()
    /**
     * The server refused to generate because of the user's plan — either the monthly
     * allowance is used up (429 `monthly_limit_reached`) or AI Plans aren't part of the
     * plan at all (403 `ai_plans_not_included` — free trial, or a paid "no AI Plans" SKU;
     * 402 `trial_expired`). [notIncluded] picks which upsell copy the screen shows.
     */
    data class LimitReached(
        val message: String,
        val feature: String,
        val resetMonth: String,
        val used: Int,
        val limit: Int,
        val remaining: Int,
        val notIncluded: Boolean = false,
        /** "free_trial" | "ai_plans_excluded" | "not_in_tier" | "trial_expired" | null */
        val reason: String? = null
    ) : GeneratePlanState()
}

sealed class PromoRedeemState {
    object Idle : PromoRedeemState()
    object Redeeming : PromoRedeemState()
    data class Success(val message: String, val grantedUntil: String) : PromoRedeemState()
    data class Error(val message: String) : PromoRedeemState()
}

/** Canonical fitness levels — matches the user profile exactly */
val FITNESS_LEVELS = listOf(
    "Newcomer",
    "Beginner",
    "Casual",
    "Regular",
    "Committed",
    "Competitive",
    "Advanced",
    "Elite",
    "Professional"
)

val FITNESS_LEVEL_DESCRIPTIONS = mapOf(
    "Newcomer"     to "Just getting started with running — every step counts",
    "Beginner"     to "Building a running habit, can run 1–3 km comfortably",
    "Casual"       to "Running a few times a month for fun and fitness",
    "Regular"      to "Running 2–3 times a week, comfortable at 5–10 km",
    "Committed"    to "Consistent training schedule, running 10–20 km per week",
    "Competitive"  to "Racing regularly, training with structure and goals",
    "Advanced"     to "High-mileage runner, comfortable at half marathon+",
    "Elite"        to "Sub-elite performance, racing at a high level",
    "Professional" to "Competing or coaching at a professional level"
)

@HiltViewModel
class GeneratePlanViewModel @Inject constructor(
    private val apiService: ApiService,
    @ApplicationContext private val context: Context
) : ViewModel() {

    private val sharedPrefs = context.getSharedPreferences("user_prefs", Context.MODE_PRIVATE)
    private val gson = Gson()

    // Wizard state
    private val _step = MutableStateFlow(0)
    val step: StateFlow<Int> = _step.asStateFlow()

    // Form fields
    private val _goalType = MutableStateFlow("5k")
    val goalType: StateFlow<String> = _goalType.asStateFlow()

    private val _targetDistance = MutableStateFlow("5.0")
    val targetDistance: StateFlow<String> = _targetDistance.asStateFlow()

    // Target time entered as HH:MM:SS — all default to "00"
    private val _targetHours = MutableStateFlow("00")
    val targetHours: StateFlow<String> = _targetHours.asStateFlow()

    private val _targetMinutes = MutableStateFlow("00")
    val targetMinutes: StateFlow<String> = _targetMinutes.asStateFlow()

    private val _targetSeconds = MutableStateFlow("00")
    val targetSeconds: StateFlow<String> = _targetSeconds.asStateFlow()

    private val _hasTimeGoal = MutableStateFlow(false)
    val hasTimeGoal: StateFlow<Boolean> = _hasTimeGoal.asStateFlow()

    private val _daysPerWeek = MutableStateFlow(4)
    val daysPerWeek: StateFlow<Int> = _daysPerWeek.asStateFlow()

    // The runner's own days, Monday-first 1–7 (server/plan-training-days.ts); their count is daysPerWeek.
    private val _trainingDays = MutableStateFlow(live.airuncoach.airuncoach.ui.components.defaultTrainingDays(4))
    val trainingDays: StateFlow<Set<Int>> = _trainingDays.asStateFlow()
    private val _longRunDay = MutableStateFlow<Int?>(7)
    val longRunDay: StateFlow<Int?> = _longRunDay.asStateFlow()
    // "Any day": only the number of sessions is sent and the plan picks the days each week.
    private val _anyTrainingDays = MutableStateFlow(true)
    val anyTrainingDays: StateFlow<Boolean> = _anyTrainingDays.asStateFlow()

    private val _durationWeeks = MutableStateFlow(10)
    val durationWeeks: StateFlow<Int> = _durationWeeks.asStateFlow()

    // Loaded from the user's profile on init
    private val _experienceLevel = MutableStateFlow("Regular")
    val experienceLevel: StateFlow<String> = _experienceLevel.asStateFlow()

    /**
     * True when the fitness level was actually read from the saved user profile.
     * False means we're showing the hardcoded "Regular" default — the profile was never set.
     * Used by the UI to surface a "please confirm your fitness level" reminder.
     */
    private val _fitnessLevelFromProfile = MutableStateFlow(false)
    val fitnessLevelFromProfile: StateFlow<Boolean> = _fitnessLevelFromProfile.asStateFlow()

    /**
     * When true the user has indicated this is a pre-event sharpening block (they are already
     * capable of the event distance) rather than a build-up plan. This flips the AI prompt from
     * "start conservatively" to "assume race-ready fitness".
     */
    private val _isPreEventPlan = MutableStateFlow(false)
    val isPreEventPlan: StateFlow<Boolean> = _isPreEventPlan.asStateFlow()

    // "today" | "tomorrow" | "flexible"
    private val _firstSessionStart = MutableStateFlow("tomorrow") // server never schedules today unless chosen (2026-11-23)
    val firstSessionStart: StateFlow<String> = _firstSessionStart.asStateFlow()

    // Regular sessions the user does each week (e.g. Parkrun, running club)
    private val _regularSessions = MutableStateFlow<List<RegularSession>>(emptyList())
    val regularSessions: StateFlow<List<RegularSession>> = _regularSessions.asStateFlow()

    // ── What the plan is for, when it isn't started from a goal ─────────────────
    // The same choices as Create Goal (Marné, 2026-11-30: a "lose weight" runner could only pick
    // a race). EVENT / DISTANCE_TIME use the distance grid; HEALTH_WELLBEING and CONSISTENCY are
    // plans with no distance (server/plan-wellbeing.ts). The server saves the goal with the plan.
    private val _goalKind = MutableStateFlow(GOAL_KIND_DISTANCE)
    val goalKind: StateFlow<String> = _goalKind.asStateFlow()

    private val _healthTarget = MutableStateFlow("")
    val healthTarget: StateFlow<String> = _healthTarget.asStateFlow()
    private val _customHealthGoal = MutableStateFlow("")
    val customHealthGoal: StateFlow<String> = _customHealthGoal.asStateFlow()

    private val _eventName = MutableStateFlow("")
    val eventName: StateFlow<String> = _eventName.asStateFlow()
    private val _eventLocation = MutableStateFlow("")
    val eventLocation: StateFlow<String> = _eventLocation.asStateFlow()

    /** Optional target date, yyyy-MM-dd. */
    private val _planTargetDate = MutableStateFlow<String?>(null)
    val planTargetDate: StateFlow<String?> = _planTargetDate.asStateFlow()

    private var startingWeightKg: Double? = null
    private var targetWeightKg: Double? = null

    private val _injuryBodyPart = MutableStateFlow("")
    val injuryBodyPart: StateFlow<String> = _injuryBodyPart.asStateFlow()
    private val _injuryDate = MutableStateFlow("")
    val injuryDate: StateFlow<String> = _injuryDate.asStateFlow()
    private val _injurySeverity = MutableStateFlow("")
    val injurySeverity: StateFlow<String> = _injurySeverity.asStateFlow()
    private val _injuryNotes = MutableStateFlow("")
    val injuryNotes: StateFlow<String> = _injuryNotes.asStateFlow()

    /** A health or consistency plan: no distance, no target time. */
    val isWellbeingPlan: Boolean get() = _goalType.value in WELLBEING_PLAN_TYPES

    fun setGoalKind(kind: String) {
        if (kind == _goalKind.value) return
        _goalKind.value = kind
        when (kind) {
            GOAL_KIND_HEALTH -> applyGoalType(planTypeForHealthTarget(_healthTarget.value.ifBlank { _customHealthGoal.value }))
            GOAL_KIND_CONSISTENCY -> applyGoalType("consistency")
            else -> if (isWellbeingPlan) applyGoalType("5k")
        }
    }

    fun setHealthTarget(target: String) {
        _healthTarget.value = target
        _customHealthGoal.value = ""
        applyGoalType(planTypeForHealthTarget(target))
    }

    fun setCustomHealthGoal(text: String) {
        _customHealthGoal.value = text
        _healthTarget.value = ""
        applyGoalType("general_fitness")
    }

    fun setEventName(v: String) { _eventName.value = v }
    fun setEventLocation(v: String) { _eventLocation.value = v }
    fun setWeights(startKg: Double?, targetKg: Double?) { startingWeightKg = startKg; targetWeightKg = targetKg }
    fun setInjuryBodyPart(v: String) { _injuryBodyPart.value = v }
    fun setInjuryDate(v: String) { _injuryDate.value = v }
    fun setInjurySeverity(v: String) { _injurySeverity.value = v }
    fun setInjuryNotes(v: String) { _injuryNotes.value = v }

    fun setPlanTargetDate(isoDate: String?) {
        if (isoDate == _planTargetDate.value) return
        _planTargetDate.value = isoDate
        refreshGoalMatch()
    }

    /** Weeks the chosen target date gives, when the plan should end on it (2–20 weeks). */
    fun targetDateWeeks(): Int? = _goalMatch.value
        ?.takeIf { it.goal == null && _planTargetDate.value != null }
        ?.targetDateWeeks?.takeIf { it in 2..(_goalMatch.value?.maxRaceWeeks ?: 20) }

    // Linked goal (optional — pre-fills the form)
    private val _linkedGoal = MutableStateFlow<Goal?>(null)
    val linkedGoal: StateFlow<Goal?> = _linkedGoal.asStateFlow()

    // User injuries for AI to consider in plan design
    /** Plan goal type of the goal the screen was opened from (its id is only sent for that type). */
    private var prefilledGoalType: String? = null

    /**
     * The goal the server will build this plan for (server/plan-goal-match.ts): the runner's active
     * goal of the same distance even when the plan isn't started from the goal. A race-dated goal
     * sets the plan length ([PlanGoalMatchResponse.raceWeeks]) and the slider is replaced.
     */
    private val _goalMatch = MutableStateFlow<PlanGoalMatchResponse?>(null)
    val goalMatch: StateFlow<PlanGoalMatchResponse?> = _goalMatch.asStateFlow()
    private var goalMatchJob: Job? = null

    fun refreshGoalMatch() {
        val type = _goalType.value
        val explicit = if (prefilledGoalType == type) _linkedGoal.value?.id else null
        goalMatchJob?.cancel()
        goalMatchJob = viewModelScope.launch {
            val match = try {
                apiService.getPlanGoalMatch(goalType = type, goalId = explicit, firstSessionStart = _firstSessionStart.value,
                targetDate = _planTargetDate.value)
            } catch (e: Exception) {
                Log.w("GeneratePlanVM", "Goal match failed: ${e.message}")
                return@launch
            }
            if (type != _goalType.value) return@launch
            _goalMatch.value = match
            (match.raceWeeks ?: targetDateWeeks())?.let { _durationWeeks.value = it }
                ?: run { if (_durationWeeks.value > 20) _durationWeeks.value = 10 }
            val secs = match.goal?.timeTargetSeconds
            if (!isWellbeingPlan && !_hasTimeGoal.value && secs != null && secs > 0) {
                _hasTimeGoal.value = true
                _targetHours.value   = (secs / 3600).toString().padStart(2, '0')
                _targetMinutes.value = ((secs % 3600) / 60).toString().padStart(2, '0')
                _targetSeconds.value = (secs % 60).toString().padStart(2, '0')
            }
        }
    }

    /** A Garmin or Galaxy Watch app has reported in: the plan may use heart-rate zones. */
    private fun hasHeartRateDevice(): Boolean =
        context.getSharedPreferences("garmin_watch_prefs", Context.MODE_PRIVATE)
            .getString(GarminWatchManager.PREF_WATCH_APP_VERSION, null) != null ||
        context.getSharedPreferences(SamsungWatchManager.PREFS_NAME, Context.MODE_PRIVATE)
            .getString(SamsungWatchManager.PREF_WATCH_APP_VERSION, null) != null

    private val _injuries = MutableStateFlow<List<Injury>>(emptyList())
    val injuries: StateFlow<List<Injury>> = _injuries.asStateFlow()

    private val _generateState = MutableStateFlow<GeneratePlanState>(GeneratePlanState.Idle)
    val generateState: StateFlow<GeneratePlanState> = _generateState.asStateFlow()

    private val _promoRedeemState = MutableStateFlow<PromoRedeemState>(PromoRedeemState.Idle)
    val promoRedeemState: StateFlow<PromoRedeemState> = _promoRedeemState.asStateFlow()

    init {
        loadFitnessLevelFromProfile()
        loadInjuriesFromProfile()
        refreshGoalMatch()
    }

    /**
     * Reads the user's injuries from SharedPreferences for AI to consider in plan design.
     */
    private fun loadInjuriesFromProfile() {
        val userJson = sharedPrefs.getString("user", null) ?: return
        try {
            val user = gson.fromJson(userJson, User::class.java)
            _injuries.value = user.injuries ?: emptyList()
        } catch (e: Exception) {
            Log.w("GeneratePlanVM", "Could not read user injuries", e)
        }
    }

    /**
     * Reads the user's profile fitness level from SharedPreferences and pre-selects it.
     * Falls back to "Regular" if not set, but tracks whether the value came from the profile
     * so the UI can surface a reminder when it was never actually configured.
     */
    private fun loadFitnessLevelFromProfile() {
        val userJson = sharedPrefs.getString("user", null) ?: return
        try {
            val user = gson.fromJson(userJson, User::class.java)
            val profileLevel = user.fitnessLevel
            if (!profileLevel.isNullOrBlank()) {
                // Normalise: the profile stores title-case ("Regular"), the plan uses same values
                _experienceLevel.value = profileLevel
                _fitnessLevelFromProfile.value = true
            } else {
                // Profile was never set — keep the "Regular" default but flag it
                _fitnessLevelFromProfile.value = false
            }
        } catch (e: Exception) {
            Log.w("GeneratePlanVM", "Could not read profile fitness level", e)
            _fitnessLevelFromProfile.value = false
        }
    }

    fun prefillFromGoal(goal: Goal) {
        _linkedGoal.value = goal
        val wellbeingType = when (goal.type.uppercase()) {
            GOAL_KIND_HEALTH -> planTypeForHealthTarget(goal.healthTarget)
            GOAL_KIND_CONSISTENCY -> "consistency"
            else -> null
        }
        if (wellbeingType != null) {
            _goalKind.value = goal.type.uppercase()
            _goalType.value = wellbeingType
            goal.weeklyRunTarget?.takeIf { it in 1..7 }?.let { setDaysPerWeek(it) }
        } else when (goal.distanceTarget) {
            "5K"           -> { _goalType.value = "5k";            _targetDistance.value = "5.0"  }
            "10K"          -> { _goalType.value = "10k";           _targetDistance.value = "10.0" }
            "Half Marathon"-> { _goalType.value = "half_marathon"; _targetDistance.value = "21.1" }
            "Marathon"     -> { _goalType.value = "marathon";      _targetDistance.value = "42.2" }
            "Ultra Marathon"->{ _goalType.value = "ultra";         _targetDistance.value = "50.0" }
            else -> {
                _goalType.value = "custom"
                val km = goal.distanceTarget?.replace("km", "")?.trim()?.toDoubleOrNull()
                if (km != null) _targetDistance.value = km.toString()
            }
        }
        prefilledGoalType = _goalType.value
        refreshGoalMatch()
        goal.timeTargetSeconds?.let { secs ->
            if (secs > 0) {
                _hasTimeGoal.value = true
                _targetHours.value   = (secs / 3600).toString().padStart(2, '0')
                _targetMinutes.value = ((secs % 3600) / 60).toString().padStart(2, '0')
                _targetSeconds.value = (secs % 60).toString().padStart(2, '0')
            }
        }
        // Auto-inject injury data from Injury Recovery goals
        // Only add if no injuries are already in the list for this body part
        if (goal.healthTarget == "Injury Recovery" && !goal.injuryBodyPart.isNullOrBlank()) {
            val alreadyPresent = _injuries.value.any { it.bodyPart.equals(goal.injuryBodyPart, ignoreCase = true) }
            if (!alreadyPresent) {
                val injuryStatus = when (goal.injurySeverity?.lowercase()) {
                    "chronic"   -> InjuryStatus.CHRONIC
                    "healed"    -> InjuryStatus.HEALED
                    else        -> InjuryStatus.RECOVERING  // covers "active", "recovering", and unknown
                }
                val autoInjury = Injury(
                    id = "goal_${goal.id}",
                    bodyPart = goal.injuryBodyPart,
                    status = injuryStatus,
                    notes = goal.injuryNotes,
                    injuryDate = goal.injuryDate
                )
                _injuries.value = _injuries.value + autoInjury
                Log.d("GeneratePlanVM", "Auto-injected injury from Injury Recovery goal: ${goal.injuryBodyPart}")
            }
        }
    }

    /** A distance tile: also sets its distance (the 10K tile used to leave it at 5 km). */
    fun setGoalType(type: String) {
        if (type == _goalType.value) return
        standardDistanceKm(type)?.let { _targetDistance.value = it }
        applyGoalType(type)
    }

    private fun applyGoalType(type: String) {
        if (type == _goalType.value) return
        _goalType.value = type
        if (type in WELLBEING_PLAN_TYPES) _hasTimeGoal.value = false
        refreshGoalMatch()
    }
    fun setTargetDistance(dist: String) { _targetDistance.value = dist }
    fun setTargetHours(h: String) { _targetHours.value = h }
    fun setTargetMinutes(m: String) { _targetMinutes.value = m }
    fun setTargetSeconds(s: String) { _targetSeconds.value = s }
    fun setHasTimeGoal(has: Boolean) { _hasTimeGoal.value = has }
    fun setDaysPerWeek(days: Int) {
        _daysPerWeek.value = days
        if (_trainingDays.value.size != days) setTrainingDays(live.airuncoach.airuncoach.ui.components.defaultTrainingDays(days))
    }
    fun setTrainingDays(days: Set<Int>) {
        if (days.isEmpty()) return
        _trainingDays.value = days
        _daysPerWeek.value = days.size
        if (_longRunDay.value !in days) _longRunDay.value = live.airuncoach.airuncoach.ui.components.defaultLongRunDay(days)
    }
    fun setLongRunDay(day: Int) { if (day in _trainingDays.value) _longRunDay.value = day }
    fun setAnyTrainingDays(any: Boolean) { _anyTrainingDays.value = any }
    fun setDurationWeeks(weeks: Int) { _durationWeeks.value = weeks }
    fun setFirstSessionStart(value: String) {
        if (value == _firstSessionStart.value) return
        _firstSessionStart.value = value
        refreshGoalMatch()
    }
    /** Records whether this is a pre-event sharpening block vs a build-up plan. */
    fun setIsPreEventPlan(value: Boolean) { _isPreEventPlan.value = value }

    /**
     * Sets the experience level locally and immediately saves it back to the user profile in Neon.
     * Calling this from the UI means the user explicitly confirmed their level, so we mark it as
     * coming from profile (no longer showing the "unset" reminder).
     */
    fun setExperienceLevel(level: String) {
        _experienceLevel.value = level
        _fitnessLevelFromProfile.value = true
        saveExperienceLevelToProfile(level)
    }

    private fun saveExperienceLevelToProfile(level: String) {
        viewModelScope.launch {
            try {
                val userJson = sharedPrefs.getString("user", null) ?: return@launch
                val user = gson.fromJson(userJson, User::class.java)
                val request = UpdateUserRequest(
                    name = null,
                    email = null,
                    dob = null,
                    gender = null,
                    weight = null,
                    height = null,
                    fitnessLevel = level,
                    distanceScale = null
                )
                val updatedUser = apiService.updateUser(user.id, request)
                // Keep SharedPreferences in sync
                sharedPrefs.edit().putString("user", gson.toJson(updatedUser)).apply()
            } catch (e: Exception) {
                Log.e("GeneratePlanVM", "Failed to save fitness level to profile", e)
            }
        }
    }

    // ── Regular sessions ──────────────────────────────────────────────────────
    fun addRegularSession(session: RegularSession) {
        _regularSessions.value = _regularSessions.value + session
    }

    fun removeRegularSession(sessionId: String) {
        _regularSessions.value = _regularSessions.value.filter { it.id != sessionId }
    }

    fun toggleSessionCountsTowardTotal(sessionId: String) {
        _regularSessions.value = _regularSessions.value.map { s ->
            if (s.id == sessionId) s.copy(countsTowardWeeklyTotal = !s.countsTowardWeeklyTotal)
            else s
        }
    }

    /**
     * Turns the server's plan-gating responses into a [GeneratePlanState.LimitReached], or
     * null if this HTTP error is something else. Handles:
     *  - 429 `monthly_limit_reached` — allowance used up, resets next month
     *  - 403 `ai_plans_not_included` / `feature_not_included` — not part of the plan
     *    (free trial, or a paid SKU without AI Plans)
     *  - 402 `trial_expired`
     */
    private class PlanJobFailedException(message: String) : Exception(message)

    /** Job id from a 429 "already being built" reply, or null. */
    private fun runningJobIdFrom(code: Int, errorBody: String?): String? {
        if (code != 429 || errorBody == null) return null
        return try {
            val json = gson.fromJson(errorBody, Map::class.java) ?: return null
            if (json["code"]?.toString() == "PLAN_GENERATION_IN_PROGRESS") json["jobId"]?.toString() else null
        } catch (_: Exception) { null }
    }

    /**
     * Polls a background plan job until it's ready (returns the planId) or failed (throws
     * PlanJobFailedException). A failed poll (signal drop) is retried — the plan keeps building
     * on the server either way. Gives up after 6 minutes; the server marks a job failed at 8.
     */
    private suspend fun waitForPlanJob(jobId: String): String {
        val deadline = System.currentTimeMillis() + 6 * 60_000L
        while (System.currentTimeMillis() < deadline) {
            kotlinx.coroutines.delay(3_000L)
            val job = try {
                apiService.getPlanJob(jobId)
            } catch (e: retrofit2.HttpException) {
                if (e.code() == 404) throw PlanJobFailedException("We couldn't find your plan. Please try again.")
                null
            } catch (e: java.io.IOException) {
                null
            } ?: continue
            when (job.status) {
                "ready" -> return job.planId ?: throw PlanJobFailedException("We couldn't build your plan this time. Please try again.")
                "failed" -> throw PlanJobFailedException(job.error ?: "We couldn't build your plan this time. Please try again.")
            }
        }
        throw PlanJobFailedException("Your plan is taking longer than usual. Check your plans in a few minutes — it may still appear.")
    }

    private fun parseLimitError(code: Int, errorBody: String?): GeneratePlanState.LimitReached? {
        if (code !in listOf(402, 403, 429)) return null
        return try {
            if (errorBody == null) return null
            val json = gson.fromJson(errorBody, Map::class.java) ?: return null
            val code = json["error"]?.toString() ?: return null
            val notIncluded = when (code) {
                "ai_plans_not_included", "feature_not_included", "trial_expired" -> true
                "monthly_limit_reached" -> false
                else -> return null
            }
            GeneratePlanState.LimitReached(
                message = json["message"]?.toString()
                    ?: if (notIncluded) "AI Training Plans aren't included in your current plan. Upgrade to unlock them."
                       else "You've used all of this month's AI Training Plans.",
                feature = json["feature"]?.toString() ?: "trainingPlansGenerated",
                resetMonth = json["resetMonth"]?.toString() ?: "",
                used = (json["used"] as? Number)?.toInt() ?: 0,
                limit = (json["limit"] as? Number)?.toInt() ?: if (notIncluded) 0 else 1,
                remaining = (json["remaining"] as? Number)?.toInt() ?: 0,
                notIncluded = notIncluded,
                reason = json["reason"]?.toString() ?: if (code == "trial_expired") "trial_expired" else null
            )
        } catch (parseErr: Exception) {
            Log.e("GeneratePlanVM", "Could not parse $code error body", parseErr)
            null
        }
    }

    /** Back out of the limit screen to the form (e.g. after the user taps Back). */
    fun dismissLimitState() {
        if (_generateState.value is GeneratePlanState.LimitReached) {
            _generateState.value = GeneratePlanState.Idle
        }
    }

    fun generatePlan() {
        // Same rule as Create Goal: an injury-recovery plan needs the injured area.
        if (creatingGoal() && _goalType.value == "injury_comeback" && _healthTarget.value == "Injury Recovery" &&
            _injuryBodyPart.value.isBlank()) {
            _generateState.value = GeneratePlanState.Error("Please select or enter the injured body part")
            return
        }
        val wellbeing = isWellbeingPlan
        val distKm = if (wellbeing) 0.0 else standardDistanceKm(_goalType.value)?.toDoubleOrNull()
            ?: _targetDistance.value.toDoubleOrNull() ?: 5.0
        val targetTimeSecs: Int? = if (_hasTimeGoal.value && !wellbeing) {
            val hours = _targetHours.value.toIntOrNull() ?: 0
            val mins  = _targetMinutes.value.toIntOrNull() ?: 0
            val secs  = _targetSeconds.value.toIntOrNull() ?: 0
            (hours * 3600 + mins * 60 + secs).takeIf { it > 0 }
        } else null

        viewModelScope.launch {
            _generateState.value = GeneratePlanState.Generating
            try {
                // Get user demographics for AI to use in plan calculation
                val demographics = getUserDemographics()
                
                // Convert injuries to API request format
                val injuriesList = _injuries.value.map { injury ->
                    InjuryRequest(
                        bodyPart = injury.bodyPart.lowercase(),
                        status = injury.status.name.lowercase(),
                        notes = injury.notes,
                        injuryDate = injury.injuryDate  // ISO date — lets AI calculate weeks since injury for rehab staging
                    )
                }.let { list ->
                    // An injury-recovery goal set on this screen is an injury the plan must work around.
                    val part = _injuryBodyPart.value.trim()
                    if (creatingGoal() && _goalType.value == "injury_comeback" && part.isNotEmpty() &&
                        list.none { it.bodyPart.equals(part, ignoreCase = true) }) {
                        list + InjuryRequest(
                            bodyPart = part.lowercase(),
                            status = _injurySeverity.value.ifBlank { "recovering" }.lowercase(),
                            notes = _injuryNotes.value.ifBlank { null },
                            injuryDate = _injuryDate.value.ifBlank { null }
                        )
                    } else list
                }
                
                val userSessionType = getUserSessionType()
                val request = GeneratePlanRequest(
                    goalType = _goalType.value,
                    targetDistance = distKm,
                    targetTime = targetTimeSecs,
                    targetDate = _goalMatch.value?.takeIf { it.raceWeeks != null }?.goal?.targetDate,
                    // A target date picked here sets the length on the server (via the goal it saves).
                    durationWeeks = _durationWeeks.value,
                    planGoal = if (creatingGoal()) buildPlanGoal() else null,
                    experienceLevel = _experienceLevel.value,
                    daysPerWeek = _daysPerWeek.value,
                    trainingDays = if (_anyTrainingDays.value) null else _trainingDays.value.sorted(),
                    longRunDay = if (_anyTrainingDays.value) null else _longRunDay.value,
                    goalId = _goalMatch.value?.goal?.id
                        ?: _linkedGoal.value?.id?.takeIf { prefilledGoalType == _goalType.value },
                    firstSessionStart = _firstSessionStart.value,
                    isPreEventPlan = _isPreEventPlan.value,
                    regularSessions = _regularSessions.value.map { s ->
                        RegularSessionRequest(
                            name = s.name,
                            dayOfWeek = s.dayOfWeek,
                            timeHour = s.timeHour,
                            timeMinute = s.timeMinute,
                            distanceKm = s.distanceKm,
                            countsTowardWeeklyTotal = s.countsTowardWeeklyTotal
                        )
                    },
                    // User demographics for AI to calculate BMI, fitness level, health metrics
                    age = demographics.age,
                    gender = demographics.gender,
                    height = demographics.height,
                    weight = demographics.weight,
                    // User injuries for AI to design appropriate training
                    injuries = injuriesList,
                    // User's local timezone so the server assigns session dates correctly
                    userTimezone = java.util.TimeZone.getDefault().id,
                    // Activity type (run or walk) from user's default session type
                    activityType = userSessionType,
                    hasHeartRateDevice = if (hasHeartRateDevice()) true else null
                )
                val response = apiService.generateTrainingPlan(request)
                val planId = response.planId
                    ?: response.jobId?.let { waitForPlanJob(it) }
                    ?: throw IllegalStateException("The server didn't return a plan")
                AppAnalytics.logEvent(
                    context, AppAnalytics.Event.PLAN_GENERATED,
                    AppAnalytics.Param.GOAL_TYPE to _goalType.value,
                    AppAnalytics.Param.DURATION_WEEKS to _durationWeeks.value,
                )
                _generateState.value = GeneratePlanState.Success(planId)
            } catch (e: PlanJobFailedException) {
                Log.e("GeneratePlanVM", "Plan job failed: ${e.message}")
                _generateState.value = GeneratePlanState.Error(e.message ?: "We couldn't build your plan this time. Please try again.")
            } catch (e: retrofit2.HttpException) {
                val errorBody = try { e.response()?.errorBody()?.string() } catch (_: Exception) { null }
                // A plan already being built for this account (e.g. after leaving and coming back):
                // follow that job instead of reporting an error.
                val runningJobId = runningJobIdFrom(e.code(), errorBody)
                if (runningJobId != null) {
                    try {
                        _generateState.value = GeneratePlanState.Success(waitForPlanJob(runningJobId))
                    } catch (jobErr: Exception) {
                        Log.e("GeneratePlanVM", "Following running plan job failed", jobErr)
                        _generateState.value = GeneratePlanState.Error(
                            (jobErr as? PlanJobFailedException)?.message ?: "We couldn't build your plan this time. Please try again."
                        )
                    }
                    return@launch
                }
                val limitState = parseLimitError(e.code(), errorBody)
                when {
                    limitState != null -> _generateState.value = limitState
                    e.code() == 429 -> _generateState.value = GeneratePlanState.Error("A plan is already being generated. Please wait for it to complete.")
                    e.code() == 409 -> _generateState.value = GeneratePlanState.Error("An active Coaching Plan already exists. Unable to generate a duplicate plan.")
                    else -> _generateState.value = GeneratePlanState.Error("Failed to generate plan (${e.code()})")
                }
                Log.e("GeneratePlanVM", "HTTP ${e.code()} generating plan", e)
            } catch (e: Exception) {
                Log.e("GeneratePlanVM", "Failed to generate plan: ${e.message}", e)
                _generateState.value = GeneratePlanState.Error(e.message ?: "Failed to generate plan")
            }
        }
    }

    /** No goal behind this plan yet: the server saves one from this screen's answers. */
    private fun creatingGoal(): Boolean = _linkedGoal.value == null && _goalMatch.value?.goal == null

    private fun buildPlanGoal(): PlanGoalRequest {
        val kind = _goalKind.value
        val health = kind == GOAL_KIND_HEALTH
        val injury = health && _goalType.value == "injury_comeback"
        return PlanGoalRequest(
            type = kind,
            targetDate = _planTargetDate.value,
            healthTarget = if (health) _healthTarget.value.ifBlank { _customHealthGoal.value.trim() }.ifBlank { null } else null,
            startingWeightKg = if (_goalType.value == "lose_weight") startingWeightKg else null,
            targetWeightKg = if (_goalType.value == "lose_weight") targetWeightKg else null,
            weeklyRunTarget = if (kind == GOAL_KIND_CONSISTENCY) _daysPerWeek.value else null,
            eventName = if (kind == GOAL_KIND_EVENT) _eventName.value.trim().ifBlank { null } else null,
            eventLocation = if (kind == GOAL_KIND_EVENT) _eventLocation.value.trim().ifBlank { null } else null,
            injuryBodyPart = if (injury) _injuryBodyPart.value.ifBlank { null } else null,
            injuryDate = if (injury) _injuryDate.value.ifBlank { null } else null,
            injurySeverity = if (injury) _injurySeverity.value.ifBlank { null } else null,
            injuryNotes = if (injury) _injuryNotes.value.ifBlank { null } else null,
        )
    }

    /**
     * Get user demographics from SharedPreferences for AI to use in plan calculation.
     * Returns age, gender, height (cm), and weight (kg) for BMI and fitness calculations.
     */
    private fun getUserDemographics(): UserDemographics {
        val userJson = sharedPrefs.getString("user", null)
        if (userJson == null) {
            return UserDemographics(null, null, null, null)
        }
        return try {
            val user = gson.fromJson(userJson, User::class.java)
            UserDemographics(user.age, user.gender, user.height, user.weight)
        } catch (e: Exception) {
            Log.w("GeneratePlanVM", "Could not read user demographics", e)
            UserDemographics(null, null, null, null)
        }
    }

    /** Simple data class to hold user demographics */
    private data class UserDemographics(
        val age: Int?,
        val gender: String?,
        val height: Double?,  // cm
        val weight: Double?   // kg
    )

    /**
     * Get user's default session type (run or walk) for plan generation.
     * Defaults to "run" if not set.
     */
    private fun getUserSessionType(): String {
        val userJson = sharedPrefs.getString("user", null)
        if (userJson == null) {
            return "run"
        }
        return try {
            val user = gson.fromJson(userJson, User::class.java)
            when {
                user.defaultSessionType?.equals("walk", ignoreCase = true) == true -> "walk"
                user.defaultSessionType?.equals("Walk", ignoreCase = true) == true -> "walk"
                else -> "run"
            }
        } catch (e: Exception) {
            Log.w("GeneratePlanVM", "Could not read user session type, defaulting to run", e)
            "run"
        }
    }

    // ========== Injury Management ==========
    
    /**
     * Add a new injury to be considered in plan design
     */
    fun addInjury(bodyPart: String, status: InjuryStatus, notes: String? = null, injuryDate: String? = null) {
        val newInjury = Injury(
            id = System.currentTimeMillis().toString(),
            bodyPart = bodyPart,
            status = status,
            notes = notes,
            injuryDate = injuryDate
        )
        _injuries.value = _injuries.value + newInjury
        saveInjuriesToProfile()
    }
    
    /**
     * Remove an injury from the list
     */
    fun removeInjury(injuryId: String) {
        _injuries.value = _injuries.value.filter { it.id != injuryId }
        saveInjuriesToProfile()
    }
    
    /**
     * Update an existing injury
     */
    fun updateInjury(injuryId: String, bodyPart: String, status: InjuryStatus, notes: String?, injuryDate: String? = null) {
        _injuries.value = _injuries.value.map { injury ->
            if (injury.id == injuryId) {
                injury.copy(bodyPart = bodyPart, status = status, notes = notes, injuryDate = injuryDate, updatedAt = System.currentTimeMillis())
            } else {
                injury
            }
        }
        saveInjuriesToProfile()
    }
    
    /**
     * Save injuries back to user profile in SharedPreferences
     */
    private fun saveInjuriesToProfile() {
        try {
            val userJson = sharedPrefs.getString("user", null) ?: return
            val user = gson.fromJson(userJson, User::class.java)
            val updatedUser = user.copy(injuries = _injuries.value)
            sharedPrefs.edit().putString("user", gson.toJson(updatedUser)).apply()
        } catch (e: Exception) {
            Log.w("GeneratePlanVM", "Could not save injuries to profile", e)
        }
    }
    
    // =========================================

    fun resetState() {
        _generateState.value = GeneratePlanState.Idle
    }

    /**
     * Redeem a promo code for unlimited access
     */
    fun redeemPromoCode(code: String) {
        viewModelScope.launch {
            _promoRedeemState.value = PromoRedeemState.Redeeming
            try {
                val request = live.airuncoach.airuncoach.network.model.PromoCodeRequest(code)
                val response = apiService.redeemPromoCode(request)
                if (response.success) {
                    _promoRedeemState.value = PromoRedeemState.Success(
                        message = response.message,
                        grantedUntil = response.grantedUntil ?: ""
                    )
                    // Reset generate state to allow retry
                    _generateState.value = GeneratePlanState.Idle
                } else {
                    _promoRedeemState.value = PromoRedeemState.Error(response.message)
                }
            } catch (e: Exception) {
                Log.e("GeneratePlanVM", "Error redeeming promo code: ${e.message}", e)
                _promoRedeemState.value = PromoRedeemState.Error(
                    e.message ?: "Failed to redeem promo code"
                )
            }
        }
    }

    fun resetPromoState() {
        _promoRedeemState.value = PromoRedeemState.Idle
    }
}

// ── Plan goal kinds (the Create Goal types) and plan types with no distance ─────
const val GOAL_KIND_EVENT = "EVENT"
const val GOAL_KIND_DISTANCE = "DISTANCE_TIME"
const val GOAL_KIND_HEALTH = "HEALTH_WELLBEING"
const val GOAL_KIND_CONSISTENCY = "CONSISTENCY"

/** Plan goal types with no race distance (server/plan-wellbeing.ts WELLBEING_PLAN_TYPES). */
val WELLBEING_PLAN_TYPES = setOf("lose_weight", "general_fitness", "build_endurance", "injury_comeback", "consistency")

/** "Lose weight" → lose_weight …; the runner's own health goal → general_fitness (server planTypeForHealthTarget). */
fun planTypeForHealthTarget(target: String?): String = when (target?.trim()?.lowercase()) {
    "lose weight" -> "lose_weight"
    "improve endurance" -> "build_endurance"
    "injury recovery" -> "injury_comeback"
    else -> "general_fitness"
}

/** Distance of the standard plan types, as the form's text value. */
fun standardDistanceKm(type: String): String? = when (type) {
    "5k" -> "5.0"
    "10k" -> "10.0"
    "half_marathon" -> "21.1"
    "marathon" -> "42.2"
    "ultra" -> "50.0"
    else -> null
}
