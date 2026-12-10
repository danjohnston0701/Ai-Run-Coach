package live.airuncoach.airuncoach.viewmodel

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import live.airuncoach.airuncoach.data.GarminAuthManager
import live.airuncoach.airuncoach.network.ApiService
import live.airuncoach.airuncoach.util.GarminConnectionState
import live.airuncoach.airuncoach.util.StravaConnectionState
import javax.inject.Inject

@HiltViewModel
class ConnectedDevicesViewModel @Inject constructor(
    @ApplicationContext private val context: Context,
    private val garminAuthManager: GarminAuthManager,
    private val apiService: ApiService,
    private val runRepository: live.airuncoach.airuncoach.data.repository.RunRepository,
    private val sessionManager: live.airuncoach.airuncoach.data.SessionManager,
    private val healthRunImporter: live.airuncoach.airuncoach.data.HealthRunImporter,
) : ViewModel() {

    // ── Import runs from Health Connect (replaces the Strava import, 2026-12-10) ──
    // One-off: the runner taps Import, grants Health Connect access once, and the last 90 days of
    // runs and walks recorded by other apps are sent to POST /api/runs/import-health in batches.
    // Tapping again imports anything new (the server skips what it already has).

    sealed interface HealthImportState {
        data object Idle : HealthImportState
        data object Unavailable : HealthImportState          // no Health Connect on this phone
        data object NeedsUpdate : HealthImportState          // Health Connect must be installed/updated
        data object Reading : HealthImportState
        data class Uploading(val done: Int, val total: Int) : HealthImportState
        data class Done(val imported: Int, val alreadyHad: Int) : HealthImportState
        data class Failed(val message: String) : HealthImportState
    }

    private val _healthImport = MutableStateFlow<HealthImportState>(
        when {
            healthRunImporter.isAvailable() -> HealthImportState.Idle
            healthRunImporter.needsProviderUpdate() -> HealthImportState.NeedsUpdate
            else -> HealthImportState.Unavailable
        }
    )
    val healthImport: StateFlow<HealthImportState> = _healthImport

    val healthPermissionContract = androidx.health.connect.client.PermissionController.createRequestPermissionResultContract()

    suspend fun healthPermissionsToRequest(): Set<String> = healthRunImporter.permissionsToRequest()

    suspend fun hasHealthPermissions(): Boolean = healthRunImporter.hasRequiredPermissions()

    /** Read Health Connect and upload. Call once permissions are granted. */
    fun importHealthRuns() {
        if (_healthImport.value is HealthImportState.Reading || _healthImport.value is HealthImportState.Uploading) return
        viewModelScope.launch {
            try {
                if (!healthRunImporter.hasRequiredPermissions()) {
                    _healthImport.value = HealthImportState.Failed("Allow Ai Run Coach to read exercise and distance in Health Connect, then try again.")
                    return@launch
                }
                _healthImport.value = HealthImportState.Reading
                val workouts = healthRunImporter.readWorkouts()
                var imported = 0
                var alreadyHad = 0
                val batches = workouts.chunked(10)
                for ((i, batch) in batches.withIndex()) {
                    _healthImport.value = HealthImportState.Uploading(i * 10, workouts.size)
                    val response = apiService.importHealthRuns(live.airuncoach.airuncoach.network.HealthImportRequest(workouts = batch))
                    if (!response.success) {
                        _healthImport.value = HealthImportState.Failed(response.error ?: "Import failed. Please try again.")
                        return@launch
                    }
                    imported += response.imported
                    alreadyHad += response.duplicates
                }
                if (imported > 0) {
                    sessionManager.getUserId()?.takeIf { it.isNotBlank() }?.let { runRepository.invalidateRunsForUser(it) }
                }
                _healthImport.value = HealthImportState.Done(imported, alreadyHad)
            } catch (e: retrofit2.HttpException) {
                val body = try { e.response()?.errorBody()?.string() } catch (_: Exception) { null }
                val msg = body?.let { Regex("\"error\"\\s*:\\s*\"([^\"]+)\"").find(it)?.groupValues?.get(1) }
                _healthImport.value = HealthImportState.Failed(msg ?: "Import failed (${e.code()}). Please try again.")
            } catch (e: Exception) {
                Log.e(TAG, "Health Connect import failed", e)
                _healthImport.value = HealthImportState.Failed("Import failed: ${e.message ?: "unknown error"}")
            }
        }
    }

    fun clearHealthImportResult() {
        if (_healthImport.value is HealthImportState.Done || _healthImport.value is HealthImportState.Failed) {
            _healthImport.value = HealthImportState.Idle
        }
    }

    // ── Garmin ────────────────────────────────────────────────────────────────

    private val _garminConnectionStatus = MutableStateFlow("disconnected")
    val garminConnectionStatus: StateFlow<String> = _garminConnectionStatus

    private val _garminDeviceName = MutableStateFlow("")
    val garminDeviceName: StateFlow<String> = _garminDeviceName

    // ── Strava ────────────────────────────────────────────────────────────────

    private val _stravaConnected = MutableStateFlow(false)
    val stravaConnected: StateFlow<Boolean> = _stravaConnected

    private val _stravaAthleteName = MutableStateFlow<String?>(null)
    val stravaAthleteName: StateFlow<String?> = _stravaAthleteName

    private val _stravaImportStatus = MutableStateFlow<String?>(null)
    val stravaImportStatus: StateFlow<String?> = _stravaImportStatus

    private val _stravaLoading = MutableStateFlow(false)
    val stravaLoading: StateFlow<Boolean> = _stravaLoading

    // ── Demo videos ───────────────────────────────────────────────────────────

    /** Published watch + phone demo videos; a tile shows its "Watch the demo" link only when its
     *  watch has one. Empty (no links) when offline or the request fails. */
    private val _howToVideos = MutableStateFlow<List<live.airuncoach.airuncoach.network.model.HowToVideo>>(emptyList())
    val howToVideos: StateFlow<List<live.airuncoach.airuncoach.network.model.HowToVideo>> = _howToVideos

    companion object {
        private const val TAG = "ConnectedDevicesVM"
    }

    init {
        checkGarminConnection()
        checkStravaConnection()
        loadHowToVideos()

        // Re-check whenever MainActivity signals a successful Garmin OAuth callback
        viewModelScope.launch {
            GarminConnectionState.refreshTick.collect { tick ->
                if (tick > 0) checkGarminConnection()
            }
        }

        // Re-check whenever MainActivity signals a successful Strava OAuth callback.
        // Use onStravaOAuthSuccess() which adds a short delay so the backend DB write
        // has committed before we query connection-status.
        viewModelScope.launch {
            StravaConnectionState.refreshTick.collect { tick ->
                if (tick > 0) onStravaOAuthSuccess()
            }
        }
    }

    private fun loadHowToVideos() {
        viewModelScope.launch {
            try {
                _howToVideos.value = apiService.getHowToVideos().videos
            } catch (e: Exception) {
                Log.w(TAG, "How-to videos unavailable: ${e.message}")
            }
        }
    }

    // ── Garmin methods ────────────────────────────────────────────────────────

    private fun checkGarminConnection() {
        viewModelScope.launch {
            try {
                val devices = apiService.getConnectedDevices()
                val garminDevice = devices.find { it.deviceType == "garmin" && it.isActive == true }
                _garminConnectionStatus.value = if (garminDevice != null) "connected" else "disconnected"
                _garminDeviceName.value = garminDevice?.deviceName ?: ""
            } catch (e: Exception) {
                Log.e(TAG, "Error checking Garmin connection", e)
                _garminConnectionStatus.value = "disconnected"
                _garminDeviceName.value = ""
            }
        }
    }

    fun connectGarmin(historyDays: Int = 30) {
        viewModelScope.launch {
            try {
                val appRedirect = "airuncoach://connected-devices"
                val response = apiService.initiateGarminAuth(appRedirect, historyDays)
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(response.authUrl))
                intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK
                context.startActivity(intent)
            } catch (e: Exception) {
                Log.e(TAG, "Error initiating Garmin connection", e)
                _garminConnectionStatus.value = "error"
            }
        }
    }

    fun disconnectGarmin() {
        viewModelScope.launch {
            try {
                Log.d(TAG, "Disconnecting Garmin device...")
                apiService.disconnectGarminDevice()
                Log.d(TAG, "Garmin disconnected successfully")
                _garminConnectionStatus.value = "disconnected"
                _garminDeviceName.value = ""
            } catch (e: Exception) {
                Log.e(TAG, "Error disconnecting Garmin device", e)
                _garminConnectionStatus.value = "disconnected"
                _garminDeviceName.value = ""
            }
        }
    }

    fun refreshGarminStatus() {
        Log.d(TAG, "Refreshing Garmin connection status...")
        checkGarminConnection()
    }

    // ── Strava methods ────────────────────────────────────────────────────────

    fun checkStravaConnection() {
        viewModelScope.launch {
            try {
                val status = apiService.checkStravaConnection()
                _stravaConnected.value = status.connected
                _stravaAthleteName.value = status.athleteName
                Log.d(TAG, "Strava connection status: connected=${status.connected}, athlete=${status.athleteName}")
            } catch (e: Exception) {
                // Don't wipe the connected state on a transient network error — a flaky
                // connection right after returning from the browser would falsely show
                // "not connected". Keep the previous value; the next ON_RESUME will retry.
                Log.e(TAG, "Error checking Strava connection (keeping previous state)", e)
            }
        }
    }

    /**
     * Called by MainActivity after a successful Strava OAuth deep link lands.
     * We wait 1.5 s before re-checking so the backend DB write (which happens on the
     * server side milliseconds before it redirects back to the app) has time to commit
     * and any in-flight OkHttp cache entries are bypassed.
     */
    fun onStravaOAuthSuccess() {
        viewModelScope.launch {
            delay(1_500)          // let the backend transaction settle
            checkStravaConnection()
        }
    }

    fun connectStrava() {
        viewModelScope.launch {
            try {
                _stravaLoading.value = true
                val response = apiService.initiateStravaAuth()
                if (response.authUrl.isNotEmpty()) {
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(response.authUrl))
                    intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK
                    context.startActivity(intent)
                }
            } catch (e: Exception) {
                Log.e(TAG, "Error initiating Strava connection", e)
                // Say why — a swallowed failure (e.g. the server's 503 while new Strava
                // connections are paused) left the button looking dead.
                val serverMessage = (e as? retrofit2.HttpException)?.response()?.errorBody()?.string()
                    ?.let { body -> runCatching { org.json.JSONObject(body).optString("error") }.getOrNull() }
                    ?.takeIf { it.isNotBlank() }
                android.widget.Toast.makeText(
                    context,
                    serverMessage ?: "Couldn't reach Strava right now. Please check your connection and try again.",
                    android.widget.Toast.LENGTH_LONG
                ).show()
            } finally {
                _stravaLoading.value = false
            }
        }
    }

    fun disconnectStrava() {
        viewModelScope.launch {
            try {
                _stravaLoading.value = true
                apiService.disconnectStrava()
                _stravaConnected.value = false
                _stravaAthleteName.value = null
                Log.d(TAG, "Strava disconnected successfully")
            } catch (e: Exception) {
                Log.e(TAG, "Error disconnecting Strava", e)
                // Still clear local state so the UI reflects disconnected
                _stravaConnected.value = false
                _stravaAthleteName.value = null
            } finally {
                _stravaLoading.value = false
            }
        }
    }

    fun importStravaHistory() {
        viewModelScope.launch {
            try {
                _stravaLoading.value = true
                _stravaImportStatus.value = "importing"
                
                val response = apiService.importStravaHistory()
                
                // Invalidate runs cache if import was successful so runs list refreshes
                if (response.success) {
                    val userId = sessionManager.getUserId()
                    if (!userId.isNullOrBlank()) {
                        runRepository.invalidateRunsForUser(userId)
                        Log.d(TAG, "Invalidated runs cache after successful Strava import for user $userId")
                    }
                }
                
                _stravaImportStatus.value = if (response.success)
                    "Imported ${response.imported} runs from Strava"
                else
                    "Import failed: ${response.error}"
            } catch (e: Exception) {
                Log.e(TAG, "Error importing Strava history", e)
                _stravaImportStatus.value = "Import failed: ${e.message}"
            } finally {
                _stravaLoading.value = false
            }
        }
    }

    fun clearStravaImportStatus() {
        _stravaImportStatus.value = null
    }
}
