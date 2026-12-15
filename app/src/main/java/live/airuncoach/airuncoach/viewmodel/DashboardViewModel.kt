package live.airuncoach.airuncoach.viewmodel

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import com.google.gson.Gson
import com.google.gson.JsonSyntaxException
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import live.airuncoach.airuncoach.data.SessionManager
import live.airuncoach.airuncoach.utils.TargetDistance
import live.airuncoach.airuncoach.data.repository.RunRepository  // ⚡ For shared run caching
import live.airuncoach.airuncoach.di.GarminWatchManagerEntryPoint
import live.airuncoach.airuncoach.domain.model.GarminConnection
import live.airuncoach.airuncoach.domain.model.Goal
import live.airuncoach.airuncoach.domain.model.RunSession
import live.airuncoach.airuncoach.domain.model.User
import live.airuncoach.airuncoach.domain.model.WeatherData
import live.airuncoach.airuncoach.network.ApiService
import live.airuncoach.airuncoach.network.model.CompleteWorkoutRequest
import live.airuncoach.airuncoach.network.model.TrainingPlanSummary
import live.airuncoach.airuncoach.network.model.TodayWorkoutResponse
import live.airuncoach.airuncoach.service.RunTrackingService
import dagger.hilt.android.EntryPointAccessors
import retrofit2.HttpException
import java.text.SimpleDateFormat
import java.util.*
import javax.inject.Inject

@HiltViewModel
class DashboardViewModel @Inject constructor(
    @ApplicationContext private val context: Context,
    private val apiService: ApiService,
    private val sessionManager: SessionManager,
    private val runRepository: RunRepository  // ⚡ Inject shared repository for caching
) : ViewModel() {

    private val _user = MutableStateFlow<User?>(null)
    val user: StateFlow<User?> = _user.asStateFlow()

    private val _garminConnection = MutableStateFlow<GarminConnection?>(null)
    val garminConnection: StateFlow<GarminConnection?> = _garminConnection.asStateFlow()

    private val _weatherData = MutableStateFlow<WeatherData?>(null)
    val weatherData: StateFlow<WeatherData?> = _weatherData.asStateFlow()

    private val _goals = MutableStateFlow<List<Goal>>(emptyList())
    val goals: StateFlow<List<Goal>> = _goals.asStateFlow()

    private val _currentTime = MutableStateFlow("")
    val currentTime: StateFlow<String> = _currentTime.asStateFlow()

    private val _targetDistance = MutableStateFlow(5f)
    val targetDistance: StateFlow<Float> = _targetDistance.asStateFlow()

    private val _isTargetTimeEnabled = MutableStateFlow(false)
    val isTargetTimeEnabled: StateFlow<Boolean> = _isTargetTimeEnabled.asStateFlow()

    private val _targetHours = MutableStateFlow("00")
    val targetHours: StateFlow<String> = _targetHours.asStateFlow()

    private val _targetMinutes = MutableStateFlow("00")
    val targetMinutes: StateFlow<String> = _targetMinutes.asStateFlow()

    private val _targetSeconds = MutableStateFlow("00")
    val targetSeconds: StateFlow<String> = _targetSeconds.asStateFlow()

    private val _hasLocationPermission = MutableStateFlow(false)
    val hasLocationPermission: StateFlow<Boolean> = _hasLocationPermission.asStateFlow()

    private val _recentRun = MutableStateFlow<RunSession?>(null)
    val recentRun: StateFlow<RunSession?> = _recentRun.asStateFlow()

    private val _isAiCoachEnabled = MutableStateFlow(true)
    val isAiCoachEnabled: StateFlow<Boolean> = _isAiCoachEnabled.asStateFlow()

    // ── ColorOS (Oppo/OnePlus/Realme) Background-Restriction Prompt ────────────
    /**
     * One-time nudge shown on the dashboard for ColorOS devices, pointing the user at
     * ColorOS's separate Autostart/Battery-management allowlist — a second background-killer
     * layer that standard Android battery-optimisation exemption doesn't cover, and which can
     * silently throttle GPS/Bluetooth mid-run. Shown here (not mid-run) so the user has time to
     * actually go set it up before starting, rather than being told once a run is already live.
     * See [live.airuncoach.airuncoach.utils.OemBatteryHelper].
     */
    private val _showOemBatteryPrompt = MutableStateFlow(false)
    val showOemBatteryPrompt: StateFlow<Boolean> = _showOemBatteryPrompt.asStateFlow()

    // True when this showing was forced by RunTrackingService.flagOemKillDetected() —
    // i.e. we have direct proof the OS actually killed the app mid-run, not just a first-run
    // guess — so DashboardScreen shows stronger, evidence-based copy instead of the generic one.
    private val _oemBatteryPromptIsUrgent = MutableStateFlow(false)
    val oemBatteryPromptIsUrgent: StateFlow<Boolean> = _oemBatteryPromptIsUrgent.asStateFlow()

    fun dismissOemBatteryPrompt() {
        _showOemBatteryPrompt.value = false
    }

    // Training Load / Recovery Engine
    private val _trainingLoad = MutableStateFlow<live.airuncoach.airuncoach.network.model.TrainingLoadResponse?>(null)
    val trainingLoad: StateFlow<live.airuncoach.airuncoach.network.model.TrainingLoadResponse?> = _trainingLoad.asStateFlow()  // Displayed in DashboardScreen
    
    // Today's AI Plan Sessions (for dashboard tile)
    private val _todayActivePlans = MutableStateFlow<List<Pair<TrainingPlanSummary, TodayWorkoutResponse?>>>(emptyList())
    val todayActivePlans: StateFlow<List<Pair<TrainingPlanSummary, TodayWorkoutResponse?>>> = _todayActivePlans.asStateFlow()
    
    // Track active run session
    val activeRunSession: StateFlow<RunSession?> = 
        RunTrackingService.currentRunSession

    // True while the watch has a pending offline run batch being synced.
    // Sourced directly from GarminWatchManager — cleared automatically on syncComplete.
    val hasPendingWatchSync: StateFlow<Boolean> by lazy {
        try {
            val entry = EntryPointAccessors.fromApplication(
                context,
                GarminWatchManagerEntryPoint::class.java
            )
            entry.garminWatchManager().hasPendingWatchSync
        } catch (e: Exception) {
            MutableStateFlow(false)
        }
    }

    // True when Ai Run Coach is installed on a paired Garmin or Galaxy Watch (the same signal
    // that shows "Send to … Watch" on the setup screens). The dashboard's first button then
    // reads "Prepare Session for Watch".
    val watchReady: StateFlow<Boolean> by lazy {
        try {
            val garmin = EntryPointAccessors.fromApplication(context, GarminWatchManagerEntryPoint::class.java)
                .garminWatchManager().isCompanionAppInstalled
            val samsung = EntryPointAccessors.fromApplication(
                context, live.airuncoach.airuncoach.di.SamsungWatchManagerEntryPoint::class.java
            ).samsungWatchManager().isCompanionAppInstalled
            kotlinx.coroutines.flow.combine(garmin, samsung) { g, s -> g || s }
                .stateIn(viewModelScope, kotlinx.coroutines.flow.SharingStarted.Eagerly, garmin.value || samsung.value)
        } catch (e: Exception) {
            MutableStateFlow(false)
        }
    }

    // Emits the timestamp of the latest watch offline-run sync. We observe it to
    // force-refresh the dashboard's recent run the instant a watch run lands on the
    // backend (the run cache has already been invalidated by GarminWatchManager).
    private val runSyncedEvent: StateFlow<Long>? by lazy {
        try {
            val entry = EntryPointAccessors.fromApplication(
                context,
                GarminWatchManagerEntryPoint::class.java
            )
            entry.garminWatchManager().runSyncedEvent
        } catch (e: Exception) {
            null
        }
    }

    private val sharedPrefs = context.getSharedPreferences("user_prefs", Context.MODE_PRIVATE)
    private val gson = Gson()
    private val fusedLocationClient: FusedLocationProviderClient = 
        LocationServices.getFusedLocationProviderClient(context)

    init {
        // Don't block UI - use IO dispatcher for all blocking operations
        viewModelScope.launch(Dispatchers.IO) {
            try {
                loadUser()
            } catch (e: Exception) {
                Log.e("DashboardViewModel", "Error loading user: ${e.message}", e)
            }
        }
        
        viewModelScope.launch(Dispatchers.IO) {
            try {
                updateTime()
            } catch (e: Exception) {
                Log.e("DashboardViewModel", "Error updating time: ${e.message}", e)
            }
        }
        
        viewModelScope.launch(Dispatchers.IO) {
            try {
                checkLocationPermission()
            } catch (e: Exception) {
                Log.e("DashboardViewModel", "Error checking location permission: ${e.message}", e)
            }
        }
        
        viewModelScope.launch(Dispatchers.IO) {
            try {
                loadAiCoachPreference()
            } catch (e: Exception) {
                Log.e("DashboardViewModel", "Error loading AI coach preference: ${e.message}", e)
            }
        }

        viewModelScope.launch(Dispatchers.IO) {
            try {
                loadTargetPreferences()
            } catch (e: Exception) {
                Log.e("DashboardViewModel", "Error loading target distance/time preference: ${e.message}", e)
            }
        }

        try {
            checkOemBatteryPrompt()
        } catch (e: Exception) {
            Log.e("DashboardViewModel", "Error checking OEM battery prompt: ${e.message}", e)
        }

        viewModelScope.launch {
            try {
                loadWeather()
            } catch (e: Exception) {
                Log.e("DashboardViewModel", "Error loading weather: ${e.message}", e)
            }
        }

        viewModelScope.launch(Dispatchers.IO) {
            try {
                loadTrainingLoad()
            } catch (e: Exception) {
                Log.e("DashboardViewModel", "Error loading training load: ${e.message}", e)
            }
        }

        viewModelScope.launch(Dispatchers.IO) {
            try {
                loadTodayActivePlans()
            } catch (e: Exception) {
                Log.e("DashboardViewModel", "Error loading today's active plans: ${e.message}", e)
            }
        }

        // Re-fetch the recent run whenever a watch offline run syncs to the backend,
        // so it appears on the dashboard without waiting for the run cache to expire.
        runSyncedEvent?.let { events ->
            viewModelScope.launch {
                events.collect { ts ->
                    if (ts > 0L) {
                        Log.d("DashboardViewModel", "Watch run synced (ts=$ts) — refreshing recent run")
                        fetchRecentRun(forceRefresh = true)
                    }
                }
            }
        }
    }
    
    private fun loadAiCoachPreference() {
        _isAiCoachEnabled.value = sharedPrefs.getBoolean("ai_coach_enabled", true)
    }

    // Normally shown once per install — set the flag immediately so it can't re-fire on every
    // dashboard visit even if the user dismisses without acting. EXCEPTION: if
    // RunTrackingService has since flagged an actual confirmed OS kill ("oem_kill_detected",
    // set by flagOemKillDetected() — direct proof the allowlist isn't set up or didn't stick),
    // that overrides the one-shot guard and re-shows the prompt with urgent copy, because at
    // that point "already shown once" clearly didn't work.
    private fun checkOemBatteryPrompt() {
        if (!live.airuncoach.airuncoach.utils.OemBatteryHelper.isColorOSDevice()) return

        val killDetected = sharedPrefs.getBoolean("oem_kill_detected", false)
        if (killDetected) {
            sharedPrefs.edit()
                .putBoolean("oem_kill_detected", false)
                .putBoolean("oem_battery_prompt_shown", true)
                .apply()
            _oemBatteryPromptIsUrgent.value = true
            _showOemBatteryPrompt.value = true
            return
        }

        if (!sharedPrefs.getBoolean("oem_battery_prompt_shown", false)) {
            sharedPrefs.edit().putBoolean("oem_battery_prompt_shown", true).apply()
            _oemBatteryPromptIsUrgent.value = false
            _showOemBatteryPrompt.value = true
        }
    }

    // Remembers the free-run/free-walk target distance & time the user last picked on
    // MapMyRunSetupScreen, so it survives a full app close/reopen instead of resetting to
    // the 5km/no-time default. Only used to seed the free-run setup flow — planned/coached
    // workouts always carry their own fixed distance and never read these values.
    private fun loadTargetPreferences() {
        _targetDistance.value = sharedPrefs.getFloat("target_distance_km", 5f)
        _isTargetTimeEnabled.value = sharedPrefs.getBoolean("target_time_enabled", false)
        _targetHours.value = sharedPrefs.getString("target_hours", "00") ?: "00"
        _targetMinutes.value = sharedPrefs.getString("target_minutes", "00") ?: "00"
        _targetSeconds.value = sharedPrefs.getString("target_seconds", "00") ?: "00"
    }
    
    /** Last 7 days' km and run count for the weekly training load card (no Strava imports). Mirrors iOS fetchWeeklyStats. */
    data class WeeklyLoad(val totalKm: Double, val runs: Int)

    private val _weeklyLoad = MutableStateFlow<WeeklyLoad?>(null)
    val weeklyLoad: StateFlow<WeeklyLoad?> = _weeklyLoad.asStateFlow()

    fun refreshWeeklyLoad() {
        viewModelScope.launch(Dispatchers.IO) {
            try {
                val response = apiService.getMyDataStatistics(days = 7, excludeStrava = true)
                if (response.isSuccessful) {
                    val data = response.body()?.data ?: emptyMap()
                    _weeklyLoad.value = WeeklyLoad(
                        totalKm = (data["totalDistance"] as? Number)?.toDouble() ?: 0.0,
                        runs = (data["totalRuns"] as? Number)?.toInt() ?: 0
                    )
                }
            } catch (e: Exception) {
                Log.w("DashboardViewModel", "Weekly load fetch failed: ${e.message}")
            }
        }
    }

    private fun loadTrainingLoad() {
        val userId = sessionManager.getUserId() ?: return
        viewModelScope.launch(Dispatchers.IO) {
            try {
                _trainingLoad.value = apiService.getTrainingLoad(userId)
            } catch (e: Exception) {
                Log.w("DashboardViewModel", "Training load fetch failed (no data yet): ${e.message}")
                _trainingLoad.value = null
            }
        }
    }

    private fun loadTodayActivePlans() {
        val userId = sessionManager.getUserId() ?: return
        viewModelScope.launch(Dispatchers.IO) {
            try {
                // Fetch all active plans for the user
                val activePlans = apiService.getUserTrainingPlans(userId, "active")
                
                // For each active plan, fetch today's workout
                val userTimezone = TimeZone.getDefault().id
                val plansWithTodayWorkouts = activePlans.mapNotNull { plan ->
                    try {
                        val todayWorkout = apiService.getTodayWorkout(plan.id, userTimezone)
                        // Only include plans that have a scheduled workout for today
                        if (todayWorkout != null && todayWorkout.workout != null && !todayWorkout.workout.isCompleted) {
                            plan to todayWorkout
                        } else {
                            null
                        }
                    } catch (e: Exception) {
                        Log.w("DashboardViewModel", "Failed to fetch today's workout for plan ${plan.id}: ${e.message}")
                        null
                    }
                }
                
                _todayActivePlans.value = plansWithTodayWorkouts
            } catch (e: Exception) {
                Log.w("DashboardViewModel", "Failed to fetch today's active plans: ${e.message}")
                _todayActivePlans.value = emptyList()
            }
        }
    }

    private fun loadWeather() {
        viewModelScope.launch {
            try {
                // Get device's current location
                val location = getCurrentLocation()
                
                if (location != null) {
                    Log.d("DashboardViewModel", "Location: ${location.latitude}, ${location.longitude}")
                    
                    // Fetch weather from backend proxy
                    val weather = apiService.getWeather(
                        latitude = location.latitude,
                        longitude = location.longitude
                    )
                    
                    _weatherData.value = WeatherData(
                        temperature = weather.temp ?: 0.0,
                        condition = weather.condition ?: "Clear",
                        description = weather.condition ?: "",
                        humidity = weather.humidity ?: 0.0,
                        windSpeed = weather.windSpeed ?: 0.0,
                        feelsLike = weather.feelsLike,
                        windDirection = weather.windDirection
                    )
                    Log.d("DashboardViewModel", "Weather loaded for location: ${weather.temp}°C, ${weather.condition}")
                } else {
                    Log.w("DashboardViewModel", "Location unavailable, using default weather")
                    setDefaultWeather()
                }
            } catch (e: Exception) {
                Log.e("DashboardViewModel", "Failed to load weather: ${e.message}", e)
                // Don't crash - just set null weather
                _weatherData.value = null
            }
        }
    }
    
    private suspend fun getCurrentLocation(): Location? {
        // Check if location permissions are granted
        if (ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.ACCESS_FINE_LOCATION
            ) != PackageManager.PERMISSION_GRANTED &&
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.ACCESS_COARSE_LOCATION
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            Log.w("DashboardViewModel", "Location permission not granted")
            return null
        }
        
        return try {
            // Try to get current location with high accuracy
            val cancellationToken = CancellationTokenSource()
            fusedLocationClient.getCurrentLocation(
                Priority.PRIORITY_HIGH_ACCURACY,
                cancellationToken.token
            ).await()
        } catch (e: Exception) {
            Log.w("DashboardViewModel", "Failed to get current location, trying last known location")
            try {
                // Fallback to last known location
                fusedLocationClient.lastLocation.await()
            } catch (e: Exception) {
                Log.e("DashboardViewModel", "Failed to get last known location: ${e.message}")
                null
            }
        }
    }
    
    private fun setDefaultWeather() {
        // Don't set default weather - leave as null to show "No weather data available"
        _weatherData.value = null
    }

    private fun loadUser() {
        try {
            val userJson = sharedPrefs.getString("user", null)
            if (userJson != null) {
                _user.value = gson.fromJson(userJson, User::class.java)
                Log.d("DashboardViewModel", "User loaded: ${_user.value?.name}")
                // Load goals after user is loaded
                try {
                    loadGoals()
                } catch (e: Exception) {
                    Log.e("DashboardViewModel", "Error loading goals: ${e.message}", e)
                }
                // Load recent run once user is available
                try {
                    fetchRecentRun()
                } catch (e: Exception) {
                    Log.e("DashboardViewModel", "Error loading recent run: ${e.message}", e)
                }
            } else {
                Log.w("DashboardViewModel", "No user data found in SharedPreferences")
            }
        } catch (e: Exception) {
            Log.e("DashboardViewModel", "Error in loadUser: ${e.message}", e)
        }
    }
    
    private fun loadGoals() {
        viewModelScope.launch {
            try {
                val userId = _user.value?.id
                Log.d("DashboardViewModel", "=== LOADING GOALS ===")
                Log.d("DashboardViewModel", "User ID: $userId")
                if (userId != null) {
                    Log.d("DashboardViewModel", "Fetching goals from API...")
                    val allGoals = apiService.getGoals(userId)
                    Log.d("DashboardViewModel", "API returned ${allGoals.size} goals")
                    // Filter to only show active goals on dashboard
                    val activeGoals = allGoals.filter { it.isActive && !it.isCompleted }
                    _goals.value = activeGoals
                    Log.d("DashboardViewModel", "✅ Loaded ${activeGoals.size} active goals (${allGoals.size} total)")
                    
                    // Log each goal
                    activeGoals.forEachIndexed { index, goal ->
                        Log.d("DashboardViewModel", "Goal $index: ${goal.title} - ${goal.type}")
                    }
                } else {
                    Log.w("DashboardViewModel", "❌ Cannot load goals: User ID is null")
                    Log.w("DashboardViewModel", "User object: ${_user.value}")
                }
            } catch (e: JsonSyntaxException) {
                Log.e("DashboardViewModel", "❌ JSON parsing error loading goals: ${e.message}", e)
                Log.e("DashboardViewModel", "Backend may have returned HTML or invalid JSON")
                _goals.value = emptyList()
            } catch (e: HttpException) {
                val errorBody = try {
                    e.response()?.errorBody()?.string() ?: "No error body"
                } catch (ex: Exception) {
                    "Could not read error body"
                }
                Log.e("DashboardViewModel", "❌ HTTP ${e.code()} loading goals: ${e.message()}", e)
                Log.e("DashboardViewModel", "Error body: $errorBody")
                if (e.code() == 404) {
                    // No goals yet - this is okay
                    _goals.value = emptyList()
                    Log.d("DashboardViewModel", "No goals found (404) - setting empty list")
                }
            } catch (e: Exception) {
                Log.e("DashboardViewModel", "❌ Failed to load goals: ${e.javaClass.simpleName} - ${e.message}", e)
                e.printStackTrace()
            }
        }
    }
    
    fun checkLocationPermission() {
        val hasPermission = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED ||
        ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        
        Log.d("DashboardViewModel", "Location permission status: $hasPermission")
        _hasLocationPermission.value = hasPermission
    }

    private fun updateTime() {
        val sdf = SimpleDateFormat("h:mm a", Locale.getDefault())
        _currentTime.value = sdf.format(Date())
    }

    fun onDistanceChanged(distance: Float) {
        // Snap to the user's configured decimal places to avoid floating point drift (e.g. 9.9999 → 9)
        val snapped = TargetDistance.round(distance, sessionManager.targetDistanceDecimals())
        _targetDistance.value = snapped
        sharedPrefs.edit().putFloat("target_distance_km", snapped).apply()
    }

    fun onTargetTimeToggled(enabled: Boolean) {
        _isTargetTimeEnabled.value = enabled
        sharedPrefs.edit().putBoolean("target_time_enabled", enabled).apply()
    }

    fun onTargetHoursChanged(hours: String) {
        _targetHours.value = hours
        sharedPrefs.edit().putString("target_hours", hours).apply()
    }

    fun onTargetMinutesChanged(minutes: String) {
        _targetMinutes.value = minutes
        sharedPrefs.edit().putString("target_minutes", minutes).apply()
    }

    fun onTargetSecondsChanged(seconds: String) {
        _targetSeconds.value = seconds
        sharedPrefs.edit().putString("target_seconds", seconds).apply()
    }

    fun fetchRecentRun(forceRefresh: Boolean = false) {
        viewModelScope.launch {
            try {
                val userId = _user.value?.id
                if (userId != null) {
                    Log.d("DashboardViewModel", "Fetching runs for user: $userId (forceRefresh=$forceRefresh)")
                    val runs = runRepository.getRunsForUser(userId, forceRefresh)  // ⚡ Use repository (cached)
                    _recentRun.value = runs.maxByOrNull { it.startTime }
                    Log.d("DashboardViewModel", "Fetched ${runs.size} runs, most recent: ${_recentRun.value?.id}")
                } else {
                    Log.w("DashboardViewModel", "Cannot fetch runs: User ID is null")
                }
            } catch (e: Exception) {
                Log.e("DashboardViewModel", "Failed to fetch recent run: ${e.message}", e)
            }
        }
    }
    
    // Public method to refresh goals (e.g., when returning from goals screen)
    fun refreshGoals() {
        loadGoals()
    }

    // Public method to refresh today's active plans (e.g., after completing a workout)
    fun refreshTodayActivePlans() {
        loadTodayActivePlans()
    }

    /**
     * Mark a workout as manually completed (no associated run).
     * Calls PUT /api/training-plans/workouts/{workoutId}/complete then refreshes the dashboard card.
     */
    fun markWorkoutComplete(workoutId: String) {
        viewModelScope.launch(Dispatchers.IO) {
            try {
                Log.d("DashboardViewModel", "Marking workout $workoutId as complete...")
                val response = apiService.completeWorkout(
                    workoutId = workoutId,
                    request = CompleteWorkoutRequest(runId = null) // Manual mark — no run linked
                )
                if (response.isSuccessful && response.body()?.success == true) {
                    Log.d("DashboardViewModel", "✅ Workout $workoutId marked complete")
                    loadTodayActivePlans() // Refresh — completed workout will no longer appear
                } else {
                    Log.w("DashboardViewModel", "⚠️ Failed to mark workout complete: HTTP ${response.code()}")
                }
            } catch (e: Exception) {
                Log.e("DashboardViewModel", "Error marking workout complete: ${e.message}", e)
            }
        }
    }
    
    fun toggleAiCoach(enabled: Boolean) {
        _isAiCoachEnabled.value = enabled
        sharedPrefs.edit().putBoolean("ai_coach_enabled", enabled).apply()
        Log.d("DashboardViewModel", "AI Coach ${if (enabled) "enabled" else "disabled"}")
    }

    fun getLastRunSession(): RunSession? {
        return null // Placeholder
    }
}
