package live.airuncoach.airuncoach.viewmodel

import android.util.Log
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import live.airuncoach.airuncoach.network.ApiService
import live.airuncoach.airuncoach.network.model.RunCompareAnalysis
import live.airuncoach.airuncoach.network.model.RunCompareRequest
import live.airuncoach.airuncoach.network.model.RunCompareResponse
import org.json.JSONObject
import retrofit2.HttpException
import javax.inject.Inject

/**
 * Run Compare screen state. The overlays come back fast; the AI analysis is a second call,
 * started automatically when no cached one exists (it takes ~10–20 s), so the graphs are
 * readable while the coach "thinks". iOS: RunCompareViewModel in RunCompareScreen.swift.
 */
@HiltViewModel
class RunCompareViewModel @Inject constructor(
    private val apiService: ApiService,
    savedStateHandle: SavedStateHandle
) : ViewModel() {

    val runIds: List<String> = savedStateHandle.get<String>("runIds")
        ?.split(",")?.map { it.trim() }?.filter { it.isNotEmpty() }.orEmpty()

    sealed interface DataState {
        data object Loading : DataState
        data class Ready(val data: RunCompareResponse) : DataState
        data class Failed(val message: String) : DataState
    }

    sealed interface AnalysisState {
        data object Idle : AnalysisState
        data object Loading : AnalysisState
        data class Ready(val analysis: RunCompareAnalysis) : AnalysisState
        data class Failed(val message: String, val canRetry: Boolean) : AnalysisState
    }

    private val _data = MutableStateFlow<DataState>(DataState.Loading)
    val data: StateFlow<DataState> = _data.asStateFlow()

    private val _analysis = MutableStateFlow<AnalysisState>(AnalysisState.Idle)
    val analysis: StateFlow<AnalysisState> = _analysis.asStateFlow()

    init { load() }

    fun load() {
        if (runIds.size !in 2..3) {
            _data.value = DataState.Failed("Pick 2 or 3 runs to compare.")
            return
        }
        _data.value = DataState.Loading
        viewModelScope.launch {
            try {
                val res = apiService.compareRuns(RunCompareRequest(runIds))
                _data.value = DataState.Ready(res)
                when {
                    res.analysis != null -> _analysis.value = AnalysisState.Ready(res.analysis)
                    res.analysisUnavailable == "strava_api" -> _analysis.value = AnalysisState.Failed(
                        "One of these runs was imported from Strava, and Strava doesn't allow its data to be analysed by AI. The graphs still compare them.",
                        canRetry = false
                    )
                    else -> generateAnalysis()
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "compare failed", e)
                _data.value = DataState.Failed(messageOf(e, "Couldn't load these runs. Check your connection and try again."))
            }
        }
    }

    fun generateAnalysis() {
        if (_analysis.value is AnalysisState.Loading) return
        _analysis.value = AnalysisState.Loading
        viewModelScope.launch {
            try {
                val res = apiService.compareRunsAnalysis(RunCompareRequest(runIds))
                _analysis.value = AnalysisState.Ready(res.analysis)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "compare analysis failed", e)
                val code = (e as? HttpException)?.code()
                _analysis.value = AnalysisState.Failed(
                    messageOf(e, "The AI comparison didn't work this time."),
                    canRetry = code != 422 && code != 403 && code != 429
                )
            }
        }
    }

    private fun messageOf(e: Exception, fallback: String): String {
        if (e is HttpException) {
            val body = runCatching { e.response()?.errorBody()?.string() }.getOrNull()
            val msg = body?.let { runCatching { JSONObject(it) }.getOrNull() }
                ?.let { it.optString("message").ifBlank { it.optString("error") } }
            if (!msg.isNullOrBlank()) return msg
        }
        return fallback
    }

    companion object { private const val TAG = "RunCompareViewModel" }
}
