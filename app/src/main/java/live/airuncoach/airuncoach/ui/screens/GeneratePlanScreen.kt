package live.airuncoach.airuncoach.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.*
import androidx.compose.foundation.background
import kotlin.math.roundToInt
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.activity.compose.BackHandler
import androidx.hilt.navigation.compose.hiltViewModel
import java.util.Locale
import live.airuncoach.airuncoach.R
import live.airuncoach.airuncoach.data.AiConsentManager
import live.airuncoach.airuncoach.domain.model.Goal
import live.airuncoach.airuncoach.domain.model.HeartRateZones
import live.airuncoach.airuncoach.domain.model.Injury
import live.airuncoach.airuncoach.domain.model.InjuryStatus
import live.airuncoach.airuncoach.domain.model.RegularSession
import live.airuncoach.airuncoach.domain.model.Zone2PaceDetector
import live.airuncoach.airuncoach.domain.model.RunSession
import live.airuncoach.airuncoach.ui.components.PromoCodeDialog
import live.airuncoach.airuncoach.ui.theme.AppTextStyles
import live.airuncoach.airuncoach.ui.theme.Colors
import live.airuncoach.airuncoach.ui.theme.Spacing
import live.airuncoach.airuncoach.viewmodel.FITNESS_LEVEL_DESCRIPTIONS
import live.airuncoach.airuncoach.viewmodel.FITNESS_LEVELS
import live.airuncoach.airuncoach.viewmodel.GeneratePlanState
import live.airuncoach.airuncoach.viewmodel.GeneratePlanViewModel
import live.airuncoach.airuncoach.viewmodel.GOAL_KIND_CONSISTENCY
import live.airuncoach.airuncoach.viewmodel.GOAL_KIND_DISTANCE
import live.airuncoach.airuncoach.viewmodel.GOAL_KIND_EVENT
import live.airuncoach.airuncoach.viewmodel.GOAL_KIND_HEALTH
import live.airuncoach.airuncoach.viewmodel.WELLBEING_PLAN_TYPES
import live.airuncoach.airuncoach.utils.WeightUnits

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun GeneratePlanScreen(
    prefilledGoal: Goal? = null,
    onNavigateBack: () -> Unit,
    onPlanCreated: (String) -> Unit,  // planId
    /** Called when user taps "Create a goal first" — navigates to CreateGoalScreen in returnToPlan mode */
    onCreateGoalFirst: () -> Unit = {},
    /** Opens the subscription screen from the "AI Plans not included / limit reached" upsell. */
    onNavigateToSubscription: () -> Unit = {}
) {
    val context = LocalContext.current
    val consentManager = remember { AiConsentManager(context) }
    var aiConsentGranted by remember { mutableStateOf(consentManager.isAiConsentGranted()) }
    var showConsentSheet by remember { mutableStateOf(false) }

    val viewModel: GeneratePlanViewModel = hiltViewModel()
    val goalType by viewModel.goalType.collectAsState()
    val targetDistance by viewModel.targetDistance.collectAsState()
    val targetHours by viewModel.targetHours.collectAsState()
    val targetMinutes by viewModel.targetMinutes.collectAsState()
    val targetSeconds by viewModel.targetSeconds.collectAsState()
    val hasTimeGoal by viewModel.hasTimeGoal.collectAsState()
    val daysPerWeek by viewModel.daysPerWeek.collectAsState()
    val trainingDays by viewModel.trainingDays.collectAsState()
    val longRunDay by viewModel.longRunDay.collectAsState()
    val anyTrainingDays by viewModel.anyTrainingDays.collectAsState()
    val durationWeeks by viewModel.durationWeeks.collectAsState()
    val goalMatch by viewModel.goalMatch.collectAsState()
    val experienceLevel by viewModel.experienceLevel.collectAsState()
    val generateState by viewModel.generateState.collectAsState()
    val regularSessions by viewModel.regularSessions.collectAsState()
    val firstSessionStart by viewModel.firstSessionStart.collectAsState()
    val injuries by viewModel.injuries.collectAsState()
    val fitnessLevelFromProfile by viewModel.fitnessLevelFromProfile.collectAsState()
    val isPreEventPlan by viewModel.isPreEventPlan.collectAsState()
    val goalKind by viewModel.goalKind.collectAsState()
    val healthTarget by viewModel.healthTarget.collectAsState()
    val customHealthGoal by viewModel.customHealthGoal.collectAsState()
    val eventName by viewModel.eventName.collectAsState()
    val eventLocation by viewModel.eventLocation.collectAsState()
    val planTargetDate by viewModel.planTargetDate.collectAsState()
    val injuryBodyPart by viewModel.injuryBodyPart.collectAsState()
    val injuryDate by viewModel.injuryDate.collectAsState()
    val injurySeverity by viewModel.injurySeverity.collectAsState()
    val injuryNotes by viewModel.injuryNotes.collectAsState()
    // A health or consistency plan: no distance or target time (server/plan-wellbeing.ts).
    val isWellbeing = goalType in WELLBEING_PLAN_TYPES
    var showTargetDatePicker by remember { mutableStateOf(false) }
    // Lose-weight details, typed in the runner's unit (as on Create Goal).
    val userPrefs = remember { context.getSharedPreferences("user_prefs", android.content.Context.MODE_PRIVATE) }
    val profileUser = remember {
        userPrefs.getString("user", null)?.let { runCatching { com.google.gson.Gson().fromJson(it, live.airuncoach.airuncoach.domain.model.User::class.java) }.getOrNull() }
    }
    var weightUnit by remember { mutableStateOf(WeightUnits.load(userPrefs, profileUser?.country)) }
    var startingWeightText by remember { mutableStateOf(WeightUnits.format(profileUser?.weight, weightUnit)) }
    var targetWeightText by remember { mutableStateOf("") }
    LaunchedEffect(startingWeightText, targetWeightText, weightUnit) {
        viewModel.setWeights(WeightUnits.toKg(startingWeightText, weightUnit), WeightUnits.toKg(targetWeightText, weightUnit))
    }

    // Dialog state for adding a regular session
    var showAddSessionDialog by remember { mutableStateOf(false) }
    
    // Dialog state for adding an injury
    var showAddInjuryDialog by remember { mutableStateOf(false) }
    var editingInjury by remember { mutableStateOf<Injury?>(null) }

    // Dialog state for promo codes
    val promoRedeemState by viewModel.promoRedeemState.collectAsState()
    var showPromoDialog by remember { mutableStateOf(false) }

    // Check if goal already has a linked plan
    LaunchedEffect(prefilledGoal) {
        prefilledGoal?.let { goal ->
            if (!goal.linkedTrainingPlanId.isNullOrBlank()) {
                // Plan already exists for this goal, navigate directly to it
                onPlanCreated(goal.linkedTrainingPlanId!!)
                return@let
            }
            // No existing plan, pre-fill the form
            viewModel.prefillFromGoal(goal)
        }
    }

    // Navigate on success
    LaunchedEffect(generateState) {
        if (generateState is GeneratePlanState.Success) {
            onPlanCreated((generateState as GeneratePlanState.Success).planId)
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        "Ai Coaching Programme",
                        style = AppTextStyles.h3.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textPrimary
                    )
                },
                navigationIcon = {
                    IconButton(onClick = onNavigateBack) {
                        Icon(painterResource(R.drawable.icon_arrow_back_vector), "Back", tint = Colors.textPrimary)
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Colors.backgroundRoot),
                windowInsets = WindowInsets(0)
            )
        },
        containerColor = Colors.backgroundRoot,
        contentWindowInsets = WindowInsets(0)
    ) { padding ->
        when (generateState) {
            is GeneratePlanState.Generating -> GeneratingScreen()
            // The server refused because of the user's plan — free trial / no-AI-Plans SKU
            // (notIncluded) or a used-up monthly allowance. Show the proper upsell screen
            // rather than the form with a red error line.
            is GeneratePlanState.LimitReached -> {
                val limit = generateState as GeneratePlanState.LimitReached
                BackHandler { viewModel.dismissLimitState() }
                live.airuncoach.airuncoach.ui.components.AiPlanLimitUpsellScreen(
                    nextRenewalDate = null,
                    usedCount = limit.used,
                    limitCount = limit.limit,
                    notIncluded = limit.notIncluded,
                    message = limit.message,
                    onUpgradeClick = onNavigateToSubscription,
                    onPromoCodeClick = { showPromoDialog = true },
                    onBackClick = { viewModel.dismissLimitState() }
                )
            }
            else -> {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(padding)
                        .verticalScroll(rememberScrollState())
                        .padding(Spacing.lg)
                ) {
                    // Header — linked goal banner (shown when goal is pre-filled)
                    prefilledGoal?.let { goal ->
                        Card(
                            colors = CardDefaults.cardColors(containerColor = Colors.primary.copy(alpha = 0.12f)),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier.padding(Spacing.md),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(painterResource(R.drawable.icon_target_vector), null, tint = Colors.primary, modifier = Modifier.size(20.dp))
                                Spacer(modifier = Modifier.width(Spacing.sm))
                                Column {
                                    Text("Based on your goal", style = AppTextStyles.small, color = Colors.primary)
                                    Text(goal.title, style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
                                }
                            }
                        }
                        Spacer(modifier = Modifier.height(Spacing.lg))
                    }

                    // ── Section 1: What the plan is for ──────────────────────────────────
                    // Without a goal, the same choices as Create Goal (Marné, 2026-11-30: a runner
                    // who wants to lose weight could only pick a race). The server saves the goal.
                    SectionHeader(title = "What are you training for?", icon = R.drawable.icon_target_vector)
                    Spacer(modifier = Modifier.height(Spacing.md))

                    if (prefilledGoal == null) {
                        Column(verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.md)) {
                                GoalTypeCard(
                                    modifier = Modifier.weight(1f), title = "Event", subtitle = "Race or\ncompetition",
                                    icon = R.drawable.icon_calendar_vector, isSelected = goalKind == GOAL_KIND_EVENT,
                                    onClick = { viewModel.setGoalKind(GOAL_KIND_EVENT) }
                                )
                                GoalTypeCard(
                                    modifier = Modifier.weight(1f), title = "Distance/Time", subtitle = "Personal record\ntarget",
                                    icon = R.drawable.icon_timer_vector, isSelected = goalKind == GOAL_KIND_DISTANCE,
                                    onClick = { viewModel.setGoalKind(GOAL_KIND_DISTANCE) }
                                )
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.md)) {
                                GoalTypeCard(
                                    modifier = Modifier.weight(1f), title = "Health &\nWellbeing", subtitle = "Fitness or weight\ngoals",
                                    icon = R.drawable.icon_heart_vector, isSelected = goalKind == GOAL_KIND_HEALTH,
                                    onClick = { viewModel.setGoalKind(GOAL_KIND_HEALTH) }
                                )
                                GoalTypeCard(
                                    modifier = Modifier.weight(1f), title = "Consistency", subtitle = "Run frequency\ntarget",
                                    icon = R.drawable.icon_chart_vector, isSelected = goalKind == GOAL_KIND_CONSISTENCY,
                                    onClick = { viewModel.setGoalKind(GOAL_KIND_CONSISTENCY) }
                                )
                            }
                        }
                        Spacer(modifier = Modifier.height(Spacing.lg))

                        if (goalKind == GOAL_KIND_EVENT) {
                            FormField(label = "Event name (optional)", value = eventName, onValueChange = viewModel::setEventName,
                                placeholder = "e.g., London Marathon 2027")
                            Spacer(modifier = Modifier.height(Spacing.md))
                            FormField(label = "Event location (optional)", value = eventLocation, onValueChange = viewModel::setEventLocation,
                                placeholder = "e.g., London, UK")
                            Spacer(modifier = Modifier.height(Spacing.md))
                        }
                        when (goalKind) {
                            GOAL_KIND_HEALTH -> {
                                HealthTargetSection(
                                    selectedTarget = healthTarget,
                                    customGoal = customHealthGoal,
                                    onTargetSelected = viewModel::setHealthTarget,
                                    onCustomGoalChange = viewModel::setCustomHealthGoal
                                )
                                if (healthTarget == "Lose weight") {
                                    Spacer(modifier = Modifier.height(Spacing.md))
                                    WeightTargetSection(
                                        startingWeight = startingWeightText,
                                        targetWeight = targetWeightText,
                                        unit = weightUnit,
                                        onUnitChange = { unit ->
                                            startingWeightText = WeightUnits.convertText(startingWeightText, weightUnit, unit)
                                            targetWeightText = WeightUnits.convertText(targetWeightText, weightUnit, unit)
                                            weightUnit = unit
                                            WeightUnits.save(userPrefs, unit)
                                        },
                                        onStartingWeightChange = { startingWeightText = it },
                                        onTargetWeightChange = { targetWeightText = it }
                                    )
                                }
                                if (healthTarget == "Injury Recovery") {
                                    Spacer(modifier = Modifier.height(Spacing.md))
                                    InjuryRecoverySection(
                                        bodyPart = injuryBodyPart, date = injuryDate, severity = injurySeverity, notes = injuryNotes,
                                        onBodyPartChange = viewModel::setInjuryBodyPart, onDateChange = viewModel::setInjuryDate,
                                        onSeverityChange = viewModel::setInjurySeverity, onNotesChange = viewModel::setInjuryNotes
                                    )
                                }
                                Spacer(modifier = Modifier.height(Spacing.md))
                            }
                            GOAL_KIND_CONSISTENCY -> {
                                Text(
                                    "How many times a week you'll run is set under Training preferences below.",
                                    style = AppTextStyles.small, color = Colors.textMuted
                                )
                                Spacer(modifier = Modifier.height(Spacing.md))
                            }
                            else -> {}
                        }
                    }

                    if (!isWellbeing) {
                        val goalOptions = listOf(
                            "5k" to "5K",
                            "10k" to "10K",
                            "half_marathon" to "Half Marathon",
                            "marathon" to "Marathon",
                            "ultra" to "Ultra Marathon",
                            "custom" to "Custom Distance"
                        )
                        GoalTypeGrid(
                            options = goalOptions,
                            selected = goalType,
                            onSelect = { viewModel.setGoalType(it) }
                        )

                        if (goalType == "custom") {
                            Spacer(modifier = Modifier.height(Spacing.md))
                            OutlinedTextField(
                                value = targetDistance,
                                onValueChange = viewModel::setTargetDistance,
                                label = { Text("Distance (km)") },
                                modifier = Modifier.fillMaxWidth(),
                                colors = groupRunTextFieldColors()
                            )
                        }
                    } else if (prefilledGoal != null) {
                        Text(
                            "A ${if (goalType == "consistency") "consistency" else "health & wellbeing"} plan: no race distance or target time.",
                            style = AppTextStyles.small, color = Colors.textMuted
                        )
                    }

                    if (prefilledGoal == null) {
                        Spacer(modifier = Modifier.height(Spacing.md))
                        TargetDateField(
                            isoDate = planTargetDate,
                            onPick = { showTargetDatePicker = true },
                            onClear = { viewModel.setPlanTargetDate(null) }
                        )
                    }

                    Spacer(modifier = Modifier.height(Spacing.xl))

                    // ── Calculate distance categories early for use throughout the form ─────
                    // (Used for distance events nudge, training duration bounds, etc.)
                    val customDistanceKm = if (goalType == "custom") targetDistance.toDoubleOrNull() ?: 0.0 else 0.0
                    val isUltraDistance = goalType == "ultra" || (goalType == "custom" && customDistanceKm > 42.2)
                    val isMarathonDistance = goalType == "marathon" || (goalType == "custom" && customDistanceKm in 40.0..42.2)
                    val isHalfMarathonDistance = goalType == "half_marathon" || (goalType == "custom" && customDistanceKm in 18.0..22.0)

                    if (!isWellbeing) {
                    // ── Section 2: Time Goal ─────────────────────────────────────────────
                    SectionHeader(title = "Do you have a time target?", icon = R.drawable.icon_timer_vector)
                    Spacer(modifier = Modifier.height(Spacing.sm))

                    // Show a "Recommended" nudge for distance events — target time unlocks full pace prescription
                    // Show the "set a target time" nudge for any meaningful distance event.
                    // For custom entries, anything over 10km benefits from a goal pace prescription.
                    val isDistanceEvent = goalType in listOf("half_marathon", "marathon", "10k", "ultra") ||
                        isUltraDistance || isMarathonDistance || isHalfMarathonDistance ||
                        (goalType == "custom" && customDistanceKm > 10.0)
                    if (isDistanceEvent && !hasTimeGoal) {
                        Card(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = Spacing.sm),
                            colors = CardDefaults.cardColors(containerColor = Colors.primary.copy(alpha = 0.08f)),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = Spacing.md, vertical = Spacing.sm),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(
                                    painterResource(R.drawable.icon_info_vector),
                                    contentDescription = null,
                                    tint = Colors.primary,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(modifier = Modifier.width(Spacing.sm))
                                Text(
                                    "Recommended for ${if (goalType == "half_marathon") "half marathon" else goalType.uppercase()} plans — a target time lets your AI coach set precise training paces for every session.",
                                    style = AppTextStyles.small,
                                    color = Colors.primary
                                )
                            }
                        }
                    }

                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column {
                            Text("Target time", style = AppTextStyles.body.copy(fontWeight = FontWeight.Medium), color = Colors.textPrimary)
                            Text("e.g. sub-25min for 5K", style = AppTextStyles.small, color = Colors.textMuted)
                        }
                        Switch(
                            checked = hasTimeGoal,
                            onCheckedChange = viewModel::setHasTimeGoal,
                            colors = SwitchDefaults.colors(checkedThumbColor = Colors.primary, checkedTrackColor = Colors.primary.copy(alpha = 0.4f))
                        )
                    }

                    AnimatedVisibility(visible = hasTimeGoal) {
                        Column {
                            Spacer(modifier = Modifier.height(Spacing.md))
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                OutlinedTextField(
                                    value = targetHours,
                                    onValueChange = { v ->
                                        val filtered = v.filter { it.isDigit() }.take(2)
                                        viewModel.setTargetHours(filtered)
                                    },
                                    label = { Text("Hrs") },
                                    placeholder = { Text("00") },
                                    modifier = Modifier.weight(1f),
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                    colors = groupRunTextFieldColors(),
                                    singleLine = true
                                )
                                Text(":", style = AppTextStyles.h3, color = Colors.textPrimary)
                                OutlinedTextField(
                                    value = targetMinutes,
                                    onValueChange = { v ->
                                        val filtered = v.filter { it.isDigit() }.take(2)
                                        viewModel.setTargetMinutes(filtered)
                                    },
                                    label = { Text("Min") },
                                    placeholder = { Text("00") },
                                    modifier = Modifier.weight(1f),
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                    colors = groupRunTextFieldColors(),
                                    singleLine = true
                                )
                                Text(":", style = AppTextStyles.h3, color = Colors.textPrimary)
                                OutlinedTextField(
                                    value = targetSeconds,
                                    onValueChange = { v ->
                                        val filtered = v.filter { it.isDigit() }.take(2)
                                        viewModel.setTargetSeconds(filtered)
                                    },
                                    label = { Text("Sec") },
                                    placeholder = { Text("00") },
                                    modifier = Modifier.weight(1f),
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                    colors = groupRunTextFieldColors(),
                                    singleLine = true
                                )
                            }
                            Spacer(modifier = Modifier.height(Spacing.xs))
                            Text(
                                "e.g. 00:20:00 for a sub-20 min 5K · 03:30:00 for a marathon",
                                style = AppTextStyles.small,
                                color = Colors.textMuted
                            )
                        }
                    }

                    }

                    Spacer(modifier = Modifier.height(Spacing.xl))

                    // ── Section 3: Experience Level (synced with user profile) ───────────
                    SectionHeader(title = "Your current fitness level", icon = R.drawable.icon_trending_vector)
                    Spacer(modifier = Modifier.height(Spacing.xs))
                    Text(
                        if (fitnessLevelFromProfile)
                            "Pre-filled from your profile — any change here updates your profile too."
                        else
                            "Please select your fitness level — this hasn't been set on your profile yet and is critical for an accurate plan.",
                        style = AppTextStyles.small,
                        color = if (fitnessLevelFromProfile) Colors.textMuted else Colors.warning
                    )
                    // Highlight the unset state with a warning card
                    if (!fitnessLevelFromProfile) {
                        Spacer(modifier = Modifier.height(Spacing.sm))
                        Card(
                            modifier = Modifier.fillMaxWidth(),
                            colors = CardDefaults.cardColors(containerColor = Colors.warning.copy(alpha = 0.10f)),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Row(
                                modifier = Modifier.padding(Spacing.md),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(
                                    painterResource(R.drawable.icon_info_vector),
                                    contentDescription = null,
                                    tint = Colors.warning,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(modifier = Modifier.width(Spacing.sm))
                                Text(
                                    "Without this, your AI coach will estimate your fitness from defaults. Tap the level that best describes you now.",
                                    style = AppTextStyles.small,
                                    color = Colors.warning
                                )
                            }
                        }
                    }
                    Spacer(modifier = Modifier.height(Spacing.md))

                    val levelIcons = listOf(
                        R.drawable.icon_play_vector,      // Newcomer
                        R.drawable.icon_play_vector,      // Beginner
                        R.drawable.icon_chart_vector,     // Casual
                        R.drawable.icon_chart_vector,     // Regular
                        R.drawable.icon_chart_vector,     // Committed
                        R.drawable.icon_trophy_vector,    // Competitive
                        R.drawable.icon_trophy_vector,    // Advanced
                        R.drawable.icon_trophy_vector,    // Elite
                        R.drawable.icon_trophy_vector     // Professional
                    )
                    FITNESS_LEVELS.forEachIndexed { index, level ->
                        SelectableCard(
                            icon = levelIcons[index],
                            title = level,
                            subtitle = FITNESS_LEVEL_DESCRIPTIONS[level] ?: "",
                            selected = experienceLevel == level,
                            onClick = { viewModel.setExperienceLevel(level) }
                        )
                        Spacer(modifier = Modifier.height(Spacing.sm))
                    }

                    Spacer(modifier = Modifier.height(Spacing.xl))

                    // ── Section 5: Training Preferences ─────────────────────────────────
                    SectionHeader(title = "Training preferences", icon = R.drawable.icon_calendar_vector)
                    Spacer(modifier = Modifier.height(Spacing.md))

                    // Sessions per week, then the days: "Any day" lets the plan pick them each week;
                    // "Choose days" sends the exact days (server/plan-training-days.ts). The slider and
                    // the picked days stay in step (picking days sets the count).
                    Text("Sessions per week: $daysPerWeek", style = AppTextStyles.body.copy(fontWeight = FontWeight.Medium), color = Colors.textPrimary)
                    Slider(
                        value = daysPerWeek.toFloat(),
                        onValueChange = { viewModel.setDaysPerWeek(it.roundToInt()) },
                        valueRange = 1f..7f,
                        steps = 5,
                        colors = SliderDefaults.colors(thumbColor = Colors.primary, activeTrackColor = Colors.primary),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("1", style = AppTextStyles.small, color = Colors.textMuted)
                        Text("7", style = AppTextStyles.small, color = Colors.textMuted)
                    }
                    Spacer(modifier = Modifier.height(Spacing.md))
                    Text("Which days?", style = AppTextStyles.body.copy(fontWeight = FontWeight.Medium), color = Colors.textPrimary)
                    Spacer(modifier = Modifier.height(Spacing.sm))
                    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm), modifier = Modifier.fillMaxWidth()) {
                        TrainingDaysModeChip("Any day", selected = anyTrainingDays, modifier = Modifier.weight(1f)) { viewModel.setAnyTrainingDays(true) }
                        TrainingDaysModeChip("Choose days", selected = !anyTrainingDays, modifier = Modifier.weight(1f)) { viewModel.setAnyTrainingDays(false) }
                    }
                    Spacer(modifier = Modifier.height(Spacing.sm))
                    if (anyTrainingDays) {
                        Text("Your coach picks the best days for $daysPerWeek ${if (daysPerWeek == 1) "session" else "sessions"} each week, spaced for recovery.", style = AppTextStyles.small, color = Colors.textSecondary)
                    } else {
                        Text("Tap the days you can run. Your plan uses exactly these days.", style = AppTextStyles.small, color = Colors.textSecondary)
                        Spacer(modifier = Modifier.height(Spacing.sm))
                        live.airuncoach.airuncoach.ui.components.TrainingDayPicker(
                            days = trainingDays,
                            longRunDay = longRunDay,
                            onDaysChange = { viewModel.setTrainingDays(it) },
                            onLongRunDayChange = { viewModel.setLongRunDay(it) },
                        )
                    }

                    Spacer(modifier = Modifier.height(Spacing.lg))

                    // Programme duration — min and max adapt to the goal type.
                    // (Distance categories already calculated above for early use in the form)

                    val minWeeks = when {
                        isWellbeing -> 2
                        isUltraDistance -> 8
                        goalType == "marathon" || isMarathonDistance -> 4
                        goalType == "half_marathon" || isHalfMarathonDistance -> 4
                        goalType == "10k" -> 2
                        goalType == "5k" -> 2
                        else -> 2
                    }
                    val maxWeeks = when {
                        isUltraDistance -> 24
                        else -> 20
                    }
                    // Recommended minimum for a full build-up plan (used to show the pre-event nudge)
                    val recommendedMinWeeks = when {
                        isUltraDistance -> 16
                        goalType == "marathon" || isMarathonDistance -> 14
                        goalType == "half_marathon" || isHalfMarathonDistance -> 10
                        goalType == "10k" -> 8
                        goalType == "5k" -> 6
                        else -> if (customDistanceKm > 0) (customDistanceKm / 3).toInt().coerceIn(4, 16) else 6
                    }

                    // Set by the goal's race date when there is one (server/plan-goal-match.ts).
                    val raceWeeks = goalMatch?.raceWeeks
                    val matchedGoal = goalMatch?.goal
                    val dateWeeks = goalMatch?.targetDateWeeks?.takeIf { matchedGoal == null && planTargetDate != null && it in 2..(goalMatch?.maxRaceWeeks ?: 20) }
                    if (raceWeeks != null && matchedGoal != null && !(isWellbeing && raceWeeks < 2)) {
                        RaceDayCard(title = matchedGoal.eventName ?: matchedGoal.title, isoDate = matchedGoal.targetDate, weeks = raceWeeks,
                            isRace = !isWellbeing, fromGoal = true)
                    } else if (dateWeeks != null) {
                        RaceDayCard(title = null, isoDate = planTargetDate, weeks = dateWeeks, isRace = !isWellbeing, fromGoal = false)
                    } else {
                    if (matchedGoal != null) {
                        Text("Working towards your goal: ${matchedGoal.eventName ?: matchedGoal.title}", style = AppTextStyles.small, color = Colors.textSecondary)
                    }
                    Text("Programme length: $durationWeeks weeks", style = AppTextStyles.body.copy(fontWeight = FontWeight.Medium), color = Colors.textPrimary)
                    Slider(
                        value = durationWeeks.coerceIn(minWeeks, maxWeeks).toFloat(),
                        onValueChange = { viewModel.setDurationWeeks(it.toInt()) },
                        valueRange = minWeeks.toFloat()..maxWeeks.toFloat(),
                        steps = maxWeeks - minWeeks - 1,
                        colors = SliderDefaults.colors(thumbColor = Colors.primary, activeTrackColor = Colors.primary),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("$minWeeks weeks", style = AppTextStyles.small, color = Colors.textMuted)
                        Text("$maxWeeks weeks", style = AppTextStyles.small, color = Colors.textMuted)
                    }
                    val weeksAway = goalMatch?.weeksToRace
                    if (goalMatch?.raceTooFar == true && weeksAway != null && !isWellbeing) {
                        Text(
                            "Your race is $weeksAway weeks away. This plan builds your base towards it rather than being built around race day; your race plan comes nearer the time.",
                            style = AppTextStyles.small, color = Colors.textMuted
                        )
                    }
                    }

                    // Pre-event intent question — shown when the chosen duration is shorter than the
                    // recommended build-up for this goal. Fires for any goal type (including custom
                    // distances) as long as the computed recommendedMinWeeks is meaningful (> 4).
                    val showPreEventQuestion = !isWellbeing && recommendedMinWeeks > 4 && durationWeeks < recommendedMinWeeks
                    AnimatedVisibility(visible = showPreEventQuestion) {
                        Column {
                            Spacer(modifier = Modifier.height(Spacing.md))
                            Card(
                                modifier = Modifier.fillMaxWidth(),
                                colors = CardDefaults.cardColors(
                                    containerColor = if (isPreEventPlan)
                                        Colors.primary.copy(alpha = 0.10f)
                                    else
                                        Colors.backgroundSecondary
                                ),
                                shape = RoundedCornerShape(12.dp)
                            ) {
                                Column(modifier = Modifier.padding(Spacing.md)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Icon(
                                            painterResource(R.drawable.icon_trophy_vector),
                                            contentDescription = null,
                                            tint = Colors.primary,
                                            modifier = Modifier.size(18.dp)
                                        )
                                        Spacer(modifier = Modifier.width(Spacing.sm))
                                        Text(
                                            "Short plan — what's your situation?",
                                            style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                                            color = Colors.textPrimary
                                        )
                                    }
                                    Spacer(modifier = Modifier.height(Spacing.sm))
                                    Text(
                                        "$durationWeeks weeks is shorter than the recommended build-up for a ${
                                            when {
                                                isUltraDistance -> "ultra / long distance event"
                                                isMarathonDistance -> "marathon"
                                                isHalfMarathonDistance -> "half marathon"
                                                goalType == "ultra" -> "ultra marathon"
                                                goalType == "marathon" -> "marathon"
                                                goalType == "half_marathon" -> "half marathon"
                                                goalType == "10k" -> "10K"
                                                else -> "5K"
                                            }
                                        }. Is this a pre-race sharpening block, or are you building up from scratch?",
                                        style = AppTextStyles.small,
                                        color = Colors.textSecondary
                                    )
                                    Spacer(modifier = Modifier.height(Spacing.md))
                                    // Two intent options
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.spacedBy(Spacing.sm)
                                    ) {
                                        // Pre-event option
                                        val preEventSelected = isPreEventPlan
                                        Card(
                                            modifier = Modifier
                                                .weight(1f)
                                                .clickable { viewModel.setIsPreEventPlan(true) }
                                                .border(
                                                    width = if (preEventSelected) 2.dp else 1.dp,
                                                    color = if (preEventSelected) Colors.primary else Colors.backgroundTertiary,
                                                    shape = RoundedCornerShape(8.dp)
                                                ),
                                            colors = CardDefaults.cardColors(
                                                containerColor = if (preEventSelected) Colors.primary.copy(alpha = 0.12f)
                                                else Colors.backgroundTertiary
                                            )
                                        ) {
                                            Column(modifier = Modifier.padding(Spacing.sm)) {
                                                Text(
                                                    "Pre-race sharpening",
                                                    style = AppTextStyles.small.copy(fontWeight = FontWeight.Bold),
                                                    color = if (preEventSelected) Colors.primary else Colors.textPrimary
                                                )
                                                Text(
                                                    "I'm already capable of the distance — final tune-up before race day",
                                                    style = AppTextStyles.caption,
                                                    color = Colors.textMuted
                                                )
                                            }
                                        }
                                        // Building up option
                                        val buildingSelected = !isPreEventPlan
                                        Card(
                                            modifier = Modifier
                                                .weight(1f)
                                                .clickable { viewModel.setIsPreEventPlan(false) }
                                                .border(
                                                    width = if (buildingSelected) 2.dp else 1.dp,
                                                    color = if (buildingSelected) Colors.primary else Colors.backgroundTertiary,
                                                    shape = RoundedCornerShape(8.dp)
                                                ),
                                            colors = CardDefaults.cardColors(
                                                containerColor = if (buildingSelected) Colors.primary.copy(alpha = 0.12f)
                                                else Colors.backgroundTertiary
                                            )
                                        ) {
                                            Column(modifier = Modifier.padding(Spacing.sm)) {
                                                Text(
                                                    "Building up",
                                                    style = AppTextStyles.small.copy(fontWeight = FontWeight.Bold),
                                                    color = if (buildingSelected) Colors.primary else Colors.textPrimary
                                                )
                                                Text(
                                                    "Training from my current fitness toward this goal",
                                                    style = AppTextStyles.caption,
                                                    color = Colors.textMuted
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(Spacing.xl))

                    // ── Section 5: First Session Start ───────────────────────────────────
                    SectionHeader(title = "When do you want to start?", icon = R.drawable.icon_calendar_vector)
                    Spacer(modifier = Modifier.height(Spacing.sm))
                    Text(
                        "Choose when your first coached session should be scheduled.",
                        style = AppTextStyles.small,
                        color = Colors.textMuted
                    )
                    Spacer(modifier = Modifier.height(Spacing.md))

                    val startOptions = listOf(
                        Triple("today", "Today", "First session scheduled for today"),
                        Triple("tomorrow", "Tomorrow", "Start fresh from tomorrow"),
                        Triple("flexible", "Flexible", "AI picks the best start day, from tomorrow")
                    )
                    Column(verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                        startOptions.forEach { (key, label, subtitle) ->
                            val selected = firstSessionStart == key
                            Card(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { viewModel.setFirstSessionStart(key) }
                                    .border(
                                        width = if (selected) 2.dp else 1.dp,
                                        color = if (selected) Colors.primary else Colors.backgroundTertiary,
                                        shape = MaterialTheme.shapes.medium
                                    ),
                                colors = CardDefaults.cardColors(
                                    containerColor = if (selected) Colors.primary.copy(alpha = 0.1f)
                                    else Colors.backgroundSecondary
                                )
                            ) {
                                Row(
                                    modifier = Modifier.padding(Spacing.md),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            label,
                                            style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                                            color = if (selected) Colors.primary else Colors.textPrimary
                                        )
                                        Text(
                                            subtitle,
                                            style = AppTextStyles.small,
                                            color = Colors.textMuted
                                        )
                                    }
                                    if (selected) {
                                        Icon(
                                            painterResource(R.drawable.icon_check_vector),
                                            null,
                                            tint = Colors.primary,
                                            modifier = Modifier.size(20.dp)
                                        )
                                    }
                                }
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(Spacing.xl))

                    // ── Section 6: Regular Running Sessions ──────────────────────────────
                    SectionHeader(title = "Your regular running sessions", icon = R.drawable.icon_repeat_vector)
                    Spacer(modifier = Modifier.height(Spacing.sm))
                    Text(
                        "Add runs you do every week (e.g. Parkrun, running club) so your AI coach can build them into your programme.",
                        style = AppTextStyles.small,
                        color = Colors.textMuted
                    )
                    Spacer(modifier = Modifier.height(Spacing.md))

                    if (regularSessions.isEmpty()) {
                        // Empty state hint
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(Colors.backgroundSecondary)
                                .border(1.dp, Colors.backgroundTertiary, RoundedCornerShape(12.dp))
                                .padding(Spacing.lg),
                            contentAlignment = Alignment.Center
                        ) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Icon(
                                    painterResource(R.drawable.icon_repeat_vector),
                                    contentDescription = null,
                                    tint = Colors.textMuted,
                                    modifier = Modifier.size(28.dp)
                                )
                                Spacer(modifier = Modifier.height(Spacing.sm))
                                Text(
                                    "No regular sessions added yet",
                                    style = AppTextStyles.body,
                                    color = Colors.textMuted,
                                    textAlign = TextAlign.Center
                                )
                                Spacer(modifier = Modifier.height(4.dp))
                                Text(
                                    "e.g. Parkrun every Saturday 8am",
                                    style = AppTextStyles.small,
                                    color = Colors.textMuted.copy(alpha = 0.6f),
                                    textAlign = TextAlign.Center
                                )
                            }
                        }
                        Spacer(modifier = Modifier.height(Spacing.md))
                    } else {
                        regularSessions.forEach { session ->
                            RegularSessionCard(
                                session = session,
                                onToggleCounts = { viewModel.toggleSessionCountsTowardTotal(session.id) },
                                onRemove = { viewModel.removeRegularSession(session.id) }
                            )
                            Spacer(modifier = Modifier.height(Spacing.sm))
                        }
                        Spacer(modifier = Modifier.height(Spacing.sm))
                    }

                    OutlinedButton(
                        onClick = { showAddSessionDialog = true },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Colors.primary),
                        border = androidx.compose.foundation.BorderStroke(1.dp, Colors.primary.copy(alpha = 0.5f))
                    ) {
                        Icon(painterResource(R.drawable.icon_plus_vector), null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(Spacing.sm))
                        Text("Add regular session", style = AppTextStyles.body.copy(fontWeight = FontWeight.Medium))
                    }

                    Spacer(modifier = Modifier.height(Spacing.xl))

                    // ── Section 7: Injuries & Conditions ─────────────────────────────────
                    SectionHeader(title = "Injuries & Conditions", icon = R.drawable.icon_heart_vector)
                    Spacer(modifier = Modifier.height(Spacing.sm))
                    Text(
                        "Add any injuries or conditions — the AI coach will design your plan around these. Be as specific as possible so it can make the right adaptations.",
                        style = AppTextStyles.small,
                        color = Colors.textMuted
                    )
                    Spacer(modifier = Modifier.height(Spacing.md))

                    // Show existing injuries
                    if (injuries.isNotEmpty()) {
                        Column(verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                            injuries.forEach { injury ->
                                Card(
                                    modifier = Modifier.fillMaxWidth(),
                                    colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary)
                                ) {
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(Spacing.md),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(
                                                injury.bodyPart,
                                                style = AppTextStyles.body.copy(fontWeight = FontWeight.Medium),
                                                color = Colors.textPrimary
                                            )
                                            Text(
                                                when (injury.status) {
                                                    InjuryStatus.RECOVERING -> "Recovering"
                                                    InjuryStatus.HEALED -> "Healed"
                                                    InjuryStatus.CHRONIC -> "Chronic"
                                                },
                                                style = AppTextStyles.small,
                                                color = if (injury.status == InjuryStatus.RECOVERING) Colors.warning else Colors.textMuted
                                            )
                                            injury.injuryDate?.let { date ->
                                                Text("Injured: $date", style = AppTextStyles.small, color = Colors.textMuted)
                                            }
                                            injury.notes?.let { notes ->
                                                Text(notes, style = AppTextStyles.small, color = Colors.textMuted)
                                            }
                                        }
                                        IconButton(onClick = { viewModel.removeInjury(injury.id!!) }) {
                                            Icon(painterResource(R.drawable.icon_trash_vector), "Remove", tint = Colors.error)
                                        }
                                    }
                                }
                            }
                        }
                        Spacer(modifier = Modifier.height(Spacing.md))
                    }

                    // Add injury button
                    OutlinedButton(
                        onClick = { 
                            editingInjury = null
                            showAddInjuryDialog = true 
                        },
                        modifier = Modifier.fillMaxWidth(),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Colors.primary)
                    ) {
                        Icon(painterResource(R.drawable.icon_plus_vector), null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(Spacing.sm))
                        Text(if (injuries.isEmpty()) "Add an injury or condition" else "Add another")
                    }

                    Spacer(modifier = Modifier.height(Spacing.xl))

                    // ── Error / Limit Reached ────────────────────────────────────────────────────────────
                    when (generateState) {
                        is GeneratePlanState.Error -> {
                            Text(
                                (generateState as GeneratePlanState.Error).message,
                                style = AppTextStyles.small,
                                color = Colors.error,
                                modifier = Modifier.padding(bottom = Spacing.md)
                            )
                        }
                        else -> {}
                    }

                    // ── AI Consent note — shown when consent not yet granted ──────────
                    if (!aiConsentGranted) {
                        Card(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = Spacing.md),
                            colors = CardDefaults.cardColors(
                                containerColor = Colors.primary.copy(alpha = 0.1f)
                            ),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Row(
                                modifier = Modifier.padding(Spacing.md),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(
                                    painterResource(R.drawable.icon_info_vector),
                                    contentDescription = null,
                                    tint = Colors.primary,
                                    modifier = Modifier.size(18.dp)
                                )
                                Spacer(modifier = Modifier.width(Spacing.sm))
                                Text(
                                    "AI consent required to generate your plan. Tap the button to review and allow.",
                                    style = AppTextStyles.small,
                                    color = Colors.primary
                                )
                            }
                        }
                    }

                    // ── Free trial: say up front what the trial plan includes ────────────
                    // (server/plan-trial-cap.ts: first 4 sessions; the rest with AI Plans)
                    val trialSubscriptionVm: live.airuncoach.airuncoach.viewmodel.SubscriptionViewModel = hiltViewModel()
                    if (remember { trialSubscriptionVm.isInActiveTrial() }) {
                        Card(
                            modifier = Modifier.fillMaxWidth(),
                            colors = CardDefaults.cardColors(containerColor = Colors.primary.copy(alpha = 0.10f)),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Row(modifier = Modifier.padding(Spacing.md), verticalAlignment = Alignment.Top) {
                                Icon(Icons.Filled.Lock, contentDescription = null, tint = Colors.primary, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(Spacing.sm))
                                Text(
                                    "Your free trial includes the first 4 sessions of your plan. The rest of your ${durationWeeks}-week plan is built and unlocked when you upgrade to a plan with AI Plans.",
                                    style = AppTextStyles.small,
                                    color = Colors.textPrimary
                                )
                            }
                        }
                        Spacer(modifier = Modifier.height(Spacing.md))
                    }

                    // ── Generate CTA ─────────────────────────────────────────────────────
                    Button(
                        onClick = {
                            if (aiConsentGranted) {
                                viewModel.generatePlan()
                            } else {
                                // Show consent sheet — form data is preserved
                                showConsentSheet = true
                            }
                        },
                        modifier = Modifier.fillMaxWidth().height(56.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = Colors.primary),
                        shape = RoundedCornerShape(16.dp)
                    ) {
                        if (!aiConsentGranted) {
                            Icon(Icons.Filled.Lock, contentDescription = null, modifier = Modifier.size(20.dp))
                        } else {
                            Icon(painterResource(R.drawable.icon_ai_vector), null, modifier = Modifier.size(20.dp))
                        }
                        Spacer(modifier = Modifier.width(Spacing.sm))
                        Text(
                            "Generate My ${durationWeeks}-Week Plan",
                            style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                            color = Colors.buttonText
                        )
                    }

                    Spacer(modifier = Modifier.height(Spacing.xl))
                }
            }
        }
    }

    // ── AI Consent Sheet ─────────────────────────────────────────────────────
    // Shown when user taps Generate without consent — form data is fully preserved
    if (showConsentSheet) {
        AiConsentBottomSheet(
            onAllow = {
                consentManager.setConsent(granted = true)
                aiConsentGranted = true
                showConsentSheet = false
                // Immediately generate after consent — no form data lost
                viewModel.generatePlan()
            },
            onDecline = {
                consentManager.setConsent(granted = false)
                aiConsentGranted = false
                showConsentSheet = false
                // Sheet closes, form data fully preserved
            },
            onDismiss = {
                showConsentSheet = false
            }
        )
    }

    // ── Add Regular Session Dialog ────────────────────────────────────────────
    if (showAddSessionDialog) {
        AddRegularSessionDialog(
            onDismiss = { showAddSessionDialog = false },
            onConfirm = { session ->
                viewModel.addRegularSession(session)
                showAddSessionDialog = false
            }
        )
    }

    // ── Add Injury Dialog ────────────────────────────────────────────────────
    if (showTargetDatePicker) {
        PlanTargetDatePickerDialog(
            onDismiss = { showTargetDatePicker = false },
            onConfirm = { viewModel.setPlanTargetDate(it) }
        )
    }

    if (showAddInjuryDialog) {
        AddInjuryDialog(
            injury = editingInjury,
            onDismiss = { 
                showAddInjuryDialog = false
                editingInjury = null
            },
            onConfirm = { bodyPart, status, notes, injuryDate ->
                if (editingInjury != null) {
                    viewModel.updateInjury(editingInjury!!.id!!, bodyPart, status, notes, injuryDate)
                } else {
                    viewModel.addInjury(bodyPart, status, notes, injuryDate)
                }
                showAddInjuryDialog = false
                editingInjury = null
            }
        )
    }

    // Promo Code Dialog
    PromoCodeDialog(
        isVisible = showPromoDialog,
        onDismiss = { showPromoDialog = false },
        onRedeem = { code ->
            viewModel.redeemPromoCode(code)
            showPromoDialog = false
        },
        isLoading = promoRedeemState is live.airuncoach.airuncoach.viewmodel.PromoRedeemState.Redeeming
    )

    // Show success/error message for promo redemption
    LaunchedEffect(promoRedeemState) {
        when (promoRedeemState) {
            is live.airuncoach.airuncoach.viewmodel.PromoRedeemState.Success -> {
                // Success! User can now retry
                viewModel.resetPromoState()
            }
            is live.airuncoach.airuncoach.viewmodel.PromoRedeemState.Error -> {
                // Error will be shown in an alert
                viewModel.resetPromoState()
            }
            else -> {}
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddInjuryDialog(
    injury: Injury?,
    onDismiss: () -> Unit,
    onConfirm: (String, InjuryStatus, String?, String?) -> Unit  // bodyPart, status, notes, injuryDate (ISO)
) {
    var selectedBodyPart by remember { mutableStateOf(injury?.bodyPart ?: "") }
    var selectedStatus by remember { mutableStateOf(injury?.status ?: InjuryStatus.RECOVERING) }
    var notes by remember { mutableStateOf(injury?.notes ?: "") }
    var injuryDateText by remember { mutableStateOf(injury?.injuryDate ?: "") }

    val bodyParts = listOf("Knee", "Ankle", "Shin", "Hip", "Back", "Neck / Cervical Spine", "Foot", "Calf", "Hamstring", "Quad", "Groin", "Shoulder", "Wrist", "IT Band", "Achilles", "Plantar Fascia", "Other")

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (injury == null) "Add Injury/Condition" else "Edit Injury/Condition", style = AppTextStyles.h3) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
                // Body part dropdown
                Text("Body Part", style = AppTextStyles.small, color = Colors.textMuted)
                var expanded by remember { mutableStateOf(false) }
                ExposedDropdownMenuBox(
                    expanded = expanded,
                    onExpandedChange = { expanded = it }
                ) {
                    OutlinedTextField(
                        value = selectedBodyPart,
                        onValueChange = {},
                        readOnly = true,
                        trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = expanded) },
                        modifier = Modifier.menuAnchor().fillMaxWidth()
                    )
                    ExposedDropdownMenu(
                        expanded = expanded,
                        onDismissRequest = { expanded = false }
                    ) {
                        bodyParts.forEach { part ->
                            DropdownMenuItem(
                                text = { Text(part) },
                                onClick = {
                                    selectedBodyPart = part
                                    expanded = false
                                }
                            )
                        }
                    }
                }

                // Status
                Text("Status", style = AppTextStyles.small, color = Colors.textMuted)
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                    InjuryStatus.values().forEach { status ->
                        val selected = selectedStatus == status
                        FilterChip(
                            selected = selected,
                            onClick = { selectedStatus = status },
                            label = {
                                Text(
                                    when (status) {
                                        InjuryStatus.RECOVERING -> "Recovering"
                                        InjuryStatus.HEALED -> "Healed"
                                        InjuryStatus.CHRONIC -> "Chronic"
                                    }
                                )
                            },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = when (status) {
                                    InjuryStatus.RECOVERING -> Colors.warning.copy(alpha = 0.2f)
                                    InjuryStatus.HEALED -> Colors.success.copy(alpha = 0.2f)
                                    InjuryStatus.CHRONIC -> Colors.primary.copy(alpha = 0.2f)
                                }
                            )
                        )
                    }
                }

                // Date of injury — helps AI calculate exact weeks since injury for rehab staging
                DateOfInjuryPickerDialog(
                    selectedDate = injuryDateText,
                    onDateSelected = { injuryDateText = it }
                )

                // Notes
                Text("Details — describe the injury to the AI coach", style = AppTextStyles.small, color = Colors.textMuted)
                OutlinedTextField(
                    value = notes,
                    onValueChange = { notes = it },
                    placeholder = { Text("e.g., Torn meniscus and sprained MCL. Pain 3/10 walking. Cleared for light activity by physio.") },
                    modifier = Modifier.fillMaxWidth(),
                    maxLines = 4
                )
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    // Validate and normalise the date — only pass if it looks like YYYY-MM-DD
                    val cleanDate = injuryDateText.trim().takeIf { it.matches(Regex("\\d{4}-\\d{2}-\\d{2}")) }
                    onConfirm(selectedBodyPart, selectedStatus, notes.ifBlank { null }, cleanDate)
                },
                enabled = selectedBodyPart.isNotBlank()
            ) {
                Text(if (injury == null) "Add" else "Save")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel")
            }
        },
        containerColor = Colors.backgroundSecondary
    )
}

@Composable
fun GeneratingScreen() {
    val infiniteTransition = rememberInfiniteTransition(label = "pulse")
    val alpha by infiniteTransition.animateFloat(
        initialValue = 0.4f, targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(900), RepeatMode.Reverse),
        label = "alpha"
    )

    // Cycle through progress messages to keep the user engaged during the 1–3 min wait
    val steps = listOf(
        "Analysing your fitness level...",
        "Reviewing your training history...",
        "Calculating optimal weekly load...",
        "Designing your periodisation structure...",
        "Building your week-by-week schedule...",
        "Personalising training intensities...",
        "Calibrating easy & tempo paces...",
        "Scheduling long runs and recovery weeks...",
        "Adding rest & recovery days...",
        "Finalising your coaching plan..."
    )
    var stepIndex by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) {
        while (true) {
            kotlinx.coroutines.delay(8_000L)  // 8s per step × 10 steps ≈ 80s
            stepIndex = (stepIndex + 1) % steps.size
        }
    }

    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Spacing.lg),
            modifier = Modifier.padding(Spacing.xl)
        ) {
            Box(
                modifier = Modifier
                    .size(100.dp)
                    .background(
                        brush = Brush.radialGradient(listOf(Colors.primary.copy(alpha = 0.3f), Colors.primary.copy(alpha = 0f))),
                        shape = RoundedCornerShape(50.dp)
                    ),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    painterResource(R.drawable.icon_ai_vector),
                    contentDescription = null,
                    tint = Colors.primary.copy(alpha = alpha),
                    modifier = Modifier.size(52.dp)
                )
            }
            Text(
                "Your Ai coach is building\nyour personalised plan...",
                style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold),
                color = Colors.textPrimary,
                textAlign = TextAlign.Center
            )
            CircularProgressIndicator(color = Colors.primary, strokeWidth = 3.dp, modifier = Modifier.size(32.dp))
            AnimatedContent(
                targetState = steps[stepIndex],
                label = "step"
            ) { step ->
                Text(
                    step,
                    style = AppTextStyles.body,
                    color = Colors.textSecondary,
                    textAlign = TextAlign.Center
                )
            }
            Text(
                "This usually takes 1 to 3 minutes.\nPlease keep the app open.",
                style = AppTextStyles.small,
                color = Colors.textSecondary.copy(alpha = 0.6f),
                textAlign = TextAlign.Center
            )
        }
    }
}

@Composable
fun GoalTypeGrid(
    options: List<Pair<String, String>>,
    selected: String,
    onSelect: (String) -> Unit
) {
    val rows = options.chunked(2)
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
        rows.forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                row.forEach { (key, label) ->
                    val isSelected = selected == key
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(12.dp))
                            .background(
                                if (isSelected) Colors.primary.copy(alpha = 0.15f) else Colors.backgroundSecondary
                            )
                            .border(
                                width = if (isSelected) 2.dp else 1.dp,
                                color = if (isSelected) Colors.primary else Colors.backgroundTertiary,
                                shape = RoundedCornerShape(12.dp)
                            )
                            .clickable { onSelect(key) }
                            .padding(vertical = 14.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            label,
                            style = AppTextStyles.body.copy(fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Normal),
                            color = if (isSelected) Colors.primary else Colors.textSecondary,
                            textAlign = TextAlign.Center
                        )
                    }
                }
                // Pad last row if odd number of options
                if (row.size == 1) Spacer(modifier = Modifier.weight(1f))
            }
        }
    }
}

@Composable
fun SelectableCard(
    icon: Int,
    title: String,
    subtitle: String,
    selected: Boolean,
    onClick: () -> Unit
) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onClick() }
            .border(
                width = if (selected) 2.dp else 1.dp,
                color = if (selected) Colors.primary else Colors.backgroundTertiary,
                shape = MaterialTheme.shapes.medium
            ),
        colors = CardDefaults.cardColors(
            containerColor = if (selected) Colors.primary.copy(alpha = 0.1f) else Colors.backgroundSecondary
        )
    ) {
        Row(
            modifier = Modifier.padding(Spacing.md),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(painterResource(icon), null, tint = if (selected) Colors.primary else Colors.textMuted, modifier = Modifier.size(24.dp))
            Spacer(modifier = Modifier.width(Spacing.md))
            Column(modifier = Modifier.weight(1f)) {
                Text(title, style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold), color = if (selected) Colors.primary else Colors.textPrimary)
                Text(subtitle, style = AppTextStyles.small, color = Colors.textMuted)
            }
            if (selected) {
                Icon(painterResource(R.drawable.icon_check_vector), null, tint = Colors.primary, modifier = Modifier.size(20.dp))
            }
        }
    }
}

@Composable
fun SectionHeader(title: String, icon: Int) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(painterResource(icon), null, tint = Colors.primary, modifier = Modifier.size(20.dp))
        Spacer(modifier = Modifier.width(Spacing.sm))
        Text(title, style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Regular session card
// ─────────────────────────────────────────────────────────────────────────────

@Composable
fun RegularSessionCard(
    session: RegularSession,
    onToggleCounts: () -> Unit,
    onRemove: () -> Unit
) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .border(
                width = 1.dp,
                color = if (session.countsTowardWeeklyTotal) Colors.primary.copy(alpha = 0.4f)
                        else Colors.backgroundTertiary,
                shape = RoundedCornerShape(12.dp)
            ),
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary)
    ) {
        Column(modifier = Modifier.padding(Spacing.md)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth()
            ) {
                Icon(
                    painterResource(R.drawable.icon_repeat_vector),
                    contentDescription = null,
                    tint = Colors.primary,
                    modifier = Modifier.size(20.dp)
                )
                Spacer(modifier = Modifier.width(Spacing.sm))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        session.name,
                        style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                        color = Colors.textPrimary
                    )
                    Text(
                        "${session.dayName} · ${session.timeLabel} · ${session.distanceKm}km",
                        style = AppTextStyles.small,
                        color = Colors.textMuted
                    )
                }
                IconButton(onClick = onRemove, modifier = Modifier.size(32.dp)) {
                    Icon(
                        painterResource(R.drawable.icon_trash_vector),
                        contentDescription = "Remove session",
                        tint = Colors.textMuted,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }

            Spacer(modifier = Modifier.height(Spacing.sm))
            HorizontalDivider(color = Colors.backgroundTertiary, thickness = 1.dp)
            Spacer(modifier = Modifier.height(Spacing.sm))

            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        "Count towards weekly session total",
                        style = AppTextStyles.small.copy(fontWeight = FontWeight.Medium),
                        color = Colors.textSecondary
                    )
                    Text(
                        if (session.countsTowardWeeklyTotal)
                            "Included in your ${
                                /* shown contextually */ ""
                            }weekly count"
                        else
                            "Extra — not counted in weekly target",
                        style = AppTextStyles.small,
                        color = if (session.countsTowardWeeklyTotal) Colors.primary else Colors.textMuted
                    )
                }
                Switch(
                    checked = session.countsTowardWeeklyTotal,
                    onCheckedChange = { onToggleCounts() },
                    colors = SwitchDefaults.colors(
                        checkedThumbColor = Colors.primary,
                        checkedTrackColor = Colors.primary.copy(alpha = 0.4f)
                    )
                )
            }
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Add Regular Session Dialog
// ─────────────────────────────────────────────────────────────────────────────

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddRegularSessionDialog(
    onDismiss: () -> Unit,
    onConfirm: (RegularSession) -> Unit
) {
    val days = listOf("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")

    var name by remember { mutableStateOf("") }
    var selectedDay by remember { mutableIntStateOf(6) } // default Saturday
    var timeHour by remember { mutableStateOf("08") }
    var timeMinute by remember { mutableStateOf("00") }
    var distanceKm by remember { mutableStateOf("") }
    var countsTowardTotal by remember { mutableStateOf(true) }
    var nameError by remember { mutableStateOf(false) }
    var distanceError by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Colors.backgroundSecondary,
        titleContentColor = Colors.textPrimary,
        textContentColor = Colors.textSecondary,
        title = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    painterResource(R.drawable.icon_repeat_vector),
                    contentDescription = null,
                    tint = Colors.primary,
                    modifier = Modifier.size(22.dp)
                )
                Spacer(modifier = Modifier.width(Spacing.sm))
                Text(
                    "Add regular session",
                    style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold)
                )
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.md)) {

                // Session name
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it; nameError = false },
                    label = { Text("Session name") },
                    placeholder = { Text("e.g. Parkrun, Tuesday Running Club") },
                    isError = nameError,
                    supportingText = if (nameError) ({ Text("Please enter a name") }) else null,
                    modifier = Modifier.fillMaxWidth(),
                    colors = groupRunTextFieldColors()
                )

                // Day of week chips
                Text(
                    "Day of week",
                    style = AppTextStyles.small.copy(fontWeight = FontWeight.Medium),
                    color = Colors.textSecondary
                )
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    days.forEachIndexed { index, day ->
                        val selected = selectedDay == index
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(8.dp))
                                .background(
                                    if (selected) Colors.primary.copy(alpha = 0.18f)
                                    else Colors.backgroundTertiary
                                )
                                .border(
                                    width = if (selected) 1.5.dp else 1.dp,
                                    color = if (selected) Colors.primary else Colors.backgroundTertiary,
                                    shape = RoundedCornerShape(8.dp)
                                )
                                .clickable { selectedDay = index }
                                .padding(vertical = 8.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                day,
                                style = AppTextStyles.small.copy(
                                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal
                                ),
                                color = if (selected) Colors.primary else Colors.textMuted
                            )
                        }
                    }
                }

                // Time row
                Text(
                    "Start time",
                    style = AppTextStyles.small.copy(fontWeight = FontWeight.Medium),
                    color = Colors.textSecondary
                )
                Row(
                    horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    OutlinedTextField(
                        value = timeHour,
                        onValueChange = { v ->
                            if (v.length <= 2 && v.all { it.isDigit() }) timeHour = v
                        },
                        label = { Text("HH") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.weight(1f),
                        colors = groupRunTextFieldColors()
                    )
                    Text(":", style = AppTextStyles.h3, color = Colors.textPrimary)
                    OutlinedTextField(
                        value = timeMinute,
                        onValueChange = { v ->
                            if (v.length <= 2 && v.all { it.isDigit() }) timeMinute = v
                        },
                        label = { Text("MM") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.weight(1f),
                        colors = groupRunTextFieldColors()
                    )
                }

                // Distance
                OutlinedTextField(
                    value = distanceKm,
                    onValueChange = { distanceKm = it; distanceError = false },
                    label = { Text("Distance (km)") },
                    placeholder = { Text("e.g. 5.0") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    isError = distanceError,
                    supportingText = if (distanceError) ({ Text("Please enter a valid distance") }) else null,
                    modifier = Modifier.fillMaxWidth(),
                    colors = groupRunTextFieldColors()
                )

                // Counts toward total toggle
                HorizontalDivider(color = Colors.backgroundTertiary)
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            "Count towards weekly total",
                            style = AppTextStyles.body.copy(fontWeight = FontWeight.Medium),
                            color = Colors.textPrimary
                        )
                        Text(
                            "Turn off to keep this as an extra run outside your AI plan count",
                            style = AppTextStyles.small,
                            color = Colors.textMuted
                        )
                    }
                    Spacer(modifier = Modifier.width(Spacing.sm))
                    Switch(
                        checked = countsTowardTotal,
                        onCheckedChange = { countsTowardTotal = it },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = Colors.primary,
                            checkedTrackColor = Colors.primary.copy(alpha = 0.4f)
                        )
                    )
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    nameError = name.isBlank()
                    val dist = distanceKm.toDoubleOrNull()
                    distanceError = dist == null || dist <= 0.0
                    if (!nameError && !distanceError) {
                        onConfirm(
                            RegularSession(
                                name = name.trim(),
                                dayOfWeek = selectedDay,
                                timeHour = timeHour.toIntOrNull()?.coerceIn(0, 23) ?: 8,
                                timeMinute = timeMinute.toIntOrNull()?.coerceIn(0, 59) ?: 0,
                                distanceKm = dist!!,
                                countsTowardWeeklyTotal = countsTowardTotal
                            )
                        )
                    }
                },
                colors = ButtonDefaults.buttonColors(containerColor = Colors.primary),
                shape = RoundedCornerShape(12.dp)
            ) {
                Text("Add session", color = Colors.buttonText, style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold))
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel", color = Colors.textMuted)
            }
        }
    )
}

// ─────────────────────────────────────────────────────────────────────────────
// Goal Link Nudge — shown at the top of GeneratePlanScreen when no goal is linked
// ─────────────────────────────────────────────────────────────────────────────

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DateOfInjuryPickerDialog(
    selectedDate: String,
    onDateSelected: (String) -> Unit
) {
    var showDatePicker by remember { mutableStateOf(false) }
    val datePickerState = rememberDatePickerState()
    
    Column(modifier = Modifier.fillMaxWidth()) {
        Text("Date of Injury", style = AppTextStyles.small, color = Colors.textMuted)
        OutlinedTextField(
            value = selectedDate,
            onValueChange = {},
            readOnly = true,
            placeholder = { Text("Select date (YYYY-MM-DD)") },
            modifier = Modifier
                .fillMaxWidth()
                .clickable { showDatePicker = true },
            trailingIcon = {
                Icon(
                    painter = painterResource(id = R.drawable.icon_calendar),
                    contentDescription = "Pick date",
                    modifier = Modifier.clickable { showDatePicker = true }
                )
            },
            supportingText = { Text("Helps the AI calculate your exact recovery stage", color = Colors.textMuted, style = AppTextStyles.small) }
        )
    }
    
    if (showDatePicker) {
        DatePickerDialog(
            onDismissRequest = { showDatePicker = false },
            confirmButton = {
                Button(
                    onClick = {
                        datePickerState.selectedDateMillis?.let { millis ->
                            // Convert millis to ISO date string (YYYY-MM-DD)
                            val calendar = java.util.Calendar.getInstance().apply { timeInMillis = millis }
                            val year = calendar.get(java.util.Calendar.YEAR)
                            val month = String.format(Locale.US, "%02d", calendar.get(java.util.Calendar.MONTH) + 1)
                            val day = String.format(Locale.US, "%02d", calendar.get(java.util.Calendar.DAY_OF_MONTH))
                            onDateSelected("$year-$month-$day")
                        }
                        showDatePicker = false
                    }
                ) {
                    Text("OK")
                }
            },
            dismissButton = {
                TextButton(onClick = { showDatePicker = false }) {
                    Text("Cancel")
                }
            }
        ) {
            DatePicker(state = datePickerState)
        }
    }
}

/** "Ends on race day" / "Ends on your target date" in place of the length slider. */
@Composable
private fun RaceDayCard(title: String?, isoDate: String?, weeks: Int, isRace: Boolean, fromGoal: Boolean) {
    val dateText = isoDate?.let { ymd ->
        runCatching {
            java.time.LocalDate.parse(ymd).format(java.time.format.DateTimeFormatter.ofPattern("d MMM yyyy", java.util.Locale.getDefault()))
        }.getOrDefault(ymd)
    }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(Colors.backgroundSecondary, androidx.compose.foundation.shape.RoundedCornerShape(12.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Text(if (isRace) "🏁  Ends on race day" else "🎯  Ends on your target date",
            style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold), color = Colors.textPrimary)
        Text(
            listOfNotNull(title, dateText, "$weeks weeks").joinToString(" · "),
            style = AppTextStyles.body, color = Colors.textPrimary
        )
        Text(
            if (fromGoal) "Your plan is built to your goal's date. Change the date on the goal to change its length."
            else "Your plan is built to this date. Clear the date to choose the length yourself.",
            style = AppTextStyles.small, color = Colors.textMuted
        )
    }
}

/** Optional target date for a plan made without a goal (it's saved on the goal the plan creates). */
@Composable
private fun TargetDateField(isoDate: String?, onPick: () -> Unit, onClear: () -> Unit) {
    val text = isoDate?.let { ymd ->
        runCatching {
            java.time.LocalDate.parse(ymd).format(java.time.format.DateTimeFormatter.ofPattern("d MMM yyyy", java.util.Locale.getDefault()))
        }.getOrDefault(ymd)
    }
    FormFieldLabel(text = "Target Date (optional)")
    Spacer(modifier = Modifier.height(Spacing.sm))
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(50.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(Colors.backgroundSecondary)
            .clickable(onClick = onPick)
            .padding(horizontal = Spacing.md),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(text ?: "Select a date", style = AppTextStyles.body, color = if (text == null) Colors.textMuted else Colors.textPrimary)
        if (text != null) {
            Text("Clear", style = AppTextStyles.small, color = Colors.primary, modifier = Modifier.clickable(onClick = onClear))
        } else {
            Icon(painterResource(R.drawable.icon_calendar_vector), contentDescription = "Select date", tint = Colors.textMuted, modifier = Modifier.size(20.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PlanTargetDatePickerDialog(onDismiss: () -> Unit, onConfirm: (String) -> Unit) {
    val tomorrowUtc = java.time.LocalDate.now().plusDays(1).atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli()
    val state = rememberDatePickerState(
        selectableDates = object : SelectableDates {
            override fun isSelectableDate(utcTimeMillis: Long) = utcTimeMillis >= tomorrowUtc
        }
    )
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(onClick = {
                state.selectedDateMillis?.let { millis ->
                    onConfirm(java.time.Instant.ofEpochMilli(millis).atZone(java.time.ZoneOffset.UTC).toLocalDate().toString())
                }
                onDismiss()
            }) { Text("Confirm", color = Colors.primary) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel", color = Colors.textMuted) } },
        colors = DatePickerDefaults.colors(containerColor = Colors.backgroundSecondary)
    ) {
        DatePicker(state = state)
    }
}

@Composable
private fun TrainingDaysModeChip(label: String, selected: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(if (selected) Colors.primary else Colors.backgroundTertiary)
            .clickable(onClick = onClick)
            .padding(vertical = Spacing.md),
        contentAlignment = Alignment.Center
    ) {
        Text(label, style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold),
            color = if (selected) Colors.buttonText else Colors.textPrimary)
    }
}
