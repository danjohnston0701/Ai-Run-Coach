package live.airuncoach.airuncoach.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.DirectionsRun
import androidx.compose.material.icons.filled.Watch
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import live.airuncoach.airuncoach.data.SessionManager
import live.airuncoach.airuncoach.utils.TargetDistance
import kotlin.math.roundToInt
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalContext
import androidx.hilt.navigation.compose.hiltViewModel
import coil.compose.AsyncImage
import coil.request.ImageRequest
import live.airuncoach.airuncoach.R
import live.airuncoach.airuncoach.domain.model.GarminConnection
import live.airuncoach.airuncoach.domain.model.Goal
import live.airuncoach.airuncoach.domain.model.RunSession
import live.airuncoach.airuncoach.domain.model.WeatherData
import live.airuncoach.airuncoach.ui.components.GarminAttributionBadge
import live.airuncoach.airuncoach.ui.components.GarminBadgeStyle
import live.airuncoach.airuncoach.ui.components.TargetTimeCard
import live.airuncoach.airuncoach.ui.components.TodayWorkoutCard
import live.airuncoach.airuncoach.ui.components.WorkoutCardStatus
import live.airuncoach.airuncoach.ui.theme.AppTextStyles
import live.airuncoach.airuncoach.network.model.TrainingLoadResponse
import live.airuncoach.airuncoach.ui.theme.BorderRadius
import live.airuncoach.airuncoach.ui.theme.Colors
import live.airuncoach.airuncoach.ui.theme.Spacing
import live.airuncoach.airuncoach.util.AppAnalytics
import live.airuncoach.airuncoach.util.WorkoutHolder
import live.airuncoach.airuncoach.util.WorkoutPlanContext
import live.airuncoach.airuncoach.viewmodel.DashboardViewModel
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun DashboardScreen(
    onNavigateToRouteGeneration: () -> Unit = {},
    onNavigateToFreeRunSetup: () -> Unit = {},
    onNavigateToRunSession: () -> Unit = {},
    onNavigateToPreviousRuns: () -> Unit = {},
    onNavigateToGoals: () -> Unit = {},
    onNavigateToProfile: () -> Unit = {},
    onNavigateToHistory: () -> Unit = {},
    onNavigateToLocationPermission: () -> Unit = {},
    onCreateGoal: () -> Unit = {},
    onNavigateToWorkoutDetail: () -> Unit = {},
    onNavigateToColorOSSetup: () -> Unit = {},
    onNavigateToSubscription: () -> Unit = {},  // free-trial plan: unlock the locked sessions
    viewModel: DashboardViewModel = hiltViewModel(),
    // Key to trigger refresh when returning from other screens
    refreshKey: Int = 0
) {
    val user by viewModel.user.collectAsState()
    val garminConnection by viewModel.garminConnection.collectAsState()
    val weatherData by viewModel.weatherData.collectAsState()
    val goals by viewModel.goals.collectAsState()
    val currentTime by viewModel.currentTime.collectAsState()
    val targetDistance by viewModel.targetDistance.collectAsState()
    val isTargetTimeEnabled by viewModel.isTargetTimeEnabled.collectAsState()
    val targetHours by viewModel.targetHours.collectAsState()
    val targetMinutes by viewModel.targetMinutes.collectAsState()
    val targetSeconds by viewModel.targetSeconds.collectAsState()
    val hasLocationPermission by viewModel.hasLocationPermission.collectAsState()
    val recentRun by viewModel.recentRun.collectAsState()
    val isAiCoachEnabled by viewModel.isAiCoachEnabled.collectAsState()
    val activeRunSession by viewModel.activeRunSession.collectAsState()
    val trainingLoad by viewModel.trainingLoad.collectAsState()
    val weeklyLoad by viewModel.weeklyLoad.collectAsState()
    val hasPendingWatchSync by viewModel.hasPendingWatchSync.collectAsState()
    val watchReady by viewModel.watchReady.collectAsState()
    val todayActivePlans by viewModel.todayActivePlans.collectAsState()
    val showOemBatteryPrompt by viewModel.showOemBatteryPrompt.collectAsState()
    val oemBatteryPromptIsUrgent by viewModel.oemBatteryPromptIsUrgent.collectAsState()
    val isKeyboardVisible = WindowInsets.isImeVisible
    val density = LocalDensity.current
    val context = LocalContext.current
    val bottomContentPadding = if (isKeyboardVisible) {
        with(density) { WindowInsets.ime.getBottom(this).toDp() }
    } else {
        Spacing.lg
    }

    // Optimize: Only load data once when screen is first shown
    LaunchedEffect(Unit) {
        viewModel.fetchRecentRun()
        viewModel.refreshGoals()
        viewModel.refreshWeeklyLoad()
        viewModel.checkLocationPermission()
        AppAnalytics.logEvent(context, AppAnalytics.Event.DASHBOARD_REACHED)
    }

    // Refresh runs when returning from other screens (e.g., after completing a run)
    LaunchedEffect(refreshKey) {
        if (refreshKey > 0) {
            viewModel.fetchRecentRun()
            viewModel.refreshWeeklyLoad()
        }
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(Colors.backgroundRoot)
            .padding(top = Spacing.lg),
        contentPadding = PaddingValues(bottom = bottomContentPadding)
    ) {
        // Active Run Banner (if run is in progress)
        val activeRun = activeRunSession
        if (activeRun != null && activeRun.isActive) {
            item {
                ActiveRunBanner(
                    runSession = activeRun,
                    onResumeRun = onNavigateToRunSession
                )
            }
            item { Spacer(modifier = Modifier.height(Spacing.md)) }
        }
        
        // Offline watch run sync banner — only shown when the watch reports a
        // pending offline batch. Disappears automatically once sync completes.
        if (hasPendingWatchSync) {
            item {
                WatchSyncBanner()
                Spacer(modifier = Modifier.height(Spacing.sm))
            }
        }

        item { 
            WelcomeSection(
                userName = user?.name,
                profilePicUrl = user?.profilePic,
                aiCoachName = user?.coachName,
                sessionType = user?.defaultSessionType ?: "RUN",
                onProfileClick = onNavigateToProfile
            )
        }
        item { Spacer(modifier = Modifier.height(Spacing.xl)) }
        
        // Only show Garmin card if device is connected
        garminConnection?.let {
            item { GarminConnectionCard(connection = it) }
            item { Spacer(modifier = Modifier.height(Spacing.md)) }
        }
        item { GoalCard(goal = goals.firstOrNull(), onClick = onNavigateToGoals, onAddGoal = onCreateGoal) }
        item { Spacer(modifier = Modifier.height(Spacing.md)) }
        // Weekly training load — hidden until there's a run this week (iOS WeeklyTrainingLoadCard)
        weeklyLoad?.takeIf { it.totalKm > 0 }?.let { load ->
            item { WeeklyTrainingLoadCard(totalKm = load.totalKm, runCount = load.runs) }
            item { Spacer(modifier = Modifier.height(Spacing.md)) }
        }
        item { 
            val weather = weatherData
            if (weather != null) {
                TimeAndWeatherBar(time = currentTime, weather = weather)
            } else {
                NoWeatherDataBar(time = currentTime)
            }
        }
        item { Spacer(modifier = Modifier.height(Spacing.xl)) }
        
        // Today's AI Plan Sessions (if any are scheduled and not completed)
        if (todayActivePlans.isNotEmpty()) {
            item {
                val (plan, todayWorkout) = todayActivePlans.first()
                todayWorkout?.workout?.takeIf { it.locked && !it.isCompleted }?.let {
                    // Past a free-trial plan's free sessions (server/plan-trial-cap.ts)
                    live.airuncoach.airuncoach.ui.components.LockedTodayCard(onUpgrade = onNavigateToSubscription)
                }
                todayWorkout?.workout?.takeUnless { it.locked && !it.isCompleted }?.let { workout ->
                    // Determine the status (today vs overdue)
                    val isActuallyToday = todayWorkout.isToday
                    val isOverdue = todayWorkout.isOverdue
                    val status = when {
                        isOverdue && !workout.isCompleted -> WorkoutCardStatus.OVERDUE
                        else -> WorkoutCardStatus.TODAY
                    }

                    TodayWorkoutCard(
                        workout = workout,
                        isLoading = false,
                        status = status,
                        onPrepare = {
                            WorkoutHolder.currentWorkout = workout
                            WorkoutHolder.planContext = WorkoutPlanContext(
                                planId     = plan.id,
                                goalType   = plan.goalType,
                                weekNumber = plan.currentWeek,
                                totalWeeks = plan.totalWeeks
                            )
                            onNavigateToWorkoutDetail()
                        },
                        onComplete = {
                            viewModel.markWorkoutComplete(workout.id)
                        },
                        onViewDetail = {
                            WorkoutHolder.currentWorkout = workout
                            WorkoutHolder.planContext = WorkoutPlanContext(
                                planId     = plan.id,
                                goalType   = plan.goalType,
                                weekNumber = plan.currentWeek,
                                totalWeeks = plan.totalWeeks
                            )
                            onNavigateToWorkoutDetail()
                        }
                    )
                }
            }
            item { Spacer(modifier = Modifier.height(Spacing.xl)) }
        }
        
        // Location permission warning
        if (!hasLocationPermission) {
            item { LocationPermissionWarning(onNavigateToLocationPermission) }
            item { Spacer(modifier = Modifier.height(Spacing.md)) }
        }
        item {
            // Read once per screen entry: the user changes these in Personal Details and comes back.
            val sessionManager = remember { SessionManager(context) }
            TargetDistanceSection(
                distance = targetDistance,
                decimals = sessionManager.targetDistanceDecimals(),
                range = sessionManager.targetDistanceRange(),
                onDistanceChanged = viewModel::onDistanceChanged
            )
        }
        item { Spacer(modifier = Modifier.height(Spacing.md)) }
        item { 
            TargetTimeCard(
                isEnabled = isTargetTimeEnabled,
                onEnabledChange = viewModel::onTargetTimeToggled,
                hours = targetHours,
                minutes = targetMinutes,
                seconds = targetSeconds,
                onHoursChange = viewModel::onTargetHoursChanged,
                onMinutesChange = viewModel::onTargetMinutesChanged,
                onSecondsChange = viewModel::onTargetSecondsChanged
            )
        }
        item { Spacer(modifier = Modifier.height(Spacing.md)) }
        // AI Coach Toggle
        item {
            AiCoachToggle(
                isEnabled = isAiCoachEnabled,
                onToggle = viewModel::toggleAiCoach
            )
        }
        item { Spacer(modifier = Modifier.height(Spacing.sm)) }
        item { 
            val activeRun = activeRunSession
            val hasActiveRun = activeRun != null && activeRun.isActive
            ActionButtons(
                sessionType = user?.defaultSessionType ?: "RUN",
                watchReady = watchReady,
                onMapMyRun = onNavigateToRouteGeneration,
                onRunWithoutRoute = onNavigateToFreeRunSetup,
                isEnabled = hasLocationPermission && !hasActiveRun
            )
        }
        item { Spacer(modifier = Modifier.height(Spacing.md)) }
        // Training Load & Recovery card - Now displayed in Run Summary Data tab instead
        // if (trainingLoad != null && trainingLoad!!.status != "no_data") {
        //     item {
        //         TrainingLoadCard(trainingLoad = trainingLoad!!)
        //     }
        //     item { Spacer(modifier = Modifier.height(Spacing.md)) }
        // }
        item {
            PreviousRunsCard(
                recentRun = recentRun,
                onClick = onNavigateToPreviousRuns,
                garminDeviceModel = garminConnection?.deviceName ?: garminConnection?.deviceModel
            )
        }
        item { Spacer(modifier = Modifier.height(Spacing.xxl)) }
    }

    // One-time nudge for ColorOS (Oppo/OnePlus/Realme) devices — shown here on the dashboard,
    // not mid-run, so there's actually time to go set it up before starting. Routes to a
    // dedicated step-by-step screen (ColorOSSetupScreen) rather than firing a deep link
    // straight from the dialog, so the user gets clear instructions for every step instead of
    // being dropped into a settings screen with no context.
    if (showOemBatteryPrompt) {
        AlertDialog(
            onDismissRequest = { viewModel.dismissOemBatteryPrompt() },
            title = { Text(if (oemBatteryPromptIsUrgent) "Your last session got interrupted" else "Reliable tracking on your phone") },
            text = {
                Text(
                    if (oemBatteryPromptIsUrgent) {
                        "Your phone stopped the app in the background during your last session — that's your phone " +
                            "manufacturer's own background-restriction settings, separate from Android's. It'll keep " +
                            "happening until this is fixed. We'll walk you through it — it only takes a minute."
                    } else {
                        "Your phone's manufacturer has its own background-restriction settings, separate from Android's — " +
                            "if left on the default, it can throttle GPS and Bluetooth partway through a run. " +
                            "We'll walk you through fixing it — it only takes a minute."
                    }
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        viewModel.dismissOemBatteryPrompt()
                        onNavigateToColorOSSetup()
                    }
                ) { Text("Set up now") }
            },
            dismissButton = {
                TextButton(onClick = { viewModel.dismissOemBatteryPrompt() }) { Text("Not now") }
            }
        )
    }
}

/**
 * Subtle banner shown while an offline watch run is being synced to the server.
 * Appears only when [DashboardViewModel.hasPendingWatchSync] is true; disappears
 * automatically when the watch confirms upload via "syncComplete".
 */
@Composable
fun WatchSyncBanner() {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg),
        shape = RoundedCornerShape(BorderRadius.md),
        colors = CardDefaults.cardColors(
            containerColor = Colors.primary.copy(alpha = 0.15f)
        )
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.md, vertical = Spacing.sm),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = Icons.Default.Watch,
                contentDescription = "Syncing",
                tint = Colors.primary,
                modifier = Modifier.size(20.dp)
            )
            Spacer(modifier = Modifier.width(Spacing.sm))
            Column {
                Text(
                    text = "Offline run detected from watch",
                    color = Colors.primary,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 13.sp
                )
                Text(
                    text = "Open the Ai Run Coach watch app to sync your run",
                    color = Colors.textSecondary,
                    fontSize = 11.sp
                )
            }
        }
    }
}

@Composable
fun ActiveRunBanner(runSession: RunSession, onResumeRun: () -> Unit) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg)
            .clickable(onClick = onResumeRun),
        shape = RoundedCornerShape(BorderRadius.md),
        colors = CardDefaults.cardColors(
            containerColor = Colors.primary.copy(alpha = 0.2f)
        )
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(Spacing.lg),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.weight(1f)
            ) {
                // Pulsing indicator
                Box(
                    modifier = Modifier
                        .size(12.dp)
                        .clip(CircleShape)
                        .background(Colors.success)
                )
                
                Spacer(modifier = Modifier.width(Spacing.md))
                
                Column {
                    Text(
                        text = if (runSession.sessionType == "walk") "WALK IN PROGRESS" else "RUN IN PROGRESS",
                        style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
                        color = Colors.primary
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Row {
                        Text(
                            text = runSession.getFormattedDuration(),
                            style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                            color = Colors.textPrimary
                        )
                        Text(
                            text = " • ${String.format("%.2f", runSession.distance / 1000)} km",
                            style = AppTextStyles.body,
                            color = Colors.textSecondary
                        )
                    }
                }
            }
            
            Button(
                onClick = onResumeRun,
                colors = ButtonDefaults.buttonColors(
                    containerColor = Colors.primary,
                    contentColor = Colors.buttonText
                ),
                shape = RoundedCornerShape(BorderRadius.sm),
                modifier = Modifier.height(40.dp)
            ) {
                Text(
                    text = "Resume →",
                    style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold)
                )
            }
        }
    }
}

@Composable
fun WelcomeSection(userName: String?, profilePicUrl: String?, aiCoachName: String?, sessionType: String = "RUN", onProfileClick: () -> Unit) {
    val context = LocalContext.current
    val sessionTypeLabel = if (sessionType.equals("walk", ignoreCase = true)) "walk" else "run"
    
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column {
            Text(
                text = userName?.uppercase() ?: "RUNNER",
                style = AppTextStyles.h2.copy(fontWeight = FontWeight.Bold),
                color = Colors.primary
            )
            Text(
                text = "Welcome, Plan your $sessionTypeLabel with ${aiCoachName ?: "your AI Coach"}",
                style = AppTextStyles.body,
                color = Colors.textSecondary
            )
        }
        // User Avatar - Profile Image or Default Icon (Clickable)
        // TODO: Re-enable profile pic once design is finalized
        /*
        Box(
            modifier = Modifier
                .size(70.dp)
                .clip(CircleShape)
                .background(Colors.primary.copy(alpha = 0.2f))
                .border(3.dp, Colors.primary, CircleShape)
                .clickable { onProfileClick() },
            contentAlignment = Alignment.Center
        ) {
            if (!profilePicUrl.isNullOrBlank()) {
                // Load actual profile image from URL (Neon database)
                AsyncImage(
                    model = ImageRequest.Builder(context)
                        .data(profilePicUrl)
                        .crossfade(true)
                        .build(),
                    contentDescription = "User Profile Picture",
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                    error = painterResource(id = R.drawable.icon_profile_vector), // Fallback if image fails to load
                    placeholder = painterResource(id = R.drawable.icon_profile_vector) // Show while loading
                )
            } else {
                // Default profile icon when no image URL set
                Icon(
                    painter = painterResource(id = R.drawable.icon_profile_vector),
                    contentDescription = "User Profile",
                    tint = Colors.primary,
                    modifier = Modifier.size(40.dp)
                )
            }
        }
        */
    }
}

@Composable
fun GarminConnectionCard(connection: GarminConnection) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg)
            .clickable { /* Navigate to Garmin settings */ },
        shape = RoundedCornerShape(BorderRadius.md),
        colors = CardDefaults.cardColors(
            containerColor = Colors.backgroundSecondary.copy(alpha = 0.6f)
        )
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(Spacing.lg),
            verticalAlignment = Alignment.CenterVertically
        ) {
            // Garmin watch icon with green background
            Box(
                modifier = Modifier
                    .size(50.dp)
                    .clip(CircleShape)
                    .background(Colors.success.copy(alpha = 0.2f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    painter = painterResource(id = R.drawable.icon_timer_vector),
                    contentDescription = "Garmin Watch",
                    tint = Colors.success,
                    modifier = Modifier.size(28.dp)
                )
            }
            
            Spacer(modifier = Modifier.width(Spacing.md))
            
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = connection.deviceName ?: "Garmin Connected",
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textPrimary
                    )
                    Spacer(modifier = Modifier.width(Spacing.xs))
                    Icon(
                        painter = painterResource(id = R.drawable.icon_check_vector),
                        contentDescription = "Connected",
                        tint = Colors.success,
                        modifier = Modifier.size(18.dp)
                    )
                }
                Text(
                    text = "Last sync: ${connection.getLastSyncFormatted()}",
                    style = AppTextStyles.small,
                    color = Colors.textMuted
                )
            }
            
            Icon(
                painter = painterResource(id = R.drawable.icon_chevron_right_vector),
                contentDescription = "Chevron",
                tint = Colors.textMuted,
                modifier = Modifier.size(20.dp)
            )
        }
    }
}

/**
 * This week's training load: the last 7 days' km (app and watch runs, no Strava imports)
 * as Easy / Moderate / High / Very High. Line-for-line with iOS WeeklyTrainingLoadCard
 * (Dashboard.swift): same bands, colours and bar. Change both together.
 */
@Composable
fun WeeklyTrainingLoadCard(totalKm: Double, runCount: Int) {
    val (label, color, progress) = when {
        totalKm < 10 -> Triple("Easy Week", Color(0xFF2979FF), (totalKm / 10).coerceAtMost(1.0))
        totalKm < 25 -> Triple("Moderate Load", Color(0xFF00E676), (totalKm / 25).coerceAtMost(1.0))
        totalKm < 45 -> Triple("High Load", Color(0xFFFFD740), (totalKm / 45).coerceAtMost(1.0))
        else -> Triple("Very High Load", Color(0xFFFF6D00), 1.0)
    }
    val animated by androidx.compose.animation.core.animateFloatAsState(
        targetValue = progress.toFloat(),
        animationSpec = androidx.compose.animation.core.tween(600),
        label = "weeklyLoad"
    )
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg),
        shape = RoundedCornerShape(BorderRadius.lg),
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary)
    ) {
        Column(modifier = Modifier.padding(Spacing.md)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("This Week's Training Load", style = AppTextStyles.caption, color = Colors.textSecondary)
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(label, style = AppTextStyles.h3.copy(fontWeight = FontWeight.Bold), color = color)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(
                        "%.1f km".format(totalKm),
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold),
                        color = Colors.textPrimary
                    )
                    Text(
                        "$runCount run${if (runCount == 1) "" else "s"}",
                        style = AppTextStyles.caption,
                        color = Colors.textSecondary
                    )
                }
            }
            Spacer(modifier = Modifier.height(12.dp))
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(6.dp)
                    .clip(RoundedCornerShape(3.dp))
                    .background(Colors.backgroundTertiary)
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth(animated)
                        .height(6.dp)
                        .clip(RoundedCornerShape(3.dp))
                        .background(color)
                )
            }
        }
    }
}

@Composable
fun GoalCard(goal: Goal?, onClick: () -> Unit, onAddGoal: () -> Unit) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg)
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(BorderRadius.md),
        colors = CardDefaults.cardColors(
            containerColor = Colors.backgroundSecondary.copy(alpha = 0.8f)
        )
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(Spacing.lg),
            verticalAlignment = Alignment.CenterVertically
        ) {
            // Target icon with rounded square background (matching web app)
            Box(
                modifier = Modifier
                    .size(60.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(Colors.primary.copy(alpha = 0.2f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    painter = painterResource(id = R.drawable.icon_target_vector),
                    contentDescription = "Goal Icon",
                    tint = Colors.primary,
                    modifier = Modifier.size(32.dp)
                )
            }
            
            Spacer(modifier = Modifier.width(Spacing.md))
            
            Column(modifier = Modifier.weight(1f)) {
                if (goal != null) {
                    Text(
                        text = "GOAL",
                        style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textMuted
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = goal.title,
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textPrimary
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    // Format: "5K • Target: 0:22:00"
                    val targetInfo = buildString {
                        goal.distanceTarget?.let { append(it) }
                        goal.timeTargetSeconds?.let { seconds ->
                            if (isNotEmpty()) append(" • ")
                            append("Target: ")
                            val hours = seconds / 3600
                            val minutes = (seconds % 3600) / 60
                            val secs = seconds % 60
                            append(String.format("%d:%02d:%02d", hours, minutes, secs))
                        }
                    }
                    if (targetInfo.isNotEmpty()) {
                        Text(
                            text = targetInfo,
                            style = AppTextStyles.small,
                            color = Colors.textMuted
                        )
                    } else if (goal.description != null) {
                        Text(
                            text = goal.description,
                            style = AppTextStyles.small,
                            color = Colors.textMuted
                        )
                    }
                } else {
                    Text(
                        text = "GOAL",
                        style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textMuted
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = "No active goal",
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textPrimary
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = "Set a goal to track your progress",
                        style = AppTextStyles.small,
                        color = Colors.textMuted
                    )
                }
            }
            
            // Arrow icon (matching web app)
            Icon(
                painter = painterResource(id = R.drawable.icon_arrow_left),
                contentDescription = "View Goal",
                tint = Colors.textMuted,
                modifier = Modifier.size(20.dp)
            )
        }
    }
}

@Composable
fun TimeAndWeatherBar(time: String, weather: WeatherData) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg)
            .background(Colors.backgroundSecondary, shape = RoundedCornerShape(BorderRadius.sm))
            .padding(horizontal = Spacing.lg, vertical = Spacing.md),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center
    ) {
        Icon(
            painter = painterResource(id = R.drawable.icon_timer_vector),
            contentDescription = "Time",
            tint = Colors.textMuted,
            modifier = Modifier.size(20.dp)
        )
        Spacer(modifier = Modifier.width(Spacing.sm))
        Text(
            text = time,
            style = AppTextStyles.body,
            color = Colors.textPrimary
        )
        Text(
            text = "  •  ",
            style = AppTextStyles.body,
            color = Colors.textMuted
        )
        // Weather icon based on condition
        Text(
            text = getWeatherEmoji(weather.condition ?: "Clear"),
            style = AppTextStyles.body.copy(fontSize = 20.sp),
            modifier = Modifier.padding(bottom = 2.dp)
        )
        Spacer(modifier = Modifier.width(Spacing.sm))
        Text(
            text = "${weather.temperature.toInt()}°",
            style = AppTextStyles.body,
            color = Colors.textPrimary
        )
    }
}

/**
 * Returns weather emoji based on condition string from OpenWeatherMap API
 */
private fun getWeatherEmoji(condition: String): String {
    return when (condition.lowercase()) {
        "clear" -> "☀️"
        "clouds" -> "☁️"
        "rain", "drizzle" -> "🌧️"
        "thunderstorm" -> "⛈️"
        "snow" -> "❄️"
        "mist", "smoke", "haze", "fog" -> "🌫️"
        else -> "🌤️" // Partly cloudy as default
    }
}

@Composable
fun NoWeatherDataBar(time: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg)
            .background(Colors.backgroundSecondary, shape = RoundedCornerShape(BorderRadius.sm))
            .padding(horizontal = Spacing.lg, vertical = Spacing.md),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center
    ) {
        Icon(
            painter = painterResource(id = R.drawable.icon_timer_vector),
            contentDescription = "Time",
            tint = Colors.textMuted,
            modifier = Modifier.size(20.dp)
        )
        Spacer(modifier = Modifier.width(Spacing.sm))
        Text(
            text = time,
            style = AppTextStyles.body,
            color = Colors.textPrimary
        )
        Text(
            text = "  •  ",
            style = AppTextStyles.body,
            color = Colors.textMuted
        )
        Text(
            text = "No weather data available",
            style = AppTextStyles.body,
            color = Colors.textMuted
        )
    }
}

/**
 * Free-run target distance. The big number is always a tappable numeric field (limited to the
 * user's configured decimal places). At 0 or 1 dp a slider over the user's min–max window sits
 * under it for quick selection; at 2 or 3 dp there is no slider, because it can't express
 * 21.0975 km.
 */
@Composable
fun TargetDistanceSection(
    distance: Float,
    decimals: Int,
    range: ClosedFloatingPointRange<Float>,
    onDistanceChanged: (Float) -> Unit
) {
    val textEntry = TargetDistance.usesTextEntry(decimals)
    var editing by remember { mutableStateOf(false) }
    var draft by remember { mutableStateOf("") }
    LaunchedEffect(distance, decimals, editing) {
        if (!editing) draft = TargetDistance.format(distance, decimals)
    }
    Column(modifier = Modifier.padding(horizontal = Spacing.lg)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.Bottom
        ) {
            Text(
                text = "TARGET DISTANCE",
                style = AppTextStyles.h4,
                color = Colors.textSecondary
            )
            Row(verticalAlignment = Alignment.Bottom) {
                BasicTextField(
                    value = draft,
                    onValueChange = { raw ->
                        editing = true
                        draft = TargetDistance.sanitizeInput(raw, decimals)
                        draft.toFloatOrNull()
                            ?.takeIf { it in 0.1f..500f } // typed targets aren't bound by the slider window
                            ?.let(onDistanceChanged)
                    },
                    textStyle = AppTextStyles.h2.copy(color = Colors.primary, textAlign = TextAlign.End),
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = if (decimals == 0) KeyboardType.Number else KeyboardType.Decimal),
                    keyboardActions = KeyboardActions(onDone = { editing = false }),
                    cursorBrush = SolidColor(Colors.primary),
                    modifier = Modifier
                        .width(110.dp)
                        .clip(RoundedCornerShape(BorderRadius.sm))
                        .background(Colors.backgroundSecondary)
                        .padding(horizontal = Spacing.sm, vertical = Spacing.xs)
                )
                Spacer(modifier = Modifier.width(Spacing.xs))
                Text(
                    text = "km",
                    style = AppTextStyles.h4,
                    color = Colors.primary,
                    modifier = Modifier.padding(bottom = Spacing.xs)
                )
            }
        }
        Spacer(modifier = Modifier.height(Spacing.sm))
        if (textEntry) {
            Text(
                text = "Type your target distance (up to $decimals decimal places)",
                style = AppTextStyles.caption,
                color = Colors.textMuted
            )
        } else {
            Text(
                text = "Slide, or tap the number to type a distance",
                style = AppTextStyles.caption,
                color = Colors.textMuted
            )
            Slider(
                value = distance.coerceIn(range),
                onValueChange = { editing = false; onDistanceChanged(it) },
                valueRange = range,
                // 0 dp snaps to whole km; 1 dp runs continuously and the view model rounds to tenths.
                steps = if (decimals == 0) (range.endInclusive - range.start).roundToInt().coerceAtLeast(1) - 1 else 0,
                modifier = Modifier.fillMaxWidth(),
                colors = SliderDefaults.colors(
                    thumbColor = Colors.primary,
                    activeTrackColor = Colors.primary,
                    inactiveTrackColor = Colors.backgroundTertiary
                )
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text("${range.start.roundToInt()} km", style = AppTextStyles.caption, color = Colors.textMuted)
                Text("${range.endInclusive.roundToInt()} km", style = AppTextStyles.caption, color = Colors.textMuted)
            }
        }
    }
}

@Composable
fun LocationPermissionWarning(onNavigateToLocationPermission: () -> Unit = {}) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg)
            .clickable {
                onNavigateToLocationPermission()
            },
        shape = RoundedCornerShape(BorderRadius.md),
        colors = CardDefaults.cardColors(
            containerColor = Color(0xFFEF4444).copy(alpha = 0.15f)
        )
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(Spacing.lg),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                painter = painterResource(id = R.drawable.icon_location_vector),
                contentDescription = "Warning",
                tint = Color(0xFFEF4444),
                modifier = Modifier.size(32.dp)
            )
            Spacer(modifier = Modifier.width(Spacing.md))
            Column {
                Text(
                    text = "Location Required",
                    style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                    color = Color(0xFFEF4444)
                )
                Text(
                    text = "Tap to enable location services to generate routes and track runs",
                    style = AppTextStyles.small,
                    color = Colors.textSecondary
                )
            }
        }
    }
}

@Composable
fun ActionButtons(
    sessionType: String = "RUN",
    /** Ai Run Coach is on a paired watch: the first button prepares the session for it. */
    watchReady: Boolean = false,
    onMapMyRun: () -> Unit,
    onRunWithoutRoute: () -> Unit,
    isEnabled: Boolean = true
) {
    // Derive display text from sessionType (used in both buttons)
    val sessionTypeLabel = if (sessionType.equals("walk", ignoreCase = true)) "WALK" else "RUN"
    // Daniel, 2026-12-10. iOS mirror: Dashboard.swift action buttons.
    val activity = if (sessionTypeLabel == "WALK") "Walk" else "Run"
    val sessionLabel = if (watchReady) "Prepare Session for Watch" else "Setup $activity Session"
    val routeLabel = "Create a $activity Route"
    
    Column(modifier = Modifier.padding(horizontal = Spacing.lg)) {
        // WITHOUT ROUTE button - blue with activity icon (moved to top)
        Button(
            onClick = { if (isEnabled) onRunWithoutRoute() },
            enabled = isEnabled,
            modifier = Modifier
                .fillMaxWidth()
                .height(60.dp),
            shape = RoundedCornerShape(BorderRadius.lg),
            colors = ButtonDefaults.buttonColors(
                containerColor = Colors.primary,
                contentColor = Colors.buttonText
            )
        ) {
            // Use appropriate icon based on session type
            Icon(
                imageVector = Icons.AutoMirrored.Filled.DirectionsRun,
                contentDescription = "$sessionTypeLabel Icon",
                tint = Colors.buttonText,
                modifier = Modifier.size(24.dp)
            )
            Spacer(modifier = Modifier.width(Spacing.sm))
            Text(
                text = sessionLabel,
                style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                maxLines = 1,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis
            )
        }

        Spacer(modifier = Modifier.height(Spacing.md))

        // WITH ROUTE button - dark gray with location icon (moved to bottom)
        Button(
            onClick = { if (isEnabled) onMapMyRun() },
            enabled = isEnabled,
            modifier = Modifier
                .fillMaxWidth()
                .height(60.dp),
            shape = RoundedCornerShape(BorderRadius.lg),
            colors = ButtonDefaults.buttonColors(
                containerColor = Colors.backgroundSecondary,
                contentColor = Colors.textPrimary
            )
        ) {
            Icon(
                painter = painterResource(id = R.drawable.icon_location_vector),
                contentDescription = "Location Icon",
                tint = Colors.textPrimary,
                modifier = Modifier.size(24.dp)
            )
            Spacer(modifier = Modifier.width(Spacing.sm))
            Text(
                text = routeLabel,
                style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                maxLines = 1,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
fun PreviousRunDashboard(lastRun: RunSession, onClick: () -> Unit) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg)
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(BorderRadius.md),
        colors = CardDefaults.cardColors(
            containerColor = Colors.backgroundSecondary.copy(alpha = 0.8f)
        )
    ) {
        Column(modifier = Modifier.padding(Spacing.lg)) {
            Text(
                text = "PREVIOUS SESSION",
                style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                color = Colors.textSecondary
            )
            Spacer(modifier = Modifier.height(Spacing.sm))
            
            // Date and time
            Text(
                text = SimpleDateFormat("MMM dd, yyyy • HH:mm", Locale.getDefault())
                    .format(Date(lastRun.startTime)),
                style = AppTextStyles.body,
                color = Colors.textMuted
            )
            
            Spacer(modifier = Modifier.height(Spacing.md))
            
            // Stats row
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                // Distance
                Column {
                    Text(
                        text = String.format("%.2f km", lastRun.getDistanceInKm()),
                        style = AppTextStyles.h3.copy(fontWeight = FontWeight.Bold),
                        color = Colors.primary
                    )
                    Text(
                        text = "Distance",
                        style = AppTextStyles.caption,
                        color = Colors.textMuted
                    )
                }
                
                // Duration
                Column {
                    Text(
                        text = lastRun.getFormattedDuration(),
                        style = AppTextStyles.h3.copy(fontWeight = FontWeight.Bold),
                        color = Colors.primary
                    )
                    Text(
                        text = "Time",
                        style = AppTextStyles.caption,
                        color = Colors.textMuted
                    )
                }
                
                // Pace
                Column {
                    Text(
                        text = lastRun.averagePace ?: "--:--",
                        style = AppTextStyles.h3.copy(fontWeight = FontWeight.Bold),
                        color = Colors.primary
                    )
                    Text(
                        text = "Avg Pace",
                        style = AppTextStyles.caption,
                        color = Colors.textMuted
                    )
                }
            }
            
            Spacer(modifier = Modifier.height(Spacing.md))
            
            Text(
                text = "See all sessions →",
                style = AppTextStyles.small,
                color = Colors.primary
            )
        }
    }
}

@Composable
fun AiCoachToggle(
    isEnabled: Boolean,
    onToggle: (Boolean) -> Unit
) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg),
        shape = RoundedCornerShape(BorderRadius.sm),
        colors = CardDefaults.cardColors(
            containerColor = Colors.backgroundSecondary.copy(alpha = 0.4f)
        )
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.sm, vertical = Spacing.xs),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    painter = painterResource(id = R.drawable.icon_mic_vector),
                    contentDescription = "AI Coach",
                    tint = if (isEnabled) Colors.primary else Colors.textMuted,
                    modifier = Modifier.size(12.dp)
                )

                Spacer(modifier = Modifier.width(Spacing.xs))

                Text(
                    text = "AI Coach",
                    style = AppTextStyles.caption,
                    color = Colors.textSecondary
                )
            }

            Switch(
                checked = isEnabled,
                onCheckedChange = onToggle,
                modifier = Modifier.scale(0.6f),
                colors = SwitchDefaults.colors(
                    checkedThumbColor = Colors.backgroundRoot,
                    checkedTrackColor = Colors.primary,
                    uncheckedThumbColor = Colors.textMuted,
                    uncheckedTrackColor = Colors.backgroundTertiary
                )
            )
        }
    }
}

@Composable
fun PreviousRunsCard(
    recentRun: RunSession?,
    onClick: () -> Unit,
    garminDeviceModel: String? = null,
) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg)
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(BorderRadius.md),
        colors = CardDefaults.cardColors(
            containerColor = Colors.backgroundSecondary.copy(alpha = 0.6f)
        )
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(Spacing.lg)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        painter = painterResource(id = R.drawable.icon_clock_vector),
                        contentDescription = "Previous Runs",
                        tint = Colors.primary,
                        modifier = Modifier.size(24.dp)
                    )
                    
                    Spacer(modifier = Modifier.width(Spacing.sm))
                    
                    Text(
                        text = "MOST RECENT SESSION",
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textPrimary
                    )
                }
            }
            
            if (recentRun != null) {
                Spacer(modifier = Modifier.height(Spacing.lg))

                // Use the same tile as Run History
                RunListItem(run = recentRun, onClick = onClick)

                Spacer(modifier = Modifier.height(Spacing.md))

                Text(
                    text = "Click to see all sessions",
                    style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold),
                    color = Colors.primary,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(onClick = onClick)
                )
            } else {
                Spacer(modifier = Modifier.height(Spacing.md))
                
                Text(
                    text = "No previous sessions yet. Click to see all sessions.",
                    style = AppTextStyles.body,
                    color = Colors.textMuted,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(onClick = onClick)
                )
            }
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Training Load & Recovery Card
// ───��─────────────────────────────────────────────────────────────────────────

@Composable
fun TrainingLoadCard(trainingLoad: TrainingLoadResponse) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg),
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = Color(0xFF1A1A2E))
    ) {
        Column(modifier = Modifier.padding(Spacing.md), verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
            // Header
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text(
                        "${trainingLoad.recoveryEmoji()} ${trainingLoad.recoveryLabel()}",
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textPrimary
                    )
                    Text(
                        "Training Load",
                        style = AppTextStyles.small,
                        color = Colors.textMuted
                    )
                }
            }

            // CTL / ATL / TSB row
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceEvenly
            ) {
                TrainingLoadStat(
                    label = "Fitness",
                    sublabel = "CTL",
                    value = "%.0f".format(trainingLoad.ctl)
                )
                TrainingLoadStat(
                    label = "Fatigue",
                    sublabel = "ATL",
                    value = "%.0f".format(trainingLoad.atl)
                )
                TrainingLoadStat(
                    label = "Form",
                    sublabel = "TSB",
                    value = "%+.0f".format(trainingLoad.tsb),
                    valueColor = when {
                        trainingLoad.tsb > 10  -> Color(0xFF4CAF50)
                        trainingLoad.tsb < -30 -> Color(0xFFF44336)
                        else                   -> Colors.textPrimary
                    }
                )
            }

            // Recommendations (first one only to keep it compact)
            trainingLoad.recommendations?.firstOrNull()?.let { rec ->
                Text(
                    "💡 $rec",
                    style = AppTextStyles.small,
                    color = Colors.textMuted
                )
            }
        }
    }
}

@Composable
private fun TrainingLoadStat(
    label: String,
    sublabel: String,
    value: String,
                    valueColor: Color = Colors.textPrimary
) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(label, style = AppTextStyles.small, color = Colors.textMuted)
        Text(
            value,
            style = AppTextStyles.h3.copy(fontWeight = FontWeight.ExtraBold),
            color = valueColor
        )
        Text(sublabel, style = AppTextStyles.caption, color = Colors.textMuted)
    }
}
