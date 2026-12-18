@file:OptIn(androidx.compose.animation.ExperimentalAnimationApi::class)

package live.airuncoach.airuncoach.ui.screens

import live.airuncoach.airuncoach.ui.components.WatchNeedsPhoneCaption
import android.Manifest
import android.content.pm.PackageManager
import android.util.Log
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.togetherWith
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.animateIntAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.with
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Scaffold
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.semantics.semantics
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Explore
import androidx.compose.material.icons.filled.ExploreOff
import androidx.compose.material.icons.filled.Lock
import androidx.compose.ui.draw.scale
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.Surface
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.hilt.navigation.compose.hiltViewModel
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.BitmapDescriptorFactory
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.PolyUtil
import com.google.maps.android.compose.CameraPositionState
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.Marker
import com.google.maps.android.compose.MarkerState
import com.google.maps.android.compose.Polyline
import com.google.maps.android.compose.rememberCameraPositionState
import com.google.maps.android.SphericalUtil

import live.airuncoach.airuncoach.R
import live.airuncoach.airuncoach.domain.model.RunSession
import live.airuncoach.airuncoach.domain.model.GroupRunParticipant
import live.airuncoach.airuncoach.network.model.PreRunBriefingResponse
import live.airuncoach.airuncoach.ui.theme.AppTextStyles
import live.airuncoach.airuncoach.ui.theme.Colors
import live.airuncoach.airuncoach.ui.theme.Spacing
import live.airuncoach.airuncoach.util.RunConfigHolder
import live.airuncoach.airuncoach.viewmodel.IntervalPhase
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.LinearProgressIndicator
import live.airuncoach.airuncoach.utils.WakeWordDetector
import live.airuncoach.airuncoach.viewmodel.RunSessionViewModel
import kotlin.math.PI
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * RunSessionScreenElite
 *
 * Modes:
 * 1) Route Mode (hasRoute = true)  -> keep similar (map + route UI)
 * 2) Garmin Elite+ (hasRoute = false, Garmin connected) -> Effort Core + adaptive insight layers
 * 3) Free Run Elite (hasRoute = false, no Garmin) -> performance dashboard (pace/elevation/cadence/score)
 *
 * NOTE:
 * - AI coach text clears automatically when your ViewModel sets latestCoachMessage=null after TTS playback completes.
 * - This screen already behaves correctly once you wire that helper callback.
 */

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RunSessionScreen(
    hasRoute: Boolean,
    onEndRun: (String) -> Unit,
    onCancel: () -> Unit = {},
    onUpgrade: () -> Unit = {},  // "Upgrade" from the coaching-allowance prompt
    groupRunId: String? = null,  // Optional group run context
    viewModel: RunSessionViewModel = hiltViewModel()
) {
    val context = LocalContext.current
    val runState by viewModel.runState.collectAsState()
    val runSession by viewModel.runSession.collectAsState()
    val pendingSyncCount by viewModel.pendingSyncCount.collectAsState()
    val knownRouteMatch by viewModel.knownRouteMatch.collectAsState()
    val wakeWordState by viewModel.wakeWordState.collectAsState()
    val liveSessionId by viewModel.liveSessionId.collectAsState()
    val liveObserverCount by viewModel.liveObserverCount.collectAsState()
    val liveTrackingError by viewModel.liveTrackingError.collectAsState()
    val isPowerSaverWarningVisible by viewModel.isPowerSaverWarningVisible.collectAsState()
    val connectedWatchIsSamsung by viewModel.connectedWatchIsSamsung.collectAsState()
    val garminWatchNotAnswering by viewModel.garminWatchNotAnswering.collectAsState()

    var showMap by remember { mutableStateOf(hasRoute) }
    var routePolyline by remember { mutableStateOf<String?>(null) }
    var showPauseConfirm by remember { mutableStateOf(false) }
    var showStopConfirm by remember { mutableStateOf(false) }
    // True when the session was opened from "Prepare for Watch" — run screen waits in standby
    var isWatchMode by remember { mutableStateOf(false) }
    // Derived from RunConfigHolder so ControlButtons can show "Start Walk" vs "Start Run"
    // IMPORTANT: This MUST be derived dynamically (not stored in remember) so it updates
    // when the config is set via setRunConfig(). The issue was that remember {} captured
    // the value once at composition, preventing updates when the user changed the session type.
    val sessionActivityType = RunConfigHolder.getConfig()?.activityType?.name?.lowercase() ?: "run"

    val isRunActive = runState.isRunning || runState.isPaused

    val isGarminConnected = remember(runSession) {
        false // wire later
    }

    // Pass group run ID to ViewModel if present
    // Group run made on the setup screen (Group Run switch): the ID arrives with the config.
    val groupRunIdFromSetup by viewModel.groupRunIdState.collectAsState()
    LaunchedEffect(groupRunId) {
        groupRunId?.let { viewModel.setGroupRunId(it) }
    }

    // Navigate to run summary when upload completes
    // isStopping = true means the run was stopped in THIS session (not stale from previous run)
    // isRunning/isPaused = true means the run is actively in progress
    LaunchedEffect(runState.backendRunId) {
        runState.backendRunId?.let { backendId ->
            if (runState.isRunning || runState.isPaused || runState.isStopping) {
                val discarding = viewModel.discardSavedRunIfRequested(backendId) { deleted ->
                    if (deleted) onCancel() else onEndRun(backendId)
                }
                if (!discarding) {
                    Log.d("RunSessionScreen", "Navigating to run summary: $backendId")
                    onEndRun(backendId)
                }
            } else {
                // Stale value from previous run - ignore
                Log.d("RunSessionScreen", "Ignoring stale backendRunId from previous run: $backendId")
            }
        }
    }

    BackHandler(enabled = isRunActive) {}

    val cameraPositionState = rememberCameraPositionState()
    val scope = rememberCoroutineScope()

    val audioPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
        onResult = { isGranted ->
            if (isGranted) viewModel.startListening()
        }
    )

    // Resolves the system's native "Turn on Location" dialog when Location Services are off.
    // See RunSessionViewModel.checkLocationEnabled() for why this check exists — the
    // ACCESS_FINE_LOCATION permission being granted (even as "Precise") says nothing about
    // whether the OS-level Location toggle is actually on, and starting a run with it off
    // previously tracked a normal timer for the whole run while silently getting zero GPS.
    // Checked at TWO points (see checkLocationEnabled's doc): once before prepareRun() so the
    // user gets this prompt as early as possible, with the whole setup window to fix it, and
    // again as a hard gate right before the run actually starts — catching Location being
    // switched off again in the gap between, however long that gap is.
    var coachingQuotaPrompt by remember { mutableStateOf<Pair<RunSessionViewModel.CoachingQuotaExhausted, kotlinx.coroutines.CompletableDeferred<CoachingQuotaChoice>>?>(null) }
    var pendingLocationResolution by remember { mutableStateOf<kotlinx.coroutines.CompletableDeferred<Boolean>?>(null) }
    val locationResolutionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartIntentSenderForResult(),
        onResult = { result ->
            pendingLocationResolution?.complete(result.resultCode == android.app.Activity.RESULT_OK)
            pendingLocationResolution = null
        }
    )

    // Suspends until Location is confirmed on (or the user declines the prompt, returning
    // false). Safe to call repeatedly — each call re-checks current status.
    suspend fun ensureLocationEnabled(): Boolean {
        return when (val result = viewModel.checkLocationEnabled()) {
            is RunSessionViewModel.LocationEnabledResult.Enabled -> true
            is RunSessionViewModel.LocationEnabledResult.NeedsResolution -> {
                val deferred = kotlinx.coroutines.CompletableDeferred<Boolean>()
                pendingLocationResolution = deferred
                locationResolutionLauncher.launch(result.intentSenderRequest)
                deferred.await()
            }
        }
    }

    val startRunIfLocationEnabled: () -> Unit = {
        scope.launch {
            if (ensureLocationEnabled()) {
                viewModel.startRun()
            } else {
                Log.w("RunSessionScreen", "User declined to enable Location — run not started")
            }
        }
    }

    // Wake word detection: start when run is active, stop when run ends
    val audioPermissionGranted = remember(context) {
        ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
    }
    LaunchedEffect(runState.isRunning, audioPermissionGranted) {
        if (runState.isRunning && audioPermissionGranted) {
            viewModel.startWakeWordDetection()
        } else {
            viewModel.stopWakeWordDetection()
        }
    }

    LaunchedEffect(Unit) {
        // CRITICAL: Validate auth token before starting a NEW run. Only for a genuinely
        // new run — if a run is already active (isRunning/isPaused), skip this entirely.
        // This composable gets a fresh LaunchedEffect(Unit) firing any time it's recreated,
        // including while simply reattaching to an in-progress watch-driven session (e.g.
        // after the OS killed and restarted the app mid-run). Previously this ran
        // unconditionally and treated ANY exception from the network call — a plain
        // timeout, not just an actually-expired token — as a fatal auth failure, calling
        // cancelRunSetup() + onCancel() and discarding the live run back to the pre-run
        // screen with whatever distance/time had already been recorded unrecoverable
        // (reported 2026-09 — Nino: "Error/Go back" ~50-80m into a watch-started walk,
        // forced to restart from zero on the watch).
        val runAlreadyActive = runState.isRunning || runState.isPaused
        if (!runAlreadyActive) {
            try {
                val sessionManager = live.airuncoach.airuncoach.data.SessionManager(context)
                val token = sessionManager.getAuthToken()

                if (token.isNullOrBlank()) {
                    Log.e("RunSessionScreen", "❌ No auth token found - user must login before running")
                    // Cancel any setup and navigate back
                    viewModel.cancelRunSetup()
                    onCancel()
                    return@LaunchedEffect
                }

                // Make a simple API call to validate the token is actually valid.
                // If the token is expired, the RetrofitClient interceptor will clear it and
                // subsequent API calls will fail with clear errors.
                Log.d("RunSessionScreen", "Validating auth token before run...")
                viewModel.validateAuthToken()
            } catch (e: kotlinx.coroutines.CancellationException) {
                // This LaunchedEffect's coroutine gets cancelled whenever this composable leaves
                // composition while the getUser() call above is still in flight (screen navigated
                // away from for any reason — including a process restart replaying the back stack
                // after the OS killed the app mid-run, see RunTrackingService's null-Intent handling).
                // That is NOT an auth failure: must rethrow so the cancellation unwinds normally,
                // instead of falling into the catch below and firing a second, racing onCancel()
                // navigate() call on top of whatever navigation is already in flight — that race is
                // exactly what produces the "no event down from INITIALIZED" fatal (confirmed via
                // Crashlytics, Oppo CPH2695, 2026-08-29 — Nino, walk session, watch-triggered pause).
                throw e
            } catch (e: Exception) {
                Log.e("RunSessionScreen", "❌ Auth validation failed: ${e.message} - aborting run start")
                // Cancel any setup and navigate back
                viewModel.cancelRunSetup()
                onCancel()
                return@LaunchedEffect
            }
        }

        var config = RunConfigHolder.getConfig()
        val isCoachedWorkout = config?.trainingPlanId != null
        isWatchMode = config?.isWatchMode == true

        // ── Monthly AI-coaching allowance (enforced at start only) ──────────────────────
        // Every way into a session passes through here (free run, route, workout, group,
        // watch), so this is the one place to ask. If the month's km are used up the runner
        // chooses: run without the coach (this session only), upgrade, or cancel. A session
        // that starts under the cap is never interrupted — usage is recorded at save.
        if (config?.aiCoachEnabled == true && !runState.isRunning && !runState.isPaused) {
            val exhausted = viewModel.checkCoachingQuota()
            if (exhausted != null) {
                val choice = kotlinx.coroutines.CompletableDeferred<CoachingQuotaChoice>()
                coachingQuotaPrompt = exhausted to choice
                when (choice.await()) {
                    CoachingQuotaChoice.RunWithoutCoach -> {
                        config = config.copy(aiCoachEnabled = false)
                        viewModel.disableCoachForThisSession()
                    }
                    CoachingQuotaChoice.Upgrade -> {
                        viewModel.cancelRunSetup()
                        onUpgrade()
                        return@LaunchedEffect
                    }
                    CoachingQuotaChoice.Cancel -> {
                        viewModel.cancelRunSetup()
                        onCancel()
                        return@LaunchedEffect
                    }
                }
            }
        }

        viewModel.claimRunScreen()
        config?.let {
            viewModel.setRunConfig(it)
            routePolyline = it.route?.polyline
        } ?: run {
            // Config was not available - this shouldn't happen if navigation was correct
            Log.e("RunSessionScreen", "RunConfigHolder is null - screen should not have been shown")
            // Don't pop back - let user see what's happening
        }

        // Only prepare run (show pre-run briefing) if NOT resuming an active run
        // and NOT stopping/finishing the current run.
        // This prevents: (1) briefing from playing again when resuming from Dashboard,
        // (2) prepareRun from resetting state after stop is triggered (clearing backendRunId)
        if (!runState.isRunning && !runState.isPaused && !runState.isStopping) {
            // Surface the "turn on Location" prompt as early as possible — before spending
            // time on prepareRun()'s briefing/weather calls — rather than only discovering it
            // at Start, potentially minutes later (e.g. at a race start line, no time to fix
            // it). Not a hard gate here since prepareRun() itself doesn't need GPS; the real
            // gate is startRunIfLocationEnabled() below, which re-checks right before tracking
            // actually begins (catching Location being switched off again in between).
            // Skipped for watch mode: phone GPS is never used when the watch is authoritative.
            if (!isWatchMode) {
                ensureLocationEnabled()
            }

            viewModel.prepareRun()

            // For coached workouts, auto-start GPS tracking so the pre-run briefing
            // plays while the run is already in progress — no manual "Start Run" tap needed.
            // EXCEPTION: watch mode — the phone must NOT auto-start. The run begins only
            // when the user presses START on the watch, which sends a command to the service.
            if (isCoachedWorkout && !isWatchMode) {
                delay(800) // Allow prepareRun() to initiate the API call first
                startRunIfLocationEnabled()
            }
        }
    }

    // Cleanup when screen is removed from composition
    DisposableEffect(Unit) {
        onDispose {
            Log.d("RunSessionScreen", "Screen disposed - stopping any ongoing briefing")
            // A rotation disposes this screen too — it must not take a Prepare-for-Watch standby
            // down with it (the runner hasn't left; the watch is still waiting for START).
            var ctx: android.content.Context? = context
            while (ctx is android.content.ContextWrapper && ctx !is android.app.Activity) ctx = ctx.baseContext
            val changingConfig = (ctx as? android.app.Activity)?.isChangingConfigurations == true
            viewModel.cancelRunSetup(cancelWatchStandby = !changingConfig)
        }
    }

    // Phased sessions (warm-up / reps / recoveries / cool-down): where the runner is, from the
    // service's timeline — the same one the coach announces from.
    val phaseStrip by live.airuncoach.airuncoach.service.RunTrackingService.phaseStrip.collectAsState()
    // The session's heart-rate range against live heart rate (2026-12-18).
    val hrBand by live.airuncoach.airuncoach.service.RunTrackingService.hrBand.collectAsState()

    // ✅ NEW ARCHITECTURE
    Scaffold(
        containerColor = Colors.backgroundRoot,

        bottomBar = {
            ControlButtons(
                isRunning = runState.isRunning,
                isPaused = runState.isPaused,
                isStopping = runState.isStopping,
                isWatchRun = isWatchMode,
                isSamsungWatch = connectedWatchIsSamsung,
                onStart = startRunIfLocationEnabled,
                onPause = { showPauseConfirm = true },
                onResume = { viewModel.resumeRun() },
                onStop = { showStopConfirm = true },
                onCancel = {
                    // Stop AI audio and reset state before navigating back
                    viewModel.cancelRunSetup()
                    onCancel()
                },
                activityType = sessionActivityType,
            )
        }

    ) { padding ->
        
        // Run Saving overlay - shows while run data is being processed
        AnimatedVisibility(
            visible = runState.isStopping,
            enter = fadeIn(animationSpec = tween(300)),
            exit = fadeOut(animationSpec = tween(300))
        ) {
            RunSavingOverlay(activityType = sessionActivityType)
        }

        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding),
            contentPadding = PaddingValues(
                bottom = 120.dp
            ),
            verticalArrangement = Arrangement.spacedBy(Spacing.md)
        ) {

            item {
                TopBarSection(
                    isCoachEnabled = runState.isCoachEnabled,
                    isMuted = runState.isMuted,
                    actionsEnabled = !isRunActive,
                    micEnabled = true,
                    isListeningForWakeWord = wakeWordState == WakeWordDetector.State.WATCHING,
                    onCoachToggle = { viewModel.toggleCoach() },
                    onMicClick = {
                        when (PackageManager.PERMISSION_GRANTED) {
                            ContextCompat.checkSelfPermission(
                                context,
                                Manifest.permission.RECORD_AUDIO
                            ) -> viewModel.startListening()

                            else -> audioPermissionLauncher.launch(
                                Manifest.permission.RECORD_AUDIO
                            )
                        }
                    },
                    onShareClick = {},
                    onCloseClick = {}
                )
            }

            item {
                // Sync status indicator if there are pending uploads
                if (pendingSyncCount > 0) {
                    SyncStatusIndicator(
                        pendingCount = pendingSyncCount,
                        isSyncing = runState.isStopping
                    )
                }
            }

            // ── Group Run indicator ──────────────────────────────────────────────
            // One line, like the LIVE observers panel below — the runner just needs to know
            // they're in a group run and with how many; the run screen itself is unchanged.
            if (groupRunId != null || groupRunIdFromSetup != null) {
                item {
                    val participants by viewModel.groupRunParticipants.collectAsState()
                    GroupRunStatusPanel(
                        participants = participants,
                        modifier = Modifier.padding(horizontal = Spacing.md)
                    )
                }
            }

            // ── Live Tracking Observer Panel ───────────────────────────────────────
            // Shown when live tracking is active — indicates how many people are watching
            if (liveSessionId != null) {
                item {
                    LiveObserversPanel(
                        observerCount = liveObserverCount,
                        modifier = Modifier.padding(horizontal = Spacing.md)
                    )
                }
            }
            // Live tracking setup or invite failure — shown in the same slot the LIVE
            // badge would occupy, so a silent server failure is visible to the runner.
            liveTrackingError?.let { message ->
                item {
                    LiveTrackingErrorPanel(
                        message = message,
                        modifier = Modifier.padding(horizontal = Spacing.md)
                    )
                }
            }

            item {
                // ── Watch standby banner ─────────────────────────────────────────────
                // Shown while the phone is waiting for the user to press START on their watch.
                AnimatedVisibility(
                    visible = isWatchMode && !runState.isRunning && !runState.isPaused,
                    enter = fadeIn(tween(400)) + expandVertically(tween(400)),
                    exit = fadeOut(tween(400)) + shrinkVertically(tween(400))
                ) {
                    WatchStandbyBanner(
                        isSamsungWatch = connectedWatchIsSamsung,
                        isWalk = sessionActivityType == "walk",
                        watchNotAnswering = garminWatchNotAnswering,
                        modifier = Modifier
                            .padding(horizontal = Spacing.md)
                            .padding(top = Spacing.sm)
                    )
                }
            }

            item {
                // ── Route Memory Engine Banner ──────────────────────────────────────────
                // Shown for ~10 seconds when a known route is detected at run start.
                // Fades in with route name, confidence, PB and last run time.
                AnimatedVisibility(
                    visible = knownRouteMatch != null && knownRouteMatch!!.matched && runState.isRunning,
                    enter = fadeIn(tween(600)) + expandVertically(tween(600)),
                    exit = fadeOut(tween(800)) + shrinkVertically(tween(800))
                ) {
                    knownRouteMatch?.let { match ->
                        RouteRecognitionBanner(
                            routeName = match.knownRoute?.name ?: "Known Route",
                            confidence = match.confidence,
                            confidenceLabel = match.confidenceLabel,
                            personalBest = match.routeIntelligence?.personalBest?.formatted,
                            lastRun = match.routeIntelligence?.lastRunStats?.let {
                                "${it.formatted} (${it.date})"
                            },
                            modifier = Modifier.padding(horizontal = Spacing.md).padding(bottom = Spacing.sm)
                        )
                    }
                }
            }

            item {
                // ── Power Saver Warning Banner ──────────────────────────────────────────
                // Shown when Android's power saver mode is on AND the app is not exempt from
                // battery optimisation.  Power saver throttles GPS updates from 1 Hz → ~0.1 Hz
                // which causes heavily under-reported pace and distance.
                AnimatedVisibility(
                    visible = isPowerSaverWarningVisible && runState.isRunning,
                    enter = fadeIn(tween(400)) + expandVertically(tween(400)),
                    exit = fadeOut(tween(400)) + shrinkVertically(tween(400))
                ) {
                    Card(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = Spacing.md)
                            .padding(bottom = Spacing.sm),
                        colors = CardDefaults.cardColors(
                            containerColor = Color(0xFFB45309) // amber-700
                        ),
                        shape = RoundedCornerShape(8.dp)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text(
                                text = "⚠️ Power saver on — GPS accuracy reduced. Disable for accurate tracking.",
                                color = Color.White,
                                style = MaterialTheme.typography.labelMedium
                            )
                        }
                    }
                }
            }

            item {

                when {
                    hasRoute -> {

                        // 1️⃣ AI Coach Panel (navigation + insights) - at TOP, above timer
                        AiCoachLivePanel(
                            message = runState.latestCoachMessage,
                            briefingResponse = runState.briefingResponse,
                            isLoading = runState.isLoadingBriefing,
                            modifier = Modifier.padding(horizontal = Spacing.md)
                        )

                        phaseStrip?.let { PhaseStrip(it, Modifier.padding(horizontal = Spacing.md).padding(top = Spacing.sm)) }
                        hrBand?.let { HrBandStrip(it, runState.heartRate.toIntOrNull() ?: 0, Modifier.padding(horizontal = Spacing.md).padding(top = Spacing.sm)) }

                        // 1B️⃣ Interval Phase Display (if interval training)
                        if (phaseStrip == null && runState.isIntervalWorkout && runState.intervalPhase != null) {
                            Spacer(modifier = Modifier.height(Spacing.md))
                            IntervalPhaseDisplay(
                                intervalPhase = runState.intervalPhase,
                                modifier = Modifier
                            )
                        }

                        // 2️⃣ Elite Rings Dashboard (timer + stats)
                        FreeRunEliteDashboard(
                            time = runState.time,
                            distanceKmStr = runState.distance,
                            paceStr = runState.pace, //Avg Pace
                            currentPaceStr = runState.currentPace, //Realtime Pace
                            cadenceStr = runState.cadence,
                            heartRateStr = runState.heartRate,
                            aiCoachMessage = null, // Already shown above
                            aiSpeaking = runState.latestCoachMessage != null || runState.isLoadingBriefing,
                            isRunning = runState.isRunning,
                            isLoadingBriefing = runState.isLoadingBriefing,
                            activityType = sessionActivityType
                        )

                        // 3️⃣ Route Map (NEW ELITE VERSION)
                        EliteRouteMap(
                            runSession = runSession,
                            routePolyline = routePolyline
                        )
                    }

                    isGarminConnected -> {

                        // 1️⃣ AI Coach Panel - at TOP
                        AiCoachLivePanel(
                            message = runState.latestCoachMessage,
                            briefingResponse = runState.briefingResponse,
                            isLoading = runState.isLoadingBriefing,
                            modifier = Modifier.padding(horizontal = Spacing.md)
                        )

                        phaseStrip?.let { PhaseStrip(it, Modifier.padding(horizontal = Spacing.md).padding(top = Spacing.sm)) }
                        hrBand?.let { HrBandStrip(it, runState.heartRate.toIntOrNull() ?: 0, Modifier.padding(horizontal = Spacing.md).padding(top = Spacing.sm)) }

                        GarminElitePlusDashboard(
                            time = runState.time,
                            paceStr = runState.pace,
                            cadenceStr = runState.cadence,
                            heartRateStr = runState.heartRate,
                            powerWatts = null,
                            hrZone = null,
                            insightText = null, // Already shown above
                            aiSpeaking = runState.latestCoachMessage != null
                                    || runState.isLoadingBriefing,
                            activityType = sessionActivityType,
                            isRunning = runState.isRunning,
                            isLoadingBriefing = runState.isLoadingBriefing
                        )
                    }

                    else -> {

                        // 1️⃣ AI Coach Panel - at TOP
                        AiCoachLivePanel(
                            message = runState.latestCoachMessage,
                            briefingResponse = runState.briefingResponse,
                            isLoading = runState.isLoadingBriefing,
                            modifier = Modifier.padding(horizontal = Spacing.md)
                        )

                        phaseStrip?.let { PhaseStrip(it, Modifier.padding(horizontal = Spacing.md).padding(top = Spacing.sm)) }
                        hrBand?.let { HrBandStrip(it, runState.heartRate.toIntOrNull() ?: 0, Modifier.padding(horizontal = Spacing.md).padding(top = Spacing.sm)) }

                        FreeRunEliteDashboard(
                            time = runState.time,
                            distanceKmStr = runState.distance,
                            paceStr = runState.pace,
                            currentPaceStr = runState.currentPace,
                            cadenceStr = runState.cadence,
                            heartRateStr = runState.heartRate,
                            aiCoachMessage = null, // Already shown above
                            aiSpeaking = runState.latestCoachMessage != null
                                    || runState.isLoadingBriefing,
                            isRunning = runState.isRunning,
                            isLoadingBriefing = runState.isLoadingBriefing
                        )
                    }
                }
            }
        }
    }

    coachingQuotaPrompt?.let { (quota, choice) ->
        val resets = quota.renewalDate?.take(10)?.let { iso ->
            runCatching { java.time.LocalDate.parse(iso).format(java.time.format.DateTimeFormatter.ofPattern("d MMMM")) }.getOrNull()
        }
        val used = "%.0f".format(quota.usedKm); val limit = "%.0f".format(quota.limitKm)
        AlertDialog(
            onDismissRequest = { /* an explicit choice is required */ },
            title = { Text("AI coaching allowance used up") },
            text = {
                Text(
                    "You've coached $used of your $limit km this month" +
                        (resets?.let { " — it resets on $it" } ?: "") +
                        ". You can still ${if (sessionActivityType == "walk") "walk" else "run"} with full tracking; the coach just won't speak this session."
                )
            },
            confirmButton = {
                TextButton(onClick = { coachingQuotaPrompt = null; choice.complete(CoachingQuotaChoice.RunWithoutCoach) }) {
                    Text(if (sessionActivityType == "walk") "Walk without coach" else "Run without coach")
                }
            },
            dismissButton = {
                Row {
                    TextButton(onClick = { coachingQuotaPrompt = null; choice.complete(CoachingQuotaChoice.Cancel) }) { Text("Cancel") }
                    TextButton(onClick = { coachingQuotaPrompt = null; choice.complete(CoachingQuotaChoice.Upgrade) }) { Text("Upgrade") }
                }
            }
        )
    }

    // Dialogs unchanged
    if (showPauseConfirm) {
        AlertDialog(
            onDismissRequest = { showPauseConfirm = false },
            title = { Text(if (sessionActivityType == "walk") "Pause walk?" else "Pause run?") },
            text = { Text("This will pause tracking until you resume.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        showPauseConfirm = false
                        viewModel.pauseRun()
                    }
                ) { Text("Pause") }
            },
            dismissButton = {
                TextButton(
                    onClick = { showPauseConfirm = false }
                ) { Text("Cancel") }
            }
        )
    }

    // Nothing covered yet (a mistaken start, or GPS that never locked): offer to discard instead.
    val noDistanceYet = (runSession?.distance ?: 0.0) < NO_DISTANCE_RUN_METERS
    if (showStopConfirm && noDistanceYet) {
        val noun = if (sessionActivityType == "walk") "walk" else "run"
        AlertDialog(
            onDismissRequest = { showStopConfirm = false },
            title = { Text("Stop $noun?") },
            text = { Text("You haven't covered any distance yet. Discard this $noun, or save it anyway?") },
            confirmButton = {
                TextButton(
                    onClick = {
                        showStopConfirm = false
                        viewModel.stopAndDiscardRun()
                    },
                    enabled = !runState.isStopping
                ) { Text("Discard") }
            },
            dismissButton = {
                Row {
                    TextButton(
                        onClick = { showStopConfirm = false },
                        enabled = !runState.isStopping
                    ) { Text("Cancel") }
                    TextButton(
                        onClick = {
                            showStopConfirm = false
                            viewModel.stopRun()
                        },
                        enabled = !runState.isStopping
                    ) { Text("Save") }
                }
            }
        )
    } else if (showStopConfirm) {
        AlertDialog(
            onDismissRequest = { showStopConfirm = false },
            title = { Text(if (sessionActivityType == "walk") "Stop walk?" else "Stop run?") },
            text = { Text("This will end the session and save your ${if (sessionActivityType == "walk") "walk" else "run"}.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        showStopConfirm = false
                        viewModel.stopRun()
                    },
                    enabled = !runState.isStopping
                ) { Text("Stop") }
            },
            dismissButton = {
                TextButton(
                    onClick = { showStopConfirm = false },
                    enabled = !runState.isStopping
                ) { Text("Cancel") }
            }
        )
    }
}

/* =====================================================================================
   ROUTE MODE UI (kept similar)
===================================================================================== */

@Composable
fun PremiumMetricsRow3(time: String, distance: String, pace: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg),
        verticalAlignment = Alignment.CenterVertically
    ) {
        MetricColumnSimple("TIME", time, isPrimary = true, modifier = Modifier)
        VerticalDividerSubtle()
        MetricColumnSimple("DISTANCE", distance, unit = "km", modifier = Modifier)
        VerticalDividerSubtle()
        MetricColumnSimple("AVG PACE", pace, unit = "/km", modifier = Modifier)
    }
}

@Composable
fun MetricColumnSimple(
    label: String,
    value: String,
    unit: String? = null,
    isPrimary: Boolean = false,
    modifier: Modifier = Modifier
) {
    Column(modifier = modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(
            text = label,
            style = AppTextStyles.caption,
            color = Colors.textMuted,
            fontSize = 10.sp
        )
        Spacer(modifier = Modifier.height(4.dp))
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            AnimatedContent(
                targetState = value,
                label = "metric_$label",
                transitionSpec = {
                    fadeIn(tween(200)) togetherWith fadeOut(tween(120)) using SizeTransform(clip = false)
                }
            ) { v ->
                Text(
                    text = v,
                    style = if (isPrimary) AppTextStyles.h1 else AppTextStyles.h2,
                    color = Colors.textPrimary,
                    fontWeight = FontWeight.Bold
                )
            }
            unit?.let {
                Text(
                    text = it,
                    style = AppTextStyles.caption,
                    color = Colors.textMuted,
                    fontSize = 10.sp,
                    modifier = Modifier.padding(bottom = 4.dp)
                )
            }
        }
    }
}

@Composable
fun VerticalDividerSubtle() {
    Box(
        modifier = Modifier
            .height(40.dp)
            .width(1.dp)
            .background(Colors.textMuted.copy(alpha = 0.12f))
    )
}

@Composable
fun CoachMessageSectionPremium(
    coachText: String,
    aiIsSpeaking: Boolean,
    isRunning: Boolean,
    isLoadingBriefing: Boolean
) {
    val glow by animateFloatAsState(
        targetValue = if (aiIsSpeaking || isLoadingBriefing) 1f else 0f,
        animationSpec = tween(500, easing = FastOutSlowInEasing),
        label = "coach_glow"
    )

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(Spacing.md),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        // Coach Avatar (reuse your asset)
        Box(
            modifier = Modifier
                .size(108.dp)
                .padding(bottom = Spacing.sm),
            contentAlignment = Alignment.Center
        ) {
            Box(
                modifier = Modifier
                    .size(108.dp)
                    .clip(CircleShape)
                    .background(Colors.primary.copy(alpha = 0.08f))
            )
            Image(
                painter = painterResource(id = R.drawable.ai_coach_avatar),
                contentDescription = "AI Coach Avatar",
                modifier = Modifier
                    .size(92.dp)
                    .clip(CircleShape)
            )
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(Colors.backgroundSecondary.copy(alpha = 0.85f))
                .drawBehind {
                    if (glow > 0f) {
                        drawRect(
                            brush = Brush.radialGradient(
                                colors = listOf(Colors.primary.copy(alpha = 0.18f * glow), Color.Transparent),
                                center = center,
                                radius = size.minDimension * 1.2f
                            )
                        )
                    }
                }
                .padding(Spacing.md),
            contentAlignment = Alignment.Center
        ) {
            if (isLoadingBriefing) {
                CircularProgressIndicator(modifier = Modifier.size(24.dp), color = Colors.primary)
            } else {
                Text(
                    text = coachText,
                    style = AppTextStyles.body,
                    color = Colors.primary,
                    textAlign = TextAlign.Center,
                    fontWeight = FontWeight.Medium,
                    fontSize = 16.sp
                )
            }
        }

        if (isRunning && !isLoadingBriefing) {
            Spacer(modifier = Modifier.height(Spacing.md))
            BreathingWave(active = true, glow = aiIsSpeaking, modifier = Modifier.fillMaxWidth().height(52.dp))
        }
    }
}

/* =====================================================================================
   GARMIN ELITE+ MODE (Effort Core + adaptive minimal insight)
===================================================================================== */

@Composable
fun GarminElitePlusDashboard(
    time: String,
    paceStr: String,
    cadenceStr: String,
    heartRateStr: String,
    powerWatts: Int?,         // wire later
    hrZone: Int?,             // wire later
    insightText: String?,     // shows while AI speaking (clears after TTS completion)
    aiSpeaking: Boolean,
    isRunning: Boolean,
    isLoadingBriefing: Boolean,
    activityType: String = "run",
    modifier: Modifier = Modifier
) {
    val hr = heartRateStr.toIntOrNull()?.takeIf { it > 0 }
    // Cadence is only relevant for running, not walking
    val cadence = if (activityType.lowercase() == "run") {
        cadenceStr.toIntOrNull()?.takeIf { it > 0 }
    } else {
        null
    }
    val paceSec = parsePaceToSeconds(paceStr).takeIf { it > 0 }

    val effortMode = when {
        powerWatts != null -> "POWER"
        hr != null -> "HR"
        paceSec != null -> "PACE"
        else -> "EFFORT"
    }

    val effortPercent = remember(powerWatts, hr, paceSec) {
        when {
            powerWatts != null -> (powerWatts / 450f).coerceIn(0f, 1f) // placeholder scale
            hr != null -> ((hr - 90) / 90f).coerceIn(0f, 1f)
            paceSec != null -> paceIntensity(paceSec)
            else -> 0.35f
        }
    }

    val ringColor = remember(hrZone, hr) {
        when (hrZone) {
            1 -> Color(0xFF94A3B8)
            2 -> Color(0xFF10B981)
            3 -> Color(0xFF38BDF8)
            4 -> Color(0xFFF59E0B)
            5 -> Color(0xFFEF4444)
            else -> Colors.primary
        }
    }

    val effortLabel = remember(effortPercent, effortMode) {
        when {
            effortPercent < 0.35f -> "CONTROLLED"
            effortPercent < 0.60f -> "STEADY"
            effortPercent < 0.78f -> "BUILD"
            effortPercent < 0.92f -> "THRESHOLD"
            else -> "REDLINE"
        } + " · $effortMode"
    }

    // Minimal derived stability/fatigue placeholders (wire to real running dynamics later)
    val fatigue = remember(hr, effortPercent, cadence) {
        computeFatigueProxy(hr, effortPercent, cadence).coerceIn(0, 100)
    }
    val stability = remember(cadence, paceSec) {
        computeStabilityProxy(cadence, paceSec).coerceIn(0, 100)
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Spacer(modifier = Modifier.height(Spacing.md))

        // Small status row
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(if (isRunning) Color(0xFF10B981).copy(alpha = 0.16f) else Color.Gray.copy(alpha = 0.14f))
                    .padding(horizontal = 12.dp, vertical = 6.dp)
            ) {
                Text(
                    text = if (isRunning) "LIVE" else "READY",
                    style = AppTextStyles.caption,
                    color = if (isRunning) Color(0xFF10B981) else Color.Gray,
                    fontWeight = FontWeight.Bold
                )
            }

            Spacer(modifier = Modifier)

            // small readiness chip (use wellness later)
            TinyChip(
                title = "FATIGUE",
                value = "$fatigue",
                tint = if (fatigue < 45) Color(0xFF10B981) else if (fatigue < 70) Color(0xFFF59E0B) else Color(0xFFEF4444)
            )
        }

        Spacer(modifier = Modifier.height(Spacing.lg))

        EffortCoreRing(
            time = time,
            label = effortLabel,
            progress = effortPercent,
            ringColor = ringColor,
            heartRate = hr,
            insight = insightText,
            aiSpeaking = aiSpeaking || isLoadingBriefing
        )

        Spacer(modifier = Modifier.height(Spacing.lg))

        // Minimal triad: Pace / Cadence / (Power or HR)
        CinematicMetricRow(
            paceStr = paceStr.takeIf { it.isNotBlank() && it != "0:00" },
            cadence = cadence,
            powerWatts = powerWatts,
            heartRate = hr
        )

        Spacer(modifier = Modifier.height(Spacing.md))

        // Adaptive micro-panels (only show if running)
        if (isRunning) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(Spacing.md)
            ) {
                MinimalMeterCard(
                    title = "STABILITY",
                    value = stability,
                    note = if (stability >= 80) "Balanced" else "Drifting",
                    modifier = Modifier,
                    tint = if (stability >= 80) Color(0xFF10B981) else Color(0xFFF59E0B)
                )
                MinimalMeterCard(
                    title = "EFFORT LOAD",
                    value = (effortPercent * 100).toInt(),
                    note = effortLabel.substringBefore("·").trim().lowercase().replaceFirstChar { it.uppercase() },
                    modifier = Modifier,
                    tint = ringColor
                )
            }

            Spacer(modifier = Modifier.height(Spacing.md))

            ElevationPowerStrip(
                // Placeholder values until you wire elevation/power history
                elevationSeries = remember { listOf(0.40f, 0.45f, 0.52f, 0.50f, 0.58f, 0.63f, 0.60f) },
                powerSeries = remember { listOf(0.55f, 0.58f, 0.62f, 0.60f, 0.68f, 0.70f, 0.66f) },
                show = true
            )
        }

        Spacer(modifier = Modifier.height(Spacing.md))

        if (aiSpeaking || isLoadingBriefing) {
            AiGlowStrip(isLoading = isLoadingBriefing, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
fun EffortCoreRing(
    time: String,
    label: String,
    progress: Float,
    ringColor: Color,
    heartRate: Int?,
    insight: String?,
    aiSpeaking: Boolean
) {
    val animatedProgress by animateFloatAsState(
        targetValue = progress.coerceIn(0f, 1f),
        animationSpec = tween(900, easing = FastOutSlowInEasing),
        label = "effort_progress"
    )

    val beatMs = heartRate?.takeIf { it > 0 }?.let { max(250, 60000 / it) } ?: 1100
    val infinite = rememberInfiniteTransition(label = "effort_pulse")
    val pulse by infinite.animateFloat(
        initialValue = 0.985f,
        targetValue = 1.015f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = beatMs, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulse"
    )

    val glow by animateFloatAsState(
        targetValue = if (aiSpeaking) 1f else 0f,
        animationSpec = tween(600, easing = FastOutSlowInEasing),
        label = "ai_glow"
    )

    Box(contentAlignment = Alignment.Center) {
        Canvas(
            modifier = Modifier
                .size(288.dp)
                .drawBehind {
                    if (glow > 0f) {
                        drawRect(
                            brush = Brush.radialGradient(
                                colors = listOf(ringColor.copy(alpha = 0.18f * glow), Color.Transparent),
                                center = center,
                                radius = size.minDimension * 0.95f
                            )
                        )
                    }
                }
        ) {
            val stroke = 22.dp.toPx()
            val pad = stroke / 2f + 4.dp.toPx()
            val diameter = min(size.width, size.height) - pad * 2
            val topLeft = Offset((size.width - diameter) / 2f, (size.height - diameter) / 2f)
            val rect = Rect(topLeft, Size(diameter, diameter))

            // Background arc
            drawArc(
                color = Colors.textMuted.copy(alpha = 0.14f),
                startAngle = -215f,
                sweepAngle = 250f,
                useCenter = false,
                topLeft = rect.topLeft,
                size = rect.size,
                style = Stroke(width = stroke, cap = StrokeCap.Round)
            )

            // Active arc (slight pulse scaling)
            val pulsedSweep = 250f * animatedProgress
            drawArc(
                color = ringColor,
                startAngle = -215f,
                sweepAngle = pulsedSweep,
                useCenter = false,
                topLeft = rect.topLeft,
                size = rect.size,
                style = Stroke(width = stroke * pulse, cap = StrokeCap.Round)
            )
        }

        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                text = time,
                style = AppTextStyles.h1,
                color = Colors.textPrimary,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 44.sp
            )
            Spacer(modifier = Modifier.height(6.dp))
            Text(
                text = label,
                style = AppTextStyles.body,
                color = ringColor,
                fontWeight = FontWeight.SemiBold
            )

            AnimatedVisibility(
                visible = !insight.isNullOrBlank(),
                enter = fadeIn(tween(200)),
                exit = fadeOut(tween(160))
            ) {
                Spacer(modifier = Modifier.height(12.dp))
                Text(
                    text = insight.orEmpty(),
                    style = AppTextStyles.body,
                    color = Colors.primary,
                    textAlign = TextAlign.Center,
                    fontSize = 14.sp,
                    modifier = Modifier.padding(horizontal = 28.dp)
                )
            }
        }
    }
}

@Composable
fun CinematicMetricRow(
    paceStr: String?,
    cadence: Int?,
    powerWatts: Int?,
    heartRate: Int?
) {
    val items = buildList {
        paceStr?.let { add(Triple("PACE", it, "/km")) }
        cadence?.let { add(Triple("CADENCE", it.toString(), "spm")) }
        when {
            powerWatts != null -> add(Triple("POWER", powerWatts.toString(), "w"))
            heartRate != null -> add(Triple("HR", heartRate.toString(), "bpm"))
        }
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Colors.backgroundSecondary.copy(alpha = 0.55f))
            .padding(vertical = Spacing.md, horizontal = Spacing.md),
        verticalAlignment = Alignment.CenterVertically
    ) {
        items.forEachIndexed { index, (label, value, unit) ->
            Column(
                modifier = Modifier,
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text(text = label, style = AppTextStyles.caption, color = Colors.textMuted, fontSize = 10.sp)
                Spacer(modifier = Modifier.height(4.dp))
                Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(text = value, style = AppTextStyles.h2, color = Colors.textPrimary, fontWeight = FontWeight.Bold)
                    Text(text = unit, style = AppTextStyles.caption, color = Colors.textMuted, fontSize = 10.sp, modifier = Modifier.padding(bottom = 4.dp))
                }
            }

            if (index != items.lastIndex) {
                Box(
                    modifier = Modifier
                        .height(34.dp)
                        .width(1.dp)
                        .background(Colors.textMuted.copy(alpha = 0.12f))
                )
            }
        }
    }
}

@Composable
fun MinimalMeterCard(
    title: String,
    value: Int,
    note: String,
    tint: Color,
    modifier: Modifier = Modifier
) {
    val animated by animateIntAsState(
        targetValue = value.coerceIn(0, 100),
        animationSpec = tween(600, easing = FastOutSlowInEasing),
        label = "meter_$title"
    )
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(16.dp))
            .background(Colors.backgroundSecondary.copy(alpha = 0.55f))
            .padding(Spacing.md)
    ) {
        Column {
            Text(text = title, style = AppTextStyles.caption, color = Colors.textMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            Spacer(modifier = Modifier.height(Spacing.sm))
            Text(text = note, style = AppTextStyles.body, color = Colors.textPrimary, fontWeight = FontWeight.SemiBold)
            Spacer(modifier = Modifier.height(Spacing.sm))

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(10.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .background(Colors.textMuted.copy(alpha = 0.14f))
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxHeight()
                        .fillMaxWidth(animated / 100f)
                        .clip(RoundedCornerShape(999.dp))
                        .background(tint.copy(alpha = 0.95f))
                )
            }

            Spacer(modifier = Modifier.height(6.dp))
            Text(text = "$animated%", style = AppTextStyles.caption, color = Colors.textMuted, fontSize = 11.sp)
        }
    }
}

@Composable
fun ElevationPowerStrip(
    elevationSeries: List<Float>,
    powerSeries: List<Float>,
    show: Boolean
) {
    if (!show) return

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Colors.backgroundSecondary.copy(alpha = 0.45f))
            .padding(Spacing.md)
    ) {
        Column {
            Text(
                text = "TERRAIN · EFFORT",
                style = AppTextStyles.caption,
                color = Colors.textMuted,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold
            )
            Spacer(modifier = Modifier.height(Spacing.sm))

            MiniDualSparkline(
                a = elevationSeries,
                b = powerSeries,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(54.dp)
            )

            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "Elevation (grey) vs Effort (accent)",
                style = AppTextStyles.caption,
                color = Colors.textMuted,
                fontSize = 11.sp
            )
        }
    }
}

@Composable
fun MiniDualSparkline(a: List<Float>, b: List<Float>, modifier: Modifier = Modifier) {
    val aPts = a.map { it.coerceIn(0f, 1f) }
    val bPts = b.map { it.coerceIn(0f, 1f) }

    Canvas(modifier = modifier) {
        if (aPts.size < 2 || bPts.size < 2) return@Canvas
        val n = min(aPts.size, bPts.size)
        val w = size.width
        val h = size.height
        val step = w / (n - 1).toFloat()

        fun pathFor(values: List<Float>): Path {
            val p = Path()
            for (i in 0 until n) {
                val x = step * i
                val y = h - (values[i] * h)
                if (i == 0) p.moveTo(x, y) else p.lineTo(x, y)
            }
            return p
        }

        // baseline
        drawLine(
            color = Colors.textMuted.copy(alpha = 0.10f),
            start = Offset(0f, h - 1f),
            end = Offset(w, h - 1f),
            strokeWidth = 1.dp.toPx()
        )

        // elevation (grey)
        drawPath(
            path = pathFor(aPts.take(n)),
            color = Colors.textMuted.copy(alpha = 0.45f),
            style = Stroke(width = 3.dp.toPx(), cap = StrokeCap.Round)
        )

        // effort/power (accent)
        drawPath(
            path = pathFor(bPts.take(n)),
            color = Colors.primary.copy(alpha = 0.95f),
            style = Stroke(width = 3.dp.toPx(), cap = StrokeCap.Round)
        )
    }
}

@Composable
fun TinyChip(title: String, value: String, tint: Color) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(Colors.backgroundSecondary.copy(alpha = 0.55f))
            .padding(horizontal = 12.dp, vertical = 8.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(text = title, style = AppTextStyles.caption, color = Colors.textMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold)
            Spacer(modifier = Modifier.width(8.dp))
            Text(text = value, style = AppTextStyles.body, color = tint, fontWeight = FontWeight.Bold)
        }
    }
}

/* =====================================================================================
   FREE RUN ELITE MODE V2 (professional insights and Rings Based dashboarded data)
   ===================================================================================== */
@Composable
fun FreeRunEliteDashboard(
    time: String,
    distanceKmStr: String,
    paceStr: String, // Average pace for the run
    currentPaceStr: String, // Real-time/instant pace from recent GPS
    cadenceStr: String,
    heartRateStr: String,
    aiCoachMessage: String?,
    aiSpeaking: Boolean,
    isRunning: Boolean,
    isLoadingBriefing: Boolean,
    activityType: String = "run",
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {

        Spacer(modifier = Modifier.height(12.dp)) // Reduced from 24.dp (50%)

        // TIME
        Text(
            text = time,
            style = AppTextStyles.h1,
            fontSize = 44.sp,
            fontWeight = FontWeight.ExtraBold,
            color = Colors.textPrimary
        )

        Spacer(modifier = Modifier.height(18.dp)) // Reduced from 36.dp (50%)

        // RING GRID
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(350.dp) // Reduced from 420.dp
                .padding(vertical = 12.dp) // Reduced from 16.dp
                .drawBehind {

                    val center = Offset(size.width / 2f, size.height / 2f)

                    drawRect(
                        brush = Brush.radialGradient(
                            colors = listOf(
                                Colors.backgroundRoot.copy(alpha = 0.7f),
                                Colors.backgroundRoot.copy(alpha = 1f)
                            ),
                            center = center,
                            radius = size.minDimension * 0.8f
                        )
                    )
                }
        ) {

            Column(
                verticalArrangement = Arrangement.spacedBy(16.dp) // Reduced from 32.dp (50%)
            ) {

                Row(
                    horizontalArrangement = Arrangement.SpaceEvenly,
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    MetricRing(
                        label = "Distance (km)",
                        value = distanceKmStr,
                        unit = "",
                        baseColor = Color(0xFF34D399)
                    )

                    // LIVE PACE (real-time)
                    MetricRing(
                        label = "Pace (/km)",
                        value = currentPaceStr,
                        unit = "",
                        baseColor = Color(0xFF3B82F6) // blue
                    )
                }

                Row(
                    horizontalArrangement = Arrangement.SpaceEvenly,
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    // CADENCE — only shown for runs, not walks
                    if (activityType.lowercase() == "run") {
                        MetricRing(
                            label = "Cadence",
                            value = cadenceStr,
                            unit = "",
                            baseColor = Color(0xFFFBBF24) // Yellow - was teal
                        )
                    } else {
                        // For walks, show a placeholder or different metric
                        Box(
                            modifier = Modifier
                                .size(120.dp)
                                .clip(CircleShape)
                                .background(Colors.backgroundSecondary),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                text = "—",
                                style = AppTextStyles.h3,
                                color = Colors.textMuted
                            )
                        }
                    }

                    // AVG PACE
                    MetricRing(
                        label = "Avg Pace (/km)",
                        value = paceStr,
                        unit = "",
                        baseColor = Color(0xFF10B981) // green
                    )
                }
            }
        }

        Spacer(modifier = Modifier.height(12.dp)) // Reduced from 24.dp (50%)

    }
}

/* =====================================================================================
   FREE RUN ELITE MODE (Olympic Ring UI Design)
   ===================================================================================== */

@Composable
fun MetricRing(
    label: String,
    value: String,
    unit: String,
    baseColor: Color,
    modifier: Modifier = Modifier,
    isSmallValue: Boolean = false
) {
    Box(
        modifier = modifier
            .size(165.dp)   // HARD LOCK SIZE
            .aspectRatio(1f), // guarantees square
        contentAlignment = Alignment.Center
    )
    {


        Canvas(modifier = Modifier.matchParentSize()) {

            val stroke = 12.dp.toPx()
            val pad = stroke / 2
            val diameter = size.minDimension - pad * 2
            val center = Offset(size.width / 2f, size.height / 2f)

            // 1️⃣ Recessed inner well (depth foundation)
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(
                        Colors.backgroundRoot.copy(alpha = 0.55f),
                        Colors.backgroundRoot.copy(alpha = 1f)
                    ),
                    center = center,
                    radius = size.minDimension / 2f
                ),
                radius = size.minDimension / 2f
            )

            // 2️⃣ Inner bevel (subtle instrument housing effect)
            drawCircle(
                color = Color.White.copy(alpha = 0.04f),
                radius = (size.minDimension / 2f) - 4.dp.toPx(),
                style = Stroke(width = 2.dp.toPx())
            )

            // 3️⃣ Metallic ring base (curved light simulation)
            drawArc(
                brush = Brush.sweepGradient(
                    colors = listOf(
                        baseColor.copy(alpha = 0.95f),
                        baseColor.copy(alpha = 1f),
                        baseColor.copy(alpha = 0.85f),
                        baseColor.copy(alpha = 0.65f),
                        baseColor.copy(alpha = 0.85f),
                        baseColor.copy(alpha = 1f),
                        baseColor.copy(alpha = 0.95f)
                    ),
                    center = center
                ),
                startAngle = -90f,
                sweepAngle = 360f,
                useCenter = false,
                topLeft = Offset(pad, pad),
                size = Size(diameter, diameter),
                style = Stroke(width = stroke, cap = StrokeCap.Round)
            )

            // 4️⃣ Specular highlight band (metal reflection)
            drawArc(
                color = Color.White.copy(alpha = 0.18f),
                startAngle = -70f,
                sweepAngle = 45f,
                useCenter = false,
                topLeft = Offset(pad, pad),
                size = Size(diameter, diameter),
                style = Stroke(width = stroke * 0.35f, cap = StrokeCap.Round)
            )

            // 5️⃣ Subtle lower shadow band (depth underside)
            drawArc(
                color = Color.Black.copy(alpha = 0.20f),
                startAngle = 110f,
                sweepAngle = 60f,
                useCenter = false,
                topLeft = Offset(pad, pad),
                size = Size(diameter, diameter),
                style = Stroke(width = stroke * 0.4f, cap = StrokeCap.Round)
            )
        }

        // Perfectly centered text layer
        Column(
            modifier = Modifier.fillMaxSize(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {

            Text(
                text = label,
                color = Color.White, // Pure white
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium,
                letterSpacing = 1.sp
            )

            Spacer(modifier = Modifier.height(6.dp))

            Text(
                text = value,
                color = Color.White,
                fontSize = if (isSmallValue) 15.sp else 30.sp, // 50% smaller for Pace Zone
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center
            )

            if (unit.isNotEmpty()) {
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = unit,
                    color = Color.White.copy(alpha = 0.6f),
                    fontSize = 12.sp,
                    textAlign = TextAlign.Center
                )
            }
        }
    }
}





/* =====================================================================================
   ROUTE RECOGNITION BANNER
   Shown at run start when a known recurring route is detected.
   Displays route name, confidence, PB and last run time.
===================================================================================== */

@Composable
fun RouteRecognitionBanner(
    routeName: String,
    confidence: Double,
    confidenceLabel: String,
    personalBest: String?,
    lastRun: String?,
    modifier: Modifier = Modifier
) {
    val confidencePct = (confidence * 100).toInt()
    val accentColor = when (confidenceLabel) {
        "certain"   -> Color(0xFF00E676)  // Green
        "confident" -> Color(0xFF69F0AE)  // Light green
        else        -> Color(0xFFFFD740)  // Amber for tentative
    }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(
                Brush.horizontalGradient(
                    listOf(Color(0xFF1A2340), Color(0xFF0D1A2E))
                )
            )
            .drawBehind {
                // Subtle left accent line
                drawRect(
                    color = accentColor,
                    topLeft = Offset(0f, 0f),
                    size = Size(4.dp.toPx(), size.height)
                )
            }
            .padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("📍", fontSize = 22.sp, modifier = Modifier.padding(end = 10.dp))
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = routeName,
                        color = Color.White,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    // Confidence badge
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .background(accentColor.copy(alpha = 0.2f))
                            .padding(horizontal = 6.dp, vertical = 2.dp)
                    ) {
                        Text(
                            text = "$confidencePct%",
                            color = accentColor,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
                Spacer(modifier = Modifier.height(4.dp))
                Row {
                    if (personalBest != null) {
                        Text(
                            text = "PB $personalBest",
                            color = Color(0xFF69F0AE),
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                    if (personalBest != null && lastRun != null) {
                        Text(
                            text = "  ·  ",
                            color = Color.White.copy(alpha = 0.4f),
                            fontSize = 12.sp
                        )
                    }
                    if (lastRun != null) {
                        Text(
                            text = "Last: $lastRun",
                            color = Color.White.copy(alpha = 0.7f),
                            fontSize = 12.sp
                        )
                    }
                    if (personalBest == null && lastRun == null) {
                        Text(
                            text = "Route recognised — split coaching active",
                            color = Color.White.copy(alpha = 0.6f),
                            fontSize = 12.sp
                        )
                    }
                }
            }
        }
    }
}

/* =====================================================================================
   AI PANEL (shows only while speaking/loading, disappears when latestCoachMessage=null)
===================================================================================== */

@Composable
fun AiCoachLivePanel(
    message: String?,
    briefingResponse: live.airuncoach.airuncoach.network.model.PreRunBriefingResponse? = null,
    isLoading: Boolean,
    modifier: Modifier = Modifier
) {
    val visible = isLoading || !message.isNullOrBlank()
    if (!visible) return

    val glowTarget = if (visible) 1f else 0f
    val glow by animateFloatAsState(
        targetValue = glowTarget,
        animationSpec = tween(500, easing = FastOutSlowInEasing),
        label = "ai_glow"
    )

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Colors.backgroundSecondary.copy(alpha = 0.85f))
            .drawBehind {
                if (glow > 0f) {
                    drawRect(
                        brush = Brush.radialGradient(
                            colors = listOf(Colors.primary.copy(alpha = 0.22f * glow), Color.Transparent),
                            center = center,
                            radius = size.minDimension * 1.2f
                        )
                    )
                }
            }
            .padding(Spacing.md),
        verticalArrangement = Arrangement.spacedBy(Spacing.sm),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        if (isLoading) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                CircularProgressIndicator(modifier = Modifier.size(22.dp), color = Colors.primary)
                Text(
                    text = "Coach is preparing…",
                    style = AppTextStyles.body,
                    color = Colors.primary,
                    fontWeight = FontWeight.Medium
                )
            }
        } else {
            // Display main briefing text
            Text(
                text = message.orEmpty(),
                style = AppTextStyles.body,
                color = Colors.primary,
                textAlign = TextAlign.Center,
                fontWeight = FontWeight.Medium,
                fontSize = 12.sp
            )

            // Display intensity advice if available
            briefingResponse?.intensityAdvice?.takeIf { it.isNotBlank() }?.let {
                Text(
                    text = "💪 $it",
                    style = AppTextStyles.caption,
                    color = Colors.primary.copy(alpha = 0.8f),
                    textAlign = TextAlign.Center,
                    fontSize = 11.sp
                )
            }

            // Display warnings if available
            briefingResponse?.warnings?.takeIf { it.isNotEmpty() }?.let { warnings ->
                warnings.forEach { warning ->
                    Text(
                        text = "⚠️ $warning",
                        style = AppTextStyles.caption,
                        color = Colors.warning,
                        textAlign = TextAlign.Center,
                        fontSize = 10.sp
                    )
                }
            }

            // Display readiness insight if available
            briefingResponse?.readinessInsight?.takeIf { it.isNotBlank() }?.let {
                Text(
                    text = "📊 $it",
                    style = AppTextStyles.caption,
                    color = Colors.primary.copy(alpha = 0.7f),
                    textAlign = TextAlign.Center,
                    fontSize = 10.sp
                )
            }
        }
    }
}

@Composable
fun AiGlowStrip(isLoading: Boolean, modifier: Modifier = Modifier) {
    val infinite = rememberInfiniteTransition(label = "ai_strip")
    val shimmer by infinite.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1600, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "shimmer"
    )

    val alpha = if (isLoading) 0.22f else 0.16f
    Box(
        modifier = modifier
            .height(8.dp)
            .clip(RoundedCornerShape(999.dp))
            .background(
                Brush.linearGradient(
                    colors = listOf(
                        Colors.primary.copy(alpha = alpha * (0.7f + 0.3f * shimmer)),
                        Color.Transparent,
                        Colors.primary.copy(alpha = alpha * (0.7f + 0.3f * (1f - shimmer)))
                    )
                )
            )
    )
}

/* =====================================================================================
   FREE RUN UI COMPONENTS
===================================================================================== */

@Composable
fun BigMetricClock(label: String, value: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
        Text(text = label, style = AppTextStyles.caption, color = Colors.textMuted, fontSize = 11.sp)
        Spacer(modifier = Modifier.height(6.dp))

        AnimatedContent(
            targetState = value,
            label = "clock_anim",
            transitionSpec = {
                fadeIn(tween(220)) togetherWith fadeOut(tween(140)) using SizeTransform(clip = false)
            }
        ) { v ->
            Text(
                text = v,
                style = AppTextStyles.h1,
                color = Colors.textPrimary,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 44.sp
            )
        }
    }
}

@Composable
fun PerformanceScoreChip(score: Int) {
    val clamped = score.coerceIn(0, 100)
    val pct = clamped / 100f

    val scoreColor = when {
        clamped >= 80 -> Color(0xFF10B981)
        clamped >= 55 -> Color(0xFFF59E0B)
        else -> Color(0xFFEF4444)
    }

    val animatedPct by animateFloatAsState(
        targetValue = pct,
        animationSpec = tween(durationMillis = 650, easing = FastOutSlowInEasing),
        label = "score_pct"
    )

    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(Colors.backgroundSecondary.copy(alpha = 0.55f))
            .padding(horizontal = 12.dp, vertical = 8.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = "SCORE",
                style = AppTextStyles.caption,
                color = Colors.textMuted,
                fontSize = 10.sp,
                fontWeight = FontWeight.Bold
            )
            Spacer(modifier = Modifier.width(8.dp))
            Text(text = "$clamped", style = AppTextStyles.body, color = Colors.textPrimary, fontWeight = FontWeight.Bold)
            Spacer(modifier = Modifier.width(10.dp))

            Box(
                modifier = Modifier
                    .height(6.dp)
                    .width(46.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .background(Colors.textMuted.copy(alpha = 0.18f))
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxHeight()
                        .fillMaxWidth(animatedPct)
                        .clip(RoundedCornerShape(999.dp))
                        .background(scoreColor.copy(alpha = 0.95f))
                )
            }
        }
    }
}

@Composable
fun PaceZoneRingCard(paceStr: String, paceSec: Int, modifier: Modifier = Modifier) {
    val zone = remember(paceStr) { paceZone(paceSec) }
    val zoneLabel = when (zone) {
        1 -> "RECOVERY"
        2 -> "EASY"
        3 -> "TEMPO"
        4 -> "THRESHOLD"
        else -> "SPEED"
    }

    val zoneColor = when (zone) {
        1 -> Color(0xFF94A3B8)
        2 -> Color(0xFF10B981)
        3 -> Color(0xFF38BDF8)
        4 -> Color(0xFFF59E0B)
        else -> Color(0xFFEF4444)
    }

    val intensity = remember(paceStr) { paceIntensity(paceSec) }
    val animIntensity by animateFloatAsState(
        targetValue = intensity,
        animationSpec = tween(durationMillis = 700, easing = FastOutSlowInEasing),
        label = "pace_intensity"
    )

    Box(
        modifier = modifier
            .clip(RoundedCornerShape(16.dp))
            .background(Colors.backgroundSecondary.copy(alpha = 0.55f))
            .padding(Spacing.md)
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                text = "PACE ZONE",
                style = AppTextStyles.caption,
                color = Colors.textMuted,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold
            )

            Spacer(modifier = Modifier.height(Spacing.sm))

            PaceRing(progress = animIntensity, ringColor = zoneColor, modifier = Modifier.size(120.dp))

            Spacer(modifier = Modifier.height(Spacing.sm))

            Text(text = zoneLabel, style = AppTextStyles.body, color = zoneColor, fontWeight = FontWeight.Bold)
            Spacer(modifier = Modifier.height(2.dp))

            AnimatedContent(
                targetState = paceStr,
                label = "pace_anim",
                transitionSpec = { fadeIn(tween(220)) with fadeOut(tween(140)) using SizeTransform(clip = false) }
            ) { p ->
                Text(text = p, style = AppTextStyles.h2, color = Colors.textPrimary, fontWeight = FontWeight.Bold)
            }

            Text(text = "/km", style = AppTextStyles.caption, color = Colors.textMuted, fontSize = 10.sp)
        }
    }
}

@Composable
fun PaceRing(progress: Float, ringColor: Color, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier) {
        val stroke = 12.dp.toPx()
        val pad = stroke / 2f + 4.dp.toPx()
        val diameter = min(size.width, size.height) - pad * 2
        val topLeft = Offset((size.width - diameter) / 2f, (size.height - diameter) / 2f)
        val rect = Rect(topLeft, Size(diameter, diameter))

        drawArc(
            color = Colors.textMuted.copy(alpha = 0.16f),
            startAngle = -215f,
            sweepAngle = 250f,
            useCenter = false,
            topLeft = rect.topLeft,
            size = rect.size,
            style = Stroke(width = stroke, cap = StrokeCap.Round)
        )

        val clamped = progress.coerceIn(0f, 1f)
        drawArc(
            color = ringColor,
            startAngle = -215f,
            sweepAngle = 250f * clamped,
            useCenter = false,
            topLeft = rect.topLeft,
            size = rect.size,
            style = Stroke(width = stroke, cap = StrokeCap.Round)
        )
    }
}

@Composable
fun KeyStatsCard(
    distanceKmStr: String,
    paceStr: String,
    cadenceStr: String,
    heartRateStr: String,
    modifier: Modifier = Modifier
) {
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(16.dp))
            .background(Colors.backgroundSecondary.copy(alpha = 0.55f))
            .padding(Spacing.md)
    ) {
        Column {
            Text(
                text = "KEY STATS",
                style = AppTextStyles.caption,
                color = Colors.textMuted,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold
            )

            Spacer(modifier = Modifier.height(Spacing.sm))
            StatRow(label = "Distance", value = distanceKmStr, unit = "km")
            SubtleDivider()
            StatRow(label = "Avg Pace", value = paceStr, unit = "/km")
            SubtleDivider()
            StatRow(label = "Cadence", value = cadenceStr, unit = "spm")
            SubtleDivider()
            StatRow(label = "HR", value = heartRateStr, unit = "bpm")
        }
    }
}

@Composable
fun StatRow(label: String, value: String, unit: String) {
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(text = label, style = AppTextStyles.body, color = Colors.textMuted, fontSize = 13.sp)
        Spacer(modifier = Modifier)
        AnimatedContent(
            targetState = value,
            label = "stat_$label",
            transitionSpec = { fadeIn(tween(200)) togetherWith fadeOut(tween(120)) using SizeTransform(clip = false) }
        ) { v ->
            Row(verticalAlignment = Alignment.Bottom) {
                Text(text = v, style = AppTextStyles.body, color = Colors.textPrimary, fontWeight = FontWeight.Bold)
                Text(
                    text = unit,
                    style = AppTextStyles.caption,
                    color = Colors.textMuted,
                    fontSize = 10.sp,
                    modifier = Modifier.padding(start = 4.dp, bottom = 2.dp)
                )
            }
        }
    }
}

@Composable
fun SubtleDivider() {
    Box(
        modifier = Modifier
            .padding(vertical = 10.dp)
            .height(1.dp)
            .fillMaxWidth()
            .background(Colors.textMuted.copy(alpha = 0.10f))
    )
}

@Composable
fun Vo2TrendCard(current: Float, history: List<Float>, modifier: Modifier = Modifier) {
    val animCurrent by animateFloatAsState(
        targetValue = current.coerceIn(0f, 1f),
        animationSpec = tween(durationMillis = 700, easing = FastOutSlowInEasing),
        label = "vo2_current"
    )

    Box(
        modifier = modifier
            .clip(RoundedCornerShape(16.dp))
            .background(Colors.backgroundSecondary.copy(alpha = 0.55f))
            .padding(Spacing.md)
    ) {
        Column {
            Text(
                text = "VO₂ TREND",
                style = AppTextStyles.caption,
                color = Colors.textMuted,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold
            )

            Spacer(modifier = Modifier.height(Spacing.sm))

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(10.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .background(Colors.textMuted.copy(alpha = 0.16f))
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxHeight()
                        .fillMaxWidth(animCurrent)
                        .clip(RoundedCornerShape(999.dp))
                        .background(Color(0xFF38BDF8).copy(alpha = 0.95f))
                )
            }

            Spacer(modifier = Modifier.height(Spacing.sm))
            MiniSparkline(values = history, modifier = Modifier.fillMaxWidth().height(44.dp))
            Spacer(modifier = Modifier.height(4.dp))
            Text(text = vo2Label(current), style = AppTextStyles.caption, color = Colors.textMuted, fontSize = 11.sp)
        }
    }
}

@Composable
fun MiniSparkline(values: List<Float>, modifier: Modifier = Modifier) {
    val pts = values.map { it.coerceIn(0f, 1f) }
    Canvas(modifier = modifier) {
        if (pts.size < 2) return@Canvas
        val w = size.width
        val h = size.height
        val step = w / (pts.size - 1).toFloat()
        val path = Path()
        pts.forEachIndexed { i, v ->
            val x = step * i
            val y = h - (v * h)
            if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
        }
        drawLine(
            color = Colors.textMuted.copy(alpha = 0.12f),
            start = Offset(0f, h - 1f),
            end = Offset(w, h - 1f),
            strokeWidth = 1.dp.toPx()
        )
        drawPath(
            path = path,
            color = Color(0xFF38BDF8).copy(alpha = 0.95f),
            style = Stroke(width = 3.dp.toPx(), cap = StrokeCap.Round)
        )
    }
}

@Composable
fun BreathingCadenceCard(isRunning: Boolean, aiSpeaking: Boolean, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(16.dp))
            .background(Colors.backgroundSecondary.copy(alpha = 0.55f))
            .padding(Spacing.md)
    ) {
        Column {
            Text(
                text = "BREATHING",
                style = AppTextStyles.caption,
                color = Colors.textMuted,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold
            )
            Spacer(modifier = Modifier.height(Spacing.sm))
            Text(
                text = if (isRunning) "Cadence Wave" else "Ready",
                style = AppTextStyles.body,
                color = Colors.textPrimary,
                fontWeight = FontWeight.Medium
            )
            Spacer(modifier = Modifier.height(Spacing.sm))
            BreathingWave(active = isRunning, glow = aiSpeaking, modifier = Modifier.fillMaxWidth().height(52.dp))
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "Use a steady rhythm (e.g., 3–2 or 2–2).",
                style = AppTextStyles.caption,
                color = Colors.textMuted,
                fontSize = 11.sp
            )
        }
    }
}

@Composable
fun BreathingWave(active: Boolean, glow: Boolean, modifier: Modifier = Modifier) {
    val infinite = rememberInfiniteTransition(label = "breathing_wave")
    val phase by infinite.animateFloat(
        initialValue = 0f,
        targetValue = (2f * PI).toFloat(),
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = if (active) 2200 else 5200, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "phase"
    )

    val glowAlpha by animateFloatAsState(
        targetValue = if (glow) 0.30f else 0.0f,
        animationSpec = tween(450, easing = FastOutSlowInEasing),
        label = "wave_glow"
    )

    Canvas(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(Colors.backgroundRoot.copy(alpha = 0.25f))
            .drawBehind {
                if (glowAlpha > 0f) {
                    drawRect(
                        brush = Brush.radialGradient(
                            colors = listOf(Colors.primary.copy(alpha = glowAlpha), Color.Transparent),
                            center = center,
                            radius = size.minDimension * 0.9f
                        )
                    )
                }
            }
    ) {
        val w = size.width
        val h = size.height
        val mid = h / 2f
        val amp = if (active) h * 0.22f else h * 0.10f
        val freq = 2.2f

        val path = Path()
        val steps = 60
        for (i in 0..steps) {
            val x = w * (i / steps.toFloat())
            val t = (i / steps.toFloat()) * (2f * PI).toFloat() * freq
            val y = mid + amp * sin(t + phase)
            if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
        }

        drawLine(
            color = Colors.textMuted.copy(alpha = 0.12f),
            start = Offset(0f, mid),
            end = Offset(w, mid),
            strokeWidth = 1.dp.toPx()
        )

        drawPath(
            path = path,
            color = Colors.primary.copy(alpha = 0.95f),
            style = Stroke(width = 3.dp.toPx(), cap = StrokeCap.Round)
        )
    }
}

/* =====================================================================================
   TOP BAR + CONTROLS + MAP (kept compatible with your existing assets/theme)
===================================================================================== */

@Composable
fun WatchStandbyBanner(
    isSamsungWatch: Boolean,
    modifier: Modifier = Modifier,
    isWalk: Boolean = false,
    watchNotAnswering: Boolean = false
) {
    val watchName = if (isSamsungWatch) "Samsung" else "Garmin"

    Card(
        modifier = modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(
            containerColor = Colors.primary.copy(alpha = 0.07f),
            contentColor = Colors.textPrimary
        ),
        shape = RoundedCornerShape(12.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(Spacing.lg),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Spacing.lg)
        ) {
            // Heading
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(Spacing.xs)
            ) {
                Text(
                    text = "Waiting for Watch",
                    style = AppTextStyles.h3.copy(fontWeight = FontWeight.Bold, color = Colors.textPrimary),
                    textAlign = TextAlign.Center
                )
                Text(
                    text = "Your session is prepared and ready to go.\nStart on your $watchName watch to begin.",
                    style = AppTextStyles.small.copy(color = Colors.textSecondary),
                    textAlign = TextAlign.Center
                )
                if (watchNotAnswering) {
                    Text(
                        text = if (isSamsungWatch)
                            "Haven't heard from your watch yet. Open Ai Run Coach on your watch. Your session will be waiting."
                        else
                            "Haven't heard from your watch yet. If you missed the prompt or it showed IQ!, open Ai Run Coach on your watch. Your session will be waiting.",
                        style = AppTextStyles.small.copy(color = Colors.warning, fontWeight = FontWeight.SemiBold),
                        textAlign = TextAlign.Center
                    )
                }
            }

            // Step-by-step instructions
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Colors.backgroundSecondary, RoundedCornerShape(8.dp))
                    .padding(Spacing.md),
                verticalArrangement = Arrangement.spacedBy(Spacing.sm)
            ) {
                WatchInstructionStep(number = "1", text = "Open the Ai Run Coach app on your $watchName watch")
                WatchInstructionStep(number = "2", text = "Wait for GPS to lock — shown on the watch screen")
                WatchInstructionStep(
                    number = "3",
                    text = if (isSamsungWatch) "Tap Start Run on your watch — your phone begins automatically"
                           else "Press START on your watch — your phone begins automatically"
                )
            }

            // Keep-your-phone-with-you — the single most important thing on this screen. Live
            // coaching is generated and played by the PHONE; a runner who leaves it behind gets a
            // watch-only session (still fully analysed afterwards, but no real-time coaching).
            WatchNeedsPhoneCaption(isWalk = isWalk)

            // Lock screen tip
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Colors.backgroundSecondary.copy(alpha = 0.6f), RoundedCornerShape(8.dp))
                    .padding(horizontal = Spacing.md, vertical = Spacing.sm),
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                verticalAlignment = Alignment.Top
            ) {
                Icon(
                    imageVector = Icons.Default.Lock,
                    contentDescription = null,
                    modifier = Modifier.size(14.dp),
                    tint = Colors.textMuted
                )
                Text(
                    text = "You can lock your phone screen and keep it in your pocket — AI coaching keeps playing through your phone or headphones",
                    style = AppTextStyles.caption.copy(color = Colors.textMuted)
                )
            }
        }
    }
}

@Composable
private fun WatchInstructionStep(number: String, text: String) {
    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
        Box(
            modifier = Modifier
                .size(22.dp)
                .background(Colors.primary, CircleShape),
            contentAlignment = Alignment.Center
        ) {
            Text(text = number, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color.White)
        }
        Text(
            text = text,
            style = AppTextStyles.small.copy(color = Colors.textSecondary),
            modifier = Modifier.weight(1f)
        )
    }
}

@Composable
fun SyncStatusIndicator(
    pendingCount: Int,
    isSyncing: Boolean = false,
    modifier: Modifier = Modifier
) {
    if (pendingCount == 0 && !isSyncing) return

    Card(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.md),
        colors = CardDefaults.cardColors(
            containerColor = Colors.warning.copy(alpha = 0.15f),
            contentColor = Colors.warning
        ),
        shape = RoundedCornerShape(8.dp)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(Spacing.sm),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.sm)
        ) {
            if (isSyncing) {
                CircularProgressIndicator(
                    modifier = Modifier.size(16.dp),
                    strokeWidth = 2.dp,
                    color = Colors.warning
                )
            } else {
                Text(
                    "⬆",
                    color = Colors.warning,
                    fontSize = 14.sp
                )
            }
            Text(
                text = if (isSyncing) {
                    "Uploading run data..."
                } else {
                    "$pendingCount pending run${if (pendingCount > 1) "s" else ""} will sync when online"
                },
                style = AppTextStyles.body,
                fontSize = 12.sp,
                color = Colors.warning
            )
        }
    }
}

@Composable
fun TopBarSection(
    isCoachEnabled: Boolean,
    isMuted: Boolean,
    actionsEnabled: Boolean,
    micEnabled: Boolean,
    isListeningForWakeWord: Boolean = false,
    onCoachToggle: () -> Unit,
    onMicClick: () -> Unit,
    onShareClick: () -> Unit,
    onCloseClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.md, vertical = Spacing.sm),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm), verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(20.dp))
                    .background(Color(0xFF10B981).copy(alpha = 0.2f))
                    .padding(horizontal = 12.dp, vertical = 6.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(
                        modifier = Modifier
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(Color(0xFF10B981))
                    )
                    Text(
                        text = "GPS",
                        style = AppTextStyles.caption,
                        color = Color(0xFF10B981),
                        fontWeight = FontWeight.Bold
                    )
                }
            }

            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(20.dp))
                    .background(if (isCoachEnabled) Colors.primary.copy(alpha = 0.2f) else Color.Gray.copy(alpha = 0.2f))
                    .clickable(enabled = actionsEnabled, onClick = onCoachToggle)
                    .padding(horizontal = 12.dp, vertical = 6.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(
                        painter = painterResource(id = if (isMuted) R.drawable.icon_volume_off_vector else R.drawable.icon_volume_on_vector),
                        contentDescription = "Volume",
                        tint = if (isCoachEnabled) Colors.primary else Color.Gray,
                        modifier = Modifier.size(16.dp)
                    )
                    Text(
                        text = if (isCoachEnabled) "COACH ON" else "COACH OFF",
                        style = AppTextStyles.caption,
                        color = if (isCoachEnabled) Colors.primary else Color.Gray,
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm), verticalAlignment = Alignment.CenterVertically) {
            // Wake word pulse indicator — shown when actively listening for "hey coach"
            if (isListeningForWakeWord) {
                val pulseAlpha by androidx.compose.animation.core.rememberInfiniteTransition(label = "wake_pulse")
                    .animateFloat(
                        initialValue = 0.3f,
                        targetValue = 1f,
                        animationSpec = androidx.compose.animation.core.infiniteRepeatable(
                            animation = androidx.compose.animation.core.tween(900),
                            repeatMode = androidx.compose.animation.core.RepeatMode.Reverse
                        ),
                        label = "wake_alpha"
                    )
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(20.dp))
                        .background(Colors.primary.copy(alpha = 0.15f))
                        .padding(horizontal = 10.dp, vertical = 5.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(7.dp)
                                .clip(CircleShape)
                                .background(Colors.primary.copy(alpha = pulseAlpha))
                        )
                        Text(
                            text = "Hey Coach",
                            style = AppTextStyles.caption,
                            color = Colors.primary.copy(alpha = pulseAlpha),
                            fontWeight = FontWeight.Bold,
                            fontSize = 10.sp
                        )
                    }
                }
            }

            IconButton(onClick = onMicClick, modifier = Modifier.size(36.dp), enabled = micEnabled) {
                Icon(
                    painter = painterResource(id = R.drawable.icon_mic_vector),
                    contentDescription = "Talk to coach",
                    tint = if (isListeningForWakeWord) Colors.primary.copy(alpha = 0.5f) else Colors.primary
                )
            }

            /*
            IconButton(onClick = onShareClick, modifier = Modifier.size(36.dp), enabled = actionsEnabled) {
                Icon(
                    painter = painterResource(id = R.drawable.icon_share_vector),
                    contentDescription = "Share",
                    tint = Colors.textSecondary
                )
            }

            IconButton(onClick = onCloseClick, modifier = Modifier.size(36.dp), enabled = actionsEnabled) {
                Icon(
                    painter = painterResource(id = R.drawable.icon_x_vector),
                    contentDescription = "Close",
                    tint = Colors.textSecondary
                ) */
            }
        }
    }

@Composable
fun ControlButtons(
    isRunning: Boolean,
    isPaused: Boolean,
    isStopping: Boolean = false,
    isWatchRun: Boolean = false,
    isSamsungWatch: Boolean = false,  // a Galaxy Watch starts from an on-screen button, not a START key
    onStart: () -> Unit,
    onPause: () -> Unit,
    onResume: () -> Unit,
    onStop: () -> Unit,
    onCancel: () -> Unit = {},
    activityType: String = "run",  // "run" | "walk" — controls Start button label
) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        if (isRunning || isPaused || isStopping) {
            // Running/Paused/Stopping - show Stop and Play/Pause buttons
            if (isWatchRun) {
                // Watch-owned session: the watch is authoritative and the phone can't tell it
                // it paused, so pausing here freezes the phone display while the watch keeps
                // recording independently. Hide Pause entirely; only Stop remains, as a
                // last-resort escape hatch if the watch app crashes/dies mid-session.
                Text(
                    text = "Pause and stop this session on your watch. Only use Stop here if " +
                        "your watch app is unable to end the session.",
                    style = AppTextStyles.caption,
                    color = Colors.textSecondary,
                    textAlign = TextAlign.Center,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = Spacing.lg)
                        .padding(bottom = Spacing.sm)
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically
            ) {
                FloatingActionButton(
                    onClick = if (isStopping) ({}) else onStop,
                    containerColor = Color(0xFF2D3748),
                    modifier = Modifier.size(56.dp)
                ) {
                    if (isStopping) {
                        CircularProgressIndicator(modifier = Modifier.size(24.dp), color = Colors.textPrimary)
                    } else {
                        Icon(
                            painter = painterResource(id = R.drawable.icon_stop_vector),
                            contentDescription = "Stop",
                            tint = Colors.textPrimary,
                            modifier = Modifier.size(24.dp)
                        )
                    }
                }

                if (!isWatchRun) {
                    Spacer(modifier = Modifier.width(Spacing.xl))

                    FloatingActionButton(
                        onClick = { if (isRunning) onPause() else onResume() },
                        containerColor = Colors.primary,
                        modifier = Modifier.size(72.dp)
                    ) {
                        Icon(
                            painter = painterResource(id = if (isRunning) R.drawable.icon_pause_vector else R.drawable.icon_play_vector),
                            contentDescription = if (isRunning) "Pause" else "Resume",
                            tint = Colors.backgroundRoot,
                            modifier = Modifier.size(32.dp)
                        )
                    }
                }
            }
        } else {
            // Not started yet - show Start Run full width, with Cancel below
            Column(
                modifier = Modifier.fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(Spacing.md)
            ) {
                // Start button — label adapts to session type
                val startLabel = when (activityType.lowercase()) {
                    "walk" -> "Start Walk"
                    else   -> "Start Run"
                }
                if (isWatchRun) {
                    // Prepared for the watch: the session must start from the watch so the
                    // watch owns it. A phone Start here would begin a phone-GPS session the
                    // watch knows nothing about, so it's an instruction, not a button.
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(56.dp)
                            .border(1.dp, Colors.primary, RoundedCornerShape(28.dp))
                            .semantics(mergeDescendants = true) {},
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            painter = painterResource(id = R.drawable.icon_watch_vector),
                            contentDescription = null,
                            tint = Colors.primary,
                            modifier = Modifier.size(20.dp)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = if (isSamsungWatch) "Tap Start Run on your watch to begin"
                                   else "Press START on your watch to begin",
                            style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                            color = Colors.primary
                        )
                    }
                } else Button(
                    onClick = onStart,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(56.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = Colors.primary
                    ),
                    shape = RoundedCornerShape(28.dp)
                ) {
                    Icon(
                        painter = painterResource(id = R.drawable.icon_play_vector),
                        contentDescription = null,
                        tint = Colors.backgroundRoot,
                        modifier = Modifier.size(20.dp)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = startLabel,
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                        color = Colors.backgroundRoot
                    )
                }

                // Cancel button - below, full width
                OutlinedButton(
                    onClick = onCancel,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(56.dp),
                    colors = ButtonDefaults.outlinedButtonColors(
                        contentColor = Colors.textSecondary
                    ),
                    border = ButtonDefaults.outlinedButtonBorder.copy(
                        brush = SolidColor(Colors.border)
                    )
                ) {
                    Text(
                        text = "Cancel",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.Medium),
                        color = Colors.textSecondary
                    )
                }
            }


        }
    }
}

@Composable
fun EliteRouteMap(
    runSession: RunSession?,
    routePolyline: String?
) {
    var isFullScreen by remember { mutableStateOf(false) }
    var isUserInteracting by remember { mutableStateOf(false) }
    var compassLocked by remember { mutableStateOf(true) }

    val cameraPositionState = rememberCameraPositionState()

    val latestPoint = runSession?.routePoints?.lastOrNull()

    val plannedRoute = remember(routePolyline) {
        routePolyline?.let { PolyUtil.decode(it) }.orEmpty()
    }

    val turnCues = remember(plannedRoute) {
        buildTurnCues(plannedRoute)
    }

    // Pre-compute gradient polyline segments (blue → green, same as route selection)
    val gradientSegments = remember(plannedRoute) {
        if (plannedRoute.size < 2) emptyList()
        else {
            val segmentCount = minOf(50, plannedRoute.size - 1)
            val pointsPerSegment = (plannedRoute.size - 1) / segmentCount
            (0 until segmentCount).mapNotNull { i ->
                val startIndex = i * pointsPerSegment
                val endIndex = if (i == segmentCount - 1) plannedRoute.size
                    else minOf((i + 1) * pointsPerSegment + 1, plannedRoute.size)
                if (startIndex < endIndex) {
                    val progress = i.toFloat() / (segmentCount - 1).coerceAtLeast(1)
                    val r = (37 + (16 - 37) * progress).toInt().coerceIn(0, 255)
                    val g = (99 + (185 - 99) * progress).toInt().coerceIn(0, 255)
                    val b = (235 + (129 - 235) * progress).toInt().coerceIn(0, 255)
                    Triple(
                        plannedRoute.subList(startIndex, endIndex),
                        Color(r, g, b),
                        i
                    )
                } else null
            }
        }
    }

    val runnerLatLng = latestPoint?.let {
        LatLng(it.latitude, it.longitude)
    }

    // The service's navigation engine projects the runner onto the route and owns the voice
    // cues; the HUD used to compute its own "next turn" from a nearest-vertex guess, so the
    // on-screen arrow and the spoken instruction could disagree. Prefer the service's real
    // instruction + along-route distance whenever it has a route loaded.
    val serviceNav by live.airuncoach.airuncoach.service.RunTrackingService.navUiState.collectAsState()
    val navState = remember(runnerLatLng, plannedRoute, turnCues, serviceNav) {
        if (serviceNav.hasRoute && serviceNav.nextInstruction != null) {
            val cueForIndex = turnCues.firstOrNull { it.routeIndex > serviceNav.routeProgressIndex }
            NavState(
                nextTurn = TurnCue(
                    routeIndex = cueForIndex?.routeIndex ?: serviceNav.routeProgressIndex,
                    position = cueForIndex?.position ?: (runnerLatLng ?: LatLng(0.0, 0.0)),
                    deltaDegrees = cueForIndex?.deltaDegrees ?: 0.0,
                    instruction = serviceNav.nextInstruction!!
                ),
                distanceToNextTurnM = serviceNav.distanceToNextTurnM ?: Double.POSITIVE_INFINITY,
                isOffRoute = serviceNav.isOffRoute
            )
        } else if (runnerLatLng != null && plannedRoute.isNotEmpty())
            computeNavState(runnerLatLng, plannedRoute, turnCues)
        else
            NavState()
    }

    // 📍 Initialize camera on start of route, zoomed in to show first 1-2 turns
    // This prevents the map from defaulting to (0,0) Africa
    var hasInitializedCamera by remember { mutableStateOf(false) }
    LaunchedEffect(plannedRoute) {
        if (!hasInitializedCamera && plannedRoute.isNotEmpty()) {
            hasInitializedCamera = true
            val startPoint = plannedRoute.first()
            // Calculate bearing from first to second point for initial orientation
            val initialBearing = if (plannedRoute.size >= 2) {
                SphericalUtil.computeHeading(plannedRoute[0], plannedRoute[1]).toFloat()
            } else 0f
            cameraPositionState.animate(
                update = CameraUpdateFactory.newCameraPosition(
                    CameraPosition.Builder()
                        .target(startPoint)
                        .zoom(16.5f) // Close enough to see first corner or two
                        .bearing(initialBearing)
                        .tilt(30f)
                        .build()
                ),
                durationMs = 600
            )
        }
    }

    // 🔁 Auto-follow runner position during run
    LaunchedEffect(latestPoint, compassLocked) {
        latestPoint?.let { point ->
            if (!isUserInteracting) {

                val target = LatLng(point.latitude, point.longitude)

                val cameraPosition = CameraPosition.Builder()
                    .target(target)
                    .zoom(17f)
                    .bearing(if (compassLocked) point.bearing ?: 0f else 0f)
                    .tilt(45f)
                    .build()

                cameraPositionState.animate(
                    update = CameraUpdateFactory.newCameraPosition(cameraPosition),
                    durationMs = 1000
                )
            }
        }
    }

    // Detect manual interaction
    LaunchedEffect(cameraPositionState.isMoving) {
        if (cameraPositionState.isMoving) {
            isUserInteracting = true
            kotlinx.coroutines.delay(8000)
            isUserInteracting = false
        }
    }

    // Turn trigger logic
    var lastTurnIdPre by remember { mutableStateOf<Int?>(null) }
    var lastTurnIdNow by remember { mutableStateOf<Int?>(null) }

    LaunchedEffect(navState.nextTurn, navState.distanceToNextTurnM) {
        val turn = navState.nextTurn ?: return@LaunchedEffect
        val distance = navState.distanceToNextTurnM
        val id = turn.routeIndex

        // 100m warning
        if (distance <= 100.0 && lastTurnIdPre != id) {
            lastTurnIdPre = id

            // 🔊 Hook into your TTS system here
            // viewModel.speak("In 100 meters, ${turn.instruction.lowercase()}.")
        }

        // Turn now
        if (distance <= 18.0 && lastTurnIdNow != id) {
            lastTurnIdNow = id

            // 🔊 viewModel.speak("${turn.instruction} now.")
        }
    }


    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(if (isFullScreen) 520.dp else 280.dp)
            .padding(horizontal = Spacing.lg)
            .clip(RoundedCornerShape(18.dp))
    ) {

        GoogleMap(
            modifier = Modifier.fillMaxSize(),
            cameraPositionState = cameraPositionState,
            uiSettings = com.google.maps.android.compose.MapUiSettings(
                compassEnabled = true,
                zoomControlsEnabled = false,
                tiltGesturesEnabled = true,
                rotationGesturesEnabled = true
            )
        ) {

            // Planned route — blue (#2563EB) → green (#10B981) gradient
            gradientSegments.forEach { (points, color, _) ->
                Polyline(
                    points = points,
                    color = color,
                    width = 14f,
                    startCap = com.google.android.gms.maps.model.RoundCap(),
                    endCap = com.google.android.gms.maps.model.RoundCap(),
                    jointType = com.google.android.gms.maps.model.JointType.ROUND
                )
            }

            // Start marker (blue dot)
            if (plannedRoute.isNotEmpty()) {
                Marker(
                    state = MarkerState(position = plannedRoute.first()),
                    title = "Start",
                    icon = BitmapDescriptorFactory.defaultMarker(BitmapDescriptorFactory.HUE_AZURE)
                )
            }

            // Actual path
            runSession?.let { session ->
                val actualPath =
                    session.routePoints.map { LatLng(it.latitude, it.longitude) }

                if (actualPath.isNotEmpty()) {
                    Polyline(
                        points = actualPath,
                        color = Color(0xFF10B981),
                        width = 12f
                    )

                    latestPoint?.let {
                        Marker(
                            state = MarkerState(
                                position = LatLng(it.latitude, it.longitude)
                            ),
                            title = "Current Position"
                        )
                    }
                }
            }
        }

        // 🧭 Next Turn Overlay (Top Center)
        Column(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .padding(top = 12.dp)
        ) {
            NextTurnOverlay(nav = navState)
        }


        // 🔘 Recenter Button
        FloatingActionButton(
            onClick = {
                isUserInteracting = false
            },
            containerColor = Colors.primary,
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(16.dp)
                .size(56.dp)
        ) {
            Icon(
                painter = painterResource(id = R.drawable.icon_navigation_vector),
                contentDescription = "Recenter",
                tint = Colors.backgroundRoot
            )
        }

        // 🔄 Compass Lock Toggle
        IconButton(
            onClick = { compassLocked = !compassLocked },
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(12.dp)
                .background(
                    Colors.backgroundSecondary.copy(alpha = 0.85f),
                    CircleShape
                )
        ) {
            Icon(
                imageVector = if (compassLocked)
                    Icons.Filled.Explore
                else
                    Icons.Filled.ExploreOff,
                contentDescription = "Compass Lock",
                tint = Colors.textPrimary
            )
        }

        // 🔘 Fullscreen Toggle
        IconButton(
            onClick = { isFullScreen = !isFullScreen },
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(12.dp)
                .background(
                    Colors.backgroundSecondary.copy(alpha = 0.85f),
                    CircleShape
                )
        ) {
            Icon(
                painter = painterResource(
                    id = if (isFullScreen)
                        R.drawable.icon_chevron_down_vector
                    else
                        R.drawable.icon_chevron_up_vector
                ),
                contentDescription = "Toggle Map Size",
                tint = Colors.textPrimary
            )
        }
    }
}


/* =====================================================================================
   MAP - DATA MODELS & HELPERS
===================================================================================== */


private data class TurnCue(
    val routeIndex: Int,          // index in route list
    val position: LatLng,         // where the turn occurs
    val deltaDegrees: Double,     // signed heading change
    val instruction: String       // "Turn left", "Turn right", etc.
)

private data class NavState(
    val nextTurn: TurnCue? = null,
    val distanceToNextTurnM: Double = Double.POSITIVE_INFINITY,
    val isOffRoute: Boolean = false
)

private fun normalize180(deg: Double): Double {
    var d = deg
    while (d > 180) d -= 360
    while (d < -180) d += 360
    return d
}

private fun classifyTurn(deltaDeg: Double): String {
    val a = kotlin.math.abs(deltaDeg)
    return when {
        a < 20 -> "Continue straight"
        deltaDeg > 0 -> { // right turn (clockwise heading increase)
            when {
                a < 45 -> "Bear right"
                a < 120 -> "Turn right"
                else -> "Sharp right"
            }
        }
        else -> { // left turn
            when {
                a < 45 -> "Bear left"
                a < 120 -> "Turn left"
                else -> "Sharp left"
            }
        }
    }
}

/**
 * Turn detection:
 * - Walk route points
 * - Compute heading changes
 * - If change exceeds threshold, record a turn cue at that vertex
 */
private fun buildTurnCues(
    route: List<LatLng>,
    minTurnAngleDeg: Double = 28.0,
    minSpacingMeters: Double = 35.0
): List<TurnCue> {
    if (route.size < 5) return emptyList()

    val cues = mutableListOf<TurnCue>()
    var lastCuePos: LatLng? = null

    for (i in 2 until route.size - 2) {
        val p0 = route[i - 2]
        val p1 = route[i]
        val p2 = route[i + 2]

        val h1 = SphericalUtil.computeHeading(p0, p1)   // -180..180
        val h2 = SphericalUtil.computeHeading(p1, p2)

        val delta = normalize180(h2 - h1)
        val absDelta = kotlin.math.abs(delta)

        if (absDelta >= minTurnAngleDeg) {
            val pos = route[i]
            val tooClose = lastCuePos?.let { SphericalUtil.computeDistanceBetween(it, pos) < minSpacingMeters } ?: false
            if (!tooClose) {
                val instr = classifyTurn(delta)
                cues += TurnCue(
                    routeIndex = i,
                    position = pos,
                    deltaDegrees = delta,
                    instruction = instr
                )
                lastCuePos = pos
            }
        }
    }

    return cues
}

/**
 * Find the closest route index to current position.
 * This is O(n) but usually fine for typical route lengths.
 * (Later you can optimize by searching near lastIndex.)
 */
private fun closestRouteIndex(
    current: LatLng,
    route: List<LatLng>
): Int {
    var bestIdx = 0
    var bestDist = Double.POSITIVE_INFINITY

    for (i in route.indices) {
        val d = SphericalUtil.computeDistanceBetween(current, route[i])
        if (d < bestDist) {
            bestDist = d
            bestIdx = i
        }
    }
    return bestIdx
}

/**
 * Pick the next turn cue whose routeIndex is ahead of the runner (by index).
 */
private fun computeNavState(
    current: LatLng,
    route: List<LatLng>,
    cues: List<TurnCue>
): NavState {
    if (route.isEmpty() || cues.isEmpty()) return NavState()

    val idx = closestRouteIndex(current, route)
    val next = cues.firstOrNull { it.routeIndex > idx } ?: return NavState()

    val dist = SphericalUtil.computeDistanceBetween(current, next.position)
    return NavState(nextTurn = next, distanceToNextTurnM = dist)
}

/* =====================================================================================
   MAP - NEXT TURN HUD OVERLAY COMPOSABLE
===================================================================================== */

@Composable
private fun NextTurnOverlay(
    nav: NavState,
    modifier: Modifier = Modifier
) {
    if (nav.isOffRoute) {
        Box(
            modifier = modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.lg)
                .clip(RoundedCornerShape(16.dp))
                .background(Colors.warning.copy(alpha = 0.92f))
                .padding(12.dp)
        ) {
            Text(
                text = "Off route — head back towards the line",
                style = AppTextStyles.body,
                color = Colors.buttonText,
                fontWeight = FontWeight.Bold
            )
        }
        return
    }
    val turn = nav.nextTurn ?: return
    val dist = nav.distanceToNextTurnM

    // If straight, no arrow needed — but you can still show instruction.
    val show = dist.isFinite() && dist <= 350.0
    if (!show) return

    // Use signed delta to rotate a "straight arrow" into left/right feel.
    // If you have dedicated turn-left/turn-right assets, swap icons instead.
    val rotation = when {
        turn.instruction.contains("left", ignoreCase = true) -> -90f
        turn.instruction.contains("right", ignoreCase = true) -> 90f
        else -> 0f
    }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg)
            .clip(RoundedCornerShape(16.dp))
            .background(Colors.backgroundSecondary.copy(alpha = 0.88f))
            .padding(12.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {

            Icon(
                painter = painterResource(id = R.drawable.icon_navigation_vector), // replace with a big arrow icon if you have it
                contentDescription = null,
                tint = Colors.primary,
                modifier = Modifier
                    .size(28.dp)
                    .graphicsLayer { rotationZ = rotation }
            )

            Spacer(modifier = Modifier.width(10.dp))

            Column(Modifier.weight(1f)) {
                Text(
                    text = turn.instruction,
                    style = AppTextStyles.body,
                    color = Colors.textPrimary,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "${dist.toInt()} m",
                    style = AppTextStyles.caption,
                    color = Colors.textMuted
                )
            }
        }
    }
}


/* =====================================================================================
   HELPERS / HEURISTICS (safe placeholders until you wire real Garmin signals)
===================================================================================== */

private fun parsePaceToSeconds(pace: String): Int {
    val parts = pace.split(":")
    if (parts.size != 2) return 0
    val m = parts[0].toIntOrNull() ?: return 0
    val s = parts[1].toIntOrNull() ?: return 0
    return m * 60 + s
}

private fun paceZone(paceSec: Int): Int {
    if (paceSec <= 0) return 1
    return when {
        paceSec >= 420 -> 1
        paceSec >= 360 -> 2
        paceSec >= 315 -> 3
        paceSec >= 270 -> 4
        else -> 5
    }
}

private fun paceZoneLabel(zone: Int): String {
    return when (zone) {
        1 -> "RECOVERY"
        2 -> "EASY"
        3 -> "TEMPO"
        4 -> "THRESHOLD"
        else -> "SPEED"
    }
}

private fun paceIntensity(paceSec: Int): Float {
    val slow = 480f
    val fast = 240f
    val p = paceSec.toFloat().coerceIn(fast, slow)
    return 1f - ((p - fast) / (slow - fast))
}

private fun computeVo2Proxy(paceSec: Int, hr: Int): Float {
    val pace = paceIntensity(paceSec)
    val hrNorm = if (hr <= 0) 0.45f else ((hr - 90f) / 90f).coerceIn(0f, 1f)
    return (0.65f * pace + 0.35f * hrNorm).coerceIn(0f, 1f)
}

private fun vo2Label(v: Float): String {
    val x = v.coerceIn(0f, 1f)
    return when {
        x >= 0.82f -> "Very strong aerobic output"
        x >= 0.62f -> "Strong aerobic output"
        x >= 0.42f -> "Moderate aerobic output"
        else -> "Easy aerobic output"
    }
}

private fun computePerformanceScore(distanceKm: Float, paceSec: Int, cadence: Int, hr: Int): Int {
    val distanceScore = (distanceKm / 10f).coerceIn(0f, 1f)
    val paceScore = paceIntensity(paceSec)
    val cadenceScore = if (cadence <= 0) 0.5f else ((cadence - 140f) / 40f).coerceIn(0f, 1f)
    val hrScore = if (hr <= 0) 0.55f else ((hr - 110f) / 60f).coerceIn(0f, 1f)
    val combined = 0.25f * distanceScore + 0.40f * paceScore + 0.20f * cadenceScore + 0.15f * hrScore
    return (combined * 100f).toInt().coerceIn(0, 100)
}

private fun computeFatigueProxy(hr: Int?, effortPercent: Float, cadence: Int?): Int {
    val hrNorm = ((hr ?: 120) - 100) / 80f
    val cadNorm = if ((cadence ?: 0) <= 0) 0.5f else ((cadence!! - 150f) / 40f)
    val v = 0.55f * effortPercent + 0.30f * hrNorm.coerceIn(0f, 1f) + 0.15f * (1f - cadNorm.coerceIn(0f, 1f))
    return (v.coerceIn(0f, 1f) * 100f).toInt()
}

private fun computeStabilityProxy(cadence: Int?, paceSec: Int?): Int {
    // Placeholder: higher cadence + faster stable pace implies better stability.
    val cad = (cadence ?: 160).coerceIn(130, 190)
    val cadScore = ((cad - 140) / 50f).coerceIn(0f, 1f)
    val paceScore = paceSec?.let { paceIntensity(it) } ?: 0.55f
    return ((0.55f * cadScore + 0.45f * paceScore) * 100f).toInt()
}

@Composable
internal fun RunSavingOverlay(activityType: String = "run") {
    val isWalk = activityType.lowercase() == "walk"
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Colors.backgroundRoot),
        contentAlignment = Alignment.Center
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Spacing.xl)
        ) {
            // Animated loading indicator with pulsing ring effect
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.size(120.dp)
            ) {
                // Outer pulsing ring
                val infiniteTransition = rememberInfiniteTransition(label = "runSaving")
                val scale by infiniteTransition.animateFloat(
                    initialValue = 0.8f,
                    targetValue = 1.2f,
                    animationSpec = infiniteRepeatable(
                        animation = tween(1000, easing = LinearEasing),
                        repeatMode = RepeatMode.Reverse
                    ),
                    label = "scale"
                )
                val alpha by infiniteTransition.animateFloat(
                    initialValue = 0.3f,
                    targetValue = 0.8f,
                    animationSpec = infiniteRepeatable(
                        animation = tween(1000, easing = LinearEasing),
                        repeatMode = RepeatMode.Reverse
                    ),
                    label = "alpha"
                )
                
                Canvas(modifier = Modifier.size(100.dp)) {
                    drawCircle(
                        color = Colors.primary.copy(alpha = alpha),
                        radius = size.minDimension / 2 * scale,
                        style = androidx.compose.ui.graphics.drawscope.Stroke(width = 4.dp.toPx())
                    )
                }
                
                // Inner progress indicator
                CircularProgressIndicator(
                    modifier = Modifier.size(60.dp),
                    color = Colors.primary,
                    strokeWidth = 4.dp
                )
            }
            
            // Saving text
            Text(
                text = if (isWalk) "Walk Saving" else "Run Saving",
                style = MaterialTheme.typography.headlineMedium,
                color = Colors.textPrimary
            )

            // Processing your run/walk data text
            Text(
                text = "We are processing your ${if (isWalk) "walk" else "run"} data",
                style = MaterialTheme.typography.bodyLarge,
                color = Colors.textSecondary
            )
        }
    }
}

/**
 * Phased-session strip: "REP 2 OF 4 · 210 m left", a progress bar through the current entry,
 * the target pace on work entries and what comes next. Work entries are red-tinted, recoveries,
 * warm-up and cool-down green. iOS `PhaseStripView` (HomeScreens.swift) mirrors it.
 */
/**
 * "HEART RATE 138 · EASY 124–145" with where live heart rate sits in the range (2026-12-18).
 * Green in range, amber above, blue below; for heart-rate-led sessions the line under it says
 * what to do, the same rule the coach follows (server/hr-led-coaching.ts). iOS `HrBandStripView`
 * in HomeScreens.swift: change both together.
 */
@Composable
fun HrBandStrip(
    band: live.airuncoach.airuncoach.service.RunTrackingService.Companion.HrBandState,
    heartRate: Int,
    modifier: Modifier = Modifier
) {
    val min = band.minBpm
    val max = band.maxBpm
    val status = when {
        heartRate <= 0 -> 0
        heartRate > max -> 1
        min != null && heartRate < min -> -1
        else -> 0
    }
    val tint = when {
        heartRate <= 0 -> Colors.textMuted
        status > 0 -> Color(0xFFFFB300)
        status < 0 -> Color(0xFF42A5F5)
        else -> Color(0xFF4CAF50)
    }
    val range = if (min != null) "$min–$max" else "under $max"
    val advice = when {
        heartRate <= 0 -> "Waiting for heart rate"
        status > 0 -> if (band.hrLed) "Above range: ease off, walk the climbs if you need to" else "Above range"
        status < 0 -> if (band.hrLed) "Below range: that's fine, keep it comfortable" else "Below range"
        else -> if (band.hrLed) "In range: pace doesn't matter today" else "In range"
    }
    Card(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(Spacing.md),
        colors = CardDefaults.cardColors(containerColor = tint.copy(alpha = 0.14f))
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.md, vertical = 10.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = "HEART RATE ${if (heartRate > 0) heartRate else "--"}",
                    color = tint, fontWeight = FontWeight.Bold, fontSize = 15.sp, letterSpacing = 0.5.sp,
                    modifier = Modifier.weight(1f)
                )
                Text(text = "${band.effortName} $range", color = Colors.textPrimary, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
            }
            if (min != null && heartRate > 0) {
                Spacer(modifier = Modifier.height(6.dp))
                // Range shown in the middle half of the bar, with room either side.
                val span = (max - min).coerceAtLeast(1)
                val lo = min - span / 2f
                val hi = max + span / 2f
                val pos = ((heartRate - lo) / (hi - lo)).coerceIn(0f, 1f)
                Box(modifier = Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(4.dp)).background(Colors.backgroundTertiary.copy(alpha = 0.4f))) {
                    Row(modifier = Modifier.fillMaxSize()) {
                        Spacer(Modifier.weight(0.25f))
                        Box(Modifier.weight(0.5f).fillMaxHeight().background(Color(0xFF4CAF50).copy(alpha = 0.45f)))
                        Spacer(Modifier.weight(0.25f))
                    }
                    Row(modifier = Modifier.fillMaxSize()) {
                        if (pos > 0f) Spacer(Modifier.weight(pos))
                        Box(Modifier.width(4.dp).fillMaxHeight().background(tint))
                        if (pos < 1f) Spacer(Modifier.weight(1f - pos))
                    }
                }
            }
            Spacer(modifier = Modifier.height(4.dp))
            Text(text = advice, color = Colors.textSecondary, fontSize = 12.sp)
        }
    }
}

@Composable
fun PhaseStrip(
    state: live.airuncoach.airuncoach.service.RunTrackingService.Companion.PhaseStripState,
    modifier: Modifier = Modifier
) {
    val tint = when {
        state.finished -> Colors.primary
        state.isWork -> Colors.error
        else -> Color(0xFF4CAF50)
    }
    Card(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(Spacing.md),
        colors = CardDefaults.cardColors(containerColor = tint.copy(alpha = 0.14f))
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.md, vertical = 10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = state.label,
                    color = tint,
                    fontWeight = FontWeight.Bold,
                    fontSize = 15.sp,
                    letterSpacing = 0.5.sp,
                    modifier = Modifier.weight(1f)
                )
                if (state.remaining.isNotEmpty()) {
                    Text(
                        text = state.remaining,
                        color = Colors.textPrimary,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 15.sp
                    )
                }
            }
            if (!state.finished) {
                Spacer(modifier = Modifier.height(6.dp))
                LinearProgressIndicator(
                    progress = { state.progress },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(5.dp)
                        .clip(RoundedCornerShape(3.dp)),
                    color = tint,
                    trackColor = Colors.textMuted.copy(alpha = 0.2f)
                )
            }
            val footer = listOfNotNull(
                state.targetPace?.let { "Target $it" },
                state.next?.let { "Next: $it" }
            )
            if (footer.isNotEmpty()) {
                Spacer(modifier = Modifier.height(6.dp))
                Row(modifier = Modifier.fillMaxWidth()) {
                    Text(
                        text = footer.first(),
                        color = Colors.textSecondary,
                        fontSize = 12.sp,
                        modifier = Modifier.weight(1f)
                    )
                    if (footer.size > 1) {
                        Text(text = footer[1], color = Colors.textSecondary, fontSize = 12.sp)
                    }
                }
            }
        }
    }
}

/**
 * Interval phase display showing current rep, phase (work/recovery), and progress
 */
@Composable
fun IntervalPhaseDisplay(
    intervalPhase: IntervalPhase?,
    modifier: Modifier = Modifier
) {
    if (intervalPhase == null) return

    val phaseLabel = if (intervalPhase.isWorkPhase) "WORK" else "RECOVERY"
    val phaseColor = if (intervalPhase.isWorkPhase) Colors.error else Color(0xFF4CAF50)

    Card(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.md),
        shape = RoundedCornerShape(Spacing.md),
        colors = CardDefaults.cardColors(containerColor = phaseColor.copy(alpha = 0.12f))
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(Spacing.md),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            // Rep counter
            Text(
                text = "Rep ${intervalPhase.currentInterval}",
                style = AppTextStyles.body,
                color = phaseColor,
                fontWeight = FontWeight.Bold,
                fontSize = 16.sp
            )

            Spacer(modifier = Modifier.height(Spacing.sm))

            // Phase label
            Text(
                text = phaseLabel,
                style = AppTextStyles.caption,
                color = Colors.textSecondary,
                fontSize = 12.sp
            )

            Spacer(modifier = Modifier.height(Spacing.md))

            // Progress bar
            val distanceValue = intervalPhase.distanceInCurrentPhase.toFloatOrNull() ?: 0f
            val targetValue = intervalPhase.phaseDurationTarget ?: 1f
            val progress = (distanceValue / targetValue).coerceIn(0f, 1f)

            LinearProgressIndicator(
                progress = { progress },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(6.dp)
                    .clip(RoundedCornerShape(3.dp)),
                color = phaseColor,
                trackColor = Colors.textMuted.copy(alpha = 0.2f)
            )

            Spacer(modifier = Modifier.height(Spacing.sm))

            // Distance / Target display
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "${intervalPhase.distanceInCurrentPhase}km",
                    style = AppTextStyles.body,
                    color = Colors.textPrimary,
                    fontSize = 14.sp
                )

                val targetDisplay = String.format(java.util.Locale.US, "%.2f", intervalPhase.phaseDurationTarget ?: 0f)
                Text(
                    text = "/ ${targetDisplay}km",
                    style = AppTextStyles.caption,
                    color = Colors.textSecondary,
                    fontSize = 12.sp
                )
            }

            // Target pace if available
            if (intervalPhase.targetPace != null) {
                Spacer(modifier = Modifier.height(Spacing.sm))
                Text(
                    text = "Target: ${intervalPhase.targetPace}/km",
                    style = AppTextStyles.caption,
                    color = Colors.textSecondary,
                    fontSize = 11.sp
                )
            }
        }
    }
}

/**
 * One-line group run indicator, styled like [LiveObserversPanel]: tells the runner they're
 * in a group run and how many people are in it, without listing every runner mid-run (the
 * full comparison lives on the Run Summary's Group Run tab).
 */
@Composable
fun GroupRunStatusPanel(
    participants: List<GroupRunParticipant>,
    modifier: Modifier = Modifier
) {
    // Accepted runners only — pending/declined invitees aren't part of the run.
    val runners = participants.filter { it.invitationStatus == "accepted" }
    val finishedCount = runners.count { it.effectiveRunStatus == "finished" }

    Card(
        modifier = modifier
            .fillMaxWidth()
            .padding(bottom = Spacing.sm),
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.md, vertical = 12.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(
                    painter = painterResource(R.drawable.icon_people_vector),
                    contentDescription = null,
                    tint = Colors.primary,
                    modifier = Modifier.size(16.dp)
                )
                Text(
                    text = "GROUP RUN",
                    style = AppTextStyles.small.copy(
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 1.5.sp
                    ),
                    color = Colors.primary
                )
            }

            Text(
                text = buildString {
                    // Before the first poll returns there's nothing to count yet.
                    if (runners.isEmpty()) append("Connecting…")
                    else append(if (runners.size == 1) "1 runner" else "${runners.size} runners")
                    if (finishedCount > 0) append(" · $finishedCount finished")
                },
                style = AppTextStyles.small.copy(fontWeight = FontWeight.Medium),
                color = Colors.textPrimary
            )
        }
    }
}

// ── Live Tracking Error Panel ─────────────────────────────────────────────────

/**
 * Shown on the run screen when the live session couldn't be created or observer
 * invites failed to send. Styled like [SyncStatusIndicator] but in the error colour.
 */
@Composable
fun LiveTrackingErrorPanel(
    message: String,
    modifier: Modifier = Modifier
) {
    Card(
        modifier = modifier
            .fillMaxWidth()
            .padding(bottom = Spacing.sm),
        colors = CardDefaults.cardColors(
            containerColor = Colors.error.copy(alpha = 0.15f),
            contentColor = Colors.error
        ),
        shape = RoundedCornerShape(8.dp)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(Spacing.sm),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.sm)
        ) {
            Icon(
                painter = painterResource(R.drawable.icon_people_vector),
                contentDescription = null,
                tint = Colors.error,
                modifier = Modifier.size(16.dp)
            )
            Text(
                text = message,
                style = AppTextStyles.body,
                fontSize = 12.sp,
                color = Colors.error
            )
        }
    }
}

// ── Live Observers Panel ───────────────────────────────────────────────────────

/**
 * Shows a "LIVE" badge and how many people are currently watching the run.
 * Appears on the run screen when live tracking is active.
 */
@Composable
fun LiveObserversPanel(
    observerCount: Int,
    modifier: Modifier = Modifier
) {
    // Pulsing animation for the red live dot
    val infiniteTransition = rememberInfiniteTransition(label = "live_pulse")
    val pulseAlpha by infiniteTransition.animateFloat(
        initialValue = 1f,
        targetValue = 0.3f,
        animationSpec = infiniteRepeatable(
            animation = tween(900, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulse_alpha"
    )

    Card(
        modifier = modifier
            .fillMaxWidth()
            .padding(bottom = Spacing.sm),
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.md, vertical = 12.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            // Left: pulsing red dot + "LIVE" label
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(10.dp)
                        .background(
                            color = Color(0xFFFF3B30).copy(alpha = pulseAlpha),
                            shape = CircleShape
                        )
                )
                Text(
                    text = "LIVE",
                    style = AppTextStyles.small.copy(
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 1.5.sp
                    ),
                    color = Color(0xFFFF3B30)
                )
                Text(
                    text = "Tracking active",
                    style = AppTextStyles.small,
                    color = Colors.textMuted
                )
            }

            // Right: observer count
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Icon(
                    painter = painterResource(R.drawable.icon_people_vector),
                    contentDescription = "Observers",
                    tint = Colors.textMuted,
                    modifier = Modifier.size(16.dp)
                )
                Text(
                    text = if (observerCount == 1) "1 watching" else "$observerCount watching",
                    style = AppTextStyles.small.copy(fontWeight = FontWeight.Medium),
                    color = if (observerCount > 0) Colors.textPrimary else Colors.textMuted
                )
            }
        }
    }
}

/** Runner's answer to the "AI coaching allowance used up" prompt shown before a session starts. */
enum class CoachingQuotaChoice { RunWithoutCoach, Upgrade, Cancel }
