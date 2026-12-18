
package live.airuncoach.airuncoach.viewmodel

import live.airuncoach.airuncoach.util.AppAnalytics
import live.airuncoach.airuncoach.util.RunConfigHolder
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.net.toUri
import android.util.Log
import androidx.activity.result.contract.ActivityResultContract
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.google.gson.Gson
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeout
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import live.airuncoach.airuncoach.data.HealthConnectRepository
import live.airuncoach.airuncoach.data.SessionManager
import live.airuncoach.airuncoach.data.WeatherRepository
import live.airuncoach.airuncoach.domain.model.*
import live.airuncoach.airuncoach.network.ApiService
import live.airuncoach.airuncoach.network.CreateLiveSessionRequest
import live.airuncoach.airuncoach.network.InviteObserverRequest
import live.airuncoach.airuncoach.network.InviteParticipantRequest
import live.airuncoach.airuncoach.network.SyncLiveSessionRequest
import live.airuncoach.airuncoach.network.model.BatchTTSRequest
import live.airuncoach.airuncoach.network.model.DynamicSessionCoachingPlan
import live.airuncoach.airuncoach.network.model.PreRunBriefingRequest
import live.airuncoach.airuncoach.network.model.StartLocation
import live.airuncoach.airuncoach.network.model.TalkToCoachRequest
import live.airuncoach.airuncoach.network.model.WellnessPayload
import live.airuncoach.airuncoach.network.model.WeatherPayload
import live.airuncoach.airuncoach.network.model.IntervalCoachingRequest
import live.airuncoach.airuncoach.network.model.IntervalCoachingResponse
import live.airuncoach.airuncoach.network.model.PreRunBriefingResponse
import live.airuncoach.airuncoach.network.model.PrepareCoachingRequest
// SessionInstructionsResponse import removed — legacy path retired
import live.airuncoach.airuncoach.service.GarminWatchManager
import live.airuncoach.airuncoach.service.SamsungWatchManager
// SessionCoachingHelper import retained for future logCoachingEvent usage
import live.airuncoach.airuncoach.service.RunTrackingService
import live.airuncoach.airuncoach.utils.AudioPlayerHelper
import live.airuncoach.airuncoach.utils.CoachingAudioQueue
import live.airuncoach.airuncoach.data.SyncQueue
import live.airuncoach.airuncoach.utils.SpeechRecognizerHelper
import live.airuncoach.airuncoach.utils.SpeechState
import live.airuncoach.airuncoach.utils.SpeechStatus
import live.airuncoach.airuncoach.utils.WakeWordDetector
import live.airuncoach.airuncoach.util.NavigationRouteHolder
import live.airuncoach.airuncoach.utils.TextToSpeechHelper
import java.io.File
import java.security.MessageDigest
import java.util.Locale
import javax.inject.Inject

/**
 * Tracks position within an interval (work phase vs recovery phase)
 */
data class IntervalPhase(
    val currentInterval: Int = 1,           // Which rep are we on (1-indexed)
    val isWorkPhase: Boolean = true,        // true = interval work, false = recovery
    val distanceInCurrentPhase: String = "0.00", // km
    val timeInCurrentPhase: String = "00:00",    // mm:ss
    val phaseDurationTarget: Float? = null, // km or seconds depending on phase
    val targetPace: String? = null,         // mm:ss/km for this phase
    val targetHeartRateMin: Int? = null,
    val targetHeartRateMax: Int? = null
)

data class RunState(
    val time: String = "00:00",
    val distance: String = "0.00",
    val pace: String = "0:00", // Average pace for the run
    val currentPace: String = "0:00", // Real-time/instant pace from recent GPS
    val cadence: String = "0",
    val heartRate: String = "0",
    val isRunning: Boolean = false,
    val isPaused: Boolean = false,
    val isCoachEnabled: Boolean = true,
    val isMuted: Boolean = false,
    val coachText: String = "GPS locked! Tap Start when you're ready.",
    val speechState: SpeechState = SpeechState(),
    val wellnessContext: WellnessContext? = null,
    val isLoadingBriefing: Boolean = false,
    val latestCoachMessage: String? = null,
    val briefingResponse: PreRunBriefingResponse? = null,  // Full structured response
    val isStopping: Boolean = false,
    val backendRunId: String? = null,
    // Interval training state
    val isIntervalWorkout: Boolean = false,
    val intervalPhase: IntervalPhase? = null
)

private const val LIVE_TRACKING_SETUP_FAILED =
    "Couldn't set up live tracking, so your observers weren't invited. You can still run — try again on your next run."

@HiltViewModel
@SuppressLint("StaticFieldLeak")
class RunSessionViewModel @Inject constructor(
    @ApplicationContext private val context: Context,
    private val apiService: ApiService,
    private val sessionManager: SessionManager,
    private val healthConnectRepository: HealthConnectRepository,
    private val syncQueue: SyncQueue,
    private val garminWatchManager: GarminWatchManager,
    private val samsungWatchManager: SamsungWatchManager,
    private val runRepository: live.airuncoach.airuncoach.data.repository.RunRepository,
) : ViewModel() {

    private val _runState = MutableStateFlow(RunState())
    val runState: StateFlow<RunState> = _runState.asStateFlow()

    // ── Power Saver / Battery Optimisation Warning ─────────────────────────────
    /**
     * True when the phone has power saver mode active AND the app is NOT
     * exempted from battery optimisation.  Observed by RunSessionScreen to
     * show a persistent warning banner so the user can take action.
     *
     * Evaluated once in startRun() and updated live via
     * RunTrackingService.isPowerSaverActive.
     */
    private val _isPowerSaverWarningVisible = MutableStateFlow(false)
    val isPowerSaverWarningVisible: StateFlow<Boolean> = _isPowerSaverWarningVisible.asStateFlow()

    // ── Route Memory Engine ───────────────────────────────────────────────────
    /**
     * Populated asynchronously when the first GPS fix is obtained at run start
     * and the backend returns a match with confidence ≥ 40%.
     * Observed by RunSessionScreen to show the route recognition banner and drive
     * richer split coaching via [routeIntelligenceContext].
     */
    private val _knownRouteMatch =
        MutableStateFlow<live.airuncoach.airuncoach.network.model.RouteRecognitionResponse?>(null)
    val knownRouteMatch: StateFlow<live.airuncoach.airuncoach.network.model.RouteRecognitionResponse?> =
        _knownRouteMatch.asStateFlow()

    /**
     * Distilled context for injection into every PaceUpdate API call once a known route is matched.
     * Built once from [knownRouteMatch] and carried for the duration of the run.
     */
    var routeIntelligenceContext: live.airuncoach.airuncoach.network.model.RouteIntelligenceContext? = null
        private set

    /** Intended distance for the upcoming run — used as a hint for route recognition. */
    var intendedDistanceKm: Double? = null

    /** Optional group run ID if this run is part of a group */
    var groupRunId: String? = null
        private set

    /** [groupRunId] as state, for the run screen's group line when the ID came from the setup screen. */
    private val _groupRunIdState = MutableStateFlow<String?>(null)
    val groupRunIdState: StateFlow<String?> = _groupRunIdState.asStateFlow()

    fun setGroupRunId(id: String) {
        val changed = groupRunId != id
        groupRunId = id
        _groupRunIdState.value = id
        // Load the group once up front so the run screen's "GROUP RUN · N runners" line is
        // filled in on the prepare screen too — polling only starts once the run is running.
        if (changed) viewModelScope.launch { fetchGroupRunParticipants() }
    }

    // ── Group Run Participants ─────────────────────────────────────────────────
    /** Participants in the active group run, updated periodically during the run */
    private val _groupRunParticipants = MutableStateFlow<List<GroupRunParticipant>>(emptyList())
    val groupRunParticipants: StateFlow<List<GroupRunParticipant>> = _groupRunParticipants.asStateFlow()


    // ── Live Tracking Observers ────────────────────────────────────────────────
    /** Session ID for the active live tracking session, set once after createLiveSession() succeeds */
    private val _liveSessionId = MutableStateFlow<String?>(null)
    val liveSessionId: StateFlow<String?> = _liveSessionId.asStateFlow()

    /**
     * User-facing message when live tracking couldn't be set up (session creation failed)
     * or some observers couldn't be invited. Null when everything went through. Without
     * this a server-side failure looked identical to success from the runner's side —
     * a production 500 on POST /api/live-sessions went unnoticed for weeks.
     */
    private val _liveTrackingError = MutableStateFlow<String?>(null)
    val liveTrackingError: StateFlow<String?> = _liveTrackingError.asStateFlow()

    /** Number of people currently watching the live run */
    private val _liveObserverCount = MutableStateFlow(0)
    val liveObserverCount: StateFlow<Int> = _liveObserverCount.asStateFlow()

    init {
        // Observe the first GPS fix from RunTrackingService and trigger route recognition
        viewModelScope.launch {
            RunTrackingService.firstGpsPoint.collect { gpsPoint ->
                if (gpsPoint != null && _knownRouteMatch.value == null) {
                    checkForKnownRoute(gpsPoint.first, gpsPoint.second)
                }
            }
        }

        // Mirror the service's live power-saver state into the UI warning flag.
        // The warning is shown whenever power saver is active AND the app is not
        // exempted from battery optimisation (both conditions together cause throttling).
        viewModelScope.launch {
            RunTrackingService.isPowerSaverActive.collect { powerSaverOn ->
                if (powerSaverOn) {
                    val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
                    // isIgnoringBatteryOptimizations is available API 23+; minSdk >= 23 so no check needed
                    val isExempt = pm?.isIgnoringBatteryOptimizations(context.packageName) == true
                    _isPowerSaverWarningVisible.value = !isExempt
                } else {
                    _isPowerSaverWarningVisible.value = false
                }
            }
        }

        // Start polling for group run participants when run is active
        viewModelScope.launch {
            _runState.collect { runState ->
                if (runState.isRunning && groupRunId != null) {
                    reportGroupRunStarted()
                    startParticipantPolling()
                } else if (!runState.isRunning) {
                    // Stop polling when run stops
                    stopParticipantPolling()
                }
            }
        }

        // Observer count polling is started directly by sendObserverInvites() once
        // a live session is created; it runs for the lifetime of the session.
    }

    /** Polling job for group run participants */
    private var participantPollingJob: kotlinx.coroutines.Job? = null

    /** Group run this session has already told the server it started recording. */
    private var reportedGroupRunStartId: String? = null

    /**
     * Tells the server this runner is genuinely recording the group run (stamps
     * participants.startedAt) so everyone's in-run panel can show "Recording" rather than
     * guessing from the pre-run "Ready" tap. Fires on the first isRunning, which also covers
     * watch-started runs (the service drives runState either way). Retried on the next
     * state change if it fails; the server keeps the first timestamp.
     */
    private fun reportGroupRunStarted() {
        val grId = groupRunId ?: return
        if (reportedGroupRunStartId == grId) return
        reportedGroupRunStartId = grId
        viewModelScope.launch {
            try {
                val groupRun = apiService.markGroupRunStarted(grId)
                groupRun.participants?.let { _groupRunParticipants.value = it }
            } catch (e: Exception) {
                reportedGroupRunStartId = null
                Log.w("RunSessionViewModel", "Failed to report group run start: ${e.message}")
            }
        }
    }

    /**
     * Poll group run participants while running. 10 s is plenty for "who's recording /
     * who's finished" and keeps a 10-runner group from hammering the API every 2 s.
     */
    private fun startParticipantPolling() {
        if (participantPollingJob != null) return // Already polling
        
        participantPollingJob = viewModelScope.launch {
            while (groupRunId != null && _runState.value.isRunning) {
                try {
                    fetchGroupRunParticipants()
                    delay(10_000)
                } catch (e: Exception) {
                    Log.w("RunSessionViewModel", "Error polling participants: ${e.message}")
                    delay(15_000) // Back off on error
                }
            }
        }
    }

    /** Stop polling for group run participants */
    private fun stopParticipantPolling() {
        participantPollingJob?.cancel()
        participantPollingJob = null
    }

    /** Fetch latest participants from backend */
    private suspend fun fetchGroupRunParticipants() {
        val grId = groupRunId ?: return
        try {
            val groupRun = apiService.getGroupRun(grId)
            _groupRunParticipants.value = groupRun.participants ?: emptyList()
        } catch (e: Exception) {
            Log.w("RunSessionViewModel", "Failed to fetch group run participants: ${e.message}")
        }
    }

    // ── Live Observer Count Polling ─────────────────────────────────────────────
    private var observerCountPollingJob: kotlinx.coroutines.Job? = null

    /** Start polling for observer count every 10 seconds while a live session exists.
     *  Runs from the moment invites are sent (during prepare), through the entire run. */
    private fun startObserverCountPolling() {
        if (observerCountPollingJob != null) return // Already polling
        observerCountPollingJob = viewModelScope.launch {
            while (_liveSessionId.value != null) {
                try {
                    fetchObserverCount()
                    delay(10_000L) // Poll every 10 seconds
                } catch (e: Exception) {
                    Log.w("RunSessionViewModel", "Error polling observer count: ${e.message}")
                    delay(15_000L) // Back off on error
                }
            }
        }
    }

    /** Stop polling observer count */
    private fun stopObserverCountPolling() {
        observerCountPollingJob?.cancel()
        observerCountPollingJob = null
    }

    /** Fetch observer count from the live session endpoint.
     *  Uses the server's passive `observer_count` (who actually polled in the last 10 s). */
    private suspend fun fetchObserverCount() {
        val sessionId = _liveSessionId.value ?: return
        try {
            val session = apiService.getLiveSession(sessionId)
            // observer_count is the only live number. viewerCount is a DB column that defaults
            // to 0 and is never written (its /join endpoint doesn't exist), so preferring it
            // meant the runner always saw "0 watching" — and because 0 is non-null the
            // invited-list fallback never fired either.
            val count = session.observerCount
                ?: session.viewerCount?.takeIf { it > 0 }
                ?: when (val obs = session.observers) {
                    is List<*> -> obs.size
                    else -> 0
                }
            _liveObserverCount.value = count
            Log.d("RunSessionViewModel", "Live observers: $count")
        } catch (e: Exception) {
            Log.w("RunSessionViewModel", "Failed to fetch observer count: ${e.message}")
        }
    }

    /**
     * Called when the first GPS fix arrives during an active run.
     * Calls the backend asynchronously — never blocks the run start.
     * On match, populates [knownRouteMatch] and [routeIntelligenceContext].
     */
    private fun checkForKnownRoute(lat: Double, lng: Double) {
        viewModelScope.launch {
            try {
                Log.d("RouteMemory", "Checking route recognition at ($lat, $lng)...")
                val response = apiService.recognizeRoute(
                    live.airuncoach.airuncoach.network.model.RouteRecognitionRequest(
                        latitude = lat,
                        longitude = lng,
                        timestamp = System.currentTimeMillis(),
                        intendedDistanceKm = intendedDistanceKm,
                        sessionType = runConfig?.activityType?.name?.lowercase()
                    )
                )
                if (response.matched) {
                    _knownRouteMatch.value = response
                    // Build the route intelligence context for injection into pace updates
                    routeIntelligenceContext = buildRouteIntelligenceContext(response)
                    // Push into Service companion so km-split coaching can use it immediately
                    RunTrackingService.routeIntelligenceContext = routeIntelligenceContext
                    Log.d("RouteMemory", "Route matched: ${response.knownRoute?.name} (${(response.confidence * 100).toInt()}%)")
                } else {
                    Log.d("RouteMemory", "No route match (confidence ${(response.confidence * 100).toInt()}%)")
                }
            } catch (e: Exception) {
                // Intentionally silent — route recognition failure never affects the run
                Log.w("RouteMemory", "Route recognition failed (non-fatal): ${e.message}")
            }
        }
    }

    private fun buildRouteIntelligenceContext(
        response: live.airuncoach.airuncoach.network.model.RouteRecognitionResponse
    ): live.airuncoach.airuncoach.network.model.RouteIntelligenceContext? {
        val route = response.knownRoute ?: return null
        val intel = response.routeIntelligence ?: return null
        return live.airuncoach.airuncoach.network.model.RouteIntelligenceContext(
            routeName = route.name,
            confidence = response.confidence,
            personalBestFormatted = intel.personalBest?.formatted,
            lastRunFormatted = intel.lastRunStats?.formatted,
            lastRunDate = intel.lastRunStats?.date,
            splitComparisons = intel.averageSplits.map { cmp ->
                live.airuncoach.airuncoach.network.model.SplitComparisonContext(
                    km = cmp.km,
                    lastRunSecPerKm = cmp.lastRunSecPerKm,
                    avgSecPerKm = cmp.avgSecPerKm
                )
            },
            notableSegments = route.notableSegments,
            typicalDistanceKm = route.typicalDistanceKm
        )
    }

    // ── Watch companion (Garmin or Samsung/Wear OS) ───────────────────────────
    /** True when the Ai Run Coach app is confirmed installed on either paired watch brand. */
    val isWatchCompanionInstalled: StateFlow<Boolean> =
        combine(garminWatchManager.isCompanionAppInstalled, samsungWatchManager.isCompanionAppInstalled) { g, s -> g || s }
            .stateIn(viewModelScope, SharingStarted.Lazily, false)

    /** A Garmin is connected but Ai Run Coach isn't on it: the setup screen links to the install screen. */
    val garminConnectedWithoutApp: StateFlow<Boolean> =
        combine(garminWatchManager.isWatchConnected, garminWatchManager.isCompanionAppInstalled) { c, i -> c && !i }
            .stateIn(viewModelScope, SharingStarted.Lazily, false)

    /** The Garmin app hasn't answered its open prompt: the standby banner says what to do. */
    val garminWatchNotAnswering: StateFlow<Boolean> = garminWatchManager.watchAppNotAnswering

    /** Which watch brand the standby banner should talk about — whichever is actually
     * connected right now. Garmin wins on a tie (mirrors prepareRunOnWatch's existing
     * Garmin-first ordering elsewhere), since a user with only a Samsung watch paired
     * should see Samsung-specific copy instead of the old hardcoded Garmin wording. */
    val connectedWatchIsSamsung: StateFlow<Boolean> =
        combine(garminWatchManager.isWatchConnected, samsungWatchManager.isWatchConnected) { g, s -> !g && s }
            .stateIn(viewModelScope, SharingStarted.Lazily, false)

    // ── Watch send state (for PrepareRunOnWatchButton UI) ────────────────────
    private val _watchSendState = MutableStateFlow(live.airuncoach.airuncoach.ui.components.WatchSendState.IDLE)
    val watchSendState: StateFlow<live.airuncoach.airuncoach.ui.components.WatchSendState> =
        _watchSendState.asStateFlow()

    /** Back on the screen after a send: offer the button again instead of a stale "Watch Ready". */
    fun resetWatchSendState() {
        _watchSendState.value = live.airuncoach.airuncoach.ui.components.WatchSendState.IDLE
    }

    // ── AI Coaching generation state ─────────────────────────────────────────
    /** Tracks the state of AI coaching plan generation for the current workout preview. */
    enum class CoachingGenerationState {
        IDLE,        // Not started yet
        GENERATING,  // API call in progress
        READY,       // Plan generated successfully — run can start
        FAILED       // Generation failed — run can still start (coaching best-effort)
    }

    private val _coachingGenerationState = MutableStateFlow(CoachingGenerationState.IDLE)
    val coachingGenerationState: StateFlow<CoachingGenerationState> = _coachingGenerationState.asStateFlow()

    // True while Polly audio for this session's coaching cues is being pre-cached in the
    // background. coachingGenerationState flips to READY as soon as the plan itself comes
    // back — well before this finishes — so callers that gate "can the run start" must check
    // BOTH, or the run can start before any coaching audio is cached (early cues then fall
    // back to a live Polly call or Android TTS instead of the instant pre-cached audio).
    private val _isAudioPreloading = MutableStateFlow(false)
    val isAudioPreloading: StateFlow<Boolean> = _isAudioPreloading.asStateFlow()

    /** ID of the workout whose coaching plan is currently cached. */
    private var coachingGeneratedForWorkoutId: String? = null

    /**
     * Generate the bespoke AI coaching plan for a workout when the user opens the detail screen.
     * Called via LaunchedEffect in WorkoutDetailScreen — runs once per workout (cached).
     *
     * Sets [coachingGenerationState] to GENERATING → READY or FAILED.
     * Stores the plan in [activeSessionCoachingPlan] for use at run time.
     *
     * If coaching for this workoutId was already generated in this session, skips silently.
     */
    fun generateCoachingForWorkout(workoutId: String, sessionType: String = "run") {
        // Skip if already generated for this workout
        if (coachingGeneratedForWorkoutId == workoutId &&
            _coachingGenerationState.value == CoachingGenerationState.READY) {
            Log.d("RunSessionViewModel", "Coaching already generated for $workoutId — skipping")
            return
        }
        generateCoachingInternal(workoutId, sessionType = sessionType, force = false)
    }

    /**
     * Force-regenerate the AI coaching plan for a workout, bypassing both the local
     * cached-generation guard and the server-side plan cache.
     *
     * Use this when the previously generated plan appears incorrect (e.g. wrong phase
     * transitions, missing interval cues, or an Irish female voice speaking as a British
     * male). The server will generate a fresh plan and the stale cache is overwritten.
     */
    fun regenerateCoachingForWorkout(workoutId: String, sessionType: String = "run") {
        Log.d("RunSessionViewModel", "Force-regenerating AI coaching plan for $workoutId")
        activeSessionCoachingPlan = null
        coachingGeneratedForWorkoutId = null
        generateCoachingInternal(workoutId, sessionType = sessionType, force = true)
    }

    private fun generateCoachingInternal(workoutId: String, sessionType: String = "run", force: Boolean) {
        viewModelScope.launch {
            _coachingGenerationState.value = CoachingGenerationState.GENERATING
            Log.d("RunSessionViewModel", "${if (force) "Force-generating" else "Generating"} AI coaching for workout $workoutId...")

            try {
                // Pass watch connectivity so OpenAI knows for certain whether HR data will be
                // available during the run, overriding the history-based inference.
                val isWatchConnected = garminWatchManager.isWatchConnected.value == true ||
                    samsungWatchManager.isWatchConnected.value == true
                val response = apiService.prepareSessionCoaching(
                    workoutId       = workoutId,
                    forceRegenerate = force,
                    body            = PrepareCoachingRequest(hasWatchConnected = isWatchConnected, sessionType = sessionType)
                )
                if (response.isSuccessful) {
                    val body = response.body()
                    activeSessionCoachingPlan = body?.plan
                    coachingGeneratedForWorkoutId = workoutId
                    RunConfigHolder.setCoachingPlan(workoutId, body?.plan)
                    _coachingGenerationState.value = CoachingGenerationState.READY
                    Log.d("RunSessionViewModel",
                        "AI coaching ready for $workoutId: ${body?.phasesCount} phases, " +
                        "strategy=${body?.cueingStrategy}, tone=${body?.coachingTone}"
                    )
                    // Pre-generate Polly audio for every trigger message in the background.
                    // This ensures zero-latency, same-voice Polly audio for all in-run coaching
                    // cues (no Android TTS fallback, no network call mid-run).
                    body?.plan?.let { plan ->
                        _isAudioPreloading.value = true
                        launch(Dispatchers.IO) {
                            try {
                                preGenerateCoachingAudio(workoutId, plan)
                            } finally {
                                _isAudioPreloading.value = false
                            }
                        }
                    }
                } else {
                    Log.w("RunSessionViewModel", "Coaching API returned ${response.code()} — marking FAILED")
                    _coachingGenerationState.value = CoachingGenerationState.FAILED
                }
            } catch (e: Exception) {
                Log.w("RunSessionViewModel", "Coaching generation failed: ${e.message}")
                _coachingGenerationState.value = CoachingGenerationState.FAILED
            }
        }
    }

    /** Reset coaching state when navigating away from a workout detail screen. */
    fun resetCoachingState() {
        _coachingGenerationState.value = CoachingGenerationState.IDLE
        coachingGeneratedForWorkoutId = null
        _isAudioPreloading.value = false
    }

    /**
     * Pre-generates AWS Polly MP3 audio for every coaching message in [plan] and writes
     * them to `cacheDir/coaching_audio/{workoutId}/{md5(text)}.mp3`.
     *
     * Must be called on a background dispatcher (Dispatchers.IO).
     *
     * The RunTrackingService reads these files via `getPreCachedPollyAudio()` when each trigger
     * fires, so every in-run coaching cue plays instantly with the Polly voice rather than
     * falling back to the Android system TTS engine.
     */
    private suspend fun preGenerateCoachingAudio(workoutId: String, plan: DynamicSessionCoachingPlan) {
        try {
            // Collect STATIC (template-free) coaching texts only.
            //
            // Messages with {hr}, {cadence}, {pace}, {repNum} etc. are EXCLUDED here because
            // they contain live-data placeholders that are only resolved at run time.
            // If we sent "Heart rate at {hr} right now" to Polly, it would say "{hr}" aloud.
            // Those messages use a real-time Polly call at trigger-fire time instead
            // (see RunTrackingService.fireDynamicTrigger / getRealtimePollyAudio).
            val textSet = linkedSetOf<String>()
            plan.preRunBrief?.takeIf { it.isNotBlank() }?.trim()?.let { textSet.add(it) }
            for (trigger in plan.triggers.orEmpty()) {
                val msgs = listOfNotNull(trigger.message) + (trigger.alternativeMessages ?: emptyList())
                msgs.forEach { text ->
                    val trimmed = text.trim()
                    if (trimmed.isNotBlank() && !trimmed.contains('{')) {
                        // No template variables — safe to pre-generate
                        textSet.add(trimmed)
                    }
                }
            }
            if (textSet.isEmpty()) {
                Log.d("RunSessionViewModel", "All coaching messages contain template variables — skipping batch pre-gen")
                return
            }

            Log.d("RunSessionViewModel",
                "Pre-generating Polly audio for ${textSet.size} static coaching messages (${user?.coachAccent}/${user?.coachGender})")

            val response = apiService.batchGenerateTTS(
                BatchTTSRequest(
                    texts = textSet.toList(),
                    accent = user?.coachAccent,
                    gender = user?.coachGender
                )
            )

            if (!response.isSuccessful) {
                Log.w("RunSessionViewModel", "Batch TTS API returned ${response.code()} — in-run coaching will use Android TTS as fallback")
                return
            }

            val audioDir = File(context.cacheDir, "coaching_audio/$workoutId").apply { mkdirs() }
            var saved = 0
            for (result in response.body()?.audios.orEmpty()) {
                val audioB64 = result.audio ?: continue
                val file = File(audioDir, "${textMd5(result.text)}.mp3")
                file.writeBytes(Base64.decode(audioB64, Base64.DEFAULT))
                saved++
            }
            Log.d("RunSessionViewModel",
                "Polly audio pre-generation complete: $saved/${textSet.size} files cached for $workoutId")

        } catch (e: Exception) {
            // Non-fatal: RunTrackingService falls back to Android TTS if files are missing
            Log.w("RunSessionViewModel", "Audio pre-generation failed (will use TTS fallback): ${e.message}")
        }
    }

    /**
     * Returns the MD5 hex string of [text] — used as the filename for pre-cached Polly audio.
     * Must match the identical function in [RunTrackingService] so files are found at run time.
     */
    internal fun textMd5(text: String): String {
        val md = MessageDigest.getInstance("MD5")
        return md.digest(text.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
    }

    // ── Watch standby flag ───────────────────────────────────────────────────
    // Set to true after prepareServiceForWatch() starts the service in standby.
    // Used by cancelRunSetup() to send ACTION_CANCEL_PREPARE_FOR_WATCH when the user
    // backs out before pressing START on the watch.
    private var isServicePreparedForWatch = false

    /**
     * Pre-start [RunTrackingService] in a lightweight standby state while the phone app is still
     * in the foreground.
     *
     * **Why this exists:**
     * On Android 12+ (our targetSdk = 36) apps cannot call startForegroundService() while running
     * in the background (phone screen off / app not visible).  ConnectIQ callbacks from the Garmin
     * watch are delivered via the Garmin Connect relay while the phone is in the user's pocket —
     * i.e. the app is in the background.  Without this pre-start, the watch "start" command
     * triggers the ViewModel's onWatchCommand handler which tries to call startForegroundService(),
     * receives a ForegroundServiceStartNotAllowedException (silently caught), and the run never
     * starts on the phone side.
     *
     * By calling this while the user is still looking at the phone (before they put it in their
     * pocket), the service is already running as a foreground service.  When the watch sends
     * "start" the service receives it via its own onWatchCommand handler and calls startTracking()
     * directly — no new foreground-service start is required.
     */
    private fun prepareServiceForWatch() {
        try {
            // Pass route navigation data via static holder (too large for Intent extras)
            runConfig?.route?.let { route ->
                NavigationRouteHolder.set(route.polyline, route.turnInstructions)
            }

            val intent = Intent(context, RunTrackingService::class.java).apply {
                action = RunTrackingService.ACTION_PREPARE_FOR_WATCH
                // Mirror the same extras as startRun() so tracking config is ready when watch starts
                runConfig?.let { cfg ->
                    cfg.targetDistance?.let { dist ->
                        putExtra(RunTrackingService.EXTRA_TARGET_DISTANCE, dist.toDouble())
                    }
                    if (cfg.hasTargetTime) {
                        val targetTimeMs = (cfg.targetHours * 3600000L) +
                            (cfg.targetMinutes * 60000L) + (cfg.targetSeconds * 1000L)
                        putExtra(RunTrackingService.EXTRA_TARGET_TIME, targetTimeMs)
                    }
                    putExtra(RunTrackingService.EXTRA_HAS_ROUTE, cfg.route != null)
                    putExtra(RunTrackingService.EXTRA_SESSION_TYPE, cfg.activityType.name.lowercase())
                    putExtra(RunTrackingService.EXTRA_AI_COACH_ENABLED, _runState.value.isCoachEnabled)
                    cfg.trainingPlanId?.let { id -> putExtra(RunTrackingService.EXTRA_TRAINING_PLAN_ID, id) }
                    cfg.workoutId?.let      { id -> putExtra(RunTrackingService.EXTRA_WORKOUT_ID, id) }
                    cfg.workoutType?.let    { t  -> putExtra(RunTrackingService.EXTRA_WORKOUT_TYPE, t) }
                    cfg.workoutIntensity?.let { i -> putExtra(RunTrackingService.EXTRA_WORKOUT_INTENSITY, i) }
                    cfg.workoutDescription?.let { d -> putExtra(RunTrackingService.EXTRA_WORKOUT_DESCRIPTION, d) }
                    cfg.planGoalType?.let   { g  -> putExtra(RunTrackingService.EXTRA_PLAN_GOAL_TYPE, g) }
                    cfg.planWeekNumber?.let { w  -> putExtra(RunTrackingService.EXTRA_PLAN_WEEK_NUMBER, w) }
                    cfg.planTotalWeeks?.let { total -> putExtra(RunTrackingService.EXTRA_PLAN_TOTAL_WEEKS, total) }
                    putSessionTypeExtras(this, cfg)
                }
                // Group run context — a watch-started run never goes through startRun() (the
                // watch's "start" reaches the service directly), so this is the only chance to
                // hand the service the group ID. Without it the upload had no groupRunId and the
                // participant never appeared in the group results.
                groupRunId?.let { grId -> putExtra(RunTrackingService.EXTRA_GROUP_RUN_ID, grId) }
                // Legacy session-instructions JSON not passed (retired) — only the rich dynamic plan is used.
                (activeSessionCoachingPlan ?: runConfig?.let { selfConfiguredPlanFor(it) })?.let { plan ->
                    try {
                        putExtra(RunTrackingService.EXTRA_DYNAMIC_COACHING_PLAN_JSON, gson.toJson(plan))
                    } catch (e: Exception) {
                        Log.w("RunSessionViewModel", "prepareServiceForWatch: could not serialize coaching plan")
                    }
                }
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
            isServicePreparedForWatch = true
            Log.d("RunSessionViewModel", "⌚ Service pre-started in standby (Android ${Build.VERSION.SDK_INT}) — waiting for watch START")
        } catch (e: Exception) {
            // Non-fatal: run can still be started by the watch via the ViewModel's onWatchCommand
            // handler on older Android versions where the background restriction does not apply.
            Log.w("RunSessionViewModel", "prepareServiceForWatch failed (non-fatal): $e")
        }
    }

    /**
     * Send the prepared run configuration to the watch over ConnectIQ BT.
     * The watch will switch from idle to "Coached Run Ready ▶" mode.
     *
     * Also pre-starts [RunTrackingService] in standby so it can respond to the watch "start"
     * command even when the phone screen is off (Android 12+ background restriction workaround).
     */
    fun prepareRunOnWatch(
        distanceKm: Float,
        runType: String,                    // "route" | "free" | "training"
        workoutType: String?      = null,
        workoutIntensity: String? = null,
        workoutDesc: String?      = null,
        routePolyline: String?    = null,
        targetPace: String?       = null,
        intervalCount: Int?       = null,
        intervalDistKm: Float?    = null,
        intervalDurSecs: Int?     = null
    ) {
        val sessionType = runConfig?.activityType?.name?.lowercase() ?: "run"
        live.airuncoach.airuncoach.data.UserActivityReporter.report(
            apiService,
            live.airuncoach.airuncoach.data.UserActivityReporter.PREPARED_RUN_FOR_WATCH,
            mapOf("runType" to runType, "sessionType" to sessionType, "distanceKm" to distanceKm, "workoutType" to workoutType)
        )
        garminWatchManager.sendPreparedRun(
            distanceKm        = distanceKm,
            runType           = runType,
            workoutType       = workoutType,
            workoutIntensity  = workoutIntensity,
            workoutDesc       = workoutDesc,
            routePolyline     = routePolyline,
            targetPace        = targetPace,
            intervalCount     = intervalCount,
            intervalDistKm    = intervalDistKm,
            intervalDurSecs   = intervalDurSecs,
            sessionType       = sessionType
        )
        samsungWatchManager.sendPreparedRun(
            distanceKm        = distanceKm,
            runType           = runType,
            workoutType       = workoutType,
            workoutIntensity  = workoutIntensity,
            workoutDesc       = workoutDesc,
            routePolyline     = routePolyline,
            targetPace        = targetPace,
            intervalCount     = intervalCount,
            intervalDistKm    = intervalDistKm,
            intervalDurSecs   = intervalDurSecs,
            sessionType       = sessionType
        )
        Log.d("RunSessionViewModel", "prepareRunOnWatch sent: type=$runType sessionType=$sessionType dist=${distanceKm}km")
        prepareServiceForWatch()
    }

    /**
     * Send the prepared run to the watch using the already-generated coaching plan.
     *
     * Coaching generation happens at screen-open time via [generateCoachingForWorkout].
     * By the time the user taps "Prepare Run on Watch", the plan should already be READY.
     * If not (e.g., failed), falls back gracefully — the run still proceeds.
     */
    fun prepareRunOnWatchWithCoaching(
        workoutId: String,
        distanceKm: Float,
        workoutType: String,
        workoutIntensity: String? = null,
        targetPace: String?       = null,
        intervalCount: Int?       = null,
        intervalDistKm: Float?    = null,
        intervalDurSecs: Int?     = null
    ) {
        _watchSendState.value = live.airuncoach.airuncoach.ui.components.WatchSendState.SENDING

        // This instance belongs to WorkoutDetailScreen and never had setRunConfig() called, so
        // prepareServiceForWatch() below used to send the coaching plan with NO workout ID,
        // plan ID, workout type or target. A watch START that reached the service directly
        // (phone pocketed) then saved the run as an unlinked "free" run — the plan workout
        // never completed (Damion's orientation, 2026-10-06). The caller builds this workout's
        // RunSetupConfig into RunConfigHolder first; adopt it when it is for this workout.
        if (runConfig?.workoutId != workoutId) {
            RunConfigHolder.getConfig()?.takeIf { it.workoutId == workoutId }?.let { runConfig = it }
        }

        // Use the pre-generated coaching brief if available
        val preRunBrief = activeSessionCoachingPlan?.preRunBrief
        val sessionType = runConfig?.activityType?.name?.lowercase() ?: "run"

        garminWatchManager.sendPreparedRun(
            distanceKm       = distanceKm,
            runType          = "training",
            workoutType      = workoutType,
            workoutIntensity = workoutIntensity,
            workoutDesc      = preRunBrief ?: "Coached ${workoutType.replace("_", " ")} session",
            targetPace       = targetPace,
            intervalCount    = intervalCount,
            intervalDistKm   = intervalDistKm,
            intervalDurSecs  = intervalDurSecs,
            plannedWorkoutId = workoutId,
            sessionType      = sessionType
        )
        samsungWatchManager.sendPreparedRun(
            distanceKm       = distanceKm,
            runType          = "training",
            workoutType      = workoutType,
            workoutIntensity = workoutIntensity,
            workoutDesc      = preRunBrief ?: "Coached ${workoutType.replace("_", " ")} session",
            targetPace       = targetPace,
            intervalCount    = intervalCount,
            intervalDistKm   = intervalDistKm,
            intervalDurSecs  = intervalDurSecs,
            plannedWorkoutId = workoutId,
            sessionType      = sessionType
        )

        _watchSendState.value = live.airuncoach.airuncoach.ui.components.WatchSendState.SENT
        Log.d("RunSessionViewModel", "prepareRunOnWatchWithCoaching sent: workout=$workoutId type=$workoutType sessionType=$sessionType, coachingReady=${activeSessionCoachingPlan != null}")
        // Pre-start service in standby so it can handle the watch "start" command from background
        prepareServiceForWatch()
    }

    /** The active dynamic coaching plan, set when prepareRunOnWatchWithCoaching() succeeds. */
    var activeSessionCoachingPlan: live.airuncoach.airuncoach.network.model.DynamicSessionCoachingPlan? = null
        private set

    val runSession = RunTrackingService.currentRunSession
    
    // Observe pending syncs for UI display
    val pendingSyncCount = syncQueue.observePendingSyncCount().stateIn(
        viewModelScope, 
        SharingStarted.Lazily, 
        0
    )

    private val speechRecognizerHelper = SpeechRecognizerHelper(context)
    private val textToSpeechHelper = TextToSpeechHelper(context)
    private val audioPlayerHelper = AudioPlayerHelper(context)

    // ── Wake word detection ("hey coach") ────────────────────────────────────
    private val wakeWordDetector = WakeWordDetector(context) {
        // Fires on main thread when "hey coach" is detected
        android.os.Handler(android.os.Looper.getMainLooper()).post {
            onWakeWordDetected()
        }
    }
    /** True while the user-preference "voice activation" is enabled */
    private var voiceActivationEnabled: Boolean = true

    /**
     * Tracks the currently-active speech-result collector coroutine.
     * Cancelled before each new [startListening] call so only ONE collector
     * is ever alive — prevents duplicate [sendMessageToCoach] calls when
     * the user talks to coach multiple times during a single run.
     */
    private var speechListenJob: kotlinx.coroutines.Job? = null

    /**
     * Pre-warmed "Hey, how can I help?" audio bytes from AWS Polly (using user's coach voice).
     * Generated once when wake word detection starts so there's zero network
     * latency when the wake word fires — we just play the cached bytes instantly.
     * Falls back to device TTS if the API call fails.
     */
    private var yesAudioBytes: ByteArray? = null
    private var yesAudioFormat: String = "mp3"

    /** Expose wake word detector state to the UI */
    val wakeWordState: StateFlow<WakeWordDetector.State> = wakeWordDetector.state

    // This instance's watch-command handler, kept so onCleared() can unregister it. Declared
    // before the init block below so it isn't reset to null after init assigns it.
    private var registeredWatchCommandHandler: ((String) -> Unit)? = null

    /**
     * Marks this instance as the one behind the visible run screen. Several instances can be
     * alive at once (WorkoutDetailScreen's stays on the back stack under RunSessionScreen's),
     * and run-wide reactions like the watch talk-to-coach tap must happen exactly once.
     */
    fun claimRunScreen() {
        runScreenOwner = java.lang.ref.WeakReference(this)
    }

    private fun isRunScreenOwner(): Boolean {
        val owner = runScreenOwner?.get()
        return owner == null || owner === this
    }

    // Observe watch-initiated talk-to-coach requests
    init {
        viewModelScope.launch {
            RunTrackingService.watchTalkToCoachRequest.collect { requested ->
                if (requested && isRunScreenOwner() && RunTrackingService.consumeWatchTalkToCoachRequest()) {
                    Log.d("RunSessionViewModel", "⌚ Watch tap → triggering talk-to-coach")
                    onWakeWordDetected() // reuses the same flow as the phone wake word
                }
            }
        }

        // ── Watch command handler ─────────────────────────────────────────────
        // The DI singleton watch managers are alive as soon as the ViewModel is created
        // (i.e. the user has opened the Run screen). If the user presses START on the watch
        // *before* tapping Start on the phone, the RunTrackingService doesn't exist yet — so
        // this handler bridges the gap. Shared body assigned to both managers (Garmin and
        // Samsung/Wear OS) since the handling is identical regardless of watch brand.
        val watchCommandHandler: (String) -> Unit = { action ->
            Log.d("RunSessionViewModel", "⌚ Watch command received in ViewModel: $action")
            when (action) {
                "start" -> {
                    Log.d("RunSessionViewModel", "⌚ Watch START → calling startRun() from ViewModel")
                    startRun()
                }
                "pause" -> {
                    Log.d("RunSessionViewModel", "⌚ Watch PAUSE")
                    val intent = android.content.Intent(context, RunTrackingService::class.java).apply {
                        this.action = RunTrackingService.ACTION_PAUSE_TRACKING
                    }
                    try { context.startService(intent) } catch (e: Exception) {
                        Log.w("RunSessionViewModel", "pause intent failed: ${e.message}")
                    }
                }
                "resume" -> {
                    Log.d("RunSessionViewModel", "⌚ Watch RESUME")
                    val intent = android.content.Intent(context, RunTrackingService::class.java).apply {
                        this.action = RunTrackingService.ACTION_RESUME_TRACKING
                    }
                    try { context.startService(intent) } catch (e: Exception) {
                        Log.w("RunSessionViewModel", "resume intent failed: ${e.message}")
                    }
                }
                "stop" -> {
                    Log.d("RunSessionViewModel", "⌚ Watch STOP")
                    val intent = android.content.Intent(context, RunTrackingService::class.java).apply {
                        this.action = RunTrackingService.ACTION_STOP_TRACKING
                    }
                    try { context.startService(intent) } catch (e: Exception) {
                        Log.w("RunSessionViewModel", "stop intent failed: ${e.message}")
                    }
                }
                "watchReady" -> {
                    Log.d("RunSessionViewModel", "⌚ Watch ready — pushing auth token")
                    viewModelScope.launch {
                        val token = sessionManager.getAuthToken()
                        val name = user?.name ?: ""
                        if (token != null) {
                            garminWatchManager.sendAuth(token, name)
                            samsungWatchManager.sendAuth(token, name)
                        }
                    }
                }
                "sessionReady" -> {
                    Log.d("RunSessionViewModel", "⌚ Watch session ready (GPS locked)")
                }
                "talkToCoach" -> {
                    // Intentionally NOT handled here. When the service is running it routes
                    // talkToCoach through triggerWatchTalkToCoach() → watchTalkToCoachRequest
                    // StateFlow → the collector below. Handling it here too would cause a
                    // double "hello" because both this handler and the service's handler can
                    // fire for the same message.
                    Log.d("RunSessionViewModel", "⌚ talkToCoach in ViewModel handler — ignored (service path handles it)")
                }
            }
        }
        garminWatchManager.onWatchCommand = watchCommandHandler
        samsungWatchManager.onWatchCommand = watchCommandHandler
        registeredWatchCommandHandler = watchCommandHandler
    }
    private val weatherRepository = WeatherRepository(context)
    // SessionCoachingHelper retained for future logCoachingEvent usage (currently unused after legacy path retirement)

    private val sharedPrefs = context.getSharedPreferences("user_prefs", Context.MODE_PRIVATE)
    private val gson = Gson()
    private var user: User? = null
    private var runConfig: RunSetupConfig? = null
    private var isBriefingAudioPlaying = false // Guard against duplicate audio playback
    // The briefing actually spoken on the prepare screen. coachText can't be used for this: it's
    // cleared when the briefing finishes, so whether the service heard about it depended on
    // tapping Start mid-briefing — and when it didn't, the service spoke its own opening line too.
    private var spokenBriefingText: String? = null
    // Debounce guard: ignore duplicate talk-to-coach triggers within 3 seconds.
    // Protects against the watch + service both firing onWakeWordDetected() for one tap.
    private var lastWakeWordTriggerMs: Long = 0L
    private val WAKE_WORD_DEBOUNCE_MS = 3_000L
    // sessionInstructions removed — legacy path retired in favour of activeSessionCoachingPlan only

    // ── Interval Training State ──────────────────────────────────────────────
    // Tracks the current interval phase (work vs recovery) and position within it
    private var intervalDataLoaded = false

    init {
        loadUser()
        loadAiCoachPreference()
        viewModelScope.launch {
            runSession.collect { session ->
                session?.let {
                    // Update interval tracking if this is an interval workout
                    val updatedIntervalPhase = if (_runState.value.isIntervalWorkout) {
                        updateIntervalTracking(session)
                    } else null

                    // Detect when the service transitions the session to inactive (isActive→false).
                    // This happens when the watch sends "stop" and stopTracking() finalises the session.
                    // In that case the service handler calls stopTracking() directly without going through
                    // the ViewModel's stopRun() — so isStopping is never set via the normal path.
                    // Setting it here ensures the RunSessionScreen navigation guard fires correctly.
                    val wasRunning = _runState.value.isRunning
                    val sessionJustEnded = wasRunning && !session.isActive

                    val updatedState = _runState.value.copy(
                        time = session.getFormattedDuration(),
                        distance = String.format("%.2f", session.getDistanceInKm()),
                        pace = session.averagePace ?: "0:00",
                        currentPace = session.currentPace ?: "0:00",
                        cadence = session.cadence.toString(),
                        heartRate = session.heartRate.toString(),
                        intervalPhase = updatedIntervalPhase ?: _runState.value.intervalPhase,
                        isRunning = session.isActive && !_runState.value.isPaused,
                        // Automatically set isStopping when the service ends the session
                        // (covers watch-initiated stop where ViewModel.stopRun() is not called)
                        isStopping = if (sessionJustEnded) true else _runState.value.isStopping
                    )

                    _runState.update { updatedState }
                }
            }
        }
        
        // Listen for upload completion
        viewModelScope.launch {
            RunTrackingService.uploadComplete.collect { backendRunId ->
                // RunTrackingService.uploadComplete is a companion-object StateFlow (process-wide,
                // not scoped to this ViewModel instance) that holds the LAST completed run's ID
                // until the next run's startTracking() resets it to null. A fresh RunSessionViewModel
                // starts collecting immediately on construction — often during the watch-standby wait,
                // well before the watch is even started — and StateFlow replays its current value to
                // every new collector. Previously this branch only ever SET backendRunId on a non-null
                // emission and never mirrored a null one, so a leftover ID from a PREVIOUS (possibly
                // since-deleted, or never-successfully-uploaded) run could get written into this run's
                // state and then just sit there — surviving prepareRun()'s state reset if that reset
                // happened to run first — until isRunning/isPaused/isStopping flipped true for the
                // *actual* new run, at which point RunSessionScreen's navigation LaunchedEffect fired
                // on the stale ID and jumped straight to that old run's summary. If the old run's fetch
                // then failed (deleted, or a local-only ID that never made it to the server) with no
                // local fallback available yet (real GPS distance hadn't accumulated seconds into the
                // new run), that rendered as RunSummaryScreen's generic "Error" / "Go Back" screen —
                // reported 2026-09 — Nino: "Error/Go back" ~50-80m into a watch-started walk, forced
                // back to the pre-run setup screen with the watch-prepare option no longer available.
                // Mirroring null here means startTracking()'s reset (which always runs before
                // isTracking/_isServiceRunning flip true for the new run) reliably clears this state
                // too, closing the race instead of leaving a stale ID to potentially outlive it.
                _runState.update { state -> state.copy(backendRunId = backendRunId) }
                if (backendRunId != null) {
                    Log.d("RunSessionViewModel", "Upload complete with backend ID: $backendRunId")
                    // Keep isStopping = true so the navigation guard knows this is from the CURRENT run
                    // isStopping will be cleared after navigation happens
                }
            }
        }

        // Listen for coaching text updates from the service (for on-screen display)
        viewModelScope.launch {
            RunTrackingService.latestCoachingText.collect { text ->
                if (text != null) {
                    _runState.update { it.copy(latestCoachMessage = text) }
                } else if (_runState.value.isRunning) {
                    // Clear coaching text when audio finishes (but only during run)
                    _runState.update { it.copy(latestCoachMessage = "") }
                }
            }
        }
    }

    private fun loadUser() {
        val userJson = sharedPrefs.getString("user", null)
        if (userJson != null) {
            user = gson.fromJson(userJson, User::class.java)
        }
    }
    
    private fun loadAiCoachPreference() {
        val isEnabled = sharedPrefs.getBoolean("ai_coach_enabled", true)
        _runState.update { it.copy(isCoachEnabled = isEnabled) }
        Log.d("RunSessionViewModel", "AI Coach ${if (isEnabled) "enabled" else "disabled (navigation only)"}")
        
        /*
         * AI Coach Toggle Behavior:
         * - ENABLED: Full AI coaching (pre-run briefing, realtime insights, generic coaching, navigation)
         * - DISABLED with Route: Navigation instructions only, no coaching insights
         * - DISABLED without Route: No AI prompts at all
         */
    }

    fun getHealthConnectPermissionsContract(): ActivityResultContract<Set<String>, Set<String>> {
        return healthConnectRepository.getPermissionsRequestContract()
    }

    fun fetchWellnessData() {
        viewModelScope.launch {
            val wellness = healthConnectRepository.getWellnessContext()
            _runState.update { it.copy(wellnessContext = wellness) }
        }
    }

    private var isPrepareRunInProgress = false // Guard against multiple prepareRun calls
    private var isSetupCancelled = false       // Flag to prevent state updates after cancel

    fun prepareRun() {
        // Prevent multiple simultaneous calls
        if (isPrepareRunInProgress) {
            Log.d("RunSessionViewModel", "prepareRun already in progress, skipping duplicate call")
            return
        }
        
        // Prevent prepareRun if already cancelled
        if (runConfig == null || isSetupCancelled) {
            Log.d("RunSessionViewModel", "prepareRun called but run setup was cancelled - aborting")
            return
        }
        
        spokenBriefingText = null

        // Fully reset run state to prevent stale data from previous run showing
        // This resets all metrics to zeros and clears navigation/stopping flags
        _runState.value = RunState(
            isCoachEnabled = _runState.value.isCoachEnabled,
            isMuted = _runState.value.isMuted
        )
        
        isPrepareRunInProgress = true

        // user_activity log: "Prepared run with/without route"
        run {
            val route = runConfig?.route
            val withRoute = route != null && route.distance > 0
            live.airuncoach.airuncoach.data.UserActivityReporter.report(
                apiService,
                if (withRoute) live.airuncoach.airuncoach.data.UserActivityReporter.PREPARED_RUN_WITH_ROUTE
                else live.airuncoach.airuncoach.data.UserActivityReporter.PREPARED_RUN_WITHOUT_ROUTE,
                mapOf(
                    "sessionType" to (runConfig?.activityType?.name?.lowercase() ?: "run"),
                    "distanceKm" to (route?.distance ?: runConfig?.targetDistance?.toDouble()),
                    "aiCoach" to _runState.value.isCoachEnabled
                )
            )
        }

        // ── Live Tracking: send observer invites immediately ──────────────────
        // Invites go out as soon as the user taps "Prepare Run", before the
        // briefing plays. This gives observers time to open the app and join
        // before the run actually starts.
        _liveTrackingError.value = null
        runConfig?.let { config ->
            if (config.liveTrackingEnabled && config.liveTrackingObservers.isNotEmpty()) {
                Log.d("RunSessionViewModel", "Live tracking enabled — sending invites to ${config.liveTrackingObservers.size} observer(s)")
                sendObserverInvites(config.liveTrackingObservers)
            }
        }

        viewModelScope.launch {
            // Check if setup was cancelled before proceeding
            if (isSetupCancelled) {
                Log.d("RunSessionViewModel", "prepareRun coroutine: setup was cancelled, aborting")
                isPrepareRunInProgress = false
                return@launch
            }
            
            // Skip AI coaching if disabled
            if (!_runState.value.isCoachEnabled) {
                val sessionVerb = if (runConfig?.activityType?.name.equals("walk", ignoreCase = true)) "Walk" else "Run"
                _runState.update {
                    it.copy(coachText = "Ready to $sessionVerb! Tap Start when you're ready.")
                }
                isPrepareRunInProgress = false
                return@launch
            }

            try {
                _runState.update { it.copy(
                    coachText = "Getting your personalized briefing...",
                    isLoadingBriefing = true
                )}
                
                // Add timeout to prevent hanging
                withTimeout(30000) { // 30 second timeout (audio endpoint generates LLM text + OpenAI TTS)
                    
                    // Legacy session-instructions fetch has been retired.
                    // The rich dynamic coaching plan (prepare-coaching) is the ONLY
                    // pre-run coaching source. It is generated when the user opens the
                    // workout detail screen via generateCoachingForWorkout(), stored in
                    // activeSessionCoachingPlan, and passed to RunTrackingService below.
                    
                    // Get route data from runConfig if available
                    val route = runConfig?.route
                    // Explicitly determine hasRoute - must be false if no route
                    val hasRoute = route != null && route.distance > 0
                    val distance = route?.distance ?: runConfig?.targetDistance?.toDouble()
                    val elevationGain = route?.elevationGain?.toInt() ?: 0
                    val elevationLoss = route?.elevationLoss?.toInt() ?: 0
                    // Use steepest climb as the general "max gradient" figure for the pre-run brief —
                    // a reasonable proxy since PreRunBriefingRequest.maxGradientDegrees is a single
                    // overall value, not a separate incline/decline pair.
                    val maxGradientDegrees = route?.maxInclineDegrees ?: 0.0
                    val difficulty = if (hasRoute) {
                        route?.difficulty?.name?.lowercase() ?: "moderate"
                    } else {
                        "unknown"
                    }
                    
                    // Get first turn instruction if available
                    val firstTurnInstruction = route?.turnInstructions?.firstOrNull()?.instruction
                    
                    // Get start location from route waypoints, fallback to current GPS
                    var startLat = route?.waypoints?.firstOrNull()?.latitude
                    var startLng = route?.waypoints?.firstOrNull()?.longitude
                    if (startLat == null || startLng == null) {
                        val currentLocation = weatherRepository.getCurrentLocation()
                        startLat = currentLocation?.latitude
                        startLng = currentLocation?.longitude
                    }
                    val startLocation = StartLocation(startLat ?: 0.0, startLng ?: 0.0)
                    
                    // Calculate target time in seconds if set
                    val targetTimeSeconds = if (runConfig?.hasTargetTime == true) {
                        runConfig?.getTotalTargetSeconds()
                    } else null
                    val targetPace = if (targetTimeSeconds != null && distance != null && distance > 0) {
                        val paceSeconds = (targetTimeSeconds / distance).toInt()
                        val minutes = paceSeconds / 60
                        val seconds = paceSeconds % 60
                        String.format(Locale.getDefault(), "%d:%02d", minutes, seconds)
                    } else null
                    
                    Log.d("RunSessionViewModel", "Preparing briefing: distance=${distance ?: "not set"} km, elevation=$elevationGain m, maxGradient=$maxGradientDegrees°")
                    
                    val weather = weatherRepository.getCurrentWeather()
                    val weatherPayload = weather?.let {
                        WeatherPayload(
                            temp = it.temperature.toInt(),
                            condition = it.description,
                            windSpeed = it.windSpeed.toInt(),
                            timestamp = System.currentTimeMillis(),
                            userTimezoneId = java.util.TimeZone.getDefault().id
                        )
                    }
                    val wellnessPayload = _runState.value.wellnessContext?.let {
                        WellnessPayload(
                            sleepHours = it.sleepHours,
                            sleepQuality = it.sleepQuality,
                            sleepScore = it.sleepScore,
                            bodyBattery = it.bodyBattery,
                            stressLevel = it.stressLevel,
                            stressQualifier = it.stressQualifier,
                            hrvStatus = it.hrvStatus,
                            hrvFeedback = it.hrvFeedback,
                            restingHeartRate = it.restingHeartRate,
                            readinessScore = it.readinessScore,
                            readinessRecommendation = it.readinessRecommendation
                        )
                    }

                    val request = PreRunBriefingRequest(
                        startLocation = startLocation,
                        distance = distance,
                        elevationGain = elevationGain,
                        elevationLoss = elevationLoss,
                        maxGradientDegrees = maxGradientDegrees,
                        difficulty = difficulty,
                        hasRoute = hasRoute,
                        activityType = runConfig?.activityType?.name?.lowercase() ?: "run",
                        targetTime = targetTimeSeconds,
                        targetPace = targetPace,
                        firstTurnInstruction = firstTurnInstruction,
                        weather = weatherPayload,
                        wellness = wellnessPayload,
                        coachName = user?.coachName,
                        coachGender = user?.coachGender,
                        coachAccent = user?.coachAccent,
                        coachTone = user?.coachTone,
                        // Training plan context
                        trainingPlanId = runConfig?.trainingPlanId,
                        planGoalType = runConfig?.planGoalType,
                        planWeekNumber = runConfig?.planWeekNumber,
                        planTotalWeeks = runConfig?.planTotalWeeks,
                        // A setup-screen session (intervals, tempo…) has no plan workout: send its
                        // type and reps so the brief leads with the session, not a distance.
                        workoutType = runConfig?.workoutType ?: runConfig?.chosenWorkoutType,
                        workoutIntensity = runConfig?.workoutIntensity,
                        workoutDescription = runConfig?.workoutDescription ?: runConfig?.let { cfg ->
                            val type = live.airuncoach.airuncoach.domain.model.SessionTypes.byKey(cfg.chosenWorkoutType)
                            listOfNotNull(type?.label, cfg.manualStructure?.takeIf { it.isValid() }?.summary())
                                .joinToString(": ").ifEmpty { null }
                        }
                    )
                    
                    // Use the correct endpoint based on activity type (run vs. walk)
                    val isWalk = runConfig?.activityType == PhysicalActivityType.WALK
                    val briefing = if (isWalk) {
                        apiService.getPreWalkBriefing(request)
                    } else {
                        apiService.getPreRunBriefing(request)
                    }
                    
                    // Debug: Log what we received from the API
                    Log.d("RunSessionViewModel", "Pre-${if (isWalk) "walk" else "run"} briefing response - audio: ${briefing.audio?.take(50)}, format: ${briefing.format}, briefing: ${briefing.briefing?.take(100)}")
                    
                    // Build full display text from structured AI response.
                    // activityType="walk" is sent in the request so the API generates walk-specific
                    // text and Polly audio — no client-side text replacement needed.
                    val displayText = briefing.getFullBriefingText(isWalk = isWalk)
                    val speechText = briefing.getSpeechText(isWalk = isWalk)

                    // ── Coaching plan pre-run brief (primary audio for coached sessions) ──
                    // When an AI coaching plan is active, its preRunBrief is the most valuable
                    // briefing to speak — it contains exact HR targets, phase structure, training
                    // week context, and session-specific coaching. Play it from the pre-cached
                    // Polly audio file (generated when the coaching plan was loaded).
                    // The old briefing text is still shown in the UI for weather/route context.
                    val coachingPlanBrief = activeSessionCoachingPlan?.preRunBrief?.trim()?.takeIf { it.isNotBlank() }
                    val workoutIdForBrief = coachingGeneratedForWorkoutId

                    if (coachingPlanBrief != null && workoutIdForBrief != null) {
                        // Use coaching plan preRunBrief as the spoken audio — it's more specific
                        val cachedAudioFile = File(context.cacheDir, "coaching_audio/$workoutIdForBrief/${textMd5(coachingPlanBrief)}.mp3")
                        val briefAudio: String? = if (cachedAudioFile.exists()) {
                            Base64.encodeToString(cachedAudioFile.readBytes(), Base64.NO_WRAP)
                        } else null

                        // Display coaching plan brief in UI (richer/more specific than old briefing)
                        _runState.update { it.copy(
                            coachText = coachingPlanBrief,
                            latestCoachMessage = coachingPlanBrief,
                            briefingResponse = briefing,   // keep for data access (weather etc.)
                            isLoadingBriefing = false
                        )}

                        if (!isBriefingAudioPlaying && !_runState.value.isMuted) {
                            isBriefingAudioPlaying = true
                            spokenBriefingText = coachingPlanBrief
                            CoachingAudioQueue.enqueue(
                                context = context,
                                base64Audio = briefAudio,
                                format = if (briefAudio != null) "mp3" else null,
                                fallbackText = coachingPlanBrief,  // real-time Polly or Android TTS
                                accent = user?.coachAccent,
                                gender = user?.coachGender,
                                onComplete = {
                                    isBriefingAudioPlaying = false
                                    _runState.update { it.copy(coachText = "", latestCoachMessage = null) }
                                }
                            )
                            Log.d("RunSessionViewModel",
                                "Playing coaching plan preRunBrief (${if (briefAudio != null) "pre-cached Polly" else "real-time/TTS"}): " +
                                coachingPlanBrief.take(80))
                        }
                    } else {
                        // No coaching plan brief — fall back to the old generic briefing
                        _runState.update { it.copy(
                            coachText = displayText,
                            latestCoachMessage = displayText,
                            briefingResponse = briefing,
                            isLoadingBriefing = false
                        )}

                        if (!isBriefingAudioPlaying && !_runState.value.isMuted) {
                            isBriefingAudioPlaying = true
                            spokenBriefingText = speechText
                            CoachingAudioQueue.enqueue(
                                context = context,
                                base64Audio = briefing.audio,
                                format = briefing.format,
                                fallbackText = speechText,
                                accent = user?.coachAccent,
                                gender = user?.coachGender,
                                onComplete = {
                                    isBriefingAudioPlaying = false
                                    _runState.update { it.copy(coachText = "", latestCoachMessage = null) }
                                }
                            )
                        } else if (_runState.value.isMuted) {
                            Log.d("RunSessionViewModel", "Audio muted - skipping playback")
                        }
                    }
                    
                    // Reset the flag to allow re-triggering if needed
                    isPrepareRunInProgress = false
                } // End of withTimeout
            } catch (e: TimeoutCancellationException) {
                Log.w("RunSessionViewModel", "Pre-run briefing timed out")
                isBriefingAudioPlaying = false
                isPrepareRunInProgress = false
                // Only update UI if the run was not cancelled
                if (!isSetupCancelled) {
                    val sv = if (runConfig?.activityType?.name.equals("walk", ignoreCase = true)) "Walk" else "Run"
                    _runState.update { 
                        it.copy(
                            coachText = "Ready to $sv! Tap Start when you're ready.",
                            isLoadingBriefing = false
                        )
                    }
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                // Screen was popped or ViewModel was cleared - don't log as error
                Log.d("RunSessionViewModel", "Pre-run briefing was cancelled (screen navigation)")
                isBriefingAudioPlaying = false
                isPrepareRunInProgress = false
                // Don't update UI state - screen is already gone
                throw e  // Re-throw to propagate cancellation
            } catch (e: Exception) {
                Log.e("RunSessionViewModel", "Failed to get pre-run briefing: ${e.message}", e)
                isBriefingAudioPlaying = false
                isPrepareRunInProgress = false
                // Only update UI if the run was not cancelled
                if (!isSetupCancelled && runConfig != null) {
                    val sv = if (runConfig?.activityType?.name.equals("walk", ignoreCase = true)) "Walk" else "Run"
                    _runState.update { 
                        it.copy(
                            coachText = "Ready to $sv! Tap Start when you're ready.",
                            isLoadingBriefing = false
                        )
                    }
                }
            }
        }
    }

    /**
     * The runner's open plan session today, for the "count it / leave it open" prompt. Returns
     * null on any failure or after 4 s — the run must never be blocked by this check.
     */
    suspend fun fetchOpenPlanSessionToday(): live.airuncoach.airuncoach.network.model.OpenPlanSessionTodayResponse? =
        try {
            kotlinx.coroutines.withTimeoutOrNull(4_000L) {
                apiService.getOpenPlanSessionToday(java.time.LocalDate.now().toString())
            }
        } catch (e: Exception) {
            Log.w("RunSessionViewModel", "Open plan session check failed (non-fatal): ${e.message}")
            null
        }

    /**
     * Suggested paces for a configured rep session (Confirm session screen). Null on any failure
     * or after 6 s — the screen then offers effort-only coaching and manual paces.
     */
    suspend fun suggestSessionPaces(typeKey: String?, s: ManualSessionStructure): live.airuncoach.airuncoach.network.model.SuggestedPacesResponse? =
        try {
            kotlinx.coroutines.withTimeoutOrNull(6_000L) {
                apiService.suggestSessionPaces(
                    live.airuncoach.airuncoach.network.model.SuggestPacesRequest(
                        sessionType = typeKey ?: "intervals", reps = s.reps,
                        workSeconds = s.workSeconds, workMeters = s.workMeters,
                        restSeconds = s.restSeconds, restMeters = s.restMeters,
                        warmupMinutes = s.warmupMinutes, cooldownMinutes = s.cooldownMinutes,
                    )
                )
            }
        } catch (e: Exception) {
            Log.w("RunSessionViewModel", "Pace suggestion failed (non-fatal): ${e.message}")
            null
        }

    private val sessionPacePrefs by lazy { context.getSharedPreferences("confirmed_session_paces", Context.MODE_PRIVATE) }

    /** The paces the runner last confirmed for this rep shape: [workMin, workMax, easyMin, easyMax] (0 = none). */
    fun rememberedSessionPaces(key: String): IntArray? =
        sessionPacePrefs.getString(key, null)?.split(",")?.mapNotNull { it.toIntOrNull() }
            ?.takeIf { it.size == 4 }?.toIntArray()

    fun forgetSessionPaces(key: String) {
        sessionPacePrefs.edit().remove(key).apply()
    }

    fun rememberSessionPaces(key: String, s: ManualSessionStructure) {
        sessionPacePrefs.edit().putString(key, listOf(
            s.workPaceMinSec ?: 0, s.workPaceMaxSec ?: 0, s.easyPaceMinSec ?: 0, s.easyPaceMaxSec ?: 0,
        ).joinToString(",")).apply()
    }

    /**
     * Setup-screen session type + plan-session choice for the service. The chosen type only
     * applies to a run with no plan workout — a plan / one-off session carries its own type.
     */
    private fun putSessionTypeExtras(intent: Intent, cfg: RunSetupConfig) {
        if (cfg.workoutId == null) {
            cfg.chosenWorkoutType?.let { intent.putExtra(RunTrackingService.EXTRA_CHOSEN_WORKOUT_TYPE, it) }
        }
        cfg.planSessionChoice?.let { intent.putExtra(RunTrackingService.EXTRA_PLAN_SESSION_CHOICE, it) }
    }

    /** "Configure session" reps → a local coaching plan the phase engine runs (free runs only). */
    private fun selfConfiguredPlanFor(cfg: RunSetupConfig): live.airuncoach.airuncoach.network.model.DynamicSessionCoachingPlan? {
        if (cfg.workoutId != null) return null
        val structure = cfg.manualStructure?.takeIf { it.isValid() } ?: return null
        val type = SessionTypes.byKey(cfg.chosenWorkoutType)?.takeIf { it.kind == SessionKind.REPS } ?: return null
        if (user == null) loadUser()
        val maxHr = user?.age?.toInt()?.takeIf { it in 14..90 }?.let { HeartRateZones.getMaxHeartRate(it) }
        return SelfConfiguredSessionPlan.build(type, structure, maxHr)
    }

    /**
     * The setup screen's Group Run switch: creates a real group run now, at prepare, so each friend
     * gets the group-run invite (push, in-app notification, Group Runs entry) before the run starts.
     * It used to only send a live-run push once the organiser's run had started, and nothing was
     * saved (Daniel + Wayne, 2026-12-12). Returns null if it couldn't be created.
     */
    suspend fun createGroupRunFromSetup(participantIds: List<String>, distanceKm: Float?, isWalk: Boolean): String? {
        if (participantIds.isEmpty()) return null
        return try {
            val res = apiService.createGroupRunNow(
                live.airuncoach.airuncoach.network.model.GroupRunNowRequest(
                    participantIds = participantIds,
                    distanceKm = distanceKm,
                    activityType = if (isWalk) "walk" else "run",
                )
            )
            Log.d("RunSessionViewModel", "Group run ${res.id} ready (reused=${res.reused}, invited=${res.invited?.size ?: 0})")
            live.airuncoach.airuncoach.util.SetupGroupRunHolder.set(res.id, participantIds)
            setGroupRunId(res.id)
            res.id
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.e("RunSessionViewModel", "Couldn't create group run: ${e.message}")
            null
        }
    }

    fun setRunConfig(config: RunSetupConfig) {
        // Reset the cancelled flag when setting a new config - allows a new run attempt
        isSetupCancelled = false
        runConfig = config
        // The workout screen's ViewModel loaded this workout's coaching plan; this instance didn't.
        if (activeSessionCoachingPlan == null) {
            RunConfigHolder.coachingPlanFor(config.workoutId)?.let { plan ->
                activeSessionCoachingPlan = plan
                coachingGeneratedForWorkoutId = config.workoutId
                _coachingGenerationState.value = CoachingGenerationState.READY
                Log.d("RunSessionViewModel", "Adopted coaching plan for ${config.workoutId} from the workout screen (strategy=${plan.cueingStrategy}, triggers=${plan.triggers.size})")
            }
        }
        // A group run created on the setup screen (another ViewModel instance) — link this run to it.
        if (config.isGroupRun && groupRunId == null) {
            live.airuncoach.airuncoach.util.SetupGroupRunHolder.idFor(config.groupRunParticipants)?.let { setGroupRunId(it) }
        }
        // The setup screen's AI Coach switch decides this session. The run screen used the saved
        // dashboard preference instead (default on), so "off" on setup still got a briefing and
        // full coaching (Daniel 2026-12-01, route run).
        _runState.update { it.copy(isCoachEnabled = config.aiCoachEnabled) }

        val isWalk = config.activityType.name.equals("walk", ignoreCase = true)
        val sessionWord = if (isWalk) "walk" else "run"

        // Push the activity type to the watch as soon as it's known — NOT only via the
        // explicit "Prepare Run on Watch" flow (sendPreparedRun). A user who configures a
        // walk here but then presses the watch's own physical START button (without ever
        // tapping "send to watch") would otherwise get a watch-recorded Garmin Connect
        // activity still misclassified as a Run, since the watch creates its native
        // ActivityRecording session synchronously on that button press. See
        // GarminWatchManager.sendSessionType() for the full explanation.
        garminWatchManager.sendSessionType(sessionWord)
        samsungWatchManager.sendSessionType(sessionWord)

        // Only update coachText if we don't already have an AI briefing loaded.
        // "AI briefing" means something was set by prepareRun() — anything other than the
        // default "GPS locked…" placeholder or a simple readiness prompt.
        val currentText = _runState.value.coachText
        val isPlaceholderText = currentText.isEmpty() ||
            currentText.contains("Start Run", ignoreCase = true) ||
            currentText.contains("Start Walk", ignoreCase = true) ||
            currentText.contains("GPS locked", ignoreCase = true) ||
            currentText.contains("Ready to run", ignoreCase = true)

        if (isPlaceholderText) {
            val newText = when {
                config.hasTargetTime -> {
                    val targetTimeStr = config.getFormattedTargetTime()
                    val distStr = config.targetDistance?.let { "${it} km" } ?: "your workout"
                    "Target: $distStr in $targetTimeStr. Ready to start!"
                }
                config.targetDistance != null -> {
                    "Target: ${config.targetDistance} km. Ready to start!"
                }
                else -> {
                    val workoutLabel = config.workoutType?.replace("_", " ") ?: sessionWord
                    "GPS locked! Tap 'Start ${sessionWord.replaceFirstChar { it.uppercase() }}' when you're ready to ${workoutLabel}."
                }
            }
            _runState.update { it.copy(coachText = newText) }
        }

        // Initialize interval tracking if this is an interval workout
        if (config.isIntervalWorkout && config.intervalCount != null) {
            initializeIntervalTracking(config)
        }
    }

    /**
     * Initialize interval tracking for interval/repeat workouts.
     * Sets up the initial interval phase and prepares coaching event tracking.
     */
    private fun initializeIntervalTracking(config: RunSetupConfig) {
        if (!config.isIntervalWorkout || config.intervalCount == null) return

        intervalDataLoaded = true
        
        // Initialize with first interval's work phase
        val initialPhase = IntervalPhase(
            currentInterval = 1,
            isWorkPhase = true,
            targetPace = config.intervalTargetPace,
            targetHeartRateMin = config.intervalHeartRateMin,
            targetHeartRateMax = config.intervalHeartRateMax,
            phaseDurationTarget = config.intervalDistanceKm
        )
        
        _runState.update { it.copy(
            isIntervalWorkout = true,
            intervalPhase = initialPhase
        )}

        Log.d("RunSessionViewModel", "Initialized interval tracking: ${config.intervalCount}x ${config.intervalDistanceKm}km")
    }

    /**
     * Update interval tracking based on current run session distance.
     * Detects transitions between work and recovery phases, and triggers coaching events.
     */
    private fun updateIntervalTracking(session: RunSession): IntervalPhase? {
        val config = runConfig ?: return null
        if (!config.isIntervalWorkout || config.intervalCount == null) return null
        
        // Distance-based intervals only (simpler implementation)
        val intervalDistanceKm = config.intervalDistanceKm ?: return null
        val restDistanceKm = config.restDistanceKm ?: (intervalDistanceKm * 0.5f)  // Default: rest = 50% of interval
        
        val currentDistanceKm = session.getDistanceInKm()
        val cycleDistanceKm = intervalDistanceKm + restDistanceKm
        
        // Position within the current cycle (work + rest)
        val positionInCycleKm = currentDistanceKm % cycleDistanceKm
        val isWorkPhase = positionInCycleKm < intervalDistanceKm
        
        // Which interval are we on? (1-indexed)
        val cyclesCompleted = (currentDistanceKm / cycleDistanceKm).toInt()
        val currentInterval = cyclesCompleted + 1
        
        // Distance into current phase
        val distanceInPhaseKm = if (isWorkPhase) {
            positionInCycleKm
        } else {
            positionInCycleKm - intervalDistanceKm
        }
        
        // Determine target paces and HR zones
        val targetPace = if (isWorkPhase) config.intervalTargetPace else config.restTargetPace
        val hrMin = if (isWorkPhase) config.intervalHeartRateMin else null
        val hrMax = if (isWorkPhase) config.intervalHeartRateMax else config.restHeartRateMax
        
        // Trigger coaching events at phase boundaries
        if (isWorkPhase && distanceInPhaseKm < 0.05f) {
            triggerIntervalCoachingEvent(currentInterval, true, "start")
        } else if (!isWorkPhase && distanceInPhaseKm < 0.05f) {
            triggerIntervalCoachingEvent(currentInterval, false, "recovery_start")
        }
        
        return IntervalPhase(
            currentInterval = minOf(currentInterval, config.intervalCount ?: 1),
            isWorkPhase = isWorkPhase,
            distanceInCurrentPhase = String.format("%.2f", distanceInPhaseKm),
            timeInCurrentPhase = "00:00",  // Can be populated if time data is available
            phaseDurationTarget = if (isWorkPhase) intervalDistanceKm else restDistanceKm,
            targetPace = targetPace,
            targetHeartRateMin = hrMin,
            targetHeartRateMax = hrMax
        )
    }

    /**
     * Trigger coaching message for interval event (start, recovery start, etc.)
     */
    private fun triggerIntervalCoachingEvent(
        intervalNumber: Int,
        isWorkPhase: Boolean,
        eventType: String
    ) {
        viewModelScope.launch {
            try {
                val session = runSession.value ?: return@launch
                val config = runConfig ?: return@launch
                val currentRunState = _runState.value
                
                // Build interval coaching request
                val coachingRequest = IntervalCoachingRequest(
                    runId = currentRunState.backendRunId ?: "local",
                    currentInterval = intervalNumber,
                    totalIntervals = config.intervalCount ?: 1,
                    isWorkPhase = isWorkPhase,
                    currentPace = currentRunState.currentPace,
                    targetPace = if (isWorkPhase) config.intervalTargetPace else config.restTargetPace,
                    distanceInPhase = session.getDistanceInKm(),
                    phaseDurationTarget = if (isWorkPhase) config.intervalDistanceKm?.toDouble() else config.restDistanceKm?.toDouble(),
                    heartRate = currentRunState.heartRate.toIntOrNull(),
                    targetHRMin = if (isWorkPhase) config.intervalHeartRateMin else null,
                    targetHRMax = if (isWorkPhase) config.intervalHeartRateMax else config.restHeartRateMax,
                    cadence = currentRunState.cadence.toIntOrNull(),
                    fatigueLevel = determineFatigueLevel(currentRunState),
                    trainingPlanId = config.trainingPlanId,
                    workoutType = config.workoutType,
                    elevationGain = null,
                    wellnessContext = currentRunState.wellnessContext?.let {
                        WellnessPayload(
                            sleepHours = null,
                            sleepQuality = it.sleepQuality,
                            sleepScore = it.sleepScore,
                            bodyBattery = it.bodyBattery,
                            stressLevel = it.stressLevel,
                            stressQualifier = it.stressQualifier,
                            hrvStatus = it.hrvStatus,
                            hrvFeedback = it.hrvFeedback,
                            restingHeartRate = it.restingHeartRate,
                            readinessScore = it.readinessScore,
                            readinessRecommendation = it.readinessRecommendation
                        )
                    },
                    userId = sessionManager.getUserId(),
                    activityType = config.activityType?.name?.lowercase()
                )

                // Call the API
                val response = apiService.getIntervalCoaching(coachingRequest)
                
                // Update UI with coaching message
                _runState.update { state ->
                    state.copy(
                        latestCoachMessage = response.message,
                        coachText = response.message
                    )
                }
                
                // Play audio if available
                if (response.audioUrl != null && !_runState.value.isMuted) {
                    audioPlayerHelper.playAudio(response.audioUrl)
                }
                
                Log.d("RunSessionViewModel", "Interval $intervalNumber ($eventType): ${response.message}")
                
            } catch (e: Exception) {
                Log.e("RunSessionViewModel", "Error triggering interval coaching", e)
            }
        }
    }
    
    /**
     * Determine fatigue level based on current pace vs target
     */
    private fun determineFatigueLevel(runState: RunState): String {
        // Parse pace strings (mm:ss/km) and compare
        val currentPaceSeconds = runState.currentPace.split(":").let {
            if (it.size >= 2) (it[0].toIntOrNull() ?: 0) * 60 + (it[1].toIntOrNull() ?: 0) else 0
        }
        val targetPaceSeconds = runState.pace.split(":").let {
            if (it.size >= 2) (it[0].toIntOrNull() ?: 0) * 60 + (it[1].toIntOrNull() ?: 0) else 0
        }
        
        return when {
            currentPaceSeconds > (targetPaceSeconds * 1.15) -> "high"  // >15% slower
            currentPaceSeconds > (targetPaceSeconds * 1.05) -> "moderate"  // 5-15% slower
            else -> "fresh"
        }
    }

    /**
     * Start a simulated 5km run for testing all AI coaching features.
     * Triggers the real coaching pipeline with fake GPS/HR/cadence data.
     * Only available in debug builds.
     */
    fun startSimulatedRun() {
        // Let the pre-run briefing continue playing
        _runState.update { it.copy(isRunning = true) }

        try {
            val intent = Intent(context, RunTrackingService::class.java).apply {
                action = RunTrackingService.ACTION_START_SIMULATION
                putExtra(RunTrackingService.EXTRA_TARGET_DISTANCE, 5.0) // 5 km (not meters!)
                putExtra(RunTrackingService.EXTRA_TARGET_TIME, 22 * 60 * 1000L) // 22 min
            }
            context.startForegroundService(intent)
        } catch (e: Exception) {
            Log.e("RunSessionViewModel", "Failed to start simulation", e)
        }
    }

    /**
     * Start a simulated navigation run using the ACTUAL generated route.
     * If a route is loaded (from Map My Run), uses its polyline and turn instructions.
     * Falls back to a Belfast test route if no route is configured.
     *
     * The simulation:
     * - Follows the route polyline points sequentially
     * - Triggers all navigation TTS (upcoming turns, reached waypoints, missed waypoint skip)
     * - Shows the runner moving on the map in real time
     */
    fun startNavigationSimulatedRun() {
        _runState.update { it.copy(isRunning = true) }

        try {
            val route = runConfig?.route
            val distance = route?.distance ?: 3.0
            
            // Pass route data to the service via NavigationRouteHolder
            if (route != null && route.polyline.isNotEmpty()) {
                NavigationRouteHolder.set(route.polyline, route.turnInstructions)
                Log.d("RunSessionViewModel", "Nav simulation using ACTUAL route: ${route.name}, " +
                        "${route.turnInstructions.size} instructions, ${distance}km")
            } else {
                Log.d("RunSessionViewModel", "Nav simulation: no route configured, using Belfast test route")
            }
            
            val intent = Intent(context, RunTrackingService::class.java).apply {
                action = RunTrackingService.ACTION_START_NAV_SIMULATION
                putExtra(RunTrackingService.EXTRA_TARGET_DISTANCE, distance)
                putExtra(RunTrackingService.EXTRA_HAS_ROUTE, true)
                // Pass polyline so the service can build the simulator from it
                if (route != null && route.polyline.isNotEmpty()) {
                    putExtra("EXTRA_ROUTE_POLYLINE", route.polyline)
                }
            }
            context.startForegroundService(intent)
            Log.d("RunSessionViewModel", "Started navigation simulation")
        } catch (e: Exception) {
            Log.e("RunSessionViewModel", "Failed to start navigation simulation", e)
        }
    }

    /**
     * Checks whether the device's Location Services are actually turned on — NOT the same
     * as the ACCESS_FINE_LOCATION runtime permission, which only says the app is allowed to
     * ask for location, not that the OS-level Location toggle is on. A user can have granted
     * "Precise" location to this app while Location itself is switched off system-wide (e.g.
     * toggled off in Quick Settings), and requestLocationUpdates() will accept that request
     * and simply never deliver a single callback — no exception, no error, for the entire run.
     *
     * Confirmed real-world case (2026-09-05, Wayne, phone-only 5K parkrun): timer ran the
     * full ~23 minutes, zero GPS updates the whole time (so zero distance/pace-dependent
     * coaching), and the final save failed with "distance must be > 0, got 0" — despite Wayne
     * having granted Precise location and having no battery-saver mode active. There was
     * previously NO check anywhere in the app for this — startTracking() only checks the
     * permission, never whether Location is actually enabled.
     *
     * Checked at TWO points, not just once: right before [prepareRun] starts (so a user who
     * disabled Location gets the system prompt immediately, with the whole run-setup window
     * left to fix it — not just seconds before the actual start, e.g. at a race start line)
     * and again right before the run actually starts (the hard gate — catches Location being
     * turned back off in between, e.g. minutes later, which is exactly the gap that let Wayne's
     * run through undetected the first time).
     *
     * Returns [LocationEnabledResult.Enabled] immediately if Location is already on.
     * Returns [LocationEnabledResult.NeedsResolution] with the system's built-in "Turn on
     * Location" resolution (from Play Services' SettingsClient) when it's off and fixable with
     * a one-tap dialog. On any non-resolvable failure (e.g. no Google Play Services), returns
     * Enabled as a fallback — matching the app's existing behavior of not blocking a run on
     * anything outside this specific fixable case.
     */
    suspend fun checkLocationEnabled(): LocationEnabledResult {
        val locationRequest = com.google.android.gms.location.LocationRequest.Builder(
            com.google.android.gms.location.Priority.PRIORITY_HIGH_ACCURACY, 10_000L
        ).build()
        val settingsRequest = com.google.android.gms.location.LocationSettingsRequest.Builder()
            .addLocationRequest(locationRequest)
            .build()
        return try {
            com.google.android.gms.location.LocationServices.getSettingsClient(context)
                .checkLocationSettings(settingsRequest)
                .await()
            LocationEnabledResult.Enabled
        } catch (e: com.google.android.gms.common.api.ResolvableApiException) {
            try {
                LocationEnabledResult.NeedsResolution(
                    androidx.activity.result.IntentSenderRequest.Builder(e.resolution).build()
                )
            } catch (buildError: Exception) {
                Log.w("RunSessionViewModel", "Failed to build location resolution request: ${buildError.message}")
                LocationEnabledResult.Enabled
            }
        } catch (e: Exception) {
            Log.w("RunSessionViewModel", "Location settings check failed non-resolvably (non-fatal): ${e.message}")
            LocationEnabledResult.Enabled
        }
    }

    sealed class LocationEnabledResult {
        object Enabled : LocationEnabledResult()
        data class NeedsResolution(val intentSenderRequest: androidx.activity.result.IntentSenderRequest) : LocationEnabledResult()
    }

    fun startRun() {
        // ── Battery optimisation exemption ────────────────────────────────────────
        // If the app is NOT exempt from Android's battery optimiser, power saver mode
        // will throttle GPS updates and cause inaccurate pace/distance tracking.
        // Requesting the exemption prompts the user once with the system dialog;
        // subsequent runs are silent because the OS remembers the choice.
        // isIgnoringBatteryOptimizations() is available API 23+; minSdk >= 23.
        // NOTE: REQUEST_IGNORE_BATTERY_OPTIMIZATIONS is permitted for fitness tracking apps
        // under Google Play policy (core functionality — continuous background GPS during runs).
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        if (pm != null && !pm.isIgnoringBatteryOptimizations(context.packageName)) {
            Log.w("RunSessionViewModel", "⚠️ App is NOT battery-optimisation exempt — requesting exemption before run")
            try {
                val exemptIntent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                    data = "package:${context.packageName}".toUri()
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(exemptIntent)
            } catch (e: Exception) {
                Log.w("RunSessionViewModel", "Could not open battery optimisation dialog (non-fatal): ${e.message}")
            }
        }
        // ─────────────────────────────────────────────────────────────────────────

        // Clear the standby flag and the cached prepared-run — run is now live
        isServicePreparedForWatch = false
        garminWatchManager.clearPendingPreparedRun()
        samsungWatchManager.clearPendingPreparedRun()
        // Reset route recognition state for this new run
        _knownRouteMatch.value = null
        routeIntelligenceContext = null
        RunTrackingService.routeIntelligenceContext = null

        // Only clear coach state if no briefing audio is currently playing
        // This allows the pre-run briefing to finish naturally if still playing
        // But prevents any new coaching triggers when starting the run
        if (!isBriefingAudioPlaying) {
            isPrepareRunInProgress = false
            _runState.update { it.copy(
                coachText = "",
                latestCoachMessage = ""
            )}
        }
        
        try {
            // Pass route navigation data to the service via static holder
            // (Intent extras can't reliably carry large lists)
            runConfig?.route?.let { route ->
                NavigationRouteHolder.set(route.polyline, route.turnInstructions)
                Log.d("RunSessionViewModel", "Set navigation data: ${route.turnInstructions.size} turn instructions")
            }
            
            AppAnalytics.logEvent(
                context, AppAnalytics.Event.RUN_STARTED,
                AppAnalytics.Param.SESSION_TYPE to (runConfig?.activityType?.name?.lowercase() ?: "run"),
            )
            // Debug builds: `debug_replay_path` in user_prefs replays a recorded run instead of GPS.
            val replayPath = if (live.airuncoach.airuncoach.BuildConfig.DEBUG)
                context.getSharedPreferences("user_prefs", Context.MODE_PRIVATE).getString("debug_replay_path", null)?.takeIf { it.isNotBlank() }
            else null
            val intent = Intent(context, RunTrackingService::class.java).apply {
                action = if (replayPath != null) RunTrackingService.ACTION_START_REPLAY else RunTrackingService.ACTION_START_TRACKING
                replayPath?.let { putExtra(RunTrackingService.EXTRA_REPLAY_PATH, it) }
                // Pass target distance and time to service if configured
                runConfig?.let {
                    // Pass activity type (run vs. walk) so in-session coaching uses correct terminology
                    putExtra(RunTrackingService.EXTRA_SESSION_TYPE, it.activityType.name.lowercase())
                    it.targetDistance?.let { dist -> putExtra(RunTrackingService.EXTRA_TARGET_DISTANCE, dist.toDouble()) }
                    // Calculate target time in milliseconds if set
                    if (it.hasTargetTime) {
                        val targetTimeMs = (it.targetHours * 3600000L) + (it.targetMinutes * 60000L) + (it.targetSeconds * 1000L)
                        putExtra(RunTrackingService.EXTRA_TARGET_TIME, targetTimeMs)
                    }
                    putExtra(RunTrackingService.EXTRA_HAS_ROUTE, it.route != null)
                    // The phone start never sent this, so the service always coached.
                    putExtra(RunTrackingService.EXTRA_AI_COACH_ENABLED, _runState.value.isCoachEnabled)
                    // Coaching programme context
                    it.trainingPlanId?.let { id -> putExtra(RunTrackingService.EXTRA_TRAINING_PLAN_ID, id) }
                    it.workoutId?.let { id -> putExtra(RunTrackingService.EXTRA_WORKOUT_ID, id) }
                    it.workoutType?.let { t -> putExtra(RunTrackingService.EXTRA_WORKOUT_TYPE, t) }
                    it.workoutIntensity?.let { i -> putExtra(RunTrackingService.EXTRA_WORKOUT_INTENSITY, i) }
                    it.workoutDescription?.let { d -> putExtra(RunTrackingService.EXTRA_WORKOUT_DESCRIPTION, d) }
                    it.planGoalType?.let { g -> putExtra(RunTrackingService.EXTRA_PLAN_GOAL_TYPE, g) }
                    it.planWeekNumber?.let { w -> putExtra(RunTrackingService.EXTRA_PLAN_WEEK_NUMBER, w) }
                    it.planTotalWeeks?.let { total -> putExtra(RunTrackingService.EXTRA_PLAN_TOTAL_WEEKS, total) }
                    putSessionTypeExtras(this, it)
                }
                // Pass group run context if present
                groupRunId?.let { grId -> putExtra(RunTrackingService.EXTRA_GROUP_RUN_ID, grId) }
                // Legacy session-instructions JSON is no longer passed — retired in favour of
                // the rich dynamic coaching plan (prepare-coaching) only.
                // Pass rich dynamic coaching plan (prepare-coaching) — enables reactive trigger evaluation
                (activeSessionCoachingPlan ?: runConfig?.let { selfConfiguredPlanFor(it) })?.let { plan ->
                    try {
                        val planJson = gson.toJson(plan)
                        putExtra(RunTrackingService.EXTRA_DYNAMIC_COACHING_PLAN_JSON, planJson)
                        Log.d("RunSessionViewModel", "Passed dynamic coaching plan to service (strategy=${plan.cueingStrategy}, triggers=${plan.triggers.size})")
                    } catch (e: Exception) {
                        Log.w("RunSessionViewModel", "Failed to serialize dynamic coaching plan: ${e.message}")
                    }
                }
                // The briefing spoken before Start is the run's opening line: the service records it
                // and doesn't speak a second one of its own.
                spokenBriefingText?.takeIf { it.isNotBlank() }?.let { briefingText ->
                    putExtra(RunTrackingService.EXTRA_PRE_RUN_BRIEFING, briefingText)
                    Log.d("RunSessionViewModel", "Passed pre-run briefing to service: ${briefingText.take(80)}...")
                }
                spokenBriefingText = null
            }
            
            // If the service is already running in standby (pre-started for watch), just send
            // ACTION_START_TRACKING via startService(). The service is already a foreground
            // service, so startService() always works even from background — no need for
            // startForegroundService() and no risk of ForegroundServiceStartNotAllowedException.
            if (isServicePreparedForWatch) {
                Log.d("RunSessionViewModel", "⌚ Service already in standby — using startService() to trigger ACTION_START_TRACKING")
                context.startService(intent)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
            
            _runState.update { it.copy(isRunning = true, isPaused = false) }
            Log.d("RunSessionViewModel", "Run tracking service started")
            
            // Send group run invites when the run actually starts (needs to be live)
            runConfig?.let { config ->
                // Only when no group run could be created at setup: the real group run already
                // invited everyone, and this older live-run push would be a second, confusing one.
                if (config.isGroupRun && config.groupRunParticipants.isNotEmpty() && groupRunId == null) {
                    sendGroupRunInvites(config.groupRunParticipants)
                }
            }

            // Mark the live session as started so observer screens transition from the
            // waiting state to the live run map.  Also hand the session ID to
            // RunTrackingService so it can push GPS/metrics updates during the run.
            val liveId = _liveSessionId.value
            if (!liveId.isNullOrBlank()) {
                RunTrackingService.activeLiveSessionId = liveId
                viewModelScope.launch {
                    try {
                        apiService.syncLiveSession(
                            SyncLiveSessionRequest(
                                sessionId = liveId,
                                hasStarted = true
                            )
                        )
                        Log.d("RunSessionViewModel", "✅ Live session marked as started: $liveId")
                    } catch (e: Exception) {
                        Log.w("RunSessionViewModel", "Failed to mark live session as started: ${e.message}")
                    }
                }
            }

            // Note: live tracking observer invites are sent in prepareRun() so observers
            // get notified before the run starts and can join the observer view early.
        } catch (e: Exception) {
            Log.e("RunSessionViewModel", "Failed to start run tracking service", e)
            _runState.update { it.copy(
                coachText = "Failed to start run. Please try again."
            )}
        }
    }

    private fun sendObserverInvites(observers: List<String>) {
        viewModelScope.launch {
            try {
                // Step 1: Create the live tracking session on the server first.
                // This generates the session ID that all invite calls require.
                val runnerName = sessionManager.getUserName() ?: "Runner"

                Log.d("RunSessionViewModel", "Creating live session for observer invites (runner: $runnerName)")
                val createResponse = apiService.createLiveSession(
                    body = CreateLiveSessionRequest(runnerName = runnerName)
                )
                if (!createResponse.success || createResponse.id.isBlank()) {
                    Log.e("RunSessionViewModel", "Failed to create live session: ${createResponse.error}")
                    _liveTrackingError.value = LIVE_TRACKING_SETUP_FAILED
                    return@launch
                }
                val sessionId = createResponse.id
                _liveSessionId.value = sessionId // Store so the run screen can show observer count
                // Hand the ID to the service NOW, not only in startRun(): a "Prepare for Watch"
                // run never goes through startRun() — the watch's "start" reaches the service's
                // own onWatchCommand → startTracking() — so without this the session was never
                // armed and observers stayed on "Waiting for X to start" for the whole run. Safe
                // to set early: the service only syncs while isTracking, and startTracking()
                // is what flips hasStarted=true.
                RunTrackingService.activeLiveSessionId = sessionId
                Log.d("RunSessionViewModel", "✅ Live session created: $sessionId")

                // Start polling observer count now that the session exists
                startObserverCountPolling()

                // Step 2: Send invites to each observer using the new session ID.
                var failedInvites = 0
                observers.forEach { observer ->
                    try {
                        if (observer.contains("@")) {
                            // Email address (registered or unregistered)
                            val response = apiService.inviteObserver(
                                sessionId = sessionId,
                                body = InviteObserverRequest(email = observer)
                            )
                            if (response.success) {
                                Log.d("RunSessionViewModel", "✅ Observer email invite sent: $observer")
                            } else {
                                Log.w("RunSessionViewModel", "Observer email invite failed: ${response.error}")
                                failedInvites++
                            }
                        } else {
                            // User ID (registered friend)
                            val response = apiService.inviteObserver(
                                sessionId = sessionId,
                                body = InviteObserverRequest(friendId = observer)
                            )
                            if (response.success) {
                                Log.d("RunSessionViewModel", "✅ Observer friend invite sent: $observer (push: ${response.pushSent})")
                            } else {
                                Log.w("RunSessionViewModel", "Observer friend invite failed: ${response.error}")
                                failedInvites++
                            }
                        }
                    } catch (e: Exception) {
                        Log.e("RunSessionViewModel", "Failed to invite observer $observer: ${e.message}", e)
                        failedInvites++
                        // Continue with other invites even if one fails
                    }
                }

                if (failedInvites > 0) {
                    _liveTrackingError.value = if (failedInvites == observers.size) {
                        "Couldn't send your observer invites. Check your connection and try again."
                    } else {
                        "$failedInvites of ${observers.size} observer invites couldn't be sent."
                    }
                }
                Log.d("RunSessionViewModel", "✅ All observer invites processed for session $sessionId ($failedInvites failed)")
            } catch (e: Exception) {
                // Retrofit throws HttpException on a non-2xx from POST /api/live-sessions, so a
                // server 500 lands here rather than in the !success branch above.
                Log.e("RunSessionViewModel", "Error sending observer invites: ${e.message}", e)
                if (_liveSessionId.value == null) _liveTrackingError.value = LIVE_TRACKING_SETUP_FAILED
            }
        }
    }
    
    /**
     * Get the current running session ID.
     * Polls the /api/users/{userId}/live-session endpoint to retrieve the active session.
     */
    private suspend fun getCurrentRunningSessionId(): String? {
        return try {
            val userId = SessionManager(context).getUserId() ?: return null
            val session = apiService.getUserLiveSession(userId)
            session?.id
        } catch (e: Exception) {
            Log.w("RunSessionViewModel", "Failed to get live session ID: ${e.message}")
            null
        }
    }

    private fun sendGroupRunInvites(participantIds: List<String>) {
        viewModelScope.launch {
            // Wait a brief moment for the live session to be created and synced
            delay(500)
            
            try {
                // Get the current live session ID from the active session
                val sessionId = getCurrentRunningSessionId()
                if (sessionId.isNullOrBlank()) {
                    Log.w("RunSessionViewModel", "No active session ID available for group run invites")
                    return@launch
                }
                
                Log.d("RunSessionViewModel", "Sending group run invites for session: $sessionId")
                
                participantIds.forEach { participantId ->
                    try {
                        val response = apiService.inviteGroupRunParticipant(
                            sessionId = sessionId,
                            body = InviteParticipantRequest(participantId = participantId)
                        )
                        if (response.success) {
                            Log.d("RunSessionViewModel", "✅ Group run invite sent to participant: $participantId (push: ${response.pushSent})")
                        } else {
                            Log.w("RunSessionViewModel", "Group run invite failed: ${response.error}")
                        }
                    } catch (e: Exception) {
                        Log.e("RunSessionViewModel", "Failed to invite participant $participantId: ${e.message}", e)
                        // Continue with other invites even if one fails
                    }
                }
                
                Log.d("RunSessionViewModel", "✅ All group run invites processed")
            } catch (e: Exception) {
                Log.e("RunSessionViewModel", "Error sending group run invites: ${e.message}", e)
            }
        }
    }

    fun pauseRun() {
        val intent = Intent(context, RunTrackingService::class.java).apply {
            action = RunTrackingService.ACTION_PAUSE_TRACKING
        }
        context.startService(intent)
        _runState.update { it.copy(isRunning = false, isPaused = true) }
    }

    fun resumeRun() {
        val intent = Intent(context, RunTrackingService::class.java).apply {
            action = RunTrackingService.ACTION_RESUME_TRACKING
        }
        context.startService(intent)
        _runState.update { it.copy(isRunning = true, isPaused = false) }
    }

    // Set by "Discard" on the Stop dialog of a session that never covered any distance. The run is
    // still stopped and saved the normal way (watch, companion and live sessions all end as usual)
    // and then deleted once the server has it — a separate no-save stop path would have to repeat
    // all of that.
    private var discardAfterSave = false

    fun stopAndDiscardRun() {
        discardAfterSave = true
        stopRun()
    }

    /**
     * Called with the saved run's id when the stop completes. Returns false when nothing is to be
     * discarded. Otherwise deletes the run and calls [onDone] with whether it worked; on failure
     * the Run Summary still offers Discard.
     */
    fun discardSavedRunIfRequested(runId: String, onDone: (Boolean) -> Unit): Boolean {
        if (!discardAfterSave) return false
        discardAfterSave = false
        viewModelScope.launch {
            val deleted = try {
                apiService.deleteRun(runId)
                true
            } catch (e: retrofit2.HttpException) {
                e.code() == 404
            } catch (e: Exception) {
                Log.w("RunSessionViewModel", "Discard of run $runId failed: ${e.message}")
                false
            }
            if (deleted) {
                sharedPrefs.getString("user_id", null)?.let { runRepository.invalidateRunsForUser(it) }
                Log.d("RunSessionViewModel", "Discarded no-distance run $runId")
            }
            onDone(deleted)
        }
        return true
    }

    fun stopRun() {
        val intent = Intent(context, RunTrackingService::class.java).apply {
            action = RunTrackingService.ACTION_STOP_TRACKING
        }
        context.startService(intent)
        _runState.update { it.copy(isRunning = false, isPaused = false, isStopping = true) }
        stopObserverCountPolling()
        _liveSessionId.value = null // Clear so panel hides on summary screen
        _liveTrackingError.value = null
    }

    // ── Wake word ─────────────────────────────────────────────────────────────

    /**
     * Called by [WakeWordDetector] when "hey coach" is heard.
     *
     * Plays the pre-warmed Polly "Yes?" audio (cached at run start) so there's
     * zero network latency. Falls back to device TTS if audio wasn't pre-warmed.
     * After playback completes the query listening window opens.
     */
    private fun onWakeWordDetected() {
        // Debounce: reject duplicate triggers within 3 seconds (guards against ConnectIQ
        // delivering the same talkToCoach message to both the service and ViewModel handlers)
        val now = System.currentTimeMillis()
        if (now - lastWakeWordTriggerMs < WAKE_WORD_DEBOUNCE_MS) {
            Log.d("RunSessionViewModel", "🎤 Wake word debounced (${now - lastWakeWordTriggerMs}ms since last trigger)")
            return
        }
        lastWakeWordTriggerMs = now
        Log.d("RunSessionViewModel", "🎤 Wake word detected — opening query window")
        val cachedBytes = yesAudioBytes
        if (cachedBytes != null) {
            // Play pre-warmed Polly audio — instant, no network call
            Log.d("RunSessionViewModel", "Playing pre-warmed Polly 'Hey, how can I help?' audio")
            val base64 = android.util.Base64.encodeToString(cachedBytes, android.util.Base64.NO_WRAP)
            audioPlayerHelper.playAudio(base64, yesAudioFormat) {
                startListening(fromWakeWord = true)
            }
        } else {
            // Fallback to device TTS if pre-warm failed (offline, cold start, etc.)
            Log.w("RunSessionViewModel", "Polly 'Hey, how can I help?' not pre-warmed — falling back to device TTS")
            textToSpeechHelper.speak(
                "Hey, how can I help?",
                accent = user?.coachAccent,
                gender = user?.coachGender
            )
            startListening(fromWakeWord = true)
        }
    }

    /**
     * Pre-warm "Hey, how can I help?" audio from AWS Polly so it plays instantly when the
     * wake word or watch tap fires. Called once per run — the audio is cached for the duration.
     */
    private fun preWarmYesAudio() {
        viewModelScope.launch {
            try {
                val response = apiService.generateTts(
                    live.airuncoach.airuncoach.network.model.GenerateTtsRequest(
                        text = "Hey, how can I help?",
                        coachGender = user?.coachGender,
                        coachAccent = user?.coachAccent
                    )
                )
                val bytes = android.util.Base64.decode(response.audio, android.util.Base64.DEFAULT)
                yesAudioBytes = bytes
                yesAudioFormat = response.format
                Log.d("RunSessionViewModel", "✅ Pre-warmed Polly 'Hey, how can I help?' audio (${bytes.size} bytes)")
            } catch (e: Exception) {
                Log.w("RunSessionViewModel", "Could not pre-warm Polly audio: ${e.message} — device TTS will be used as fallback")
                yesAudioBytes = null
            }
        }
    }

    /** Start/stop wake word detection in sync with run active state. */
    fun startWakeWordDetection() {
        if (voiceActivationEnabled) {
            wakeWordDetector.startWatching()
            // Pre-warm "Hey, how can I help?" via Polly so playback is instant when wake word fires
            preWarmYesAudio()
            Log.d("RunSessionViewModel", "Wake word detection started")
        }
    }

    fun stopWakeWordDetection() {
        wakeWordDetector.stopWatching()
        yesAudioBytes = null  // Free the cached bytes
        Log.d("RunSessionViewModel", "Wake word detection stopped")
    }

    fun setVoiceActivationEnabled(enabled: Boolean) {
        voiceActivationEnabled = enabled
        if (!enabled) {
            wakeWordDetector.stopWatching()
        } else if (_runState.value.isRunning) {
            wakeWordDetector.startWatching()
        }
    }

    // ── Talk to Coach ─────────────────────────────────────────────────────────

    /**
     * Begin a talk-to-coach session (5-second silence timeout).
     * [fromWakeWord] = true means this was triggered by "hey coach" — the wake
     * detector is already paused and will be resumed after the exchange.
     */
    fun startListening(fromWakeWord: Boolean = false) {
        // Pause the wake word detector while we handle the full query
        if (!fromWakeWord) wakeWordDetector.pauseListening()

        speechRecognizerHelper.startListening()
        _runState.update { it.copy(coachText = "Listening...") }

        // Cancel any previous listener coroutine — prevents duplicate API calls
        // if the user invokes talk-to-coach multiple times during a run.
        speechListenJob?.cancel()
        speechListenJob = viewModelScope.launch {
            speechRecognizerHelper.speechState.collect { speechState ->
                when (speechState.status) {
                    SpeechStatus.LISTENING -> {
                        _runState.update { it.copy(coachText = "Listening...") }
                    }
                    SpeechStatus.IDLE -> {
                        if (speechState.text.isNotEmpty()) {
                            _runState.update { it.copy(coachText = "You said: ${speechState.text}") }
                            sendMessageToCoach(speechState.text, onComplete = {
                                wakeWordDetector.resumeListening()
                            })
                        }
                        speechListenJob?.cancel() // terminal state — stop collecting
                    }
                    SpeechStatus.TIMED_OUT -> {
                        Log.d("RunSessionViewModel", "Speech timeout — no query received")
                        _runState.update { it.copy(coachText = "") }
                        wakeWordDetector.resumeListening()
                        speechListenJob?.cancel() // terminal state — stop collecting
                    }
                    SpeechStatus.ERROR -> {
                        _runState.update {
                            it.copy(coachText = "Sorry, I couldn't hear you. Try again!")
                        }
                        viewModelScope.launch {
                            kotlinx.coroutines.delay(2000)
                            _runState.update { it.copy(coachText = "") }
                        }
                        wakeWordDetector.resumeListening()
                        speechListenJob?.cancel() // terminal state — stop collecting
                    }
                }
            }
        }
    }
    
    private fun sendMessageToCoach(message: String, onComplete: (() -> Unit)? = null) {
        viewModelScope.launch {
            try {
                _runState.update { it.copy(coachText = "Thinking...") }
                
                val request = TalkToCoachRequest(
                    message = message,
                    context = CoachingContext(
                        // ── Current Run Metrics ────────────────────────────────────────
                        distance = runSession.value?.getDistanceInKm(),
                        duration = (runSession.value?.duration?.div(1000))?.toInt(),
                        pace = runSession.value?.averagePace,
                        currentPace = runSession.value?.currentPace,
                        targetPace = null,  // Backend will infer from training plan if available
                        totalDistance = runSession.value?.getDistanceInKm(),
                        
                        // ── Heart Rate & Effort ────────────────────────────────────────
                        heartRate = runSession.value?.heartRate?.takeIf { it > 0 },
                        avgHeartRate = runSession.value?.heartRate?.takeIf { it > 0 },  // May be improved later
                        maxHeartRate = runSession.value?.let { rs ->
                            rs.heartRateData?.filter { it > 0 }?.maxOrNull()
                                ?: rs.routePoints.mapNotNull { it.heartRate }.filter { it > 0 }.maxOrNull()
                        },
                        minHeartRate = runSession.value?.let { rs ->
                            rs.minHeartRate?.takeIf { it > 0 }
                                ?: rs.heartRateData?.filter { it > 0 }?.minOrNull()
                                ?: rs.routePoints.mapNotNull { it.heartRate }.filter { it > 0 }.minOrNull()
                        },
                        
                        // ── Cadence & Running Dynamics ─────────────────────────────────
                        cadence = runSession.value?.cadence?.takeIf { it > 0 },
                        avgCadence = runSession.value?.cadence?.takeIf { it > 0 },
                        maxCadence = runSession.value?.maxCadence,
                        avgStrideLength = runSession.value?.avgStrideLength?.toDouble(),
                        avgGroundContactTime = runSession.value?.avgGroundContactTime,
                        avgVerticalOscillation = runSession.value?.avgVerticalOscillation,
                        
                        // ── Elevation & Terrain ────────────────────────────────────────
                        elevation = runSession.value?.totalElevationGain,
                        elevationChange = null,
                        elevationGain = runSession.value?.totalElevationGain,
                        elevationLoss = runSession.value?.totalElevationLoss,
                        avgGradient = runSession.value?.averageGradient,
                        maxGradient = runSession.value?.maxGradient,
                        currentGrade = null,
                        totalElevationGain = runSession.value?.totalElevationGain,
                        
                        // ── Time Tracking ────────────────────────────────────────────────
                        targetTime = RunConfigHolder.getConfig()?.takeIf { it.hasTargetTime }?.let {
                            ((it.targetHours * 3600L) + (it.targetMinutes * 60L) + it.targetSeconds) * 1000L
                        }?.takeIf { it > 0 },
                        elapsedTime = (runSession.value?.duration?.div(1000))?.toInt(),
                        // duration already excludes paused time (the service's timer stops on
                        // pause), so it IS the moving time unless the session tracked one itself.
                        movingTime = runSession.value?.let { rs -> (rs.movingTime ?: (rs.duration / 1000)).toInt() },
                        
                        // ── Environment & Weather ────────────────────────────────────────
                        weather = runSession.value?.weatherAtStart,
                        
                        // ── Run State & Phase ────────────────────────────────────────────
                        phase = runSession.value?.phase,
                        isStruggling = runSession.value?.isStruggling,
                        
                        // ── Training Context ──────────────────────────────────────────────
                        activityType = runSession.value?.sessionType
                            ?.trim()
                            ?.lowercase()
                            ?.takeIf { it == "walk" }
                            ?: "run",
                        workoutType = runSession.value?.workoutType,
                        workoutIntensity = runSession.value?.workoutIntensity,
                        
                        // ── Energy & Training Effect ──────────────────────────────────────
                        calories = runSession.value?.activeCalories,
                        aerobicTrainingEffect = runSession.value?.aerobicTrainingEffect,
                        anaerobicTrainingEffect = runSession.value?.anaerobicTrainingEffect,
                        trainingEffectLabel = runSession.value?.trainingEffectLabel,
                        recoveryTimeMinutes = runSession.value?.recoveryTimeMinutes,
                        vo2MaxEstimate = runSession.value?.vo2MaxEstimate,
                        
                        // ── Runner Profile ───────────────────────────────────────────────
                        runnerAge = user?.age?.toInt(),
                        runnerHeight = user?.height?.toInt(),
                        runnerWeight = user?.weight?.toInt(),
                        userFitnessLevel = user?.fitnessLevel,
                        coachName = user?.coachName,
                        coachTone = user?.coachTone,
                        coachGender = user?.coachGender,
                        coachAccent = user?.coachAccent,
                        
                        // ── Wellness (from Garmin) ───────────────────────────────────────
                        wellness = _runState.value.wellnessContext
                    )
                )
                
                val response = apiService.talkToCoach(request)
                
                // Update UI with response
                _runState.update { it.copy(
                    coachText = response.message,
                    latestCoachMessage = response.message
                )}
                
                // Play OpenAI TTS audio if available, otherwise fall back to Android TTS - with guard against duplicates
                if (!isBriefingAudioPlaying && !_runState.value.isMuted) {
                    isBriefingAudioPlaying = true
                    if (response.audio != null && response.format != null) {
                        audioPlayerHelper.playAudio(response.audio!!, response.format!!) {
                            isBriefingAudioPlaying = false
                            _runState.update { it.copy(coachText = "") }
                            onComplete?.invoke()
                        }
                    } else {
                        textToSpeechHelper.speak(response.message, accent = user?.coachAccent)
                        isBriefingAudioPlaying = false
                        _runState.update { it.copy(coachText = "") }
                        onComplete?.invoke()
                    }
                } else {
                    onComplete?.invoke()
                }
            } catch (e: Exception) {
                e.printStackTrace()
                _runState.update {
                    it.copy(coachText = "Sorry, I couldn't process that. Keep going!")
                }
                onComplete?.invoke()
            }
        }
    }

    fun toggleCoach() {
        _runState.update { it.copy(isCoachEnabled = !it.isCoachEnabled) }
        // Mid-run the switch has to reach the service, which does the coaching.
        if (RunTrackingService.isServiceRunning.value) {
            try {
                context.startService(Intent(context, RunTrackingService::class.java).apply {
                    action = RunTrackingService.ACTION_SET_AI_COACH
                    putExtra(RunTrackingService.EXTRA_AI_COACH_ENABLED, _runState.value.isCoachEnabled)
                })
            } catch (e: Exception) {
                Log.w("RunSessionViewModel", "Couldn't pass the coach switch to the service: ${e.message}")
            }
        }
    }

    /** The month's AI-coaching km are used up; what to show the runner before they start. */
    data class CoachingQuotaExhausted(val usedKm: Double, val limitKm: Double, val renewalDate: String?, val message: String?)

    /**
     * Pre-start check of the monthly AI-coaching km allowance. Returns null when coaching may
     * proceed — including on any error, because a failed lookup must never take the coach away.
     * The cap is enforced at session start only (server: requireCoachingQuota); usage is recorded
     * once at save, so a session that starts under the cap is never cut off mid-run.
     */
    suspend fun checkCoachingQuota(): CoachingQuotaExhausted? {
        return try {
            val r = apiService.checkCoachingQuota()
            if (r.isAvailable || r.isUnlimited == true || r.limit == null) null
            else CoachingQuotaExhausted(r.used ?: 0.0, r.limit, r.renewalDate, r.message)
        } catch (e: Exception) {
            Log.w("RunSessionViewModel", "Coaching quota check failed — allowing coach: ${e.message}")
            null
        }
    }

    /** Coach off for this session only; the saved "ai_coach_enabled" preference is untouched. */
    fun disableCoachForThisSession() {
        _runState.update { it.copy(isCoachEnabled = false) }
    }

    fun toggleMute() {
        _runState.update { it.copy(isMuted = !it.isMuted) }
    }

    /**
     * Cancel the run setup. Stops all AI audio, clears the coaching message,
     * resets state ready for a new run, and cancels any ongoing prepareRun operations.
     * Called when user taps Cancel before starting a run, or when auth validation fails.
     *
     * [cancelWatchStandby] = false keeps a Prepare-for-Watch standby alive — for the screen
     * being torn down only by an Activity configuration change (rotation), not by the user
     * leaving it.
     */
    fun cancelRunSetup(cancelWatchStandby: Boolean = true) {
        Log.d("RunSessionViewModel", "Cancelling run setup - stopping all audio and clearing pending operations")
        // Set flag FIRST to prevent any pending coroutines from updating UI
        isSetupCancelled = true
        // Stop all AI audio playback
        CoachingAudioQueue.stopAll()
        // Clear the coach message so UI hides the panel
        _runState.update { it.copy(latestCoachMessage = null, coachText = "") }
        // Reset briefing audio flag
        isBriefingAudioPlaying = false
        spokenBriefingText = null
        // Reset the prepare run flag to allow cleanup
        isPrepareRunInProgress = false
        // Clear any pending run configuration
        runConfig = null
        // Stop live observer polling if cancelled before run started
        stopObserverCountPolling()
        // A cancelled run must end the live session too, otherwise invited observers sit on
        // "Waiting for X to start" forever (the session was created at prepare time, before
        // the run ever began). RunTrackingService.stopTracking() handles the normal-stop case.
        _liveSessionId.value?.let { cancelledLiveId ->
            viewModelScope.launch {
                try {
                    apiService.syncLiveSession(SyncLiveSessionRequest(sessionId = cancelledLiveId, isActive = false))
                    Log.d("RunSessionViewModel", "Live session $cancelledLiveId ended for observers (run cancelled)")
                } catch (e: Exception) {
                    Log.w("RunSessionViewModel", "Failed to end cancelled live session (non-fatal): ${e.message}")
                }
            }
        }
        _liveSessionId.value = null
        _liveTrackingError.value = null
        RunTrackingService.activeLiveSessionId = null
        // If the service was pre-started in standby (ACTION_PREPARE_FOR_WATCH) and the run has
        // not yet begun, tell it to stop.  The service will ignore this if tracking is already
        // active (i.e. the user pressed START on the watch before tapping Cancel here).
        // Checks the service's own flag too: the setup screen's ViewModel instance is usually
        // the one that prepared, not this one, so isServicePreparedForWatch alone was false here
        // and the abandoned standby (with its target and coaching plan) outlived the back-out.
        if (cancelWatchStandby && (isServicePreparedForWatch || RunTrackingService.isInWatchStandby)) {
            try {
                val cancelIntent = Intent(context, RunTrackingService::class.java).apply {
                    action = RunTrackingService.ACTION_CANCEL_PREPARE_FOR_WATCH
                }
                context.startService(cancelIntent)
                Log.d("RunSessionViewModel", "⌚ Sent ACTION_CANCEL_PREPARE_FOR_WATCH to service")
            } catch (e: Exception) {
                Log.w("RunSessionViewModel", "Could not send cancel-prepare to service: $e")
            }
            isServicePreparedForWatch = false
        }
        if (cancelWatchStandby) {
            // Un-prepare the watch too (it goes back to its prepare-on-phone screen) — but
            // never while a run is live: this also runs when the run screen is disposed.
            if (RunTrackingService.currentRunSession.value?.isActive != true) {
                garminWatchManager.cancelPreparedRun()
                samsungWatchManager.cancelPreparedRun()
            }
            garminWatchManager.clearPendingPreparedRun()
            samsungWatchManager.clearPendingPreparedRun()
        }
    }

    /**
     * Validate the current auth token by calling a protected API endpoint.
     * Uses GET /api/users/{id} (which is known-good) rather than /api/users/me
     * which has a backend bug returning 404 for valid users.
     *
     * Throws an exception if the token is expired/invalid (401/403).
     */
    suspend fun validateAuthToken() {
        Log.d("RunSessionViewModel", "Validating auth token before run start...")
        val userId = sessionManager.getUserId()
        if (userId.isNullOrBlank()) {
            Log.e("RunSessionViewModel", "❌ No user ID in session — cannot validate token")
            throw IllegalStateException("No user ID in session")
        }
        try {
            apiService.getUser(userId)
            Log.d("RunSessionViewModel", "✅ Auth token validated successfully")
        } catch (e: Exception) {
            Log.e("RunSessionViewModel", "❌ Auth token validation failed: ${e.message}")
            throw e
        }
    }

    override fun onCleared() {
        super.onCleared()
        // Unregister our watch-command handler if it's still the live one. Left in place, watch
        // commands went to this dead instance (whose startRun() launches into a cancelled scope)
        // instead of the watch managers' no-listener path, which starts/stops the service itself.
        registeredWatchCommandHandler?.let { handler ->
            if (garminWatchManager.onWatchCommand === handler) garminWatchManager.onWatchCommand = null
            if (samsungWatchManager.onWatchCommand === handler) samsungWatchManager.onWatchCommand = null
        }
        if (runScreenOwner?.get() === this) runScreenOwner = null
        textToSpeechHelper.destroy()
        wakeWordDetector.stopWatching()
        speechRecognizerHelper.destroy()
    }

    companion object {
        @Volatile
        private var runScreenOwner: java.lang.ref.WeakReference<RunSessionViewModel>? = null
    }
}
