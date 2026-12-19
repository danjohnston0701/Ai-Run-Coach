@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)

package live.airuncoach.airuncoach.ui.screens

import live.airuncoach.airuncoach.ui.components.AboutYourZonesSheet
import live.airuncoach.airuncoach.ui.components.AboutZonesLink


import live.airuncoach.airuncoach.domain.model.HeartRateZones
import live.airuncoach.airuncoach.ui.components.SessionBreakdownCard
import live.airuncoach.airuncoach.ui.components.hasReps
import live.airuncoach.airuncoach.ui.components.FREE_TRIAL_DAYS
import live.airuncoach.airuncoach.ui.components.WatchOnlyRunNotice
import live.airuncoach.airuncoach.domain.model.isWatchOnlySession
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import android.graphics.Bitmap
import android.view.View
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.*
import androidx.compose.ui.platform.LocalDensity
import kotlin.math.roundToInt
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import live.airuncoach.airuncoach.utils.RunNaming
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.OpenInBrowser
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Text
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.Image
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.core.view.drawToBitmap
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.BitmapDescriptorFactory
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.android.gms.maps.model.LatLngBounds
import com.google.maps.android.compose.*
import live.airuncoach.airuncoach.R
import live.airuncoach.airuncoach.domain.model.KmSplit
import live.airuncoach.airuncoach.domain.model.LocationPoint
import live.airuncoach.airuncoach.domain.model.RunSession
import live.airuncoach.airuncoach.domain.model.DismissReason
import live.airuncoach.airuncoach.domain.model.StrugglePoint
import live.airuncoach.airuncoach.domain.model.WeatherData
import live.airuncoach.airuncoach.domain.model.getDisplayText
import live.airuncoach.airuncoach.domain.model.AiCoachingNote
import live.airuncoach.airuncoach.network.model.BasicRunInsights
import live.airuncoach.airuncoach.network.model.ComprehensiveRunAnalysis
import live.airuncoach.airuncoach.network.model.GarminInsights
import live.airuncoach.airuncoach.network.model.GroupRunDebriefResponse
import live.airuncoach.airuncoach.network.model.GroupRunParticipantResult
import live.airuncoach.airuncoach.network.model.GroupRunResultsResponse
import live.airuncoach.airuncoach.network.model.RacePrediction
import live.airuncoach.airuncoach.network.model.RacePredictionsResponse
import live.airuncoach.airuncoach.network.model.TechnicalAnalysis
import live.airuncoach.airuncoach.ui.components.CoachingPlanBadge
import live.airuncoach.airuncoach.ui.components.AdaptivePlanUpdateSection
import live.airuncoach.airuncoach.ui.components.TrainingLoadCard
import live.airuncoach.airuncoach.analytics.calculateTrainingLoad
import live.airuncoach.airuncoach.ui.theme.AppTextStyles
import live.airuncoach.airuncoach.ui.theme.Colors
import live.airuncoach.airuncoach.ui.theme.Spacing
import live.airuncoach.airuncoach.viewmodel.AiAnalysisState
import live.airuncoach.airuncoach.viewmodel.GoalsViewModel
import live.airuncoach.airuncoach.viewmodel.GoalsViewModelFactory
import live.airuncoach.airuncoach.viewmodel.RunSummaryViewModel
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/** When true, charts should fill all available space instead of using a fixed height */
private val LocalFullscreenChart = compositionLocalOf { false }

/**
 * FLAGSHIP Run Summary Screen
 * - 3 tabs (Summary/Data/Achievements)
 * - Google Maps route
 * - Vico charts (1.13.1) with animated mode switch + styled container
 * - Expandable AI sections
 * - Shareable summary card (text share + optional bitmap share helper)
 * - Optional "lastRun" for delta stats (wire from VM later)
 */
@Composable
fun RunSummaryScreenFlagship(
    runId: String,
    onNavigateBack: () -> Unit = {},
    onNavigateToLogin: () -> Unit = {},
    onNavigateToShareImage: (String) -> Unit = {},
    onNavigateToShareVideo: (String) -> Unit = {},
    onNavigateToSubscription: () -> Unit = {},
    onNavigateToBadges: () -> Unit = {},
    onNavigateToRun: (String) -> Unit = {},
    viewModel: RunSummaryViewModel = hiltViewModel(),
    lastRunForDelta: RunSession? = null, // optional: wire later from your VM/store
) {
    // Badges (server/badges.ts): what this run earned, PBs, what's next, and a one-off celebration.
    val runBadgesViewModel: live.airuncoach.airuncoach.viewmodel.RunBadgesViewModel = hiltViewModel(key = "run_badges_$runId")
    LaunchedEffect(runId) { runBadgesViewModel.load(runId) }
    val runBadgesState by runBadgesViewModel.state.collectAsState()
    val badgeCelebration by runBadgesViewModel.celebrate.collectAsState()
    val context = LocalContext.current
    val consentManager = remember { live.airuncoach.airuncoach.data.AiConsentManager(context) }
    var aiConsentGranted by remember { mutableStateOf(consentManager.isAiConsentGranted()) }
    var showAiConsentSheet by remember { mutableStateOf(false) }

    val runSession by viewModel.runSession.collectAsState()
    val analysisState by viewModel.analysisState.collectAsState()
    val isLoadingRun by viewModel.isLoadingRun.collectAsState()
    val loadError by viewModel.loadError.collectAsState()
    val userPostRunComments by viewModel.userPostRunComments.collectAsState()
    val strugglePoints by viewModel.strugglePoints.collectAsState()
    val isAdmin = viewModel.isAdminUser()
    // User profile — for personalised metric targets (Tanaka max HR, cadence by height+age)
    val currentUser by viewModel.currentUser.collectAsState()
    val userAge = currentUser?.age
    val userHeightCm = currentUser?.height  // stored in cm on server
    val userWeightKg = currentUser?.weight  // stored in kg on server
    val isGarminConnected by viewModel.isGarminConnected.collectAsState()
    val runPersonalBests by viewModel.runPersonalBests.collectAsState()
    // Group run leaderboard
    val linkedGroupRunId by viewModel.linkedGroupRunId.collectAsState()
    val linkedGroupRunName by viewModel.linkedGroupRunName.collectAsState()
    val groupRunResults by viewModel.groupRunResults.collectAsState()
    val isLoadingGroupRun by viewModel.isLoadingGroupRun.collectAsState()
    val groupRunDebrief by viewModel.groupRunDebrief.collectAsState()
    val isLoadingDebrief by viewModel.isLoadingDebrief.collectAsState()
    val hasGroupRun = linkedGroupRunId != null
    val groupRunTabOffset = if (hasGroupRun) 1 else 0
    // Dynamics tab is injected between Graphs and Data when Running Dynamics data is available.
    // Check for actual Running Dynamics metrics, not just hasGarminData flag (which is broader).
    // dynamicsTabOffset shifts Data/Badges indices by 1 when the Dynamics tab is present.
    val hasDynamicsTab = runSession?.let {
        !it.groundContactTimeData.isNullOrEmpty() ||
        !it.verticalOscillationData.isNullOrEmpty() ||
        !it.verticalRatioData.isNullOrEmpty() ||
        !it.strideLengthData.isNullOrEmpty()
    } == true
    val dynamicsTabOffset = if (hasDynamicsTab) 1 else 0

    // Race Predictor
    val racePredictions by viewModel.racePredictions.collectAsState()
    val isLoadingRacePredictions by viewModel.isLoadingRacePredictions.collectAsState()

    LaunchedEffect(runId) {
        // Always reload when runId changes (navigating back and reopening should refresh data including coaching notes)
        viewModel.loadRunById(runId)
    }

    var selectedTab by remember { mutableStateOf(0) }
    var showRenameDialog by remember { mutableStateOf(false) }
    var runNameDraft by remember { mutableStateOf("") }
    // PB celebration dialog — shown once per screen visit (local flag, banner remains visible)
    var pbCelebrationDismissed by remember { mutableStateOf(false) }

    // "Save to…" picker for the run's .FIT file: the runner chooses where it goes, so they can
    // find it again (e.g. to upload to Strava). It used to be written straight into Downloads.
    var fitExportRunId by remember { mutableStateOf<String?>(null) }
    val saveFitLauncher = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.CreateDocument("application/octet-stream")
    ) { uri ->
        val runId = fitExportRunId
        fitExportRunId = null
        if (uri != null && runId != null) viewModel.saveRunFit(runId, uri)
    }

    // Delete confirmation dialog state
    var showDeleteConfirm by remember { mutableStateOf(false) }
    var deleteError by remember { mutableStateOf<String?>(null) }
    val isDeleting by viewModel.isDeleting.collectAsState()

    // Goal celebration dialog state
    var showGoalCelebration by remember { mutableStateOf(false) }
    var achievedGoals by remember { mutableStateOf<List<live.airuncoach.airuncoach.domain.model.Goal>>(emptyList()) }
    var selectedGoalForCompletion by remember { mutableStateOf<live.airuncoach.airuncoach.domain.model.Goal?>(null) }
    
    // Create GoalsViewModel to check for achieved goals (using compose viewModel with factory)
    val goalsViewModel: GoalsViewModel = viewModel(factory = GoalsViewModelFactory(LocalContext.current))

    LaunchedEffect(runSession?.name) {
        runNameDraft = runSession?.name.orEmpty()
    }
    
    // Check for achieved goals when run session is loaded
    LaunchedEffect(runSession) {
        runSession?.let { session ->
            // Load goals first if not already loaded
            goalsViewModel.loadGoals()
            
            // Wait a bit for goals to load
            kotlinx.coroutines.delay(500)
            
            // Check if any goals were achieved by this run
            val runDurationSeconds = session.duration / 1000 // Convert milliseconds to seconds
            val goals = goalsViewModel.checkGoalsMetByRun(session.distance, runDurationSeconds, session.startTime)
            
            // Filter out goals that are already completed or already linked to this run session
            val validGoals = goals.filter { goal ->
                !goal.isCompleted && (goal.relatedRunSessionIds?.contains(session.id) != true)
            }
            
            if (validGoals.isNotEmpty()) {
                achievedGoals = validGoals
                selectedGoalForCompletion = validGoals.first()
                showGoalCelebration = true
            }
        }
    }

    val runTitle = runSession?.let { RunNaming.displayName(it.name, it.sessionType, it.startTime, it.workoutType) }
        ?: "Run Insights"

    Scaffold(
        containerColor = Colors.backgroundRoot,
        contentWindowInsets = WindowInsets(0), // outer Scaffold already handles nav bar insets
        topBar = {
            RunSummaryTopBarFlagship(
                title = runTitle,
                subtitle = runSession?.let {
                    "${it.getFormattedDate()} • ${
                        SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(it.startTime))
                    }"
                } ?: "",
                onBack = onNavigateBack,
                onRename = {
                    runNameDraft = runTitle
                    showRenameDialog = true
                },
                onShare = {
                    viewModel.shareRunWithLink(context)
                },
                difficultyLabel = runSession?.let { formatTerrainLabel(it.getDifficultyLevel()) }
            )
        }
    ) { padding ->
        when {
            isLoadingRun -> CenterLoading(padding)
            loadError != null -> ErrorViewFlagship(
                error = loadError!!,
                onBack = onNavigateBack,
                onLogin = onNavigateToLogin,
                // A run that won't load is the one users most want rid of (a 0-distance
                // aborted start, for instance). Without this the error view is a dead end:
                // the whole summary — Delete included — is replaced by it.
                onDelete = { showDeleteConfirm = true }
            )
            runSession != null -> {
                // Store in local variable to avoid delegated property smart cast issue
                val session = runSession
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(padding)
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .weight(1f)
                    ) {
                        when {
                        selectedTab == 0 -> AiInsightsTabContent(
                            run = session!!,
                            lastRunForDelta = lastRunForDelta,
                            analysisState = analysisState,
                            strugglePoints = strugglePoints,
                            comments = userPostRunComments,
                            onCommentsChange = viewModel::updatePostRunComments,
                            onGenerateAi = {
                                if (aiConsentGranted) {
                                    viewModel.generateAIAnalysis()
                                } else {
                                    showAiConsentSheet = true
                                }
                            },
                            onRetryAi = { viewModel.retryAIAnalysis() },
                            isGarminConnected = isGarminConnected,
                            onEnrichWithGarmin = { viewModel.enrichRunWithGarminData() },
                            isEnrichingWithGarmin = viewModel.isEnrichingWithGarmin.collectAsState().value,
                            isWaitingForGarminSync = viewModel.isWaitingForGarminSync.collectAsState().value,
                            coachingNotes = session!!.aiCoachingNotes,
                            onShareCard = {
                                // share a “summary card” (text now; optional bitmap helper included below)
                                viewModel.shareRunWithLink(context)
                            },
                            onDelete = { showDeleteConfirm = true },
                            onStruggleComment = viewModel::updateStrugglePointComment,
                            onStruggleDismiss = viewModel::dismissStrugglePoint,
                            onStruggleRestore = viewModel::restoreStrugglePoint,
                            difficultyLabel = session?.let { formatTerrainLabel(it.getDifficultyLevel()) },
                            onCreateShareImage = { onNavigateToShareImage(runId) },
                            onCreateShareVideo = { onNavigateToShareVideo(runId) },
                            selectedTab = selectedTab,
                            onTabSelected = { selectedTab = it },
                            personalBests = runPersonalBests,
                            aiConsentGranted = aiConsentGranted,
                            onRequestAiConsent = { showAiConsentSheet = true },
                            hasGroupRun = hasGroupRun,
                            hasDynamicsTab = hasDynamicsTab,
                            onNavigateToSubscription = onNavigateToSubscription,
                            pendingAdaptations = viewModel.pendingAdaptations.collectAsState().value,
                            isLoadingAdaptations = viewModel.isLoadingAdaptations.collectAsState().value,
                            onAcceptAdaptation = { adaptationId -> viewModel.acceptAdaptation(adaptationId) },
                            onDeclineAdaptation = { adaptationId -> viewModel.declineAdaptation(adaptationId) },
                            endTrim = viewModel.endTrim.collectAsState().value,
                            isEndTrimBusy = viewModel.isEndTrimBusy.collectAsState().value,
                            onApplyEndTrim = viewModel::applyEndTrim,
                            onDismissEndTrim = viewModel::dismissEndTrim,
                            onUndoEndTrim = viewModel::undoEndTrim,
                        )

                        // Tab 1: Group Run leaderboard (only when run is linked to a group run)
                        selectedTab == 1 && hasGroupRun -> GroupRunLeaderboardTab(
                            run = session!!,
                            groupRunName = linkedGroupRunName,
                            results = groupRunResults,
                            isLoading = isLoadingGroupRun,
                            onRefresh = { viewModel.refreshGroupRunResults() },
                            selectedTab = selectedTab,
                            onTabSelected = { selectedTab = it },
                            hasGroupRun = true,
                            debrief = groupRunDebrief,
                            isLoadingDebrief = isLoadingDebrief,
                            onRequestDebrief = { viewModel.loadGroupRunDebrief() },
                        )

                        selectedTab == 1 + groupRunTabOffset -> SummaryTabContent(
                            run = session!!,
                            lastRunForDelta = lastRunForDelta,
                            strugglePoints = strugglePoints,
                            onDelete = { showDeleteConfirm = true },
                            selectedTab = selectedTab,
                            onTabSelected = { selectedTab = it },
                            personalBests = runPersonalBests,
                            hasGroupRun = hasGroupRun,
                            hasDynamicsTab = hasDynamicsTab,
                            userAge = userAge,
                        )

                        selectedTab == 2 + groupRunTabOffset -> GraphsTabContent(
                            run = session!!,
                            onDelete = { showDeleteConfirm = true },
                            selectedTab = selectedTab,
                            onTabSelected = { selectedTab = it },
                            hasGroupRun = hasGroupRun,
                            hasDynamicsTab = hasDynamicsTab,
                            userAge = userAge,
                            userHeightCm = userHeightCm,
                            userWeightKg = userWeightKg,
                        )

                        // Dynamics tab — only shown when run has Garmin watch data
                        hasDynamicsTab && selectedTab == 3 + groupRunTabOffset -> DynamicsTabContent(
                            run = session!!,
                            viewModel = viewModel,
                            onDelete = { showDeleteConfirm = true },
                            selectedTab = selectedTab,
                            onTabSelected = { selectedTab = it },
                            hasGroupRun = hasGroupRun,
                            hasDynamicsTab = hasDynamicsTab,
                        )

                        selectedTab == 3 + groupRunTabOffset + dynamicsTabOffset -> DataTabFlagship(
                            run = session!!,
                            onDownloadGpx = {
                                fitExportRunId = session!!.id
                                val stamp = java.text.SimpleDateFormat("yyyyMMdd_HHmmss", java.util.Locale.US).format(java.util.Date())
                                saveFitLauncher.launch("run_$stamp.fit")
                            },
                            onDelete = { showDeleteConfirm = true },
                            selectedTab = selectedTab,
                            onTabSelected = { selectedTab = it },
                            hasGroupRun = hasGroupRun,
                            hasDynamicsTab = hasDynamicsTab,
                        )
                        selectedTab == 4 + groupRunTabOffset + dynamicsTabOffset -> AchievementsTabFlagship(
                            run = session!!,
                            analysisState = analysisState,
                            runBadges = runBadgesState,
                            onOpenCabinet = onNavigateToBadges,
                            onOpenRun = { id -> if (id != runId) onNavigateToRun(id) },
                            onDelete = { showDeleteConfirm = true },
                            selectedTab = selectedTab,
                            onTabSelected = { selectedTab = it },
                            hasGroupRun = hasGroupRun,
                            hasDynamicsTab = hasDynamicsTab,
                        )
                    }
                        }
                    }
                
                // Goal Achieved Celebration Dialog
                if (showGoalCelebration && selectedGoalForCompletion != null && session != null) {
                    val runDistance = session!!.getDistanceInKm()
                    val formattedDistance = if (runDistance >= 1) {
                        String.format(Locale.US, "%.2f km", runDistance)
                    } else {
                        String.format(Locale.US, "%.0f m", session!!.distance)
                    }
                    
                    GoalAchievedCelebrationDialog(
                        goalTitle = selectedGoalForCompletion!!.title,
                        goalType = selectedGoalForCompletion!!.type,
                        runDistance = formattedDistance,
                        onKeepActive = {
                            // Keep goal active and link this run session to it
                            selectedGoalForCompletion?.id?.let { goalId ->
                                goalsViewModel.linkRunSessionToGoal(goalId, runSession!!.id)
                            }
                            showGoalCelebration = false
                        },
                        onMarkComplete = {
                            // Mark goal as complete and link this run session to it
                            selectedGoalForCompletion?.id?.let { goalId ->
                                goalsViewModel.completeGoal(goalId, runSession!!.id, keepActive = false)
                            }
                            showGoalCelebration = false
                        },
                        onDismiss = { showGoalCelebration = false }
                    )
                }

                // Personal Best Celebration Dialog — one-time confetti; banner persists separately
                if (runPersonalBests.isNotEmpty() && !pbCelebrationDismissed) {
                    PersonalBestCelebrationDialog(
                        categories = runPersonalBests,
                        onDismiss = { pbCelebrationDismissed = true }
                    )
                }

                // Badge celebration: badges this run earned that the runner hasn't seen yet. Waits
                // for the PB and goal dialogs so only one celebration shows at a time.
                if (badgeCelebration.isNotEmpty() && !showGoalCelebration &&
                    (runPersonalBests.isEmpty() || pbCelebrationDismissed)) {
                    live.airuncoach.airuncoach.ui.components.BadgeCelebrationDialog(
                        badges = badgeCelebration,
                        onDismiss = { runBadgesViewModel.dismissCelebration() },
                        onViewAll = onNavigateToBadges,
                    )
                }

                if (showRenameDialog) {
                    RenameDialogFlagship(
                        runNameDraft = runNameDraft,
                        onDraftChange = { runNameDraft = it },
                        onSave = {
                            // Persist the rename to the server and update local state
                            viewModel.renameRun(runNameDraft.ifBlank { null })
                            showRenameDialog = false
                        },
                        onCancel = { showRenameDialog = false }
                    )
                }
                
                // Garmin enrichment modals
                val isEnrichingWithGarmin       = viewModel.isEnrichingWithGarmin.collectAsState().value
                val isWaitingForGarminSync      = viewModel.isWaitingForGarminSync.collectAsState().value
                val showGarminSyncPendingDialog = viewModel.showGarminSyncPendingDialog.collectAsState().value
                val garminEnrichmentError       = viewModel.garminEnrichmentError.collectAsState().value
                val garminNeedsReconnect        = viewModel.garminNeedsReconnect.collectAsState().value

                if (isEnrichingWithGarmin) {
                    GarminEnrichmentLoadingModal()
                }

                if (isWaitingForGarminSync) {
                    GarminWaitingForSyncModal()
                }

                if (showGarminSyncPendingDialog) {
                    GarminSyncPendingDialog(
                        onDismiss = { viewModel.dismissGarminSyncPendingDialog() }
                    )
                }

                if (garminEnrichmentError != null) {
                    GarminEnrichmentErrorDialog(
                        errorMessage = garminEnrichmentError,
                        onDismiss = { viewModel.clearGarminEnrichmentError() }
                    )
                }

                if (garminNeedsReconnect) {
                    GarminReconnectDialog(
                        onDismiss = { viewModel.dismissGarminReconnect() }
                    )
                }
            }
        }
    }

    // Delete dialogs live outside the `when` above so they also render over the
    // error view — a run that failed to load still has to be deletable.
    if (showDeleteConfirm) {
        AlertDialog(
            onDismissRequest = { showDeleteConfirm = false },
            containerColor = Colors.backgroundSecondary,
            title = {
                Text(
                    "Delete Run?",
                    style = AppTextStyles.h3.copy(fontWeight = FontWeight.Bold),
                    color = Colors.textPrimary
                )
            },
            text = {
                Text(
                    "This will permanently delete this run and all associated data. This cannot be undone.",
                    style = AppTextStyles.body,
                    color = Colors.textSecondary
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        showDeleteConfirm = false
                        viewModel.deleteRun(
                            onSuccess = { onNavigateBack() },
                            onError = { error ->
                                deleteError = error
                                Log.e("RunSummaryScreen", "Delete error: $error")
                            }
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Colors.error)
                ) {
                    Text("Delete", color = androidx.compose.ui.graphics.Color.White, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                OutlinedButton(onClick = { showDeleteConfirm = false }) {
                    Text("Cancel", color = Colors.textSecondary)
                }
            }
        )
    }

    // Deleting takes a few seconds on the server. Without visible progress runners backed
    // out mid-delete, and the success callback then popped the screen underneath too.
    if (isDeleting) {
        androidx.activity.compose.BackHandler(enabled = true) { /* wait for the delete */ }
        AlertDialog(
            onDismissRequest = { },
            containerColor = Colors.backgroundSecondary,
            title = { Text("Deleting run…", color = Colors.textPrimary, style = AppTextStyles.h3) },
            text = {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(24.dp),
                        color = Colors.primary,
                        strokeWidth = 2.5.dp
                    )
                    Spacer(Modifier.width(16.dp))
                    Text("This can take a few seconds.", color = Colors.textSecondary, style = AppTextStyles.body)
                }
            },
            confirmButton = { }
        )
    }

    // Delete error snackbar
    if (deleteError != null) {
        AlertDialog(
            onDismissRequest = { deleteError = null },
            containerColor = Colors.backgroundSecondary,
            title = { Text("Delete Failed", color = Colors.error, style = AppTextStyles.h3) },
            text = { Text(deleteError ?: "Unknown error", color = Colors.textSecondary, style = AppTextStyles.body) },
            confirmButton = {
                Button(onClick = { deleteError = null }, colors = ButtonDefaults.buttonColors(containerColor = Colors.primary)) {
                    Text("OK")
                }
            }
        )
    }

    // AI Consent sheet — shown when user taps "Generate AI Insights" without consent
    if (showAiConsentSheet) {
        AiConsentBottomSheet(
            onAllow = {
                consentManager.setConsent(granted = true)
                aiConsentGranted = true
                showAiConsentSheet = false
                viewModel.generateAIAnalysis()
            },
            onDecline = {
                consentManager.setConsent(granted = false)
                aiConsentGranted = false
                showAiConsentSheet = false
            },
            onDismiss = { showAiConsentSheet = false }
        )
    }
}

/* -------------------------------- TOP BAR -------------------------------- */

@Composable
internal fun RunSummaryTopBarFlagship(
    title: String,
    subtitle: String,
    onBack: () -> Unit,
    onRename: () -> Unit,
    onShare: () -> Unit,
    difficultyLabel: String?
) {
    // Compact header pinned to top.
    // Note: do NOT add statusBarsPadding here — the outer Scaffold (MainScreen) already applies
    // innerPadding (which includes the status bar offset) to the NavHost, so adding it again
    // causes a double-gap between the status bar and the back button.
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(Colors.backgroundRoot)
            .padding(horizontal = 4.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        IconButton(onClick = onBack) {
            Icon(Icons.Default.ArrowBack, contentDescription = "Back", tint = Colors.textPrimary)
        }
        // The title itself opens rename too — it's the obvious place to tap.
        Column(modifier = Modifier.weight(1f).clickable(onClick = onRename)) {
            Text(
                title,
                style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold),
                color = Colors.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            if (subtitle.isNotBlank()) {
                Text(subtitle, style = AppTextStyles.small, color = Colors.textSecondary)
            }
        }
        IconButton(onClick = onRename) {
            Icon(Icons.Default.Edit, contentDescription = "Rename", tint = Colors.textPrimary)
        }
    }
}

/**
 * Strava data attribution banner — REQUIRED by Strava API Brand Guidelines.
 *
 * Displays a "View on Strava" link in Strava orange (#FC5200) whenever a run
 * screen is showing data that originated from Strava (externalSource == "strava").
 *
 * Per guidelines: "If you choose to link back to any original Strava data sources
 * presented in your application you must use the following text format, 'View on Strava'.
 * Text link should be identifiable as a link by using bold weight, underline, or orange color."
 */
@Composable
private fun StravaAttributionBanner(stravaActivityId: String) {
    val context = LocalContext.current
    val stravaUrl = "https://www.strava.com/activities/$stravaActivityId"

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(Color(0xFFFC5200).copy(alpha = 0.07f))
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        // Official "Powered by Strava" logo — per Strava API Brand Guidelines
        Image(
            painter = painterResource(id = R.drawable.ic_strava_powered_by),
            contentDescription = "Powered by Strava",
            modifier = Modifier.height(22.dp),
            contentScale = ContentScale.Fit
        )

        // "View on Strava" link — bold + orange per brand guidelines
        Text(
            text = "View on Strava",
            style = AppTextStyles.caption.copy(
                fontWeight = FontWeight.Bold,
                color = Color(0xFFFC5200)
            ),
            modifier = Modifier.clickable {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(stravaUrl))
                context.startActivity(intent)
            }
        )
    }
}

/**
 * Pinned Garmin attribution header that stays visible while scrolling
 */
@Composable
private fun GarminAttributionHeader(deviceName: String) {
    // Attribution hidden
}

@Composable
private fun GarminDataDisclosure(disclosureType: String = "chart") {
    // Attribution hidden
}

/** Format terrain label for display */
private fun formatTerrainLabel(terrain: String): String {
    return when (terrain.lowercase()) {
        "flat" -> "FLAT"
        "rolling" -> "ROLLING"
        "hilly" -> "HILLY"
        "steep" -> "STEEP"
        "extreme" -> "EXTREME"
        else -> terrain.uppercase()
    }
}

@Composable
private fun DifficultyPillFlagship(label: String) {
    Box(
        modifier = Modifier
            .padding(end = 8.dp)
            .background(Colors.primary.copy(alpha = 0.16f), RoundedCornerShape(999.dp))
            .border(1.dp, Colors.primary.copy(alpha = 0.35f), RoundedCornerShape(999.dp))
            .padding(horizontal = 10.dp, vertical = 6.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = label,
            style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
            color = Colors.primary
        )
    }
}

@Composable
private fun RunTabsFlagship(
    selected: Int,
    onSelected: (Int) -> Unit,
    hasGroupRun: Boolean = false,
    hasDynamicsTab: Boolean = false
) {
    val labels = remember(hasGroupRun, hasDynamicsTab) {
        buildList {
            add("Ai Insights")
            if (hasGroupRun) add("Group Run")
            add("Summary")
            add("Graphs")
            if (hasDynamicsTab) add("Dynamics")
            add("Data")
            add("Badges")
        }
    }
    ScrollableTabRow(
        selectedTabIndex = selected,
        containerColor = Colors.backgroundRoot,
        contentColor = Colors.primary,
        edgePadding = Spacing.lg
    ) {
        labels.forEachIndexed { index, text ->
            Tab(
                selected = selected == index,
                onClick = { onSelected(index) },
                text = {
                    Text(
                        text = text,
                        style = AppTextStyles.caption.copy(
                            fontWeight = if (selected == index) FontWeight.Bold else FontWeight.Medium
                        )
                    )
                },
                selectedContentColor = Colors.primary,
                unselectedContentColor = Colors.textMuted
            )
        }
    }
}

/* ------------------------------- TAB: GROUP RUN LEADERBOARD ------------------------------ */

@Composable
private fun GroupRunLeaderboardTab(
    run: RunSession,
    groupRunName: String?,
    results: GroupRunResultsResponse?,
    isLoading: Boolean,
    onRefresh: () -> Unit,
    selectedTab: Int = 1,
    onTabSelected: (Int) -> Unit = {},
    hasGroupRun: Boolean = true,
    debrief: GroupRunDebriefResponse? = null,
    isLoadingDebrief: Boolean = false,
    onRequestDebrief: () -> Unit = {},
    hasDynamicsTab: Boolean = false,
) {
    var activeMetricTab by remember { mutableStateOf(0) }
    val metricTabs = listOf("Summary", "Pace", "SPM", "Elevation", "HR")

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = Spacing.lg),
        contentPadding = PaddingValues(bottom = Spacing.xl),
        verticalArrangement = Arrangement.spacedBy(Spacing.md)
    ) {
        // Tab bar (sticky navigation — same pattern as every other tab)
        item {
            RunTabsFlagship(selected = selectedTab, onSelected = onTabSelected, hasGroupRun = hasGroupRun, hasDynamicsTab = hasDynamicsTab)
        }

        // ── Group run name header ──────────────────────────────────────────────
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text(
                        text = groupRunName ?: "Group Run",
                        style = AppTextStyles.h3.copy(fontWeight = FontWeight.ExtraBold),
                        color = Colors.textPrimary
                    )
                    val finished = results?.finishedCount
                    val total = results?.totalCount
                    Text(
                        text = when {
                            finished == null || total == null -> "Results"
                            finished < total -> "$finished of $total finished · updating live"
                            else -> "All $total finished"
                        },
                        style = AppTextStyles.small,
                        color = Colors.textMuted
                    )
                }
                IconButton(onClick = onRefresh) {
                    Icon(
                        Icons.Default.Refresh,
                        contentDescription = "Refresh results",
                        tint = Colors.primary
                    )
                }
            }
        }

        // ── AI Debrief card ────────────────────────────────────────────────────
        item {
            when {
                debrief != null -> {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(
                                androidx.compose.ui.graphics.Brush.horizontalGradient(
                                    listOf(Colors.primary.copy(alpha = 0.15f), Colors.backgroundSecondary)
                                )
                            )
                            .padding(Spacing.md)
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("🤖", style = AppTextStyles.h3)
                                Spacer(Modifier.width(Spacing.sm))
                                Text(
                                    "AI Debrief",
                                    style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                                    color = Colors.primary
                                )
                                debrief.rank?.let { rank ->
                                    Spacer(Modifier.width(Spacing.sm))
                                    Text(
                                        "· Finished #$rank of ${debrief.totalFinishers}",
                                        style = AppTextStyles.small,
                                        color = Colors.textMuted
                                    )
                                }
                            }
                            Text(
                                text = debrief.debrief,
                                style = AppTextStyles.body,
                                color = Colors.textPrimary
                            )
                        }
                    }
                }
                isLoadingDebrief -> {
                    Box(
                        modifier = Modifier.fillMaxWidth(),
                        contentAlignment = Alignment.Center
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(Spacing.sm)
                        ) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), color = Colors.primary, strokeWidth = 2.dp)
                            Text("Generating AI debrief…", style = AppTextStyles.small, color = Colors.textMuted)
                        }
                    }
                }
                else -> {
                    OutlinedButton(
                        onClick = onRequestDebrief,
                        modifier = Modifier.fillMaxWidth(),
                        border = androidx.compose.foundation.BorderStroke(1.dp, Colors.primary),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(
                            painterResource(R.drawable.icon_ai_vector),
                            contentDescription = null,
                            tint = Colors.primary,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(Modifier.width(Spacing.sm))
                        Text("Get AI Group Debrief", color = Colors.primary, style = AppTextStyles.body)
                    }
                }
            }
        }

        // ── Metric tabs ────────────────────────────────────────────────────────
        item {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm)
            ) {
                metricTabs.forEachIndexed { index, tab ->
                    val isActive = index == activeMetricTab
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(
                                if (isActive) Colors.primary else Colors.backgroundSecondary
                            )
                            .clickable { activeMetricTab = index }
                            .padding(horizontal = Spacing.md, vertical = 6.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = tab,
                            style = AppTextStyles.caption.copy(fontWeight = FontWeight.SemiBold),
                            color = if (isActive) Color.White else Colors.textSecondary
                        )
                    }
                }
            }
        }

        // ── Loading / empty state ──────────────────────────────────────────────
        if (isLoading) {
            item {
                Box(
                    modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.xl),
                    contentAlignment = Alignment.Center
                ) {
                    CircularProgressIndicator(color = Colors.primary)
                }
            }
        } else if (results?.results.isNullOrEmpty()) {
            item {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Colors.backgroundSecondary, RoundedCornerShape(12.dp))
                        .padding(Spacing.lg),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = "No results yet — runners will appear here once they finish.",
                        style = AppTextStyles.body,
                        color = Colors.textMuted,
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center
                    )
                }
            }
        } else {
            // ── Results table based on active metric tab ────────────────────────
            item {
                when (activeMetricTab) {
                    0 -> GroupRunSummaryTable(results?.results ?: emptyList())
                    1 -> GroupRunPaceTable(results?.results ?: emptyList())
                    2 -> GroupRunSpmTable(results?.results ?: emptyList())
                    3 -> GroupRunElevationTable(results?.results ?: emptyList())
                    4 -> GroupRunHrTable(results?.results ?: emptyList())
                }
            }
        }
    }
}

// ── Group Run Results Tables ────────────────────────────────────────────────

@Composable
internal fun GroupRunSummaryTable(participants: List<GroupRunParticipantResult>) {
    // Sort by fastest time (shortest duration)
    val sortedParticipants = participants.sortedBy { it.runSession?.duration ?: Long.MAX_VALUE }
    GroupRunResultsTable(
        participants = sortedParticipants,
        columns = listOf(
            GroupRunColumn("Name\nTime", 110.dp) { p -> GroupRunNameTimeCell(p) },
            GroupRunColumn("Avg Pace", 90.dp) { p -> TextCell(p.runSession?.averagePace?.let { "$it/km" } ?: "—") },
            GroupRunColumn("Avg HR", 80.dp)    { p -> TextCell(p.runSession?.heartRate?.takeIf { it > 0 }?.let { "$it bpm" } ?: "—") },
            GroupRunColumn("Cadence", 80.dp)   { p -> TextCell(p.runSession?.cadence?.takeIf { it > 0 }?.let { "$it spm" } ?: "—") },
            GroupRunColumn("Elev Gain", 90.dp) { p -> TextCell(p.runSession?.totalElevationGain?.takeIf { it > 0 }?.let { String.format(Locale.US, "+%.0f m", it) } ?: "—") }
        )
    )
}

@Composable
internal fun GroupRunPaceTable(participants: List<GroupRunParticipantResult>) {
    val sortedParticipants = participants.sortedBy { it.runSession?.averagePace }
    GroupRunResultsTable(
        participants = sortedParticipants,
        columns = listOf(
            GroupRunColumn("Name\nTime", 110.dp) { p -> GroupRunNameTimeCell(p) },
            GroupRunColumn("Avg Pace", 90.dp)    { p -> TextCell(p.runSession?.averagePace?.let { "$it/km" } ?: "—") },
            GroupRunColumn("Distance", 90.dp)    { p -> TextCell(p.runSession?.distance?.let { String.format(Locale.US, "%.2f km", it / 1000.0) } ?: "—") },
            GroupRunColumn("Calories", 80.dp)    { p -> TextCell(p.runSession?.calories?.takeIf { it > 0 }?.let { "$it kcal" } ?: "—") }
        )
    )
}

@Composable
internal fun GroupRunSpmTable(participants: List<GroupRunParticipantResult>) {
    val sortedParticipants = participants.sortedByDescending { it.runSession?.cadence }
    GroupRunResultsTable(
        participants = sortedParticipants,
        columns = listOf(
            GroupRunColumn("Name\nTime", 110.dp) { p -> GroupRunNameTimeCell(p) },
            GroupRunColumn("Avg SPM", 90.dp)     { p -> TextCell(p.runSession?.cadence?.takeIf { it > 0 }?.let { "$it spm" } ?: "—") },
            GroupRunColumn("Max SPM", 90.dp)     { p -> TextCell(p.runSession?.maxCadence?.let { "$it spm" } ?: "—") },
            GroupRunColumn("Avg Pace", 80.dp)    { p -> TextCell(p.runSession?.averagePace?.let { "$it/km" } ?: "—") }
        )
    )
}

@Composable
internal fun GroupRunElevationTable(participants: List<GroupRunParticipantResult>) {
    val sortedParticipants = participants.sortedByDescending { it.runSession?.totalElevationGain }
    GroupRunResultsTable(
        participants = sortedParticipants,
        columns = listOf(
            GroupRunColumn("Name\nTime", 110.dp) { p -> GroupRunNameTimeCell(p) },
            GroupRunColumn("Elev Gain", 90.dp)   { p -> TextCell(p.runSession?.totalElevationGain?.takeIf { it > 0 }?.let { String.format(Locale.US, "+%.0f m", it) } ?: "—") },
            GroupRunColumn("Elev Loss", 90.dp)   { p -> TextCell(p.runSession?.totalElevationLoss?.takeIf { it > 0 }?.let { String.format(Locale.US, "−%.0f m", it) } ?: "—") },
            GroupRunColumn("Avg Pace", 80.dp)    { p -> TextCell(p.runSession?.averagePace?.let { "$it/km" } ?: "—") }
        )
    )
}

@Composable
internal fun GroupRunHrTable(participants: List<GroupRunParticipantResult>) {
    val sortedParticipants = participants.sortedBy { it.runSession?.heartRate?.takeIf { hr -> hr > 0 } ?: Int.MAX_VALUE }
    GroupRunResultsTable(
        participants = sortedParticipants,
        columns = listOf(
            GroupRunColumn("Name\nTime", 110.dp) { p -> GroupRunNameTimeCell(p) },
            GroupRunColumn("Avg HR", 80.dp)      { p -> TextCell(p.runSession?.heartRate?.takeIf { it > 0 }?.let { "$it bpm" } ?: "—") },
            GroupRunColumn("Min HR", 80.dp)      { p -> TextCell(p.runSession?.minHeartRate?.let { "$it bpm" } ?: "—") },
            GroupRunColumn("Avg Pace", 80.dp)    { p -> TextCell(p.runSession?.averagePace?.let { "$it/km" } ?: "—") }
        )
    )
}

data class GroupRunColumn(
    val title: String,
    val width: Dp,
    val content: @Composable (GroupRunParticipantResult) -> Unit
)

@Composable
private fun GroupRunResultsTable(
    participants: List<GroupRunParticipantResult>,
    columns: List<GroupRunColumn>
) {
    // Single shared scroll state so header + all rows scroll in sync
    val sharedScrollState = rememberScrollState()

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(Colors.backgroundSecondary, RoundedCornerShape(12.dp))
            .clip(RoundedCornerShape(12.dp))
    ) {
        // Header row
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(sharedScrollState)
                .padding(Spacing.md),
            horizontalArrangement = Arrangement.spacedBy(Spacing.sm)
        ) {
            columns.forEach { column ->
                Box(modifier = Modifier.width(column.width)) {
                    Text(
                        text = column.title,
                        style = AppTextStyles.small.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textPrimary,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }
        }

        HorizontalDivider(color = Colors.border.copy(alpha = 0.2f), thickness = 1.dp)

        // Data rows
        participants.forEachIndexed { index, participant ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(sharedScrollState)
                    .background(
                        if (participant.isCurrentUser)
                            Colors.primary.copy(alpha = 0.12f)
                        else if (index % 2 == 0)
                            Colors.backgroundRoot
                        else
                            Colors.backgroundSecondary
                    )
                    .padding(Spacing.md),
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                verticalAlignment = Alignment.CenterVertically
            ) {
                columns.forEach { column ->
                    Box(modifier = Modifier.width(column.width)) {
                        column.content(participant)
                    }
                }
            }
            if (index < participants.size - 1) {
                HorizontalDivider(color = Colors.border.copy(alpha = 0.1f), thickness = 0.5.dp)
            }
        }
    }
}

@Composable
private fun GroupRunNameTimeCell(participant: GroupRunParticipantResult) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier.fillMaxWidth()
    ) {
        Text(
            text = participant.rank?.let { "#$it ${participant.userName}" } ?: participant.userName,
            style = AppTextStyles.small.copy(fontWeight = FontWeight.Bold),
            color = if (participant.isCurrentUser) Colors.primary else Colors.textPrimary,
            maxLines = 1,
            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis
        )
        Text(
            text = participant.runSession?.duration?.let { ms ->
                val totalSec = ms / 1000
                val h = totalSec / 3600
                val m = (totalSec % 3600) / 60
                val s = totalSec % 60
                if (h > 0) String.format(Locale.US, "%d:%02d:%02d", h, m, s)
                else String.format(Locale.US, "%d:%02d", m, s)
            } ?: when {
                // Marked done with no run linked (no data to compare) vs genuinely still out.
                participant.status == "finished" || participant.completedAt != null -> "Finished"
                participant.status == "not_started" -> "Not started"
                else -> "Running…"
            },
            style = AppTextStyles.small,
            color = Colors.textSecondary
        )
    }
}

@Composable
private fun TextCell(value: String) {
    Text(
        text = value,
        style = AppTextStyles.small,
        color = Colors.textPrimary,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth()
    )
}

/* ------------------------------- TAB: AI INSIGHTS ------------------------------ */

@Composable
internal fun AiInsightsTabContent(
    run: RunSession,
    lastRunForDelta: RunSession?,
    analysisState: AiAnalysisState,
    strugglePoints: List<StrugglePoint> = emptyList(),
    comments: String,
    onCommentsChange: (String) -> Unit,
    onGenerateAi: () -> Unit,
    onRetryAi: () -> Unit = {},
    isGarminConnected: Boolean = false,
    onEnrichWithGarmin: () -> Unit = {},
    isEnrichingWithGarmin: Boolean = false,
    isWaitingForGarminSync: Boolean = false,
    coachingNotes: List<AiCoachingNote> = emptyList(),
    onShareCard: () -> Unit,
    hasDynamicsTab: Boolean = false,
    onDelete: () -> Unit,
    onStruggleComment: (String, String) -> Unit = { _, _ -> },
    onStruggleDismiss: (String, DismissReason) -> Unit = { _, _ -> },
    onStruggleRestore: (String) -> Unit = {},
    difficultyLabel: String? = null,
    onCreateShareImage: () -> Unit = {},
    onCreateShareVideo: () -> Unit = {},
    selectedTab: Int = 0,
    onTabSelected: (Int) -> Unit = {},
    personalBests: List<String> = emptyList(),
    aiConsentGranted: Boolean = true,
    onRequestAiConsent: () -> Unit = {},
    hasGroupRun: Boolean = false,
    onNavigateToSubscription: () -> Unit = {},
    pendingAdaptations: List<live.airuncoach.airuncoach.network.model.PendingAdaptation> = emptyList(),
    isLoadingAdaptations: Boolean = false,
    onAcceptAdaptation: (String) -> Unit = {},
    onDeclineAdaptation: (String) -> Unit = {},
    endTrim: live.airuncoach.airuncoach.network.model.RunEndTrimResponse? = null,
    isEndTrimBusy: Boolean = false,
    onApplyEndTrim: () -> Unit = {},
    onDismissEndTrim: () -> Unit = {},
    onUndoEndTrim: () -> Unit = {},
) {
    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = Spacing.lg),
        contentPadding = PaddingValues(bottom = Spacing.md),
        verticalArrangement = Arrangement.spacedBy(Spacing.lg)
    ) {
        // Tabs for navigation
        item {
            RunTabsFlagship(selected = selectedTab, onSelected = onTabSelected, hasGroupRun = hasGroupRun, hasDynamicsTab = hasDynamicsTab)
        }

        // ── Strava attribution — REQUIRED by Strava API Brand Guidelines ──────
        // Must show "View on Strava" in bold or orange (#FC5200) whenever displaying
        // data that originated from Strava.
        if (run.externalSource == "strava" && !run.externalId.isNullOrBlank()) {
            item {
                StravaAttributionBanner(stravaActivityId = run.externalId!!)
            }
        }

        // Run Completed banner with optional difficulty pill
        item {
            RunCompletedBannerWithDifficulty(difficultyLabel = difficultyLabel, isWalk = run.sessionType.lowercase() == "walk")
        }

        // Personal Best banner — always visible when this run holds any PBs
        if (personalBests.isNotEmpty()) {
            item {
                PersonalBestRunBanner(categories = personalBests)
            }
        }

        // Garmin enrich CTA — prominent banner when Garmin is connected but run not yet enriched
        // Hide if: run is already enriched, or run originated from Garmin (externalSource == 'garmin')
        if (isGarminConnected && run.hasGarminData != true && run.externalSource != "garmin") {
            item {
                GarminEnrichCTACard(
                    isEnriching = isEnrichingWithGarmin,
                    isWaitingForSync = isWaitingForGarminSync,
                    onEnrich = onEnrichWithGarmin
                )
            }
        }

        // Note: Garmin attribution is now shown above the fold (before RunCompletedBanner).
        // The redundant badge here has been removed to avoid duplication.

        item {
            ShareableSummaryCard(
                run = run,
                lastRunForDelta = lastRunForDelta,
                onShare = onShareCard
            )
        }

        // Recorded on the watch with no phone session — explain why there was no live coaching
        // (and that the analysis here is complete), and how to get it next time.
        if (run.isWatchOnlySession) {
            item {
                WatchOnlyRunNotice(isWalk = run.sessionType == "walk")
            }
        }

        // A session that never got moving (a mistaken start, or GPS that never locked) is saved
        // like any other — the server keeps every session so watch hand-offs always have a run —
        // and the runner decides here whether it stays. Keep is remembered per run.
        if (run.distance < NO_DISTANCE_RUN_METERS) {
            item {
                val context = LocalContext.current
                val prefs = remember { context.getSharedPreferences(NO_DISTANCE_PREFS, android.content.Context.MODE_PRIVATE) }
                var kept by remember(run.id) { mutableStateOf(prefs.getBoolean(run.id, false)) }
                if (!kept) {
                    NoDistanceRunCard(
                        isWalk = run.sessionType == "walk",
                        onKeep = {
                            prefs.edit().putBoolean(run.id, true).apply()
                            kept = true
                        },
                        onDiscard = onDelete
                    )
                }
            }
        }

        // "Forgot to stop" — suggest trimming the walk/standstill recorded after the finish
        if (endTrim?.status == "suggested" || endTrim?.status == "applied") {
            item {
                EndTrimCard(
                    endTrim = endTrim,
                    isBusy = isEndTrimBusy,
                    onApply = onApplyEndTrim,
                    onDismiss = onDismissEndTrim,
                    onUndo = onUndoEndTrim
                )
            }
        }

        // Coaching Plan Badge — show if this run is part of a coaching plan
        if (run.linkedPlanId != null) {
            item {
                CoachingPlanBadge(
                    workoutType = run.workoutType,
                    planProgressWeek = run.planProgressWeek,
                    totalWeeks = run.planProgressWeeks
                )
            }
        }

        // Adaptive Plan Update — show pending adaptations if this run is linked to a plan
        if (run.linkedPlanId != null && (pendingAdaptations.isNotEmpty() || isLoadingAdaptations)) {
            item {
                AdaptivePlanUpdateSection(
                    adaptations = pendingAdaptations,
                    isLoading = isLoadingAdaptations,
                    onAccept = onAcceptAdaptation,
                    onDecline = onDeclineAdaptation
                )
            }
        }

        // Create Share Image button
        item {
            CreateShareImageButton(onClick = onCreateShareImage)
        }

        // Share Run Video button
        item {
            CreateShareVideoButton(onClick = onCreateShareVideo)
        }

        // Struggle Point Analysis — moved above map for visibility
        if (strugglePoints.isNotEmpty()) {
            item {
                StrugglePointAnalysisSection(
                    strugglePoints = strugglePoints,
                    onComment = onStruggleComment,
                    onDismiss = onStruggleDismiss,
                    onRestore = onStruggleRestore
                )
            }
        } else {
            item { NoStrugglePointsBanner() }
        }

        // AI Analysis — gated on user's AI consent
        item {
            Text(
                text = "AI Analysis",
                style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                color = Colors.textPrimary
            )
        }

        // Show Garmin data disclosure when insights are derived from Garmin data
        if (run.hasGarminData && aiConsentGranted) {
            item {
                GarminDataDisclosure(disclosureType = "insights")
            }
        }

        if (!aiConsentGranted) {
            // Consent not granted — show a prompt to enable AI
            item {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(18.dp),
                    colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
                    border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.7f))
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(20.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Icon(
                            painter = painterResource(id = R.drawable.icon_ai_vector),
                            contentDescription = null,
                            tint = Colors.primary.copy(alpha = 0.6f),
                            modifier = Modifier.size(32.dp)
                        )
                        Text(
                            text = "AI Analysis Disabled",
                            style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                            color = Colors.textPrimary,
                            textAlign = TextAlign.Center
                        )
                        Text(
                            text = "Enable AI coaching to get personalised insights from your run. Your data is processed securely with zero retention.",
                            style = AppTextStyles.body,
                            color = Colors.textSecondary,
                            textAlign = TextAlign.Center
                        )
                        OutlinedButton(
                            onClick = onRequestAiConsent,
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Colors.primary),
                            border = BorderStroke(1.dp, Colors.primary),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Text("Enable AI Coaching", fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        } else {
            // Check if run originated from Garmin Connect
            if (run.externalSource == "garmin") {
                // AI Analysis unavailable for Garmin-synced runs
                item {
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(18.dp),
                        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary.copy(alpha = 0.6f)),
                        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.5f))
                    ) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(20.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Icon(
                                painter = painterResource(id = R.drawable.icon_lock),
                                contentDescription = null,
                                tint = Colors.textMuted.copy(alpha = 0.6f),
                                modifier = Modifier.size(32.dp)
                            )
                            Text(
                                text = "AI Analysis Unavailable",
                                style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                                color = Colors.textPrimary,
                                textAlign = TextAlign.Center
                            )
                            Text(
                                text = "AI Analysis unavailable on activities synced from Garmin Connect. Complete runs using Ai Run Coach to get AI coaching insights.",
                                style = AppTextStyles.body,
                                color = Colors.textSecondary,
                                textAlign = TextAlign.Center
                            )
                        }
                    }
                }
            } else {
                item {
                    AiSectionFlagship(
                        analysisState = analysisState,
                        comments = comments,
                        coachingNotes = coachingNotes,
                        onCommentsChange = onCommentsChange,
                        onGenerateAi = onGenerateAi,
                        onRetryAi = onRetryAi,
                        run = run,
                        isGarminConnected = isGarminConnected,
                        onEnrichWithGarmin = onEnrichWithGarmin,
                        isEnrichingWithGarmin = isEnrichingWithGarmin,
                        onNavigateToSubscription = onNavigateToSubscription,
                    )
                }
            }
        }

        // Pace Consistency — moved here from Summary tab so it sits alongside the AI analysis.
        // A session with reps is judged rep against rep and recovery against recovery; another
        // variable-pace type (fartlek with no reps recorded…) isn't scored on km splits at all.
        // A session with reps gets the Round 1 summary under the AI analysis (Daniel, 2026-11-22):
        // rep lab (with the rep / recovery consistency), effort trace, pulse.
        val runPhases = run.sessionPhases
        if (runPhases.hasReps()) {
            item { live.airuncoach.airuncoach.ui.components.RepLabCard(runPhases!!, run.routePoints, run.startTime) }
        } else {
            item {
                when {
                    run.workoutType?.lowercase() in live.airuncoach.airuncoach.ui.components.VARIABLE_PACE_TYPES -> Unit
                    else -> PaceConsistencyCard(run = run)
                }
            }
        }
        // Effort trace and pulse on every run (Daniel, 2026-11-23); each hides itself without
        // enough GPS / heart-rate data. Reps are shaded on the trace only when there are any.
        item { live.airuncoach.airuncoach.ui.components.EffortTraceCard(run.routePoints, run.startTime, runPhases) }
        item { live.airuncoach.airuncoach.ui.components.PulseCard(run.routePoints, run.heartRate.takeIf { it > 0 }, run.routePoints.mapNotNull { it.heartRate }.filter { it in 40..230 }.maxOrNull()) }

        // AI Coaching During Run — standalone section, always visible regardless of analysis state
        if (coachingNotes.isNotEmpty()) {
            val filteredNotes = coachingNotes.filter { note ->
                note.message.length >= 30 ||
                !note.message.contains("turn", ignoreCase = true) &&
                !note.message.contains("left", ignoreCase = true) &&
                !note.message.contains("right", ignoreCase = true) &&
                !note.message.contains("hill", ignoreCase = true) &&
                !note.message.contains("ahead", ignoreCase = true) &&
                !note.message.contains("speed", ignoreCase = true) &&
                !note.message.contains("slow", ignoreCase = true) &&
                !note.message.contains("meter", ignoreCase = true) &&
                !note.message.contains("metre", ignoreCase = true)
            }
            if (filteredNotes.isNotEmpty()) {
                item {
                    CoachingDuringRunSection(notes = filteredNotes)
                }
            }
        }

        // Delete run button at the bottom of the tab
        item {
            Spacer(modifier = Modifier.height(Spacing.md))
            OutlinedButton(
                onClick = onDelete,
                modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.outlinedButtonColors(
                    contentColor = Colors.error
                ),
                border = ButtonDefaults.outlinedButtonBorder.copy(
                    brush = SolidColor(Colors.error)
                )
            ) {
                Icon(
                    imageVector = Icons.Default.Delete,
                    contentDescription = "Delete",
                    modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text("Delete Run", fontWeight = FontWeight.Medium)
            }
        }

        item { Spacer(modifier = Modifier.height(Spacing.sm)) }
    }
}

/* ------------------------------- TAB: SUMMARY (MAP + STATS) ------------------------------ */

@Composable
internal fun SummaryTabContent(
    run: RunSession,
    lastRunForDelta: RunSession?,
    strugglePoints: List<StrugglePoint> = emptyList(),
    onDelete: () -> Unit,
    selectedTab: Int = 0,
    onTabSelected: (Int) -> Unit = {},
    personalBests: List<String> = emptyList(),
    hasGroupRun: Boolean = false,
    hasDynamicsTab: Boolean = false,
    userAge: Int? = null,
) {
    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = Spacing.lg),
        contentPadding = PaddingValues(bottom = Spacing.md),
        verticalArrangement = Arrangement.spacedBy(Spacing.lg)
    ) {
        // Tabs for navigation
        item {
            RunTabsFlagship(selected = selectedTab, onSelected = onTabSelected, hasGroupRun = hasGroupRun, hasDynamicsTab = hasDynamicsTab)
        }

        // Personal Best banner — always visible when this run holds any PBs
        if (personalBests.isNotEmpty()) {
            item {
                PersonalBestRunBanner(categories = personalBests)
            }
        }

        // Map
        item {
            if (run.routePoints.isNotEmpty()) {
                RouteMapCardFlagship(
                    points = run.routePoints,
                    strugglePoints = strugglePoints,
                    coachingNotes = run.aiCoachingNotes
                )
            }
        }

        item { HeaderDistanceBlockFlagship(run) }

        item {
            MainStatsGridFlagship(run = run, lastRunForDelta = lastRunForDelta)
        }

        // Phased session (reps): the session breakdown first, then the km splits as usual
        // (Daniel, 2026-11-22: show both, intervals on top).
        val phases = run.sessionPhases
        if (phases.hasReps()) {
            item {
                SessionBreakdownCard(
                    title = live.airuncoach.airuncoach.utils.RunNaming.planWorkoutName(run.workoutType) ?: "Session breakdown",
                    phases = phases!!,
                )
            }
        }
        if (true) { // km splits for every run, phased or not
            // New split bars first, above the original splits table (Daniel, 2026-11-23).
            item {
                if (run.kmSplits.size >= 2) {
                    live.airuncoach.airuncoach.ui.components.KmSplitBarsCard(run.kmSplits, run.distance / 1000.0, run.routePoints)
                }
            }

            item {
                if (run.kmSplits.isNotEmpty()) {
                    KmSplitsCardFlagship(run.kmSplits)
                }
            }

            item { SplitAnalysisCard(run = run) }
        }

        // Effort Score / Training Load
        item { EffortScoreCard(run = run, userAge = userAge) }

        // Delete run button at the bottom of the tab
        item {
            Spacer(modifier = Modifier.height(Spacing.md))
            OutlinedButton(
                onClick = onDelete,
                modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.outlinedButtonColors(
                    contentColor = Colors.error
                ),
                border = ButtonDefaults.outlinedButtonBorder.copy(
                    brush = SolidColor(Colors.error)
                )
            ) {
                Icon(
                    imageVector = Icons.Default.Delete,
                    contentDescription = "Delete",
                    modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text("Delete Run", fontWeight = FontWeight.Medium)
            }
        }

        item { Spacer(modifier = Modifier.height(Spacing.sm)) }
    }
}

/* ------------------------------- TAB: GRAPHS ------------------------------ */

@Composable
internal fun GraphsTabContent(
    run: RunSession,
    onDelete: () -> Unit,
    selectedTab: Int = 0,
    onTabSelected: (Int) -> Unit = {},
    hasGroupRun: Boolean = false,
    hasDynamicsTab: Boolean = false,
    userAge: Int? = null,
    userHeightCm: Double? = null,
    userWeightKg: Double? = null,
) {
    // State for collapsible sections — only used when Garmin data IS available
    var dynamicsExpanded by remember { mutableStateOf(true) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = Spacing.lg),
        contentPadding = PaddingValues(bottom = Spacing.md),
        verticalArrangement = Arrangement.spacedBy(Spacing.lg)
    ) {
        // Tabs for navigation
        item {
            RunTabsFlagship(selected = selectedTab, onSelected = onTabSelected, hasGroupRun = hasGroupRun, hasDynamicsTab = hasDynamicsTab)
        }

        // ═══════════════════════════════════════════════════════════════════════
        // RUN SCORE RINGS — Effort, Cadence & Consistency at a glance
        // ═══════════════════════════════════════════════════════════════════════

        item { RunMetricRingsRow(run = run, userAge = userAge, userHeightCm = userHeightCm, userWeightKg = userWeightKg) }

        // ═══════════════════════════════════════════════════════════════════════
        // CORE CHARTS — Pace, Elevation, Cadence, HR (always shown when GPS data exists)
        // ChartsSectionFlagship has internal guards for each chart so it is safe
        // to call unconditionally — charts that lack data simply don't render.
        // Previously this was nested inside the heartRateData guard, which caused
        // the entire Graphs tab to be blank for phone-only runs with no HR sensor.
        // ═══════════════════════════════════════════════════════════════════════

        item { ChartsSectionFlagship(run = run) }

        // ═══════════════════════════════════════════════════════════════════════
        // HEART RATE ANALYSIS SECTION
        // (Only shown when heart rate data exists from any source: Garmin/Apple/Samsung)
        // ═══════════════════════════════════════════════════════════════════════

        if (run.heartRateData != null && run.heartRateData.isNotEmpty()) {
            stickyHeader {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = Spacing.md)
                ) {
                    Text(
                        "Heart Rate Analysis",
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textPrimary
                    )
                }
            }

            // Show disclosure if heart rate data is from Garmin
            if (run.hasGarminData) {
                item { GarminDataDisclosure(disclosureType = "chart") }
            }

            item { HeartRateZonesVisualCard(heartRateData = run.heartRateData, run = run, userAge = userAge) }

            // HR vs Pace scatter chart — shows cardiac cost curve for this run
            item { HRPaceScatterCard(run = run, userAge = userAge) }

            // Intensity Distribution Donut
            item { IntensityDistributionCard(run = run) }
        }

        // ═══════════════════════════════════════════════════════════════════════
        // MULTI-METRIC ANALYSIS SECTION (only when Garmin data available)
        // (Non-expandable section header if data exists)
        // ═══════════════════════════════════════════════════════════════════════
        
        if (run.hasGarminData) {
            stickyHeader {
                // Just show title as header — no expandable toggle
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = Spacing.md)
                ) {
                    Text(
                        "Multi-Metric Analysis",
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textPrimary
                    )
                }
            }

            // Always display multi-metric content when data exists
            // Pace Decay / Fatigue Curve
            item { FatigueCurveCard(run = run) }

            // Aerobic Decoupling
            item { AerobicDecouplingCard(run = run) }

            // Running Economy (Pace vs HR)
            item { RunningEconomyCard(run = run) }

            // Race Time Predictor
            item { RaceTimePredictorCard(run = run) }

            // Weather Performance Index
            item {
                if (run.weatherAtStart != null) {
                    WeatherPerformanceCard(weather = run.weatherAtStart!!)
                }
            }
        }

        // Delete run button at the bottom of the tab
        item {
            Spacer(modifier = Modifier.height(Spacing.md))
            OutlinedButton(
                onClick = onDelete,
                modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.outlinedButtonColors(
                    contentColor = Colors.error
                ),
                border = ButtonDefaults.outlinedButtonBorder.copy(
                    brush = SolidColor(Colors.error)
                )
            ) {
                Icon(
                    imageVector = Icons.Default.Delete,
                    contentDescription = "Delete",
                    modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text("Delete Run", fontWeight = FontWeight.Medium)
            }
        }

        item { Spacer(modifier = Modifier.height(Spacing.sm)) }
    }
}

@Composable
private fun SuccessBannerFlagship() {
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.success.copy(alpha = 0.12f)),
        shape = RoundedCornerShape(20.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center
        ) {
            Icon(
                imageVector = Icons.Default.CheckCircle,
                contentDescription = null,
                tint = Colors.success,
                modifier = Modifier.size(20.dp)
            )
            Spacer(modifier = Modifier.width(10.dp))
            Text(
                text = "Run Complete!",
                style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold),
                color = Colors.success
            )
        }
    }
}

@Composable
private fun RunCompletedBannerWithDifficulty(difficultyLabel: String?, isWalk: Boolean = false) {
    val isUnknown = difficultyLabel.isNullOrBlank() || difficultyLabel.equals("UNKNOWN", ignoreCase = true)
    
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.success.copy(alpha = 0.12f)),
        shape = RoundedCornerShape(20.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = if (isUnknown) Arrangement.Center else Arrangement.SpaceBetween
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.Center,
                modifier = Modifier.then(if (isUnknown) Modifier.fillMaxWidth() else Modifier)
            ) {
                Icon(
                    imageVector = Icons.Default.CheckCircle,
                    contentDescription = null,
                    tint = Colors.success,
                    modifier = Modifier.size(20.dp)
                )
                Spacer(modifier = Modifier.width(10.dp))
                Text(
                    text = if (isWalk) "Walk Complete!" else "Run Complete!",
                    style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold),
                    color = Colors.success
                )
            }

            // Show difficulty pill only if not unknown
            if (!isUnknown) {
                DifficultyPillFlagship(label = difficultyLabel!!)
            }
        }
    }
}

/* ─────────────── PERSONAL BEST BANNER ─────────────── */

/**
 * Persistent gold banner shown at the top of the run summary whenever the run
 * holds one or more personal bests. Displays a trophy + each PB category.
 * Always visible once loaded — not dismissed by the celebration dialog.
 */
@Composable
private fun PersonalBestRunBanner(categories: List<String>) {
    if (categories.isEmpty()) return

    Card(
        colors = CardDefaults.cardColors(
            containerColor = Color(0xFFFFB800).copy(alpha = 0.13f)
        ),
        shape = RoundedCornerShape(20.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            // Trophy emoji
            Text(text = "🏆", fontSize = 26.sp)

            Spacer(modifier = Modifier.width(12.dp))

            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = if (categories.size == 1) "Personal Best!" else "Personal Bests!",
                    style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                    color = Color(0xFFFFB800)
                )
                Text(
                    text = categories.joinToString(" • "),
                    style = AppTextStyles.small.copy(fontWeight = FontWeight.Medium),
                    color = Color(0xFFFFB800).copy(alpha = 0.85f)
                )
            }

            // Star icon on the right
            Text(text = "⭐", fontSize = 18.sp)
        }
    }
}

/* -------------------------- SHAREABLE SUMMARY CARD ------------------------- */

@Composable
private fun CreateShareImageButton(onClick: () -> Unit) {
    Button(
        onClick = onClick,
        modifier = Modifier
            .fillMaxWidth()
            .height(48.dp),
        shape = RoundedCornerShape(14.dp),
        colors = ButtonDefaults.buttonColors(
            containerColor = Colors.primary,
            contentColor = Colors.buttonText
        )
    ) {
        Icon(
            imageVector = Icons.Default.AutoAwesome,
            contentDescription = null,
            modifier = Modifier.size(20.dp)
        )
        Spacer(modifier = Modifier.width(Spacing.sm))
        Text(
            text = "Create Share Image",
            style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold)
        )
    }
}

@Composable
private fun CreateShareVideoButton(onClick: () -> Unit) {
    OutlinedButton(
        onClick = onClick,
        modifier = Modifier
            .fillMaxWidth()
            .height(48.dp),
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.5.dp, Colors.primary.copy(alpha = 0.6f)),
        colors = ButtonDefaults.outlinedButtonColors(
            contentColor = Colors.primary
        )
    ) {
        Icon(
            imageVector = Icons.Default.PlayArrow,
            contentDescription = null,
            modifier = Modifier.size(20.dp)
        )
        Spacer(modifier = Modifier.width(Spacing.sm))
        Text(
            text = "Share Run Video",
            style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold)
        )
    }
}

@Composable
private fun NoStrugglePointsBanner() {
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.success.copy(alpha = 0.10f)),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = Icons.Default.CheckCircle,
                contentDescription = null,
                tint = Colors.success,
                modifier = Modifier.size(20.dp)
            )
            Spacer(modifier = Modifier.width(10.dp))
            Text(
                text = "Great run! No struggle points identified.",
                style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold),
                color = Colors.success
            )
        }
    }
}

@Composable
private fun ShareableSummaryCard(
    run: RunSession,
    lastRunForDelta: RunSession?,
    onShare: () -> Unit
) {
    val distanceKm = run.distance / 1000.0
    val duration = formatDuration(run.duration)
    val avgPace = run.averagePace?.replace("/km", "") ?: "--:--"
    val avgCadence = if (run.cadence > 0) "${run.cadence} spm" else "-- spm"

    val deltaPace = remember(run, lastRunForDelta) {
        lastRunForDelta?.averagePace?.let { last ->
            paceDeltaString(lastPace = last, currentPace = run.averagePace)
        }
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(22.dp),
        border = BorderStroke(1.dp, Colors.border),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(
                    Brush.linearGradient(
                        listOf(
                            Colors.primary.copy(alpha = 0.14f),
                            Colors.backgroundSecondary
                        )
                    )
                )
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column {
                    Text(
                        text = RunNaming.displayName(run.name, run.sessionType, run.startTime, run.workoutType),
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold),
                        color = Colors.textPrimary
                    )
                    Text(
                        text = "${run.getFormattedDate()} • ${SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(run.startTime))}",
                        style = AppTextStyles.caption,
                        color = Colors.textSecondary
                    )
                }
                TextButton(onClick = onShare) {
                    Text("Share", color = Colors.primary, fontWeight = FontWeight.Bold)
                }
            }

            // 2x2 Stats Grid
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    SummaryStatTile(
                        label = "Distance",
                        value = String.format(Locale.US, "%.2f km", distanceKm),
                        accent = Colors.primary,
                        modifier = Modifier.weight(1f)
                    )
                    SummaryStatTile(
                        label = "Duration",
                        value = duration,
                        accent = Colors.success,
                        modifier = Modifier.weight(1f)
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    SummaryStatTile(
                        label = "Avg Pace",
                        value = "$avgPace /km",
                        accent = Colors.accent,
                        modifier = Modifier.weight(1f)
                    )
                    SummaryStatTile(
                        label = "Avg Cadence",
                        value = avgCadence,
                        accent = Color(0xFF8B5CF6),
                        modifier = Modifier.weight(1f)
                    )
                }
            }

            if (!deltaPace.isNullOrBlank()) {
                Text(
                    text = "Trend vs last run: $deltaPace",
                    style = AppTextStyles.caption.copy(fontWeight = FontWeight.SemiBold),
                    color = Colors.textSecondary
                )
            }
        }
    }
}

@Composable
private fun SummaryStatTile(
    label: String,
    value: String,
    accent: Color,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(14.dp))
            .background(accent.copy(alpha = 0.10f))
            .border(1.dp, accent.copy(alpha = 0.18f), RoundedCornerShape(14.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text(label, style = AppTextStyles.caption, color = Colors.textMuted)
        Spacer(modifier = Modifier.height(2.dp))
        Text(
            value,
            style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold, fontSize = 15.sp),
            color = Colors.textPrimary,
            textAlign = TextAlign.Center
        )
    }
}

/* ----------------------------- HEADER DISTANCE & TIME ------------------------ */

@Composable
private fun HeaderDistanceBlockFlagship(run: RunSession) {
    val distanceKm = run.distance / 1000.0
    val duration = run.getFormattedDuration()

    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        // Time and Distance side by side
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.Bottom
        ) {
            // Time on the left
            Row(verticalAlignment = Alignment.Bottom) {
                Text(
                    text = duration,
                    style = AppTextStyles.stat.copy(fontSize = 36.sp, lineHeight = 42.sp),
                    color = Colors.textPrimary
                )
                Spacer(modifier = Modifier.width(4.dp))
                Text(
                    text = "time",
                    style = AppTextStyles.caption.copy(fontWeight = FontWeight.Medium),
                    color = Colors.textSecondary,
                    modifier = Modifier.padding(bottom = 4.dp)
                )
            }

            // Distance on the right
            Row(verticalAlignment = Alignment.Bottom) {
                Text(
                    text = String.format(Locale.US, "%.2f", distanceKm),
                    style = AppTextStyles.stat.copy(fontSize = 36.sp, lineHeight = 42.sp),
                    color = Colors.primary
                )
                Spacer(modifier = Modifier.width(6.dp))
                Text(
                    text = "km",
                    style = AppTextStyles.h3.copy(fontWeight = FontWeight.SemiBold),
                    color = Colors.textPrimary,
                    modifier = Modifier.padding(bottom = 4.dp)
                )
            }
        }

        // Difficulty chip below — always use calculated difficulty based on elevation
        // (backend difficulty field may be inaccurate; elevation-based calculation is more reliable)
        val difficulty = run.getDifficultyLevel()
        DifficultyChipFlagship(difficulty)
    }
}

@Composable
private fun DifficultyChipFlagship(difficulty: String) {
    val (color, label) = when (difficulty.lowercase(Locale.getDefault())) {
        "flat" -> Colors.success to "Flat"
        "rolling" -> Colors.success to "Rolling"
        "hilly" -> Colors.warning to "Hilly"
        "steep" -> Colors.accent to "Steep"
        "extreme" -> Colors.error to "Extreme"
        // Legacy backend values (deprecated but kept for backwards compatibility)
        "easy" -> Colors.success to "Easy"
        "moderate" -> Colors.warning to "Moderate"
        "challenging", "hard" -> Colors.accent to "Challenging"
        else -> Colors.primary to difficulty.replaceFirstChar { it.uppercase() }
    }
    Box(
        modifier = Modifier
            .background(color.copy(alpha = 0.16f), RoundedCornerShape(999.dp))
            .border(1.dp, color.copy(alpha = 0.35f), RoundedCornerShape(999.dp))
            .padding(horizontal = 10.dp, vertical = 6.dp)
    ) {
        Text(
            text = label,
            style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
            color = color
        )
    }
}

/* -------------------------------- STAT GRID ------------------------------- */

private data class StatTile(
    val label: String,
    val value: String,
    val iconRes: Int,
    val color: Color,
    val delta: String? = null,
)

@Composable
private fun MainStatsGridFlagship(run: RunSession, lastRunForDelta: RunSession?) {
    // Avg Pace, Avg Cadence, Elevation, Max Incline; with heart rate, a middle row of Avg HR and
    // Calories (Max HR when there's no calorie figure), so 6 tiles (Daniel, 2026-12-19).
    // Duration removed — already shown in header
    val stats = remember(run, lastRunForDelta) {
        buildList {
            // Top left: Avg Pace
            add(
                StatTile(
                    "Avg Pace",
                    run.averagePace?.replace("/km", "") ?: "--:--",
                    R.drawable.icon_trending_vector,
                    Colors.accent,
                    delta = lastRunForDelta?.averagePace?.let { paceDeltaString(it, run.averagePace) }
                )
            )
            // Top right: Avg Cadence
            if (run.cadence > 0) {
                add(StatTile("Avg Cadence", "${run.cadence} spm", R.drawable.icon_repeat_vector, Colors.primary))
            } else {
                add(StatTile("Avg Cadence", "-- spm", R.drawable.icon_repeat_vector, Colors.textMuted))
            }
            // Middle row, only with heart rate.
            val maxHr = (run.heartRateData.orEmpty() + run.routePoints.mapNotNull { it.heartRate })
                .filter { it in 40..230 }.maxOrNull()
            if (run.heartRate in 40..230) {
                add(StatTile("Avg HR", "${run.heartRate} bpm", R.drawable.icon_heart_vector, Colors.error))
                when {
                    run.calories > 0 -> add(StatTile("Calories", "${run.calories} kcal", R.drawable.icon_trending_vector, Colors.warning))
                    maxHr != null -> add(StatTile("Max HR", "$maxHr bpm", R.drawable.icon_heart_vector, Colors.error))
                }
            }
            // Bottom left: Elevation = altitude range (highest − lowest point). Product decision
            // (Daniel, 2026-09-20): this is THE elevation number shown for a run — not the
            // accumulation of every rise (totalElevationGain), which on an undulating course
            // reads as "224 m of climbing" for a route with a 22 m range. Labelled "Elevation",
            // not "Elev Gain", so it can't be confused with the ascent figure in the Garmin card.
            val elevRange = run.maxElevation?.let { max -> run.minElevation?.let { min -> (max - min).coerceAtLeast(0.0) } }
            val elevDisplay = elevRange?.roundToInt()?.takeIf { it > 0 } ?: run.totalElevationGain.roundToInt().takeIf { it > 0 }
            if (elevDisplay != null && elevDisplay > 0) {
                add(StatTile("Elevation", "$elevDisplay m", R.drawable.icon_trending_vector, Colors.success))
            } else {
                add(StatTile("Elevation", "0 m", R.drawable.icon_trending_vector, Colors.textMuted))
            }
            // Bottom right: Max Incline as a percent grade — the unit used everywhere else in the
            // product (live coaching, splits, Garmin/Strava). It was converted to degrees here,
            // which made an already-noisy value look like a different quantity (a 50% jitter
            // artefact displayed as "27°"). steepestIncline is now the steepest sustained 100 m
            // grade (see RunTrackingService.trailingWindowGradePercent()).
            // Fall back to maxGradient if steepestIncline is not available (older runs)
            val inclinePercent = (run.steepestIncline?.takeIf { it > 0 }) ?: (run.maxGradient.takeIf { it > 0 })
            if (inclinePercent != null && inclinePercent > 0) {
                add(StatTile("Max Incline", "${inclinePercent.roundToInt()}%", R.drawable.icon_trending_vector, Colors.warning))
            } else {
                add(StatTile("Max Incline", "0%", R.drawable.icon_trending_vector, Colors.textMuted))
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
        val rows = stats.chunked(2)
        rows.forEach { row ->
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(Spacing.md)
            ) {
                row.forEach { tile ->
                    StatCardFlagship(tile, Modifier.weight(1f))
                }
                if (row.size == 1) Spacer(modifier = Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun StatCardFlagship(tile: StatTile, modifier: Modifier = Modifier) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        modifier = modifier.heightIn(min = 96.dp),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Row(
            modifier = Modifier.padding(14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(38.dp)
                    .background(tile.color.copy(alpha = 0.18f), CircleShape),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    painter = painterResource(tile.iconRes),
                    contentDescription = null,
                    tint = tile.color,
                    modifier = Modifier.size(18.dp)
                )
            }
            Spacer(modifier = Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(tile.label, style = AppTextStyles.caption, color = Colors.textMuted)
                Spacer(modifier = Modifier.height(4.dp))
                Text(tile.value, style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
                if (!tile.delta.isNullOrBlank()) {
                    Spacer(modifier = Modifier.height(3.dp))
                    Text(tile.delta, style = AppTextStyles.caption, color = Colors.textSecondary)
                }
            }
        }
    }
}

/* ─────────────────── AI LIMIT / UPGRADE CARD ─────────────────── */

@Composable
private fun AiAnalysisLimitCard(
    state: AiAnalysisState.LimitReached,
    onNavigateToSubscription: () -> Unit,
) {
    val tierLabel = when (state.currentTier.lowercase()) {
        "lite" -> "Lite"
        "standard" -> "Standard"
        "free" -> "Free Trial"
        else -> state.currentTier.replaceFirstChar { it.uppercaseChar() }
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.warning.copy(alpha = 0.5f))
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(Spacing.md),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            // ── Header ────────────────────────────────────────────────────────
            Text(
                text = if (state.isTrialExpired) "⏰" else "📊",
                fontSize = 36.sp
            )

            Text(
                text = if (state.isTrialExpired) "Free Trial Ended" else "Monthly Limit Reached",
                style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold),
                color = Colors.textPrimary,
                textAlign = TextAlign.Center
            )

            Text(
                text = if (state.isTrialExpired)
                    "Your $FREE_TRIAL_DAYS-day free trial has ended. Upgrade to keep generating AI run insights after every run."
                else
                    "You've used all ${state.limit} AI run ${if (state.limit == 1) "analysis" else "analyses"} on your $tierLabel plan this month.",
                style = AppTextStyles.small,
                color = Colors.textSecondary,
                textAlign = TextAlign.Center
            )

            // ── Usage bar (quota-hit only) ─────────────────────────────────────
            if (!state.isTrialExpired && state.limit > 0) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Colors.backgroundTertiary, RoundedCornerShape(12.dp))
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(Spacing.sm)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            "AI Analyses used",
                            style = AppTextStyles.caption,
                            color = Colors.textMuted
                        )
                        Text(
                            "${state.used} / ${state.limit}",
                            style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
                            color = Colors.warning
                        )
                    }
                    LinearProgressIndicator(
                        progress = { 1f },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(6.dp)
                            .clip(RoundedCornerShape(3.dp)),
                        color = Colors.warning,
                        trackColor = Colors.warning.copy(alpha = 0.2f),
                    )
                    if (state.resetMonth.isNotEmpty()) {
                        Text(
                            "Resets ${state.resetMonth}",
                            style = AppTextStyles.caption,
                            color = Colors.textMuted,
                            modifier = Modifier.fillMaxWidth(),
                            textAlign = TextAlign.End
                        )
                    }
                }
            }

            // ── Upgrade prompt ────────────────────────────────────────────────
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = Colors.primary.copy(alpha = 0.10f)),
                shape = RoundedCornerShape(10.dp)
            ) {
                val nextTier = if (state.isFreeUser || state.isTrialExpired) "Lite" else "Standard"
                // Lite / Standard with AI Plans — mirrors server/tier-limits.ts postRunAnalyses
                val nextLimit = if (state.isFreeUser || state.isTrialExpired) "20" else "75"
                Text(
                    "💡 Upgrade to $nextTier to get $nextLimit AI analyses per month + training plans, route generation and more.",
                    style = AppTextStyles.caption.copy(fontWeight = FontWeight.Medium),
                    color = Colors.textPrimary,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(12.dp)
                )
            }

            // ── CTA button ───────────────────────────────────────────────────
            Button(
                onClick = onNavigateToSubscription,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Colors.primary),
                shape = RoundedCornerShape(12.dp)
            ) {
                Text(
                    "Upgrade Plan",
                    style = AppTextStyles.body.copy(
                        fontWeight = FontWeight.Bold,
                        color = Colors.buttonText
                    )
                )
            }

            if (!state.isTrialExpired && state.resetMonth.isNotEmpty()) {
                Text(
                    "Or wait — your limit resets ${state.resetMonth}",
                    style = AppTextStyles.caption,
                    color = Colors.textMuted,
                    textAlign = TextAlign.Center
                )
            }
        }
    }
}

/* ---------------------------------- AI UI -------------------------------- */

@Composable
private fun AiSectionFlagship(
    analysisState: AiAnalysisState,
    comments: String,
    coachingNotes: List<AiCoachingNote> = emptyList(),
    onCommentsChange: (String) -> Unit,
    onGenerateAi: () -> Unit,
    onRetryAi: () -> Unit = {},
    run: RunSession,
    isGarminConnected: Boolean = false,
    onEnrichWithGarmin: () -> Unit = {},
    isEnrichingWithGarmin: Boolean = false,
    onNavigateToSubscription: () -> Unit = {},
) {
    // If quota/trial limit hit, replace the entire card with the limit card
    if (analysisState is AiAnalysisState.LimitReached) {
        AiAnalysisLimitCard(
            state = analysisState,
            onNavigateToSubscription = onNavigateToSubscription,
        )
        return
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.7f))
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(
                    Brush.linearGradient(
                        listOf(
                            Colors.backgroundSecondary,
                            Colors.backgroundSecondary.copy(alpha = 0.85f)
                        )
                    )
                )
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            when (analysisState) {
                is AiAnalysisState.Freeform -> {
                    FreeformAnalysisFlagship(
                        markdown = analysisState.markdown,
                        title = analysisState.title
                    )
                }

                is AiAnalysisState.Comprehensive -> {
                    ExpandableAiBlock(
                        title = "Comprehensive Insights",
                        badge = "FULL",
                        badgeColor = Colors.success
                    ) {
                        ComprehensiveAnalysisFlagship(analysisState.analysis)
                    }
                }

                is AiAnalysisState.Basic -> {
                    ExpandableAiBlock(
                        title = "Quick Insights",
                        badge = "BASIC",
                        badgeColor = Colors.primary
                    ) {
                        BasicAnalysisFlagship(analysisState.insights)
                    }
                }

                is AiAnalysisState.Loading -> {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(
                            color = Colors.primary,
                            strokeWidth = 2.dp,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.width(10.dp))
                        Text("Analyzing your run…", style = AppTextStyles.body, color = Colors.textSecondary)
                    }
                }

                is AiAnalysisState.Error -> {
                    // Show error with retry button
                    Text(
                        text = analysisState.message,
                        style = AppTextStyles.body,
                        color = Colors.error
                    )

                    PrimaryActionButtonFlagship(
                        text = "Retry AI Insights",
                        loading = false,
                        onClick = onRetryAi
                    )
                }

                // LimitReached is handled before this Card renders (early return above)
                is AiAnalysisState.LimitReached -> { /* unreachable — handled via early return */ }

                AiAnalysisState.Idle -> {
                    Text(
                        text = "Get personalized insights from your AI coach about this run.",
                        style = AppTextStyles.body,
                        color = Colors.textSecondary
                    )

                    OutlinedTextField(
                        value = comments,
                        onValueChange = onCommentsChange,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 90.dp),
                        placeholder = {
                            Text(
                                text = "Optional: add how you felt (e.g. hills felt strong, stitch at 3km)…",
                                color = Colors.textMuted
                            )
                        },
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedTextColor = Colors.textPrimary,
                            unfocusedTextColor = Colors.textPrimary,
                            focusedBorderColor = Colors.primary.copy(alpha = 0.6f),
                            unfocusedBorderColor = Colors.border,
                            cursorColor = Colors.primary,
                            focusedContainerColor = Colors.backgroundTertiary.copy(alpha = 0.25f),
                            unfocusedContainerColor = Colors.backgroundTertiary.copy(alpha = 0.20f),
                        ),
                        shape = RoundedCornerShape(14.dp)
                    )

                    PrimaryActionButtonFlagship(
                        text = "Generate AI Insights",
                        loading = false,
                        onClick = onGenerateAi
                    )
                }
            }
        }

    }
}

/**
 * Standalone coaching-during-run section shown beneath the AI analysis card.
 * Displayed as a separate card so it is always visible regardless of analysis state.
 */
@Composable
private fun CoachingDuringRunSection(notes: List<AiCoachingNote>) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.7f))
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(Spacing.sm)
        ) {
            Text(
                text = "AI Coaching During Run",
                style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                color = Colors.textPrimary
            )
            Text(
                text = "${notes.size} coaching moment${if (notes.size == 1) "" else "s"}",
                style = AppTextStyles.small,
                color = Colors.textMuted
            )
            Spacer(modifier = Modifier.height(4.dp))
            notes.forEach { note ->
                val minutes = note.time / 60000
                val seconds = (note.time % 60000) / 1000
                val timeStr = String.format(Locale.US, "%d:%02d", minutes, seconds)
                Card(
                    colors = CardDefaults.cardColors(
                        containerColor = Colors.backgroundTertiary.copy(alpha = 0.5f)
                    ),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier.padding(12.dp),
                        verticalAlignment = Alignment.Top
                    ) {
                        Text(
                            text = timeStr,
                            style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
                            color = Colors.primary,
                            modifier = Modifier.widthIn(min = 36.dp)
                        )
                        Spacer(modifier = Modifier.width(12.dp))
                        Text(
                            text = note.message,
                            style = AppTextStyles.body,
                            color = Colors.textPrimary
                        )
                    }
                }
            }
        }
    }
}

/**
 * Freeform AI analysis — renders markdown as styled text.
 * Each run gets a unique, bespoke analysis.
 */
@Composable
private fun FreeformAnalysisFlagship(markdown: String, title: String?) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (!title.isNullOrBlank()) {
            Text(
                text = title,
                style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                color = Colors.textPrimary
            )
        }

        // Parse and render markdown as styled text
        MarkdownText(markdown = markdown)
    }
}

/**
 * Simple markdown renderer — converts markdown text to styled composable text.
 * Handles: headers (## / ###), bold (**text**), bullet points (- item),
 * numbered lists, and paragraphs.
 */
@Composable
private fun MarkdownText(markdown: String) {
    val blocks = parseMarkdownBlocks(markdown)

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (block in blocks) {
            when (block) {
                is MarkdownBlock.Header2 -> {
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = block.text,
                        style = AppTextStyles.body.copy(
                            fontWeight = FontWeight.Bold,
                            fontSize = 16.sp
                        ),
                        color = Colors.primary
                    )
                }
                is MarkdownBlock.Header3 -> {
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(
                        text = block.text,
                        style = AppTextStyles.body.copy(
                            fontWeight = FontWeight.Bold,
                            fontSize = 15.sp
                        ),
                        color = Colors.textPrimary
                    )
                }
                is MarkdownBlock.BulletItem -> {
                    Row(modifier = Modifier.padding(start = 8.dp)) {
                        Text(
                            text = "\u2022 ",
                            style = AppTextStyles.body,
                            color = Colors.primary
                        )
                        Text(
                            text = parseInlineFormatting(block.text),
                            style = AppTextStyles.body,
                            color = Colors.textSecondary
                        )
                    }
                }
                is MarkdownBlock.NumberedItem -> {
                    Row(modifier = Modifier.padding(start = 8.dp)) {
                        Text(
                            text = "${block.number}. ",
                            style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                            color = Colors.primary
                        )
                        Text(
                            text = parseInlineFormatting(block.text),
                            style = AppTextStyles.body,
                            color = Colors.textSecondary
                        )
                    }
                }
                is MarkdownBlock.Paragraph -> {
                    Text(
                        text = parseInlineFormatting(block.text),
                        style = AppTextStyles.body,
                        color = Colors.textSecondary,
                        lineHeight = 22.sp
                    )
                }
                is MarkdownBlock.Divider -> {
                    HorizontalDivider(
                        color = Colors.border.copy(alpha = 0.4f),
                        modifier = Modifier.padding(vertical = 4.dp)
                    )
                }
            }
        }
    }
}

private sealed class MarkdownBlock {
    data class Header2(val text: String) : MarkdownBlock()
    data class Header3(val text: String) : MarkdownBlock()
    data class BulletItem(val text: String) : MarkdownBlock()
    data class NumberedItem(val number: Int, val text: String) : MarkdownBlock()
    data class Paragraph(val text: String) : MarkdownBlock()
    object Divider : MarkdownBlock()
}

private fun parseMarkdownBlocks(markdown: String): List<MarkdownBlock> {
    val blocks = mutableListOf<MarkdownBlock>()
    val lines = markdown.lines()
    val paragraphBuffer = StringBuilder()

    fun flushParagraph() {
        val text = paragraphBuffer.toString().trim()
        if (text.isNotEmpty()) {
            blocks.add(MarkdownBlock.Paragraph(text))
        }
        paragraphBuffer.clear()
    }

    for (line in lines) {
        val trimmed = line.trim()
        when {
            trimmed.isEmpty() -> flushParagraph()
            trimmed.startsWith("### ") -> {
                flushParagraph()
                blocks.add(MarkdownBlock.Header3(trimmed.removePrefix("### ").trim()))
            }
            trimmed.startsWith("## ") -> {
                flushParagraph()
                blocks.add(MarkdownBlock.Header2(trimmed.removePrefix("## ").trim()))
            }
            trimmed.startsWith("# ") -> {
                flushParagraph()
                blocks.add(MarkdownBlock.Header2(trimmed.removePrefix("# ").trim()))
            }
            trimmed.startsWith("---") || trimmed.startsWith("***") -> {
                flushParagraph()
                blocks.add(MarkdownBlock.Divider)
            }
            trimmed.startsWith("- ") || trimmed.startsWith("* ") -> {
                flushParagraph()
                blocks.add(MarkdownBlock.BulletItem(trimmed.removePrefix("- ").removePrefix("* ").trim()))
            }
            trimmed.matches(Regex("^\\d+\\.\\s+.*")) -> {
                flushParagraph()
                val num = trimmed.substringBefore('.').toIntOrNull() ?: 1
                val text = trimmed.substringAfter('.').trim()
                blocks.add(MarkdownBlock.NumberedItem(num, text))
            }
            else -> {
                if (paragraphBuffer.isNotEmpty()) paragraphBuffer.append(" ")
                paragraphBuffer.append(trimmed)
            }
        }
    }
    flushParagraph()
    return blocks
}

/**
 * Parse inline markdown formatting (bold) into AnnotatedString.
 */
private fun parseInlineFormatting(text: String): AnnotatedString {
    return buildAnnotatedString {
        var remaining = text
        while (remaining.isNotEmpty()) {
            val boldStart = remaining.indexOf("**")
            if (boldStart == -1) {
                append(remaining)
                break
            }
            // Append text before bold
            append(remaining.substring(0, boldStart))
            remaining = remaining.substring(boldStart + 2)

            val boldEnd = remaining.indexOf("**")
            if (boldEnd == -1) {
                // No closing ** — just append the rest
                append("**")
                append(remaining)
                break
            }
            // Append bold text
            withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = Colors.textPrimary)) {
                append(remaining.substring(0, boldEnd))
            }
            remaining = remaining.substring(boldEnd + 2)
        }
    }
}

@Composable
private fun ExpandableAiBlock(
    title: String,
    badge: String,
    badgeColor: Color,
    content: @Composable () -> Unit
) {
    var expanded by remember { mutableStateOf(true) }
    val chevronRotation by animateFloatAsState(if (expanded) 180f else 0f, label = "chev")

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .clickable { expanded = !expanded }
                .padding(vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = title,
                style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                color = Colors.textPrimary,
                modifier = Modifier.weight(1f)
            )
            Box(
                modifier = Modifier
                    .background(badgeColor.copy(alpha = 0.16f), RoundedCornerShape(999.dp))
                    .border(1.dp, badgeColor.copy(alpha = 0.30f), RoundedCornerShape(999.dp))
                    .padding(horizontal = 8.dp, vertical = 2.dp)
            ) {
                Text(badge, style = AppTextStyles.caption, color = badgeColor)
            }
            Spacer(modifier = Modifier.width(8.dp))
            Icon(
                imageVector = if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                contentDescription = null,
                tint = Colors.textSecondary
            )
        }

        AnimatedVisibility(visible = expanded, enter = fadeIn(), exit = fadeOut()) {
            content()
        }
    }
}

@Composable
private fun PrimaryActionButtonFlagship(
    text: String,
    loading: Boolean,
    onClick: () -> Unit
) {
    val brush = Brush.horizontalGradient(listOf(Colors.primary, Colors.primaryDark))
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(54.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(brush)
            .clickable(enabled = !loading) { onClick() },
        contentAlignment = Alignment.Center
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = if (loading) "Analyzing…" else text,
                style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                color = Colors.backgroundRoot
            )
            if (loading) {
                Spacer(modifier = Modifier.width(10.dp))
                CircularProgressIndicator(
                    color = Colors.backgroundRoot,
                    strokeWidth = 2.dp,
                    modifier = Modifier.size(18.dp)
                )
            }
        }
    }
}

@Composable
private fun ComprehensiveAnalysisFlagship(analysis: ComprehensiveRunAnalysis) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        PerformanceScoreCardFlagship(score = analysis.performanceScore)

        Text(
            text = analysis.summary.orEmpty(),
            style = AppTextStyles.body,
            color = Colors.textSecondary
        )

        if (!analysis.personalBests.isNullOrEmpty()) {
            PillHeaderFlagship("Personal Bests", Colors.warning)
            BulletListFlagship(analysis.personalBests, bulletColor = Colors.warning)
        }

        if (!analysis.highlights.isNullOrEmpty()) {
            PillHeaderFlagship("Highlights", Colors.success)
            BulletListFlagship(analysis.highlights, bulletColor = Colors.success)
        }

        if (!analysis.struggles.isNullOrEmpty()) {
            PillHeaderFlagship("Areas to Improve", Colors.accent)
            BulletListFlagship(analysis.struggles, bulletColor = Colors.accent)
        }

        if (!analysis.improvementTips.isNullOrEmpty()) {
            PillHeaderFlagship("Coach Tips", Colors.primary)
            ParagraphListFlagship(analysis.improvementTips)
        }

        // Next session — shows richer coaching plan context when available
        if (!analysis.nextRunSuggestion.isNullOrBlank() || analysis.nextWorkoutCoaching != null) {
            val nextCoaching = analysis.nextWorkoutCoaching
            val headerLabel = if (nextCoaching != null) "Your Next Session" else "Next Run"
            PillHeaderFlagship(headerLabel, Colors.primary)
            if (!analysis.nextRunSuggestion.isNullOrBlank()) {
                Text(analysis.nextRunSuggestion!!, style = AppTextStyles.body, color = Colors.textSecondary)
            }
            if (nextCoaching != null) {
                if (!nextCoaching.reasonWhy.isNullOrBlank()) {
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(nextCoaching.reasonWhy, style = AppTextStyles.small, color = Colors.textSecondary)
                }
                if (!nextCoaching.focusPoints.isNullOrEmpty()) {
                    Spacer(modifier = Modifier.height(8.dp))
                    PillHeaderFlagship("Focus Points", Colors.accent)
                    BulletListFlagship(nextCoaching.focusPoints, bulletColor = Colors.accent)
                }
            }
        }

        if (!analysis.trainingLoadAssessment.isNullOrBlank()) {
            SectionCardFlagship("Training Load", analysis.trainingLoadAssessment, tag = null)
        }
        if (!analysis.recoveryAdvice.isNullOrBlank()) {
            SectionCardFlagship("Recovery", analysis.recoveryAdvice, tag = null)
        }
        if (!analysis.wellnessImpact.isNullOrBlank()) {
            SectionCardFlagship("Wellness Impact", analysis.wellnessImpact, tag = "GARMIN")
        }

        if (!analysis.weatherImpact.isNullOrBlank()) {
            WeatherImpactInsightCard(analysis.weatherImpact!!)
        }

        analysis.technicalAnalysis?.let { TechnicalAnalysisCardsFlagship(it) }
        analysis.garminInsights?.let { GarminInsightsCardsFlagship(it) }
    }
}

@Composable
private fun BasicAnalysisFlagship(insights: BasicRunInsights) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        PerformanceScoreCardFlagship(score = (insights.overallScore * 10).coerceIn(0, 100))
        Text(insights.summary.orEmpty(), style = AppTextStyles.body, color = Colors.textSecondary)

        if (!insights.highlights.isNullOrEmpty()) {
            PillHeaderFlagship("Highlights", Colors.success)
            BulletListFlagship(insights.highlights, bulletColor = Colors.success)
        }
        if (!insights.struggles.isNullOrEmpty()) {
            PillHeaderFlagship("Areas to Improve", Colors.accent)
            BulletListFlagship(insights.struggles, bulletColor = Colors.accent)
        }
        if (!insights.tips.isNullOrEmpty()) {
            PillHeaderFlagship("Coach Tips", Colors.primary)
            ParagraphListFlagship(insights.tips)
        }
    }
}

@Composable
private fun WeatherImpactInsightCard(weatherImpact: String) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border)
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("🌤", style = AppTextStyles.h4, modifier = Modifier.padding(end = 8.dp))
                Text(
                    "WEATHER IMPACT",
                    style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
                    color = Colors.textPrimary
                )
            }
            Text(
                text = weatherImpact,
                style = AppTextStyles.body,
                color = Colors.textSecondary,
                lineHeight = 22.sp
            )
        }
    }
}

@Composable
private fun PerformanceScoreCardFlagship(score: Int) {
    val effort = effortLabelFromScore(score)
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border)
    ) {
        Row(
            modifier = Modifier.padding(14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(62.dp)
                    .background(Colors.success.copy(alpha = 0.18f), CircleShape),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = score.toString(),
                    style = AppTextStyles.h3.copy(fontWeight = FontWeight.ExtraBold),
                    color = Colors.success
                )
            }
            Spacer(modifier = Modifier.width(12.dp))
            Column {
                Text("Performance Score", style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
                Text(effort, style = AppTextStyles.caption, color = Colors.textMuted)
            }
        }
    }
}

@Composable
private fun PillHeaderFlagship(text: String, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
            modifier = Modifier
                .background(color.copy(alpha = 0.14f), RoundedCornerShape(999.dp))
                .border(1.dp, color.copy(alpha = 0.28f), RoundedCornerShape(999.dp))
                .padding(horizontal = 10.dp, vertical = 4.dp)
        ) {
            Text(text, style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = color)
        }
    }
}

@Composable
private fun BulletListFlagship(items: List<String>, bulletColor: Color) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        items.forEach { line ->
            Row(verticalAlignment = Alignment.Top) {
                Box(
                    modifier = Modifier
                        .padding(top = 8.dp)
                        .size(6.dp)
                        .background(bulletColor, CircleShape)
                )
                Spacer(modifier = Modifier.width(10.dp))
                Text(line, style = AppTextStyles.body, color = Colors.textSecondary, modifier = Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun ParagraphListFlagship(items: List<String>) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach { p ->
            Text(p, style = AppTextStyles.body, color = Colors.textSecondary, lineHeight = 22.sp)
        }
    }
}

@Composable
private fun SectionCardFlagship(title: String, body: String, tag: String?) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
                if (tag != null) {
                    Spacer(modifier = Modifier.width(8.dp))
                    Box(
                        modifier = Modifier
                            .background(Colors.primary.copy(alpha = 0.15f), RoundedCornerShape(999.dp))
                            .padding(horizontal = 8.dp, vertical = 2.dp)
                    ) {
                        Text(tag, style = AppTextStyles.caption, color = Colors.primary)
                    }
                }
            }
            Text(body, style = AppTextStyles.body, color = Colors.textSecondary)
        }
    }
}

@Composable
private fun TechnicalAnalysisCardsFlagship(analysis: TechnicalAnalysis) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Technical Analysis", style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)

        LabeledAnalysisCardFlagship("Pace", analysis.paceAnalysis, Colors.primary)
        LabeledAnalysisCardFlagship("Heart Rate", analysis.heartRateAnalysis, Colors.error)
        LabeledAnalysisCardFlagship("Cadence", analysis.cadenceAnalysis, Colors.warning)
        LabeledAnalysisCardFlagship("Running Dynamics", analysis.runningDynamics, Colors.accent)
        LabeledAnalysisCardFlagship("Elevation", analysis.elevationPerformance, Colors.success)
    }
}

@Composable
private fun GarminInsightsCardsFlagship(analysis: GarminInsights) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Garmin Insights", style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
            Spacer(modifier = Modifier.width(8.dp))
            Box(
                modifier = Modifier
                    .background(Colors.primary.copy(alpha = 0.15f), RoundedCornerShape(999.dp))
                    .padding(horizontal = 8.dp, vertical = 2.dp)
            ) {
                Text("FROM DEVICE", style = AppTextStyles.caption, color = Colors.primary)
            }
        }

        LabeledAnalysisCardFlagship("Training Effect", analysis.trainingEffect, Colors.primary, iconRes = R.drawable.icon_trending_vector)
        LabeledAnalysisCardFlagship("VO2 Max", analysis.vo2MaxTrend, Colors.success, iconRes = R.drawable.icon_trending_vector)
        LabeledAnalysisCardFlagship("Recovery Time", analysis.recoveryTime, Colors.warning, iconRes = R.drawable.icon_clock_vector)
    }
}

@Composable
private fun LabeledAnalysisCardFlagship(label: String, body: String?, labelColor: Color, iconRes: Int? = null) {
    if (body.isNullOrBlank()) return
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (iconRes != null) {
                    Icon(
                        painter = painterResource(iconRes),
                        contentDescription = null,
                        tint = labelColor,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                }
                Text(label, style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold), color = labelColor)
            }
            Text(body.orEmpty(), style = AppTextStyles.small, color = Colors.textSecondary)
        }
    }
}

/* -------------------------------- MAP + ROUTE ------------------------------ */

/**
 * A colored polyline segment: two consecutive points with an assigned pace color.
 */
private data class PaceSegment(
    val start: LatLng,
    val end: LatLng,
    val color: Color,
    val paceSecPerKm: Double
)

/**
 * Maps a pace (sec/km) to a color on a green→yellow→orange→red gradient.
 * [fastPace] = fastest pace (green), [slowPace] = slowest pace (red).
 * Clamps values outside this range to the endpoints.
 */
private fun paceToColor(paceSecPerKm: Double, fastPace: Double, slowPace: Double): Color {
    if (fastPace >= slowPace) return Color(0xFF4CAF50) // all same pace → green
    val ratio = ((paceSecPerKm - fastPace) / (slowPace - fastPace)).coerceIn(0.0, 1.0)
    // Green → Yellow → Orange → Red
    return when {
        ratio < 0.33 -> {
            val t = (ratio / 0.33).toFloat()
            Color(
                red = lerp(0.30f, 1.0f, t),
                green = lerp(0.69f, 0.84f, t),
                blue = lerp(0.31f, 0.0f, t),
                alpha = 1f
            )
        }
        ratio < 0.66 -> {
            val t = ((ratio - 0.33) / 0.33).toFloat()
            Color(
                red = 1.0f,
                green = lerp(0.84f, 0.55f, t),
                blue = 0.0f,
                alpha = 1f
            )
        }
        else -> {
            val t = ((ratio - 0.66) / 0.34).toFloat()
            Color(
                red = lerp(1.0f, 0.90f, t),
                green = lerp(0.55f, 0.22f, t),
                blue = lerp(0.0f, 0.15f, t),
                alpha = 1f
            )
        }
    }
}

private fun lerp(a: Float, b: Float, t: Float): Float = a + (b - a) * t

/**
 * Builds pace-colored segments from route points.
 * Groups GPS points into ~50m micro-segments and computes pace for each.
 * Returns the segments + the min/max pace for the legend.
 */
private fun buildPaceSegments(
    points: List<LocationPoint>
): Triple<List<PaceSegment>, Double, Double> {
    if (points.size < 2) return Triple(emptyList(), 0.0, 0.0)

    // Detect if timestamps are valid (span at least 1 second in ms)
    val minTs = points.minOf { it.timestamp }
    val maxTs = points.maxOf { it.timestamp }
    val hasValidTimestamps = (maxTs - minTs) >= 1000L

    // If timestamps are missing/invalid, fall back to speed-based coloring
    if (!hasValidTimestamps) {
        return buildPaceSegmentsFromSpeed(points)
    }

    // First pass: compute raw pace for each consecutive pair, accumulate into ~50m buckets
    data class Bucket(
        val startIdx: Int,
        val endIdx: Int,
        val distanceM: Double,
        val durationSec: Double
    )

    val buckets = mutableListOf<Bucket>()
    var bucketStartIdx = 0
    var bucketDist = 0.0
    var bucketTime = 0.0
    val BUCKET_SIZE_M = 50.0

    for (i in 1 until points.size) {
        val prev = points[i - 1]
        val curr = points[i]
        val dtSec = (curr.timestamp - prev.timestamp) / 1000.0
        if (dtSec <= 0) continue

        val d = haversineMeters(prev.latitude, prev.longitude, curr.latitude, curr.longitude)
        if (d < 0.5) continue

        bucketDist += d
        bucketTime += dtSec

        if (bucketDist >= BUCKET_SIZE_M) {
            buckets.add(Bucket(bucketStartIdx, i, bucketDist, bucketTime))
            bucketStartIdx = i
            bucketDist = 0.0
            bucketTime = 0.0
        }
    }
    // Add final partial bucket
    if (bucketDist > 5.0 && bucketTime > 0) {
        buckets.add(Bucket(bucketStartIdx, points.lastIndex, bucketDist, bucketTime))
    }

    if (buckets.isEmpty()) return Triple(emptyList(), 0.0, 0.0)

    // Calculate pace (sec/km) for each bucket
    val bucketPaces = buckets.map { b ->
        val speed = b.distanceM / b.durationSec // m/s
        if (speed > 0.3) 1000.0 / speed else 1200.0 // cap at 20:00/km for stopped periods
    }

    // Use percentiles to define the color range (ignore extreme outliers)
    val sortedPaces = bucketPaces.sorted()
    val p5 = sortedPaces[(sortedPaces.size * 0.05).toInt().coerceIn(0, sortedPaces.lastIndex)]
    val p95 = sortedPaces[(sortedPaces.size * 0.95).toInt().coerceIn(0, sortedPaces.lastIndex)]
    val fastPace = p5.coerceAtLeast(120.0)  // minimum 2:00/km to avoid noise
    val slowPace = p95.coerceAtMost(1200.0) // maximum 20:00/km

    // Build colored segments
    val segments = mutableListOf<PaceSegment>()
    buckets.forEachIndexed { idx, bucket ->
        val pace = bucketPaces[idx]
        val color = paceToColor(pace, fastPace, slowPace)
        // Draw a polyline from bucket start to bucket end through all intermediate points
        for (j in bucket.startIdx until bucket.endIdx) {
            val p1 = points[j]
            val p2 = points[j + 1]
            segments.add(
                PaceSegment(
                    start = LatLng(p1.latitude, p1.longitude),
                    end = LatLng(p2.latitude, p2.longitude),
                    color = color,
                    paceSecPerKm = pace
                )
            )
        }
    }

    return Triple(segments, fastPace, slowPace)
}

/**
 * Fallback pace segment builder using the per-point `speed` field (m/s) when
 * timestamps are missing or invalid.  Groups points into ~50m distance buckets
 * and averages their speed to determine pace and color.
 */
private fun buildPaceSegmentsFromSpeed(
    points: List<LocationPoint>
): Triple<List<PaceSegment>, Double, Double> {
    // Filter to points that have a valid speed reading
    val validIndices = points.indices.filter { i ->
        val p = points[i]
        p.latitude != 0.0 && p.longitude != 0.0 && (p.speed ?: 0f) > 0.3f
    }
    if (validIndices.size < 2) return Triple(emptyList(), 0.0, 0.0)

    // Calculate per-point pace from speed
    val pointPaces = DoubleArray(points.size) { 1200.0 }
    for (i in validIndices) {
        val speed = points[i].speed ?: continue
        if (speed > 0.3f) {
            pointPaces[i] = (1000.0 / speed.toDouble()).coerceIn(120.0, 1200.0)
        }
    }

    // Build 50m distance buckets
    data class SpeedBucket(val startIdx: Int, val endIdx: Int, val avgPace: Double)

    val buckets = mutableListOf<SpeedBucket>()
    var bucketStartIdx = 0
    var bucketDist = 0.0
    var paceSum = 0.0
    var paceCount = 0

    for (i in 1 until points.size) {
        val d = haversineMeters(points[i - 1].latitude, points[i - 1].longitude,
            points[i].latitude, points[i].longitude)
        if (d < 0.5) continue
        bucketDist += d
        val sp = points[i].speed
        if (sp != null && sp > 0.3f) {
            paceSum += pointPaces[i]
            paceCount++
        }
        if (bucketDist >= 50.0 && paceCount > 0) {
            buckets.add(SpeedBucket(bucketStartIdx, i, paceSum / paceCount))
            bucketStartIdx = i
            bucketDist = 0.0
            paceSum = 0.0
            paceCount = 0
        }
    }
    if (paceCount > 0 && bucketDist > 5.0) {
        buckets.add(SpeedBucket(bucketStartIdx, points.lastIndex, paceSum / paceCount))
    }
    if (buckets.isEmpty()) return Triple(emptyList(), 0.0, 0.0)

    val allPaces = buckets.map { it.avgPace }.sorted()
    val p5 = allPaces[(allPaces.size * 0.05).toInt().coerceIn(0, allPaces.lastIndex)]
    val p95 = allPaces[(allPaces.size * 0.95).toInt().coerceIn(0, allPaces.lastIndex)]
    val fastPace = p5.coerceAtLeast(120.0)
    val slowPace = p95.coerceAtMost(1200.0)

    val segments = mutableListOf<PaceSegment>()
    for (bucket in buckets) {
        val color = paceToColor(bucket.avgPace, fastPace, slowPace)
        for (j in bucket.startIdx until bucket.endIdx) {
            if (j + 1 < points.size) {
                segments.add(PaceSegment(
                    start = LatLng(points[j].latitude, points[j].longitude),
                    end = LatLng(points[j + 1].latitude, points[j + 1].longitude),
                    color = color,
                    paceSecPerKm = bucket.avgPace
                ))
            }
        }
    }
    return Triple(segments, fastPace, slowPace)
}

@Composable
private fun RouteMapCardFlagship(
    points: List<LocationPoint>,
    strugglePoints: List<StrugglePoint> = emptyList(),
    coachingNotes: List<AiCoachingNote> = emptyList()
) {
    val valid = remember(points) {
        points.filter { p ->
            p.latitude in -90.0..90.0 &&
                    p.longitude in -180.0..180.0 &&
                    !(p.latitude == 0.0 && p.longitude == 0.0)
        }
    }
    if (valid.size < 2) return

    val (paceSegments, fastPace, slowPace) = remember(valid) { buildPaceSegments(valid) }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(24.dp),
        modifier = Modifier
            .fillMaxWidth()
            .height(320.dp),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Box(modifier = Modifier.fillMaxSize()) {
            val latLng = remember(valid) { valid.map { LatLng(it.latitude, it.longitude) } }
            val cameraState = rememberCameraPositionState {
                position = CameraPosition.fromLatLngZoom(latLng.first(), 14f)
            }

            // ── Camera bounds — MUST wait for map layout to complete ──────────────
            // CameraUpdateFactory.newLatLngBounds() throws IllegalStateException when called
            // before the GoogleMap view has a non-zero size (i.e. before onMapLoaded fires).
            // The silent failure leaves the camera at zoom-14 on the first GPS point with no
            // route shown.  Gating on mapLoaded ensures the bounds call always succeeds.
            var mapLoaded by remember { mutableStateOf(false) }
            LaunchedEffect(latLng, mapLoaded) {
                if (!mapLoaded) return@LaunchedEffect
                try {
                    val builder = LatLngBounds.builder()
                    latLng.forEach { builder.include(it) }
                    val bounds = builder.build()
                    cameraState.animate(CameraUpdateFactory.newLatLngBounds(bounds, 80))
                } catch (_: Exception) {
                    // Safety net: if bounds still fail (e.g. single unique point),
                    // just leave the camera at the initial first-point position.
                }
            }

            GoogleMap(
                modifier = Modifier.fillMaxSize(),
                cameraPositionState = cameraState,
                properties = MapProperties(isMyLocationEnabled = false),
                uiSettings = MapUiSettings(
                    zoomControlsEnabled = true,
                    myLocationButtonEnabled = false,
                    compassEnabled = true,
                    mapToolbarEnabled = false,
                    scrollGesturesEnabled = true,
                    zoomGesturesEnabled = true,
                    tiltGesturesEnabled = false,
                    rotationGesturesEnabled = false,
                ),
                onMapLoaded = { mapLoaded = true },
            ) {
                // Draw pace-colored polyline segments
                if (paceSegments.isNotEmpty()) {
                    // Group consecutive segments with the same color to reduce draw calls
                    var currentColor = paceSegments.first().color
                    var currentPoints = mutableListOf(paceSegments.first().start)

                    for (seg in paceSegments) {
                        if (seg.color == currentColor) {
                            currentPoints.add(seg.end)
                        } else {
                            // Flush the current batch
                            if (currentPoints.size >= 2) {
                                Polyline(
                                    points = currentPoints.toList(),
                                    color = currentColor,
                                    width = 8f
                                )
                            }
                            currentColor = seg.color
                            currentPoints = mutableListOf(seg.start, seg.end)
                        }
                    }
                    // Flush last batch
                    if (currentPoints.size >= 2) {
                        Polyline(
                            points = currentPoints.toList(),
                            color = currentColor,
                            width = 8f
                        )
                    }
                } else {
                    // Fallback: single-color polyline if pace segments couldn't be built
                    Polyline(points = latLng, color = Colors.primary, width = 6f)
                }

                Marker(
                    state = MarkerState(position = latLng.first()),
                    title = "Start",
                    icon = BitmapDescriptorFactory.defaultMarker(BitmapDescriptorFactory.HUE_GREEN)
                )

                Marker(
                    state = MarkerState(position = latLng.last()),
                    title = "Finish",
                    icon = BitmapDescriptorFactory.defaultMarker(BitmapDescriptorFactory.HUE_RED)
                )

                // Struggle point markers
                strugglePoints.forEach { sp ->
                    sp.location?.let { loc ->
                        if (loc.latitude != 0.0 && loc.longitude != 0.0) {
                            Marker(
                                state = MarkerState(
                                    position = LatLng(loc.latitude, loc.longitude)
                                ),
                                title = "Struggle (${String.format(Locale.US, "%.1f", sp.distanceMeters / 1000.0)} km)",
                                snippet = "Pace drop: ${String.format(Locale.US, "%.0f", sp.paceDropPercent)}%",
                                icon = BitmapDescriptorFactory.defaultMarker(BitmapDescriptorFactory.HUE_ORANGE)
                            )
                        }
                    }
                }
            }

            // Pace legend overlay (bottom-left)
            if (paceSegments.isNotEmpty() && fastPace < slowPace) {
                PaceLegend(
                    fastPace = fastPace,
                    slowPace = slowPace,
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(8.dp)
                )
            }

            // Reset view button (top-right) — resets camera to show full route
            val coroutineScope = rememberCoroutineScope()
            val bounds = remember(latLng) {
                LatLngBounds.builder().apply { latLng.forEach { include(it) } }.build()
            }

            Surface(
                onClick = {
                    coroutineScope.launch {
                        cameraState.animate(CameraUpdateFactory.newLatLngBounds(bounds, 80), 500)
                    }
                },
                shape = RoundedCornerShape(8.dp),
                color = Color.Black.copy(alpha = 0.65f),
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(8.dp)
                    .size(36.dp)
            ) {
                Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                    Icon(
                        imageVector = Icons.Default.Refresh,
                        contentDescription = "Reset map view",
                        tint = Color.White,
                        modifier = Modifier.size(20.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun PaceLegend(fastPace: Double, slowPace: Double, modifier: Modifier = Modifier) {
    val legendColors = remember(fastPace, slowPace) {
        // Build 5 color stops across the range
        (0..4).map { i ->
            val ratio = i / 4.0
            val pace = fastPace + ratio * (slowPace - fastPace)
            paceToColor(pace, fastPace, slowPace)
        }
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Color.Black.copy(alpha = 0.7f)),
        shape = RoundedCornerShape(8.dp),
        modifier = modifier
    ) {
        Column(modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp)) {
            Text(
                "Pace",
                style = AppTextStyles.caption.copy(fontWeight = FontWeight.SemiBold),
                color = Color.White
            )
            Spacer(Modifier.height(3.dp))
            // Gradient bar
            Box(
                modifier = Modifier
                    .width(80.dp)
                    .height(8.dp)
                    .clip(RoundedCornerShape(4.dp))
                    .background(
                        Brush.horizontalGradient(legendColors)
                    )
            )
            Spacer(Modifier.height(2.dp))
            // Labels
            Row(
                modifier = Modifier.width(80.dp),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    formatPaceMinSec(fastPace),
                    style = AppTextStyles.caption.copy(fontSize = 9.sp),
                    color = Color.White.copy(alpha = 0.9f)
                )
                Text(
                    formatPaceMinSec(slowPace),
                    style = AppTextStyles.caption.copy(fontSize = 9.sp),
                    color = Color.White.copy(alpha = 0.9f)
                )
            }
        }
    }
}

/** Formats pace in sec/km to "M:SS" */
private fun formatPaceMinSec(paceSecPerKm: Double): String {
    val totalSec = paceSecPerKm.roundToInt().coerceIn(0, 5999)
    val min = totalSec / 60
    val sec = totalSec % 60
    return "$min:${sec.toString().padStart(2, '0')}"
}
/* --------------------------------- CHARTS (Pure Compose Canvas) -------------------------------- */

/* --------------------------------- TYPES -------------------------------- */

private enum class ChartMode { Time, Distance }

private data class LabeledSeries(
    val x: List<Double>,        // normalized x domain (we’ll use index-based layout anyway)
    val y: List<Double>,
    val labels: List<String>
)

/* --------------------------------- SECTION -------------------------------- */

@Composable
private fun ChartsSectionFlagship(run: RunSession) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
        Text(
            text = "Charts",
            style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
            color = Colors.textPrimary
        )

        var mode by remember { mutableStateOf(ChartMode.Time) }
        ChartModeToggleFlagship(mode = mode, onMode = { mode = it })

        val paceSeries = remember(run.routePoints, run.kmSplits, mode) {
            buildPaceSeries(run.routePoints, run.kmSplits, mode)
        }

        if (paceSeries.y.size >= 2) {
            // Best pace = fastest instantaneous pace from the chart data (not km split average)
            val bestPaceDisplay = remember(paceSeries, run.routePoints, run.kmSplits) {
                getBestInstantPace(paceSeries, run.routePoints, run.kmSplits)
            }
            LineChartCardFlagship(
                title = "Pace",
                subtitleLeft = "Avg: ${run.averagePace ?: "—"}",
                subtitleRight = "Best: $bestPaceDisplay",
                accent = Colors.primary
            ) {
                RunLineChartCanvas(
                    series = paceSeries,
                    lineColor = Colors.primary,
                    xTitle = if (mode == ChartMode.Time) "Time (min)" else "Distance (km)",
                    yFormatter = { secondsPerKm -> formatPaceSeconds(secondsPerKm.toLong()) },
                    yUnitHint = "min/km",
                    invertY = true  // Fastest pace (lower number) at top
                )
            }
        }

        val elevationSeries = remember(run.routePoints, run.altitudeData, mode) {
            buildElevationSeries(run, mode)
        }

        // "Gain" = elevation range (max - min). Hoisted here so it's accessible to all three
        // elevation-related charts (Elevation, Pace vs Elev, Cadence vs Elev).
        // Uses stored minElevation/maxElevation (computed from raw GPS points at run-end) so it
        // reflects the true altitude spread regardless of the accumulation algorithm quality.
        val elevGainDisplay = run.maxElevation?.let { max ->
            run.minElevation?.let { min -> (max - min).coerceAtLeast(0.0).roundToInt() }
        } ?: run.totalElevationGain.roundToInt()

        if (elevationSeries.y.size >= 2) {
            val minAlt = elevationSeries.y.minOrNull() ?: 0.0
            val maxAlt = elevationSeries.y.maxOrNull() ?: 0.0
            if (maxAlt - minAlt >= 0.5) {
                LineChartCardFlagship(
                    title = "Elevation",
                    subtitleLeft = "Elevation: $elevGainDisplay m",
                    subtitleRight = "Max: ${maxAlt.roundToInt()} m",
                    accent = Colors.success
                ) {
                    RunLineChartCanvas(
                        series = elevationSeries,
                        lineColor = Colors.success,
                        xTitle = if (mode == ChartMode.Time) "Time (min)" else "Distance (km)",
                        yFormatter = { v -> String.format(java.util.Locale.US, "%.0f", v) },
                        yUnitHint = "m",
                        isElevation = true
                    )
                }
            }
        }

        // Heart Rate Chart
        val hrSeries = remember(run.routePoints, run.heartRateData, mode) {
            buildHeartRateSeries(run.routePoints, run.heartRateData, mode)
        }

        if (hrSeries.y.size >= 2) {
            val avgHr = hrSeries.y.average().roundToInt()
            val maxHr = hrSeries.y.maxOrNull()?.roundToInt() ?: 0
            LineChartCardFlagship(
                title = "Heart Rate",
                subtitleLeft = "Avg: $avgHr bpm",
                subtitleRight = "Max: $maxHr bpm",
                accent = Colors.error
            ) {
                RunLineChartCanvas(
                    series = hrSeries,
                    lineColor = Colors.error,
                    xTitle = if (mode == ChartMode.Time) "Time (min)" else "Distance (km)",
                    yFormatter = { v -> "${v.roundToInt()}" },
                    yUnitHint = "bpm"
                )
            }
        }

        // Cadence Chart
        // Anchor the time axis to the overall GPS run start so minute labels
        // are consistent with elevation / HR charts.
        val runStartTs = remember(run.routePoints) {
            run.routePoints.firstOrNull { it.latitude != 0.0 && it.longitude != 0.0 }?.timestamp ?: 0L
        }
        val cadenceSeries = remember(run.cadenceData, run.routePoints, run.distance, run.duration, mode) {
            buildCadenceSeriesFromData(run, mode, runStartTs)
        }

        if (cadenceSeries.y.size >= 2) {
            val avgCad = cadenceSeries.y.average().roundToInt()
            val maxCad = cadenceSeries.y.maxOrNull()?.roundToInt() ?: 0
            LineChartCardFlagship(
                title = "Cadence",
                subtitleLeft = "Avg: $avgCad spm",
                subtitleRight = "Max: $maxCad spm",
                accent = Color(0xFF9C27B0)
            ) {
                RunLineChartCanvas(
                    series = cadenceSeries,
                    lineColor = Color(0xFF9C27B0),
                    xTitle = if (mode == ChartMode.Time) "Time (min)" else "Distance (km)",
                    yFormatter = { v -> "${v.roundToInt()}" },
                    yUnitHint = "spm",
                    isCadence = true
                )
            }
        }

        // ===== PACE vs ELEVATION (dual-axis overlay) =====
        val paceElevData = remember(run.routePoints, run.altitudeData, run.distance, run.duration, run.elapsedTime, mode) {
            buildPaceElevationDualSeries(run, mode)
        }

        if (paceElevData.paceY.size >= 2 && paceElevData.elevY.size >= 2) {
            LineChartCardFlagship(
                title = "Pace vs Elevation",
                subtitleLeft = "Pace: ${run.averagePace ?: "—"}",
                subtitleRight = "Elevation: $elevGainDisplay m",
                accent = Colors.primary
            ) {
                DualAxisChartCanvas(
                    primaryY = paceElevData.paceY,
                    secondaryY = paceElevData.elevY,
                    labels = paceElevData.labels,
                    primaryColor = Colors.primary,
                    secondaryColor = Colors.success,
                    primaryLabel = "Pace",
                    secondaryLabel = "Elevation",
                    xTitle = if (mode == ChartMode.Time) "Time (min)" else "Distance (km)",
                    primaryFormatter = { v -> formatPaceSeconds(v.toLong()) },
                    secondaryFormatter = { v -> String.format(java.util.Locale.US, "%.0f", v) },
                    fillSecondary = true,
                    invertPrimary = true,   // Faster pace (lower number) at top
                    isPaceElevation = true
                )
            }
        }

        // ===== CADENCE vs ELEVATION (dual-axis overlay) =====
        val cadElevData = remember(run.cadenceData, run.routePoints, run.altitudeData, run.distance, run.duration, run.elapsedTime, mode) {
            buildCadenceElevationDualSeries(run, mode)
        }

        if (cadElevData.paceY.size >= 2 && cadElevData.elevY.size >= 2) {
            val avgCadElev = cadElevData.paceY.average().roundToInt()
            LineChartCardFlagship(
                title = "Cadence vs Elevation",
                subtitleLeft = "Avg: $avgCadElev spm",
                subtitleRight = "Elevation: $elevGainDisplay m",
                accent = Color(0xFF8B5CF6)
            ) {
                DualAxisChartCanvas(
                    primaryY = cadElevData.paceY,
                    secondaryY = cadElevData.elevY,
                    labels = cadElevData.labels,
                    primaryColor = Color(0xFF8B5CF6),
                    secondaryColor = Colors.success,
                    primaryLabel = "spm",
                    secondaryLabel = "m",
                    xTitle = if (mode == ChartMode.Time) "Time (min)" else "Distance (km)",
                    primaryFormatter = { v -> "${v.roundToInt()}" },
                    secondaryFormatter = { v -> String.format(java.util.Locale.US, "%.0f", v) },
                    fillSecondary = true,
                    isCadenceElevation = true
                )
            }
        }

    }
}

/* --------------------------------- TOGGLE -------------------------------- */

@Composable
private fun ChartModeToggleFlagship(mode: ChartMode, onMode: (ChartMode) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.Center
    ) {
        TogglePillFlagship("Time", selected = mode == ChartMode.Time) { onMode(ChartMode.Time) }
        Spacer(modifier = Modifier.width(Spacing.md))
        TogglePillFlagship("Distance", selected = mode == ChartMode.Distance) { onMode(ChartMode.Distance) }
    }
}

@Composable
private fun TogglePillFlagship(text: String, selected: Boolean, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(12.dp))
            .background(if (selected) Colors.primary else Color.Transparent)
            .border(
                width = 1.dp,
                color = if (selected) Color.Transparent else Colors.textPrimary.copy(alpha = 0.25f),
                shape = RoundedCornerShape(12.dp)
            )
            .clickable { onClick() }
            .padding(horizontal = 18.dp, vertical = 10.dp)
    ) {
        Text(
            text = text,
            style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold),
            color = if (selected) Colors.backgroundRoot else Colors.textPrimary
        )
    }
}

/* --------------------------------- CARD -------------------------------- */

@Composable
private fun LineChartCardFlagship(
    title: String,
    subtitleLeft: String,
    subtitleRight: String,
    accent: Color,
    content: @Composable () -> Unit
) {
    var showFullscreen by remember { mutableStateOf(false) }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        title,
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                        color = Colors.textPrimary
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.lg)) {
                        Text(subtitleLeft, style = AppTextStyles.caption, color = Colors.textSecondary)
                        Text(subtitleRight, style = AppTextStyles.caption, color = Colors.textSecondary)
                    }
                }
                // Expand button
                IconButton(
                    onClick = { showFullscreen = true },
                    modifier = Modifier.size(32.dp)
                ) {
                    Icon(
                        painter = painterResource(id = R.drawable.icon_expand_vector),
                        contentDescription = "Expand chart",
                        tint = Colors.textMuted,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }

            content()
        }
    }

    // Fullscreen chart dialog
    if (showFullscreen) {
        FullscreenChartDialog(
            title = title,
            subtitleLeft = subtitleLeft,
            subtitleRight = subtitleRight,
            accent = accent,
            onDismiss = { showFullscreen = false },
            content = content
        )
    }
}

/**
 * Fullscreen dialog that shows a chart at maximum size.
 * Works in both portrait and landscape. The chart fills all available space.
 */
@Composable
private fun FullscreenChartDialog(
    title: String,
    subtitleLeft: String,
    subtitleRight: String,
    accent: Color,
    onDismiss: () -> Unit,
    content: @Composable () -> Unit
) {
    androidx.compose.ui.window.Dialog(
        onDismissRequest = onDismiss,
        properties = androidx.compose.ui.window.DialogProperties(
            usePlatformDefaultWidth = false,
            dismissOnBackPress = true,
            dismissOnClickOutside = true
        )
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Colors.backgroundRoot)
                .systemBarsPadding()
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(16.dp)
            ) {
                // Header row
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            title,
                            style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold),
                            color = Colors.textPrimary
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.lg)) {
                            Text(subtitleLeft, style = AppTextStyles.body, color = Colors.textSecondary)
                            Text(subtitleRight, style = AppTextStyles.body, color = Colors.textSecondary)
                        }
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(
                            painter = painterResource(id = R.drawable.icon_x_vector),
                            contentDescription = "Close",
                            tint = Colors.textPrimary,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                }

                Spacer(modifier = Modifier.height(16.dp))

                // Chart fills remaining space — provide via LocalFullscreenChart
                CompositionLocalProvider(LocalFullscreenChart provides true) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .clip(RoundedCornerShape(12.dp))
                    ) {
                        content()
                    }
                }
            }
        }
    }
}

/* --------------------------------- CANVAS CHART -------------------------------- */

/**
 * Calculates Y-axis min/max bounds for graph visualization.
 * 
 * For pace charts (invertY=true):
 * - Adds 50% padding to slowest pace (actual max) as the bottom bound
 * - Adds 10% padding to fastest pace (actual min) as the top bound
 * 
 * For elevation charts:
 * - Uses minimum 100m variance on Y-axis
 * - If elevation range < 100m: uses 0m to 100m
 * - If elevation range >= 100m: uses (min - 100m) to (max + 10%)
 * 
 * For cadence and other metrics:
 * - Adds 15% padding on both sides
 */
private fun calculateYAxisBounds(
    actualMin: Double,
    actualMax: Double,
    invertY: Boolean = false,  // For pace: lower values at top
    isElevation: Boolean = false,
    isCadence: Boolean = false
): Pair<Double, Double> {
    val dataRange = (actualMax - actualMin).coerceAtLeast(1.0)
    
    return when {
        invertY -> {
            // Pace chart: +10% to fastest (min), +50% to slowest (max)
            val minBound = actualMin * 0.90  // Fastest pace with 10% top padding
            val maxBound = actualMax * 1.50  // Slowest pace with 50% bottom padding
            Pair(minBound, maxBound)
        }
        isElevation -> {
            // Garmin-style elevation axis: zoom in on actual elevation range rather
            // than anchoring to 0 with a fixed 100m window.
            //
            // Algorithm:
            //  1. Pick a "nice" tick interval based on the data range.
            //  2. Round the minimum DOWN to the nearest tick  (e.g. 38m → 35m).
            //  3. Round the maximum UP to the nearest tick, then add extra ticks of
            //     headroom on top so the line never touches the ceiling.
            //
            // Example (user's run: min=38m, max=66m, range=28m):
            //   tickInterval=5, minBound=35, maxBound=ceil(66/5)*5 + 3*5 = 85
            //   → matches Garmin Connect exactly.

            val tickInterval = when {
                dataRange <= 10.0  -> 2.0
                dataRange <= 50.0  -> 5.0
                dataRange <= 100.0 -> 10.0
                dataRange <= 300.0 -> 20.0
                dataRange <= 600.0 -> 50.0
                else               -> 100.0
            }

            // More headroom on small/medium ranges so the line has breathing room;
            // reduce to 1 extra tick for large alpine ranges.
            val topExtraTicks = when {
                dataRange <= 50.0  -> 3
                dataRange <= 150.0 -> 2
                else               -> 1
            }

            val minBound = (floor(actualMin / tickInterval) * tickInterval).coerceAtLeast(0.0)
            val maxBound = ceil(actualMax / tickInterval) * tickInterval + topExtraTicks * tickInterval

            Pair(minBound, maxBound)
        }
        isCadence -> {
            // Cadence: similar to elevation, but different thresholds
            // Typical cadence range is 120-180 spm, minimum 20 spm variance
            if (dataRange < 20.0) {
                // Too narrow range: extend to at least 20 spm variance
                val center = (actualMin + actualMax) / 2
                val minBound = (center - 10.0).coerceAtLeast(0.0)
                val maxBound = center + 10.0
                Pair(minBound, maxBound)
            } else {
                // Normal case: 15% padding on both sides
                val buf = dataRange * 0.15
                Pair(actualMin - buf, actualMax + buf)
            }
        }
        else -> {
            // Default: 15% padding on both sides
            val buf = dataRange * 0.15
            Pair(actualMin - buf, actualMax + buf)
        }
    }
}

@Composable
private fun RunLineChartCanvas(
    series: LabeledSeries,
    lineColor: Color,
    xTitle: String,
    yFormatter: (Double) -> String,
    yUnitHint: String,
    invertY: Boolean = false,  // When true, lower Y values at top (for pace: faster = top)
    isElevation: Boolean = false,  // When true, applies elevation-specific Y-axis scaling
    isCadence: Boolean = false,    // When true, applies cadence-specific Y-axis scaling
    modifier: Modifier = Modifier,
    height: Dp = 220.dp
) {
    val isFullscreen = LocalFullscreenChart.current
    if (series.y.size < 2) {
        Text("Not enough data to chart.", style = AppTextStyles.caption, color = Colors.textMuted)
        return
    }

    // animate whenever the dataset changes (size change is a good trigger)
    val animProgress by animateFloatAsState(
        targetValue = series.y.size.toFloat(),
        animationSpec = tween(durationMillis = 900, easing = FastOutSlowInEasing),
        label = "chartProgress"
    )
    val reveal = (animProgress / series.y.size.toFloat()).coerceIn(0f, 1f)

    val bgBrush = Brush.verticalGradient(
        colors = listOf(
            lineColor.copy(alpha = 0.12f),
            Colors.backgroundRoot.copy(alpha = 0.0f)
        )
    )

    // Chart container
    Box(
        modifier = modifier
            .fillMaxWidth()
            .then(if (isFullscreen) Modifier.fillMaxHeight() else Modifier.height(height))
            .clip(RoundedCornerShape(16.dp))
            .background(bgBrush)
            .border(1.dp, Colors.border.copy(alpha = 0.45f), RoundedCornerShape(16.dp))
            .padding(12.dp)
    ) {
        // Draw
        androidx.compose.foundation.Canvas(modifier = Modifier.fillMaxSize()) {
            val n = series.y.size
            if (n < 2) return@Canvas

            val yVals = series.y

            // Use actual min/max values to ensure ALL data points fit on the chart
            val actualMin = yVals.minOrNull() ?: 0.0
            val actualMax = yVals.maxOrNull() ?: 1.0

            // Calculate Y-axis bounds using chart-type-specific logic
            val (axisMinY, axisMaxY) = calculateYAxisBounds(
                actualMin = actualMin,
                actualMax = actualMax,
                invertY = invertY,
                isElevation = isElevation,
                isCadence = isCadence
            )

            val minY = axisMinY
            val maxY = axisMaxY
            val rangeY = (maxY - minY).takeIf { it > 1e-9 } ?: 1.0

            // padding inside the canvas for axis labels
            val leftPadPx = 46.dp.toPx()
            val bottomPadPx = 40.dp.toPx()  // Increased to make room for axis title below values
            val topPadPx = 8.dp.toPx()
            val rightPadPx = 8.dp.toPx()

            val w = size.width
            val h = size.height

            val plotW = (w - leftPadPx - rightPadPx).coerceAtLeast(1f)
            val plotH = (h - topPadPx - bottomPadPx).coerceAtLeast(1f)

            fun xFor(i: Int): Float {
                return leftPadPx + (i.toFloat() / (n - 1).toFloat()) * plotW
            }

            fun yFor(v: Double): Float {
                val t = ((v - minY) / rangeY).toFloat() // 0..1
                // When inverted: lower values (e.g. faster pace) at top, higher values at bottom
                return if (invertY) topPadPx + t * plotH
                else topPadPx + (1f - t) * plotH
            }

            // --- gridlines + y labels (3 ticks) ---
            val gridPaint = Paint().apply {
                color = Colors.border.copy(alpha = 0.25f)
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 10f), 0f)
            }

            val ticks = 3
            for (i in 0..ticks) {
                val t = i / ticks.toFloat()
                val y = topPadPx + t * plotH
                drawLine(
                    color = Colors.border.copy(alpha = 0.22f),
                    start = Offset(leftPadPx, y),
                    end = Offset(leftPadPx + plotW, y),
                    strokeWidth = 1.dp.toPx(),
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 10f), 0f)
                )

                // When inverted: top = minY (fastest), bottom = maxY (slowest)
                val value = if (invertY) minY + (t.toDouble() * rangeY)
                            else maxY - (t.toDouble() * rangeY)
                drawContext.canvas.nativeCanvas.apply {
                    val text = yFormatter(value)
                    val p = android.graphics.Paint().apply {
                        isAntiAlias = true
                        color = Colors.textMuted.copy(alpha = 0.9f).toArgb()
                        textSize = 11.sp.toPx()
                        textAlign = android.graphics.Paint.Align.RIGHT
                    }
                    drawText(text, leftPadPx - 8.dp.toPx(), y + 4.dp.toPx(), p)
                }
            }

            // --- line points (limited by reveal) ---
            val lastIndexToDraw = ((n - 1) * reveal).roundToInt().coerceIn(1, n - 1)

            val points = ArrayList<Offset>(lastIndexToDraw + 1)
            for (i in 0..lastIndexToDraw) {
                points.add(Offset(xFor(i), yFor(yVals[i])))
            }

            // Smooth curve path
            val linePath = buildSmoothPath(points)

            // Area fill path (close to baseline)
            val fillPath = Path().apply {
                addPath(linePath)
                lineTo(points.last().x, topPadPx + plotH)
                lineTo(points.first().x, topPadPx + plotH)
                close()
            }

            // Fill gradient — solid Garmin-style fill
            drawPath(
                path = fillPath,
                brush = Brush.verticalGradient(
                    colors = listOf(
                        lineColor.copy(alpha = 0.55f),
                        lineColor.copy(alpha = 0.35f),
                        lineColor.copy(alpha = 0.10f)
                    ),
                    startY = topPadPx,
                    endY = topPadPx + plotH
                )
            )

            // Stroke line
            drawPath(
                path = linePath,
                color = lineColor,
                style = Stroke(width = 3.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
            )

            // End dot
            val end = points.last()
            drawCircle(color = lineColor, radius = 4.dp.toPx(), center = end)
            drawCircle(color = Colors.backgroundRoot, radius = 2.dp.toPx(), center = end)

            // --- x labels (evenly spaced across the ACTUAL axis values, not data indices) ---
            // Show 4-5 evenly spaced labels using the real label values (km or minutes)
            val numXLabels = if (n > 10) 5 else 3
            val xLabelIndices = (0 until numXLabels).map { tick ->
                ((tick.toFloat() / (numXLabels - 1).toFloat()) * (n - 1)).roundToInt().coerceIn(0, n - 1)
            }.distinct()
            xLabelIndices.forEach { idx ->
                val label = series.labels.getOrNull(idx) ?: idx.toString()
                val x = xFor(idx)
                drawContext.canvas.nativeCanvas.apply {
                    val p = android.graphics.Paint().apply {
                        isAntiAlias = true
                        color = Colors.textMuted.copy(alpha = 0.9f).toArgb()
                        textSize = 11.sp.toPx()
                        textAlign = android.graphics.Paint.Align.CENTER
                    }
                    drawText(label, x, topPadPx + plotH + 14.dp.toPx(), p)
                }
            }

            // y unit hint (top-left)
            drawContext.canvas.nativeCanvas.apply {
                val p = android.graphics.Paint().apply {
                    isAntiAlias = true
                    color = Colors.textMuted.copy(alpha = 0.85f).toArgb()
                    textSize = 11.sp.toPx()
                    textAlign = android.graphics.Paint.Align.LEFT
                }
                drawText(yUnitHint, leftPadPx, 12.dp.toPx(), p)
            }

            // x title (bottom-right, below axis values)
            drawContext.canvas.nativeCanvas.apply {
                val p = android.graphics.Paint().apply {
                    isAntiAlias = true
                    color = Colors.textMuted.copy(alpha = 0.85f).toArgb()
                    textSize = 11.sp.toPx()
                    textAlign = android.graphics.Paint.Align.RIGHT
                }
                drawText(xTitle, leftPadPx + plotW, topPadPx + plotH + 30.dp.toPx(), p)
            }
        }
    }
}

/* --------------------------------- SMOOTH PATH -------------------------------- */

/**
 * Catmull-Rom-like smoothing converted to cubic Beziers.
 * Produces a clean “Strava style” smooth curve without external libs.
 */
private fun buildSmoothPath(points: List<Offset>): Path {
    val path = Path()
    if (points.isEmpty()) return path
    if (points.size == 1) {
        path.moveTo(points[0].x, points[0].y)
        return path
    }

    path.moveTo(points[0].x, points[0].y)

    for (i in 0 until points.size - 1) {
        val p0 = points.getOrNull(i - 1) ?: points[i]
        val p1 = points[i]
        val p2 = points[i + 1]
        val p3 = points.getOrNull(i + 2) ?: p2

        val c1 = Offset(
            x = p1.x + (p2.x - p0.x) / 6f,
            y = p1.y + (p2.y - p0.y) / 6f
        )
        val c2 = Offset(
            x = p2.x - (p3.x - p1.x) / 6f,
            y = p2.y - (p3.y - p1.y) / 6f
        )

        path.cubicTo(c1.x, c1.y, c2.x, c2.y, p2.x, p2.y)
    }

    return path
}

/* ------------------------- SERIES BUILDERS (PACE/ELEV) ---------------------- */

private fun buildPaceSeries(
    routePoints: List<LocationPoint>,
    kmSplits: List<KmSplit>,
    mode: ChartMode
): LabeledSeries {
    val fromRoute = paceFromRoute(routePoints, mode)
    if (fromRoute.y.size >= 2) return fromRoute
    // Fallback: use per-point speed field (works even without valid timestamps)
    val fromSpeed = paceFromSpeed(routePoints, mode)
    if (fromSpeed.y.size >= 2) return fromSpeed
    return paceFromSplits(kmSplits, mode)
}

private fun paceFromRoute(points: List<LocationPoint>, mode: ChartMode): LabeledSeries {
    if (points.size < 2) return LabeledSeries(emptyList(), emptyList(), emptyList())
    val valid = points.filter { it.latitude != 0.0 && it.longitude != 0.0 }
    if (valid.size < 2) return LabeledSeries(emptyList(), emptyList(), emptyList())

    // Quick check: if ALL timestamps are 0 (or effectively the same), skip this path
    // entirely — timestamps are missing (e.g. older Garmin companion GPS tracks).
    val minTs = valid.minOf { it.timestamp }
    val maxTs = valid.maxOf { it.timestamp }
    if (maxTs - minTs < 1000L) return LabeledSeries(emptyList(), emptyList(), emptyList())

    // Pre-compute cumulative distance for ALL points so stepping doesn't lose distance
    val cumulativeDist = DoubleArray(valid.size)
    for (j in 1 until valid.size) {
        cumulativeDist[j] = cumulativeDist[j - 1] +
                haversineMeters(valid[j - 1].latitude, valid[j - 1].longitude,
                    valid[j].latitude, valid[j].longitude)
    }

    val xOut = mutableListOf<Double>()
    val yOut = mutableListOf<Double>()
    val labels = mutableListOf<String>()

    val startTs = valid.first().timestamp
    // Use ~200 data points max for a clean chart
    val step = (valid.size / 200f).coerceAtLeast(1f).toInt()

    var i = step
    while (i < valid.size) {
        val prevIdx = i - step
        val prev = valid[prevIdx]
        val curr = valid[i]

        val dtSec = (curr.timestamp - prev.timestamp) / 1000.0
        if (dtSec <= 0) { i += step; continue }

        val d = cumulativeDist[i] - cumulativeDist[prevIdx]
        if (d < 1.0) { i += step; continue }

        val speed = d / dtSec
        if (speed <= 0) { i += step; continue }

        val paceSecPerKm = (1000.0 / speed)

        // Clamp outliers: ignore pace outside 2:00–15:00 min/km range (GPS spike protection)
        val clampedPace = paceSecPerKm.coerceIn(120.0, 900.0)

        val xLabel = if (mode == ChartMode.Time) {
            val minutes = ((curr.timestamp - startTs) / 1000.0 / 60.0)
            String.format(java.util.Locale.US, "%.0f", minutes)
        } else {
            val km = cumulativeDist[i] / 1000.0
            String.format(java.util.Locale.US, "%.1f", km)
        }

        xOut.add(xOut.size.toDouble())
        yOut.add(clampedPace)
        labels.add(xLabel)

        i += step
    }

    // Median-filter to remove remaining GPS spikes, then smooth with a wider window
    val medianFiltered = medianFilter(yOut, window = 5)
    val smoothedY = smoothY(medianFiltered, window = 15)
    return LabeledSeries(
        x = xOut,
        y = smoothedY,
        labels = labels.ifEmpty { List(smoothedY.size) { it.toString() } }
    )
}

/**
 * Fallback pace series built from the per-point `speed` field (m/s) embedded in each
 * GPS route point.  Works even when timestamps are missing/invalid (e.g., older Garmin
 * companion runs before the timestamp fix).  This produces the same curve as the
 * Pace vs Elevation overlay which was already correct.
 */
private fun paceFromSpeed(points: List<LocationPoint>, mode: ChartMode): LabeledSeries {
    val valid = points.filter {
        it.latitude != 0.0 && it.longitude != 0.0 && it.speed != null && it.speed > 0.3f
    }
    if (valid.size < 4) return LabeledSeries(emptyList(), emptyList(), emptyList())

    val cumulativeDist = DoubleArray(valid.size)
    for (j in 1 until valid.size) {
        cumulativeDist[j] = cumulativeDist[j - 1] +
                haversineMeters(valid[j - 1].latitude, valid[j - 1].longitude,
                    valid[j].latitude, valid[j].longitude)
    }

    val xOut = mutableListOf<Double>()
    val yOut = mutableListOf<Double>()
    val labels = mutableListOf<String>()

    val startTs = valid.first().timestamp
    val step = (valid.size / 200f).coerceAtLeast(1f).toInt()

    var i = 0
    while (i < valid.size) {
        val curr = valid[i]
        val speed = curr.speed ?: run { i += step; continue }
        if (speed < 0.3f) { i += step; continue }

        val paceSecPerKm = (1000.0 / speed.toDouble()).coerceIn(120.0, 900.0)

        val xLabel = if (mode == ChartMode.Time) {
            // If timestamps are valid, use them for x-axis; otherwise use point index
            if (startTs > 0 && curr.timestamp > startTs) {
                val minutes = ((curr.timestamp - startTs) / 1000.0 / 60.0)
                String.format(java.util.Locale.US, "%.0f", minutes)
            } else {
                String.format(java.util.Locale.US, "%.0f", (i.toDouble() / valid.size * 30))
            }
        } else {
            val km = cumulativeDist[i] / 1000.0
            String.format(java.util.Locale.US, "%.1f", km)
        }

        xOut.add(xOut.size.toDouble())
        yOut.add(paceSecPerKm)
        labels.add(xLabel)

        i += step
    }

    if (yOut.size < 2) return LabeledSeries(emptyList(), emptyList(), emptyList())

    val medianFiltered = medianFilter(yOut, window = 5)
    val smoothedY = smoothY(medianFiltered, window = 15)
    return LabeledSeries(
        x = xOut,
        y = smoothedY,
        labels = labels.ifEmpty { List(smoothedY.size) { it.toString() } }
    )
}

private fun paceFromSplits(kmSplits: List<KmSplit>, mode: ChartMode): LabeledSeries {
    if (kmSplits.size < 2) return LabeledSeries(emptyList(), emptyList(), emptyList())

    val xOut = mutableListOf<Double>()
    val yOut = mutableListOf<Double>()
    val labels = mutableListOf<String>()
    var cumulativeSec = 0.0

    kmSplits.forEachIndexed { idx, split ->
        val sec = (split.time / 1000.0).coerceAtLeast(1.0)
        cumulativeSec += sec

        val label = if (mode == ChartMode.Time) {
            val minutes = cumulativeSec / 60.0
            String.format(java.util.Locale.US, "%.0f", minutes)
        } else {
            String.format(java.util.Locale.US, "%.0f", (idx + 1).toDouble())
        }

        xOut.add(idx.toDouble())
        yOut.add(sec)
        labels.add(label)
    }

    return LabeledSeries(xOut, yOut, labels)
}

/**
 * Builds the elevation series for the chart.
 *
 * Source priority:
 *  1. run.altitudeData  — Garmin barometric altimeter time-series (most accurate, matches Garmin Connect)
 *  2. routePoints.altitude — phone GPS altitude (noisier, prone to spikes at lock-on)
 *
 * Both paths apply a median filter before averaging to remove GPS lock-on spikes and brief
 * sensor dropouts (this is the main reason our chart looked different from Garmin Connect).
 */
private fun buildElevationSeries(run: RunSession, mode: ChartMode): LabeledSeries {
    // ── Path 1: Garmin barometric altitude data ──────────────────────────────
    val altData = run.altitudeData
    if (!altData.isNullOrEmpty() && altData.size >= 2) {
        return buildElevationFromAltitudeData(altData, run, mode)
    }
    // ── Path 2: GPS altitude embedded in routePoints ─────────────────────────
    return buildElevationFromRoutePoints(run.routePoints, mode)
}

/** Builds elevation series from the Garmin barometric [altitudeData] time-series. */
private fun buildElevationFromAltitudeData(
    altData: List<Float>,
    run: RunSession,
    mode: ChartMode
): LabeledSeries {
    // Total run distance/time for evenly spacing the x-axis
    val totalDistanceM = run.distance.coerceAtLeast(1.0)
    val totalSeconds   = (run.elapsedTime ?: (run.duration / 1000L)).toDouble().coerceAtLeast(1.0)

    val step = (altData.size / 260f).coerceAtLeast(1f).toInt()

    // Apply IQR rejection, then median filter, then smooth.
    val iqrCleaned = iqrFilterAltitude(altData.map { it.toDouble() })
    val filtered   = medianFilter(iqrCleaned, window = 5)
    val smoothed = smoothY(filtered, window = 9)

    val xOut    = mutableListOf<Double>()
    val yOut    = mutableListOf<Double>()
    val labels  = mutableListOf<String>()

    var i = 0
    while (i < smoothed.size) {
        val fraction = i.toDouble() / (smoothed.size - 1).coerceAtLeast(1)
        val xLabel = if (mode == ChartMode.Time) {
            String.format(java.util.Locale.US, "%.0f", fraction * totalSeconds / 60.0)
        } else {
            String.format(java.util.Locale.US, "%.1f", fraction * totalDistanceM / 1000.0)
        }
        xOut.add(xOut.size.toDouble())
        yOut.add(smoothed[i])
        labels.add(xLabel)
        i += step
    }

    return LabeledSeries(x = xOut, y = yOut, labels = labels)
}

/** Builds elevation series from GPS altitude embedded in [LocationPoint] list. */
private fun buildElevationFromRoutePoints(points: List<LocationPoint>, mode: ChartMode): LabeledSeries {
    if (points.size < 2) return LabeledSeries(emptyList(), emptyList(), emptyList())
    val valid = points.filter { it.latitude != 0.0 && it.longitude != 0.0 && it.altitude != null }
    if (valid.size < 2) return LabeledSeries(emptyList(), emptyList(), emptyList())

    // Pre-compute cumulative distance
    val cumulativeDist = DoubleArray(valid.size)
    for (j in 1 until valid.size) {
        cumulativeDist[j] = cumulativeDist[j - 1] +
                haversineMeters(valid[j - 1].latitude, valid[j - 1].longitude,
                    valid[j].latitude, valid[j].longitude)
    }

    // Extract raw altitude values.
    // 1. IQR rejection — kills GPS lock-on spikes (e.g. 104m vs surrounding 49m)
    // 2. Median filter — smooths remaining per-point noise
    // 3. Average smooth — final cosmetic curve
    val rawAltitudes = valid.map { it.altitude!!.toDouble() }
    val iqrCleaned = iqrFilterAltitude(rawAltitudes)
    val filtered   = medianFilter(iqrCleaned, window = 7)
    val smoothed   = smoothY(filtered, window = 11)

    val xOut    = mutableListOf<Double>()
    val yOut    = mutableListOf<Double>()
    val labels  = mutableListOf<String>()

    val startTs = valid.first().timestamp
    val step = (valid.size / 260f).coerceAtLeast(1f).toInt()

    var i = 0
    while (i < valid.size) {
        val curr = valid[i]
        val xLabel = if (mode == ChartMode.Time) {
            val minutes = ((curr.timestamp - startTs) / 1000.0 / 60.0)
            String.format(java.util.Locale.US, "%.0f", minutes)
        } else {
            val km = cumulativeDist[i] / 1000.0
            String.format(java.util.Locale.US, "%.1f", km)
        }
        xOut.add(xOut.size.toDouble())
        yOut.add(smoothed[i])
        labels.add(xLabel)
        i += step
    }

    return LabeledSeries(
        x = xOut,
        y = yOut,
        labels = labels.ifEmpty { List(yOut.size) { it.toString() } }
    )
}

private fun smoothY(values: List<Double>, window: Int): List<Double> {
    if (values.size < window || window <= 1) return values
    val half = window / 2
    return values.mapIndexed { idx, _ ->
        val start = (idx - half).coerceAtLeast(0)
        val end = (idx + half).coerceAtMost(values.lastIndex)
        values.subList(start, end + 1).average()
    }
}

/**
 * Median filter — removes sharp spikes by replacing each value with the median of its neighbours.
 * Much better than averaging for GPS pace data because it doesn't let a single 2:00 spike
 * drag the average down. Applied before smoothY for a clean two-stage pipeline.
 */
/**
 * IQR-based altitude spike rejection.
 *
 * GPS altitude can jump 50+ metres when the chipset hasn't locked yet (common in
 * the first 1–3 points).  A normal median filter can miss these if 3+ consecutive
 * points are all bad.  This function:
 *  1. Computes Q1 / Q3 / IQR of the whole series.
 *  2. Replaces any value outside [Q1 − 3×IQR, Q3 + 3×IQR] with the previous
 *     valid value (forward-fill), keeping the array length unchanged.
 */
private fun iqrFilterAltitude(values: List<Double>): List<Double> {
    if (values.size < 8) return values
    val sorted = values.sorted()
    val q1  = sorted[values.size / 4]
    val q3  = sorted[values.size * 3 / 4]
    val iqr = q3 - q1
    val lo  = q1 - 3.0 * iqr
    val hi  = q3 + 3.0 * iqr
    var last = values.firstOrNull { it in lo..hi } ?: values[0]
    return values.map { v ->
        if (v in lo..hi) { last = v; v }
        else last   // forward-fill with last clean reading
    }
}

fun medianFilter(values: List<Double>, window: Int): List<Double> {
    if (values.size < window || window <= 1) return values
    val half = window / 2
    return values.mapIndexed { idx, _ ->
        val start = (idx - half).coerceAtLeast(0)
        val end = (idx + half).coerceAtMost(values.lastIndex)
        values.subList(start, end + 1).sorted().let { sorted ->
            sorted[sorted.size / 2] // median
        }
    }
}

private fun haversineMeters(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
    val r = 6371000.0
    val dLat = Math.toRadians(lat2 - lat1)
    val dLon = Math.toRadians(lon2 - lon1)
    val a = sin(dLat / 2) * sin(dLat / 2) +
            cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) *
            sin(dLon / 2) * sin(dLon / 2)
    return r * (2 * atan2(sqrt(a), sqrt(1 - a)))
}

/* -------------------- HR / CADENCE SERIES BUILDERS -------------------- */

private fun buildHeartRateSeries(
    routePoints: List<LocationPoint>,
    heartRateData: List<Int>?,
    mode: ChartMode
): LabeledSeries {
    // Try from routePoints first (they have embedded HR from Garmin watch)
    val fromRoute = hrFromRoutePoints(routePoints, mode)
    if (fromRoute.y.size >= 2) return fromRoute

    // Fallback: use heartRateData array (index-based)
    val hr = heartRateData?.filter { it > 0 } ?: return LabeledSeries(emptyList(), emptyList(), emptyList())
    if (hr.size < 2) return LabeledSeries(emptyList(), emptyList(), emptyList())

    val step = (hr.size / 200f).coerceAtLeast(1f).toInt()
    val xOut = mutableListOf<Double>()
    val yOut = mutableListOf<Double>()
    val labels = mutableListOf<String>()

    var i = 0
    while (i < hr.size) {
        xOut.add(xOut.size.toDouble())
        yOut.add(hr[i].toDouble())
        labels.add("${i + 1}")
        i += step
    }

    return LabeledSeries(xOut, smoothY(yOut, 11), labels)
}

private fun hrFromRoutePoints(points: List<LocationPoint>, mode: ChartMode): LabeledSeries {
    val valid = points.filter { it.heartRate != null && it.heartRate > 0 && it.latitude != 0.0 }
    if (valid.size < 2) return LabeledSeries(emptyList(), emptyList(), emptyList())

    // Pre-compute cumulative distance for ALL points so stepping doesn't lose distance
    val cumulativeDist = DoubleArray(valid.size)
    for (j in 1 until valid.size) {
        cumulativeDist[j] = cumulativeDist[j - 1] +
                haversineMeters(valid[j - 1].latitude, valid[j - 1].longitude,
                    valid[j].latitude, valid[j].longitude)
    }

    val xOut = mutableListOf<Double>()
    val yOut = mutableListOf<Double>()
    val labels = mutableListOf<String>()
    val startTs = valid.first().timestamp
    val step = (valid.size / 200f).coerceAtLeast(1f).toInt()

    var i = 0
    while (i < valid.size) {
        val curr = valid[i]

        val xLabel = if (mode == ChartMode.Time) {
            String.format(java.util.Locale.US, "%.0f", (curr.timestamp - startTs) / 60000.0)
        } else {
            String.format(java.util.Locale.US, "%.1f", cumulativeDist[i] / 1000.0)
        }

        xOut.add(xOut.size.toDouble())
        yOut.add(curr.heartRate!!.toDouble())
        labels.add(xLabel)

        i += step
    }

    return LabeledSeries(xOut, smoothY(yOut, 11), labels)
}

/**
 * Build cadence series, preferring dedicated cadence sensor data (cadenceData)
 * over GPS-derived cadence. Falls back to GPS points if cadenceData is unavailable.
 * 
 * cadenceData: dense, regular 2-second samples from watch/band (preferred)
 * GPS points: sparse, irregular samples from GPS (fallback for legacy runs)
 */
private fun buildCadenceSeriesFromData(
    run: RunSession,
    mode: ChartMode,
    runStartTs: Long = 0L
): LabeledSeries {
    // Prefer dedicated cadence sensor data if available
    if (!run.cadenceData.isNullOrEmpty() && run.cadenceData.size >= 2) {
        return buildCadenceSeriesFromArray(
            cadenceArray = run.cadenceData,
            totalDistance = run.distance,
            totalDuration = run.duration,
            runStartTs = runStartTs,
            mode = mode
        )
    }
    
    // Fall back to GPS-derived cadence for legacy runs or GPS-only data
    return buildCadenceSeries(run.routePoints, mode, runStartTs)
}

/**
 * Build cadence series from a dense array of cadence samples (typically 2-second intervals).
 * This is the preferred method for runs with dedicated cadence sensors.
 * 
 * @param cadenceArray    Array of cadence values (spm)
 * @param totalDistance   Total run distance in meters (for distance-mode x-axis)
 * @param totalDuration   Total run duration in milliseconds (for time-mode x-axis)
 * @param runStartTs      GPS run start timestamp (for aligning time axis)
 * @param mode            ChartMode.Time or ChartMode.Distance
 */
private fun buildCadenceSeriesFromArray(
    cadenceArray: List<Int>,
    totalDistance: Double,
    totalDuration: Long,
    runStartTs: Long = 0L,
    mode: ChartMode
): LabeledSeries {
    val valid = cadenceArray.filter { it > 0 }
    if (valid.size < 2) return LabeledSeries(emptyList(), emptyList(), emptyList())
    
    // Assume 2-second interval samples (typical for watch cadence sensors)
    val sampleIntervalSec = 2.0
    val totalDurationSec = totalDuration / 1000.0
    val totalDistanceKm = totalDistance / 1000.0
    
    // Trim first and last ~10% to remove sensor startup/cooldown artifacts
    val trimCount = (valid.size * 0.05).toInt().coerceAtLeast(1)
    val trimmedIndices = (trimCount until (valid.size - trimCount)).toList()
    if (trimmedIndices.size < 2) return LabeledSeries(emptyList(), emptyList(), emptyList())
    
    val xOut = mutableListOf<Double>()
    val yOut = mutableListOf<Double>()
    val labels = mutableListOf<String>()
    
    // Downsample to ~200 points for chart performance
    val step = (trimmedIndices.size / 200f).coerceAtLeast(1f).toInt()
    
    var idx = 0
    while (idx < trimmedIndices.size) {
        val sampleIdx = trimmedIndices[idx]
        val elapsedSec = sampleIdx * sampleIntervalSec
        
        val xLabel = if (mode == ChartMode.Time) {
            String.format(java.util.Locale.US, "%.0f", elapsedSec / 60.0)
        } else {
            // Approximate distance based on time progression and total distance
            val distProgress = (elapsedSec / totalDurationSec).coerceIn(0.0, 1.0)
            String.format(java.util.Locale.US, "%.1f", distProgress * totalDistanceKm)
        }
        
        xOut.add(xOut.size.toDouble())
        yOut.add(valid[sampleIdx].toDouble())
        labels.add(xLabel)
        
        idx += step
    }
    
    return LabeledSeries(xOut, smoothY(yOut, 11), labels)
}

private fun buildCadenceSeries(
    points: List<LocationPoint>,
    mode: ChartMode,
    // Overall GPS run start timestamp — passed in so the time axis matches the
    // elevation / HR charts even when cadence data begins mid-run (sensor warmup).
    runStartTs: Long = 0L
): LabeledSeries {
    val valid = points.filter { it.cadence != null && it.cadence > 0 && it.latitude != 0.0 }
    if (valid.size < 2) return LabeledSeries(emptyList(), emptyList(), emptyList())

    // Pre-compute cumulative distance for ALL points so stepping doesn't lose distance
    val cumulativeDist = DoubleArray(valid.size)
    for (j in 1 until valid.size) {
        cumulativeDist[j] = cumulativeDist[j - 1] +
                haversineMeters(valid[j - 1].latitude, valid[j - 1].longitude,
                    valid[j].latitude, valid[j].longitude)
    }
    val totalDist = cumulativeDist.last()

    // Exclude the first and last 10 m of the run from cadence.
    // The cadence sensor spikes wildly at the very start (not yet at running speed)
    // and drops sharply at the finish — trimming 10 m each end removes these artefacts.
    val trimStart = 10.0
    val trimEnd = (totalDist - 10.0).coerceAtLeast(trimStart)
    val keepIndices = valid.indices.filter {
        cumulativeDist[it] >= trimStart && cumulativeDist[it] <= trimEnd
    }
    if (keepIndices.size < 2) return LabeledSeries(emptyList(), emptyList(), emptyList())

    // Use the overall GPS run start if provided; fall back to first kept cadence point.
    // This ensures cadence chart shows the same minute-scale as elevation/HR even when
    // cadence data starts mid-run.
    val startTs = if (runStartTs > 0L) runStartTs else valid[keepIndices.first()].timestamp

    val xOut = mutableListOf<Double>()
    val yOut = mutableListOf<Double>()
    val labels = mutableListOf<String>()
    val step = (keepIndices.size / 200f).coerceAtLeast(1f).toInt()

    var k = 0
    while (k < keepIndices.size) {
        val idx = keepIndices[k]
        val curr = valid[idx]

        val xLabel = if (mode == ChartMode.Time) {
            String.format(java.util.Locale.US, "%.0f", (curr.timestamp - startTs) / 60000.0)
        } else {
            String.format(java.util.Locale.US, "%.1f", cumulativeDist[idx] / 1000.0)
        }

        xOut.add(xOut.size.toDouble())
        yOut.add(curr.cadence!!.toDouble())
        labels.add(xLabel)

        k += step
    }

    return LabeledSeries(xOut, smoothY(yOut, 11), labels)
}

/* -------------------- GARMIN WATCH TIME-SERIES BUILDERS -------------------- */

/**
 * Generic builder for Garmin watch time-series data (GCT, VO, stride, power, respiration).
 * These are sampled at ~2-second intervals and stored as a flat array without timestamps.
 * We interpolate the x-axis from total distance / time.
 *
 * @param rawData   The watch time-series list (e.g. verticalOscillationData)
 * @param run       The RunSession (for total distance/time to build x axis)
 * @param mode      Time or Distance axis
 * @param smoothWindow  Smoothing window (larger = smoother curve, 1 = no smoothing)
 * @param medianWindow  Median filter window for spike removal (1 = no filter)
 * @param validator     Optional predicate — samples failing this are excluded (e.g. zero GCT)
 */
private fun buildWatchTimeSeries(
    rawData: List<Float>,
    run: RunSession,
    mode: ChartMode,
    smoothWindow: Int = 7,
    medianWindow: Int = 5,
    validator: (Float) -> Boolean = { it > 0f }
): LabeledSeries {
    if (rawData.size < 2) return LabeledSeries(emptyList(), emptyList(), emptyList())

    val totalDistanceKm = (run.distance / 1000.0).coerceAtLeast(0.01)
    val totalMinutes    = ((run.elapsedTime ?: (run.duration / 1000L)) / 60.0).coerceAtLeast(0.1)

    val filtered = rawData.filter { validator(it) }
    if (filtered.size < 2) return LabeledSeries(emptyList(), emptyList(), emptyList())

    val raw = filtered.map { it.toDouble() }
    val processed = smoothY(medianFilter(raw, medianWindow), smoothWindow)

    val step = (processed.size / 200f).coerceAtLeast(1f).toInt()
    val xOut   = mutableListOf<Double>()
    val yOut   = mutableListOf<Double>()
    val labels = mutableListOf<String>()

    var i = 0
    while (i < processed.size) {
        val fraction = i.toDouble() / (processed.size - 1).coerceAtLeast(1)
        val label = if (mode == ChartMode.Time) {
            String.format(java.util.Locale.US, "%.0f", fraction * totalMinutes)
        } else {
            String.format(java.util.Locale.US, "%.1f", fraction * totalDistanceKm)
        }
        xOut.add(xOut.size.toDouble())
        yOut.add(processed[i])
        labels.add(label)
        i += step
    }

    return LabeledSeries(x = xOut, y = yOut, labels = labels)
}

/** Builds the Vertical Oscillation (cm) series — optimal 6–8 cm for efficient runners. */
private fun buildVerticalOscillationSeries(run: RunSession, mode: ChartMode): LabeledSeries {
    val data = run.verticalOscillationData ?: return LabeledSeries(emptyList(), emptyList(), emptyList())
    return buildWatchTimeSeries(data, run, mode, smoothWindow = 9, medianWindow = 5, validator = { it in 1f..30f })
}

/** Builds the Ground Contact Time (ms) series — optimal 200–270 ms. */
private fun buildGroundContactTimeSeries(run: RunSession, mode: ChartMode): LabeledSeries {
    val data = run.groundContactTimeData ?: return LabeledSeries(emptyList(), emptyList(), emptyList())
    return buildWatchTimeSeries(data, run, mode, smoothWindow = 9, medianWindow = 5, validator = { it in 100f..500f })
}

/** Builds the Stride Length (m) series. */
private fun buildStrideLengthSeries(run: RunSession, mode: ChartMode): LabeledSeries {
    val data = run.strideLengthData ?: return LabeledSeries(emptyList(), emptyList(), emptyList())
    return buildWatchTimeSeries(data, run, mode, smoothWindow = 9, medianWindow = 5, validator = { it in 0.3f..3.0f })
}

/** Builds the Running Power (W) series — Garmin Running Power accessory. */
private fun buildRunningPowerSeries(run: RunSession, mode: ChartMode): LabeledSeries {
    val data = run.runningPowerData?.map { it.toFloat() }
        ?: return LabeledSeries(emptyList(), emptyList(), emptyList())
    return buildWatchTimeSeries(data, run, mode, smoothWindow = 9, medianWindow = 5, validator = { it in 50f..800f })
}

/** Builds the Respiration Rate (breaths/min) series — Fenix 7 / FR965 with respiration sensor. */
private fun buildRespirationRateSeries(run: RunSession, mode: ChartMode): LabeledSeries {
    val data = run.respirationRateData ?: return LabeledSeries(emptyList(), emptyList(), emptyList())
    return buildWatchTimeSeries(data, run, mode, smoothWindow = 7, medianWindow = 3, validator = { it in 8f..60f })
}

/* -------------------- DUAL-AXIS SERIES DATA -------------------- */

private data class DualSeriesData(
    val paceY: List<Double>,   // primary axis (pace or cadence)
    val elevY: List<Double>,   // secondary axis (elevation)
    val labels: List<String>   // x-axis labels (distance in km)
)

/**
 * Speed (m/s) at each point from distance over time across the surrounding ±15 s, or null
 * across a recording gap (> 20 s between points) or with too little movement to tell.
 * Points must be sorted by timestamp. Only differences between timestamps are used, so it
 * works for epoch and watch-clock tracks alike.
 */
private fun windowedSpeeds(sorted: List<LocationPoint>): List<Float?> {
    if (sorted.size < 2) return List(sorted.size) { null }
    val cum = DoubleArray(sorted.size)
    for (i in 1 until sorted.size) {
        cum[i] = cum[i - 1] + haversineMeters(sorted[i - 1].latitude, sorted[i - 1].longitude, sorted[i].latitude, sorted[i].longitude)
    }
    var lo = 0
    var hi = 0
    return sorted.indices.map { i ->
        val t = sorted[i].timestamp
        while (sorted[lo].timestamp < t - 15_000) lo++
        while (hi < sorted.lastIndex && sorted[hi + 1].timestamp <= t + 15_000) hi++
        val dt = (sorted[hi].timestamp - sorted[lo].timestamp) / 1000.0
        val dd = cum[hi] - cum[lo]
        val gap = (lo until hi).any { sorted[it + 1].timestamp - sorted[it].timestamp > 20_000 }
        if (gap || dt < 10 || dd < 5) null else (dd / dt).toFloat()
    }
}

/**
 * Build aligned pace + elevation series over distance.
 * Both series share the same x-axis (distance in km) and same number of data points.
 */
private fun buildPaceElevationDualSeries(run: RunSession, mode: ChartMode): DualSeriesData {
    // Garmin tracks carry no per-point speed (speed = null on every point), and this chart used
    // to keep only points with a speed, so it vanished for watch runs (Daniel, 2026-12-18).
    // Points without one get a speed from distance over time across the surrounding ±15 s.
    val located = run.routePoints.filter { it.latitude != 0.0 && it.longitude != 0.0 }.sortedBy { it.timestamp }
    val windowSpeeds = windowedSpeeds(located)
    val valid = located.mapIndexedNotNull { idx, p ->
        val speed = p.speed?.takeIf { it > 0.2f } ?: windowSpeeds[idx]?.takeIf { it > 0.2f }
        speed?.let { p.copy(speed = it) }
    }
    if (valid.size < 4) return DualSeriesData(emptyList(), emptyList(), emptyList())

    // Pre-compute cumulative distance for ALL points so stepping doesn't lose distance
    val cumulativeDist = DoubleArray(valid.size)
    for (j in 1 until valid.size) {
        cumulativeDist[j] = cumulativeDist[j - 1] +
                haversineMeters(valid[j - 1].latitude, valid[j - 1].longitude,
                    valid[j].latitude, valid[j].longitude)
    }

    val paceOut = mutableListOf<Double>()
    val elevOut = mutableListOf<Double>()
    val labels = mutableListOf<String>()

    val step = (valid.size / 200f).coerceAtLeast(1f).toInt()

    var i = 0
    while (i < valid.size) {
        val curr = valid[i]

        val speed = curr.speed ?: run { i += step; continue }
        if (speed < 0.2f) { i += step; continue }

        // Pace in seconds per km
        val paceSecPerKm = 1000.0 / speed.toDouble()

        val xValue = if (mode == ChartMode.Time) {
            val firstTimestamp = valid.first().timestamp
            ((curr.timestamp - firstTimestamp).coerceAtLeast(0L) / 60_000.0)
        } else {
            cumulativeDist[i] / 1000.0
        }
        labels.add(if (mode == ChartMode.Time) xValue.roundToInt().toString() else String.format(java.util.Locale.US, "%.1f", xValue))
        paceOut.add(paceSecPerKm)
        elevOut.add(canonicalElevationAt(
            distanceFraction = cumulativeDist[i] / cumulativeDist.last().coerceAtLeast(1.0),
            run = run,
            point = curr
        ))

        i += step
    }

    if (paceOut.size < 2) return DualSeriesData(emptyList(), emptyList(), emptyList())

    return DualSeriesData(
        paceY = smoothY(medianFilter(paceOut, 5), 15),
        // Apply IQR rejection to match standalone elevation chart processing
        elevY = smoothY(medianFilter(iqrFilterAltitude(elevOut), 7), 11),
        labels = labels
    )
}

/**
 * Build cadence + elevation dual series using dedicated cadence sensor data.
 * Both series are aligned to the same x-axis (time or distance).
 */
private fun buildCadenceElevationDualSeriesFromArray(run: RunSession, mode: ChartMode): DualSeriesData {
    val cadenceArray = run.cadenceData ?: return DualSeriesData(emptyList(), emptyList(), emptyList())
    val altitudeArray = run.altitudeData ?: return DualSeriesData(emptyList(), emptyList(), emptyList())
    
    if (cadenceArray.size < 4 || altitudeArray.size < 4) return DualSeriesData(emptyList(), emptyList(), emptyList())
    
    // Assume 2-second interval samples for cadence (typical for watch sensors)
    val sampleIntervalSec = 2.0
    val totalDurationSec = run.duration / 1000.0
    val totalDistanceKm = run.distance / 1000.0
    
    // Trim first and last ~5% to remove sensor startup/cooldown artifacts
    val trimCount = (cadenceArray.size * 0.05).toInt().coerceAtLeast(1)
    val trimmedIndices = (trimCount until (cadenceArray.size - trimCount)).toList()
    if (trimmedIndices.size < 4) return DualSeriesData(emptyList(), emptyList(), emptyList())
    
    val cadOut = mutableListOf<Double>()
    val elevOut = mutableListOf<Double>()
    val labels = mutableListOf<String>()
    
    // Downsample to ~200 points for chart performance
    val step = (trimmedIndices.size / 200f).coerceAtLeast(1f).toInt()
    
    var idx = 0
    while (idx < trimmedIndices.size) {
        val sampleIdx = trimmedIndices[idx]
        
        // Skip if cadence is invalid
        if (sampleIdx >= cadenceArray.size || cadenceArray[sampleIdx] <= 0) {
            idx += step
            continue
        }
        
        val elapsedSec = sampleIdx * sampleIntervalSec
        
        val xLabel = if (mode == ChartMode.Time) {
            String.format(java.util.Locale.US, "%.0f", elapsedSec / 60.0)
        } else {
            // Approximate distance based on time progression and total distance
            val distProgress = (elapsedSec / totalDurationSec).coerceIn(0.0, 1.0)
            String.format(java.util.Locale.US, "%.1f", distProgress * totalDistanceKm)
        }
        
        labels.add(xLabel)
        cadOut.add(cadenceArray[sampleIdx].toDouble())
        
        // Use altitude at corresponding sample, or interpolate if altitudeArray is shorter
        val altIdx = (sampleIdx * altitudeArray.size / cadenceArray.size).coerceIn(0, altitudeArray.size - 1)
        elevOut.add(altitudeArray[altIdx].toDouble())
        
        idx += step
    }
    
    if (cadOut.size < 2) return DualSeriesData(emptyList(), emptyList(), emptyList())
    
    return DualSeriesData(
        paceY = smoothY(cadOut, 11),
        elevY = smoothY(medianFilter(iqrFilterAltitude(elevOut), 7), 11),
        labels = labels
    )
}

/**
 * Build aligned cadence + elevation series over distance or time.
 * Prefers dedicated cadence sensor data (cadenceData) over GPS-derived cadence.
 */
private fun buildCadenceElevationDualSeries(run: RunSession, mode: ChartMode): DualSeriesData {
    // If cadenceData is available, use it (higher quality than GPS-derived cadence)
    if (!run.cadenceData.isNullOrEmpty() && run.cadenceData.size >= 4 && run.altitudeData != null) {
        return buildCadenceElevationDualSeriesFromArray(run, mode)
    }
    
    // Fall back to GPS-derived cadence for legacy runs
    val points = run.routePoints
    val valid = points.filter {
        it.latitude != 0.0 && it.longitude != 0.0 && it.cadence != null && it.cadence > 0
    }
    if (valid.size < 4) return DualSeriesData(emptyList(), emptyList(), emptyList())

    // Pre-compute cumulative distance for ALL points so stepping doesn't lose distance
    val cumulativeDist = DoubleArray(valid.size)
    for (j in 1 until valid.size) {
        cumulativeDist[j] = cumulativeDist[j - 1] +
                haversineMeters(valid[j - 1].latitude, valid[j - 1].longitude,
                    valid[j].latitude, valid[j].longitude)
    }
    val totalDist = cumulativeDist.last()

    // Exclude the first and last 10 m to remove cadence start/stop spikes
    val trimStart = 10.0
    val trimEnd = (totalDist - 10.0).coerceAtLeast(trimStart)
    val keepIndices = valid.indices.filter {
        cumulativeDist[it] >= trimStart && cumulativeDist[it] <= trimEnd
    }
    if (keepIndices.size < 4) return DualSeriesData(emptyList(), emptyList(), emptyList())

    val cadOut = mutableListOf<Double>()
    val elevOut = mutableListOf<Double>()
    val labels = mutableListOf<String>()

    val step = (keepIndices.size / 200f).coerceAtLeast(1f).toInt()

    var k = 0
    while (k < keepIndices.size) {
        val idx = keepIndices[k]
        val curr = valid[idx]

        val cad = curr.cadence ?: run { k += step; continue }

        val xValue = if (mode == ChartMode.Time) {
            val firstTimestamp = valid.first().timestamp
            ((curr.timestamp - firstTimestamp).coerceAtLeast(0L) / 60_000.0)
        } else {
            cumulativeDist[idx] / 1000.0
        }
        labels.add(if (mode == ChartMode.Time) xValue.roundToInt().toString() else String.format(java.util.Locale.US, "%.1f", xValue))
        cadOut.add(cad.toDouble())
        elevOut.add(canonicalElevationAt(
            distanceFraction = cumulativeDist[idx] / cumulativeDist.last().coerceAtLeast(1.0),
            run = run,
            point = curr
        ))

        k += step
    }

    if (cadOut.size < 2) return DualSeriesData(emptyList(), emptyList(), emptyList())

    return DualSeriesData(
        paceY = smoothY(cadOut, 11),
        // Apply IQR rejection to match standalone elevation chart processing
        elevY = smoothY(medianFilter(iqrFilterAltitude(elevOut), 7), 11),
        labels = labels
    )
}

/**
 * The elevation overlay must be identical across comparison charts. Prefer the
 * watch's barometric altitude series, falling back to the route-point altitude.
 * Both are sampled by their position along the same run, never by metric-specific
 * filtered subsets such as "points that have cadence".
 */
private fun canonicalElevationAt(
    distanceFraction: Double,
    run: RunSession,
    point: LocationPoint
): Double {
    val barometric = run.altitudeData
    if (!barometric.isNullOrEmpty()) {
        val sourceIndex = (distanceFraction.coerceIn(0.0, 1.0) * (barometric.size - 1)).roundToInt()
            .coerceIn(0, barometric.lastIndex)
        return barometric[sourceIndex].toDouble()
    }
    return point.altitude ?: 0.0
}

/* -------------------- DUAL-AXIS CHART CANVAS -------------------- */

/**
 * Dual-axis line chart: primary line (left Y axis) + secondary filled area (right Y axis).
 * Used for Pace vs Elevation and Cadence vs Elevation overlays.
 */
@Composable
private fun DualAxisChartCanvas(
    primaryY: List<Double>,
    secondaryY: List<Double>,
    labels: List<String>,
    primaryColor: Color,
    secondaryColor: Color,
    primaryLabel: String,
    secondaryLabel: String,
    xTitle: String,
    primaryFormatter: (Double) -> String,
    secondaryFormatter: (Double) -> String,
    fillSecondary: Boolean = true,
    invertPrimary: Boolean = false,  // When true, lower Y values are at top (for pace: faster = top)
    isPaceElevation: Boolean = false,  // When true, applies pace-specific primary scaling
    isCadenceElevation: Boolean = false,  // When true, applies cadence-specific primary scaling
    modifier: Modifier = Modifier,
    height: Dp = 250.dp
) {
    val isFullscreen = LocalFullscreenChart.current
    val n = primaryY.size.coerceAtMost(secondaryY.size)
    if (n < 2) {
        Text("Not enough data to chart.", style = AppTextStyles.caption, color = Colors.textMuted)
        return
    }

    val animProgress by animateFloatAsState(
        targetValue = n.toFloat(),
        animationSpec = tween(durationMillis = 900, easing = FastOutSlowInEasing),
        label = "dualChartProgress"
    )
    val reveal = (animProgress / n.toFloat()).coerceIn(0f, 1f)

    val bgBrush = Brush.verticalGradient(
        colors = listOf(
            primaryColor.copy(alpha = 0.08f),
            Colors.backgroundRoot.copy(alpha = 0.0f)
        )
    )

    Box(
        modifier = modifier
            .fillMaxWidth()
            .then(if (isFullscreen) Modifier.fillMaxHeight() else Modifier.height(height))
            .clip(RoundedCornerShape(16.dp))
            .background(bgBrush)
            .border(1.dp, Colors.border.copy(alpha = 0.45f), RoundedCornerShape(16.dp))
            .padding(12.dp)
    ) {
        androidx.compose.foundation.Canvas(modifier = Modifier.fillMaxSize()) {
            if (n < 2) return@Canvas

            // Compute primary Y axis bounds (left axis)
            val priActualMin = primaryY.take(n).minOrNull() ?: 0.0
            val priActualMax = primaryY.take(n).maxOrNull() ?: 0.0
            
            val (priMin, priMax) = if (isPaceElevation) {
                // Pace: +10% to fastest (min), +50% to slowest (max)
                Pair(priActualMin * 0.90, priActualMax * 1.50)
            } else if (isCadenceElevation) {
                // Cadence: special handling for narrow ranges
                val priRange = (priActualMax - priActualMin).coerceAtLeast(1.0)
                if (priRange < 20.0) {
                    // Too narrow range: extend to at least 20 spm variance
                    val center = (priActualMin + priActualMax) / 2
                    Pair((center - 10.0).coerceAtLeast(0.0), center + 10.0)
                } else {
                    // Normal case: 15% padding on both sides
                    val buf = priRange * 0.15
                    Pair(priActualMin - buf, priActualMax + buf)
                }
            } else {
                // Default: 15% padding on both sides
                val priRange = (priActualMax - priActualMin).coerceAtLeast(1.0)
                val buf = priRange * 0.15
                Pair(priActualMin - buf, priActualMax + buf)
            }

            val priRange = (priMax - priMin).takeIf { it > 1e-9 } ?: 1.0

            // Compute secondary Y axis bounds (right axis, always elevation)
            val secActualMin = secondaryY.take(n).minOrNull() ?: 0.0
            val secActualMax = secondaryY.take(n).maxOrNull() ?: 0.0
            
            val (secMin, secMax) = run {
                // Garmin-style: zoom in on actual elevation range with nice tick rounding
                val secRange = (secActualMax - secActualMin).coerceAtLeast(1.0)
                val tickInterval = when {
                    secRange <= 10.0  -> 2.0
                    secRange <= 50.0  -> 5.0
                    secRange <= 100.0 -> 10.0
                    secRange <= 300.0 -> 20.0
                    secRange <= 600.0 -> 50.0
                    else              -> 100.0
                }
                val topExtraTicks = when {
                    secRange <= 50.0  -> 3
                    secRange <= 150.0 -> 2
                    else              -> 1
                }
                val minBound = (floor(secActualMin / tickInterval) * tickInterval).coerceAtLeast(0.0)
                val maxBound = ceil(secActualMax / tickInterval) * tickInterval + topExtraTicks * tickInterval
                Pair(minBound, maxBound)
            }

            val secRange = (secMax - secMin).takeIf { it > 1e-9 } ?: 1.0

            val leftPadPx = 50.dp.toPx()
            val rightPadPx = 50.dp.toPx()
            // Reserve independent vertical bands for the Compose legend and the
            // x ticks/title. This prevents the duplicate text collisions shown
            // in the comparison cards.
            val bottomPadPx = 44.dp.toPx()
            val topPadPx = 28.dp.toPx()

            val w = size.width
            val h = size.height
            val plotW = (w - leftPadPx - rightPadPx).coerceAtLeast(1f)
            val plotH = (h - topPadPx - bottomPadPx).coerceAtLeast(1f)

            fun xFor(i: Int): Float = leftPadPx + (i.toFloat() / (n - 1).toFloat()) * plotW
            fun priYFor(v: Double): Float {
                val t = ((v - priMin) / priRange).toFloat()
                // When inverted: lower values (faster pace) at top, higher values (slower) at bottom
                return if (invertPrimary) topPadPx + t * plotH
                else topPadPx + (1f - t) * plotH
            }
            fun secYFor(v: Double): Float {
                val t = ((v - secMin) / secRange).toFloat()
                return topPadPx + (1f - t) * plotH
            }

            // --- Left Y axis gridlines + labels (primary) ---
            val ticks = 3
            for (i in 0..ticks) {
                val t = i / ticks.toFloat()
                val y = topPadPx + t * plotH
                drawLine(
                    color = Colors.border.copy(alpha = 0.18f),
                    start = Offset(leftPadPx, y),
                    end = Offset(leftPadPx + plotW, y),
                    strokeWidth = 1.dp.toPx(),
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(8f, 8f), 0f)
                )
                // When inverted: top = priMin (fast), bottom = priMax (slow)
                val value = if (invertPrimary) priMin + (t.toDouble() * priRange)
                            else priMax - (t.toDouble() * priRange)
                drawContext.canvas.nativeCanvas.apply {
                    val p = android.graphics.Paint().apply {
                        isAntiAlias = true
                        color = primaryColor.copy(alpha = 0.85f).toArgb()
                        textSize = 10.sp.toPx()
                        textAlign = android.graphics.Paint.Align.RIGHT
                    }
                    drawText(primaryFormatter(value), leftPadPx - 6.dp.toPx(), y + 4.dp.toPx(), p)
                }
            }

            // --- Right Y axis labels (secondary) ---
            for (i in 0..ticks) {
                val t = i / ticks.toFloat()
                val y = topPadPx + t * plotH
                val value = secMax - (t.toDouble() * secRange)
                drawContext.canvas.nativeCanvas.apply {
                    val p = android.graphics.Paint().apply {
                        isAntiAlias = true
                        color = secondaryColor.copy(alpha = 0.85f).toArgb()
                        textSize = 10.sp.toPx()
                        textAlign = android.graphics.Paint.Align.LEFT
                    }
                    drawText(secondaryFormatter(value), leftPadPx + plotW + 6.dp.toPx(), y + 4.dp.toPx(), p)
                }
            }

            val lastIdx = ((n - 1) * reveal).roundToInt().coerceIn(1, n - 1)

            // --- Secondary (elevation): filled area ---
            val secPoints = ArrayList<Offset>(lastIdx + 1)
            for (i in 0..lastIdx) {
                secPoints.add(Offset(xFor(i), secYFor(secondaryY[i])))
            }

            val secPath = buildSmoothPath(secPoints)

            if (fillSecondary) {
                val fillPath = Path().apply {
                    addPath(secPath)
                    lineTo(secPoints.last().x, topPadPx + plotH)
                    lineTo(secPoints.first().x, topPadPx + plotH)
                    close()
                }
                drawPath(
                    path = fillPath,
                    brush = Brush.verticalGradient(
                        colors = listOf(
                            secondaryColor.copy(alpha = 0.22f),
                            secondaryColor.copy(alpha = 0.04f),
                            Color.Transparent
                        ),
                        startY = topPadPx,
                        endY = topPadPx + plotH
                    )
                )
            }

            // Secondary line (thin, behind primary) — 50% thinner to show subtle elevation changes
            drawPath(
                path = secPath,
                color = secondaryColor.copy(alpha = 0.55f),
                style = Stroke(width = 0.75.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
            )

            // --- Primary line (pace / cadence): bold line on top ---
            val priPoints = ArrayList<Offset>(lastIdx + 1)
            for (i in 0..lastIdx) {
                priPoints.add(Offset(xFor(i), priYFor(primaryY[i])))
            }

            val priPath = buildSmoothPath(priPoints)
            drawPath(
                path = priPath,
                color = primaryColor,
                style = Stroke(width = 2.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
            )

            // End dots
            val priEnd = priPoints.last()
            drawCircle(color = primaryColor, radius = 4.dp.toPx(), center = priEnd)
            drawCircle(color = Colors.backgroundRoot, radius = 2.dp.toPx(), center = priEnd)

            // --- x labels (evenly spaced across chart) ---
            val numXLabels = if (n > 10) 5 else 3
            val xLabelIndices = (0 until numXLabels).map { tick ->
                ((tick.toFloat() / (numXLabels - 1).toFloat()) * (n - 1)).roundToInt().coerceIn(0, n - 1)
            }.distinct()
            xLabelIndices.forEach { idx ->
                val label = labels.getOrNull(idx) ?: idx.toString()
                val x = xFor(idx)
                drawContext.canvas.nativeCanvas.apply {
                    val p = android.graphics.Paint().apply {
                        isAntiAlias = true
                        color = Colors.textMuted.copy(alpha = 0.9f).toArgb()
                        textSize = 10.sp.toPx()
                        textAlign = android.graphics.Paint.Align.CENTER
                    }
                    drawText(label, x, topPadPx + plotH + 14.dp.toPx(), p)
                }
            }

            // x-axis title uses a dedicated baseline below the tick labels.
            drawContext.canvas.nativeCanvas.apply {
                val pX = android.graphics.Paint().apply {
                    isAntiAlias = true
                    color = Colors.textMuted.copy(alpha = 0.85f).toArgb()
                    textSize = 10.sp.toPx()
                    textAlign = android.graphics.Paint.Align.RIGHT
                }
                drawText(xTitle, leftPadPx + plotW, topPadPx + plotH + 34.dp.toPx(), pX)
            }
        }

        // Legend row
        Row(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .padding(top = 2.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .background(primaryColor, CircleShape)
                )
                Spacer(modifier = Modifier.width(4.dp))
                Text(primaryLabel, style = AppTextStyles.caption.copy(fontSize = 10.sp), color = primaryColor)
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .background(secondaryColor, CircleShape)
                )
                Spacer(modifier = Modifier.width(4.dp))
                Text(secondaryLabel, style = AppTextStyles.caption.copy(fontSize = 10.sp), color = secondaryColor)
            }
        }
    }
}

private fun parsePaceToSeconds(pace: String): Int {
    // Parse "M:SS" or "M:SS/km" to total seconds
    val cleaned = pace.replace("/km", "").trim()
    val parts = cleaned.split(":")
    if (parts.size == 2) {
        val min = parts[0].toIntOrNull() ?: return 0
        val sec = parts[1].toIntOrNull() ?: return 0
        return min * 60 + sec
    }
    // Handle raw seconds (e.g., "442" from legacy/unformatted server data)
    return cleaned.toIntOrNull() ?: 0
}

/* --------------------------------- dp/sp helpers -------------------------------- */

@Composable
private fun Dp.toPx(): Float {
    val density = LocalDensity.current
    return with(density) { this@toPx.toPx() }
}

/* NOTE:
 * - formatPaceSeconds(...) and getBestPace(...) are assumed to be your existing helpers.
 * - Colors / Spacing / AppTextStyles are assumed to be your existing theme objects.
 */


/* ------------------------------ KM SPLITS CARD ----------------------------- */

@Composable
private fun KmSplitsCardFlagship(kmSplits: List<KmSplit>) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
        Text(
            text = "Km Splits",
            style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
            color = Colors.textPrimary
        )

        Card(
            colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier.fillMaxWidth(),
            border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
        ) {
            Column {
                kmSplits.forEachIndexed { index, split ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 14.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "Km ${index + 1}",
                            style = AppTextStyles.body,
                            color = Colors.textPrimary
                        )
                        Text(
                            text = formatKmSplitPace(split.pace),
                            style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                            color = Colors.primary
                        )
                    }
                    if (index < kmSplits.lastIndex) {
                        HorizontalDivider(color = Colors.border, thickness = 1.dp)
                    }
                }
            }
        }
    }
}

/* ---------------------------- HR ZONES (BASIC) ----------------------------- */

@Composable
private fun HeartRateZonesCardFlagship(heartRateData: List<Int>?) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
        Text(
            text = "Heart Rate Zones",
            style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
            color = Colors.textPrimary
        )

        Card(
            colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier.fillMaxWidth(),
            border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {

                val hr = heartRateData?.filter { it > 0 }.orEmpty()
                if (hr.isEmpty()) {
                    Text("No heart rate data recorded.", style = AppTextStyles.body, color = Colors.textSecondary)
                    return@Column
                }

                val maxHr = (hr.maxOrNull() ?: 185).coerceAtLeast(185)
                val z2 = HeartRateZones.ZONE_BOUNDS[1] * maxHr
                val z3 = HeartRateZones.ZONE_BOUNDS[2] * maxHr
                val z4 = HeartRateZones.ZONE_BOUNDS[3] * maxHr
                val z5 = HeartRateZones.ZONE_BOUNDS[4] * maxHr

                fun pct(range: IntRange): Int {
                    val count = hr.count { it in range }
                    return ((count / hr.size.toDouble()) * 100).toInt()
                }

                val zones = listOf(
                    Triple("Zone 5", "Hard", (z5.toInt()..maxHr)),
                    Triple("Zone 4", "Threshold", (z4.toInt()..(z5.toInt() - 1))),
                    Triple("Zone 3", "Steady", (z3.toInt()..(z4.toInt() - 1))),
                    Triple("Zone 2", "Easy", (z2.toInt()..(z3.toInt() - 1))),
                    Triple("Zone 1", "Recovery", (0..(z2.toInt() - 1))),
                )

                zones.forEach { (name, label, range) ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text("$label · $name", style = AppTextStyles.body, color = Colors.textSecondary)
                        Text("${pct(range)}%", style = AppTextStyles.body, color = Colors.textSecondary)
                    }
                }
            }
        }
    }
}

/* ---------------------- PACE CONSISTENCY SCORE CARD ---------------------- */

@Composable
private fun PaceConsistencyCard(run: RunSession) {
    if (run.kmSplits.size < 2) return

    val (score, label, color, description) = remember(run.kmSplits) {
        calculatePaceConsistency(run.kmSplits)
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text(
                        "Pace Consistency",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                        color = Colors.textPrimary
                    )
                    Text(
                        "How evenly you paced your run",
                        style = AppTextStyles.caption,
                        color = Colors.textSecondary
                    )
                }
                // Score badge
                Box(
                    modifier = Modifier
                        .size(52.dp)
                        .background(color.copy(alpha = 0.15f), CircleShape)
                        .border(2.dp, color.copy(alpha = 0.5f), CircleShape),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        "$score",
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold),
                        color = color
                    )
                }
            }

            // Rating pill
            Box(
                modifier = Modifier
                    .background(color.copy(alpha = 0.12f), RoundedCornerShape(999.dp))
                    .border(1.dp, color.copy(alpha = 0.3f), RoundedCornerShape(999.dp))
                    .padding(horizontal = 12.dp, vertical = 4.dp)
            ) {
                Text(label, style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = color)
            }

            Text(
                description,
                style = AppTextStyles.body,
                color = Colors.textSecondary
            )

            // Pace range indicator
            val paces = run.kmSplits.map { parsePaceToSeconds(it.pace) }.filter { it > 0 }
            if (paces.size >= 2) {
                val fastest = paces.min()
                val slowest = paces.max()
                val range = slowest - fastest
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column {
                        Text("Fastest", style = AppTextStyles.caption, color = Colors.textMuted)
                        Text(
                            formatPaceSeconds(fastest.toLong()),
                            style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                            color = Color(0xFF4CAF50)
                        )
                    }
                    Column {
                        Text("Slowest", style = AppTextStyles.caption, color = Colors.textMuted)
                        Text(
                            formatPaceSeconds(slowest.toLong()),
                            style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                            color = Colors.error
                        )
                    }
                    Column {
                        Text("Range", style = AppTextStyles.caption, color = Colors.textMuted)
                        Text(
                            "${range}s",
                            style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                            color = Colors.textPrimary
                        )
                    }
                }
            }
        }
    }
}

private data class PaceConsistencyResult(
    val score: Int,
    val label: String,
    val color: Color,
    val description: String
)

private fun calculatePaceConsistency(splits: List<KmSplit>): PaceConsistencyResult {
    val paces = splits.map { parsePaceToSeconds(it.pace).toDouble() }.filter { it > 0 }
    if (paces.size < 2) return PaceConsistencyResult(0, "N/A", Color.Gray, "Not enough data")

    val mean = paces.average()
    val variance = paces.map { (it - mean).pow(2) }.average()
    val stdDev = sqrt(variance)
    val cv = (stdDev / mean) * 100.0 // coefficient of variation as percentage

    // Score: 100 = perfect, 0 = all over the place
    // CV < 2% = excellent (95-100), CV 2-5% = good (80-95), CV 5-10% = average (60-80), CV > 10% = poor
    val score = (100 - cv * 5).coerceIn(0.0, 100.0).roundToInt()

    return when {
        score >= 90 -> PaceConsistencyResult(score, "Metronome", Color(0xFF4CAF50), "Exceptional pacing! You held a remarkably even effort throughout the run. Elite-level consistency.")
        score >= 75 -> PaceConsistencyResult(score, "Well Paced", Color(0xFF8BC34A), "Strong pacing strategy. Your splits are tight with minimal variation — this shows discipline.")
        score >= 60 -> PaceConsistencyResult(score, "Moderate", Color(0xFFFFC107), "Some variation between splits. Consider starting a touch slower to maintain even effort in the second half.")
        score >= 40 -> PaceConsistencyResult(score, "Variable", Color(0xFFFF9800), "Noticeable pace changes between kilometers. This could indicate terrain, fatigue, or inconsistent effort.")
        else -> PaceConsistencyResult(score, "Erratic", Colors.error, "Large pace swings detected. Focus on running by feel or use pace alerts to stay within your target zone.")
    }
}

/* ----------------------- SPLIT ANALYSIS CARD ----------------------- */

@Composable
private fun SplitAnalysisCard(run: RunSession) {
    if (run.kmSplits.size < 2) return

    val (splitType, firstHalfAvg, secondHalfAvg, differencePercent) = remember(run.kmSplits) {
        analyzeSplits(run.kmSplits)
    }

    val (color, icon, description) = when (splitType) {
        "NEGATIVE" -> Triple(
            Color(0xFF4CAF50),
            "🚀",
            "Negative split — you got faster as the run progressed! This is the gold standard for racing strategy."
        )
        "POSITIVE" -> Triple(
            Color(0xFFFF9800),
            "📉",
            "Positive split — you slowed as the run progressed. Consider starting 5-10s/km slower to have more energy for the finish."
        )
        else -> Triple(
            Colors.primary,
            "⚖️",
            "Even split — nearly identical first and second half. Excellent pacing discipline!"
        )
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, color.copy(alpha = 0.4f))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(icon, style = AppTextStyles.h3)
                Spacer(modifier = Modifier.width(8.dp))
                Column {
                    Text(
                        "$splitType Split",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                        color = Colors.textPrimary
                    )
                    Text(
                        "${abs(differencePercent).roundToInt()}% difference",
                        style = AppTextStyles.caption,
                        color = color
                    )
                }
            }

            // Half comparison
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceEvenly
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("1st Half", style = AppTextStyles.caption, color = Colors.textMuted)
                    Text(
                        formatPaceSeconds(firstHalfAvg.toLong()),
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                        color = if (splitType == "NEGATIVE") Colors.textSecondary else color
                    )
                    Text("/km avg", style = AppTextStyles.caption, color = Colors.textMuted)
                }
                // Arrow
                Text(
                    if (splitType == "NEGATIVE") "→ ⚡" else if (splitType == "POSITIVE") "→ 🐢" else "→ =",
                    style = AppTextStyles.h4,
                    modifier = Modifier.padding(top = 12.dp)
                )
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("2nd Half", style = AppTextStyles.caption, color = Colors.textMuted)
                    Text(
                        formatPaceSeconds(secondHalfAvg.toLong()),
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                        color = if (splitType == "NEGATIVE") color else Colors.textSecondary
                    )
                    Text("/km avg", style = AppTextStyles.caption, color = Colors.textMuted)
                }
            }

            Text(
                description,
                style = AppTextStyles.small,
                color = Colors.textSecondary
            )
        }
    }
}

private data class SplitAnalysis(
    val type: String, // "NEGATIVE", "POSITIVE", "EVEN"
    val firstHalfAvg: Double,
    val secondHalfAvg: Double,
    val differencePercent: Double
)

private fun analyzeSplits(splits: List<KmSplit>): SplitAnalysis {
    val paces = splits.map { parsePaceToSeconds(it.pace).toDouble() }.filter { it > 0 }
    if (paces.size < 2) return SplitAnalysis("EVEN", 0.0, 0.0, 0.0)

    val mid = paces.size / 2
    val firstHalf = paces.subList(0, mid).average()
    val secondHalf = paces.subList(mid, paces.size).average()
    val diff = ((secondHalf - firstHalf) / firstHalf) * 100

    val type = when {
        diff < -2.0 -> "NEGATIVE"
        diff > 2.0 -> "POSITIVE"
        else -> "EVEN"
    }

    return SplitAnalysis(type, firstHalf, secondHalf, diff)
}

/* ---------------------- KM SPLITS VISUAL BAR CHART ---------------------- */

@Composable
private fun KmSplitsVisualChart(kmSplits: List<KmSplit>) {
    // Keep all splits including the last one — don't filter by pace validity
    // so a 5km run always shows 5 bars. Use 0 as fallback for missing pace.
    val splitData = remember(kmSplits) {
        kmSplits.mapIndexed { idx, split ->
            val paceSeconds = parsePaceToSeconds(split.pace).toDouble()
            Pair(split, paceSeconds)
        }
    }
    if (splitData.size < 2) return

    val validPaces = splitData.map { it.second }.filter { it > 0 }
    if (validPaces.isEmpty()) return

    // Average pace — use this as the baseline for coloring, not fastest vs slowest.
    // This way consistent km splits all look green/neutral rather than orange.
    val avgPace = validPaces.average()
    val minPace = validPaces.min()
    val maxPace = validPaces.max()
    val fastestIdx = splitData.indexOfFirst { it.second == minPace }
    val slowestIdx = splitData.indexOfFirst { it.second == maxPace }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                "Km Split Breakdown",
                style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                color = Colors.textPrimary
            )

            splitData.forEachIndexed { idx, (split, pace) ->
                // Bar length: slower pace = longer bar (more time = longer distance on chart).
                // Use avg ± range as axis so consistent pacing gives similar-length bars.
                val axisMin = avgPace * 0.85   // fastest (15% quicker) = shortest bar
                val axisMax = avgPace * 1.25   // slowest (25% slower) = longest bar
                val barFraction = if (pace > 0) {
                    val norm = ((pace - axisMin) / (axisMax - axisMin)).coerceIn(0.0, 1.0)
                    norm.toFloat().coerceIn(0.15f, 1f)
                } else 0.15f

                // Color relative to average: within ±5% = green, 5-12% slow = yellow,
                // 12-20% slow = orange, >20% slower = red. Fastest km = always green.
                val deviationFromAvg = if (avgPace > 0 && pace > 0) (pace - avgPace) / avgPace else 0.0
                val barColor = when {
                    idx == fastestIdx -> Color(0xFF4CAF50)
                    idx == slowestIdx && deviationFromAvg > 0.12 -> Colors.error
                    deviationFromAvg <= 0.05 -> Color(0xFF4CAF50)        // within 5% of avg = green
                    deviationFromAvg <= 0.12 -> Color(0xFFFFC107)        // 5–12% slower = yellow
                    deviationFromAvg <= 0.20 -> Color(0xFFFF9800)        // 12–20% slower = orange
                    else -> Colors.error                                  // >20% slower = red
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        "Km ${idx + 1}",
                        style = AppTextStyles.caption.copy(fontWeight = FontWeight.SemiBold),
                        color = Colors.textMuted,
                        modifier = Modifier.width(42.dp)
                    )

                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(20.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .background(Colors.backgroundTertiary.copy(alpha = 0.3f))
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxHeight()
                                .fillMaxWidth(barFraction)
                                .clip(RoundedCornerShape(6.dp))
                                .background(barColor)
                        )
                    }

                    Spacer(modifier = Modifier.width(8.dp))

                    Text(
                        if (pace > 0) split.pace else "—",
                        style = AppTextStyles.caption.copy(
                            fontWeight = if (idx == fastestIdx || idx == slowestIdx) FontWeight.ExtraBold else FontWeight.Medium
                        ),
                        color = when {
                            idx == fastestIdx -> Color(0xFF4CAF50)
                            idx == slowestIdx && deviationFromAvg > 0.12 -> Colors.error
                            else -> Colors.textPrimary
                        },
                        modifier = Modifier.width(48.dp),
                        textAlign = TextAlign.End
                    )
                }
            }

            // Legend — explain what the colors mean
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(modifier = Modifier.size(8.dp).background(Color(0xFF4CAF50), CircleShape))
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("On pace", style = AppTextStyles.caption, color = Colors.textMuted)
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(modifier = Modifier.size(8.dp).background(Color(0xFFFFC107), CircleShape))
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("Slightly slower", style = AppTextStyles.caption, color = Colors.textMuted)
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(modifier = Modifier.size(8.dp).background(Colors.error, CircleShape))
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("Notably slow", style = AppTextStyles.caption, color = Colors.textMuted)
                }
            }
        }
    }
}

/* ----------------------- EFFORT SCORE / TRAINING LOAD ---------------------- */

@Composable
private fun EffortScoreCard(run: RunSession, userAge: Int? = null) {
    val (effortScore, label, color, breakdown) = remember(run, userAge) {
        calculateEffortScore(run, userAge)
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text(
                        "Effort Score",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                        color = Colors.textPrimary
                    )
                    Text(
                        "Training load estimate",
                        style = AppTextStyles.caption,
                        color = Colors.textSecondary
                    )
                }

                // Circular gauge
                Box(
                    modifier = Modifier.size(72.dp),
                    contentAlignment = Alignment.Center
                ) {
                    androidx.compose.foundation.Canvas(modifier = Modifier.fillMaxSize()) {
                        val strokeWidth = 8.dp.toPx()
                        val radius = (size.minDimension - strokeWidth) / 2

                        // Background arc
                        drawArc(
                            color = color.copy(alpha = 0.15f),
                            startAngle = 135f,
                            sweepAngle = 270f,
                            useCenter = false,
                            style = Stroke(width = strokeWidth, cap = androidx.compose.ui.graphics.StrokeCap.Round),
                            topLeft = Offset(strokeWidth / 2, strokeWidth / 2),
                            size = androidx.compose.ui.geometry.Size(radius * 2, radius * 2)
                        )

                        // Filled arc
                        val sweep = (effortScore / 100f) * 270f
                        drawArc(
                            color = color,
                            startAngle = 135f,
                            sweepAngle = sweep,
                            useCenter = false,
                            style = Stroke(width = strokeWidth, cap = androidx.compose.ui.graphics.StrokeCap.Round),
                            topLeft = Offset(strokeWidth / 2, strokeWidth / 2),
                            size = androidx.compose.ui.geometry.Size(radius * 2, radius * 2)
                        )
                    }
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(
                            "$effortScore",
                            style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold),
                            color = color
                        )
                        Text(
                            "/100",
                            style = AppTextStyles.caption.copy(fontSize = 9.sp),
                            color = Colors.textMuted
                        )
                    }
                }
            }

            // Label pill
            Box(
                modifier = Modifier
                    .background(color.copy(alpha = 0.12f), RoundedCornerShape(999.dp))
                    .border(1.dp, color.copy(alpha = 0.3f), RoundedCornerShape(999.dp))
                    .padding(horizontal = 12.dp, vertical = 4.dp)
            ) {
                Text(label, style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = color)
            }

            // Breakdown factors
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                breakdown.forEach { (factor, value) ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(factor, style = AppTextStyles.caption, color = Colors.textMuted)
                        Text(value, style = AppTextStyles.caption.copy(fontWeight = FontWeight.SemiBold), color = Colors.textPrimary)
                    }
                }
            }
        }
    }
}

private data class EffortResult(
    val score: Int,
    val label: String,
    val color: Color,
    val breakdown: List<Pair<String, String>>
)

private fun calculateEffortScore(run: RunSession, userAge: Int? = null): EffortResult {
    // The server's score (relative to this runner, counts reps and climbs) wins; the formula
    // below is only for servers that don't send one.
    run.effortScore?.let { e ->
        val color = when {
            e.score >= 80 -> Colors.error
            e.score >= 60 -> Color(0xFFFF9800)
            e.score >= 40 -> Color(0xFFFFC107)
            e.score >= 20 -> Color(0xFF8BC34A)
            else -> Color(0xFF4CAF50)
        }
        return EffortResult(e.score.coerceIn(0, 100), e.label, color, e.factors.filter { it.size >= 2 }.map { it[0] to it[1] })
    }
    // Multi-factor effort score:
    // 1. Duration factor (longer = harder)
    // 2. Pace factor (faster = harder)
    // 3. Elevation factor (more gain = harder)
    // 4. Heart rate factor (higher avg HR = harder)

    val durationMin = run.duration / 60000.0
    val distanceKm = run.distance / 1000.0
    val factors = mutableListOf<Pair<String, String>>()

    // Duration: 0-20 pts (30 min = 10, 60 min = 18, 90 min = 20)
    val durationScore = (durationMin / 90.0 * 20.0).coerceIn(0.0, 20.0)
    factors.add("Duration" to "${durationMin.roundToInt()} min")

    // Distance: 0-20 pts
    val distanceScore = (distanceKm / 20.0 * 20.0).coerceIn(0.0, 20.0)
    factors.add("Distance" to String.format("%.1f km", distanceKm))

    // Pace intensity: 0-25 pts (based on pace relative to typical recreational ranges)
    val paceSecPerKm = if (distanceKm > 0 && durationMin > 0) {
        (durationMin * 60.0) / distanceKm
    } else 600.0
    // 3:00/km = elite = 25 pts, 7:00/km = easy jog = 5 pts
    val paceScore = ((420.0 - paceSecPerKm) / (420.0 - 180.0) * 25.0).coerceIn(0.0, 25.0)
    val paceMin = (paceSecPerKm / 60).toInt()
    val paceSec = (paceSecPerKm % 60).roundToInt()
    factors.add("Pace Intensity" to "$paceMin:${paceSec.toString().padStart(2, '0')}/km")

    // Elevation: 0-15 pts — scored on the ascent, but DISPLAYED as the altitude range, which is
    // the elevation figure the rest of the summary shows (see the "Elevation" stat tile).
    val elevScore = (run.totalElevationGain / 500.0 * 15.0).coerceIn(0.0, 15.0)
    val elevRangeForFactor = run.maxElevation?.let { max -> run.minElevation?.let { min -> (max - min).coerceAtLeast(0.0) } }
    val elevFactorValue = elevRangeForFactor?.roundToInt()?.takeIf { it > 0 } ?: run.totalElevationGain.roundToInt().takeIf { it > 0 }
    if (elevFactorValue != null) {
        factors.add("Elevation" to "$elevFactorValue m")
    }

    // Heart Rate: 0-20 pts (if available)
    // Uses Tanaka max HR (same formula as RunningMetricsConfig + server heart-rate-zones.ts)
    val hrScore = if (run.heartRate > 0) {
        val maxHr = tanakaMaxHr(userAge).toDouble()
        val hrPercent = (run.heartRate.toDouble() / maxHr) * 100.0
        ((hrPercent - 50) / 50.0 * 20.0).coerceIn(0.0, 20.0)
    } else {
        10.0 // neutral if no HR data
    }
    if (run.heartRate > 0) {
        factors.add("Avg Heart Rate" to "${run.heartRate} bpm")
    }

    val total = (durationScore + distanceScore + paceScore + elevScore + hrScore).roundToInt().coerceIn(0, 100)

    val (label, color) = when {
        total >= 80 -> "Maximum Effort" to Colors.error
        total >= 60 -> "Hard" to Color(0xFFFF9800)
        total >= 40 -> "Moderate" to Color(0xFFFFC107)
        total >= 20 -> "Easy" to Color(0xFF8BC34A)
        else -> "Recovery" to Color(0xFF4CAF50)
    }

    return EffortResult(total, label, color, factors)
}

/* --------------------- HEART RATE ZONES (VISUAL BARS) --------------------- */

/**
 * A compact stats grid showing the key scalar Running Dynamics averages from the Garmin watch.
 * Displayed in the "Running Dynamics" section header below the Charts tab.
 */
@Composable
private fun RunningDynamicsStatsRow(run: RunSession) {
    data class DynStat(val label: String, val value: String, val ideal: String, val color: Color)

    val stats = buildList {
        run.avgGroundContactTime?.let { gct ->
            val color = when {
                gct < 200f -> Colors.success
                gct < 270f -> Colors.success
                gct < 300f -> Color(0xFFF97316)
                else        -> Colors.error
            }
            add(DynStat("Ground Contact", "${gct.roundToInt()} ms", "Ideal: 200–270 ms", color))
        }
        run.avgVerticalOscillation?.let { vo ->
            val color = when {
                vo in 6f..8f -> Colors.success
                vo < 6f || vo <= 10f -> Color(0xFFF97316)
                else -> Colors.error
            }
            add(DynStat("Vertical Osc.", "${String.format(java.util.Locale.US, "%.1f", vo)} cm", "Ideal: 6–8 cm", color))
        }
        run.avgGroundContactBalance?.let { bal ->
            val deviation = kotlin.math.abs(bal - 50f)
            val color = when {
                deviation <= 1f -> Colors.success
                deviation <= 3f -> Color(0xFFF97316)
                else -> Colors.error
            }
            add(DynStat("L/R Balance", "${String.format(java.util.Locale.US, "%.1f", bal)}%", "Ideal: ~50%", color))
        }
        run.avgVerticalRatio?.let { vr ->
            val color = when {
                vr <= 8f -> Colors.success
                vr <= 10f -> Color(0xFFF97316)
                else -> Colors.error
            }
            add(DynStat("Vertical Ratio", "${String.format(java.util.Locale.US, "%.1f", vr)}%", "Ideal: ≤ 8%", color))
        }
        run.avgStrideLength?.let { sl ->
            add(DynStat("Stride Length", "${String.format(java.util.Locale.US, "%.2f", sl)} m", "", Colors.primary))
        }
        run.aerobicTrainingEffect?.let { te ->
            val color = when {
                te >= 3.0f -> Colors.success
                te >= 1.0f -> Color(0xFFF97316)
                else -> Colors.textSecondary
            }
            add(DynStat("Aerobic TE", String.format(java.util.Locale.US, "%.1f", te), "0–5 scale", color))
        }
        run.recoveryTimeMinutes?.let { rt ->
            val hours = rt / 60
            val mins = rt % 60
            val label = if (hours > 0) "${hours}h ${mins}m" else "${mins}m"
            add(DynStat("Recovery Time", label, "Until fully recovered", Colors.primary))
        }
        run.vo2MaxEstimate?.let { vo2 ->
            add(DynStat("VO₂ Max Est.", String.format(java.util.Locale.US, "%.0f", vo2), "ml/kg/min", Colors.primary))
        }
        run.avgRunningPower?.let { pwr ->
            add(DynStat("Avg Power", "$pwr W", "Running power", Color(0xFFEAB308)))
        }
        run.avgRespirationRate?.let { rr ->
            add(DynStat("Respiration", "${String.format(java.util.Locale.US, "%.0f", rr)} br/min", "Breaths per minute", Color(0xFF8B5CF6)))
        }
    }

    if (stats.isEmpty()) return

    Column(verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
        // 2-column grid of stat tiles
        stats.chunked(2).forEach { row ->
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm)
            ) {
                row.forEach { stat ->
                    Card(
                        modifier = Modifier.weight(1f),
                        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Text(
                                text = stat.label,
                                style = AppTextStyles.caption.copy(fontSize = 11.sp),
                                color = Colors.textSecondary
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = stat.value,
                                style = AppTextStyles.body.copy(
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 18.sp
                                ),
                                color = stat.color
                            )
                            if (stat.ideal.isNotEmpty()) {
                                Text(
                                    text = stat.ideal,
                                    style = AppTextStyles.caption.copy(fontSize = 10.sp),
                                    color = Colors.textSecondary.copy(alpha = 0.7f)
                                )
                            }
                        }
                    }
                }
                // If only one item in the last row, add an invisible spacer to keep grid aligned
                if (row.size == 1) Spacer(modifier = Modifier.weight(1f))
            }
        }
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// HR VS PACE SCATTER CHART
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Paired data point for the HR-vs-Pace scatter chart.
 * @param paceSecPerKm  pace in seconds per km (e.g. 442 for 7:22/km)
 * @param hrBpm         heart rate sample at the same time index
 * @param zone          HR zone 1-5 computed from maxHR
 */
private data class HRPacePoint(
    val paceSecPerKm: Double,
    val hrBpm: Int,
    val zone: Int
)

/** Zone colour palette — matches HeartRateZonesVisualCard */
private val ZONE_COLORS = listOf(
    Color(0xFF42A5F5),  // Z1 Recovery    – blue
    Color(0xFF4CAF50),  // Z2 Endurance   – green
    Color(0xFFFFC107),  // Z3 Tempo       – amber
    Color(0xFFFF9800),  // Z4 VO2Max      – orange
    Color(0xFFE53935),  // Z5 Maximum     – red
)

/**
 * Build paired (pace, HR) points from GPS route data.
 * Applies a sliding-window smooth to reduce GPS/sensor noise before pairing.
 * Returns an empty list if insufficient data exists (no HR sensor, no GPS, etc.).
 */
private fun buildHRPaceData(
    routePoints: List<LocationPoint>,
    maxHr: Int
): List<HRPacePoint> {
    // Filter to points with valid HR and speed
    val valid = routePoints.filter {
        (it.heartRate ?: 0) > 40 && (it.speed ?: 0f) > 0.3f  // >0.3 m/s (~1 km/h) avoids stops
    }
    if (valid.size < 10) return emptyList()

    // Sliding window average (window = ~15 points, ~15 sec at 1 Hz)
    val window = 15.coerceAtMost(valid.size / 3).coerceAtLeast(1)
    fun smoothed(index: Int): Pair<Double, Int> {
        val from = (index - window / 2).coerceAtLeast(0)
        val to   = (index + window / 2 + 1).coerceAtMost(valid.size)
        val slice = valid.subList(from, to)
        val avgSpeed = slice.map { (it.speed ?: 0f).toDouble() }.average()
        val avgHr    = slice.map { (it.heartRate ?: 0).toDouble() }.average()
        val pace = if (avgSpeed > 0) 1000.0 / avgSpeed else 0.0
        return pace to avgHr.roundToInt()
    }

    val zThresholds = listOf(HeartRateZones.ZONE_BOUNDS[0], HeartRateZones.ZONE_BOUNDS[1], HeartRateZones.ZONE_BOUNDS[2], HeartRateZones.ZONE_BOUNDS[3], HeartRateZones.ZONE_BOUNDS[4], 1.0).map { (it * maxHr).toInt() }

    fun hrZone(hr: Int): Int = when {
        hr < zThresholds[1] -> 1
        hr < zThresholds[2] -> 2
        hr < zThresholds[3] -> 3
        hr < zThresholds[4] -> 4
        else -> 5
    }

    // Sample every 5th smoothed point so the chart doesn't have thousands of dots
    val step = (valid.size / 80).coerceAtLeast(1)
    return (valid.indices step step).mapNotNull { i ->
        val (pace, hr) = smoothed(i)
        // Discard clearly unrealistic values (stopped, sprint anomaly)
        if (pace < 150 || pace > 1200) return@mapNotNull null  // 2:30 – 20:00/km
        HRPacePoint(pace, hr, hrZone(hr))
    }
}

/**
 * Fits a simple OLS linear regression y = a + b·x and returns a pair of
 * start/end Y values clamped to [xMin, xMax] for drawing a trend line.
 * Returns null if fewer than 5 points.
 */
private fun linearRegressionLine(
    points: List<HRPacePoint>,
    xMin: Double, xMax: Double
): Pair<Double, Double>? {
    if (points.size < 5) return null
    val n  = points.size.toDouble()
    val mx = points.map { it.paceSecPerKm }.average()
    val my = points.map { it.hrBpm.toDouble() }.average()
    val sx = points.sumOf { (it.paceSecPerKm - mx) * (it.paceSecPerKm - mx) }
    if (sx < 1e-9) return null
    val b = points.sumOf { (it.paceSecPerKm - mx) * (it.hrBpm - my) } / sx
    val a = my - b * mx
    return (a + b * xMin) to (a + b * xMax)
}

/**
 * Card composable — Heart Rate vs Pace scatter chart.
 * Shows how HR responds to pace changes throughout this run.
 * Zone bands reveal which HR zone the runner was in at each pace.
 * The trend line shows the overall HR-pace relationship (steeper = harder effort per km).
 */
@Composable
private fun HRPaceScatterCard(run: RunSession, userAge: Int?) {
    val userMaxHr = tanakaMaxHr(userAge)
    val maxHr = (run.heartRateData?.filter { it > 0 }?.maxOrNull() ?: 0)
        .coerceAtLeast(userMaxHr)

    val points = remember(run.routePoints, maxHr) {
        buildHRPaceData(run.routePoints, maxHr)
    }
    if (points.isEmpty()) return

    val minPace = points.minOf { it.paceSecPerKm }
    val maxPace = points.maxOf { it.paceSecPerKm }
    val minHr   = points.minOf { it.hrBpm }
    val maxHrPt = points.maxOf { it.hrBpm }

    // Format pace as "M:SS"
    fun fmtPace(secPerKm: Double): String {
        val s = secPerKm.toInt().coerceAtLeast(0)
        return "${s / 60}:${(s % 60).toString().padStart(2, '0')}"
    }

    // Zone HR thresholds for bands (% of maxHr)
    val z2 = (HeartRateZones.ZONE_BOUNDS[1] * maxHr).toInt()
    val z3 = (HeartRateZones.ZONE_BOUNDS[2] * maxHr).toInt()
    val z4 = (HeartRateZones.ZONE_BOUNDS[3] * maxHr).toInt()
    val z5 = (HeartRateZones.ZONE_BOUNDS[4] * maxHr).toInt()

    val trendLine = remember(points) {
        linearRegressionLine(points, minPace, maxPace)
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            // Header
            Text(
                "Heart Rate vs Pace",
                style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                color = Colors.textPrimary
            )
            Text(
                "How your HR responds to pace changes • faster pace → left, slower → right",
                style = AppTextStyles.caption,
                color = Colors.textMuted
            )

            // Zone legend row
            Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                (1..5).forEach { z ->
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(3.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(8.dp)
                                .clip(RoundedCornerShape(2.dp))
                                .background(ZONE_COLORS[z - 1])
                        )
                        Text("Z$z", style = AppTextStyles.caption.copy(fontSize = 9.sp), color = Colors.textMuted)
                    }
                }
            }

            // Scatter canvas
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(200.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(Colors.backgroundTertiary.copy(alpha = 0.3f))
                    .border(1.dp, Colors.border.copy(alpha = 0.35f), RoundedCornerShape(12.dp))
                    .padding(12.dp)
            ) {
                androidx.compose.foundation.Canvas(modifier = Modifier.fillMaxSize()) {
                    val w = size.width
                    val h = size.height
                    val leftPad  = 36.dp.toPx()
                    val botPad   = 28.dp.toPx()
                    val topPad   = 6.dp.toPx()
                    val rightPad = 8.dp.toPx()
                    val plotW = (w - leftPad - rightPad).coerceAtLeast(1f)
                    val plotH = (h - topPad - botPad).coerceAtLeast(1f)

                    // X: pace (min → left is FASTER, max → right is SLOWER)
                    val paceRange = (maxPace - minPace).coerceAtLeast(30.0)
                    fun xFor(pace: Double): Float =
                        leftPad + ((pace - minPace) / paceRange * plotW).toFloat()

                    // Y: HR bpm (min → bottom, max → top)
                    val hrPad  = 15.0  // visual padding in bpm
                    val yMin   = (minHr  - hrPad).coerceAtLeast(40.0)
                    val yMax   = (maxHrPt + hrPad).coerceAtMost(maxHr.toDouble() + hrPad)
                    val hrRange = (yMax - yMin).coerceAtLeast(1.0)
                    fun yFor(hr: Double): Float =
                        topPad + plotH - ((hr - yMin) / hrRange * plotH).toFloat()

                    // Zone boundary HR values clamped to [yMin, yMax]
                    val zoneBands = listOf(
                        yMin.toInt()..z2  to ZONE_COLORS[0],
                        z2..z3            to ZONE_COLORS[1],
                        z3..z4            to ZONE_COLORS[2],
                        z4..z5            to ZONE_COLORS[3],
                        z5..yMax.toInt()  to ZONE_COLORS[4],
                    )

                    // Draw zone bands as horizontal stripes
                    zoneBands.forEach { (range, color) ->
                        val top = yFor(range.last.toDouble().coerceIn(yMin, yMax))
                        val bot = yFor(range.first.toDouble().coerceIn(yMin, yMax))
                        if (bot > top) {
                            drawRect(
                                color = color.copy(alpha = 0.12f),
                                topLeft = androidx.compose.ui.geometry.Offset(leftPad, top),
                                size = androidx.compose.ui.geometry.Size(plotW, bot - top)
                            )
                        }
                    }

                    // Y-axis gridlines + labels: Show zone thresholds (60%, 70%, 80%, 90% of maxHr)
                    val mutedArgb = Colors.textMuted.copy(alpha = 0.75f).toArgb()
                    val gridDash = PathEffect.dashPathEffect(floatArrayOf(8f, 8f), 0f)
                    
                    // Zone thresholds to display on Y-axis
                    val zoneThresholds = listOf(
                        z2.toDouble(),  // 60% = Zone 1→2 boundary
                        z3.toDouble(),  // 70% = Zone 2→3 boundary
                        z4.toDouble(),  // 80% = Zone 3→4 boundary
                        z5.toDouble()   // 90% = Zone 4→5 boundary
                    ).filter { it in yMin..yMax }  // Only show thresholds within the visible range
                    
                    zoneThresholds.forEach { hrVal ->
                        val yp = yFor(hrVal)
                        // Draw gridline
                        drawLine(
                            color = Colors.border.copy(alpha = 0.2f),
                            start  = androidx.compose.ui.geometry.Offset(leftPad, yp),
                            end    = androidx.compose.ui.geometry.Offset(leftPad + plotW, yp),
                            strokeWidth = 0.5.dp.toPx(),
                            pathEffect = gridDash
                        )
                        // Draw label
                        drawContext.canvas.nativeCanvas.drawText(
                            "${hrVal.roundToInt()}",
                            0f, yp + 4.dp.toPx(),
                            android.graphics.Paint().apply {
                                isAntiAlias = true
                                textSize = 9.dp.toPx()
                                color = mutedArgb
                            }
                        )
                    }

                    // X-axis pace labels (3 ticks: min, mid, max)
                    listOf(minPace, (minPace + maxPace) / 2.0, maxPace).forEach { pv ->
                        val xp = xFor(pv)
                        drawContext.canvas.nativeCanvas.drawText(
                            fmtPace(pv),
                            xp, h - 4.dp.toPx(),
                            android.graphics.Paint().apply {
                                isAntiAlias = true
                                textSize = 9.dp.toPx()
                                color = mutedArgb
                                textAlign = android.graphics.Paint.Align.CENTER
                            }
                        )
                    }

                    // Scatter dots
                    val dotRadius = 3.5.dp.toPx()
                    points.forEach { pt ->
                        val cx = xFor(pt.paceSecPerKm)
                        val cy = yFor(pt.hrBpm.toDouble())
                        if (cx in leftPad..(leftPad + plotW) && cy in topPad..(topPad + plotH)) {
                            drawCircle(
                                color = ZONE_COLORS[(pt.zone - 1).coerceIn(0, 4)].copy(alpha = 0.75f),
                                radius = dotRadius,
                                center = androidx.compose.ui.geometry.Offset(cx, cy)
                            )
                        }
                    }

                    // Linear regression trend line
                    trendLine?.let { (yAtMin, yAtMax) ->
                        val x0 = xFor(minPace)
                        val y0 = yFor(yAtMin.coerceIn(yMin, yMax))
                        val x1 = xFor(maxPace)
                        val y1 = yFor(yAtMax.coerceIn(yMin, yMax))
                        drawLine(
                            color = Color.White.copy(alpha = 0.55f),
                            start = androidx.compose.ui.geometry.Offset(x0, y0),
                            end   = androidx.compose.ui.geometry.Offset(x1, y1),
                            strokeWidth = 1.5.dp.toPx(),
                            pathEffect = PathEffect.dashPathEffect(floatArrayOf(12f, 6f), 0f)
                        )
                    }
                }
            }

            // Footer insight
            val avgHr = points.map { it.hrBpm }.average().roundToInt()
            val zone2Points = points.count { it.zone == 2 }
            val zone3PlusPoints = points.count { it.zone >= 3 }
            val dominantZone = if (zone2Points > zone3PlusPoints) "Easy (Zone 2)" else (points.groupBy { it.zone }.maxByOrNull { it.value.size }?.key ?: 2).let { z -> "${HeartRateZones.effortName(z)} (Zone $z)" }
            Text(
                "Avg HR: $avgHr bpm · Most time in $dominantZone",
                style = AppTextStyles.caption,
                color = Colors.textSecondary
            )
        }
    }
}

@Composable
private fun HeartRateZonesVisualCard(heartRateData: List<Int>?, run: RunSession? = null, userAge: Int? = null) {
    data class ZoneInfo(
        val name: String, val label: String, val color: Color,
        val range: IntRange, val percent: Int, val timeSeconds: Long
    )

    // Source 1: pre-computed zone seconds from server (most accurate)
    val hasPrecomputed = run != null &&
        listOf(run.timeInZone1, run.timeInZone2, run.timeInZone3, run.timeInZone4, run.timeInZone5)
            .any { (it ?: 0) > 0 }

    val maxHr: Int
    val zones: List<ZoneInfo>
    val sourceLabel: String

    if (hasPrecomputed && run != null) {
        val t1 = (run.timeInZone1 ?: 0).toLong()
        val t2 = (run.timeInZone2 ?: 0).toLong()
        val t3 = (run.timeInZone3 ?: 0).toLong()
        val t4 = (run.timeInZone4 ?: 0).toLong()
        val t5 = (run.timeInZone5 ?: 0).toLong()
        val total = (t1 + t2 + t3 + t4 + t5).coerceAtLeast(1)
        // Use observed peak as a lower bound, but clamp to user's age-specific max HR (Tanaka formula)
        // so that a Zone-2 run (peak ~145 bpm) doesn't compress all zone thresholds downward.
        val userMaxHr = tanakaMaxHr(userAge)
        maxHr = run.heartRateData?.filter { it > 0 }?.maxOrNull()?.coerceAtLeast(userMaxHr) ?: userMaxHr
        val z2 = (HeartRateZones.ZONE_BOUNDS[1] * maxHr).toInt(); val z3 = (HeartRateZones.ZONE_BOUNDS[2] * maxHr).toInt()
        val z4 = (HeartRateZones.ZONE_BOUNDS[3] * maxHr).toInt(); val z5 = (HeartRateZones.ZONE_BOUNDS[4] * maxHr).toInt()
        zones = listOf(
            ZoneInfo("Zone 5","Hard",  Color(0xFFE53935), z5..maxHr,   ((t5*100)/total).toInt(), t5),
            ZoneInfo("Zone 4","Threshold",Color(0xFFFF9800), z4 until z5, ((t4*100)/total).toInt(), t4),
            ZoneInfo("Zone 3","Steady",  Color(0xFFFFC107), z3 until z4, ((t3*100)/total).toInt(), t3),
            ZoneInfo("Zone 2","Easy",     Color(0xFF4CAF50), z2 until z3, ((t2*100)/total).toInt(), t2),
            ZoneInfo("Zone 1","Recovery",  Color(0xFF42A5F5), 0 until z2,  ((t1*100)/total).toInt(), t1),
        )
        sourceLabel = "Server-computed zones"
    } else {
        // Fallback: derive from HR time-series
        val hr = heartRateData?.filter { it > 0 }.orEmpty()
        if (hr.isEmpty()) return
        val userMaxHr = tanakaMaxHr(userAge)
        maxHr = (hr.maxOrNull() ?: userMaxHr).coerceAtLeast(userMaxHr)
        val z2 = (HeartRateZones.ZONE_BOUNDS[1] * maxHr).toInt(); val z3 = (HeartRateZones.ZONE_BOUNDS[2] * maxHr).toInt()
        val z4 = (HeartRateZones.ZONE_BOUNDS[3] * maxHr).toInt(); val z5 = (HeartRateZones.ZONE_BOUNDS[4] * maxHr).toInt()
        val total = hr.size
        zones = listOf(
            Triple("Zone 5","Hard",  Color(0xFFE53935)) to (z5..maxHr),
            Triple("Zone 4","Threshold",Color(0xFFFF9800)) to (z4 until z5),
            Triple("Zone 3","Steady",  Color(0xFFFFC107)) to (z3 until z4),
            Triple("Zone 2","Easy",     Color(0xFF4CAF50)) to (z2 until z3),
            Triple("Zone 1","Recovery",  Color(0xFF42A5F5)) to (0 until z2),
        ).map { (info, range) ->
            val count = hr.count { it in range }
            ZoneInfo(info.first, info.second, info.third, range,
                     ((count.toDouble() / total) * 100).roundToInt(), count * 2L)
        }
        sourceLabel = "Estimated from HR data"
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            var showZonesSheet by remember { mutableStateOf(false) }
            if (showZonesSheet) {
                AboutYourZonesSheet(zone = null, minBpm = null, maxBpm = null, maxHr = maxHr, onDismiss = { showZonesSheet = false })
            }
            Text("Time in each zone", style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold), color = Colors.textPrimary)
            Text("Your running zones, based on max heart rate $maxHr bpm. Your watch's own zones may differ.", style = AppTextStyles.caption, color = Colors.textMuted)
            AboutZonesLink(onClick = { showZonesSheet = true })
            zones.forEach { zone ->
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("${zone.label} · ${zone.name}", style = AppTextStyles.caption.copy(fontWeight = FontWeight.SemiBold), color = Colors.textPrimary)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(formatSecondsToHMS(zone.timeSeconds), style = AppTextStyles.caption, color = Colors.textSecondary)
                            Text("${zone.percent}%", style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = zone.color)
                        }
                    }
                    Box(modifier = Modifier.fillMaxWidth().height(10.dp).clip(RoundedCornerShape(5.dp)).background(Colors.backgroundTertiary.copy(alpha = 0.3f))) {
                        Box(modifier = Modifier.fillMaxHeight().fillMaxWidth((zone.percent / 100f).coerceIn(0f, 1f)).clip(RoundedCornerShape(5.dp)).background(zone.color))
                    }
                    Text("${zone.range.first}-${zone.range.last} bpm", style = AppTextStyles.caption.copy(fontSize = 9.sp), color = Colors.textMuted)
                }
            }
        }
    }
}
/* =================== RUN METRIC RINGS (at-a-glance KPI donuts) =================== */

/**
 * Kotlin port of the server's `calculateOptimalCadenceRange` in ai-service.ts.
 *
 * Uses the same biomechanical formula: optimal = (speed / stepLength) × 60
 * where stepLength = heightM × stepLengthRatio(speed).
 *
 * Key insight: a 160 cm runner needs ~20 spm MORE than a 190 cm runner at the same pace,
 * because their legs are shorter. Generic 170-180 targets are wrong for most users.
 *
 * Falls back to height=170 cm and no age adjustment if user profile is absent.
 */
/**
 * Compute the optimal cadence (single target value) for a given run based on:
 * - Running speed (from averageSpeed or distance/duration)
 * - User height (affects stride length)
 * - User age (affects lower-limb reactivity if >50)
 * - User weight (heavier runners benefit from a slightly quicker, shorter stride
 *   to reduce per-step impact loading)
 * - Average incline of the run (uphill/downhill sections naturally shorten stride
 *   and increase cadence to maintain balance and power)
 * 
 * Returns the TARGET cadence in steps per minute.
 */
private fun computeOptimalCadence(
    run: RunSession,
    userHeightCm: Double?,
    userAge: Int?,
    userWeightKg: Double? = null
): Int {
    val speedMs = when {
        run.averageSpeed > 0f -> run.averageSpeed.toDouble()
        run.distance > 0 && run.duration > 0 -> run.distance / (run.duration / 1000.0)
        else -> 3.0
    }

    // Walking — biomechanical cadence formula doesn't apply
    if (speedMs < 2.0) return 110 // Default walking cadence

    // Clamp pace (same as server)
    val paceSecPerKm = (1000.0 / speedMs).coerceIn(180.0, 900.0)
    val speed = 1000.0 / paceSecPerKm   // m/s, clamped

    // Step length ratio — linear interpolation calibrated against research norms
    // At 6:00/km (2.78 m/s): ratio=0.58 | At 4:00/km (4.17 m/s): ratio=0.80
    val height = (userHeightCm ?: 170.0).coerceIn(140.0, 220.0)
    val heightM = height / 100.0
    val stepLengthRatio = (0.58 + (speed - 2.78) * 0.16).coerceIn(0.45, 0.95)
    val stepLength = stepLengthRatio * heightM

    var optimal = ((speed / stepLength) * 60.0).roundToInt()

    // Age adjustment: >50 runners have reduced lower-limb reactivity (max –6 spm)
    val age = userAge ?: 0
    if (age > 50) {
        val adj = minOf(6, ((age - 50) / 5.0).roundToInt())
        optimal = maxOf(150, optimal - adj)
    }

    // Weight adjustment: heavier runners are encouraged toward a slightly higher
    // cadence (shorter, quicker steps) to reduce impact force per stride.
    // Baseline ~70 kg; scales gently up to +4 spm by ~135 kg.
    val weight = userWeightKg ?: 70.0
    if (weight > 70.0) {
        val weightAdj = (((weight - 70.0) / 15.0)).roundToInt().coerceIn(0, 4)
        optimal += weightAdj
    }

    // Incline adjustment: net uphill runs shorten stride length (more cadence
    // needed to maintain speed/power); net downhill runs also tend toward a
    // quicker turnover to control impact and braking forces, though the effect
    // is smaller. Average gradient is derived from total climb/descent over
    // distance since the server does not populate averageGradient directly.
    val avgGradientPct = if (run.distance > 0) {
        ((run.totalElevationGain - run.totalElevationLoss) / run.distance) * 100.0
    } else 0.0

    val inclineAdj = when {
        avgGradientPct > 0 -> (avgGradientPct * 0.8).coerceIn(0.0, 10.0)
        avgGradientPct < 0 -> (-avgGradientPct * 0.4).coerceIn(0.0, 6.0)
        else -> 0.0
    }
    optimal += inclineAdj.roundToInt()

    return optimal
}

/**
 * Tanaka (2001) max HR formula — identical to RunningMetricsConfig and server heart-rate-zones.ts.
 * HRmax = 208 − (0.7 × age). Falls back to 185 bpm if user age is unknown.
 */
private fun tanakaMaxHr(userAge: Int?): Int =
    userAge?.let { (208 - (0.7 * it)).toInt().coerceIn(155, 210) } ?: 185

/**
 * Calculate cadence quality as a percentage of the target cadence.
 * Score is 100% when actual cadence matches target exactly.
 * For runners below target: score = (actual / target) × 100%
 * For runners above target: score = min(100%, 120% allows +20% overage before penalty)
 * 
 * This shows cadence as a percentage of their personalized target,
 * creating a 0-100% scale on the ring visualization.
 */
/** Brisk-walking cadence band; walks are scored against this instead of the running formula. */
private val WALK_CADENCE_RANGE = 100..120

/**
 * Walking cadence quality: 100% anywhere inside [WALK_CADENCE_RANGE], then −5% per spm
 * outside it (0% at 20 spm out). Same scoring as iOS's RunSummaryScreen so a walk reads
 * identically on both platforms.
 */
private fun walkCadenceQualityScore(actual: Int): Float {
    if (actual <= 0) return 0f
    val delta = when {
        actual < WALK_CADENCE_RANGE.first -> WALK_CADENCE_RANGE.first - actual
        actual > WALK_CADENCE_RANGE.last  -> actual - WALK_CADENCE_RANGE.last
        else -> 0
    }
    return (1f - delta / 20f).coerceIn(0f, 1f)
}

private fun cadenceQualityScore(actual: Int, targetCadence: Int): Float {
    if (actual <= 0 || targetCadence <= 0) return 0f
    
    // Score is percentage of target cadence
    val percentage = (actual.toFloat() / targetCadence.toFloat()).coerceIn(0f, 1.2f)
    
    // Cap at 100% for the ring display (120% == 100% visually)
    // This allows runners to go up to 20% above target without visual overflow
    return (percentage / 1.2f).coerceIn(0f, 1f)
}

@Composable
private fun RunMetricRingsRow(run: RunSession, userAge: Int? = null, userHeightCm: Double? = null, userWeightKg: Double? = null) {
    // ── Quality color palette (Excellent → Bad) ───────────────────────────────────────────
    val colorExcellent = Color(0xFF00E676)       // Bright green
    val colorGood      = Color(0xFF69F0AE)       // Light green
    val colorAverage   = Color(0xFFFFEE58)       // Yellow
    val colorCaution   = Color(0xFFFF9800)       // Orange
    val colorBad       = Color(0xFFFF5252)       // Red

    // ── Shared: user-personalised max HR via Tanaka formula (same as RunningMetricsConfig) ─
    val maxHr = remember(userAge) { tanakaMaxHr(userAge) }

    // ── Ring 1: EFFORT — same TSS calculation as EffortScoreCard in Summary tab ──────────
    val effortResult = remember(run, userAge) { calculateEffortScore(run, userAge) }
    val effortFraction = (effortResult.score / 100f).coerceIn(0f, 1f)
    val effortRingColor = effortResult.color

    // ── Ring 2: HR ZONE quality (when HR available) — uses user-personalised max HR ───────
    val hasHr = run.heartRate > 0
    
    // Compute actual average HR from heartRateData if available (more accurate than summary)
    val displayedAvgHr = remember(run.heartRateData, run.heartRate) {
        if (!run.heartRateData.isNullOrEmpty()) {
            run.heartRateData.filter { it > 0 }.average().toInt()
        } else {
            run.heartRate
        }
    }
    
    // Compute zone boundaries from user's Tanaka max HR
    val hrZoneThresholds = remember(maxHr) {
        listOf(
            (maxHr * HeartRateZones.ZONE_BOUNDS[1]).toInt(),   // Z1 upper
            (maxHr * HeartRateZones.ZONE_BOUNDS[2]).toInt(),   // Z2 upper
            (maxHr * HeartRateZones.ZONE_BOUNDS[3]).toInt(),   // Z3 upper
            (maxHr * HeartRateZones.ZONE_BOUNDS[4]).toInt(),   // Z4 upper
            maxHr                     // Z5 upper (90-100%)
        )
    }
    val hrZoneNumber: Int? = if (hasHr) {
        when {
            displayedAvgHr < hrZoneThresholds[0] -> 1
            displayedAvgHr < hrZoneThresholds[1] -> 2
            displayedAvgHr < hrZoneThresholds[2] -> 3
            displayedAvgHr < hrZoneThresholds[3] -> 4
            else                                -> 5
        }
    } else null
    // Ring fraction = % of max HR (0..1) — now relative to THIS user's max
    val hrFraction = if (hasHr) (displayedAvgHr.toFloat() / maxHr.toFloat()).coerceIn(0f, 1f) else null

    val hrZoneColor: Color = when (hrZoneNumber) {
        null -> Colors.textMuted
        2    -> colorExcellent  // Zone 2 = aerobic sweet spot = Excellent
        3    -> colorGood       // Zone 3 = tempo = Good
        1    -> colorAverage    // Zone 1 = very easy = Average
        4    -> colorCaution    // Zone 4 = threshold = Caution
        else -> colorBad        // Zone 5 = anaerobic overload = Bad
    }
    val hrZoneBadge: String = if (hrZoneNumber != null) "Zone $hrZoneNumber" else "No HR"

    // ── Ring 2 fallback: CADENCE quality (when no HR data) — user height + age personalised ─
    val targetCadence = remember(
        run.averageSpeed, run.distance, run.duration,
        run.totalElevationGain, run.totalElevationLoss,
        userHeightCm, userAge, userWeightKg
    ) {
        computeOptimalCadence(run, userHeightCm, userAge, userWeightKg)
    }
    val isWalking = (run.averageSpeed > 0f && run.averageSpeed < 2.0f) ||
                    (run.averageSpeed <= 0f && run.distance > 0 && run.duration > 0 &&
                     run.distance / (run.duration / 1000.0) < 2.0)
    val cadenceScore = remember(run.cadence, targetCadence, isWalking) {
        if (isWalking) walkCadenceQualityScore(run.cadence)
        else cadenceQualityScore(run.cadence, targetCadence)
    }
    val cadenceFraction: Float? = if (!hasHr && run.cadence > 0) cadenceScore else null
    
    // Color based on cadence percentage of target
    val cadenceColor: Color = when {
        run.cadence <= 0           -> Colors.textMuted
        cadenceScore >= 0.95f      -> colorExcellent  // 95%+ of target
        cadenceScore >= 0.85f      -> colorGood       // 85-94% of target
        cadenceScore >= 0.75f      -> colorAverage    // 75-84% of target
        cadenceScore >= 0.60f      -> colorCaution    // 60-74% of target
        else                       -> colorBad        // <60% of target
    }
    val cadenceBadge = when {
        run.cadence <= 0           -> ""
        isWalking                  -> "Walking pace"
        cadenceScore >= 0.95f      -> "Excellent"
        cadenceScore >= 0.85f      -> "Good"
        cadenceScore >= 0.75f      -> "Solid"
        cadenceScore >= 0.60f      -> "Low"
        else                       -> "Very low"
    }

    // ── Ring 3: CONSISTENCY — quality-based color (78% = Solid = Light Green, not orange) ──
    val consistencyFraction: Float? = remember(run.kmSplits, run.paceData) {
        val samples: List<Double> = if (run.kmSplits.size >= 2) {
            run.kmSplits.map { it.time.toDouble() }
        } else {
            val pd = run.paceData?.filter { it > 0 }.orEmpty()
            if (pd.size >= 10) pd else emptyList()
        }
        if (samples.size >= 2) {
            val mean = samples.average()
            val stdDev = sqrt(samples.map { (it - mean).pow(2) }.average())
            val cv = if (mean > 0) stdDev / mean else 0.0
            (1f - (cv * 5f).toFloat()).coerceIn(0f, 1f)
        } else null
    }
    val consistencyColor: Color = when {
        consistencyFraction == null     -> Colors.textMuted
        consistencyFraction >= 0.90f    -> colorExcellent   // Very even = Excellent
        consistencyFraction >= 0.75f    -> colorGood         // Solid = Good
        consistencyFraction >= 0.55f    -> colorAverage      // Variable = Average
        consistencyFraction >= 0.35f    -> colorCaution      // Uneven = Needs Improvement
        else                             -> colorBad          // Erratic = Bad
    }
    val consistencyBadge = when {
        consistencyFraction == null     -> ""
        consistencyFraction >= 0.90f    -> "Excellent"
        consistencyFraction >= 0.75f    -> "Solid"
        consistencyFraction >= 0.55f    -> "Variable"
        else                             -> "Uneven"
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(modifier = Modifier.padding(Spacing.lg)) {
            Text(
                "Run Score",
                style = AppTextStyles.small.copy(fontWeight = FontWeight.Bold),
                color = Colors.textMuted
            )
            Spacer(modifier = Modifier.height(Spacing.md))
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.Top
            ) {
                // Ring 1: EFFORT (matches Summary tab Effort Score)
                MetricRing(
                    modifier = Modifier.weight(1f),
                    label = "EFFORT",
                    value = "${effortResult.score}%",
                    subLabel = effortResult.label,
                    progress = effortFraction,
                    ringColor = effortRingColor,
                    badgeText = effortResult.label
                )

                // Ring 2: HR ZONE (if HR data) or CADENCE
                if (hasHr && hrFraction != null) {
                    MetricRing(
                        modifier = Modifier.weight(1f),
                        label = "HR ZONE",
                        value = "${(hrFraction * 100).roundToInt()}%",
                        subLabel = "${displayedAvgHr} bpm",
                        targetLabel = "max ${maxHr} bpm",
                        progress = hrFraction,
                        ringColor = hrZoneColor,
                        badgeText = hrZoneBadge
                    )
                } else {
                    MetricRing(
                        modifier = Modifier.weight(1f),
                        label = "CADENCE",
                        value = cadenceFraction?.let { "${(it * 100).roundToInt()}%" } ?: "—",
                        subLabel = if (run.cadence > 0) "${run.cadence} spm" else "No data",
                        targetLabel = if (run.cadence > 0)
                            if (isWalking) "target ${WALK_CADENCE_RANGE.first}–${WALK_CADENCE_RANGE.last} spm"
                            else "target $targetCadence spm"
                        else null,
                        progress = cadenceFraction ?: 0f,
                        ringColor = cadenceColor,
                        badgeText = cadenceBadge
                    )
                }

                // Ring 3: CONSISTENCY
                MetricRing(
                    modifier = Modifier.weight(1f),
                    label = "CONSISTENCY",
                    value = consistencyFraction?.let { "${(it * 100).roundToInt()}%" } ?: "—",
                    subLabel = when {
                        consistencyFraction == null     -> "No data"
                        consistencyFraction >= 0.90f    -> "Very even"
                        consistencyFraction >= 0.75f    -> "Steady pace"
                        consistencyFraction >= 0.55f    -> "Variable"
                        else                             -> "Uneven splits"
                    },
                    progress = consistencyFraction ?: 0f,
                    ringColor = consistencyColor,
                    badgeText = consistencyBadge
                )
            }
        }
    }
}

@Composable
private fun MetricRing(
    modifier: Modifier = Modifier,
    label: String,
    value: String,
    subLabel: String,
    targetLabel: String? = null,  // optional second line, e.g. "target 164-174"
    progress: Float, // 0f..1f
    ringColor: Color,
    badgeText: String = ""
) {
    val animatedProgress by animateFloatAsState(
        targetValue = progress,
        animationSpec = tween(durationMillis = 1200, easing = FastOutSlowInEasing),
        label = "ring_$label"
    )

    Column(
        modifier = modifier,
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.xs)
    ) {
        // Donut ring — clipped to its own circle so the glow never bleeds into adjacent rings
        Box(
            modifier = Modifier
                .size(86.dp)
                .clip(CircleShape),  // hard-clips the glow halo to the ring boundary
            contentAlignment = Alignment.Center
        ) {
            androidx.compose.foundation.Canvas(modifier = Modifier.fillMaxSize()) {
                val strokeWidth = 9.dp.toPx()
                val radius = (size.minDimension - strokeWidth) / 2
                val arcSize = androidx.compose.ui.geometry.Size(radius * 2, radius * 2)
                val topLeft = Offset(strokeWidth / 2, strokeWidth / 2)

                // Track ring (dark background)
                drawArc(
                    color = Colors.backgroundTertiary,
                    startAngle = -90f,
                    sweepAngle = 360f,
                    useCenter = false,
                    style = Stroke(width = strokeWidth, cap = androidx.compose.ui.graphics.StrokeCap.Round),
                    topLeft = topLeft,
                    size = arcSize
                )

                // Subtle glow — reduced to 1.5× to stay within the clipped circle
                if (animatedProgress > 0.01f) {
                    drawArc(
                        color = ringColor.copy(alpha = 0.18f),
                        startAngle = -90f,
                        sweepAngle = animatedProgress * 360f,
                        useCenter = false,
                        style = Stroke(width = strokeWidth * 1.5f, cap = androidx.compose.ui.graphics.StrokeCap.Round),
                        topLeft = topLeft,
                        size = arcSize
                    )
                }

                // Main arc
                if (animatedProgress > 0.01f) {
                    drawArc(
                        color = ringColor,
                        startAngle = -90f,
                        sweepAngle = animatedProgress * 360f,
                        useCenter = false,
                        style = Stroke(width = strokeWidth, cap = androidx.compose.ui.graphics.StrokeCap.Round),
                        topLeft = topLeft,
                        size = arcSize
                    )
                }
            }

            // Center percentage value
            Text(
                value,
                style = AppTextStyles.small.copy(
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = 14.sp
                ),
                color = if (progress > 0f) ringColor else Colors.textMuted,
                textAlign = TextAlign.Center
            )
        }

        // Ring label (e.g. "HR ZONE")
        Text(
            label,
            style = AppTextStyles.caption.copy(letterSpacing = 0.8.sp, fontSize = 10.sp),
            color = Colors.textMuted,
            textAlign = TextAlign.Center,
            maxLines = 1
        )

        // Sub-label (e.g. "158 spm")
        Text(
            subLabel,
            style = AppTextStyles.caption.copy(fontWeight = FontWeight.SemiBold, fontSize = 11.sp),
            color = Colors.textSecondary,
            textAlign = TextAlign.Center,
            maxLines = 1
        )

        // Optional secondary label (e.g. "target 164-174") — shown for cadence ring
        if (targetLabel != null) {
            Text(
                targetLabel,
                style = AppTextStyles.caption.copy(fontSize = 9.sp),
                color = Colors.textMuted,
                textAlign = TextAlign.Center,
                maxLines = 1
            )
        }

        // Quality badge pill
        if (badgeText.isNotEmpty()) {
            Box(
                modifier = Modifier
                    .background(ringColor.copy(alpha = 0.15f), RoundedCornerShape(20.dp))
                    .padding(horizontal = 6.dp, vertical = 2.dp)
            ) {
                Text(
                    badgeText,
                    style = AppTextStyles.caption.copy(fontSize = 10.sp, fontWeight = FontWeight.Bold),
                    color = ringColor,
                    maxLines = 1
                )
            }
        }
    }
}

/* ------------------- INTENSITY DISTRIBUTION DONUT ------------------- */

@Composable
private fun IntensityDistributionCard(run: RunSession) {
    val hr = run.heartRateData?.filter { it > 0 }.orEmpty()
    if (hr.size < 10) return

    val maxHr = (hr.maxOrNull() ?: 185).coerceAtLeast(185)

    data class IntensityZone(val name: String, val color: Color, val percent: Float)

    val zones = remember(hr, maxHr) {
        val easy = hr.count { it < (HeartRateZones.ZONE_BOUNDS[2] * maxHr) }
        val moderate = hr.count { it in (HeartRateZones.ZONE_BOUNDS[2] * maxHr).toInt() until (HeartRateZones.ZONE_BOUNDS[3] * maxHr).toInt() }
        val hard = hr.count { it in (HeartRateZones.ZONE_BOUNDS[3] * maxHr).toInt() until (HeartRateZones.ZONE_BOUNDS[4] * maxHr).toInt() }
        val maximal = hr.count { it >= (HeartRateZones.ZONE_BOUNDS[4] * maxHr) }
        val total = hr.size.toFloat()

        listOf(
            IntensityZone("Easy", Color(0xFF4CAF50), easy / total),
            IntensityZone("Moderate", Color(0xFFFFC107), moderate / total),
            IntensityZone("Hard", Color(0xFFFF9800), hard / total),
            IntensityZone("Maximal", Color(0xFFE53935), maximal / total)
        )
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                "Intensity Distribution",
                style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                color = Colors.textPrimary
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                // Donut chart
                Box(
                    modifier = Modifier.size(120.dp),
                    contentAlignment = Alignment.Center
                ) {
                    androidx.compose.foundation.Canvas(modifier = Modifier.fillMaxSize()) {
                        val strokeWidth = 20.dp.toPx()
                        val radius = (size.minDimension - strokeWidth) / 2
                        val arcSize = androidx.compose.ui.geometry.Size(radius * 2, radius * 2)
                        val topLeft = Offset(strokeWidth / 2, strokeWidth / 2)

                        var startAngle = -90f
                        zones.forEach { zone ->
                            val sweep = zone.percent * 360f
                            if (sweep > 0.5f) {
                                drawArc(
                                    color = zone.color,
                                    startAngle = startAngle,
                                    sweepAngle = sweep,
                                    useCenter = false,
                                    style = Stroke(width = strokeWidth, cap = androidx.compose.ui.graphics.StrokeCap.Butt),
                                    topLeft = topLeft,
                                    size = arcSize
                                )
                            }
                            startAngle += sweep
                        }
                    }
                    // Center text
                    val dominantZone = zones.maxByOrNull { it.percent }
                    if (dominantZone != null) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(
                                "${(dominantZone.percent * 100).roundToInt()}%",
                                style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold),
                                color = dominantZone.color
                            )
                            Text(
                                dominantZone.name,
                                style = AppTextStyles.caption.copy(fontSize = 10.sp),
                                color = Colors.textMuted
                            )
                        }
                    }
                }

                // Legend
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    zones.forEach { zone ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                modifier = Modifier
                                    .size(10.dp)
                                    .background(zone.color, CircleShape)
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                zone.name,
                                style = AppTextStyles.caption,
                                color = Colors.textSecondary,
                                modifier = Modifier.width(60.dp)
                            )
                            Text(
                                "${(zone.percent * 100).roundToInt()}%",
                                style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
                                color = Colors.textPrimary
                            )
                        }
                    }
                }
            }
        }
    }
}

/* =================== AI COACHING REPLAY TIMELINE =================== */

@Composable
private fun CoachingReplayTimeline(
    coachingNotes: List<AiCoachingNote>,
    routePoints: List<LocationPoint>,
    totalDuration: Long
) {
    if (coachingNotes.isEmpty()) return

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.primary.copy(alpha = 0.4f))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("🤖", style = AppTextStyles.h3)
                Spacer(modifier = Modifier.width(8.dp))
                Column {
                    Text(
                        "AI Coaching Replay",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                        color = Colors.textPrimary
                    )
                    Text(
                        "${coachingNotes.size} coaching moments during your run",
                        style = AppTextStyles.caption,
                        color = Colors.textSecondary
                    )
                }
            }

            // Timeline
            coachingNotes.forEachIndexed { idx, note ->
                Row(modifier = Modifier.fillMaxWidth()) {
                    // Timeline column
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.width(48.dp)
                    ) {
                        // Time badge
                        Box(
                            modifier = Modifier
                                .background(Colors.primary.copy(alpha = 0.15f), RoundedCornerShape(8.dp))
                                .padding(horizontal = 6.dp, vertical = 3.dp)
                        ) {
                            Text(
                                formatDuration(note.time),
                                style = AppTextStyles.caption.copy(
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold
                                ),
                                color = Colors.primary
                            )
                        }
                        // Vertical line (not on last item)
                        if (idx < coachingNotes.size - 1) {
                            Box(
                                modifier = Modifier
                                    .width(2.dp)
                                    .height(20.dp)
                                    .background(Colors.primary.copy(alpha = 0.2f))
                            )
                        }
                    }

                    Spacer(modifier = Modifier.width(8.dp))

                    // Coaching message
                    Card(
                        colors = CardDefaults.cardColors(
                            containerColor = Colors.primary.copy(alpha = 0.06f)
                        ),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f)
                    ) {
                        Text(
                            note.message,
                            style = AppTextStyles.small,
                            color = Colors.textSecondary,
                            modifier = Modifier.padding(10.dp)
                        )
                    }
                }
            }
        }
    }
}

/* =================== PACE DECAY / FATIGUE CURVE =================== */

@Composable
private fun FatigueCurveCard(run: RunSession) {
    if (run.kmSplits.size < 3) return

    val paces = run.kmSplits.map { parsePaceToSeconds(it.pace).toDouble() }.filter { it > 0 }
    if (paces.size < 3) return

    val thirdSize = (paces.size / 3).coerceAtLeast(1)
    val middleThirdAvg = paces.drop(thirdSize).take(thirdSize).average()
    val lastThirdAvg = paces.takeLast(thirdSize).average()

    // Fatigue = how much slower the last third is vs the MIDDLE third.
    // Using middle→last avoids penalising a fast start — it measures whether
    // the runner actually slowed down from their sustainable cruising pace.
    val totalFatiguePercent = ((lastThirdAvg - middleThirdAvg) / middleThirdAvg * 100)

    val (rating, color) = when {
        totalFatiguePercent <= 0 -> "Negative split!" to Color(0xFF4CAF50)
        totalFatiguePercent <= 3 -> "Strong fatigue resistance" to Color(0xFF8BC34A)
        totalFatiguePercent <= 6 -> "Normal fatigue" to Color(0xFFFFC107)
        totalFatiguePercent <= 10 -> "Moderate fatigue" to Color(0xFFFF9800)
        else -> "Significant fatigue" to Colors.error
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                "Fatigue Analysis",
                style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                color = Colors.textPrimary
            )

            // Visual: pace trend bars — colored relative to average pace
            // so a consistent run shows mostly green regardless of fast start
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(60.dp),
                horizontalArrangement = Arrangement.spacedBy(2.dp),
                verticalAlignment = Alignment.Bottom
            ) {
                val avgPace = paces.average()
                // Axis: ±25% around average so bars have consistent visual scale
                val axisMin = avgPace * 0.85
                val axisMax = avgPace * 1.25
                val axisRange = (axisMax - axisMin).coerceAtLeast(1.0)

                paces.forEachIndexed { _, pace ->
                    // Height: taller bar = slower pace (more time = more fatigue visible)
                    val heightFraction = ((pace - axisMin) / axisRange).coerceIn(0.0, 1.0)
                        .toFloat().coerceIn(0.15f, 1f)

                    // Color relative to average (not fastest→slowest)
                    val dev = if (avgPace > 0) (pace - avgPace) / avgPace else 0.0
                    val barColor = when {
                        dev <= 0.05 -> Color(0xFF4CAF50)   // within 5% of avg = green
                        dev <= 0.12 -> Color(0xFFFFC107)   // 5–12% slower = yellow
                        dev <= 0.20 -> Color(0xFFFF9800)   // 12–20% slower = orange
                        else -> Colors.error               // >20% slower = red
                    }
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxHeight(heightFraction)
                            .clip(RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp))
                            .background(barColor)
                    )
                }
            }

            // Km labels
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text("Km 1", style = AppTextStyles.caption.copy(fontSize = 9.sp), color = Colors.textMuted)
                Text("Km ${paces.size}", style = AppTextStyles.caption.copy(fontSize = 9.sp), color = Colors.textMuted)
            }

            HorizontalDivider(color = Colors.border.copy(alpha = 0.3f))

            // Stats — Decay is middle→last so a fast start doesn't count as fatigue
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column {
                    Text("Mid Avg", style = AppTextStyles.caption, color = Colors.textMuted)
                    Text(
                        formatPaceSeconds(middleThirdAvg.toLong()) + "/km",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textPrimary
                    )
                }
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Decay", style = AppTextStyles.caption, color = Colors.textMuted)
                    Text(
                        "${if (totalFatiguePercent >= 0) "+" else ""}${String.format(Locale.US, "%.1f", totalFatiguePercent)}%",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                        color = color
                    )
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text("Last Avg", style = AppTextStyles.caption, color = Colors.textMuted)
                    Text(
                        formatPaceSeconds(lastThirdAvg.toLong()) + "/km",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                        color = if (totalFatiguePercent > 6) Colors.error else Colors.textPrimary
                    )
                }
            }

            Box(
                modifier = Modifier
                    .background(color.copy(alpha = 0.12f), RoundedCornerShape(999.dp))
                    .border(1.dp, color.copy(alpha = 0.3f), RoundedCornerShape(999.dp))
                    .padding(horizontal = 12.dp, vertical = 4.dp)
            ) {
                Text(rating, style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = color)
            }
        }
    }
}

/* =================== AEROBIC DECOUPLING =================== */

@Composable
private fun AerobicDecouplingCard(run: RunSession) {
    val hr = run.heartRateData?.filter { it > 0 }.orEmpty()
    if (hr.size < 10 || run.kmSplits.size < 2) return

    val paces = run.kmSplits.map { parsePaceToSeconds(it.pace).toDouble() }.filter { it > 0 }
    if (paces.size < 2) return

    // Split HR and pace into halves
    val hrMid = hr.size / 2
    val paceMid = paces.size / 2

    val firstHalfHr = hr.subList(0, hrMid).average()
    val secondHalfHr = hr.subList(hrMid, hr.size).average()
    val firstHalfPace = paces.subList(0, paceMid).average()
    val secondHalfPace = paces.subList(paceMid, paces.size).average()

    val hrDrift = ((secondHalfHr - firstHalfHr) / firstHalfHr) * 100
    val paceDrift = ((secondHalfPace - firstHalfPace) / firstHalfPace) * 100
    val decoupling = hrDrift + paceDrift // combined drift percentage

    val (rating, color, advice) = when {
        decoupling < 3.0 -> Triple(
            "Excellent",
            Color(0xFF4CAF50),
            "Your aerobic system handled this effort efficiently. Strong fitness indicator."
        )
        decoupling < 5.0 -> Triple(
            "Good",
            Color(0xFF8BC34A),
            "Minimal cardiac drift — your aerobic base is solid for this pace."
        )
        decoupling < 8.0 -> Triple(
            "Moderate",
            Color(0xFFFFC107),
            "Some HR-pace decoupling detected. More aerobic base work (easy runs) would help."
        )
        else -> Triple(
            "High",
            Colors.error,
            "Significant decoupling — either the effort was above threshold or aerobic fitness needs development."
        )
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("🔬", style = AppTextStyles.h3)
                Spacer(modifier = Modifier.width(8.dp))
                Column {
                    Text(
                        "Aerobic Decoupling",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                        color = Colors.textPrimary
                    )
                    Text(
                        "Heart rate vs pace drift analysis",
                        style = AppTextStyles.caption,
                        color = Colors.textSecondary
                    )
                }
            }

            // Decoupling percentage with gauge
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceEvenly,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("HR Drift", style = AppTextStyles.caption, color = Colors.textMuted)
                    Text(
                        "${if (hrDrift >= 0) "+" else ""}${String.format(Locale.US, "%.1f", hrDrift)}%",
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                        color = if (hrDrift > 5) Colors.error else Colors.textPrimary
                    )
                }
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Pace Drift", style = AppTextStyles.caption, color = Colors.textMuted)
                    Text(
                        "${if (paceDrift >= 0) "+" else ""}${String.format(Locale.US, "%.1f", paceDrift)}%",
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                        color = if (paceDrift > 3) Color(0xFFFF9800) else Colors.textPrimary
                    )
                }
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Decoupling", style = AppTextStyles.caption, color = Colors.textMuted)
                    Text(
                        "${String.format(Locale.US, "%.1f", decoupling)}%",
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold),
                        color = color
                    )
                }
            }

            Box(
                modifier = Modifier
                    .background(color.copy(alpha = 0.12f), RoundedCornerShape(999.dp))
                    .border(1.dp, color.copy(alpha = 0.3f), RoundedCornerShape(999.dp))
                    .padding(horizontal = 12.dp, vertical = 4.dp)
            ) {
                Text(rating, style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = color)
            }

            Text(advice, style = AppTextStyles.small, color = Colors.textSecondary)
        }
    }
}

/* =================== RUNNING ECONOMY (PACE vs HR) =================== */

@Composable
private fun RunningEconomyCard(run: RunSession) {
    if (run.heartRate <= 0 || run.distance < 500) return

    val paceSecPerKm = if (run.distance > 0) {
        (run.duration / 1000.0) / (run.distance / 1000.0)
    } else return

    // Running economy = distance per heartbeat (metres per beat)
    // Formula: total distance (m) / total heartbeats = m/beat
    // This measures how efficiently you convert cardiac output to distance
    val durationMinutes = run.duration / 60000.0
    val totalHeartbeats = durationMinutes * run.heartRate
    val economyIndex = if (totalHeartbeats > 0) {
        run.distance / totalHeartbeats  // metres per heartbeat
    } else return

    val (rating, color) = when {
        economyIndex > 1.5 -> "Excellent Economy" to Color(0xFF4CAF50)
        economyIndex > 1.2 -> "Good Economy" to Color(0xFF8BC34A)
        economyIndex > 0.9 -> "Average Economy" to Color(0xFFFFC107)
        else -> "Developing" to Color(0xFFFF9800)
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                "Running Economy",
                style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                color = Colors.textPrimary
            )
            Text(
                "How efficiently you convert cardiac output to speed",
                style = AppTextStyles.caption,
                color = Colors.textSecondary
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text(
                        String.format(Locale.US, "%.1f", economyIndex),
                        style = AppTextStyles.stat.copy(fontSize = 36.sp),
                        color = color
                    )
                    Text("m per heartbeat", style = AppTextStyles.caption, color = Colors.textMuted)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(
                        formatPaceSeconds(paceSecPerKm.toLong()) + "/km",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textPrimary
                    )
                    Text("at ${run.heartRate} bpm avg", style = AppTextStyles.caption, color = Colors.textMuted)
                }
            }

            Box(
                modifier = Modifier
                    .background(color.copy(alpha = 0.12f), RoundedCornerShape(999.dp))
                    .border(1.dp, color.copy(alpha = 0.3f), RoundedCornerShape(999.dp))
                    .padding(horizontal = 12.dp, vertical = 4.dp)
            ) {
                Text(rating, style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = color)
            }

            Text(
                "Track this metric over time — improving economy means you're getting faster at the same heart rate, or maintaining pace with less cardiac effort.",
                style = AppTextStyles.small,
                color = Colors.textSecondary
            )
        }
    }
}

/* =================== RACE TIME PREDICTOR =================== */

@Composable
private fun RaceTimePredictorCard(run: RunSession) {
    if (run.distance < 1000 || run.duration < 60000) return

    val distanceKm = run.distance / 1000.0
    val durationMin = run.duration / 60000.0

    // Riegel formula: T2 = T1 * (D2/D1)^1.06
    // Named LocalRacePrediction to avoid clash with network model RacePrediction
    data class LocalRacePrediction(
        val name: String,
        val distanceKm: Double,
        val predictedMinutes: Double
    )

    val predictions = remember(distanceKm, durationMin) {
        listOf(
            LocalRacePrediction("5K", 5.0, durationMin * (5.0 / distanceKm).pow(1.06)),
            LocalRacePrediction("10K", 10.0, durationMin * (10.0 / distanceKm).pow(1.06)),
            LocalRacePrediction("Half Marathon", 21.0975, durationMin * (21.0975 / distanceKm).pow(1.06)),
            LocalRacePrediction("Marathon", 42.195, durationMin * (42.195 / distanceKm).pow(1.06))
        ).filter { it.distanceKm > distanceKm * 0.8 } // Only show predictions for distances at/above current
    }

    if (predictions.isEmpty()) return

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.primary.copy(alpha = 0.3f))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("🏆", style = AppTextStyles.h3)
                Spacer(modifier = Modifier.width(8.dp))
                Column {
                    Text(
                        "Race Time Predictor",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                        color = Colors.textPrimary
                    )
                    Text(
                        "Based on today's ${String.format(Locale.US, "%.1f", distanceKm)}km effort (Riegel formula)",
                        style = AppTextStyles.caption,
                        color = Colors.textSecondary
                    )
                }
            }

            predictions.forEach { pred ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        pred.name,
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold),
                        color = Colors.textPrimary,
                        modifier = Modifier.width(110.dp)
                    )

                    // Predicted time
                    val totalSec = (pred.predictedMinutes * 60).toLong()
                    val hours = totalSec / 3600
                    val mins = (totalSec % 3600) / 60
                    val secs = totalSec % 60
                    val timeStr = if (hours > 0) {
                        String.format(Locale.US, "%d:%02d:%02d", hours, mins, secs)
                    } else {
                        String.format(Locale.US, "%d:%02d", mins, secs)
                    }

                    Text(
                        timeStr,
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold),
                        color = Colors.primary
                    )

                    // Predicted pace
                    val paceSecPerKm = (pred.predictedMinutes * 60 / pred.distanceKm)
                    Text(
                        formatPaceSeconds(paceSecPerKm.toLong()) + "/km",
                        style = AppTextStyles.caption,
                        color = Colors.textMuted
                    )
                }

                if (pred != predictions.last()) {
                    HorizontalDivider(color = Colors.border.copy(alpha = 0.2f))
                }
            }

            Text(
                "Predictions assume similar race conditions and a taper. Actual race performance depends on training, nutrition, and pacing strategy.",
                style = AppTextStyles.caption.copy(fontSize = 10.sp),
                color = Colors.textMuted
            )
        }
    }
}

/* =================== WEATHER PERFORMANCE INDEX =================== */

@Composable
private fun WeatherPerformanceCard(weather: WeatherData) {
    // iOS-style Weather Performance Index (WPI) calculation
    // Optimal temp = 12°C, WPI = max(0, 100 - |temp - 12| × 3.5)
    val temp = weather.temperature
    val optimalTemp = 12.0
    val tempDiff = kotlin.math.abs(temp - optimalTemp)
    val wpi = kotlin.math.max(0.0, 100.0 - tempDiff * 3.5)

    // WPI band rating
    val (ratingText, ratingColor) = when {
        wpi >= 80 -> "Ideal conditions" to Color(0xFF4CAF50)      // Green
        wpi >= 60 -> "Good conditions" to Color(0xFF8BC34A)       // Lime
        wpi >= 40 -> "Moderate conditions" to Color(0xFFFFC107)   // Amber
        else -> "Challenging conditions" to Color(0xFFFF9800)      // Orange
    }

    // Temperature label
    val tempLabel = when {
        temp < 5 -> "Cold"
        temp < 12 -> "Cool"
        temp <= 18 -> "Ideal"
        temp < 25 -> "Warm"
        else -> "Hot"
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            // Header: Title + WPI Score
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        "🌤 Weather Performance Index",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                        color = Colors.textPrimary
                    )
                    Text(
                        "Impact of weather on your run",
                        style = AppTextStyles.caption,
                        color = Colors.textSecondary
                    )
                }
                // Large WPI score display
                Box(
                    modifier = Modifier
                        .size(56.dp)
                        .background(ratingColor.copy(alpha = 0.15f), CircleShape)
                        .border(2.dp, ratingColor.copy(alpha = 0.4f), CircleShape),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        wpi.roundToInt().toString(),
                        style = AppTextStyles.h3.copy(fontWeight = FontWeight.ExtraBold),
                        color = ratingColor
                    )
                }
            }

            HorizontalDivider(color = Colors.border.copy(alpha = 0.2f), thickness = 1.dp)

            // Temperature row with score bar
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    "🌡",
                    style = AppTextStyles.h4
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        "Temperature",
                        style = AppTextStyles.caption,
                        color = Colors.textMuted
                    )
                    Text(
                        "${temp.toInt()}°C — $tempLabel",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold),
                        color = Colors.textPrimary
                    )
                }
            }

            // WPI Score Bar (60px wide, filled based on WPI percentage)
            val barWidthDp = 60.dp
            val filledRatio = (wpi / 100.0).coerceIn(0.0, 1.0)
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(8.dp)
                    .background(Colors.backgroundTertiary, RoundedCornerShape(4.dp))
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxHeight()
                        .fillMaxWidth(filledRatio.toFloat())
                        .background(ratingColor, RoundedCornerShape(4.dp))
                )
            }

            // Weather condition (optional, if available)
            if (!weather.condition.isNullOrBlank()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text("☁", style = AppTextStyles.h4)
                    Text(
                        weather.condition!!,
                        style = AppTextStyles.body,
                        color = Colors.textPrimary
                    )
                }
            }

            HorizontalDivider(color = Colors.border.copy(alpha = 0.2f), thickness = 1.dp)

            // Rating Pill/Badge
            Box(
                modifier = Modifier
                    .background(ratingColor.copy(alpha = 0.14f), RoundedCornerShape(999.dp))
                    .border(1.dp, ratingColor.copy(alpha = 0.28f), RoundedCornerShape(999.dp))
                    .padding(horizontal = 10.dp, vertical = 4.dp)
            ) {
                Text(
                    ratingText,
                    style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
                    color = ratingColor
                )
            }

            // Footnote
            Text(
                "Optimal running temperature is ~12°C. Performance typically decreases in extreme heat or cold.",
                style = AppTextStyles.caption.copy(fontSize = 10.sp),
                color = Colors.textMuted,
                lineHeight = 14.sp
            )
        }
    }
}

/* -------------------------------- TAB: DYNAMICS -------------------------------- */

/**
 * Dynamics tab — only shown when the run has Garmin watch data (run.hasGarminData == true).
 *
 * Contains:
 *  • Key running-dynamics scalar averages (GCT, VO, balance, vertical ratio, stride, TE, recovery)
 *  • Time-series charts from the Garmin watch: VO, GCT, Stride Length, Running Power, Respiration Rate
 *
 * Charts in the Graphs tab (Pace, Elevation, HR, Cadence) remain there — Dynamics is purely
 * for the biomechanical / physiological data that only a Garmin watch can provide.
 */
@Composable
private fun DynamicsTabContent(
    run: RunSession,
    viewModel: RunSummaryViewModel,
    onDelete: () -> Unit = {},
    selectedTab: Int = 0,
    onTabSelected: (Int) -> Unit = {},
    hasGroupRun: Boolean = false,
    hasDynamicsTab: Boolean = false,
) {
    var chartMode by remember { mutableStateOf(ChartMode.Time) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = Spacing.lg),
        contentPadding = PaddingValues(bottom = Spacing.md),
        verticalArrangement = Arrangement.spacedBy(Spacing.lg)
    ) {
        item {
            RunTabsFlagship(
                selected = selectedTab,
                onSelected = onTabSelected,
                hasGroupRun = hasGroupRun,
                hasDynamicsTab = hasDynamicsTab
            )
        }

        // ── Scalar Stats Grid ──────────────────────────────────────────────────
        item {
            Text(
                "Running Dynamics",
                style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                color = Colors.textPrimary
            )
        }
        item { RunningDynamicsStatsRow(run = run) }

        // ── Time/Distance axis toggle ──────────────────────────────────────────
        item {
            Text(
                "Biometric Charts",
                style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                color = Colors.textPrimary
            )
            Spacer(modifier = Modifier.height(Spacing.sm))
            ChartModeToggleFlagship(mode = chartMode, onMode = { chartMode = it })
        }

        // ── Vertical Oscillation ───────────────────────────────────────────────
        item {
            val voSeries = buildVerticalOscillationSeries(run, chartMode)
            if (voSeries.y.size >= 2) {
                val avgVo = voSeries.y.average()
                val maxVo = voSeries.y.maxOrNull() ?: 0.0
                LineChartCardFlagship(
                    title = "Vertical Oscillation",
                    subtitleLeft = "Avg: ${String.format(java.util.Locale.US, "%.1f", avgVo)} cm",
                    subtitleRight = "Max: ${String.format(java.util.Locale.US, "%.1f", maxVo)} cm",
                    accent = Color(0xFF06B6D4)
                ) {
                    RunLineChartCanvas(
                        series = voSeries,
                        lineColor = Color(0xFF06B6D4),
                        xTitle = if (chartMode == ChartMode.Time) "Time (min)" else "Distance (km)",
                        yFormatter = { v -> String.format(java.util.Locale.US, "%.1f", v) },
                        yUnitHint = "cm"
                    )
                }
            } else if (run.avgVerticalOscillation != null) {
                // No time-series but we have an average — show a stat tile instead
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary)
                ) {
                    Column(modifier = Modifier.padding(Spacing.md)) {
                        Text("Vertical Oscillation", style = AppTextStyles.caption, color = Colors.textSecondary)
                        Text(
                            "${String.format(java.util.Locale.US, "%.1f", run.avgVerticalOscillation)} cm avg",
                            style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold, fontSize = 20.sp),
                            color = Color(0xFF06B6D4)
                        )
                        Text("Ideal: 6–8 cm for efficient running", style = AppTextStyles.caption, color = Colors.textSecondary)
                    }
                }
            }
        }

        // ── Ground Contact Time ────────────────────────────────────────────────
        item {
            val gctSeries = buildGroundContactTimeSeries(run, chartMode)
            if (gctSeries.y.size >= 2) {
                val avgGct = gctSeries.y.average().roundToInt()
                val minGct = gctSeries.y.minOrNull()?.roundToInt() ?: 0
                LineChartCardFlagship(
                    title = "Ground Contact Time",
                    subtitleLeft = "Avg: $avgGct ms",
                    subtitleRight = "Best: $minGct ms",
                    accent = Color(0xFFF97316)
                ) {
                    RunLineChartCanvas(
                        series = gctSeries,
                        lineColor = Color(0xFFF97316),
                        xTitle = if (chartMode == ChartMode.Time) "Time (min)" else "Distance (km)",
                        yFormatter = { v -> "${v.roundToInt()}" },
                        yUnitHint = "ms"
                    )
                }
            } else if (run.avgGroundContactTime != null) {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary)
                ) {
                    Column(modifier = Modifier.padding(Spacing.md)) {
                        Text("Ground Contact Time", style = AppTextStyles.caption, color = Colors.textSecondary)
                        Text(
                            "${run.avgGroundContactTime.roundToInt()} ms avg",
                            style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold, fontSize = 20.sp),
                            color = Color(0xFFF97316)
                        )
                        Text("Ideal: 200–270 ms. Lower = faster turnover", style = AppTextStyles.caption, color = Colors.textSecondary)
                    }
                }
            }
        }

        // ── Stride Length ──────────────────────────────────────────────────────
        item {
            val strideSeries = buildStrideLengthSeries(run, chartMode)
            if (strideSeries.y.size >= 2) {
                val avgStride = strideSeries.y.average()
                val maxStride = strideSeries.y.maxOrNull() ?: 0.0
                LineChartCardFlagship(
                    title = "Stride Length",
                    subtitleLeft = "Avg: ${String.format(java.util.Locale.US, "%.2f", avgStride)} m",
                    subtitleRight = "Max: ${String.format(java.util.Locale.US, "%.2f", maxStride)} m",
                    accent = Color(0xFF10B981)
                ) {
                    RunLineChartCanvas(
                        series = strideSeries,
                        lineColor = Color(0xFF10B981),
                        xTitle = if (chartMode == ChartMode.Time) "Time (min)" else "Distance (km)",
                        yFormatter = { v -> String.format(java.util.Locale.US, "%.2f", v) },
                        yUnitHint = "m"
                    )
                }
            } else if (run.avgStrideLength != null && run.avgStrideLength > 0) {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary)
                ) {
                    Column(modifier = Modifier.padding(Spacing.md)) {
                        Text("Stride Length", style = AppTextStyles.caption, color = Colors.textSecondary)
                        Text(
                            "${String.format(java.util.Locale.US, "%.2f", run.avgStrideLength)} m avg",
                            style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold, fontSize = 20.sp),
                            color = Color(0xFF10B981)
                        )
                    }
                }
            }
        }

        // ── L/R Ground Contact Balance ─────────────────────────────────────────
        if (run.avgGroundContactBalance != null) {
            item {
                val bal = run.avgGroundContactBalance
                val leftPct = bal
                val rightPct = 100f - bal
                val deviation = kotlin.math.abs(bal - 50f)
                val balColor = when {
                    deviation <= 1f -> Colors.success
                    deviation <= 3f -> Color(0xFFF97316)
                    else -> Colors.error
                }
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary)
                ) {
                    Column(modifier = Modifier.padding(Spacing.md), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("L/R Ground Contact Balance", style = AppTextStyles.caption, color = Colors.textSecondary)
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("Left ${String.format(java.util.Locale.US, "%.1f", leftPct)}%",
                                style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                                color = if (leftPct >= 50f) Colors.primary else Colors.textPrimary)
                            Text("Right ${String.format(java.util.Locale.US, "%.1f", rightPct)}%",
                                style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                                color = if (rightPct >= 50f) Colors.primary else Colors.textPrimary)
                        }
                        // Visual balance bar
                        Box(modifier = Modifier.fillMaxWidth().height(10.dp).clip(RoundedCornerShape(5.dp))
                            .background(Colors.backgroundRoot)) {
                            Box(modifier = Modifier
                                .fillMaxWidth(leftPct / 100f)
                                .fillMaxHeight()
                                .background(balColor))
                        }
                        Text(
                            if (deviation <= 1f) "✅ Excellent symmetry" else if (deviation <= 3f) "⚠️ Minor imbalance" else "❗ Notable imbalance — may indicate fatigue or injury risk",
                            style = AppTextStyles.caption,
                            color = balColor
                        )
                    }
                }
            }
        }

        // ── Running Power ──────────────────────────────────────────────────────
        item {
            val powerSeries = buildRunningPowerSeries(run, chartMode)
            if (powerSeries.y.size >= 2) {
                val avgPwr = powerSeries.y.average().roundToInt()
                val maxPwr = powerSeries.y.maxOrNull()?.roundToInt() ?: 0
                LineChartCardFlagship(
                    title = "Running Power",
                    subtitleLeft = "Avg: $avgPwr W",
                    subtitleRight = "Max: $maxPwr W",
                    accent = Color(0xFFEAB308)
                ) {
                    RunLineChartCanvas(
                        series = powerSeries,
                        lineColor = Color(0xFFEAB308),
                        xTitle = if (chartMode == ChartMode.Time) "Time (min)" else "Distance (km)",
                        yFormatter = { v -> "${v.roundToInt()}" },
                        yUnitHint = "W"
                    )
                }
            }
        }

        // ── Respiration Rate ───────────────────────────────────────────────────
        item {
            val respSeries = buildRespirationRateSeries(run, chartMode)
            if (respSeries.y.size >= 2) {
                val avgResp = respSeries.y.average()
                val maxResp = respSeries.y.maxOrNull() ?: 0.0
                LineChartCardFlagship(
                    title = "Respiration Rate",
                    subtitleLeft = "Avg: ${String.format(java.util.Locale.US, "%.0f", avgResp)} br/min",
                    subtitleRight = "Max: ${String.format(java.util.Locale.US, "%.0f", maxResp)} br/min",
                    accent = Color(0xFF8B5CF6)
                ) {
                    RunLineChartCanvas(
                        series = respSeries,
                        lineColor = Color(0xFF8B5CF6),
                        xTitle = if (chartMode == ChartMode.Time) "Time (min)" else "Distance (km)",
                        yFormatter = { v -> String.format(java.util.Locale.US, "%.0f", v) },
                        yUnitHint = "br/min"
                    )
                }
            }
        }

        // Delete button
        item {
            Spacer(modifier = Modifier.height(Spacing.md))
            OutlinedButton(
                onClick = onDelete,
                modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = Colors.error),
                border = ButtonDefaults.outlinedButtonBorder.copy(brush = SolidColor(Colors.error))
            ) {
                Icon(imageVector = Icons.Default.Delete, contentDescription = "Delete", modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(8.dp))
                Text("Delete Run", fontWeight = FontWeight.Medium)
            }
        }

        item { Spacer(modifier = Modifier.height(Spacing.sm)) }
    }
}

/* -------------------------------- TAB: DATA -------------------------------- */

@Composable
internal fun DataTabFlagship(
    run: RunSession,
    onDownloadGpx: () -> Unit,
    onDelete: () -> Unit = {},
    selectedTab: Int = 0,
    onTabSelected: (Int) -> Unit = {},
    hasGroupRun: Boolean = false,
    hasDynamicsTab: Boolean = false,
    // null → the real behaviour (open Strava's web uploader). The onboarding tour overrides
    // it so the demo can advance instead of leaving the app. The two modifiers exist for the
    // same reason: the tour wraps these buttons in its pulsing "tap here" highlight.
    onUploadToStrava: (() -> Unit)? = null,
    downloadButtonModifier: Modifier = Modifier,
    stravaButtonModifier: Modifier = Modifier,
) {
    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = Spacing.md),
        contentPadding = PaddingValues(bottom = Spacing.md),
        verticalArrangement = Arrangement.spacedBy(Spacing.md)
    ) {
        // Tabs for navigation
        item {
            RunTabsFlagship(selected = selectedTab, onSelected = onTabSelected, hasGroupRun = hasGroupRun, hasDynamicsTab = hasDynamicsTab)
        }

        // ==================== PACE SECTION ====================
        item {
            // Build pace series for best pace calculation (matches graph display)
            val paceSeries = remember(run.routePoints, run.kmSplits) {
                buildPaceSeries(run.routePoints, run.kmSplits, ChartMode.Distance)
            }
            val bestPaceDisplay = remember(paceSeries, run.routePoints, run.kmSplits) {
                getBestInstantPace(paceSeries, run.routePoints, run.kmSplits)
            }
            val worstPace = run.kmSplits.maxByOrNull { parsePaceToSeconds(it.pace) }
            
            DataSectionCard(
                title = "Pace",
                icon = "⏱️",
                metrics = buildList {
                    run.averagePace?.let { add("Avg Pace" to "$it/km") }
                    run.currentPace?.let { add("Current Pace" to "$it/km") }
                    add("Best Pace" to bestPaceDisplay)
                    if (worstPace != null) add("Slowest Km Pace" to worstPace.pace.replace("/km", "") + "/km")
                }
            )
        }

        // ==================== TRAINING LOAD SECTION ====================
        item {
            TrainingLoadCard(run)
        }

        // ==================== SPEED SECTION ====================
        item {
            // Detect if speed is already in km/h (>30 = clearly not m/s) or needs conversion from m/s
            // New runs from the app store in m/s, old runs from backend may be in km/h
            // Cap at 50 km/h to filter out garbage data (max human running speed ~45 km/h)
            val rawAvgSpeed = run.avgSpeed ?: run.averageSpeed
            val avgSpeedKmh = when {
                rawAvgSpeed <= 0 -> 0f
                rawAvgSpeed > 50 -> 0f // Invalid data - show nothing
                rawAvgSpeed > 30 -> rawAvgSpeed // Likely already km/h
                else -> rawAvgSpeed * 3.6f // Convert from m/s
            }
            
            val rawMaxSpeed = run.maxSpeed
            val maxSpeedKmh = when {
                rawMaxSpeed <= 0 -> 0f
                rawMaxSpeed > 50 -> 0f // Invalid data
                rawMaxSpeed > 30 -> rawMaxSpeed
                else -> rawMaxSpeed * 3.6f
            }
            
            // Calculate fastest and slowest speeds from km splits (pace is in min/km)
            val fastestPaceSeconds = run.kmSplits.minOfOrNull { parsePaceToSeconds(it.pace) } ?: 0
            val slowestPaceSeconds = run.kmSplits.maxOfOrNull { parsePaceToSeconds(it.pace) } ?: 0
            val fastestSpeedKmh = if (fastestPaceSeconds > 0) 60.0 / (fastestPaceSeconds / 60.0) else 0.0
            val slowestSpeedKmh = if (slowestPaceSeconds > 0) 60.0 / (slowestPaceSeconds / 60.0) else 0.0
            
            DataSectionCard(
                title = "Speed",
                icon = "⚡",
                metrics = buildList {
                    if (avgSpeedKmh > 0) add("Avg Speed" to String.format(Locale.US, "%.1f km/h", avgSpeedKmh))
                    if (fastestSpeedKmh > 0) add("Fastest Speed" to String.format(Locale.US, "%.1f km/h", fastestSpeedKmh))
                    if (slowestSpeedKmh > 0) add("Slowest Speed" to String.format(Locale.US, "%.1f km/h", slowestSpeedKmh))
                    if (maxSpeedKmh > 0) add("Max Speed" to String.format(Locale.US, "%.1f km/h", maxSpeedKmh))
                }
            )
        }

        // ==================== TIME SECTION ====================
        item {
            DataSectionCard(
                title = "Time",
                icon = "🕐",
                metrics = buildList {
                    add("Total Time" to run.getFormattedDuration())
                    run.movingTime?.let { add("Moving Time" to formatSecondsToHMS(it)) }
                    run.elapsedTime?.let { add("Elapsed Time" to formatMillisToHMS(it)) }
                }
            )
        }

        // ==================== RUNNING DYNAMICS SECTION ====================
        // Show disclosure if running dynamics data is from Garmin
        if (run.hasGarminData && (run.cadence > 0 || run.maxCadence != null || run.avgStrideLength != null)) {
            item {
                GarminDataDisclosure(disclosureType = "chart")
            }
        }

        item {
            DataSectionCard(
                title = "Running Dynamics",
                icon = "👟",
                metrics = buildList {
                    if (run.cadence > 0) add("Avg Cadence" to "${run.cadence} spm")
                    run.maxCadence?.let { add("Max Cadence" to "$it spm") }
                    run.avgStrideLength?.let { add("Avg Stride Length" to String.format("%.0f cm", it * 100)) }
                }
            )
        }

        // ==================== HEART RATE SECTION ====================
        // Show disclosure if heart rate data is from Garmin
        if (run.hasGarminData && (run.heartRate > 0 || run.minHeartRate != null)) {
            item {
                GarminDataDisclosure(disclosureType = "chart")
            }
        }

        item {
            DataSectionCard(
                title = "Heart Rate",
                icon = "❤️",
                metrics = buildList {
                    if (run.heartRate > 0) add("Avg Heart Rate" to "${run.heartRate} bpm")
                    run.minHeartRate?.let { add("Min Heart Rate" to "$it bpm") }
                }
            )
        }

        // ==================== ELEVATION SECTION ====================
        // Show disclosure if elevation data is from Garmin
        if (run.hasGarminData && (run.totalElevationGain > 0 || run.totalElevationLoss > 0 || run.minElevation != null)) {
            item {
                GarminDataDisclosure(disclosureType = "chart")
            }
        }

        item {
            DataSectionCard(
                title = "Elevation",
                icon = "⛰️",
                metrics = buildList {
                    if (run.totalElevationGain > 0) add("Total Ascent" to "${run.totalElevationGain.roundToInt()} m")
                    if (run.totalElevationLoss > 0) add("Total Descent" to "${run.totalElevationLoss.roundToInt()} m")
                    run.minElevation?.let { add("Min Elevation" to "${it.toInt()} m") }
                    run.maxElevation?.let { add("Max Elevation" to "${it.toInt()} m") }
                    // Convert percentage to degrees: 0°=flat, 90°=vertical
                    // Fall back to maxGradient for older runs that don't have steepest fields
                    val incline = run.steepestIncline ?: run.maxGradient.takeIf { it > 0 }
                    incline?.let {
                        val degrees = Math.toDegrees(Math.atan(it / 100.0))
                        add("Steepest Incline" to "${degrees.roundToInt()}°")
                    }
                    run.steepestDecline?.let { 
                        val degrees = Math.toDegrees(Math.atan(it / 100.0))
                        add("Steepest Decline" to "${degrees.roundToInt()}°") 
                    }
                }
            )
        }

        // ==================== DISTANCE SECTION ====================
        item {
            DataSectionCard(
                title = "Distance",
                icon = "📏",
                metrics = buildList {
                    add("Total Distance" to String.format("%.2f km", run.distance / 1000))
                }
            )
        }

        // ==================== STEPS SECTION ====================
        item {
            // Total steps: always estimate from avg cadence (spm) × duration (minutes).
            // The device/server-reported totalSteps is unreliable (iOS + Garmin step
            // counts have been consistently and significantly wrong), so we no longer
            // trust it — this estimate is far closer to reality.
            val totalSteps = if (run.cadence > 0) {
                val durationMinutes = run.duration / 60_000.0
                (run.cadence * durationMinutes).toInt()
            } else {
                0
            }

            DataSectionCard(
                title = "Steps",
                icon = "👟",
                metrics = buildList {
                    if (totalSteps > 0) {
                        add("Total Steps" to "${"%,d".format(totalSteps)} steps")
                        if (run.avgStrideLength != null && run.avgStrideLength > 0) {
                            add("Avg Stride" to "${String.format(java.util.Locale.US, "%.2f", run.avgStrideLength)} m")
                        }
                    } else {
                        add("Total Steps" to "-- steps")
                    }
                    // Real calorie data (from Garmin/watch), not a fabricated per-step estimate —
                    // only shown when the device actually reported it.
                    if (run.calories > 0) {
                        add("Calories Burned" to "${run.calories} kcal")
                    }
                }
            )
        }

        // ==================== WEATHER SECTION ====================
        item {
            if (run.weatherAtStart != null) {
                WeatherCardFlagship(run.weatherAtStart!!)
            }
        }

        // ==================== TARGET SECTION ====================
        item {
            if (run.targetDistance != null || run.targetTime != null) {
                DataSectionCard(
                    title = "Goals",
                    icon = "🎯",
                    metrics = buildList {
                        run.targetDistance?.let { add("Target Distance" to String.format("%.2f km", it)) }
                        run.targetTime?.let { add("Target Time" to formatMillisToHMS(it)) }
                        run.wasTargetAchieved?.let { 
                            add("Target Achieved" to if (it) "✅ Yes" else "❌ No") 
                        }
                    }
                )
            }
        }

        // ==================== KM SPLITS SECTION ====================
        item {
            if (run.kmSplits.isNotEmpty()) {
                KmSplitsCard(run.kmSplits)
            }
        }

        // ==================== DOWNLOAD & UPLOAD SECTION ====================
        item {
            Spacer(modifier = Modifier.height(Spacing.md))
            val context = androidx.compose.ui.platform.LocalContext.current
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                // Download .FIT file button
                OutlinedButton(
                    onClick = onDownloadGpx,
                    modifier = downloadButtonModifier.fillMaxWidth(),
                    colors = ButtonDefaults.outlinedButtonColors(
                        contentColor = Colors.primary
                    ),
                    border = ButtonDefaults.outlinedButtonBorder.copy(
                        brush = SolidColor(Colors.primary)
                    )
                ) {
                    Icon(
                        imageVector = Icons.Default.Download,
                        contentDescription = "Download",
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Download .FIT file", fontWeight = FontWeight.Medium)
                }
                
                // Upload to Strava button
                OutlinedButton(
                    onClick = onUploadToStrava ?: {
                        val intent = android.content.Intent(
                            android.content.Intent.ACTION_VIEW,
                            android.net.Uri.parse("https://www.strava.com/upload/select")
                        )
                        context.startActivity(intent)
                    },
                    modifier = stravaButtonModifier.fillMaxWidth(),
                    colors = ButtonDefaults.outlinedButtonColors(
                        contentColor = Color(0xFFFD5300)
                    ),
                    border = ButtonDefaults.outlinedButtonBorder.copy(
                        brush = SolidColor(Color(0xFFFD5300))
                    )
                ) {
                    Icon(
                        imageVector = Icons.Default.OpenInBrowser,
                        contentDescription = "Upload to Strava",
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Upload to Strava", fontWeight = FontWeight.Medium)
                }
                
                // Separator spacer for visual distinction
                Spacer(modifier = Modifier.height(Spacing.md))
                
                // Delete run button (destructive action, visually separated)
                OutlinedButton(
                    onClick = onDelete,
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.outlinedButtonColors(
                        contentColor = Colors.error
                    ),
                    border = ButtonDefaults.outlinedButtonBorder.copy(
                        brush = SolidColor(Colors.error)
                    )
                ) {
                    Icon(
                        imageVector = Icons.Default.Delete,
                        contentDescription = "Delete",
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Delete Run", fontWeight = FontWeight.Medium)
                }
            }
        }

        item { Spacer(modifier = Modifier.height(Spacing.sm)) }
    }
}

@Composable
private fun DataSectionCard(
    title: String,
    icon: String,
    metrics: List<Pair<String, String>>
) {
    if (metrics.isEmpty()) return
    
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.5f))
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            // Header
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(bottom = 12.dp)
            ) {
                Text(icon, style = MaterialTheme.typography.titleMedium)
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    title, 
                    style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold), 
                    color = Colors.textPrimary
                )
            }
            
            // Metrics grid - 2 columns
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                metrics.chunked(2).forEach { rowMetrics ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        rowMetrics.forEach { (label, value) ->
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    label, 
                                    style = AppTextStyles.caption, 
                                    color = Colors.textMuted
                                )
                                Text(
                                    value, 
                                    style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold), 
                                    color = Colors.textPrimary
                                )
                            }
                        }
                        // Fill empty space if odd number of items
                        if (rowMetrics.size == 1) {
                            Spacer(modifier = Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Race Predictor Card
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun RacePredictionsCard(
    predictions: RacePredictionsResponse?,
    isLoading: Boolean,
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.5f))
    ) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                Text("🏆", style = AppTextStyles.h3)
                Column {
                    Text(
                        "Race Predictions",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textPrimary
                    )
                    if (predictions != null) {
                        Text(
                            "Based on ${predictions.sourcePace} from this run · Riegel formula",
                            style = AppTextStyles.small,
                            color = Colors.textMuted
                        )
                    }
                }
            }

            when {
                isLoading -> {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                        modifier = Modifier.padding(vertical = Spacing.sm)
                    ) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), color = Colors.primary, strokeWidth = 2.dp)
                        Text("Calculating predictions…", style = AppTextStyles.small, color = Colors.textMuted)
                    }
                }
                predictions != null -> {
                    // Header row
                    Row(modifier = Modifier.fillMaxWidth()) {
                        Text("Race", style = AppTextStyles.caption, color = Colors.textMuted, modifier = Modifier.weight(1f))
                        Text("Time", style = AppTextStyles.caption, color = Colors.textMuted, modifier = Modifier.width(90.dp))
                        Text("Pace", style = AppTextStyles.caption, color = Colors.textMuted, modifier = Modifier.width(80.dp))
                    }
                    HorizontalDivider(color = Colors.border.copy(alpha = 0.5f))

                    predictions.predictions.filter { it.reliable }.forEach { pred ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                pred.race,
                                style = AppTextStyles.body.copy(fontWeight = FontWeight.Medium),
                                color = Colors.textPrimary,
                                modifier = Modifier.weight(1f)
                            )
                            Text(
                                pred.predictedTime,
                                style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                                color = Colors.primary,
                                modifier = Modifier.width(90.dp)
                            )
                            Text(
                                pred.predictedPace,
                                style = AppTextStyles.small,
                                color = Colors.textMuted,
                                modifier = Modifier.width(80.dp)
                            )
                        }
                    }

                    Text(
                        "⚡ Predictions assume race-specific effort. Accuracy improves with longer runs.",
                        style = AppTextStyles.small,
                        color = Colors.textMuted,
                        modifier = Modifier.padding(top = 4.dp)
                    )
                }
                else -> {
                    Text(
                        "Run at least 1km to see race time predictions.",
                        style = AppTextStyles.small,
                        color = Colors.textMuted,
                        modifier = Modifier.padding(vertical = Spacing.sm)
                    )
                }
            }
        }
    }
}

// ──────────────────────────────────────────────���──────────────────────────────

@Composable
private fun KmSplitsCard(kmSplits: List<KmSplit>) {
    // split.time is already the duration of just that km in milliseconds — no subtraction needed
    
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.5f))
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(bottom = 12.dp)
            ) {
                Text("📊", style = MaterialTheme.typography.titleMedium)
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    "Km Splits", 
                    style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold), 
                    color = Colors.textPrimary
                )
            }
            
            // Header row
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text("Km", style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = Colors.textMuted, modifier = Modifier.weight(0.8f))
                Text("Time", style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = Colors.textMuted, modifier = Modifier.weight(1f))
                Text("Pace", style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = Colors.textMuted, modifier = Modifier.weight(1f))
            }
            
            HorizontalDivider(color = Colors.border.copy(alpha = 0.3f), modifier = Modifier.padding(vertical = 8.dp))
            
            // Show all splits — accumulate time from start of run
            var cumulativeTimeMs = 0L
            kmSplits.forEach { split ->
                cumulativeTimeMs += split.time  // Accumulate time for this km
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 4.dp),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text("${split.km}", style = AppTextStyles.body, color = Colors.textSecondary, modifier = Modifier.weight(0.8f))
                    Text(formatSecondsToHMS(cumulativeTimeMs / 1000), style = AppTextStyles.body, color = Colors.textSecondary, modifier = Modifier.weight(1f))
                    Text("${split.pace}/km", style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold), color = Colors.primary, modifier = Modifier.weight(1f))
                }
            }
        }
    }
}

private fun formatSecondsToHMS(seconds: Long): String {
    val h = seconds / 3600
    val m = (seconds % 3600) / 60
    val s = seconds % 60
    return if (h > 0) String.format("%d:%02d:%02d", h, m, s) else String.format("%d:%02d", m, s)
}

private fun formatMillisToHMS(millis: Long): String = formatSecondsToHMS(millis / 1000)

@Composable
private fun DataGroupCardFlagship(
    title: String,
    rows: List<Pair<String, String>>
) {
    if (rows.isEmpty()) return
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(title, style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)

            rows.forEachIndexed { idx, (label, value) ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(label, style = AppTextStyles.body, color = Colors.textSecondary)
                    Text(value, style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold), color = Colors.textPrimary)
                }
                if (idx < rows.lastIndex) {
                    HorizontalDivider(color = Colors.border.copy(alpha = 0.8f))
                }
            }
        }
    }
}

@Composable
private fun WeatherCardFlagship(weather: WeatherData) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("WEATHER", style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = Colors.textMuted)

            // Condition row (optional)
            if (!weather.condition.isNullOrBlank()) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Condition", style = AppTextStyles.body, color = Colors.textSecondary)
                    Text(weather.condition!!, style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold), color = Colors.textPrimary)
                }
            }

            // Temperature row
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Temperature", style = AppTextStyles.body, color = Colors.textSecondary)
                Text("${weather.temperature.toInt()}°C", style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold), color = Colors.textPrimary)
            }
        }
    }
}

/* ---------------------------- TAB: ACHIEVEMENTS ---------------------------- */

@Composable
internal fun AchievementsTabFlagship(
    run: RunSession,
    analysisState: AiAnalysisState,
    runBadges: live.airuncoach.airuncoach.viewmodel.RunBadgesViewModel.State =
        live.airuncoach.airuncoach.viewmodel.RunBadgesViewModel.State.Loading,
    onOpenCabinet: () -> Unit = {},
    onOpenRun: (String) -> Unit = {},
    onDelete: () -> Unit = {},
    selectedTab: Int = 0,
    onTabSelected: (Int) -> Unit = {},
    hasGroupRun: Boolean = false,
    hasDynamicsTab: Boolean = false,
) {
    var selectedBadge by remember { mutableStateOf<live.airuncoach.airuncoach.network.model.BadgeView?>(null) }
    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = Spacing.lg),
        contentPadding = PaddingValues(bottom = Spacing.md),
        verticalArrangement = Arrangement.spacedBy(Spacing.lg)
    ) {
        // Tabs for navigation
        item {
            RunTabsFlagship(selected = selectedTab, onSelected = onTabSelected, hasGroupRun = hasGroupRun, hasDynamicsTab = hasDynamicsTab)
        }

        item {
            Text(
                text = "Badges",
                style = AppTextStyles.h3.copy(fontWeight = FontWeight.ExtraBold),
                color = Colors.textPrimary
            )
        }

        when (runBadges) {
            is live.airuncoach.airuncoach.viewmodel.RunBadgesViewModel.State.Loading -> item {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(vertical = 8.dp)) {
                    CircularProgressIndicator(color = Colors.primary, strokeWidth = 2.dp, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(12.dp))
                    Text("Checking your badges…", style = AppTextStyles.body, color = Colors.textSecondary)
                }
            }
            is live.airuncoach.airuncoach.viewmodel.RunBadgesViewModel.State.Failed -> item {
                EmptyStateCardFlagship("Couldn't load badges for this run. Check your connection.")
            }
            is live.airuncoach.airuncoach.viewmodel.RunBadgesViewModel.State.Ready -> {
                val data = runBadges.data
                item {
                    if (data.earnedOnRun.isNotEmpty()) {
                        live.airuncoach.airuncoach.ui.components.RunEarnedBadgesCard(data.earnedOnRun, onBadgeTap = { selectedBadge = it })
                    } else {
                        live.airuncoach.airuncoach.ui.components.RunNoNewBadgesCard(data.nextUp)
                    }
                }
                // Personal bests: the server's check, else the AI analysis's list
                val serverPbs = data.personalBests.orEmpty()
                val aiPbs = (analysisState as? AiAnalysisState.Comprehensive)?.analysis?.personalBests.orEmpty()
                if (serverPbs.isNotEmpty()) {
                    item { live.airuncoach.airuncoach.ui.components.RunPersonalBestsCard(serverPbs) }
                } else if (aiPbs.isNotEmpty()) {
                    item { PersonalBestsCardFlagship(aiPbs) }
                }
                if (data.nextUp.isNotEmpty()) {
                    item { live.airuncoach.airuncoach.ui.components.NextUpCard(data.nextUp, onBadgeTap = { selectedBadge = it }) }
                }
                item { live.airuncoach.airuncoach.ui.components.BadgeCabinetLinkCard(data.summary, onOpen = onOpenCabinet) }
            }
        }

        // Delete run button at the bottom of the tab
        item {
            Spacer(modifier = Modifier.height(Spacing.md))
            OutlinedButton(
                onClick = onDelete,
                modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.outlinedButtonColors(
                    contentColor = Colors.error
                ),
                border = ButtonDefaults.outlinedButtonBorder.copy(
                    brush = SolidColor(Colors.error)
                )
            ) {
                Icon(
                    imageVector = Icons.Default.Delete,
                    contentDescription = "Delete",
                    modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text("Delete Run", fontWeight = FontWeight.Medium)
            }
        }

        item { Spacer(modifier = Modifier.height(Spacing.sm)) }
    }
    selectedBadge?.let { b ->
        live.airuncoach.airuncoach.ui.components.BadgeDetailSheet(
            badge = b,
            onDismiss = { selectedBadge = null },
            onViewRun = { id -> selectedBadge = null; onOpenRun(id) }
        )
    }
}

@Composable
private fun PersonalBestsCardFlagship(items: List<String>) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, Colors.warning),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Personal Bests", style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold), color = Colors.warning)
            BulletListFlagship(items, bulletColor = Colors.warning)
        }
    }
}

@Composable
private fun EmptyStateCardFlagship(text: String) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f))
    ) {
        Text(
            text = text,
            style = AppTextStyles.body,
            color = Colors.textSecondary,
            modifier = Modifier.padding(16.dp)
        )
    }
}

/* --------------------------------- DIALOGS -------------------------------- */

@Composable
private fun RenameDialogFlagship(
    runNameDraft: String,
    onDraftChange: (String) -> Unit,
    onSave: () -> Unit,
    onCancel: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onCancel,
        title = { Text("Rename Run", color = Colors.textPrimary) },
        text = {
            OutlinedTextField(
                value = runNameDraft,
                onValueChange = onDraftChange,
                placeholder = { Text("e.g., Morning tempo", color = Colors.textMuted) },
                singleLine = true,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedTextColor = Colors.textPrimary,
                    unfocusedTextColor = Colors.textPrimary,
                    focusedBorderColor = Colors.primary,
                    unfocusedBorderColor = Colors.border,
                    cursorColor = Colors.primary
                )
            )
        },
        confirmButton = { TextButton(onClick = onSave) { Text("Save", color = Colors.primary) } },
        dismissButton = { TextButton(onClick = onCancel) { Text("Cancel", color = Colors.textSecondary) } },
        containerColor = Colors.backgroundSecondary
    )
}

@Composable
private fun GarminEnrichmentLoadingModal() {
    // Semi-transparent overlay + centered loading card
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.5f))
            .clickable(enabled = false) { }, // Prevent dismissal
        contentAlignment = Alignment.Center
    ) {
        Card(
            modifier = Modifier
                .fillMaxWidth(0.85f)
                .background(Colors.backgroundSecondary, RoundedCornerShape(16.dp)),
            colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
            shape = RoundedCornerShape(16.dp)
        ) {
            Column(
                modifier = Modifier.padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                CircularProgressIndicator(
                    modifier = Modifier.size(48.dp),
                    strokeWidth = 4.dp,
                    color = Colors.primary
                )
                
                Spacer(modifier = Modifier.height(Spacing.lg))
                
                Text(
                    "Enriching Run with Garmin Data",
                    style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                    color = Colors.textPrimary,
                    textAlign = TextAlign.Center
                )
                
                Spacer(modifier = Modifier.height(Spacing.sm))
                
                Text(
                    "Syncing heart rate, cadence, elevation and other metrics from your Garmin device…",
                    style = AppTextStyles.body,
                    color = Colors.textSecondary,
                    textAlign = TextAlign.Center
                )
            }
        }
    }
}

@Composable
private fun GarminEnrichmentErrorDialog(
    errorMessage: String,
    onDismiss: () -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Garmin Sync Failed", color = Colors.textPrimary) },
        text = {
            Text(
                text = errorMessage,
                style = AppTextStyles.body,
                color = Colors.textSecondary
            )
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("OK", color = Colors.primary)
            }
        },
        containerColor = Colors.backgroundSecondary
    )
}

@Composable
private fun GarminReconnectDialog(onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Image(
                    painter = painterResource(id = R.drawable.ic_garmin_logo),
                    contentDescription = "Garmin",
                    modifier = Modifier.size(22.dp),
                    contentScale = ContentScale.Fit
                )
                Text("Garmin Reconnection Required", color = Colors.textPrimary)
            }
        },
        text = {
            Text(
                text = "Your Garmin connection has expired. To sync run data from your Garmin device, please reconnect Garmin in your Settings page.",
                style = AppTextStyles.body,
                color = Colors.textSecondary
            )
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("OK, I'll reconnect in Settings", color = Colors.primary)
            }
        },
        containerColor = Colors.backgroundSecondary
    )
}

/* --------------------------------- ERROR/LOADING --------------------------- */

@Composable
private fun CenterLoading(padding: PaddingValues) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .padding(padding),
        contentAlignment = Alignment.Center
    ) {
        CircularProgressIndicator(color = Colors.primary)
    }
}

@Composable
private fun ErrorViewFlagship(
    error: String,
    onBack: () -> Unit,
    onLogin: () -> Unit,
    onDelete: (() -> Unit)? = null
) {
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            modifier = Modifier.padding(Spacing.xl)
        ) {
            Text(
                text = "Error",
                style = AppTextStyles.h3.copy(fontWeight = FontWeight.ExtraBold),
                color = Colors.error
            )
            Spacer(modifier = Modifier.height(Spacing.md))
            Text(
                text = error,
                style = AppTextStyles.body,
                color = Colors.textSecondary,
                textAlign = TextAlign.Center
            )
            Spacer(modifier = Modifier.height(Spacing.lg))
            Button(
                onClick = if (error.contains("log in", ignoreCase = true)) onLogin else onBack,
                colors = ButtonDefaults.buttonColors(containerColor = Colors.primary),
                shape = RoundedCornerShape(14.dp)
            ) {
                Text(
                    text = if (error.contains("log in", ignoreCase = true)) "Log In" else "Go Back",
                    color = Colors.backgroundRoot,
                    style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold)
                )
            }
            // Only offer deletion when this isn't a sign-in problem — deleting a run
            // needs a valid session anyway, and the run is fine, it just can't be read.
            if (onDelete != null && !error.contains("log in", ignoreCase = true)) {
                Spacer(modifier = Modifier.height(Spacing.md))
                TextButton(onClick = onDelete) {
                    Text(
                        text = "Delete This Run",
                        color = Colors.error,
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold)
                    )
                }
            }
        }
    }
}

/* -------------------------------- GARMIN RECOGNITION --------------------------------- */

/** m:ss, or h:mm:ss past an hour. */
private fun formatEndTrimClock(totalSeconds: Int): String {
    val s = totalSeconds.coerceAtLeast(0)
    val h = s / 3600
    val m = (s % 3600) / 60
    val sec = s % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, sec) else "%d:%02d".format(m, sec)
}

/**
 * "Forgot to stop" card (server/run-end-trim.ts): the runner kept recording after they'd
 * finished, so the saved time/pace include a walk or standstill. Suggests trimming to the
 * detected finish; once trimmed, collapses to a one-line note with Undo.
 */
@Composable
private fun EndTrimCard(
    endTrim: live.airuncoach.airuncoach.network.model.RunEndTrimResponse,
    isBusy: Boolean,
    onApply: () -> Unit,
    onDismiss: () -> Unit,
    onUndo: () -> Unit,
) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        border = BorderStroke(1.dp, Colors.primary.copy(alpha = 0.45f))
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(Spacing.md),
            verticalArrangement = Arrangement.spacedBy(Spacing.sm)
        ) {
            val applied = endTrim.applied
            val suggestion = endTrim.suggestion
            if (endTrim.status == "applied" && applied != null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = "✂️ Trimmed ${formatEndTrimClock(applied.removedSeconds ?: 0)} recorded after you finished" +
                            (applied.originalDurationSec?.let { " (was ${formatEndTrimClock(it)}" } ?: "") +
                            (applied.originalAvgPace?.let { ", $it/km)" } ?: if (applied.originalDurationSec != null) ")" else ""),
                        style = AppTextStyles.small,
                        color = Colors.textSecondary,
                        modifier = Modifier.weight(1f)
                    )
                    TextButton(onClick = onUndo, enabled = !isBusy) {
                        Text("Undo", style = AppTextStyles.small.copy(fontWeight = FontWeight.Bold), color = Colors.primary)
                    }
                }
            } else if (suggestion != null) {
                val removed = formatEndTrimClock(suggestion.removedSeconds ?: 0)
                Text(
                    text = "Forgot to stop?",
                    style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                    color = Colors.textPrimary
                )
                Text(
                    text = (if (suggestion.tailKind == "walk") "Looks like you finished running at " else "Looks like you stopped moving at ") +
                        "${formatEndTrimClock(suggestion.newDurationSec ?: 0)} and kept recording for another $removed. " +
                        "Trim the run to when you actually finished?",
                    style = AppTextStyles.small,
                    color = Colors.textSecondary
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceEvenly
                ) {
                    EndTrimStat("Time", formatEndTrimClock(suggestion.newDurationSec ?: 0), suggestion.originalDurationSec?.let { formatEndTrimClock(it) })
                    EndTrimStat("Distance", "%.2f km".format(suggestion.newDistanceKm ?: 0.0), suggestion.originalDistanceKm?.let { "%.2f km".format(it) })
                    EndTrimStat("Avg pace", "${suggestion.newAvgPace ?: "--"}/km", suggestion.originalAvgPace?.let { "$it/km" })
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(Spacing.sm)
                ) {
                    OutlinedButton(
                        onClick = onDismiss,
                        enabled = !isBusy,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Text("Keep as recorded", style = AppTextStyles.small, color = Colors.textSecondary)
                    }
                    Button(
                        onClick = onApply,
                        enabled = !isBusy,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(10.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = Colors.primary)
                    ) {
                        if (isBusy) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.Black)
                        } else {
                            Text("Trim run", style = AppTextStyles.small.copy(fontWeight = FontWeight.Bold), color = Color.Black)
                        }
                    }
                }
            }
        }
    }
}

/** Under this a session never really got going; matches RunSessionScreen's Stop dialog. */
internal const val NO_DISTANCE_RUN_METERS = 50.0
private const val NO_DISTANCE_PREFS = "no_distance_runs_kept"

@Composable
private fun NoDistanceRunCard(isWalk: Boolean, onKeep: () -> Unit, onDiscard: () -> Unit) {
    val noun = if (isWalk) "walk" else "run"
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        border = BorderStroke(1.dp, Colors.primary.copy(alpha = 0.45f))
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(Spacing.md),
            verticalArrangement = Arrangement.spacedBy(Spacing.sm)
        ) {
            Text(
                text = "No distance recorded",
                style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                color = Colors.textPrimary
            )
            Text(
                text = "This $noun didn't cover any distance. Discard it, or keep it in your history?",
                style = AppTextStyles.small,
                color = Colors.textSecondary
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm)
            ) {
                OutlinedButton(
                    onClick = onKeep,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Text("Keep", style = AppTextStyles.small, color = Colors.textSecondary)
                }
                Button(
                    onClick = onDiscard,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Colors.error)
                ) {
                    Text("Discard", style = AppTextStyles.small.copy(fontWeight = FontWeight.Bold), color = Color.White)
                }
            }
        }
    }
}

@Composable
private fun EndTrimStat(label: String, value: String, was: String?) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(label.uppercase(), style = AppTextStyles.caption, color = Colors.textMuted)
        Text(value, style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
        if (was != null) {
            Text("was $was", style = AppTextStyles.caption, color = Colors.textMuted)
        }
    }
}

@Composable
private fun GarminEnrichCTACard(
    isEnriching: Boolean,
    isWaitingForSync: Boolean = false,
    onEnrich: () -> Unit
) {
    val subtitle = when {
        isWaitingForSync -> "Waiting for your Garmin to sync… (up to 30s)"
        else -> "Enrich this run with HR, HRV, sleep & recovery data"
    }

    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = Color(0xFF0D1B2A)),
        border = BorderStroke(1.dp, Color(0xFF1679C2).copy(alpha = 0.6f))
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.md, vertical = Spacing.md),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.sm)
        ) {
            Image(
                painter = painterResource(id = R.drawable.ic_garmin_logo),
                contentDescription = "Garmin Connect",
                modifier = Modifier.size(28.dp),
                contentScale = ContentScale.Fit
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Garmin data available",
                    style = AppTextStyles.body.copy(
                        fontWeight = FontWeight.Bold,
                        color = Color.White
                    )
                )
                Text(
                    text = subtitle,
                    style = AppTextStyles.caption.copy(
                        color = if (isWaitingForSync) Color(0xFF4FC3F7) else Color(0xFF8E9BAE)
                    )
                )
            }
            Button(
                onClick = onEnrich,
                enabled = !isEnriching && !isWaitingForSync,
                colors = ButtonDefaults.buttonColors(
                    containerColor = Color(0xFF1679C2),
                    disabledContainerColor = Color(0xFF1679C2).copy(alpha = 0.5f)
                ),
                shape = RoundedCornerShape(10.dp),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)
            ) {
                if (isEnriching || isWaitingForSync) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                        color = Color.White
                    )
                } else {
                    Text(
                        text = "Sync",
                        style = AppTextStyles.body.copy(
                            fontWeight = FontWeight.Bold,
                            color = Color.White
                        )
                    )
                }
            }
        }
    }
}

@Composable
private fun GarminWaitingForSyncModal() {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.55f)),
        contentAlignment = Alignment.Center
    ) {
        Card(
            shape = RoundedCornerShape(20.dp),
            colors = CardDefaults.cardColors(containerColor = Color(0xFF0D1B2A)),
            modifier = Modifier.padding(horizontal = 32.dp)
        ) {
            Column(
                modifier = Modifier.padding(Spacing.xl),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(Spacing.md)
            ) {
                CircularProgressIndicator(color = Color(0xFF1679C2))
                Text(
                    text = "Waiting for Garmin sync…",
                    style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold, color = Color.White)
                )
                Text(
                    text = "Checking every 5 seconds for up to 30 seconds",
                    style = AppTextStyles.caption.copy(color = Color(0xFF8E9BAE)),
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center
                )
            }
        }
    }
}

@Composable
private fun GarminSyncPendingDialog(onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Color(0xFF0D1B2A),
        title = {
            Text(
                text = "Garmin sync pending",
                style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold, color = Color.White)
            )
        },
        text = {
            Text(
                text = "It doesn't look like Garmin has sent us the data for this run yet.\n\nOnce we receive the data from this session we'll send you a notification that your run has been enriched with Garmin data — including your heart rate, HRV, cadence, elevation, and recovery metrics.",
                style = AppTextStyles.body.copy(color = Color(0xFF8E9BAE))
            )
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Got it", color = Color(0xFF1679C2))
            }
        }
    )
}

@Composable
private fun GarminPoweredByBadge(text: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.md, vertical = Spacing.xs),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Image(
            painter = painterResource(id = R.drawable.ic_garmin_logo),
            contentDescription = "Garmin Connect",
            modifier = Modifier.size(20.dp),
            contentScale = ContentScale.Fit
        )
        Spacer(modifier = Modifier.width(6.dp))
        Text(
            text = text,
            style = AppTextStyles.caption.copy(
                fontSize = 11.sp,
                color = Color(0xFF8E9BAE),
                letterSpacing = 0.3.sp
            )
        )
    }
}

/* -------------------------------- HELPERS --------------------------------- */

private fun shareRunText(context: Context, session: RunSession?) {
    val msg = buildShareMessage(session)
    val shareIntent = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, msg)
    }
    context.startActivity(Intent.createChooser(shareIntent, "Share run"))
}

private fun buildShareMessage(session: RunSession?): String {
    if (session == null) return "Tracked with Ai Run Coach!"
    val distance = String.format(Locale.US, "%.2f", session.getDistanceInKm())
    val duration = formatDuration(session.duration)
    val pace = session.averagePace?.replace("/km", "") ?: "--:--"
    return "I just completed a $distance km run in $duration! Average pace: $pace/km. Tracked with Ai Run Coach!"
}

/**
 * Optional: share a bitmap of a Composable “card”.
 * You can wire this later if you want true “share image”.
 */
private fun viewToBitmap(view: View): Bitmap {
    // If you embed a ComposeView, you can call drawToBitmap() directly.
    // This helper stays here for future wiring.
    return view.drawToBitmap()
}

private fun formatDuration(millis: Long): String {
    val seconds = millis / 1000
    val minutes = seconds / 60
    val hours = minutes / 60
    return if (hours > 0) {
        String.format(Locale.US, "%d:%02d:%02d", hours, minutes % 60, seconds % 60)
    } else {
        String.format(Locale.US, "%d:%02d", minutes, seconds % 60)
    }
}

private fun formatPaceSeconds(secondsPerKm: Long): String {
    val s = secondsPerKm.coerceAtLeast(0)
    val m = s / 60
    val sec = s % 60
    return String.format(Locale.US, "%d:%02d", m, sec)
}

/**
 * Best instantaneous pace from the smoothed pace chart series, GPS speed data,
 * or km splits (in that priority order).
 *
 * "Best" means the fastest pace the runner hit during the run — NOT the best
 * km-average.  A runner doing 7:22/km average may have hit 5:50/km for a burst.
 * The pace chart series is already smoothed/filtered so this won't pick up GPS spikes.
 */
private fun getBestInstantPace(
    paceSeries: LabeledSeries,
    routePoints: List<LocationPoint>,
    kmSplits: List<KmSplit>
): String {
    // Priority 1: fastest point on the smoothed pace chart (already spike-filtered)
    val bestFromChart = paceSeries.y.filter { it > 0 }.minOrNull()
    if (bestFromChart != null && bestFromChart >= 120.0) {
        return "${formatPaceSeconds(bestFromChart.toLong())}/km"
    }

    // Priority 2: fastest speed reading from GPS route points (with 5th percentile to avoid spikes)
    val speeds = routePoints.mapNotNull { it.speed }.filter { it > 0.5f }
    if (speeds.size >= 10) {
        val sorted = speeds.sortedDescending()
        val p95Speed = sorted[(sorted.size * 0.05).toInt().coerceIn(0, sorted.lastIndex)]
        val bestPaceSec = (1000.0 / p95Speed).toLong().coerceIn(120, 900)
        return "${formatPaceSeconds(bestPaceSec)}/km"
    }

    // Priority 3: fallback to best km split
    return getBestKmSplitPace(kmSplits)
}

private fun getBestKmSplitPace(splits: List<KmSplit>): String {
    return if (splits.isNotEmpty()) {
        val best = splits.minByOrNull { it.time }
        best?.pace?.let { raw ->
            // Handle both "M:SS" format and raw seconds (e.g., "442")
            val display = if (raw.contains(":")) {
                raw.replace("/km", "")
            } else {
                // Raw seconds string — convert to M:SS
                val totalSec = raw.toIntOrNull()
                if (totalSec != null && totalSec > 0) {
                    "${totalSec / 60}:${(totalSec % 60).toString().padStart(2, '0')}"
                } else raw
            }
            "$display/km"
        } ?: "—"
    } else "—"
}

/**
 * Formats a KmSplit pace value for display. Handles both:
 * - "M:SS" format (from server transform): "7:22" → "7:22 /km"
 * - Raw seconds string (legacy/cached): "442" → "7:22 /km"
 */
private fun formatKmSplitPace(pace: String): String {
    if (pace.contains("/km")) return pace
    if (pace.contains(":")) return "$pace /km"
    // Raw seconds — convert to M:SS
    val totalSec = pace.toIntOrNull()
    return if (totalSec != null && totalSec > 0) {
        "${totalSec / 60}:${(totalSec % 60).toString().padStart(2, '0')} /km"
    } else {
        "$pace /km"
    }
}

private fun effortLabelFromScore(score: Int): String {
    return when {
        score >= 85 -> "Max effort"
        score >= 70 -> "Hard effort"
        score >= 55 -> "Moderate effort"
        score >= 40 -> "Easy effort"
        else -> "Very easy effort"
    }
}

private fun paceDeltaString(lastPace: String, currentPace: String?): String? {
    val cur = currentPace ?: return null
    val lastSec = paceStringToSeconds(lastPace) ?: return null
    val curSec = paceStringToSeconds(cur) ?: return null
    val diff = curSec - lastSec // positive = slower, negative = faster
    val abs = kotlin.math.abs(diff)
    val mm = abs / 60
    val ss = abs % 60
    return if (diff < 0) "▲ ${mm}:${ss.toString().padStart(2, '0')} faster /km"
    else if (diff > 0) "▼ ${mm}:${ss.toString().padStart(2, '0')} slower /km"
    else "• same pace"
}

private fun paceStringToSeconds(pace: String): Int? {
    // accepts "5:12/km" or "5:12"
    val clean = pace.replace("/km", "").trim()
    val parts = clean.split(":")
    if (parts.size != 2) return null
    val m = parts[0].toIntOrNull() ?: return null
    val s = parts[1].toIntOrNull() ?: return null
    return (m * 60 + s)
}

/* ------------------------- SERIES BUILDERS (PACE/ELEV) ---------------------- */

private fun buildPaceSeriesVico2(
    routePoints: List<LocationPoint>,
    kmSplits: List<KmSplit>,
    mode: ChartMode
): LabeledSeries {

    if (kmSplits.size < 2) {
        return LabeledSeries(emptyList(), emptyList(), emptyList())
    }

    val x = mutableListOf<Double>()
    val y = mutableListOf<Double>()
    val labels = mutableListOf<String>()

    var cumulativeSec = 0.0

    kmSplits.forEachIndexed { index, split ->
        val sec = (split.time / 1000.0).coerceAtLeast(1.0)
        cumulativeSec += sec

        x.add(index.toDouble())
        y.add(sec)

        val label = if (mode == ChartMode.Time) {
            val minutes = cumulativeSec / 60.0
            String.format(Locale.US, "%.0f", minutes)
        } else {
            (index + 1).toString()
        }

        labels.add(label)
    }

    return LabeledSeries(x, y, labels)
}

/* ==================== STRUGGLE POINT ANALYSIS SECTION ==================== */

@Composable
private fun StrugglePointAnalysisSection(
    strugglePoints: List<StrugglePoint>,
    onComment: (String, String) -> Unit,
    onDismiss: (String, DismissReason) -> Unit,
    onRestore: (String) -> Unit
) {
    val relevant = strugglePoints.filter { it.isRelevant }
    val dismissed = strugglePoints.filter { !it.isRelevant }
    var showDismissed by remember { mutableStateOf(false) }

    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth(),
        border = BorderStroke(1.dp, Colors.warning.copy(alpha = 0.4f))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            // Header
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("⚠️", style = AppTextStyles.h3)
                    Spacer(modifier = Modifier.width(8.dp))
                    Column {
                        Text(
                            "Struggle Point Analysis",
                            style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold),
                            color = Colors.textPrimary
                        )
                        Text(
                            "${relevant.size} detected • ${dismissed.size} dismissed",
                            style = AppTextStyles.caption,
                            color = Colors.textMuted
                        )
                    }
                }
                // Summary badge
                Box(
                    modifier = Modifier
                        .background(Colors.warning.copy(alpha = 0.15f), RoundedCornerShape(999.dp))
                        .border(1.dp, Colors.warning.copy(alpha = 0.3f), RoundedCornerShape(999.dp))
                        .padding(horizontal = 10.dp, vertical = 4.dp)
                ) {
                    Text(
                        "${strugglePoints.size} total",
                        style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
                        color = Colors.warning
                    )
                }
            }

            Text(
                "Moments where your pace dropped significantly. Add context to help your AI coach understand why.",
                style = AppTextStyles.small,
                color = Colors.textSecondary
            )

            // Relevant struggle points
            relevant.forEachIndexed { index, point ->
                StrugglePointCard(
                    point = point,
                    index = index + 1,
                    onComment = onComment,
                    onDismiss = onDismiss
                )
            }

            // Dismissed struggle points (collapsible)
            if (dismissed.isNotEmpty()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .clickable { showDismissed = !showDismissed }
                        .padding(vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        "Dismissed (${dismissed.size})",
                        style = AppTextStyles.caption.copy(fontWeight = FontWeight.SemiBold),
                        color = Colors.textMuted,
                        modifier = Modifier.weight(1f)
                    )
                    Icon(
                        imageVector = if (showDismissed) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                        contentDescription = null,
                        tint = Colors.textMuted,
                        modifier = Modifier.size(18.dp)
                    )
                }

                AnimatedVisibility(visible = showDismissed, enter = fadeIn(), exit = fadeOut()) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        dismissed.forEach { point ->
                            DismissedStrugglePointRow(
                                point = point,
                                onRestore = onRestore
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun StrugglePointCard(
    point: StrugglePoint,
    index: Int,
    onComment: (String, String) -> Unit,
    onDismiss: (String, DismissReason) -> Unit
) {
    // Start collapsed if comment is already saved, otherwise start expanded
    var expanded by remember { mutableStateOf(point.userComment.isNullOrBlank()) }
    var commentDraft by remember(point.userComment) { mutableStateOf(point.userComment ?: "") }
    var showDismissOptions by remember { mutableStateOf(false) }

    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundTertiary.copy(alpha = 0.3f)),
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, Colors.warning.copy(alpha = 0.25f))
    ) {
        Column(modifier = Modifier.padding(12.dp)) {
            // Main row — always visible
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .clickable { expanded = !expanded },
                verticalAlignment = Alignment.CenterVertically
            ) {
                // Index circle
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .background(Colors.warning.copy(alpha = 0.2f), CircleShape)
                        .border(1.dp, Colors.warning.copy(alpha = 0.4f), CircleShape),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        "$index",
                        style = AppTextStyles.caption.copy(fontWeight = FontWeight.ExtraBold),
                        color = Colors.warning
                    )
                }

                Spacer(modifier = Modifier.width(10.dp))

                Column(modifier = Modifier.weight(1f)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            String.format(Locale.US, "%.2f km", point.distanceMeters / 1000.0),
                            style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                            color = Colors.textPrimary
                        )
                        // Pace drop badge
                        Box(
                            modifier = Modifier
                                .background(Colors.error.copy(alpha = 0.15f), RoundedCornerShape(999.dp))
                                .padding(horizontal = 8.dp, vertical = 2.dp)
                        ) {
                            Text(
                                "↓ ${String.format(Locale.US, "%.0f", point.paceDropPercent)}%",
                                style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
                                color = Colors.error
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(2.dp))

                    // Pace comparison
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(
                            "${point.paceAtStruggle}/km",
                            style = AppTextStyles.caption,
                            color = Colors.error
                        )
                        Text("vs", style = AppTextStyles.caption, color = Colors.textMuted)
                        Text(
                            "${point.baselinePace}/km baseline",
                            style = AppTextStyles.caption,
                            color = Color(0xFF4CAF50)
                        )
                    }

                    // Additional context
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        if (point.heartRate != null && point.heartRate > 0) {
                            Text(
                                "❤️ ${point.heartRate} bpm",
                                style = AppTextStyles.caption,
                                color = Colors.textMuted
                            )
                        }
                        if (point.currentGrade != null && abs(point.currentGrade) > 1.0) {
                            Text(
                                "⛰️ ${String.format(Locale.US, "%.1f", point.currentGrade)}% grade",
                                style = AppTextStyles.caption,
                                color = Colors.textMuted
                            )
                        }
                    }

                    // Show saved comment if present (locked state indicator)
                    if (!point.userComment.isNullOrBlank() && !expanded) {
                        Spacer(modifier = Modifier.height(4.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                "💬 ${point.userComment}",
                                style = AppTextStyles.caption,
                                color = Colors.primary,
                                modifier = Modifier.weight(1f)
                            )
                            Text(
                                "🔒",
                                style = AppTextStyles.caption
                            )
                        }
                    }
                }

                Icon(
                    imageVector = if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                    contentDescription = "Expand",
                    tint = Colors.textMuted,
                    modifier = Modifier.size(20.dp)
                )
            }

            // Expanded section: comment input + dismiss options
            AnimatedVisibility(visible = expanded, enter = fadeIn(), exit = fadeOut()) {
                Column(
                    modifier = Modifier.padding(top = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    // Comment input
                    OutlinedTextField(
                        value = commentDraft,
                        onValueChange = { commentDraft = it },
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 56.dp),
                        placeholder = {
                            Text(
                                "Why did you slow down here? (e.g. traffic light, stitch, hill...)",
                                color = Colors.textMuted,
                                style = AppTextStyles.caption
                            )
                        },
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedTextColor = Colors.textPrimary,
                            unfocusedTextColor = Colors.textPrimary,
                            focusedBorderColor = Colors.primary.copy(alpha = 0.6f),
                            unfocusedBorderColor = Colors.border,
                            cursorColor = Colors.primary,
                            focusedContainerColor = Colors.backgroundSecondary,
                            unfocusedContainerColor = Colors.backgroundSecondary,
                        ),
                        shape = RoundedCornerShape(10.dp),
                        textStyle = AppTextStyles.caption
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        // Save/Update comment button
                        Button(
                            onClick = {
                                onComment(point.id, commentDraft)
                                expanded = false
                            },
                            enabled = commentDraft.isNotBlank(),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = Colors.primary,
                                disabledContainerColor = Colors.primary.copy(alpha = 0.3f)
                            ),
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.weight(1f),
                            contentPadding = PaddingValues(vertical = 8.dp)
                        ) {
                            Text(
                                if (point.userComment.isNullOrBlank()) "Save Comment" else "Update Comment",
                                style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
                                color = Colors.backgroundRoot
                            )
                        }

                        // Dismiss button
                        OutlinedButton(
                            onClick = { showDismissOptions = !showDismissOptions },
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.weight(1f),
                            contentPadding = PaddingValues(vertical = 8.dp),
                            border = ButtonDefaults.outlinedButtonBorder.copy(
                                brush = SolidColor(Colors.textMuted.copy(alpha = 0.5f))
                            )
                        ) {
                            Text(
                                "Mark Irrelevant",
                                style = AppTextStyles.caption.copy(fontWeight = FontWeight.SemiBold),
                                color = Colors.textSecondary
                            )
                        }
                    }

                    // Dismiss reason chips
                    AnimatedVisibility(visible = showDismissOptions) {
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(
                                "Why was this not a real struggle?",
                                style = AppTextStyles.caption,
                                color = Colors.textMuted
                            )
                            // Chip flow
                            val reasons = DismissReason.entries
                            val rows = reasons.chunked(3)
                            rows.forEach { rowReasons ->
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    rowReasons.forEach { reason ->
                                        Box(
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(999.dp))
                                                .background(Colors.backgroundSecondary)
                                                .border(
                                                    1.dp,
                                                    Colors.textMuted.copy(alpha = 0.3f),
                                                    RoundedCornerShape(999.dp)
                                                )
                                                .clickable { onDismiss(point.id, reason) }
                                                .padding(horizontal = 10.dp, vertical = 6.dp)
                                        ) {
                                            Text(
                                                reason.getDisplayText(),
                                                style = AppTextStyles.caption,
                                                color = Colors.textSecondary
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DismissedStrugglePointRow(
    point: StrugglePoint,
    onRestore: (String) -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(Colors.backgroundTertiary.copy(alpha = 0.15f))
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                String.format(Locale.US, "%.2f km — ${point.paceAtStruggle}/km", point.distanceMeters / 1000.0),
                style = AppTextStyles.caption,
                color = Colors.textMuted
            )
            point.dismissReason?.let {
                Text(
                    "Reason: ${it.getDisplayText()}",
                    style = AppTextStyles.caption.copy(fontSize = 10.sp),
                    color = Colors.textMuted.copy(alpha = 0.7f)
                )
            }
        }
        TextButton(
            onClick = { onRestore(point.id) },
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
        ) {
            Text(
                "Restore",
                style = AppTextStyles.caption.copy(fontWeight = FontWeight.SemiBold),
                color = Colors.primary
            )
        }
    }
}

/**
 * Collapsible section header for graph categories.
 * Used to organize graphs into logical groupings (Heart Rate, Running Dynamics, etc.)
 */
@Composable
private fun GraphSectionHeader(
    title: String,
    expanded: Boolean,
    onToggle: () -> Unit
) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onToggle() },
        colors = CardDefaults.cardColors(
            containerColor = Colors.backgroundSecondary
        ),
        shape = RoundedCornerShape(12.dp)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.md, vertical = Spacing.sm),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                title,
                style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                color = Colors.textPrimary,
                modifier = Modifier.weight(1f)
            )
            
            Icon(
                imageVector = if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                contentDescription = if (expanded) "Collapse $title" else "Expand $title",
                tint = Colors.textSecondary,
                modifier = Modifier.size(24.dp)
            )
        }
    }
}
