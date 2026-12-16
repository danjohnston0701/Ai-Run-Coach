package live.airuncoach.airuncoach.viewmodel

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import live.airuncoach.airuncoach.network.ApiService
import live.airuncoach.airuncoach.network.model.ReadinessCheckin
import live.airuncoach.airuncoach.network.model.ReadinessCheckinRequest
import live.airuncoach.airuncoach.network.model.ReadinessSwapRequest
import javax.inject.Inject

/** Daily readiness check-in before a plan session (server/readiness.ts). */
@HiltViewModel
class ReadinessViewModel @Inject constructor(
    private val apiService: ApiService,
) : ViewModel() {

    sealed interface State {
        data object Loading : State
        data object Ask : State
        data class Answered(val checkin: ReadinessCheckin) : State
        data object Hidden : State // failed to load: the check-in is optional, so just leave it out
    }

    private val _state = MutableStateFlow<State>(State.Loading)
    val state: StateFlow<State> = _state.asStateFlow()

    private val _busy = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = _busy.asStateFlow()

    private val _error = MutableStateFlow<String?>(null)
    val error: StateFlow<String?> = _error.asStateFlow()

    private var loadedFor: String? = null

    fun load(workoutId: String) {
        if (loadedFor == workoutId) return
        loadedFor = workoutId
        viewModelScope.launch {
            _state.value = try {
                apiService.getReadinessToday(workoutId).checkin?.let { State.Answered(it) } ?: State.Ask
            } catch (e: Exception) {
                Log.w("ReadinessVM", "load failed: ${e.message}")
                State.Hidden
            }
        }
    }

    fun submit(sleep: Int, legs: Int, energy: Int, workoutId: String) = run {
        _error.value = null
        _busy.value = true
        viewModelScope.launch {
            try {
                apiService.saveReadinessCheckin(ReadinessCheckinRequest(sleep, legs, energy, workoutId)).checkin
                    ?.let { _state.value = State.Answered(it) }
            } catch (e: Exception) {
                _error.value = "Couldn't save your check-in. Please try again."
            } finally {
                _busy.value = false
            }
        }
    }

    fun change() { _state.value = State.Ask }

    /** Swap or undo; [onChanged] runs when the session itself changed (the screen returns to the plan). */
    fun swapToEasy(workoutId: String, onChanged: () -> Unit) = act(onChanged) {
        apiService.readinessSwapToEasy(ReadinessSwapRequest(workoutId)).checkin
    }

    fun undoSwap(onChanged: () -> Unit) = act(onChanged) { apiService.readinessUndoSwap().checkin }

    private fun act(onChanged: () -> Unit, call: suspend () -> ReadinessCheckin?) {
        _error.value = null
        _busy.value = true
        viewModelScope.launch {
            try {
                call()?.let { _state.value = State.Answered(it) }
                onChanged()
            } catch (e: Exception) {
                _error.value = "Couldn't change the session. Please try again."
            } finally {
                _busy.value = false
            }
        }
    }
}
