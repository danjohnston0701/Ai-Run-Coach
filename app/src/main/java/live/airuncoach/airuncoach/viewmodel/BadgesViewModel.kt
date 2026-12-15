package live.airuncoach.airuncoach.viewmodel

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import live.airuncoach.airuncoach.network.ApiService
import live.airuncoach.airuncoach.network.model.BadgeCabinetResponse
import live.airuncoach.airuncoach.network.model.BadgeView
import live.airuncoach.airuncoach.network.model.MarkBadgesSeenRequest
import live.airuncoach.airuncoach.network.model.RunBadgesResponse
import javax.inject.Inject

/** Trophy cabinet (BadgesScreen). The server works out every badge (server/badges.ts). */
@HiltViewModel
class BadgesViewModel @Inject constructor(
    private val apiService: ApiService,
) : ViewModel() {

    sealed interface State {
        data object Loading : State
        data class Ready(val data: BadgeCabinetResponse) : State
        data class Failed(val message: String) : State
    }

    private val _state = MutableStateFlow<State>(State.Loading)
    val state: StateFlow<State> = _state.asStateFlow()

    // The "new" flags as they were when the screen opened, so the NEW pills stay visible
    // while the runner looks, even though they're cleared on the server straight away.
    private val _newIds = MutableStateFlow<Set<String>>(emptySet())
    val newIds: StateFlow<Set<String>> = _newIds.asStateFlow()

    init { load() }

    fun load() {
        viewModelScope.launch {
            if (_state.value !is State.Ready) _state.value = State.Loading
            try {
                val data = apiService.getBadges()
                _state.value = State.Ready(data)
                val fresh = data.badges.filter { it.isNew }.map { it.id }.toSet()
                if (fresh.isNotEmpty()) {
                    _newIds.value = _newIds.value + fresh
                    runCatching { apiService.markBadgesSeen(MarkBadgesSeenRequest(null)) }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w("BadgesViewModel", "load failed: ${e.message}")
                if (_state.value !is State.Ready) _state.value = State.Failed("Couldn't load your badges. Check your connection and try again.")
            }
        }
    }
}

/** The Run Summary's Badges tab and the celebration when the run earned something new. */
@HiltViewModel
class RunBadgesViewModel @Inject constructor(
    private val apiService: ApiService,
) : ViewModel() {

    sealed interface State {
        data object Loading : State
        data class Ready(val data: RunBadgesResponse) : State
        data object Failed : State
    }

    private val _state = MutableStateFlow<State>(State.Loading)
    val state: StateFlow<State> = _state.asStateFlow()

    /** Badges this run earned that the runner hasn't seen yet: shown once as a celebration. */
    private val _celebrate = MutableStateFlow<List<BadgeView>>(emptyList())
    val celebrate: StateFlow<List<BadgeView>> = _celebrate.asStateFlow()

    private var loadedFor: String? = null

    fun load(runId: String, force: Boolean = false) {
        if (runId.isBlank() || (!force && loadedFor == runId)) return
        loadedFor = runId
        viewModelScope.launch {
            try {
                val data = apiService.getRunBadges(runId)
                _state.value = State.Ready(data)
                val fresh = data.earnedOnRun.filter { it.isNew }
                if (fresh.isNotEmpty() && _celebrate.value.isEmpty()) _celebrate.value = fresh
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w("RunBadgesViewModel", "load failed: ${e.message}")
                if (_state.value !is State.Ready) _state.value = State.Failed
            }
        }
    }

    fun dismissCelebration() {
        val ids = _celebrate.value.map { it.id }
        _celebrate.value = emptyList()
        if (ids.isEmpty()) return
        viewModelScope.launch { runCatching { apiService.markBadgesSeen(MarkBadgesSeenRequest(ids)) } }
    }
}

/** Profile's badge strip: the summary and latest badges, without clearing "new" flags. */
@HiltViewModel
class BadgesPreviewViewModel @Inject constructor(
    private val apiService: ApiService,
) : ViewModel() {
    private val _data = MutableStateFlow<BadgeCabinetResponse?>(null)
    val data: StateFlow<BadgeCabinetResponse?> = _data.asStateFlow()

    fun refresh() {
        viewModelScope.launch {
            try { _data.value = apiService.getBadges() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { Log.w("BadgesPreview", "load failed: ${e.message}") }
        }
    }
}
