@file:OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)

package live.airuncoach.airuncoach.ui.screens

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.DirectionsRun
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CloudDownload
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Map
import androidx.compose.material.icons.filled.OpenInBrowser
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.ShareLocation
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import live.airuncoach.airuncoach.R
import live.airuncoach.airuncoach.data.SessionManager
import live.airuncoach.airuncoach.domain.model.AiCoachingNote
import live.airuncoach.airuncoach.domain.model.KmSplit
import live.airuncoach.airuncoach.domain.model.ManualSessionStructure
import live.airuncoach.airuncoach.domain.model.SessionKind
import live.airuncoach.airuncoach.domain.model.SessionPhaseRecord
import live.airuncoach.airuncoach.domain.model.SessionTypeOption
import live.airuncoach.airuncoach.domain.model.SessionTypes
import live.airuncoach.airuncoach.ui.components.ConfigureSessionCard
import live.airuncoach.airuncoach.ui.components.ManualStructureDraft
import live.airuncoach.airuncoach.ui.components.SessionTypePickerRow
import live.airuncoach.airuncoach.domain.model.LatLng
import live.airuncoach.airuncoach.domain.model.LocationPoint
import live.airuncoach.airuncoach.domain.model.RunSession
import live.airuncoach.airuncoach.domain.model.TerrainType
import live.airuncoach.airuncoach.ui.components.OutlinedCtaButton
import live.airuncoach.airuncoach.ui.components.FreeTrialPromise
import live.airuncoach.airuncoach.viewmodel.AiAnalysisState
import com.google.android.gms.location.LocationServices
import com.google.maps.android.PolyUtil
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt
import live.airuncoach.airuncoach.ui.components.PrepareRunOnWatchButton
import live.airuncoach.airuncoach.ui.components.WatchSendState
import live.airuncoach.airuncoach.ui.theme.AppTextStyles
import live.airuncoach.airuncoach.ui.theme.BorderRadius
import live.airuncoach.airuncoach.ui.theme.Colors
import live.airuncoach.airuncoach.ui.theme.Spacing
import live.airuncoach.airuncoach.util.AppAnalytics
import kotlin.math.absoluteValue

/**
 * Feature-tour walkthrough offered as an option from [OnboardingSubscriptionScreen], covering
 * every major feature so a new user sees what the app actually does before landing cold on the
 * dashboard.
 *
 * Rebuilt 2026-09 after the first version's mock screens read as generic and nothing like the
 * real app (confirmed by the developer, not just a hunch). This version pulls its structure,
 * copy, icon resources (R.drawable.icon_*, the same assets the real screens use), and text
 * styles (AppTextStyles) directly from the real DashboardScreen.kt / ProfileScreen.kt /
 * InjuryManagementScreen.kt / MapMyRunSetupScreen.kt / RunSummaryScreen.kt — e.g. the real
 * button reads "RUN WITHOUT ROUTE" / "RUN WITH ROUTE" (all-caps), Profile groups settings under
 * "Social" / "Ai Coach" / "Profile" / "Settings" with "Health & Injuries" as its real label, and
 * the real run-summary tab row is "Ai Insights / Summary / Graphs / Data / Badges" — all of
 * which the previous version got wrong or approximated generically. Still fake data, no
 * ViewModels, no live backend calls — a faithful VISUAL clone, not the genuine screen — but
 * built to be recognizable as "yep that's my dashboard" rather than a generic mockup.
 *
 * Second pass (2026-09-12, after the developer flagged the Run Without Route and Run Summary
 * mocks as nothing like the real screens): both now compose the REAL screens' own building
 * blocks — MapMyRunSetupScreen's section composables, RunSummaryScreen's top bar + tab
 * contents — fed fabricated-but-realistic data (a full GPS loop near the user, splits, HR,
 * coaching notes). See MockRunSetupScreen and MockRunSummaryScreen. The tour ends on a
 * "Finish Tour" page.
 *
 * Third pass (2026-09-14): the Run With Route sequence (Dashboard → setup → generating →
 * route selection) was REMOVED. It drew three fabricated loops — a parametric ellipse with a
 * sine wobble — over genuine map tiles, and read as exactly what it was. The step is better
 * spent slowing down on Run Without a Route and actually showing what the setup screen can
 * do: MockRunSetupScreen now walks target time, in-run AI coaching, group runs and live
 * tracking, pulsing each control and scrolling it into view. Route generation is still
 * mentioned in the closing page's copy. Kept 1:1 with iOS's OnboardingTourScreen.swift.
 *
 * Fourth pass (2026-10-05), from the guest-tour funnel (guest_tour_sessions): ~75% of visitors
 * left within the first three pages, which were Dashboard → Profile → Connected Devices — setup
 * chores — while the coach briefing, live cue and AI debrief sat at pages 8-9 that almost nobody
 * reached. The tour now leads with the value: Dashboard (auto-advances) → run setup → run
 * session → run summary → AI Plans → closing page, six pages shown as "Step X of 6". The
 * Profile / Connected Devices / Health & Injuries steps were removed (the watch explanation
 * now lives in the watch-mode run session; pairing is mentioned on the closing page), and the
 * run summary no longer forces the Data → GPX → Strava path before letting you continue. In
 * the pre-login tour every page carries a "Create account" shortcut, and Skip asks whether to
 * create an account, keep touring or go back to the welcome screen. Kept 1:1 with iOS.
 *
 * Interactive steps use a self-contained mock screen driven by tapping the highlighted element
 * exactly as a real user would, matching a scripted guided-tour convention (Duolingo-style)
 * rather than free exploration. See MainScreen.kt's "onboarding_tour" route for how this is
 * reached via MainActivity.pendingDeepLink.
 *
 * Opens with a device-choice question (Garmin Watch / Phone only — Apple Watch is intentionally
 * not offered here, since it cannot pair with an Android phone at all, and Samsung Watch is held
 * back until the Wear OS companion is published; iOS's equivalent OnboardingTourScreen.swift
 * offers Apple Watch / Garmin Watch / Phone only) so later steps
 * can skip whichever watch-brand page doesn't apply, and the Run Without a Route step can
 * correctly show "Prepare for Watch" only for users who have a watch to prepare for.
 */
private enum class TourWatchChoice(val wireName: String) {
    GARMIN_WATCH("garmin_watch"), SAMSUNG_WATCH("samsung_watch"), PHONE_ONLY("phone_only")
}

private data class InfoPage(
    val icon: ImageVector,
    val title: String,
    val description: String,
)

/** Step 0 is the watch-choice screen; the paged tour is 1..TOUR_TOTAL_STEPS. */
private const val TOUR_TOTAL_STEPS = 0 + 5 + 1 // leadPages + INTERACTIVE_STEP_COUNT + tailPages
private const val TOUR_WATCH_CHOICE_STEP = 0

/**
 * Stable page names sent with each tour event so "furthest step" reads as a screen, not a
 * number. Keep in lockstep with leadPages()/InteractiveStep()/tailPages() and with the iOS
 * `tourStepName` — the two apps share the same 6-page tour. Compare across versions by NAME,
 * not number: the 2026-09-20..10-05 tour had 11 pages (dashboard_profile_tab,
 * profile_connected_devices, connected_devices, profile_injuries, injury_management, then these
 * at 6-11), and pre-2026-09-20 rows also carry the retired "goals_intro"/"ai_plans_intro".
 */
private fun tourStepName(step: Int): String = when (step) {
    TOUR_WATCH_CHOICE_STEP -> "watch_choice"
    1 -> "dashboard_run_without_route"
    2 -> "run_setup"
    3 -> "run_session"
    4 -> "run_summary"
    5 -> "ai_plans"
    6 -> "ready_to_run"
    else -> "step_$step"
}

/**
 * Fire-and-forget tour telemetry. Uses its own IO scope rather than a composable's, because the
 * "left" and "skipped" events are sent as the screen is going away and must outlive it.
 * Non-fatal: tracking must never block or crash the tour itself.
 */
/**
 * Everything the pre-login tour sends alongside each guest event so guest_tour_sessions
 * carries the same device detail users.* gets at register/login. Built once by
 * [OnboardingTourScreen] when it mounts in preview mode.
 */
private data class GuestTourContext(
    val deviceId: String,
    val timezone: String?,
    val country: String?,
    val device: live.airuncoach.airuncoach.network.model.DeviceInfo?,
)

@Volatile
private var guestTourContext: GuestTourContext? = null

/** The device the guest picked on the watch-choice screen, sent with every later guest event. */
@Volatile
private var guestTourWatchChoice: TourWatchChoice? = null

private fun buildGuestTourContext(context: android.content.Context): GuestTourContext = GuestTourContext(
    deviceId = live.airuncoach.airuncoach.util.InstallIdentity.id(context),
    timezone = java.util.TimeZone.getDefault().id,
    country = java.util.Locale.getDefault().country.ifBlank { null },
    device = try {
        val pkg = context.packageManager.getPackageInfo(context.packageName, 0)
        live.airuncoach.airuncoach.network.model.deviceInfo(appVersion = pkg.versionName ?: "unknown")
    } catch (e: Exception) {
        null
    },
)

private fun recordTourEvent(event: String, step: Int? = null) {
    // Pre-login preview: no user to attribute the event to, so it goes to the unauthenticated
    // guest endpoint keyed by install id instead (guest_tour_sessions) — that's how we count
    // downloads that tour without registering, and later whether they converted.
    if (!tourTelemetryEnabled) {
        val guest = guestTourContext ?: return
        kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.IO).launch {
            try {
                live.airuncoach.airuncoach.network.RetrofitClient.apiService.recordGuestTourEvent(
                    live.airuncoach.airuncoach.network.model.GuestTourEventRequest(
                        deviceId = guest.deviceId,
                        event = event,
                        step = step,
                        totalSteps = TOUR_TOTAL_STEPS,
                        stepName = step?.let(::tourStepName),
                        watchChoice = guestTourWatchChoice?.wireName,
                        timezone = guest.timezone,
                        country = guest.country,
                        device = guest.device,
                    )
                )
            } catch (e: Exception) {
                android.util.Log.w("OnboardingTourScreen", "Failed to record guest tour '$event' (non-fatal): ${e.message}")
            }
        }
        return
    }
    kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.IO).launch {
        try {
            live.airuncoach.airuncoach.network.RetrofitClient.apiService.recordOnboardingTourEvent(
                live.airuncoach.airuncoach.network.model.OnboardingTourEventRequest(
                    event = event,
                    step = step,
                    totalSteps = TOUR_TOTAL_STEPS,
                    stepName = step?.let(::tourStepName),
                )
            )
        } catch (e: Exception) {
            android.util.Log.w("OnboardingTourScreen", "Failed to record tour '$event' (non-fatal): ${e.message}")
        }
    }
}

/**
 * Process-wide switch for the tour's telemetry + authenticated fetches, set by [OnboardingTourScreen]
 * from its `isPreLogin` flag. Module-level rather than threaded through every mock screen because
 * recordTourEvent() is deliberately scope-free (see its doc) and has no composable context.
 */
@Volatile
private var tourTelemetryEnabled = true

@Composable
fun OnboardingTourScreen(
    onFinish: () -> Unit,
    /**
     * True when reached from the fresh-install welcome (RootNavigationGraph's
     * "onboarding_tour_preview") rather than from a signed-in session: no telemetry, no
     * authenticated fetches, and the closing page's CTA becomes "Start My Free Trial"
     * ([onCreateAccount]) instead of "Finish Tour".
     */
    isPreLogin: Boolean = false,
    onCreateAccount: () -> Unit = onFinish,
) {
    tourTelemetryEnabled = !isPreLogin
    val context = LocalContext.current
    if (isPreLogin) {
        guestTourContext = remember { buildGuestTourContext(context) }
    }
    var watchChoice by remember { mutableStateOf<TourWatchChoice?>(null) }
    guestTourWatchChoice = watchChoice
    // Where the user currently is, for the "left" event below. 0 until a watch is chosen.
    var currentStep by remember { mutableIntStateOf(TOUR_WATCH_CHOICE_STEP) }

    // Fires once, on first composition — "started" means the tour screen was actually reached,
    // not just the "Take a tour" button tapped (permission/consent steps can intervene between
    // the tap and this screen mounting). Server preserves the first occurrence, so this is safe
    // to call every time the screen mounts.
    LaunchedEffect(Unit) { recordTourEvent("started", TOUR_WATCH_CHOICE_STEP) }

    // Skip. Signed in, it just ends the tour. Pre-login, it first offers the account (the
    // whole point of the preview) — "skip_prompt" records that the offer was seen, and only
    // "Back to welcome" counts as the visitor actually skipping.
    var showLeavePrompt by remember { mutableStateOf(false) }
    val skipTour: () -> Unit = {
        AppAnalytics.logEvent(context, AppAnalytics.Event.ONBOARDING_TOUR_SKIPPED)
        recordTourEvent("skipped", currentStep)
        onFinish()
    }
    val requestSkip: () -> Unit = {
        if (isPreLogin) {
            recordTourEvent("skip_prompt", currentStep)
            showLeavePrompt = true
        } else {
            skipTour()
        }
    }
    // Pre-login "Create account" shortcut, available on every page.
    val createAccountNow: () -> Unit = {
        recordTourEvent("create_account", currentStep)
        onCreateAccount()
    }

    // "left": the app was backgrounded or closed mid-tour. ON_STOP fires for home/recents/
    // swipe-away (a hard kill can pre-empt the request — the server then shows the last
    // 'step' with no completion, which reads the same way). Disposed when the tour finishes,
    // so completing or skipping never also reports a "left".
    val lifecycleOwner = androidx.compose.ui.platform.LocalLifecycleOwner.current
    androidx.compose.runtime.DisposableEffect(lifecycleOwner) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_STOP) recordTourEvent("left", currentStep)
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    if (watchChoice == null) {
        WatchChoiceScreen(
            onChoose = { watchChoice = it },
            isPreLogin = isPreLogin,
            topBar = { TourTopBar(progress = null, isPreLogin = isPreLogin, onCreateAccount = createAccountNow, onSkip = requestSkip) },
        )
    } else {
        TourStepController(
            watchChoice = watchChoice!!,
            onStepShown = { currentStep = it },
            onFinish = onFinish,
            isPreLogin = isPreLogin,
            onCreateAccount = onCreateAccount,
            topBar = { progress ->
                TourTopBar(progress = progress, isPreLogin = isPreLogin, onCreateAccount = createAccountNow, onSkip = requestSkip)
            },
        )
    }

    if (showLeavePrompt) {
        AlertDialog(
            onDismissRequest = { showLeavePrompt = false },
            containerColor = Colors.backgroundSecondary,
            title = { Text("Leave the tour?", color = Colors.textPrimary, fontWeight = FontWeight.Bold) },
            text = {
                Text(
                    "Start your 30-day free trial and your AI coach will be ready for your next run. No credit card needed, and nothing to cancel later.",
                    color = Colors.textSecondary,
                )
            },
            confirmButton = {
                Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.xs)) {
                    Button(
                        onClick = { showLeavePrompt = false; createAccountNow() },
                        modifier = Modifier.fillMaxWidth(),
                        colors = ButtonDefaults.buttonColors(containerColor = Colors.primary, contentColor = Colors.buttonText),
                        shape = RoundedCornerShape(BorderRadius.lg),
                    ) { Text("Start My Free Trial", fontWeight = FontWeight.Bold) }
                    TextButton(onClick = { showLeavePrompt = false }, modifier = Modifier.fillMaxWidth()) {
                        Text("Keep touring", color = Colors.primary, fontWeight = FontWeight.SemiBold)
                    }
                    TextButton(onClick = { showLeavePrompt = false; skipTour() }, modifier = Modifier.fillMaxWidth()) {
                        Text("Back to welcome", color = Colors.textSecondary)
                    }
                }
            },
        )
    }
}

/**
 * Top bar shared by the watch-choice screen and every tour page: progress on the left ("Step 2
 * of 6" — eleven dots read as "lots more to go"), Skip on the right, and in the pre-login tour a
 * "Create account" shortcut beside it so a visitor who's already convinced never has to sit
 * through the rest to sign up.
 */
@Composable
private fun TourTopBar(progress: String?, isPreLogin: Boolean, onCreateAccount: () -> Unit, onSkip: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.lg, vertical = Spacing.md),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(progress ?: "", style = AppTextStyles.small.copy(fontWeight = FontWeight.SemiBold), color = Colors.textSecondary)
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (isPreLogin) {
                OutlinedButton(
                    onClick = onCreateAccount,
                    border = BorderStroke(1.dp, Colors.primary),
                    shape = RoundedCornerShape(percent = 50),
                    contentPadding = PaddingValues(horizontal = Spacing.md, vertical = 4.dp),
                    modifier = Modifier.height(32.dp),
                ) {
                    Text("Try free", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = Colors.primary)
                }
            }
            TextButton(onClick = onSkip) {
                Text("Skip", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Colors.textSecondary)
            }
        }
    }
}

@Composable
private fun WatchChoiceScreen(
    onChoose: (TourWatchChoice) -> Unit,
    isPreLogin: Boolean = false,
    topBar: @Composable () -> Unit,
) {
    Column(modifier = Modifier.fillMaxSize().background(Colors.backgroundRoot)) {
        topBar()
        Column(
            modifier = Modifier.fillMaxSize().padding(horizontal = Spacing.xl),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Text(
                text = "How will you run with Ai Run Coach?",
                fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Colors.textPrimary,
                textAlign = TextAlign.Center,
            )
            Spacer(modifier = Modifier.height(Spacing.sm))
            Text(
                text = "We'll tailor the rest of this tour to what you're using.",
                fontSize = 14.sp, color = Colors.textSecondary, textAlign = TextAlign.Center,
            )
            Spacer(modifier = Modifier.height(Spacing.xl))
            WatchChoiceOption(R.drawable.icon_watch_vector, "Garmin Watch") { onChoose(TourWatchChoice.GARMIN_WATCH) }
            Spacer(modifier = Modifier.height(Spacing.sm))
            // Samsung Watch deliberately not offered yet (2026-09-12): the Wear OS companion
            // (`wear/`) isn't published on Google Play / Galaxy Store, so a user who picked it
            // would be toured through a device they can't actually pair. TourWatchChoice
            // .SAMSUNG_WATCH stays so re-adding the option is a one-liner once it ships.
            WatchChoiceOption(R.drawable.icon_profile_vector, "Phone only") { onChoose(TourWatchChoice.PHONE_ONLY) }
            if (isPreLogin) {
                // The no-card trial is the main reason to sign up rather than bounce — say it
                // up front, not only on the closing page most visitors never reach.
                Spacer(modifier = Modifier.height(Spacing.xxl))
                FreeTrialPromise(compact = true)
            }
        }
    }
}

@Composable
private fun WatchChoiceOption(iconRes: Int, label: String, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .border(BorderStroke(1.dp, Colors.primary.copy(alpha = 0.3f)), RoundedCornerShape(BorderRadius.lg))
            .clickable(onClick = onClick)
            .padding(horizontal = Spacing.lg, vertical = Spacing.lg),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(id = iconRes), contentDescription = null, tint = Colors.primary, modifier = Modifier.size(24.dp))
        Spacer(modifier = Modifier.width(Spacing.md))
        Text(label, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Colors.textPrimary)
    }
}

// ── Step sequence ────────────────────────────────────────────────────────────────────────────
// Info pages are split into "lead" (before the interactive sequence) and "tail" (after it), so
// the controller can interleave the two — see TourStepController's `when`.

// Empty since 2026-09-20: the tour used to open on two static "Set Your Goals" / "AI Training
// Plans" info pages before the first interactive step. They added nothing a user couldn't get
// from the interactive Dashboard/AI Plans steps that follow, and cost two taps before anything
// happened, so the tour now starts straight on the Dashboard. Kept as a (now empty) list rather
// than deleted so the lead/interactive/tail interleaving in TourStepController still reads the
// same and a lead page can be reintroduced without restructuring. Kept 1:1 with iOS.
private fun leadPages(): List<InfoPage> = emptyList()

private fun tailPages(watchChoice: TourWatchChoice): List<InfoPage> = listOf(
    // Closing page — reached only after the interactive sequence. Its button
    // reads "Finish Tour" (InfoPageContent's isLast), which is what actually ends the tour.
    // Watch users get the pairing pointer here now that the Connected Devices step is gone.
    InfoPage(
        Icons.AutoMirrored.Filled.DirectionsRun, "You're Ready to Run",
        "That's the tour. Set a goal, start a free run or a session like intervals, or generate a route from your Dashboard whenever you're ready. Run with friends in a group run, or let them follow you live. Your AI coach is with you every step of the way." +
            when (watchChoice) {
                TourWatchChoice.GARMIN_WATCH -> "\n\nPair your Garmin from Profile → Connected Devices and the app walks you through installing the watch app."
                TourWatchChoice.SAMSUNG_WATCH -> "\n\nPair your Galaxy Watch from Profile → Connected Devices."
                TourWatchChoice.PHONE_ONLY -> ""
            },
    ),
)

/** Total interactive steps between the lead and tail info pages — see the `when` in TourStepController. */
private const val INTERACTIVE_STEP_COUNT = 5

@Composable
private fun TourStepController(
    watchChoice: TourWatchChoice,
    /** Reports the 1-based tour page now on screen (for the parent's "left" tracking). */
    onStepShown: (Int) -> Unit,
    onFinish: () -> Unit,
    isPreLogin: Boolean = false,
    onCreateAccount: () -> Unit = onFinish,
    /** [TourTopBar], given the "Step X of N" label. */
    topBar: @Composable (String) -> Unit,
) {
    val context = LocalContext.current
    val lead = remember { leadPages() }
    val tail = remember { tailPages(watchChoice) }
    val totalSteps = lead.size + INTERACTIVE_STEP_COUNT + tail.size
    var step by remember { mutableIntStateOf(0) }
    // What the runner set up on the setup step, carried to the run screen and the summary.
    var chosen by remember { mutableStateOf(TourChosen(SessionTypes.FREE_RUN, null)) }

    // One "step" event per page shown (step is 0-based here, 1-based on the wire — 0 is the
    // watch-choice screen). This is what answers "how far did they get?".
    LaunchedEffect(step) {
        onStepShown(step + 1)
        recordTourEvent("step", step + 1)
    }

    fun advance() {
        if (step >= totalSteps - 1) {
            AppAnalytics.logEvent(context, AppAnalytics.Event.ONBOARDING_TOUR_COMPLETED)
            if (isPreLogin) {
                // Preview from the fresh-install welcome: the natural end is the sign-up
                // form. Don't mark the (not-yet-existing) account's tour as completed — the
                // real post-onboarding tour offer should still stand once they have one.
                recordTourEvent("completed", totalSteps)
                recordTourEvent("create_account", totalSteps)
                onCreateAccount()
                return
            }
            // Only fires on reaching the natural end (this branch) — never on Skip — so
            // the completed timestamp genuinely means "finished the tour," not "opened it."
            SessionManager(context).setOnboardingTourCompleted()
            recordTourEvent("completed", totalSteps)
            onFinish()
        } else {
            step += 1
        }
    }

    Column(modifier = Modifier.fillMaxSize().background(Colors.backgroundRoot)) {
        topBar("Step ${step + 1} of $totalSteps")

        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            val interactiveIndex = step - lead.size
            when {
                step < lead.size -> InfoPageContent(lead[step], onNext = ::advance, isLast = false)
                interactiveIndex in 0 until INTERACTIVE_STEP_COUNT -> InteractiveStep(
                    index = interactiveIndex,
                    watchChoice = watchChoice,
                    chosen = chosen,
                    onChosen = { chosen = it },
                    onAdvance = ::advance,
                )
                else -> {
                    val tailIndex = step - lead.size - INTERACTIVE_STEP_COUNT
                    InfoPageContent(
                        tail[tailIndex], onNext = ::advance, isLast = step == totalSteps - 1,
                        lastLabel = if (isPreLogin) "Start My Free Trial" else "Finish Tour",
                        footer = if (isPreLogin) ({ FreeTrialPromise() }) else null,
                    )
                }
            }
        }
    }
}

@Composable
private fun InfoPageContent(
    page: InfoPage,
    onNext: () -> Unit,
    isLast: Boolean,
    lastLabel: String = "Finish Tour",
    /** Extra content under the description — the pre-login closing page's free-trial promise. */
    footer: (@Composable () -> Unit)? = null,
) {
    Column(modifier = Modifier.fillMaxSize()) {
        // Scrolls (the closing page's footer can outgrow a small screen) but still centres the
        // content when it fits — min height = the viewport.
        BoxWithConstraints(modifier = Modifier.weight(1f).fillMaxWidth()) {
        Column(
            modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                .heightIn(min = maxHeight).padding(horizontal = Spacing.xl),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Box(
                modifier = Modifier.size(96.dp).background(Colors.primary.copy(alpha = 0.12f), CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Icon(page.icon, contentDescription = null, tint = Colors.primary, modifier = Modifier.size(44.dp))
            }
            Spacer(modifier = Modifier.height(Spacing.xl))
            Text(page.title, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Colors.textPrimary, textAlign = TextAlign.Center)
            Spacer(modifier = Modifier.height(Spacing.md))
            Text(page.description, fontSize = 15.sp, color = Colors.textSecondary, textAlign = TextAlign.Center, lineHeight = 22.sp)
            if (footer != null) {
                Spacer(modifier = Modifier.height(Spacing.xl))
                footer()
            }
        }
        }
        Button(
            onClick = onNext,
            modifier = Modifier.fillMaxWidth().height(56.dp).padding(horizontal = Spacing.lg).padding(bottom = Spacing.xl),
            colors = ButtonDefaults.buttonColors(containerColor = Colors.primary, contentColor = Colors.buttonText),
            shape = RoundedCornerShape(BorderRadius.lg),
        ) {
            Text(if (isLast) lastLabel else "Next", fontWeight = FontWeight.Bold, fontSize = 16.sp)
        }
    }
}

// ── Interactive mock-screen steps ───────────────────────────────────────────────────────────
//
// Fake data, no ViewModels, no network calls, but built from the real screens' actual structure,
// copy, icon resources, and text styles — see the file-level doc comment above for what changed
// and why. Only the highlighted element responds to taps, matching a scripted guided-tour
// convention (Duolingo-style) rather than free exploration.

/** The session the runner set up on the tour's setup step (reps only for a REPS type). */
private data class TourChosen(val type: SessionTypeOption, val structure: ManualSessionStructure?)

@Composable
private fun InteractiveStep(
    index: Int, watchChoice: TourWatchChoice, chosen: TourChosen, onChosen: (TourChosen) -> Unit, onAdvance: () -> Unit,
) {
    when (index) {
        0 -> MockDashboardScreen(onRunWithoutRoute = onAdvance)
        1 -> MockRunSetupScreen(watchChoice = watchChoice, onChosen = onChosen, onProceed = onAdvance)
        2 -> MockRunSessionScreen(watchChoice = watchChoice, chosen = chosen, onFinished = onAdvance)
        3 -> MockRunSummaryScreen(chosen = chosen, onFinished = onAdvance)
        4 -> MockAiPlansScreen(onAdvance = onAdvance)
    }
}

/** Persistent prompt banner shown at the bottom of every interactive mock screen. */
@Composable
private fun TourPromptBanner(text: String) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        color = Colors.primary,
        shape = RoundedCornerShape(topStart = BorderRadius.lg, topEnd = BorderRadius.lg),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.lg, vertical = Spacing.md),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(text, color = Colors.buttonText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
        }
    }
}

/** Wraps a tap target with a pulsing highlight border so it reads as "tap here." */
@Composable
private fun TourHighlight(
    modifier: Modifier = Modifier,
    // Colors.primary is invisible as a border against content already filled with
    // Colors.primary (e.g. the Dashboard's "RUN WITHOUT ROUTE" button) — confirmed on-device,
    // the pulse simply disappeared into the fill. Callers wrapping a primary-filled element
    // should pass a contrasting color (e.g. Colors.buttonText) instead.
    highlightColor: Color = Colors.primary,
    content: @Composable () -> Unit,
) {
    val transition = rememberInfiniteTransition(label = "tourHighlight")
    val alpha by transition.animateFloat(
        initialValue = 0.35f, targetValue = 1f,
        animationSpec = infiniteRepeatable(animation = tween(650), repeatMode = RepeatMode.Reverse),
        label = "tourHighlightAlpha",
    )
    Box(
        modifier = modifier
            .border(BorderStroke(2.dp, highlightColor.copy(alpha = alpha)), RoundedCornerShape(BorderRadius.md)),
    ) {
        content()
    }
}

/** [TourHighlight] when [active], otherwise the content untouched — keeps call sites flat. */
@Composable
private fun TourHighlightIf(active: Boolean, content: @Composable () -> Unit) {
    if (active) TourHighlight { content() } else content()
}

/**
 * Prompt banner that also advances a multi-beat step (the Run Without a Route walkthrough).
 * Separate from [TourPromptBanner] so the plain banner stays exactly as it is everywhere else.
 */
@Composable
private fun TourPromptBannerWithNext(text: String, nextLabel: String, onNext: () -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        color = Colors.primary,
        shape = RoundedCornerShape(topStart = BorderRadius.lg, topEnd = BorderRadius.lg),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.lg, vertical = Spacing.md),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.md),
        ) {
            Text(
                text = text,
                style = AppTextStyles.small.copy(fontWeight = FontWeight.SemiBold),
                color = Colors.buttonText,
                modifier = Modifier.weight(1f),
            )
            Button(
                onClick = onNext,
                colors = ButtonDefaults.buttonColors(containerColor = Colors.buttonText),
                shape = RoundedCornerShape(percent = 50),
                contentPadding = PaddingValues(horizontal = Spacing.md, vertical = 6.dp),
            ) {
                Text(
                    text = nextLabel,
                    style = AppTextStyles.small.copy(fontWeight = FontWeight.Bold),
                    color = Colors.primary,
                )
            }
        }
    }
}

// Mock bottom nav bar for the Dashboard mock screen (Home selected; nothing else navigates).
@Composable
private fun MockBottomNav() {
    // Matches the real 5-tab bar exactly — Screen.Home/History/Goals/AiPlans/Profile in
    // MainScreen.kt, including their actual drawable resources (icon_target_vector is Goals'
    // real icon, NOT Home's — a previous version of this mock got that wrong).
    // windowInsets = 0: the tour is hosted inside MainScreen's Scaffold, whose innerPadding
    // already excludes the system navigation bar. NavigationBar's default insets would pad
    // for it a second time — that was the visible dead strip under the mock tab bar.
    NavigationBar(
        containerColor = Colors.backgroundRoot.copy(alpha = 0.95f),
        tonalElevation = 8.dp,
        windowInsets = WindowInsets(0),
    ) {
        NavigationBarItem(
            selected = true,
            onClick = {},
            icon = { Icon(painterResource(id = R.drawable.icon_home_vector), contentDescription = "Home") },
            label = { Text("Home") },
        )
        NavigationBarItem(selected = false, onClick = {}, icon = { Icon(painterResource(id = R.drawable.icon_chart_vector), contentDescription = "History") }, label = { Text("History") })
        NavigationBarItem(selected = false, onClick = {}, icon = { Icon(painterResource(id = R.drawable.icon_target_vector), contentDescription = "Goals") }, label = { Text("Goals") })
        NavigationBarItem(selected = false, onClick = {}, icon = { Icon(painterResource(id = R.drawable.icon_calendar_vector), contentDescription = "AI Plans") }, label = { Text("AI Plans") })
        NavigationBarItem(selected = false, onClick = {}, icon = { Icon(painterResource(id = R.drawable.icon_profile_vector), contentDescription = "Profile") }, label = { Text("Profile") })
    }
}

/** How long the Dashboard is shown before the tour "taps" RUN WITHOUT ROUTE itself. */
private const val TOUR_DASHBOARD_AUTO_ADVANCE_MS = 3500L

/**
 * The Dashboard, as orientation only: it shows where every run starts, then moves on to the
 * run setup by itself after [TOUR_DASHBOARD_AUTO_ADVANCE_MS] (tapping the highlighted button
 * goes sooner). A forced tap on a pure navigation step was costing visitors before they'd seen
 * anything worth staying for.
 */
@Composable
private fun MockDashboardScreen(onRunWithoutRoute: () -> Unit) {
    var advanced by remember { mutableStateOf(false) }
    val advanceOnce: () -> Unit = { if (!advanced) { advanced = true; onRunWithoutRoute() } }
    LaunchedEffect(Unit) {
        delay(TOUR_DASHBOARD_AUTO_ADVANCE_MS)
        advanceOnce()
    }
    val context = LocalContext.current
    // Real user name (from the session, not a fake placeholder) — same source the real
    // Dashboard reads for WelcomeSection. Goal is deliberately null: this tour runs during
    // onboarding, before the user has ever set a goal, so the real "No active goal" empty
    // state (GoalCard) is the honest thing to show, not a fabricated one.
    val userName = remember { SessionManager(context).getUserName() }
    var currentTime by remember { mutableStateOf(SimpleDateFormat("h:mm a", Locale.getDefault()).format(Date())) }
    var weather by remember { mutableStateOf<live.airuncoach.airuncoach.domain.model.WeatherData?>(null) }
    LaunchedEffect(Unit) {
        currentTime = SimpleDateFormat("h:mm a", Locale.getDefault()).format(Date())
        weather = try {
            live.airuncoach.airuncoach.data.WeatherRepository(context).getCurrentWeather()
        } catch (e: Exception) {
            null
        }
    }

    Scaffold(
        containerColor = Colors.backgroundRoot,
        // Same reasoning as MockBottomNav's windowInsets: MainScreen's Scaffold already applies
        // the status/navigation bar insets, so the default here double-padded top and bottom.
        contentWindowInsets = WindowInsets(0),
        bottomBar = { MockBottomNav() },
    ) { padding ->
        Column(modifier = Modifier.fillMaxSize().padding(padding)) {
            Column(modifier = Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(top = Spacing.lg)) {
                WelcomeSection(
                    userName = userName,
                    profilePicUrl = null,
                    aiCoachName = null,
                    sessionType = "RUN",
                    onProfileClick = {},
                )
                Spacer(modifier = Modifier.height(Spacing.xl))

                GoalCard(goal = null, onClick = {}, onAddGoal = {})
                Spacer(modifier = Modifier.height(Spacing.md))

                if (weather != null) {
                    TimeAndWeatherBar(time = currentTime, weather = weather!!)
                } else {
                    NoWeatherDataBar(time = currentTime)
                }
                Spacer(modifier = Modifier.height(Spacing.xl))

                val actionButtons: @Composable () -> Unit = {
                    ActionButtons(
                        sessionType = "RUN",
                        onMapMyRun = {},
                        onRunWithoutRoute = advanceOnce,
                        isEnabled = true,
                    )
                }
                TourHighlight(highlightColor = Colors.buttonText) { actionButtons() }
                Spacer(modifier = Modifier.height(Spacing.md))

                // recentRun = null — a new user genuinely has no previous sessions yet, so the
                // real card's own honest empty state ("No previous sessions yet…") is correct.
                PreviousRunsCard(recentRun = null, onClick = {})
                Spacer(modifier = Modifier.height(Spacing.xl))
            }
            TourPromptBanner("This is your Dashboard — every run starts here. Let's start a free run…")
        }
    }
}

// ── Run setup (real MapMyRunSetupScreen structure) ──────────────────────────────────────────

/**
 * Faithful clone of MapMyRunSetupScreen for both of its modes ("no_route" = Dashboard's RUN
 * WITHOUT ROUTE, "route" = RUN WITH ROUTE). Composed from that screen's own `internal` section
 * composables (SetupHeader, GpsAlertIfNeeded, SessionTypePickerRow, ConfigureSessionCard,
 * TargetDistanceCard, AiCoachToggleSection, GroupRunSection, PrimaryCtaButton /
 * OutlinedCtaButton / PrepareRunOnWatchButton) laid out in the same order with the same
 * spacing and the same fixed bottom CTA bar — so it IS the real screen visually, minus the
 * ViewModel, GPS, friends fetch and persistence. Every control is live (distance slider,
 * Run/Walk, target time, AI Coach, Social toggles) so the user can poke at it exactly as
 * they would on the real thing; only the highlighted CTA advances the tour. The previous
 * hand-drawn version ("Target distance 5.0 km" card + a button) looked nothing like it.
 *
 * The real screen spends its first moments on "ACQUIRING GPS…" before the "GPS Locked" pill
 * appears and the CTA enables; a short fake acquisition reproduces that beat.
 */
/**
 * Session types (2026-12-01, Daniel): the setup step now shows what's new on this screen since
 * 19 Nov, the session-type picker and Configure session, in two beats instead of the old four
 * (target time, AI coach, live tracking, group run). The guest-tour funnel lost most visitors on
 * this step (23 of 121 left on it, 6 Oct – 1 Dec), so it got shorter, not longer. Group runs and
 * live tracking moved to the closing page. Kept 1:1 with iOS.
 *
 * Beat 1 pulses the real SessionTypePickerRow; tapping it opens the real sheet of every session
 * type. Picking a reps type (or "Pick for me" → Intervals) shows the real ConfigureSessionCard,
 * which beat 2 explains. The chosen session carries on to the run screen (rep strip) and the
 * summary (session breakdown), so the tour tells one story.
 */
private enum class SetupBeat { SESSION_TYPE, CONFIGURE, DONE }

@Composable
private fun MockRunSetupScreen(watchChoice: TourWatchChoice, onChosen: (TourChosen) -> Unit, onProceed: () -> Unit) {
    val hasWatch = watchChoice != TourWatchChoice.PHONE_ONLY
    var beat by remember { mutableStateOf(SetupBeat.SESSION_TYPE) }
    val listState = rememberLazyListState()
    var sessionOption by remember { mutableStateOf(SessionTypes.FREE_RUN) }
    var structureDraft by remember { mutableStateOf(ManualStructureDraft()) }
    var configureSession by remember { mutableStateOf(true) }
    val isRepSession = sessionOption.kind == SessionKind.REPS
    var targetDistance by remember { mutableFloatStateOf(5f) }
    var isAiCoachEnabled by remember { mutableStateOf(true) }
    var isLiveTrackingEnabled by remember { mutableStateOf(false) }
    var liveTrackingObservers by remember { mutableStateOf<List<String>>(emptyList()) }
    var liveTrackingPendingEmail by remember { mutableStateOf("") }
    var isGroupRunEnabled by remember { mutableStateOf(false) }
    var groupRunParticipants by remember { mutableStateOf<List<String>>(emptyList()) }
    var gpsLocked by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { delay(1400); gpsLocked = true }

    fun choose(option: SessionTypeOption) {
        sessionOption = option
        if (option.kind == SessionKind.REPS) {
            structureDraft = ManualStructureDraft.defaultFor(option.key)
            configureSession = true
            beat = SetupBeat.CONFIGURE
        } else {
            beat = SetupBeat.DONE
        }
    }

    // Scroll the control being called out into view (LazyColumn item positions below).
    LaunchedEffect(beat) {
        when (beat) {
            SetupBeat.SESSION_TYPE -> listState.animateScrollToItem(3)
            SetupBeat.CONFIGURE -> listState.animateScrollToItem(5)
            SetupBeat.DONE -> Unit
        }
    }

    val isWalk = sessionOption.activity == live.airuncoach.airuncoach.domain.model.PhysicalActivityType.WALK
    val activityTypeLabel = if (isWalk) "WALK" else "RUN"
    val structure = if (isRepSession && configureSession) structureDraft.toStructure() else null

    fun proceed() {
        onChosen(TourChosen(sessionOption, structure))
        onProceed()
    }

    Column(modifier = Modifier.fillMaxSize().background(Colors.backgroundRoot)) {
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxSize(),
                // Same clearance the real screen reserves above its fixed CTA bar.
                contentPadding = PaddingValues(bottom = if (hasWatch) 280.dp else 140.dp),
            ) {
                item { SetupHeader(title = "CONFIGURE YOUR $activityTypeLabel", subtitle = "Set your ${activityTypeLabel.lowercase()} details", gpsLocked = gpsLocked, onClose = {}) }
                item {
                    Spacer(modifier = Modifier.height(Spacing.sm))
                    GpsAlertIfNeeded(isGettingLocation = !gpsLocked, gpsError = null, hasPermission = true, onGrantPermission = {})
                }
                item { Spacer(modifier = Modifier.height(Spacing.lg)) }
                item {
                    TourHighlightIf(beat == SetupBeat.SESSION_TYPE) {
                        SessionTypePickerRow(selected = sessionOption, onSelected = { choose(it) })
                    }
                }
                item { Spacer(modifier = Modifier.height(Spacing.md)) }
                if (isRepSession) {
                    item {
                        TourHighlightIf(beat == SetupBeat.CONFIGURE) {
                            ConfigureSessionCard(
                                typeLabel = sessionOption.label,
                                enabled = configureSession,
                                onEnabledChange = { configureSession = it },
                                draft = structureDraft,
                                onDraftChange = { structureDraft = it },
                            )
                        }
                    }
                } else {
                    item {
                        TargetDistanceCard(distance = targetDistance, onDistanceChanged = { targetDistance = it.roundToInt().toFloat() })
                    }
                }
                item { Spacer(modifier = Modifier.height(Spacing.lg)) }
                item { AiCoachToggleSection(enabled = isAiCoachEnabled, onToggle = { isAiCoachEnabled = it }, mode = "no_route") }
                item { Spacer(modifier = Modifier.height(Spacing.lg)) }
                item {
                    GroupRunSection(
                        liveTrackingEnabled = isLiveTrackingEnabled,
                        onToggleLiveTracking = { isLiveTrackingEnabled = it },
                        liveTrackingObservers = liveTrackingObservers,
                        onObserversChanged = { liveTrackingObservers = it },
                        pendingEmail = liveTrackingPendingEmail,
                        onPendingEmailChange = { liveTrackingPendingEmail = it },
                        groupRunEnabled = isGroupRunEnabled,
                        onToggleGroupRun = { isGroupRunEnabled = it },
                        groupRunParticipants = groupRunParticipants,
                        onParticipantsChanged = { groupRunParticipants = it },
                        friends = emptyList(),
                        isLoadingFriends = false,
                    )
                }
            }

            // Fixed bottom CTA bar — identical structure to the real screen's.
            Box(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .background(Colors.backgroundRoot)
                    .padding(Spacing.lg),
            ) {
                Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                    val verb = if (isWalk) "Walk" else "Run"
                    val ready = beat == SetupBeat.DONE
                    when {
                        hasWatch -> Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                            Box(modifier = Modifier.fillMaxWidth()) {
                                val button: @Composable () -> Unit = {
                                    PrepareRunOnWatchButton(
                                        companionInstalled = true,
                                        sendState = WatchSendState.IDLE,
                                        isPrimary = true,
                                        isSamsungWatch = watchChoice == TourWatchChoice.SAMSUNG_WATCH,
                                        onPrepare = ::proceed,
                                        requireLocation = false,
                                    )
                                }
                                if (ready) TourHighlight(highlightColor = Colors.buttonText) { button() } else button()
                            }
                            Box(modifier = Modifier.fillMaxWidth()) {
                                OutlinedCtaButton(
                                    text = if (gpsLocked) "Prepare $verb on Phone" else "WAITING FOR GPS SIGNAL",
                                    leadingIconRes = if (gpsLocked) R.drawable.icon_navigation_vector else null,
                                    enabled = gpsLocked,
                                    onClick = ::proceed,
                                )
                            }
                        }
                        else -> {
                            val cta: @Composable () -> Unit = {
                                PrimaryCtaButton(
                                    text = if (gpsLocked) "PREPARE ${verb.uppercase()}" else "ACQUIRING GPS…",
                                    leadingIconRes = if (gpsLocked) R.drawable.icon_navigation_vector else null,
                                    enabled = gpsLocked,
                                    onClick = ::proceed,
                                )
                            }
                            if (gpsLocked && ready) TourHighlight(highlightColor = Colors.buttonText) { cta() } else cta()
                        }
                    }
                    Text(
                        text = structure?.summary() ?: if (isRepSession) sessionOption.label else "Target: ${targetDistance.roundToInt()} km",
                        style = AppTextStyles.caption, color = Colors.textMuted,
                        modifier = Modifier.fillMaxWidth().padding(top = Spacing.xs),
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }
        when (beat) {
            SetupBeat.SESSION_TYPE -> TourPromptBannerWithNext(
                text = "Choose today's session: a free run, a tempo or long run, intervals, hills, fartlek, even race day. Tap Session Type and pick Intervals.",
                nextLabel = "Pick for me",
                onNext = { choose(SessionTypes.byKey("intervals") ?: SessionTypes.FREE_RUN) },
            )
            SetupBeat.CONFIGURE -> TourPromptBannerWithNext(
                text = "Set your reps and your coach calls every one: the warm-up, each rep and recovery, and the cool-down.",
                nextLabel = "Got it",
                onNext = { beat = SetupBeat.DONE },
            )
            SetupBeat.DONE -> TourPromptBanner(
                when {
                    !gpsLocked -> "Locking on to GPS, just like the real thing…"
                    hasWatch -> "Tap \"Send to ${if (watchChoice == TourWatchChoice.SAMSUNG_WATCH) "Samsung" else "Garmin"} Watch\" to open the run screen. Take your phone with you: it speaks your coaching while your watch tracks the run."
                    else -> "That's the setup screen. Tap \"PREPARE ${if (isWalk) "WALK" else "RUN"}\" to open the run screen."
                }
            )
        }
    }
}

// ── Run session (the real run screen's own instruments, driven by a genuine timer) ─────────

private enum class MockRunPhase { PREPARING, BRIEFED, RUNNING, PAUSED, SAVING }

/** Simulated steady effort for the instruments while the (real) timer runs. */
private const val TOUR_RUN_PACE_SEC_PER_KM = 330 // 5:30/km

/** Fired once, a few seconds into the run, so the in-run coaching panel is seen too. */
private const val TOUR_RUN_FIRST_CUE_AT_SEC = 6
private const val TOUR_RUN_FIRST_CUE =
    "Nice and steady — that's the pace. Drop your shoulders, quick light steps, and settle in. I'll call your split at the first kilometre."

/**
 * The REAL run screen's building blocks — RunSessionScreen.kt's TopBarSection,
 * AiCoachLivePanel, FreeRunEliteDashboard, ControlButtons and RunSavingOverlay — with the
 * ViewModel replaced by a small state machine that walks the phone-prepared session exactly
 * as a runner experiences it:
 *
 *  1. "Coach is preparing…" (the panel's real loading state), then the pre-run brief text
 *     a phone-prepared session shows before Start.
 *  2. Start Run → a genuine wall-clock timer in the real dashboard; distance/pace/cadence/HR
 *     are simulated at a steady 5:30/km so the instruments come alive. Pause/Resume work.
 *  3. An in-run coaching cue lands a few seconds in, then Stop is spotlit → the real
 *     "Stop run?" confirmation → the real saving overlay → the Run Summary step.
 *
 * Added 2026-09-19 so the tour shows the prepare → run → summary flow end-to-end (it used
 * to jump from the setup screen straight to a finished run).
 *
 * Watch users (2026-10-05) get the watch-prepared version of the same screen instead, since
 * that's what "Prepare for Watch" actually opens: the real [WatchStandbyBanner] ("Waiting for
 * Watch") and [ControlButtons] with `isWatchRun` — no phone Start button, and once running only
 * the escape-hatch Stop with its "pause and stop on your watch" caption. The watch's own START
 * and STOP presses are stood in for by the prompt banner's button, so the tour never teaches
 * a watch user to start or stop from the phone. Kept 1:1 with iOS.
 */
@Composable
private fun MockRunSessionScreen(watchChoice: TourWatchChoice, chosen: TourChosen, onFinished: () -> Unit) {
    val reps = chosen.structure
    val isWatchRun = watchChoice != TourWatchChoice.PHONE_ONLY
    val isSamsungWatch = watchChoice == TourWatchChoice.SAMSUNG_WATCH
    val watchStartLabel = if (isSamsungWatch) "Tap Start Run" else "Press START"
    val context = LocalContext.current
    val firstName = remember {
        SessionManager(context).getUserName()?.trim()?.takeIf { it.isNotBlank() }?.substringBefore(' ')
    }
    var phase by remember { mutableStateOf(MockRunPhase.PREPARING) }
    var elapsedSec by remember { mutableIntStateOf(0) }
    var coachMessage by remember { mutableStateOf<String?>(null) }
    var showStopConfirm by remember { mutableStateOf(false) }
    var showPauseConfirm by remember { mutableStateOf(false) }
    var cueFired by remember { mutableStateOf(false) }

    // The same generic brief RunSessionViewModel shows for a phone-prepared session with no
    // coaching-plan brief (weather + distance + "tap Start"), personalised the same way.
    val briefText = remember {
        val greeting = if (firstName != null) "Right, $firstName —" else "Right —"
        val start = if (isWatchRun) "Start on your watch when you're ready." else "Tap Start when you're ready."
        if (reps != null)
            "$greeting ${chosen.type.label.lowercase()} today: ${reps.summary()}. I'll call every rep and recovery, " +
                "tell you what's next, and keep an eye on your heart rate. $start"
        else
            "$greeting 5 km easy run today. GPS is locked and I'm with you the whole way: I'll call your pace each kilometre, " +
                "check in at halfway, and let you know if you're drifting off target. $start"
    }
    val firstCue = remember {
        when {
            reps == null -> TOUR_RUN_FIRST_CUE
            reps.warmupMinutes > 0 -> "Easy warm-up for ${reps.warmupMinutes} minutes, then we start the reps. Keep it conversational and loose."
            else -> "Rep 1 of ${reps.reps}, go. Strong and controlled, not a sprint."
        }
    }

    // 1. Preparing → briefed, mirroring the real screen's "Coach is preparing…" wait.
    LaunchedEffect(Unit) {
        delay(2200)
        coachMessage = briefText
        phase = MockRunPhase.BRIEFED
    }

    // 2. Genuine timer — one tick per wall-clock second while running.
    LaunchedEffect(phase) {
        if (phase != MockRunPhase.RUNNING) return@LaunchedEffect
        while (true) {
            delay(1000)
            elapsedSec += 1
            if (!cueFired && elapsedSec >= TOUR_RUN_FIRST_CUE_AT_SEC) {
                cueFired = true
                coachMessage = firstCue
            }
        }
    }

    // 3. Saving → summary, through the real overlay for the same beat a real save takes.
    LaunchedEffect(phase) {
        if (phase == MockRunPhase.SAVING) {
            delay(1800)
            onFinished()
        }
    }

    val isRunning = phase == MockRunPhase.RUNNING
    val isPaused = phase == MockRunPhase.PAUSED
    val isSaving = phase == MockRunPhase.SAVING
    val timeStr = String.format(Locale.US, "%02d:%02d", elapsedSec / 60, elapsedSec % 60)
    // A reps session opens with its easy warm-up (6:00/km), matching the strip and the cue.
    val runPaceSec = if (reps != null && reps.warmupMinutes > 0) 360 else TOUR_RUN_PACE_SEC_PER_KM
    val distanceKm = elapsedSec.toDouble() / runPaceSec
    val distanceStr = String.format(Locale.US, "%.2f", distanceKm)
    val hasMoved = elapsedSec > 0
    val paceStr = if (hasMoved) String.format(Locale.US, "%d:%02d", runPaceSec / 60, runPaceSec % 60) else "0:00"
    // Small live wobble so the instant pace / cadence / HR read as live sensors, not labels.
    val wobble = if (hasMoved) ((elapsedSec * 7) % 5) - 2 else 0
    val currentPaceStr = if (hasMoved) {
        val sec = runPaceSec + wobble * 2
        String.format(Locale.US, "%d:%02d", sec / 60, sec % 60)
    } else "0:00"
    val cadenceStr = if (hasMoved) "${170 + wobble}" else "0"
    val heartRateStr = if (hasMoved) "${minOf(152, 118 + elapsedSec * 2) + wobble}" else "0"
    val highlightStop = isRunning && cueFired && !isWatchRun

    Box(modifier = Modifier.fillMaxSize()) {
        Scaffold(
            containerColor = Colors.backgroundRoot,
            contentWindowInsets = WindowInsets(0),
            bottomBar = {
                Column {
                    // The real bottom bar; Stop gets the spotlight once the coaching cue
                    // has landed, so the runner sees the whole in-run beat first.
                    val bar: @Composable () -> Unit = {
                        ControlButtons(
                            isRunning = isRunning,
                            isPaused = isPaused,
                            isStopping = isSaving,
                            isWatchRun = isWatchRun,
                            isSamsungWatch = isSamsungWatch,
                            onStart = { if (phase == MockRunPhase.BRIEFED) phase = MockRunPhase.RUNNING },
                            onPause = { showPauseConfirm = true },
                            onResume = { phase = MockRunPhase.RUNNING },
                            onStop = { showStopConfirm = true },
                            onCancel = {},
                        )
                    }
                    if (highlightStop) TourHighlight { bar() } else if (phase == MockRunPhase.BRIEFED && !isWatchRun) {
                        TourHighlight(highlightColor = Colors.buttonText) { bar() }
                    } else bar()
                    if (isWatchRun) when (phase) {
                        // The watch's own START/STOP, stood in for by the banner button.
                        MockRunPhase.BRIEFED -> TourPromptBannerWithNext(
                            text = "Your session is on your watch now. Start it there and your phone follows automatically — no need to start twice.",
                            nextLabel = watchStartLabel,
                            onNext = { phase = MockRunPhase.RUNNING },
                        )
                        MockRunPhase.RUNNING -> if (!cueFired) TourPromptBanner(
                            "Your watch records the run. Your phone, in your pocket, tracks along live and speaks your coaching."
                        ) else TourPromptBannerWithNext(
                            text = "Coaching cues are spoken by your phone through its speaker or headphones. Finish on your watch to see your summary.",
                            nextLabel = if (isSamsungWatch) "Stop on watch" else "Press STOP",
                            onNext = { phase = MockRunPhase.SAVING },
                        )
                        MockRunPhase.SAVING -> TourPromptBanner("Your watch syncs the run to your phone…")
                        else -> TourPromptBanner("Your coach is getting ready on your phone — that's why you prepare the session there first…")
                    } else TourPromptBanner(
                        when (phase) {
                            MockRunPhase.PREPARING -> "This is your run screen. When you prepare a session on your phone, your coach gets ready first…"
                            MockRunPhase.BRIEFED -> "Your coach briefs you before every run — this is what they'll say. Tap \"Start Run\" to begin."
                            MockRunPhase.RUNNING -> if (!cueFired)
                                (if (reps != null) "That's a real timer. The strip shows where you are in the session: the warm-up, each rep and recovery, and what's next."
                                 else "That's a real timer. Time, distance, pace, cadence and heart rate all live here while you run.")
                            else
                                "Coaching cues land here mid-run, spoken in your ear. Tap Stop when you're ready to see your run summary."
                            MockRunPhase.PAUSED -> "Paused — tap Resume to keep going, or Stop to finish and see your summary."
                            MockRunPhase.SAVING -> "Saving your run…"
                        }
                    )
                }
            },
        ) { padding ->
            LazyColumn(
                modifier = Modifier.fillMaxSize().padding(padding),
                contentPadding = PaddingValues(bottom = Spacing.lg),
                verticalArrangement = Arrangement.spacedBy(Spacing.md),
            ) {
                item {
                    TopBarSection(
                        isCoachEnabled = true,
                        isMuted = false,
                        actionsEnabled = !(isRunning || isPaused),
                        micEnabled = true,
                        onCoachToggle = {},
                        onMicClick = {},
                        onShareClick = {},
                        onCloseClick = {},
                    )
                }
                if (isWatchRun && phase == MockRunPhase.BRIEFED) {
                    item {
                        WatchStandbyBanner(
                            isSamsungWatch = isSamsungWatch,
                            modifier = Modifier.padding(horizontal = Spacing.md).padding(top = Spacing.sm),
                        )
                    }
                }
                if (reps != null && phase != MockRunPhase.PREPARING) {
                    item { PhaseStrip(tourPhaseStrip(reps, elapsedSec), Modifier.padding(horizontal = Spacing.md)) }
                }
                item {
                    AiCoachLivePanel(
                        message = coachMessage,
                        isLoading = phase == MockRunPhase.PREPARING,
                        modifier = Modifier.padding(horizontal = Spacing.md),
                    )
                }
                item {
                    FreeRunEliteDashboard(
                        time = timeStr,
                        distanceKmStr = distanceStr,
                        paceStr = paceStr,
                        currentPaceStr = currentPaceStr,
                        cadenceStr = cadenceStr,
                        heartRateStr = heartRateStr,
                        aiCoachMessage = null,
                        aiSpeaking = coachMessage != null || phase == MockRunPhase.PREPARING,
                        isRunning = isRunning,
                        isLoadingBriefing = phase == MockRunPhase.PREPARING,
                    )
                }
            }
        }

        if (isSaving) RunSavingOverlay()
    }

    // The real screen's own confirmations, so the flow matches what a runner will meet.
    if (showPauseConfirm) {
        AlertDialog(
            onDismissRequest = { showPauseConfirm = false },
            title = { Text("Pause run?") },
            text = { Text("This will pause tracking until you resume.") },
            confirmButton = {
                TextButton(onClick = { showPauseConfirm = false; phase = MockRunPhase.PAUSED }) { Text("Pause") }
            },
            dismissButton = { TextButton(onClick = { showPauseConfirm = false }) { Text("Cancel") } },
        )
    }
    if (showStopConfirm) {
        AlertDialog(
            onDismissRequest = { showStopConfirm = false },
            title = { Text("Stop run?") },
            text = { Text("This will end the session and save your run.") },
            confirmButton = {
                TextButton(onClick = { showStopConfirm = false; phase = MockRunPhase.SAVING }) { Text("Stop") }
            },
            dismissButton = { TextButton(onClick = { showStopConfirm = false }) { Text("Cancel") } },
        )
    }
}

// ── Run summary (the real screen's own tab contents, fed a fabricated run) ─────────────────

/**
 * Uses RunSummaryScreen.kt's real top bar and real tab contents (AiInsightsTabContent /
 * SummaryTabContent / GraphsTabContent / DataTabFlagship / AchievementsTabFlagship — all
 * `internal` for this purpose) driven by a fabricated but realistic [RunSession] from
 * [buildTourRun]: a full GPS loop near the user, km splits, HR/cadence per point, elevation,
 * in-run coaching notes and a pre-written coach debrief in place of the live AI analysis.
 * So the map card, stat grid, charts, splits table and Data tab are exactly what a real run
 * produces — the previous version was a hand-drawn list of seven label/value rows.
 *
 * All five tabs are explorable; it opens on Ai Insights and the prompt banner's Next moves on
 * (until 2026-10-05 it forced Data → "Download Run as .GPX" → "Upload to Strava" first).
 */
@Composable
private fun MockRunSummaryScreen(chosen: TourChosen, onFinished: () -> Unit) {
    val location = rememberTourLocation()
    // Genuine run from the backend (see loadTourDemoRun); null while loading, during which the
    // real screen's own centred spinner is shown — exactly what a real open looks like. A rep
    // session set up on the tour shows that session instead (buildTourIntervalRun), so the
    // summary has the session breakdown and rep cards for the reps the runner just set up.
    var demo by remember { mutableStateOf<TourDemoRun?>(null) }
    LaunchedEffect(Unit) {
        val reps = chosen.structure
        demo = if (reps != null) {
            val (run, debrief) = buildTourIntervalRun(location.first, location.second, chosen.type, reps)
            TourDemoRun(run, AiAnalysisState.Freeform(markdown = debrief, title = "Coach's Debrief"))
        } else loadTourDemoRun(fallbackCenter = location)
    }
    val loaded = demo
    if (loaded == null) {
        Box(modifier = Modifier.fillMaxSize().background(Colors.backgroundRoot), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = Colors.primary)
        }
        return
    }
    val run = loaded.run
    val analysis = loaded.analysis
    var selectedTab by remember { mutableIntStateOf(0) }
    var comments by remember { mutableStateOf("") }
    // Tab indices with no Group Run / Dynamics tabs: Ai Insights, Summary, Graphs, Data, Badges.
    val dataTabIndex = 3

    Column(modifier = Modifier.fillMaxSize().background(Colors.backgroundRoot)) {
        RunSummaryTopBarFlagship(
            title = run.name ?: "Run Insights",
            subtitle = "${run.getFormattedDate()} • ${SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(run.startTime))}",
            onBack = {}, onRename = {}, onShare = {},
            difficultyLabel = null,
        )
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            when (selectedTab) {
                0 -> AiInsightsTabContent(
                    run = run, lastRunForDelta = null, analysisState = analysis,
                    comments = comments, onCommentsChange = { comments = it },
                    onGenerateAi = {}, coachingNotes = run.aiCoachingNotes,
                    onShareCard = {}, onDelete = {},
                    selectedTab = selectedTab, onTabSelected = { selectedTab = it },
                )
                1 -> SummaryTabContent(
                    run = run, lastRunForDelta = null, onDelete = {},
                    selectedTab = selectedTab, onTabSelected = { selectedTab = it },
                )
                2 -> GraphsTabContent(
                    run = run, onDelete = {},
                    selectedTab = selectedTab, onTabSelected = { selectedTab = it },
                )
                // Download/Strava are inert here (no file, no leaving the app); the step used to
                // force Data → GPX → Strava before continuing, which kept the AI debrief — the
                // reason this page exists — from being the thing people remember.
                dataTabIndex -> DataTabFlagship(
                    run = run,
                    onDownloadGpx = {},
                    onDelete = {},
                    selectedTab = selectedTab, onTabSelected = { selectedTab = it },
                    onUploadToStrava = {},
                )
                else -> AchievementsTabFlagship(
                    run = run, analysisState = analysis, onDelete = {},
                    selectedTab = selectedTab, onTabSelected = { selectedTab = it },
                )
            }
        }
        TourPromptBannerWithNext(
            text = if (selectedTab == 0)
                "After every run your coach debriefs you like this. Splits, graphs and badges are in the other tabs."
            else
                "Every run gets this full breakdown — and you can export it to Strava from Data.",
            nextLabel = "Next",
            onNext = onFinished,
        )
    }
}

/** Modifier form of [TourHighlight] for buttons that live inside real, non-tour composables. */
@Composable
private fun Modifier.tourHighlight(highlightColor: Color = Colors.primary): Modifier {
    val transition = rememberInfiniteTransition(label = "tourHighlightModifier")
    val alpha by transition.animateFloat(
        initialValue = 0.35f, targetValue = 1f,
        animationSpec = infiniteRepeatable(animation = tween(650), repeatMode = RepeatMode.Reverse),
        label = "tourHighlightModifierAlpha",
    )
    return this.border(BorderStroke(2.dp, highlightColor.copy(alpha = alpha)), RoundedCornerShape(BorderRadius.md))
}

// ── Demo run: genuine record from the backend, fabricated fallback ──────────────────────────

private data class TourDemoRun(val run: RunSession, val analysis: AiAnalysisState)

/**
 * The run the summary step shows. Preferred source is the genuine run the backend designates
 * for the tour (GET /api/onboarding-tour/demo-run — a real Garmin-recorded 5 km with GPS, HR,
 * splits and a saved AI analysis). Until that endpoint is deployed, the same run is fetched
 * directly by ID (GET /api/runs/{id} currently doesn't enforce ownership). Only when both fail
 * (offline) does the tour fall back to the locally fabricated run, so the step never dead-ends.
 */
private const val TOUR_DEMO_RUN_ID = "09b2fa5f-1b16-4de3-a89a-85129644a9c8"

private suspend fun loadTourDemoRun(fallbackCenter: Pair<Double, Double>): TourDemoRun {
    val api = live.airuncoach.airuncoach.network.RetrofitClient.apiService
    // Both endpoints are authenticated — pre-login they'd just 401 twice before falling
    // through, so go straight to the fabricated run.
    if (tourTelemetryEnabled) try {
        val response = api.getOnboardingTourDemoRun()
        return TourDemoRun(response.run, parseTourAnalysis(response.analysis))
    } catch (e: Exception) {
        android.util.Log.w("OnboardingTourScreen", "Demo-run endpoint unavailable, trying direct fetch: ${e.message}")
    }
    if (tourTelemetryEnabled) try {
        val run = api.getRunById(TOUR_DEMO_RUN_ID)
        val analysis = try { api.getRunAnalysisRecord(TOUR_DEMO_RUN_ID)?.analysis } catch (e: Exception) { null }
        return TourDemoRun(run, parseTourAnalysis(analysis))
    } catch (e: Exception) {
        android.util.Log.w("OnboardingTourScreen", "Demo run fetch failed, using fabricated run: ${e.message}")
    }
    return TourDemoRun(
        run = buildTourRun(centerLat = fallbackCenter.first, centerLng = fallbackCenter.second),
        analysis = AiAnalysisState.Freeform(markdown = TOUR_RUN_DEBRIEF, title = "Coach's Debrief"),
    )
}

/** Same freeform / comprehensive / basic detection RunSummaryViewModel.loadSavedAnalysis applies. */
private fun parseTourAnalysis(json: com.google.gson.JsonElement?): AiAnalysisState {
    if (json == null || !json.isJsonObject) return AiAnalysisState.Idle
    return try {
        var obj = json.asJsonObject
        if (obj.has("freeform") && obj.get("freeform").asBoolean) {
            val markdown = obj.get("markdown")?.asString ?: return AiAnalysisState.Idle
            return AiAnalysisState.Freeform(markdown, obj.get("title")?.asString)
        }
        if (!obj.has("performanceScore") && !obj.has("overallScore") && obj.has("analysis") && obj.get("analysis").isJsonObject) {
            obj = obj.getAsJsonObject("analysis")
        }
        val gson = com.google.gson.Gson()
        when {
            obj.has("performanceScore") -> AiAnalysisState.Comprehensive(
                gson.fromJson(obj, live.airuncoach.airuncoach.network.model.ComprehensiveRunAnalysis::class.java)
            )
            obj.has("overallScore") -> AiAnalysisState.Basic(
                gson.fromJson(obj, live.airuncoach.airuncoach.network.model.BasicRunInsights::class.java)
            )
            else -> AiAnalysisState.Idle
        }
    } catch (e: Exception) {
        android.util.Log.w("OnboardingTourScreen", "Could not parse demo-run analysis: ${e.message}")
        AiAnalysisState.Idle
    }
}

// ── Fabricated demo data (offline fallback only) ─────────────────────────────────────────────

/**
 * Best-effort centre for the demo map content: the device's last known location when we
 * already hold the permission (the tour runs after onboarding's permission step), otherwise a
 * fixed fallback so the maps still render something coherent. Never requests permission itself.
 */
@android.annotation.SuppressLint("MissingPermission") // checked explicitly just above the call
@Composable
private fun rememberTourLocation(): Pair<Double, Double> {
    val context = LocalContext.current
    var location by remember { mutableStateOf(TOUR_FALLBACK_LOCATION) }
    LaunchedEffect(Unit) {
        val granted = androidx.core.content.ContextCompat.checkSelfPermission(
            context, android.Manifest.permission.ACCESS_FINE_LOCATION,
        ) == android.content.pm.PackageManager.PERMISSION_GRANTED ||
            androidx.core.content.ContextCompat.checkSelfPermission(
                context, android.Manifest.permission.ACCESS_COARSE_LOCATION,
            ) == android.content.pm.PackageManager.PERMISSION_GRANTED
        if (!granted) return@LaunchedEffect
        try {
            LocationServices.getFusedLocationProviderClient(context).lastLocation.addOnSuccessListener { loc ->
                if (loc != null) location = Pair(loc.latitude, loc.longitude)
            }
        } catch (e: Exception) {
            android.util.Log.w("OnboardingTourScreen", "Tour location lookup failed (non-fatal): ${e.message}")
        }
    }
    return location
}

// Hyde Park, London — only used when no last-known location is available.
private val TOUR_FALLBACK_LOCATION = Pair(51.5073, -0.1657)

/**
 * A closed loop of [count] lat/lng points around a centre whose perimeter is ~[distanceKm].
 * [wobble]/[lobes] bend the ellipse so the three demo routes aren't identical shapes.
 */
private fun tourLoop(
    centerLat: Double, centerLng: Double, distanceKm: Double,
    aspect: Double, lobes: Int, wobble: Double, rotation: Double, count: Int = 160,
): List<Pair<Double, Double>> {
    // Ramanujan's ellipse perimeter approximation, inverted for the semi-major axis.
    val b = 1.0 / aspect
    val perimeterUnit = PI * (3 * (1 + b) - sqrt((3 + b) * (1 + 3 * b)))
    val a = distanceKm / perimeterUnit
    val kmPerDegLat = 111.32
    val kmPerDegLng = 111.32 * cos(Math.toRadians(centerLat))
    val open = (0 until count).map { i ->
        val t = 2 * PI * i / count
        val r = 1 + wobble * sin(lobes * t)
        val x = a * cos(t) * r
        val y = a * b * sin(t) * r
        val xr = x * cos(rotation) - y * sin(rotation)
        val yr = x * sin(rotation) + y * cos(rotation)
        Pair(centerLat + yr / kmPerDegLat, centerLng + xr / kmPerDegLng)
    }
    return open + open.first() // close the loop so start and finish markers coincide
}

/** 6.42 km / 32:10 easy-tempo loop — offline fallback for the summary demo (see loadTourDemoRun). */
private fun buildTourRun(centerLat: Double, centerLng: Double): RunSession {
    val distanceM = 6420.0
    val durationMs = 32L * 60_000 + 10_000
    val start = System.currentTimeMillis() - 2L * 60 * 60 * 1000
    val loop = tourLoop(centerLat, centerLng, distanceM / 1000.0, aspect = 1.6, lobes = 3, wobble = 0.10, rotation = 0.4)
    val n = loop.size
    val points = loop.mapIndexed { i, (lat, lng) ->
        val f = i.toDouble() / (n - 1)
        // Gentle negative split with two short climbs; HR drifts up, cadence steady.
        val speed = (3.25 + 0.18 * f - 0.22 * sin(2 * PI * f * 2).coerceAtLeast(0.0)).toFloat()
        LocationPoint(
            latitude = lat, longitude = lng,
            timestamp = start + (durationMs * f).toLong(),
            speed = speed,
            altitude = 38.0 + 11.0 * sin(2 * PI * f * 2) + 6.0 * sin(2 * PI * f * 5),
            heartRate = (138 + 16 * f + 6 * sin(2 * PI * f * 2)).roundToInt(),
            cadence = (170 + 3 * sin(2 * PI * f * 3)).roundToInt(),
        )
    }
    val splitPaces = listOf("5:08", "5:04", "5:02", "4:58", "5:05", "4:56")
    val splits = splitPaces.mapIndexed { i, pace ->
        val (m, sec) = pace.split(":").map { it.toInt() }
        KmSplit(km = i + 1, time = (m * 60 + sec) * 1000L, pace = pace)
    }
    return RunSession(
        id = "tour-demo-run",
        startTime = start,
        endTime = start + durationMs,
        duration = durationMs,
        distance = distanceM,
        averageSpeed = (distanceM / (durationMs / 1000.0)).toFloat(),
        maxSpeed = 3.9f,
        averagePace = "5:01",
        calories = 412,
        cadence = 172,
        heartRate = 148,
        routePoints = points,
        kmSplits = splits,
        weatherAtStart = null,
        weatherAtEnd = null,
        totalElevationGain = 48.0,
        totalElevationLoss = 46.0,
        averageGradient = 0.8f,
        maxGradient = 4.2f,
        terrainType = TerrainType.FLAT,
        routeHash = null,
        routeName = null,
        name = "Morning Run",
        difficulty = "easy",
        maxCadence = 178,
        minHeartRate = 121,
        totalSteps = 5530,
        aiCoachingNotes = listOf(
            AiCoachingNote(time = 4L * 60_000 + 30_000, message = "Nice and relaxed through the first kilometre — you're bang on your target pace."),
            AiCoachingNote(time = 13L * 60_000 + 10_000, message = "Short climb coming up. Shorten your stride, keep the cadence, and let the pace drift a touch."),
            AiCoachingNote(time = 21L * 60_000 + 45_000, message = "Heart rate's crept into zone 3 — that's fine for today. Breathe out long and stay smooth."),
            AiCoachingNote(time = 29L * 60_000 + 20_000, message = "Final kilometre. You've got plenty left — pick it up gently to the finish."),
        ),
    )
}

// ── Reps session for the tour (rep strip + summary) ─────────────────────────────────────────

private fun repMeasureText(s: ManualSessionStructure): String = when {
    s.workUntilHr != null -> "to ${s.workUntilHr} bpm"
    s.workMeters != null -> "${s.workMeters} m"
    s.workSeconds != null -> if (s.workSeconds < 120) "${s.workSeconds} s" else "${s.workSeconds / 60} min"
    else -> ""
}

/** The run screen's strip for the tour's session at [elapsedSec]: the warm-up counting down, else rep 1. */
private fun tourPhaseStrip(s: ManualSessionStructure, elapsedSec: Int): live.airuncoach.airuncoach.service.RunTrackingService.Companion.PhaseStripState {
    // Warm-up + reps + recoveries (none after the last rep when a cool-down follows) + cool-down.
    val hasCool = s.cooldownMinutes > 0
    val steps = (if (s.warmupMinutes > 0) 1 else 0) + s.reps + (if (hasCool) s.reps - 1 else s.reps) + (if (hasCool) 1 else 0)
    val pace = TOUR_REP_PACE_TEXT
    return if (s.warmupMinutes > 0) {
        val total = s.warmupMinutes * 60
        val left = (total - elapsedSec).coerceAtLeast(0)
        live.airuncoach.airuncoach.service.RunTrackingService.Companion.PhaseStripState(
            label = "WARM-UP", isWork = false,
            remaining = String.format(Locale.US, "%d:%02d left", left / 60, left % 60),
            progress = (elapsedSec.toFloat() / total).coerceIn(0f, 1f),
            next = "Rep 1 · ${repMeasureText(s)}", targetPace = null,
            step = 1, stepCount = steps, finished = false,
        )
    } else {
        val leftM = ((s.workMeters ?: 400) - elapsedSec * 1000.0 / 270).coerceAtLeast(0.0)
        live.airuncoach.airuncoach.service.RunTrackingService.Companion.PhaseStripState(
            label = "REP 1 OF ${s.reps}", isWork = true,
            remaining = "${(Math.round(leftM / 10.0) * 10).toInt()} m left",
            progress = (1 - leftM / (s.workMeters ?: 400)).toFloat().coerceIn(0f, 1f),
            next = "Recovery 1", targetPace = pace,
            step = 1, stepCount = steps, finished = false,
        )
    }
}

private const val TOUR_REP_PACE_TEXT = "4:25–4:35/km"

/**
 * A realistic run of the reps the runner set up on the tour: warm-up 6:00/km, reps ~4:30/km
 * (one drifting a little slower, as real reps do), jog recoveries 7:00/km, cool-down 6:15/km,
 * GPS every 3 s on a loop near the runner, HR rising on reps and falling in recoveries. Its
 * session_phases make the real Run Summary draw the session breakdown, rep lab and effort
 * trace. Returns the run and a coach debrief written from its own numbers.
 */
private fun buildTourIntervalRun(centerLat: Double, centerLng: Double, type: SessionTypeOption, s: ManualSessionStructure): Pair<RunSession, String> {
    data class Seg(val kind: String, val label: String, val rep: Int?, val sec: Int, val speed: Double, val hr: Int)
    val segs = mutableListOf<Seg>()
    val slowRep = if (s.reps >= 5) 5 else s.reps
    if (s.warmupMinutes > 0) segs += Seg("warmup", "Warm-up", null, s.warmupMinutes * 60, 1000.0 / 360, 132)
    for (r in 1..s.reps) {
        val speed = 1000.0 / (if (r == slowRep) 279 else 268 + (r % 3) * 2)
        val workSec = when {
            s.workMeters != null -> (s.workMeters / speed).roundToInt()
            s.workSeconds != null -> s.workSeconds
            else -> 70 + (r % 3) * 10
        }
        segs += Seg("work", "Rep $r", r, workSec, speed, 166 + r)
        if (r < s.reps || s.cooldownMinutes == 0) {
            val recSpeed = 1000.0 / 420
            val recSec = when {
                s.restSeconds != null -> s.restSeconds
                s.restMeters != null -> (s.restMeters / recSpeed).roundToInt()
                else -> 85 + (r % 2) * 15
            }
            segs += Seg("recovery", "Recovery $r", r, recSec, recSpeed, 138)
        }
    }
    if (s.cooldownMinutes > 0) segs += Seg("cooldown", "Cool-down", null, s.cooldownMinutes * 60, 1000.0 / 375, 130)

    val totalSec = segs.sumOf { it.sec }
    val totalM = segs.sumOf { it.sec * it.speed }
    val start = System.currentTimeMillis() - 2L * 60 * 60 * 1000
    // Each sample sits at its exact distance along the loop (interpolated by arc length), so the
    // distance between samples, and the pace the summary derives from it, matches the session.
    // Snapping to the nearest loop point made the effort trace's pace line jagged.
    val loop = tourLoop(centerLat, centerLng, totalM / 1000.0, aspect = 1.6, lobes = 3, wobble = 0.10, rotation = 0.4, count = 600)
    fun metres(a: Pair<Double, Double>, b: Pair<Double, Double>): Double {
        val r = 6_371_000.0
        val dLat = Math.toRadians(b.first - a.first)
        val dLng = Math.toRadians(b.second - a.second)
        val h = sin(dLat / 2).let { it * it } +
            cos(Math.toRadians(a.first)) * cos(Math.toRadians(b.first)) * sin(dLng / 2).let { it * it }
        return 2 * r * kotlin.math.asin(sqrt(h))
    }
    val cum = DoubleArray(loop.size)
    for (k in 1 until loop.size) cum[k] = cum[k - 1] + metres(loop[k - 1], loop[k])
    fun positionAt(d: Double): Pair<Double, Double> {
        val target = (d / totalM).coerceIn(0.0, 1.0) * cum.last()
        var hi = cum.indexOfFirst { it >= target }.let { if (it <= 0) 1 else it }
        if (hi >= loop.size) hi = loop.size - 1
        val lo = hi - 1
        val span = (cum[hi] - cum[lo]).takeIf { it > 0 } ?: 1.0
        val f = ((target - cum[lo]) / span).coerceIn(0.0, 1.0)
        return Pair(loop[lo].first + (loop[hi].first - loop[lo].first) * f, loop[lo].second + (loop[hi].second - loop[lo].second) * f)
    }
    val points = mutableListOf<LocationPoint>()
    val phases = mutableListOf<SessionPhaseRecord>()
    var t = 0
    var dist = 0.0
    var hr = 118.0
    for (seg in segs) {
        val segStartSec = t
        val segStartM = dist
        var inSeg = 0
        while (inSeg < seg.sec) {
            val step = minOf(3, seg.sec - inSeg)
            inSeg += step; t += step; dist += seg.speed * step
            hr += (seg.hr - hr) * 0.18
            val (lat, lng) = positionAt(dist)
            points += LocationPoint(
                latitude = lat, longitude = lng,
                timestamp = start + t * 1000L,
                speed = seg.speed.toFloat(),
                altitude = 36.0 + 6.0 * sin(2 * PI * dist / totalM * 3),
                heartRate = hr.roundToInt(),
                cadence = if (seg.kind == "work") 184 else 166,
            )
        }
        phases += SessionPhaseRecord(
            label = seg.label, kind = seg.kind, rep = seg.rep,
            startSec = segStartSec, endSec = t, startM = segStartM.roundToInt(), endM = dist.roundToInt(),
            targetPaceMinSec = if (seg.kind == "work") 265 else null,
            targetPaceMaxSec = if (seg.kind == "work") 275 else null,
        )
    }
    // Km splits from the track.
    val splits = mutableListOf<KmSplit>()
    var lastKmT = 0
    var nextKm = 1
    var cumM = 0.0
    var prevT = 0
    for (seg in segs) {
        var inSeg = 0
        while (inSeg < seg.sec) {
            val step = minOf(3, seg.sec - inSeg)
            inSeg += step; prevT += step; cumM += seg.speed * step
            if (cumM >= nextKm * 1000.0) {
                val sec = prevT - lastKmT
                splits += KmSplit(km = nextKm, time = sec * 1000L, pace = String.format(Locale.US, "%d:%02d", sec / 60, sec % 60))
                lastKmT = prevT; nextKm++
            }
        }
    }
    val workSegs = segs.filter { it.kind == "work" }
    fun paceStr(speed: Double): String { val p = (1000 / speed).roundToInt(); return String.format(Locale.US, "%d:%02d", p / 60, p % 60) }
    val avgRepSpeed = workSegs.sumOf { it.speed * it.sec } / workSegs.sumOf { it.sec }
    val fastest = workSegs.maxByOrNull { it.speed }!!
    val slowest = workSegs.minByOrNull { it.speed }!!
    val avgSpeed = totalM / totalSec
    val avgPaceSec = (1000 / avgSpeed).roundToInt()
    val run = RunSession(
        id = "tour-demo-session",
        startTime = start,
        endTime = start + totalSec * 1000L,
        duration = totalSec * 1000L,
        distance = totalM,
        averageSpeed = avgSpeed.toFloat(),
        maxSpeed = fastest.speed.toFloat(),
        averagePace = String.format(Locale.US, "%d:%02d", avgPaceSec / 60, avgPaceSec % 60),
        calories = (totalM / 1000.0 * 64).roundToInt(),
        cadence = 172,
        heartRate = points.map { it.heartRate ?: 0 }.average().roundToInt(),
        routePoints = points,
        kmSplits = splits,
        weatherAtStart = null,
        weatherAtEnd = null,
        totalElevationGain = 24.0,
        totalElevationLoss = 23.0,
        averageGradient = 0.4f,
        maxGradient = 2.1f,
        terrainType = TerrainType.FLAT,
        routeHash = null,
        routeName = null,
        name = if (type.key == "intervals") "Interval Session" else "${type.label} Session",
        difficulty = "hard",
        maxCadence = 188,
        minHeartRate = 118,
        totalSteps = (totalSec * 172 / 60.0).roundToInt(),
        aiCoachingNotes = listOf(
            AiCoachingNote(time = 60_000L, message = "Easy warm-up — keep it conversational, the reps come later."),
            AiCoachingNote(time = (phases.first { it.kind == "work" }.startSec) * 1000L, message = "Rep 1 of ${s.reps}, go. Strong and controlled."),
            AiCoachingNote(time = (phases.first { it.kind == "recovery" }.startSec) * 1000L, message = "Good rep. Jog it out and let your heart rate settle."),
            AiCoachingNote(time = (phases.last { it.kind == "work" }.startSec) * 1000L, message = "Last one. Same rhythm as rep 1 — finish it strong."),
        ),
        workoutType = type.key,
        sessionPhases = phases,
    )
    val debrief = """
**Strong ${if (type.key == "intervals") "interval" else type.label.lowercase()} session.** Your ${s.reps} reps averaged ${paceStr(avgRepSpeed)}/km against a 4:25–4:35 target, and your recoveries stayed a true easy jog, so every rep started fresh.

**What went well**
- Rep ${fastest.rep} was your quickest at ${paceStr(fastest.speed)}/km, and you never went off too fast early
- Heart rate came back down in every recovery before the next rep
- Cadence lifted to around 184 on the reps: quick, light steps

**One thing to work on**
Rep ${slowest.rep} drifted to ${paceStr(slowest.speed)}/km. Next time, focus on driving your arms in the second half of the later reps to hold the rhythm.

**Next up**
An easy run tomorrow, then we'll build on this with one more rep next week.
""".trimIndent()
    return run to debrief
}

private const val TOUR_RUN_DEBRIEF = """
**Great session.** You held 5:01/km across 6.42 km with a slight negative split — the last two kilometres were your fastest, which tells me you paced the first half sensibly.

**What went well**
- Cadence sat at 170–175 spm the whole way, including both climbs
- Heart rate climbed steadily from zone 2 into low zone 3 without any spikes
- Your fastest kilometre (4:56) came at the end, not the start

**One thing to work on**
Both short climbs cost you ~10 s/km more than they needed to. Next time, ease off a fraction earlier at the base and let the effort — not the pace — stay constant.

**Next up**
Recover tomorrow, then we'll build on this with a slightly longer easy run.
"""

private enum class AiPlansStepState { EMPTY, GENERATING, READY }

@Composable
private fun MockAiPlansScreen(onAdvance: () -> Unit) {
    var state by remember { mutableStateOf(AiPlansStepState.EMPTY) }
    LaunchedEffect(state) {
        if (state == AiPlansStepState.GENERATING) {
            delay(1200)
            state = AiPlansStepState.READY
        }
    }
    Column(modifier = Modifier.fillMaxSize().background(Colors.backgroundRoot)) {
        Row(modifier = Modifier.fillMaxWidth().padding(Spacing.lg), verticalAlignment = Alignment.CenterVertically) {
            Text("Coaching Programme", style = AppTextStyles.h2.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
        }
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            when (state) {
                AiPlansStepState.EMPTY -> {
                    // The real empty state (NoPlanState from CoachingProgrammeScreen.kt) — a
                    // new onboarding user genuinely has no plan yet, so this is exactly what
                    // they'd see on the real AI Plans tab, not an approximation of it.
                    TourHighlight(modifier = Modifier.fillMaxSize()) {
                        NoPlanState(onCreatePlan = { state = AiPlansStepState.GENERATING })
                    }
                }
                AiPlansStepState.GENERATING -> {
                    Column(
                        modifier = Modifier.fillMaxSize().padding(Spacing.xl),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        CircularProgressIndicator(color = Colors.primary)
                        Spacer(modifier = Modifier.height(Spacing.lg))
                        Text("Generating your training plan…", style = AppTextStyles.body, color = Colors.textSecondary, textAlign = TextAlign.Center)
                    }
                }
                AiPlansStepState.READY -> {
                    Column(
                        modifier = Modifier.fillMaxSize().padding(Spacing.xl),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        Box(
                            modifier = Modifier.size(96.dp).background(Colors.primary.copy(alpha = 0.12f), CircleShape),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(Icons.Filled.Psychology, contentDescription = null, tint = Colors.primary, modifier = Modifier.size(44.dp))
                        }
                        Spacer(modifier = Modifier.height(Spacing.xl))
                        Text("Your Plan Is Ready", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Colors.textPrimary, textAlign = TextAlign.Center)
                        Spacer(modifier = Modifier.height(Spacing.md))
                        Text(
                            "Built around your goal, fitness level, and schedule — and it adjusts automatically as your training progresses.",
                            fontSize = 15.sp, color = Colors.textSecondary, textAlign = TextAlign.Center, lineHeight = 22.sp,
                        )
                        Spacer(modifier = Modifier.height(Spacing.xl))
                        TourHighlight {
                            Button(
                                onClick = onAdvance,
                                modifier = Modifier.fillMaxWidth().height(56.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = Colors.primary, contentColor = Colors.buttonText),
                                shape = RoundedCornerShape(BorderRadius.lg),
                            ) {
                                Text("Continue", fontWeight = FontWeight.Bold, fontSize = 16.sp)
                            }
                        }
                    }
                }
            }
        }
        TourPromptBanner(
            when (state) {
                AiPlansStepState.EMPTY -> "Tap \"Generate My Training Plan\" to see your AI Coach build one."
                AiPlansStepState.GENERATING -> "Your AI Coach is putting your plan together…"
                AiPlansStepState.READY -> "Tap Continue to finish the tour."
            }
        )
    }
}
