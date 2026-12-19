

package live.airuncoach.airuncoach.ui.screens

import live.airuncoach.airuncoach.util.WorkoutPlanContext
import live.airuncoach.airuncoach.util.SINGLE_SESSION_GOAL_TYPE
import live.airuncoach.airuncoach.domain.model.withChosenSession
import android.Manifest
import android.content.Context
import android.os.Build
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.navigation.NavController
import androidx.navigation.NavDestination.Companion.hierarchy
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavOptionsBuilder
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.google.gson.Gson
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

import live.airuncoach.airuncoach.AppRoutes
import live.airuncoach.airuncoach.data.SessionManager
import live.airuncoach.airuncoach.MainActivity
import live.airuncoach.airuncoach.R
import live.airuncoach.airuncoach.domain.model.PhysicalActivityType
import live.airuncoach.airuncoach.domain.model.RunSetupConfig
import live.airuncoach.airuncoach.domain.model.User
import live.airuncoach.airuncoach.ui.components.PromoCodeDialog
import live.airuncoach.airuncoach.ui.components.TrialExpiredWallScreen
import live.airuncoach.airuncoach.ui.theme.AppTextStyles
import live.airuncoach.airuncoach.ui.theme.Colors
import live.airuncoach.airuncoach.util.RunConfigHolder
import live.airuncoach.airuncoach.util.WorkoutHolder
import live.airuncoach.airuncoach.viewmodel.DashboardViewModel
import live.airuncoach.airuncoach.viewmodel.RouteGenerationViewModel
import live.airuncoach.airuncoach.viewmodel.SubscriptionViewModel
import live.airuncoach.airuncoach.viewmodel.TrainingPlanViewModel
import live.airuncoach.airuncoach.viewmodel.VersionCheckViewModel
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height

sealed class Screen(val route: String, val label: String, val resourceId: Int) {
    object Home : Screen("home", "Home", R.drawable.icon_home_vector)
    object History : Screen("history", "History", R.drawable.icon_chart_vector)
    object Goals : Screen("goals", "Goals", R.drawable.icon_target_vector)
    object AiPlans : Screen("ai_plans", "AI Plans", R.drawable.icon_calendar_vector)
    object Profile : Screen("profile", "Profile", R.drawable.icon_profile_vector)
}

val items = listOf(
    Screen.Home,
    Screen.History,
    Screen.Goals,
    Screen.AiPlans,
    Screen.Profile,
)

/**
 * Navigates once the current back-stack entry has actually settled into RESUMED, deferring
 * (polling every 50ms, not dropping) otherwise.
 *
 * Guards against IllegalStateException("no event down from INITIALIZED") — the same
 * Navigation-Compose race the bottom-nav click handler below already guards against (see its
 * comment for the full mechanism), and that RunSessionScreen's auth-validation LaunchedEffect
 * was separately found firing via a swallowed CancellationException (fixed at its source there).
 * Applied here too, to every run_session → run_summary/home navigate call, because this is the
 * highest-stakes call site in that same crash family: it fires exactly when a run finishes
 * saving, including runs ended from the watch — crashing here would cost the user their
 * just-completed run's summary screen, right after upload succeeded.
 */
private fun NavController.navigateWhenResumed(
    scope: CoroutineScope,
    route: String,
    builder: NavOptionsBuilder.() -> Unit = {}
) {
    if (currentBackStackEntry?.lifecycle?.currentState == Lifecycle.State.RESUMED) {
        navigate(route, builder)
        return
    }
    scope.launch {
        while (currentBackStackEntry?.lifecycle?.currentState != Lifecycle.State.RESUMED) {
            delay(50)
        }
        navigate(route, builder)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainScreen(
    onNavigateToLogin: () -> Unit,
    onNavigateToGarminUpdate: (version: String, releaseNote: String) -> Unit = { _, _ -> },
) {
    val navController = rememberNavController()
    val navCoroutineScope = rememberCoroutineScope()
    var showLocationPermissionDialog by remember { mutableStateOf(false) }
    var onLocationPermissionGranted: (() -> Unit)? by remember { mutableStateOf(null) }
    var showPromoCodeDialog by remember { mutableStateOf(false) }
    var promoCodeLoading by remember { mutableStateOf(false) }
    var promoCodeError by remember { mutableStateOf<String?>(null) }

    val versionCheckVm: VersionCheckViewModel = hiltViewModel()
    val garminUpdate  by versionCheckVm.garminUpdateAvailable.collectAsState()
    val wearUpdate    by versionCheckVm.wearUpdateAvailable.collectAsState()
    val context = LocalContext.current

    // This screen's VersionCheckViewModel is its own instance (scoped to the MAIN destination),
    // not the one RootNavigationGraph runs the Android check on — so it has to run the watch
    // checks itself. Before this nothing ever did, and the Garmin prompt below never fired.
    LaunchedEffect(Unit) {
        versionCheckVm.checkWatchApps()
    }

    // When a Garmin companion update is detected, navigate to the update screen
    // (same destination as the push notification path)
    LaunchedEffect(garminUpdate) {
        val update = garminUpdate ?: return@LaunchedEffect
        delay(500L) // let the main UI render first
        onNavigateToGarminUpdate(update.latestVersion, update.releaseNote)
        versionCheckVm.dismissGarminUpdate()
    }

    // ── Trial expiry gate ──────────────────────────────────────────────────
    // Checks the locally-cached user profile on every composition.
    // When the trial has expired the entire app UI is replaced by a full-screen
    // paywall — nothing is accessible until the user upgrades or signs out.
    val subscriptionViewModel: SubscriptionViewModel = hiltViewModel()
    // Reactive access state: recomputed after the server refresh below and after a purchase,
    // so both the trial wall and the lapsed-subscription prompts drop the moment the account
    // is entitled again, without a navigation to force recomposition.
    val subscriptionAccess by subscriptionViewModel.accessState.collectAsState()
    val isTrialExpired = subscriptionAccess == SubscriptionViewModel.SubscriptionAccess.TRIAL_EXPIRED
    val isSubscriptionExpired = subscriptionAccess == SubscriptionViewModel.SubscriptionAccess.SUBSCRIPTION_EXPIRED
    // Lapsed-subscription UX: a dismissible prompt once per app open (foreground), and a
    // dismissible gate whenever a paused feature is tapped. Dashboard + history stay usable.
    var expiredPromptDismissed by remember { mutableStateOf(false) }
    var showExpiredGate by remember { mutableStateOf(false) }
    // Re-read the account from the server every time the app comes to the foreground: store
    // lifecycle events (expiry, refund) land server-side while the user is logged in, and the
    // cached profile was previously only rewritten at login — a lapsed subscriber kept full
    // access until they happened to sign in again.
    val mainLifecycleOwner = androidx.compose.ui.platform.LocalLifecycleOwner.current
    androidx.compose.runtime.DisposableEffect(mainLifecycleOwner) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_START) {
                // Token lifetime is 30 days with no refresh. If it lapsed while the app sat in
                // the background, go to sign-in now instead of leaving every screen failing.
                if (!SessionManager(context).isSessionValid()) {
                    onNavigateToLogin()
                    return@LifecycleEventObserver
                }
                expiredPromptDismissed = false
                navCoroutineScope.launch { subscriptionViewModel.refreshUserFromServer() }
            }
        }
        mainLifecycleOwner.lifecycle.addObserver(observer)
        onDispose { mainLifecycleOwner.lifecycle.removeObserver(observer) }
    }
    // The server rejected the token (401): RetrofitClient has already cleared it, but nothing
    // used to navigate — the app just sat there with every request failing until a restart.
    // The counter is process-wide and never resets, so only a 401 after this screen opened
    // counts. Comparing with > 0 sent every MainScreen opened after an earlier 401 (any 401
    // before sign-in) straight back to LOGIN, which, with a valid session, came straight back
    // here: a LOGIN ↔ MAIN loop every 250 ms that showed as a blank screen until restart.
    val unauthorizedTickAtOpen = remember { live.airuncoach.airuncoach.network.RetrofitClient.unauthorizedEvents.value }
    val unauthorizedTick by live.airuncoach.airuncoach.network.RetrofitClient.unauthorizedEvents.collectAsState()
    LaunchedEffect(unauthorizedTick) {
        if (unauthorizedTick > unauthorizedTickAtOpen) onNavigateToLogin()
    }
    /** Runs [action] unless the subscription has lapsed, in which case the renew gate shows. */
    fun gated(action: () -> Unit) {
        if (isSubscriptionExpired) showExpiredGate = true else action()
    }

    // Permission requests are now handled in LocationPermissionScreen
    // Only request notification permission here if needed
    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
        onResult = { isGranted ->
            // Handle notification permission result
        }
    )

    LaunchedEffect(Unit) {
        // Request notification permission for Android 13+ if not already granted
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    // ── Deep-link / notification routing ──────────────────────────────────────
    // run_summary and run_session live in THIS inner NavHost, not the root one.
    // MainActivity.pendingDeepLink is set by both cold-launch (onCreate) and
    // warm-launch (onNewIntent → handleNotificationIntent) paths and consumed here.
    val deepLinkRoute = MainActivity.pendingDeepLink.value
    LaunchedEffect(deepLinkRoute) {
        val route = deepLinkRoute ?: return@LaunchedEffect

        // Guard: suppress deep-link navigation to a *different* run_summary while
        // the user is already viewing one.  This prevents an accidental tap on the
        // Garmin "sync complete" heads-up notification from replacing the current
        // (correctly plan-linked) run summary with the companion run record, which
        // may not yet have linkedWorkoutId at the moment the notification fires.
        if (route.startsWith("run_summary/")) {
            val currentDest = navController.currentBackStackEntry?.destination?.route
            if (currentDest?.startsWith("run_summary/") == true) {
                val incomingId = route.removePrefix("run_summary/")
                val currentId  = currentDest.removePrefix("run_summary/").split("?")[0]
                if (incomingId != currentId) {
                    Log.d("MainScreen", "Suppressing deep-link to run_summary/$incomingId — already viewing run_summary/$currentId")
                    MainActivity.pendingDeepLink.value = null
                    return@LaunchedEffect
                }
            }
        }

        delay(300) // let the inner NavHost finish initial composition
        Log.d("MainScreen", "Consuming pendingDeepLink → $route")
        try {
            navController.navigate(route)
        } catch (e: Exception) {
            Log.e("MainScreen", "Deep-link navigation failed: $route", e)
        }
        MainActivity.pendingDeepLink.value = null // consume
    }

    // Hide bottom navigation during run session and the full-screen onboarding tour
    val navBackStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = navBackStackEntry?.destination?.route
    val isRunSession = currentRoute?.startsWith("run_session") == true
    val isOnboardingTour = currentRoute == "onboarding_tour" || currentRoute == "onboarding_wrap_up"

    Scaffold(
        containerColor = Colors.backgroundRoot,
        bottomBar = {
            // Completely hide navigation bar during run session or the onboarding tour
            if (isRunSession || isOnboardingTour) return@Scaffold
            
            NavigationBar(
                containerColor = Colors.backgroundRoot.copy(alpha = 0.95f),
                tonalElevation = 8.dp
            ) {
                val navBackStackEntry by navController.currentBackStackEntryAsState()
                val currentDestination = navBackStackEntry?.destination
                val currentRoute = currentDestination?.route
                items.forEach { screen ->
                    // Home is selected when on home, map_my_run_setup, route_generation, or run_session
                    val isSelected = if (screen.route == Screen.Home.route) {
                        currentRoute == Screen.Home.route ||
                                currentRoute?.startsWith("map_my_run_setup") == true ||
                                currentRoute == "route_generation/{distance}/{timeEnabled}/{hours}/{minutes}" ||
                                currentRoute == "route_generating/{distanceKm}" ||
                                currentRoute == "route_selection/{distanceKm}" ||
                                currentRoute == "run_session/{routeId}" ||
                                currentRoute == "run_session"
                    } else {
                        currentDestination?.hierarchy?.any { it.route == screen.route } == true
                    }
                    val isRunSessionRoute = currentRoute?.startsWith("run_session") == true
                    NavigationBarItem(
                        icon = {
                            Icon(
                                painter = painterResource(id = screen.resourceId),
                                contentDescription = screen.label,
                                modifier = Modifier.size(24.dp)
                            )
                        },
                        label = {
                            Text(
                                text = screen.label,
                                style = AppTextStyles.caption.copy(
                                    fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Normal
                                ),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        },
                        selected = isSelected,
                        enabled = !isRunSessionRoute,
                        onClick = {
                            if (isRunSessionRoute) return@NavigationBarItem
                            // Lapsed subscription: Goals and AI Plans are paused features;
                            // Home / History / Profile stay open (Profile is how they renew).
                            if (isSubscriptionExpired &&
                                (screen.route == Screen.Goals.route || screen.route == Screen.AiPlans.route)) {
                                showExpiredGate = true
                                return@NavigationBarItem
                            }
                            // Guard against a rapid double-tap firing navigate() twice before
                            // the first call's back-stack entry finishes transitioning — with
                            // popUpTo(...){inclusive=true} below, a second navigate() can try to
                            // destroy a "home" entry that never reached STARTED, which throws
                            // IllegalStateException("no event down from INITIALIZED") (confirmed
                            // via Crashlytics, Oppo CPH2695). Only navigate once the current
                            // entry has actually settled into RESUMED.
                            // An empty back stack (no current entry) must still be escapable,
                            // or the runner is stuck on a blank screen until they kill the app.
                            val current = navController.currentBackStackEntry
                            val canNavigate = current == null ||
                                current.lifecycle.currentState == androidx.lifecycle.Lifecycle.State.RESUMED
                            if (canNavigate) {
                                navController.navigate(screen.route) {
                                    // Pop everything up to and including home to clear the back stack
                                    popUpTo(Screen.Home.route) {
                                        inclusive = true
                                    }
                                    launchSingleTop = true
                                    restoreState = false
                                }
                            }
                        },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = Colors.primary,
                            unselectedIconColor = Colors.textMuted,
                            selectedTextColor = Colors.primary,
                            unselectedTextColor = Colors.textMuted,
                            indicatorColor = Colors.backgroundRoot,
                            disabledIconColor = Colors.textMuted,
                            disabledTextColor = Colors.textMuted
                        ),
                        alwaysShowLabel = true
                    )
                }
            }
        }
    ) { innerPadding ->
        // ── Trial expiry hard gate ─────────────────────────────────────────────
        // When the trial has expired, cover the entire content area with the paywall.
        // Only "Upgrade" (→ subscription screen inside NavHost) and "Sign Out" are exposed.
        // The NavHost still runs beneath so the subscription screen can be navigated into.
        Box(modifier = Modifier.padding(innerPadding)) {

        NavHost(
            navController,
            startDestination = Screen.Home.route,
            Modifier.fillMaxSize()
        ) {
            composable(Screen.Home.route) { backStackEntry ->
                val dashboardViewModel: DashboardViewModel = hiltViewModel()
                val user by dashboardViewModel.user.collectAsState()
                // Use backStackEntry as refresh key - it changes when navigating back
                val refreshKey = backStackEntry.lifecycle.currentState.hashCode()
                DashboardScreen(
                    onNavigateToSubscription = { navController.navigate("subscription") },
                    onNavigateToRouteGeneration = { gated {
                        val dist = dashboardViewModel.targetDistance.value
                        val timeOn = dashboardViewModel.isTargetTimeEnabled.value
                        val h = dashboardViewModel.targetHours.value
                        val m = dashboardViewModel.targetMinutes.value
                        val s = dashboardViewModel.targetSeconds.value
                        val sessionType = user?.defaultSessionType ?: "RUN"
                        // Same default as a free run: the dashboard's AI Coach setting (on unless the
                        // runner turned it off). Route runs used to open with the coach off; coaching
                        // now fits around navigation, so Daniel made it the default (2026-12-01).
                        val aiCoach = dashboardViewModel.isAiCoachEnabled.value
                        navController.navigate("map_my_run_setup/route/$dist/$timeOn/$h/$m/$s/$aiCoach/$sessionType")
                    } },
                    onNavigateToFreeRunSetup = { gated {
                        val dist = dashboardViewModel.targetDistance.value
                        val timeOn = dashboardViewModel.isTargetTimeEnabled.value
                        val h = dashboardViewModel.targetHours.value
                        val m = dashboardViewModel.targetMinutes.value
                        val s = dashboardViewModel.targetSeconds.value
                        val aiCoach = dashboardViewModel.isAiCoachEnabled.value
                        val sessionType = user?.defaultSessionType ?: "RUN"
                        // For free run mode: preserve dashboard preference
                        navController.navigate("map_my_run_setup/no_route/$dist/$timeOn/$h/$m/$s/$aiCoach/$sessionType")
                    } },
                    onNavigateToRunSession = { gated {
                        navController.navigate("run_session") {
                            popUpTo("map_my_run_setup") { inclusive = true }
                        }
                    } },
                    onNavigateToPreviousRuns = {
                        navController.navigate("previous_runs")
                    },
                    onNavigateToGoals = { gated {
                        navController.navigate(Screen.Goals.route)
                    } },
                    onNavigateToProfile = {
                        navController.navigate(Screen.Profile.route)
                    },
                    onNavigateToHistory = {
                        navController.navigate(Screen.History.route)
                    },
                    onNavigateToLocationPermission = {
                        // Store the callback to refresh permissions when dialog closes
                        onLocationPermissionGranted = { dashboardViewModel.checkLocationPermission() }
                        showLocationPermissionDialog = true
                    },
                    onCreateGoal = { gated {
                        navController.navigate("create_goal")
                    } },
                    onNavigateToWorkoutDetail = { gated {
                        navController.navigate("workout_detail")
                    } },
                    onNavigateToColorOSSetup = {
                        navController.navigate("color_os_setup")
                    },
                    refreshKey = refreshKey
                )
            }
            composable(Screen.History.route) {
                val currentBackStack by navController.currentBackStackEntryAsState()
                PreviousRunsScreen(
                    onNavigateToRunSummary = {
                        navController.navigate("run_summary/$it")
                    },
                    onCompareRuns = { ids ->
                        navController.navigate("run_compare/${ids.joinToString(",")}")
                    },
                    isActiveDestination = currentBackStack?.destination?.route == Screen.History.route
                )
            }
            composable(Screen.Goals.route) {
                val currentBackStack by navController.currentBackStackEntryAsState()
                GoalsScreen(
                    onCreateGoal = { navController.navigate("create_goal") },
                    onNavigateBack = {
                        if (navController.previousBackStackEntry != null) {
                            navController.popBackStack()
                        }
                    },
                    onGeneratePlanForGoal = { goal ->
                        // Store goal for wizard prefill then navigate
                        live.airuncoach.airuncoach.util.GoalPlanHolder.prefilledGoal = goal
                        navController.navigate("generate_plan")
                    },
                    onNavigateToRunSummary = { runId ->
                        navController.navigate("run_summary/$runId")
                    },
                    isActiveDestination = currentBackStack?.destination?.route == Screen.Goals.route
                )
            }
            composable(Screen.Profile.route) {
                ProfileScreen(
                    onNavigateToLogin = onNavigateToLogin,
                    onNavigateToFriends = { navController.navigate("friends") },
                    onNavigateToGroupRuns = { navController.navigate("group_runs") },
                    onNavigateToCoachSettings = { navController.navigate("coach_settings") },
                    onNavigateToPersonalDetails = { navController.navigate("personal_details") },
                    onNavigateToFitnessLevel = { navController.navigate("fitness_level") },
                    onNavigateToMyData = { navController.navigate("my_data") },
                    onNavigateToBadges = { navController.navigate("badges") },
                    onNavigateToYearInReview = { navController.navigate("year_in_review") },
                    onNavigateToGoals = { navController.navigate("goals") },
                    onNavigateToDistanceScale = { navController.navigate("distance_scale") },
                    onNavigateToTour = { navController.navigate("onboarding_tour") },
                    onNavigateToNotifications = { navController.navigate("notification_settings") },
                    onNavigateToConnectedDevices = { navController.navigate("connected_devices") },
                    onNavigateToSubscription = { navController.navigate("subscription") },
                    onNavigateToCoachingProgramme = { navController.navigate("coaching_programme") },
                    onNavigateToInjuries = { navController.navigate("injuries") },
                    onNavigateToUsefulTips = { navController.navigate("useful_tips") }
                )
            }
            composable("useful_tips") {
                UsefulTipsScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onNavigateToColorOSSetup = { navController.navigate("color_os_setup") }
                )
            }
            composable("color_os_setup") {
                ColorOSSetupScreen(
                    onNavigateBack = { navController.popBackStack() }
                )
            }
            composable("my_data") {
                MyDataScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onOpenYearInReview = { navController.navigate("year_in_review") }
                )
            }
            composable("year_in_review") {
                YearInReviewScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onShare = { year, templateId ->
                        navController.navigate("share_year/$year?template=${templateId ?: ""}")
                    }
                )
            }
            // Year share cards with no run (My Data → Your year)
            composable(
                route = "share_year/{year}?template={template}",
                arguments = listOf(
                    androidx.navigation.navArgument("year") { type = androidx.navigation.NavType.IntType },
                    androidx.navigation.navArgument("template") { type = androidx.navigation.NavType.StringType; defaultValue = "" }
                )
            ) { backStackEntry ->
                ShareImageEditorScreen(
                    runId = "",
                    year = backStackEntry.arguments?.getInt("year"),
                    initialTemplateId = backStackEntry.arguments?.getString("template")?.ifBlank { null },
                    onNavigateBack = { navController.popBackStack() }
                )
            }
            composable("injuries") {
                InjuryManagementScreen(
                    onNavigateBack = { navController.popBackStack() }
                )
            }
            // Map My Run Setup Screen (the beautiful redesigned one!)
            composable("map_my_run_setup/{mode}/{dist}/{timeOn}/{h}/{m}/{s}/{aiCoach}/{sessionType}") { backStackEntry ->
                val mode = backStackEntry.arguments?.getString("mode") ?: "route"
                val dist = backStackEntry.arguments?.getString("dist")?.toFloatOrNull() ?: 5f
                val timeOn = backStackEntry.arguments?.getString("timeOn")?.toBooleanStrictOrNull() ?: false
                val h = backStackEntry.arguments?.getString("h")?.toIntOrNull() ?: 0
                val m = backStackEntry.arguments?.getString("m")?.toIntOrNull() ?: 0
                val s = backStackEntry.arguments?.getString("s")?.toIntOrNull() ?: 0
                val aiCoach = backStackEntry.arguments?.getString("aiCoach")?.toBooleanStrictOrNull() ?: false
                val sessionType = backStackEntry.arguments?.getString("sessionType") ?: "RUN"
                val parentEntry = remember(backStackEntry) {
                    navController.getBackStackEntry(navController.graph.id)
                }
                val routeViewModel: RouteGenerationViewModel = hiltViewModel(parentEntry)
                var isNavigatingToRoute by remember { mutableStateOf(false) }
                
                // Reset isNavigatingToRoute flag when navigating back to this screen
                // This allows users to re-generate routes after coming back from route selection
                LaunchedEffect(backStackEntry) {
                    isNavigatingToRoute = false
                }
                
                MapMyRunSetupScreen(
                    onGetGarminWatchApp = { navController.navigate("garmin_watch_app") },
                    mode = mode,
                    initialDistance = dist,
                    initialTargetTimeEnabled = timeOn,
                    initialHours = h,
                    initialMinutes = m,
                    initialSeconds = s,
                    initialAiCoachEnabled = aiCoach,
                    initialSessionType = sessionType,
                    onNavigateBack = { navController.popBackStack() },
                    onGenerateRoute = { distance, hasTime, hours, minutes, seconds, liveTrackingEnabled, liveTrackingObservers, isGroupRun, groupRunParticipants, latitude, longitude, aiCoach, activityTypeString, chosenSession ->
                        // Guard against double-taps - only allow one navigation at a time
                        if (isNavigatingToRoute) return@MapMyRunSetupScreen
                        isNavigatingToRoute = true

                        // Clear any previous routes/error so route_generating starts fresh
                        // (without this, stale routes from a previous generation cause immediate
                        //  auto-navigation to route_selection with old results)
                        routeViewModel.clearRoutes()
                        routeViewModel.clearError()

                        // Store route generation params to RouteGenerationParamsHolder for later use
                        live.airuncoach.airuncoach.util.RouteGenerationParamsHolder.setParams(
                            distance = distance,
                            hasTime = hasTime,
                            hours = hours,
                            minutes = minutes,
                            seconds = seconds,
                            latitude = latitude,
                            longitude = longitude,
                            aiCoachEnabled = aiCoach,
                            liveTrackingEnabled = liveTrackingEnabled,
                            liveTrackingObservers = liveTrackingObservers,
                            isGroupRun = isGroupRun,
                            groupRunParticipants = groupRunParticipants,
                            activityType = activityTypeString
                        )
                        live.airuncoach.airuncoach.util.RouteGenerationParamsHolder.chosenSession = chosenSession
                        
                        // Navigate to check_route_availability - it will handle the API check itself
                        navController.navigate("check_route_availability")
                    },
                    onStartRunWithoutRoute = { distance, hasTime, hours, minutes, seconds, liveTrackingEnabled, liveTrackingObservers, isGroupRun, groupRunParticipants, activityTypeString, isWatchMode, aiCoachEnabled, chosenSession ->
                        // Create RunSetupConfig and start run without route — preserve social settings
                        val activityType = if (activityTypeString.equals("walk", ignoreCase = true)) PhysicalActivityType.WALK else PhysicalActivityType.RUN
                        val config = RunSetupConfig(
                            activityType = activityType,
                            targetDistance = distance,
                            hasTargetTime = hasTime,
                            targetHours = hours,
                            targetMinutes = minutes,
                            targetSeconds = seconds,
                            // The setup screen's AI Coach toggle — was dropped here, so every
                            // no-route run used RunSetupConfig's default (on) whatever was chosen.
                            aiCoachEnabled = aiCoachEnabled,
                            liveTrackingEnabled = liveTrackingEnabled,
                            liveTrackingObservers = liveTrackingObservers,
                            isGroupRun = isGroupRun,
                            groupRunParticipants = groupRunParticipants,
                            isWatchMode = isWatchMode
                        ).withChosenSession(chosenSession)
                        RunConfigHolder.setConfig(config)
                        navController.navigate("run_session") {
                            popUpTo("map_my_run_setup") { inclusive = true }
                        }
                    }
                )
            }
            
            // ── Run Route Availability Check ──────────────────────────────────
            // NOTE: There is a second composable("check_route_availability") below (the active one).
            // This first registration is intentionally kept as dead code to avoid NavGraph conflicts,
            // but the second one (lower in file) is the one that actually runs.
            composable("check_route_availability_legacy_unused") { backStackEntry ->
                val featureLimitViewModel: live.airuncoach.airuncoach.viewmodel.FeatureLimitViewModel = hiltViewModel()
                val availability by featureLimitViewModel.runRouteAvailability.collectAsState()
                val isLoading by featureLimitViewModel.runRouteLoading.collectAsState()

                if (isLoading) {
                    // Show loading while we check
                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator()
                    }
                } else if (availability != null) {
                    if (availability!!.isAvailable) {
                        // User can create route - navigate and cleanup
                        LaunchedEffect(Unit) {
                            featureLimitViewModel.resetRunRouteAvailability()
                            // Get stored params from holder
                            val params = live.airuncoach.airuncoach.util.RouteGenerationParamsHolder.peek()
                            if (params != null) {
                                // Navigate to loading screen - route generation will happen there
                                navController.navigate("route_generating/${params.distance.toInt()}") {
                                    popUpTo("check_route_availability") { inclusive = true }
                                }
                            } else {
                                // No params - go back
                                navController.popBackStack()
                            }
                        }
                    } else {
                        // Limit reached - show upsell screen
                        live.airuncoach.airuncoach.ui.components.RunRouteLimitUpsellScreen(
                            nextRenewalDate = availability!!.renewalDate,
                            usedCount = availability!!.used,
                            limitCount = availability!!.limit,
                            onUpgradeClick = {
                                // Navigate to subscription screen
                                navController.navigate(Screen.Profile.route) {
                                    popUpTo("check_route_availability") { inclusive = true }
                                }
                            },
                            onPromoCodeClick = {
                                // Go back
                                navController.popBackStack()
                            },
                            onBackClick = {
                                navController.popBackStack()
                            }
                        )
                    }
                } else {
                    // Default: allow access (error case)
                    LaunchedEffect(Unit) {
                        featureLimitViewModel.resetRunRouteAvailability()
                        // Get stored params from holder
                        val params = live.airuncoach.airuncoach.util.RouteGenerationParamsHolder.peek()
                        if (params != null) {
                            // Navigate to loading screen - route generation will happen there
                            navController.navigate("route_generating/${params.distance.toInt()}") {
                                popUpTo("check_route_availability") { inclusive = true }
                            }
                        } else {
                            // No params - go back
                            navController.popBackStack()
                        }
                    }
                }
            }
            
            // NEW: Route Generating Loading Screen
            composable("route_generating/{distanceKm}") { backStackEntry ->
                val context = LocalContext.current
                val distanceKm = backStackEntry.arguments?.getString("distanceKm")?.toDoubleOrNull() ?: 5.0
                
                // Get user's coach name from SharedPreferences
                val sharedPrefs = context.getSharedPreferences("user_prefs", Context.MODE_PRIVATE)
                val gson = Gson()
                val userJson = sharedPrefs.getString("user", null)
                val user = if (userJson != null) gson.fromJson(userJson, User::class.java) else null
                val coachName = user?.coachName ?: "AI Coach"
                
                // Get activity-scoped ViewModel (SAME instance as setup screen!)
                val parentEntry = remember(backStackEntry) {
                    navController.getBackStackEntry(navController.graph.id)
                }
                val viewModel: RouteGenerationViewModel = hiltViewModel(parentEntry)
                val routes by viewModel.routes.collectAsState()
                val isLoading by viewModel.isLoading.collectAsState()
                val error by viewModel.error.collectAsState()
                
                // Trigger route generation when this screen is first shown
                LaunchedEffect(Unit) {
                    // Consume params here - this is the definitive place generation happens
                    val params = live.airuncoach.airuncoach.util.RouteGenerationParamsHolder.consume()
                    if (params != null && routes.isEmpty() && !isLoading) {
                        Log.d("RouteNavigation", "🚀 Starting route generation from route_generating screen")
                        
                        // Store target time + distance so it persists through route generation → selection → run session
                        viewModel.setTargetTime(params.hasTime, params.hours, params.minutes, params.seconds, params.distance.toDouble())
                        // Same for the social settings picked on the setup screen — RouteGenerationParamsHolder
                        // is consumed/nulled right after this, so anything not copied onto this
                        // parent-scoped ViewModel here would be silently dropped by route_selection.
                        viewModel.setSocialSettings(
                            liveTrackingEnabled = params.liveTrackingEnabled,
                            liveTrackingObservers = params.liveTrackingObservers,
                            isGroupRun = params.isGroupRun,
                            groupRunParticipants = params.groupRunParticipants,
                            aiCoachEnabled = params.aiCoachEnabled
                        )
                        viewModel.setActivityType(params.activityType)

                        // Generate routes with GPS location
                        val targetTimeMinutes = if (params.hasTime) params.hours * 60 + params.minutes else null
                        
                        viewModel.generateIntelligentRoutes(
                            latitude = params.latitude,
                            longitude = params.longitude,
                            distanceKm = params.distance.toDouble(),
                            activityType = params.activityType.lowercase(),
                            preferTrails = true,
                            avoidHills = false,
                            targetTime = targetTimeMinutes,
                            aiCoachEnabled = params.aiCoachEnabled
                        )
                    } else if (params == null) {
                        Log.e("RouteNavigation", "❌ No route params available - cannot generate routes")
                    }
                }
                
                // Show loading screen (or error state if generation failed)
                RouteGeneratingLoadingScreen(
                    distanceKm = distanceKm,
                    coachName = coachName,
                    error = if (!isLoading) error else null,
                    onRetry = {
                        viewModel.retryGeneration()
                    },
                    onGoBack = {
                        viewModel.clearError()
                        navController.popBackStack()
                    }
                )
                
                // Auto-navigate when routes are ready.
                // Enforce a minimum 3-second loading time so the backend has a chance to
                // assess all tiers and return the best possible set of routes.
                // This prevents the screen flashing away instantly when only 1 route is found quickly.
                val generationStartTime = remember { System.currentTimeMillis() }
                LaunchedEffect(routes.size, isLoading) {
                    Log.d("RouteNavigation", "📊 Routes size: ${routes.size}, isLoading: $isLoading, error: $error")
                    if (routes.isNotEmpty() && !isLoading) {
                        val elapsed = System.currentTimeMillis() - generationStartTime
                        val minLoadMs = 3_000L
                        if (elapsed < minLoadMs) {
                            Log.d("RouteNavigation", "⏳ Waiting ${minLoadMs - elapsed}ms to meet minimum load time...")
                            delay(minLoadMs - elapsed)
                        }
                        Log.d("RouteNavigation", "✨ AUTO-NAVIGATING to route selection with ${routes.size} routes")
                        navController.navigate("route_selection/${distanceKm.toInt()}") {
                            popUpTo("route_generating/${distanceKm.toInt()}") { inclusive = true }
                        }
                    }
                }
            }
            
            // Screen 3: Route Selection
            composable("route_selection/{distanceKm}") { backStackEntry ->
                val distanceKm = backStackEntry.arguments?.getString("distanceKm")?.toDoubleOrNull() ?: 5.0
                // Get activity-scoped ViewModel (SAME instance as setup and loading screens!)
                val parentEntry = remember(backStackEntry) {
                    navController.getBackStackEntry(navController.graph.id)
                }
                val viewModel: RouteGenerationViewModel = hiltViewModel(parentEntry)
                val routes by viewModel.routes.collectAsState()
                val hasTargetTime by viewModel.hasTargetTime.collectAsState()
                val targetHours by viewModel.targetHours.collectAsState()
                val targetMinutes by viewModel.targetMinutes.collectAsState()
                val targetSeconds by viewModel.targetSeconds.collectAsState()
                val originalTargetDistanceKm by viewModel.originalTargetDistanceKm.collectAsState()
                val liveTrackingEnabled by viewModel.liveTrackingEnabled.collectAsState()
                val liveTrackingObservers by viewModel.liveTrackingObservers.collectAsState()
                val isGroupRun by viewModel.isGroupRun.collectAsState()
                val groupRunParticipants by viewModel.groupRunParticipants.collectAsState()
                val socialAiCoachEnabled by viewModel.aiCoachEnabled.collectAsState()
                val routeActivityType by viewModel.activityType.collectAsState()
                var selectedRouteId by remember { mutableStateOf<String?>(null) }
                // Seeded from the setup screen's AI Coach toggle (previously always started
                // false here regardless of what was chosen on MapMyRunSetupScreen) — still
                // freely re-toggleable on this screen via onAiCoachToggle below.
                var aiCoachEnabled by remember { mutableStateOf(socialAiCoachEnabled) }
                
                // Shared by both the phone-start and watch-prepare CTAs below — the only
                // difference is isWatchMode, which controls whether RunSessionScreen waits in
                // standby for a watch "start" command instead of auto-starting phone tracking.
                val startSelectedRoute: (Boolean) -> Unit = startRoute@{ isWatchMode ->
                    // Get selected route and store in RunConfigHolder
                    val routeId = selectedRouteId ?: return@startRoute
                    val route = routes.find { it.id == routeId } ?: return@startRoute
                    // Pro-rata target time based on actual route distance vs original target distance
                    // e.g. User set 22min for 5km, picks 4.7km route → adjusted time = 22 * (4.7/5.0) = 20:41
                    val adjustedHours: Int
                    val adjustedMinutes: Int
                    val adjustedSeconds: Int
                    if (hasTargetTime && originalTargetDistanceKm > 0) {
                        val originalTotalSeconds = targetHours * 3600 + targetMinutes * 60 + targetSeconds
                        val ratio = route.distance / originalTargetDistanceKm
                        val adjustedTotalSeconds = (originalTotalSeconds * ratio).toInt()
                        adjustedHours = adjustedTotalSeconds / 3600
                        adjustedMinutes = (adjustedTotalSeconds % 3600) / 60
                        adjustedSeconds = adjustedTotalSeconds % 60
                    } else {
                        adjustedHours = targetHours
                        adjustedMinutes = targetMinutes
                        adjustedSeconds = targetSeconds
                    }

                    // Create RunSetupConfig with route + pro-rated target time
                    val config = RunSetupConfig(
                        // Setup-screen toggle — previously never set here, so every routed
                        // session ran as RUN regardless of the WALK selection.
                        activityType = PhysicalActivityType.fromString(routeActivityType),
                        targetDistance = route.distance.toFloat(),
                        hasTargetTime = hasTargetTime,
                        targetHours = adjustedHours,
                        targetMinutes = adjustedMinutes,
                        targetSeconds = adjustedSeconds,
                        route = route,
                        isWatchMode = isWatchMode,
                        aiCoachEnabled = aiCoachEnabled,
                        // Social settings picked on MapMyRunSetupScreen — previously dropped
                        // entirely for routed runs (only "Start without route" carried these).
                        liveTrackingEnabled = liveTrackingEnabled,
                        liveTrackingObservers = liveTrackingObservers,
                        isGroupRun = isGroupRun,
                        groupRunParticipants = groupRunParticipants
                    ).withChosenSession(live.airuncoach.airuncoach.util.RouteGenerationParamsHolder.chosenSession)
                    RunConfigHolder.setConfig(config)

                    navController.navigate("run_session/$routeId") {
                        popUpTo("route_selection/${distanceKm.toInt()}") { inclusive = true }
                    }
                }

                RouteSelectionScreen(
                    routes = routes,
                    distanceKm = distanceKm,
                    selectedRouteId = selectedRouteId,
                    onRouteSelected = { selectedRouteId = it },
                    onStartRun = { startSelectedRoute(false) },
                    onPrepareForWatch = { startSelectedRoute(true) },
                    onBack = { navController.popBackStack() },
                    onRegenerateRoutes = {
                        viewModel.clearRoutes()
                        navController.navigate("map_my_run_setup/route/${distanceKm}/${hasTargetTime}/${targetHours}/${targetMinutes}/${targetSeconds}/${aiCoachEnabled}/${routeActivityType}") {
                            popUpTo("route_selection/${distanceKm.toInt()}") { inclusive = true }
                        }
                    },
                    aiCoachEnabled = aiCoachEnabled,
                    onAiCoachToggle = { aiCoachEnabled = it }
                )
            }
            // Run session WITHOUT a route
            composable("run_session") {
                RunSessionScreen(
                    hasRoute = false,
                    onUpgrade = { RunConfigHolder.clearConfig(); navController.navigate("subscription") },
                    onEndRun = { runId ->
                        navController.navigateWhenResumed(navCoroutineScope, "run_summary/$runId") {
                            popUpTo("run_session") { inclusive = true }
                        }
                    },
                    onCancel = {
                        // Clear run config and go back to dashboard
                        RunConfigHolder.clearConfig()
                        navController.navigateWhenResumed(navCoroutineScope, Screen.Home.route) {
                            popUpTo(Screen.Home.route) { inclusive = true }
                        }
                    }
                )
            }
            // Run session WITH a route
            composable("run_session/{routeId}") { backStackEntry ->
                val routeId = backStackEntry.arguments?.getString("routeId") ?: ""
                RunSessionScreen(
                    hasRoute = routeId.isNotEmpty(),
                    onUpgrade = { RunConfigHolder.clearConfig(); navController.navigate("subscription") },
                    onEndRun = { runId ->
                        navController.navigateWhenResumed(navCoroutineScope, "run_summary/$runId") {
                            popUpTo("run_session/{routeId}") { inclusive = true }
                        }
                    },
                    onCancel = {
                        // Clear run config and go back to dashboard
                        RunConfigHolder.clearConfig()
                        navController.navigateWhenResumed(navCoroutineScope, Screen.Home.route) {
                            popUpTo(Screen.Home.route) { inclusive = true }
                        }
                    }
                )
            }
            // Run session for a group run
            composable("run_session/group/{groupRunId}") { backStackEntry ->
                val groupRunId = backStackEntry.arguments?.getString("groupRunId") ?: ""
                RunSessionScreen(
                    hasRoute = false,
                    groupRunId = groupRunId,  // Pass group run context to the session
                    onUpgrade = { RunConfigHolder.clearConfig(); navController.navigate("subscription") },
                    onEndRun = { runId ->
                        navController.navigateWhenResumed(navCoroutineScope, "run_summary/$runId") {
                            popUpTo("run_session/group/{groupRunId}") { inclusive = true }
                        }
                    },
                    onCancel = {
                        // Clear run config and go back to group run detail
                        RunConfigHolder.clearConfig()
                        navController.popBackStack()
                    }
                )
            }
            composable("run_summary/{runId}") { backStackEntry ->
                val runId = backStackEntry.arguments?.getString("runId")
                RunSummaryScreenFlagship(
                    runId = runId ?: "",
                    // Only pop if this summary is still the top screen. The delete's success
                    // callback arrives seconds later; if the runner had already backed out,
                    // a plain popBackStack() removed History as well, leaving an empty NavHost
                    // (blank screen, bottom bar dead because no entry is RESUMED).
                    onNavigateBack = {
                        if (navController.currentBackStackEntry?.id == backStackEntry.id) {
                            if (!navController.popBackStack()) {
                                navController.navigate(Screen.Home.route)
                            }
                        }
                    },
                    onNavigateToLogin = {
                        navController.navigate("login") {
                            popUpTo("login") { inclusive = true }
                        }
                    },
                    onNavigateToShareImage = { id ->
                        navController.navigate("share_image/$id")
                    },
                    onNavigateToShareVideo = { id ->
                        navController.navigate("run_video/$id")
                    },
                    onNavigateToSubscription = {
                        navController.navigate("subscription")
                    },
                    onNavigateToBadges = { navController.navigate("badges") },
                    onNavigateToRun = { id -> navController.navigate("run_summary/$id") },
                )
            }
            // Trophy cabinet (server/badges.ts)
            composable("badges") {
                BadgesScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onOpenRun = { id -> navController.navigate("run_summary/$id") },
                    onShare = { navController.navigate("share_badges") },
                )
            }
            // Badge showcase share cards (from the trophy cabinet)
            composable("share_badges") {
                ShareImageEditorScreen(
                    runId = "",
                    badges = true,
                    onNavigateBack = { navController.popBackStack() }
                )
            }
            // Compare 2–3 runs (comma-separated IDs)
            composable("run_compare/{runIds}") { backStackEntry ->
                RunCompareScreen(
                    onNavigateBack = {
                        if (navController.currentBackStackEntry?.id == backStackEntry.id) navController.popBackStack()
                    },
                    onOpenRun = { id -> navController.navigate("run_summary/$id") }
                )
            }
            composable("run_video/{runId}") { backStackEntry ->
                val runId = backStackEntry.arguments?.getString("runId") ?: ""
                RunVideoScreen(
                    runId          = runId,
                    onNavigateBack = { navController.popBackStack() }
                )
            }
            composable("share_image/{runId}") { backStackEntry ->
                val runId = backStackEntry.arguments?.getString("runId") ?: ""
                ShareImageEditorScreen(
                    runId = runId,
                    onNavigateBack = { navController.popBackStack() }
                )
            }
            // Observer run session (invited to watch a friend's live run)
            composable("observer_session/{sessionId}") { backStackEntry ->
                val sessionId = backStackEntry.arguments?.getString("sessionId") ?: ""
                ObserverRunSessionScreen(
                    sessionId = sessionId,
                    onNavigateBack = { navController.popBackStack() },
                    isStandaloneObserver = false,
                    onViewRunSummary = { runId -> navController.navigate("run_summary/$runId") }
                )
            }

            // Standalone observer session (accessed from login screen with token)
            composable("observer_session_standalone/{sessionId}") { backStackEntry ->
                val sessionId = backStackEntry.arguments?.getString("sessionId") ?: ""
                ObserverRunSessionScreen(
                    sessionId = sessionId,
                    onNavigateBack = { navController.popBackStack() },
                    isStandaloneObserver = true
                )
            }
            
            // Observer login for non-registered users (via email invite token)
            composable("observer_login/{token}") { backStackEntry ->
                val token = backStackEntry.arguments?.getString("token") ?: ""
                ObserverLoginScreen(
                    initialToken = token,
                    onObserverSessionStarted = { sessionId ->
                        // Navigate to observer session with the validated token
                        navController.navigate("observer_session/$sessionId") {
                            popUpTo("observer_login/$token") { inclusive = true }
                        }
                    },
                    onNavigateBack = { navController.popBackStack() }
                )
            }
            
            composable("previous_runs") {
                val currentBackStack by navController.currentBackStackEntryAsState()
                PreviousRunsScreen(
                    onNavigateToRunSummary = {
                        navController.navigate("run_summary/$it")
                    },
                    isActiveDestination = currentBackStack?.destination?.route == "previous_runs"
                )
            }
            composable("create_goal") {
                CreateGoalScreen(
                    onDismiss = { navController.popBackStack() },
                    onCreateGoal = {
                        // TODO: Save goal
                        navController.popBackStack()
                    }
                )
            }
            composable("friends") {
                FriendsScreen(
                    onNavigateBack = { navController.popBackStack() }
                )
            }
            // ── Coaching Programme routes ───────────────────────────────────────
            composable(Screen.AiPlans.route) {
                val currentBackStack by navController.currentBackStackEntryAsState()
                val featureLimitViewModel: live.airuncoach.airuncoach.viewmodel.FeatureLimitViewModel = hiltViewModel()
                
                CoachingProgrammeScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onCreatePlan = {
                        // Check feature availability before navigating
                        featureLimitViewModel.checkAiPlanAvailability()
                        navController.navigate("check_plan_availability")
                    },
                    onOpenPlan = { planId -> navController.navigate("training_plan/$planId") },
                    onNavigateToSubscription = { navController.navigate(Screen.Profile.route) },
                    isActiveDestination = currentBackStack?.destination?.route == Screen.AiPlans.route,
                    onDesignSession = { navController.navigate("create_single_session") },
                    onOpenSession = { item ->
                        WorkoutHolder.currentWorkout = item.workout
                        WorkoutHolder.planContext = WorkoutPlanContext(
                            planId = item.planId, goalType = SINGLE_SESSION_GOAL_TYPE, weekNumber = 1, totalWeeks = 1
                        )
                        navController.navigate("workout_detail")
                    }
                )
            }
            // Keep legacy route for backwards compatibility with ProfileScreen
            composable("coaching_programme") {
                val currentBackStack by navController.currentBackStackEntryAsState()
                val featureLimitViewModel: live.airuncoach.airuncoach.viewmodel.FeatureLimitViewModel = hiltViewModel()
                
                CoachingProgrammeScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onCreatePlan = {
                        // Check feature availability before navigating
                        featureLimitViewModel.checkAiPlanAvailability()
                        navController.navigate("check_plan_availability")
                    },
                    onOpenPlan = { planId -> navController.navigate("training_plan/$planId") },
                    onNavigateToSubscription = { navController.navigate(Screen.Profile.route) },
                    isActiveDestination = currentBackStack?.destination?.route == "coaching_programme",
                    onDesignSession = { navController.navigate("create_single_session") },
                    onOpenSession = { item ->
                        WorkoutHolder.currentWorkout = item.workout
                        WorkoutHolder.planContext = WorkoutPlanContext(
                            planId = item.planId, goalType = SINGLE_SESSION_GOAL_TYPE, weekNumber = 1, totalWeeks = 1
                        )
                        navController.navigate("workout_detail")
                    }
                )
            }
            // ── One-off AI session (routes-single-sessions.ts) ──────────────
            composable("create_single_session") {
                CreateSingleSessionScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onReady = { workout, planId ->
                        WorkoutHolder.currentWorkout = workout
                        WorkoutHolder.planContext = WorkoutPlanContext(
                            planId = planId, goalType = SINGLE_SESSION_GOAL_TYPE, weekNumber = 1, totalWeeks = 1
                        )
                        navController.navigate("workout_detail") {
                            popUpTo("create_single_session") { inclusive = true }
                        }
                    },
                    onUpgrade = { navController.navigate("subscription") }
                )
            }
            // ── AI Plan Availability Check ──────────────────────────────────
            composable("check_plan_availability") {
                val featureLimitViewModel: live.airuncoach.airuncoach.viewmodel.FeatureLimitViewModel = hiltViewModel()
                val availability by featureLimitViewModel.aiPlanAvailability.collectAsState()
                val isLoading by featureLimitViewModel.aiPlanLoading.collectAsState()

                if (isLoading) {
                    // Show loading while we check
                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator()
                    }
                } else if (availability != null) {
                    if (availability!!.isAvailable) {
                        // User can create plan - navigate and cleanup
                        LaunchedEffect(Unit) {
                            featureLimitViewModel.resetAiPlanAvailability()
                            navController.navigate("generate_plan") {
                                popUpTo("check_plan_availability") { inclusive = true }
                            }
                        }
                    } else {
                        // Limit reached - show upsell screen
                        live.airuncoach.airuncoach.ui.components.AiPlanLimitUpsellScreen(
                            nextRenewalDate = availability!!.renewalDate,
                            usedCount = availability!!.used,
                            limitCount = availability!!.limit,
                            notIncluded = availability!!.notIncluded,
                            message = availability!!.serverMessage,
                            onUpgradeClick = {
                                // Straight to the subscription screen (not just the profile tab)
                                navController.navigate("subscription") {
                                    popUpTo("check_plan_availability") { inclusive = true }
                                }
                            },
                            onPromoCodeClick = {
                                // Show promo code dialog
                                showPromoCodeDialog = true
                            },
                            onBackClick = {
                                navController.popBackStack()
                            }
                        )
                    }
                } else {
                    // Default: allow access (error case)
                    LaunchedEffect(Unit) {
                        featureLimitViewModel.resetAiPlanAvailability()
                        navController.navigate("generate_plan") {
                            popUpTo("check_plan_availability") { inclusive = true }
                        }
                    }
                }
            }
            // ── Run Route Availability Check ───────────────────────��─────────
            // This is the ACTIVE composable for "check_route_availability".
            // Key fix: ONLY navigate to route_generating from the availability.isAvailable branch.
            // The else branch (null availability, not yet loaded) shows a loading indicator.
            // This prevents a race condition where two navigations to route_generating were created:
            //   1. The else branch fires on the very first frame (before isLoading becomes true)
            //   2. The isAvailable branch fires after the API returns
            // Both would push route_generating, the second with null params → stuck loading forever.
            composable("check_route_availability") {
                val featureLimitViewModel: live.airuncoach.airuncoach.viewmodel.FeatureLimitViewModel = hiltViewModel()
                val availability by featureLimitViewModel.runRouteAvailability.collectAsState()
                val isLoading by featureLimitViewModel.runRouteLoading.collectAsState()
                
                // Trigger availability check. This sets isLoading=true on next dispatch,
                // which prevents the else branch below from ever navigating.
                LaunchedEffect(Unit) {
                    featureLimitViewModel.checkRunRouteAvailability()
                }

                when {
                    // Loading OR not yet started (first frame, before isLoading=true is dispatched)
                    isLoading || availability == null -> {
                        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator()
                        }
                    }
                    availability!!.isAvailable -> {
                        // User can create route - navigate ONCE from here
                        val params = live.airuncoach.airuncoach.util.RouteGenerationParamsHolder.peek()
                        if (params != null) {
                            LaunchedEffect(Unit) {
                                featureLimitViewModel.resetRunRouteAvailability()
                                navController.navigate("route_generating/${params.distance.toInt()}") {
                                    popUpTo("check_route_availability") { inclusive = true }
                                }
                            }
                        } else {
                            LaunchedEffect(Unit) {
                                navController.popBackStack()
                            }
                        }
                    }
                    else -> {
                        // Limit reached - show upsell screen
                        live.airuncoach.airuncoach.ui.components.RunRouteLimitUpsellScreen(
                            nextRenewalDate = availability!!.renewalDate,
                            usedCount = availability!!.used,
                            limitCount = availability!!.limit,
                            onUpgradeClick = {
                                navController.navigate(Screen.Profile.route) {
                                    popUpTo("check_route_availability") { inclusive = true }
                                }
                            },
                            onPromoCodeClick = { showPromoCodeDialog = true },
                            onBackClick = { navController.popBackStack() }
                        )
                    }
                }
            }
            composable("generate_plan") {
                val goal = live.airuncoach.airuncoach.util.GoalPlanHolder.consume()
                GeneratePlanScreen(
                    prefilledGoal = goal,
                    onNavigateBack = { navController.popBackStack() },
                    onPlanCreated = { planId ->
                        // Pop the generate_plan screen off the stack (inclusive),
                        // then navigate to the new plan — works whether we came from
                        // coaching_programme OR the goals screen.
                        navController.navigate("training_plan/$planId") {
                            popUpTo("generate_plan") { inclusive = true }
                        }
                    },
                    onCreateGoalFirst = {
                        // Navigate to CreateGoalScreen in "returnToPlan" mode.
                        // After goal creation the screen will navigate back to generate_plan
                        // with the goal pre-filled via GoalPlanHolder.
                        navController.navigate("create_goal_for_plan")
                    },
                    onNavigateToSubscription = { navController.navigate("subscription") }
                )
            }

            composable("create_goal_for_plan") {
                CreateGoalScreen(
                    onDismiss = { navController.popBackStack() },
                    onCreateGoal = { navController.popBackStack() },
                    onGoalCreatedForPlan = { goalId ->
                        // Goal was created — route through a loader that sets GoalPlanHolder
                        // then forwards into generate_plan with the goal pre-filled.
                        navController.navigate("goals_select_for_plan/$goalId") {
                            popUpTo("create_goal_for_plan") { inclusive = true }
                        }
                    }
                )
            }

            composable("goals_select_for_plan/{goalId}") { backStackEntry ->
                val goalId = backStackEntry.arguments?.getString("goalId") ?: run {
                    navController.popBackStack()
                    return@composable
                }
                val goalsVm: live.airuncoach.airuncoach.viewmodel.GoalsViewModel =
                    androidx.lifecycle.viewmodel.compose.viewModel(
                        factory = live.airuncoach.airuncoach.viewmodel.GoalsViewModelFactory(
                            androidx.compose.ui.platform.LocalContext.current
                        )
                    )
                val goalsState by goalsVm.goalsState.collectAsState()

                LaunchedEffect(goalId) { goalsVm.loadGoals(forceRefresh = true) }

                LaunchedEffect(goalsState) {
                    if (goalsState is live.airuncoach.airuncoach.viewmodel.GoalsUiState.Success) {
                        val allGoals = (goalsState as live.airuncoach.airuncoach.viewmodel.GoalsUiState.Success).goals
                        val match = allGoals.firstOrNull { it.id == goalId }
                        if (match != null) {
                            live.airuncoach.airuncoach.util.GoalPlanHolder.prefilledGoal = match
                        }
                        navController.navigate("generate_plan") {
                            popUpTo("goals_select_for_plan/$goalId") { inclusive = true }
                        }
                    }
                }

                // Brief loading screen while we wait
                Box(
                    modifier = Modifier.fillMaxSize().background(Colors.backgroundRoot),
                    contentAlignment = Alignment.Center
                ) {
                    CircularProgressIndicator(color = Colors.primary)
                }
            }
            composable("training_plan/{planId}") { backStackEntry ->
                val planId = backStackEntry.arguments?.getString("planId") ?: return@composable

                // ── Cross-ViewModel plan removal ────────────────────────────────────
                // TrainingPlanDashboardScreen and CoachingProgrammeScreen each hold their own
                // TrainingPlanViewModel instance (Hilt scopes them to their back stack entries).
                // When the user cancels a plan here, the detail VM signals success. We grab the
                // LIST VM (scoped to the plans-list back stack entry) and remove the plan from
                // it immediately — BEFORE navigating back — so the cancelled plan is never
                // briefly visible when the list screen regains focus.
                val detailViewModel: TrainingPlanViewModel = hiltViewModel()
                val planCancelSuccess by detailViewModel.planActionSuccess.collectAsState()

                val plansListEntry = remember(backStackEntry) {
                    try { navController.getBackStackEntry(Screen.AiPlans.route) } catch (_: Exception) {
                        try { navController.getBackStackEntry("coaching_programme") } catch (_: Exception) { null }
                    }
                }
                val listViewModel: TrainingPlanViewModel? =
                    if (plansListEntry != null) hiltViewModel(plansListEntry) else null

                // Get the currently selected tab from the list ViewModel so we reload the right tab
                val selectedTab by (listViewModel?.selectedTab?.collectAsState() ?: remember { mutableIntStateOf(0) })
                
                LaunchedEffect(planCancelSuccess) {
                    if (planCancelSuccess && planId.isNotBlank()) {
                        // Optimistically remove from the list (zero-flicker) then refresh from
                        // the server. Since abandonPlan() awaited the API before setting this
                        // flag, the plan is already "cancelled" server-side, so the refresh
                        // will return the correct tab-filtered list.
                        listViewModel?.removePlanFromList(planId)
                        // Reload the currently selected tab (not hardcoded "active")
                        val statusMap = mapOf(0 to "active", 1 to "completed", 2 to "cancelled")
                        val currentStatus = statusMap[selectedTab] ?: "active"
                        listViewModel?.loadUserPlans(currentStatus)
                        // Clear the flag here (not in the child composable) to avoid the race
                        // where clearPlanActionSuccess() runs before this effect processes it.
                        detailViewModel.clearPlanActionSuccess()
                    }
                }

                TrainingPlanDashboardScreen(
                    planId = planId,
                    onNavigateToSubscription = { navController.navigate("subscription") },
                    onNavigateBack = { 
                        // Reset to active tab when returning from plan detail
                        // This ensures newly created plans appear in the active tab
                        navController.popBackStack()
                    },
                    onStartWorkout = { workout ->
                        WorkoutHolder.currentWorkout = workout
                        navController.navigate("workout_detail")
                    },
                    onViewWorkoutDetail = { workout ->
                        WorkoutHolder.currentWorkout = workout
                        navController.navigate("workout_detail")
                    },
                    onViewAdaptations = { pid ->
                        navController.navigate("adaptation_review/$pid")
                    }
                )
            }
            composable("workout_detail") {
                // Capture workout in remembered state so that WorkoutHolder.clear()
                // called during "Start This Workout" doesn't cause this composable to
                // recompose with a null workout and accidentally pop run_session off the stack.
                val workout = remember { WorkoutHolder.currentWorkout }
                val planCtxForComplete = remember { WorkoutHolder.planContext }
                // Scope ViewModel to the training_plan back stack entry so it is the SAME
                // instance that TrainingPlanDashboardScreen uses — calling completeWorkout here
                // will update planDetailState and refresh the progress bar immediately on back.
                val currentEntry = navController.currentBackStackEntry
                val planBackStackEntry = remember(currentEntry) {
                    try { navController.getBackStackEntry("training_plan/{planId}") } catch (_: Exception) { null }
                }
                val trainingPlanViewModel: TrainingPlanViewModel =
                    if (planBackStackEntry != null) hiltViewModel(planBackStackEntry) else hiltViewModel()
                val workoutDetailContext = LocalContext.current
                val profileSessionType = remember { SessionManager(workoutDetailContext).defaultSessionType() }
                if (workout == null) {
                    LaunchedEffect(Unit) { navController.popBackStack() }
                } else {
                    WorkoutDetailScreen(
                        workout = workout,
                        onNavigateBack = { navController.popBackStack() },
                        onNavigateToSubscription = { navController.navigate("subscription") },
                        onStartWorkout = { w ->
                            // Build a RunSetupConfig pre-loaded with coaching plan context
                            // so the in-run AI coach knows which plan workout is being executed.
                            val planCtx = WorkoutHolder.planContext
                            // Capture watch-mode flag before clearing WorkoutHolder below.
                            val isWatchMode = WorkoutHolder.isWatchMode
                            val targetDistanceKm = w.distance?.toFloat()
                            val config = RunSetupConfig(
                                // Was hardcoded RUN — walking plan workouts were coached as runs.
                                activityType = PhysicalActivityType.forPlannedWorkout(
                                    workoutType = w.workoutType,
                                    profileDefault = profileSessionType
                                ),
                                targetDistance = targetDistanceKm,
                                // Wire target time if the workout has a duration set
                                hasTargetTime = w.duration != null,
                                targetHours   = (w.duration ?: 0) / 3600,
                                targetMinutes = ((w.duration ?: 0) % 3600) / 60,
                                targetSeconds = (w.duration ?: 0) % 60,
                                // Coaching programme context
                                trainingPlanId      = planCtx?.planId,
                                workoutId           = w.id,
                                // One-off AI session: whether it also completes today's plan session
                                planSessionChoice   = WorkoutHolder.planSessionChoice,
                                workoutType         = w.workoutType,
                                workoutIntensity    = w.intensity,
                                workoutDescription  = w.description,
                                planGoalType        = planCtx?.goalType,
                                planWeekNumber      = planCtx?.weekNumber,
                                planTotalWeeks      = planCtx?.totalWeeks,
                                // Watch mode: run screen waits for watch "start" command instead of auto-starting
                                isWatchMode         = isWatchMode,
                                // Live Tracking observers invited from WorkoutDetailScreen (planned workout start)
                                liveTrackingEnabled     = WorkoutHolder.liveTrackingEnabled,
                                liveTrackingObservers   = WorkoutHolder.liveTrackingObservers
                            )
                            RunConfigHolder.setConfig(config)
                            // Clear AFTER setting config so recomposition of this composable
                            // sees a null workout but can no longer trigger popBackStack during
                            // the same frame (LaunchedEffect defers it to next frame).
                            WorkoutHolder.clear()
                            navController.navigate("run_session")
                        },
                        onMarkComplete = { w ->
                            // Capture planId before clearing WorkoutHolder
                            val planId = planCtxForComplete?.planId
                            WorkoutHolder.clear()
                            if (planId != null) {
                                trainingPlanViewModel.completeWorkout(w.id, null, planId)
                            }
                            navController.popBackStack()
                        },
                        onSkipWorkout = { w ->
                            // Capture planId before clearing WorkoutHolder
                            val planId = planCtxForComplete?.planId
                            WorkoutHolder.clear()
                            if (planId != null) {
                                trainingPlanViewModel.skipWorkout(w.id, planId)
                            }
                            navController.popBackStack()
                        }
                    )
                }
            }

            composable("group_runs") { backStackEntry ->
                val groupRunsViewModel: live.airuncoach.airuncoach.viewmodel.GroupRunsViewModel = hiltViewModel()
                // Reload every time this screen RESUMES (covers initial load, back from detail, back from create)
                androidx.compose.runtime.DisposableEffect(backStackEntry) {
                    val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
                        if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME) {
                            groupRunsViewModel.loadGroupRuns()
                        }
                    }
                    backStackEntry.lifecycle.addObserver(observer)
                    onDispose { backStackEntry.lifecycle.removeObserver(observer) }
                }
                GroupRunsScreen(
                    viewModel = groupRunsViewModel,
                    onCreateGroupRun = { navController.navigate("create_group_run") },
                    onNavigateToDetail = { groupRunId -> navController.navigate("group_run_detail/$groupRunId") },
                    onNavigateBack = { navController.popBackStack() }
                )
            }
            composable("create_group_run") {
                CreateGroupRunScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onCreated = { groupRunId ->
                        // Navigate to the detail screen after creation
                        navController.navigate("group_run_detail/$groupRunId") {
                            popUpTo("group_runs")
                        }
                    }
                )
            }
            composable("group_run_detail/{groupRunId}") { backStackEntry ->
                val groupRunId = backStackEntry.arguments?.getString("groupRunId") ?: return@composable
                GroupRunDetailScreenEnhanced(
                    groupRunId = groupRunId,
                    onNavigateBack = { navController.popBackStack() },
                    onStartRun = { grId ->
                        // Organizer: Navigate to group run setup screen first (not directly to session)
                        navController.navigate("group_run_setup/$grId")
                    },
                    onMarkReadyAndNavigate = { grId ->
                        // Participant: Navigate to group run setup screen after marking ready
                        navController.navigate("group_run_setup/$grId")
                    },
                    onViewResults = { grId ->
                        navController.navigate("group_run_results/$grId")
                    }
                )
            }
            
            // Group run results table — the detail screen's "View Results" navigated here but the
            // route was never registered, so the button crashed.
            composable("group_run_results/{groupRunId}") { backStackEntry ->
                val groupRunId = backStackEntry.arguments?.getString("groupRunId") ?: return@composable
                GroupRunResultsScreen(
                    groupRunId = groupRunId,
                    onNavigateBack = { navController.popBackStack() }
                )
            }

            // ── Group Run Setup Screen ──────────────────────────────────────
            // Allow users to configure run settings before starting group run
            composable("group_run_setup/{groupRunId}") { backStackEntry ->
                val groupRunId = backStackEntry.arguments?.getString("groupRunId") ?: return@composable
                MapMyRunSetupScreen(
                    onGetGarminWatchApp = { navController.navigate("garmin_watch_app") },
                    mode = "no_route",
                    isGroupRun = true,
                    groupRunId = groupRunId,
                    // Same default as the dashboard's AI Coach switch (DashboardViewModel) — the
                    // group setup used to open with coaching off whatever the runner had chosen.
                    initialAiCoachEnabled = context.getSharedPreferences("user_prefs", android.content.Context.MODE_PRIVATE)
                        .getBoolean("ai_coach_enabled", true),
                    onNavigateBack = { navController.popBackStack() },
                    onGenerateRoute = { _, _, _, _, _, _, _, _, _, _, _, _, _, _ ->
                        // Group runs don't support route generation - ignore this callback
                    },
                    onStartRunWithoutRoute = { distance, hasTime, hours, minutes, seconds, liveTrackingEnabled, liveTrackingObservers, _, _, activityTypeString, isWatchMode, aiCoachEnabled, _ ->
                        // Create RunSetupConfig with group run context
                        val config = RunSetupConfig(
                            // Setup-screen toggle — was hardcoded RUN with the value discarded.
                            activityType = PhysicalActivityType.fromString(activityTypeString),
                            targetDistance = distance,
                            hasTargetTime = hasTime,
                            targetHours = hours,
                            targetMinutes = minutes,
                            targetSeconds = seconds,
                            aiCoachEnabled = aiCoachEnabled,
                            liveTrackingEnabled = liveTrackingEnabled,
                            liveTrackingObservers = liveTrackingObservers,
                            isGroupRun = true,
                            groupRunParticipants = emptyList(), // Filled by run session
                            isWatchMode = isWatchMode
                        )
                        RunConfigHolder.setConfig(config)
                        navController.navigate("run_session/group/$groupRunId") {
                            popUpTo("group_run_setup/{groupRunId}") { inclusive = true }
                        }
                    }
                )
            }
            composable("coach_settings") {
                CoachSettingsScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onNavigateToDashboard = {
                        // After onboarding complete, clear backstack and go to home/dashboard
                        navController.navigate("home") {
                            popUpTo(0) { inclusive = true }
                        }
                    }
                )
            }
            composable("personal_details") {
                PersonalDetailsScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onNavigateToCoachSettings = {
                        // During onboarding, insert fitness level step before coach settings
                        navController.navigate("fitness_level_onboarding") {
                            popUpTo("personal_details") { inclusive = true }
                        }
                    }
                )
            }
            
            // ── Injury Onboarding Screen ────────────────────────────────────────
            // Shown during onboarding if user indicates they have injuries
            composable("injury_onboarding") {
                InjuryOnboardingScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onNavigateToFitnessLevel = {
                        // After injuries, proceed to fitness level
                        navController.navigate("fitness_level_onboarding") {
                            popUpTo("injury_onboarding") { inclusive = true }
                        }
                    }
                )
            }
            
            // Onboarding-specific fitness level screen — continues to coach settings on save
            composable("fitness_level_onboarding") {
                FitnessLevelScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onNavigateNext = {
                        navController.navigate("coach_settings") {
                            popUpTo("fitness_level_onboarding") { inclusive = true }
                        }
                    },
                    isOnboarding = true
                )
            }
            composable("fitness_level") { FitnessLevelScreen(onNavigateBack = { navController.popBackStack() }) }
            composable("distance_scale") { DistanceScaleScreen(onNavigateBack = { navController.popBackStack() }) }
            composable("notifications") { NotificationsScreen(onNavigateBack = { navController.popBackStack() }) }
            composable("notification_settings") { NotificationSettingsScreen(onNavigateBack = { navController.popBackStack() }) }
            
            composable("adaptation_review/{planId}") { backStackEntry ->
                val planId = backStackEntry.arguments?.getString("planId") ?: return@composable
                AdaptationReviewScreen(
                    planId = planId,
                    onNavigateBack = { navController.popBackStack() }
                )
            }
            composable("connected_devices") { 
                ConnectedDevicesScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onNavigateToGarminConnect = { navController.navigate("garmin_connect") },
                    onNavigateToGarminWatchApp = { navController.navigate("garmin_watch_app") },
                    onNavigateToGarminPermissions = { navController.navigate("garmin_permissions") },
                    onNavigateToStrava = { navController.navigate("strava_oauth") },
                    onNavigateToSamsungWatchApp = { navController.navigate("samsung_watch_app") }
                )
            }
            // Illustrated feature-tour carousel — reached from OnboardingSubscriptionScreen's
            // "Take a tour" option via MainActivity.pendingDeepLink (see the deep-link
            // consumption LaunchedEffect above). Bottom nav is hidden for it below, same as
            // run_session, so it reads as a distraction-free full-screen flow.
            composable("onboarding_tour") {
                // Leaving the tour returns to the last onboarding screen rather than dropping
                // the user onto the dashboard — see the onboarding_wrap_up route below.
                OnboardingTourScreen(onFinish = {
                    navController.navigate("onboarding_wrap_up") {
                        popUpTo("onboarding_tour") { inclusive = true }
                    }
                })
            }
            // The real OnboardingSubscriptionScreen again, shown once the tour ends. That screen
            // is where the tour was launched from and still holds the two things a new user most
            // likely wants next — pair a watch, look at plans & pricing — alongside the free-
            // trial message; landing cold on an empty dashboard loses all of it. Its own "take a
            // tour" card hides itself once the tour has been completed (SessionManager
            // .hasCompletedOnboardingTour).
            //
            // It lives here, in MainScreen's NavHost, rather than being reached back through
            // RootNavigationGraph's copy: the two are separate NavControllers, and routing back
            // into the root graph would unwind the whole signed-in shell to re-enter onboarding.
            // Its single callback means "done here", which post-tour means the dashboard.
            composable("onboarding_wrap_up") {
                OnboardingSubscriptionScreen(
                    onNavigateToPermissions = {
                        navController.navigate(Screen.Home.route) {
                            popUpTo("onboarding_wrap_up") { inclusive = true }
                        }
                    }
                )
            }
            composable("garmin_connect") {
                GarminConnectScreen(onNavigateBack = { navController.popBackStack() })
            }
            composable("garmin_watch_app") {
                GarminCompanionPromptScreen(
                    onDismiss = { navController.popBackStack() },
                    onInstall = { /* URL opened inside GarminCompanionPromptScreen */ },
                    onMaybeLater = { navController.popBackStack() }
                )
            }
            composable("samsung_watch_app") {
                SamsungCompanionPromptScreen(
                    onDismiss = { navController.popBackStack() },
                    onInstall = { /* URL opened inside SamsungCompanionPromptScreen */ },
                    onMaybeLater = { navController.popBackStack() }
                )
            }
            composable("garmin_permissions") { 
                // GarminPermissionsScreen - Manages Garmin data access permissions
                // User can view which permissions are granted and re-authorize for new scopes
                GarminPermissionsScreenWrapper(onNavigateBack = { navController.popBackStack() })
            }
            composable("strava_oauth") {
                // Strava OAuth integration screen
                // Launches browser for OAuth authorization, handles callback
                StravaOAuthScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onAuthSuccess = { 
                        // After successful auth, go back to Connected Devices
                        navController.popBackStack()
                    }
                )
            }
            composable("subscription") {
                SubscriptionScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onNavigateToLogin = onNavigateToLogin,
                    onNavigateToChangePassword = { navController.navigate("change_password") },
                    onNavigateToGetSupport = { navController.navigate("get_support") },
                    onNavigateToDeleteAccount = { navController.navigate("delete_account") }
                )
            }
            composable("change_password") {
                ChangePasswordScreen(
                    onNavigateBack = { navController.popBackStack() },
                    onSuccess = { navController.popBackStack() }
                )
            }
            composable("get_support") {
                GetSupportScreen(
                    onNavigateBack = { navController.popBackStack() }
                )
            }
            composable("delete_account") {
                val context = LocalContext.current
                val sessionManager = remember { SessionManager(context) }
                DeleteAccountScreen(
                    userId = sessionManager.getUserId() ?: "",
                    onNavigateBack = { navController.popBackStack() },
                    onNavigateToLogin = onNavigateToLogin
                )
            }
        } // end NavHost

        // ── Trial expiry paywall overlay ───────────────────────────────────────
        // Rendered on top of the NavHost (z-order: last child in Box = topmost layer).
        // When the trial is expired AND the user has not subscribed, this full-screen
        // overlay blocks ALL app content.  Only "Upgrade" (→ subscription screen) and
        // "Sign Out" are accessible — no runs, history, goals, or plans can be started.
        //
        // The overlay MUST step aside while the subscription flow is on top of the
        // NavHost: "Upgrade" navigates the NavHost *underneath* this overlay, so without
        // this exemption the subscription screen rendered invisibly behind the wall and
        // the button appeared to do nothing — expired-trial users had no way to pay.
        // Get Support / Change Password are reachable from the subscription screen, so
        // they're exempt too; everything else stays walled.
        val isOnUpgradePath = currentRoute == "subscription" ||
            currentRoute == "get_support" ||
            currentRoute == "change_password"
        if (isTrialExpired && !isOnUpgradePath) {
            val wallContext = androidx.compose.ui.platform.LocalContext.current
            TrialExpiredWallScreen(
                onUpgradeClick = { navController.navigate("subscription") },
                onSignOutClick = {
                    // Must actually end the session before navigating: LoginScreen auto-resumes
                    // any still-valid token straight back into MainScreen, so navigating alone
                    // just re-showed this wall (reported: "Sign Out doesn't do anything").
                    SessionManager(wallContext).clearSession()
                    wallContext.getSharedPreferences("user_prefs", android.content.Context.MODE_PRIVATE)
                        .edit().remove("user").apply()
                    onNavigateToLogin()
                },
                modifier = Modifier
                    .fillMaxSize()
                    .background(Colors.backgroundRoot)
            )
        }

        // ── Lapsed-subscription gate (dismissible) ────────────────────────────
        if (isSubscriptionExpired && showExpiredGate && !isOnUpgradePath) {
            live.airuncoach.airuncoach.ui.components.SubscriptionExpiredGateScreen(
                onRenewClick = {
                    showExpiredGate = false
                    navController.navigate("subscription")
                },
                onDismiss = { showExpiredGate = false },
                modifier = Modifier
                    .fillMaxSize()
                    .background(Colors.backgroundRoot)
            )
        }

        } // end Box (trial gate wrapper)
    } // end Scaffold content

    // Lapsed subscription: dismissible renew prompt, once per app open, until they renew.
    // Not shown over the subscription flow itself or mid-run.
    if (isSubscriptionExpired && !expiredPromptDismissed && !showExpiredGate &&
        currentRoute != "subscription" && !isRunSession) {
        live.airuncoach.airuncoach.ui.components.SubscriptionExpiredDialog(
            onRenewClick = {
                expiredPromptDismissed = true
                navController.navigate("subscription")
            },
            onDismiss = { expiredPromptDismissed = true }
        )
    }

    // Galaxy Watch (Wear OS) app update prompt — at most once a day (VersionCheckViewModel)
    wearUpdate?.let { update ->
        AlertDialog(
            onDismissRequest = { versionCheckVm.dismissWearUpdate() },
            containerColor = Colors.backgroundSecondary,
            title = { Text("Watch App Update", style = AppTextStyles.h3, color = Colors.textPrimary) },
            text = {
                Text(
                    text = "Your Galaxy Watch has Ai Run Coach ${update.installedVersion}. Version " +
                        "${update.latestVersion} is available" +
                        (if (update.releaseNote.isNotBlank()) " — ${update.releaseNote}" else ".") +
                        "\n\nTap Update to open the Play Store on your watch, or open Play Store on the " +
                        "watch yourself and update Ai Run Coach.",
                    style = AppTextStyles.body,
                    color = Colors.textSecondary
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        versionCheckVm.openPlayStoreOnWatch()
                        versionCheckVm.dismissWearUpdate()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Colors.primary)
                ) { Text("Update", color = Colors.buttonText) }
            },
            dismissButton = {
                TextButton(onClick = { versionCheckVm.dismissWearUpdate() }) {
                    Text("Later", color = Colors.textSecondary)
                }
            }
        )
    }

    // Show promo code dialog when requested
    if (showPromoCodeDialog) {
        PromoCodeDialog(
            isVisible = true,
            isLoading = promoCodeLoading,
            errorMessage = promoCodeError,
            onDismiss = {
                showPromoCodeDialog = false
                promoCodeError = null
            },
            onRedeem = { code ->
                // Redeem against the server, then re-read the account so the new entitlement
                // (tier / limits) is live immediately. Previously this closed the dialog and
                // did nothing at all.
                promoCodeLoading = true
                promoCodeError = null
                navCoroutineScope.launch {
                    try {
                        val result = live.airuncoach.airuncoach.network.RetrofitClient.apiService
                            .redeemPromoCode(live.airuncoach.airuncoach.network.model.PromoCodeRequest(code.trim()))
                        if (result.success) {
                            subscriptionViewModel.refreshUserFromServer()
                            showPromoCodeDialog = false
                            android.widget.Toast.makeText(context, result.message.ifBlank { "Promo code applied" }, android.widget.Toast.LENGTH_LONG).show()
                            // Back to where they were trying to go — the limit screen re-checks on return.
                            navController.popBackStack()
                        } else {
                            promoCodeError = result.message.ifBlank { "That code isn't valid" }
                        }
                    } catch (e: retrofit2.HttpException) {
                        val body = e.response()?.errorBody()?.string().orEmpty()
                        promoCodeError = try {
                            com.google.gson.Gson().fromJson(body, live.airuncoach.airuncoach.network.model.PromoCodeResponse::class.java)?.message
                        } catch (_: Exception) { null }?.takeIf { it.isNotBlank() } ?: "That code isn't valid"
                    } catch (e: Exception) {
                        promoCodeError = "Couldn't reach the server — check your connection"
                    } finally {
                        promoCodeLoading = false
                    }
                }
            }
        )
    }
    
    // Show location permission dialog when requested
    if (showLocationPermissionDialog) {
        LocationPermissionDialog(
            onDismiss = { showLocationPermissionDialog = false },
            onPermissionGranted = {
                showLocationPermissionDialog = false
                onLocationPermissionGranted?.invoke()
            }
        )
    }
}

@Composable
private fun LocationPermissionDialog(
    onDismiss: () -> Unit,
    onPermissionGranted: () -> Unit
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.32f))
            .clickable { onDismiss() },
        contentAlignment = Alignment.Center
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth(0.95f)
                .background(Colors.backgroundRoot, shape = RoundedCornerShape(16.dp))
                .clip(RoundedCornerShape(16.dp))
                .clickable(enabled = false) {} // Prevent clicks from propagating to the scrim
        ) {
            LocationPermissionScreen(
                onPermissionGranted = onPermissionGranted
            )
        }
    }
}
