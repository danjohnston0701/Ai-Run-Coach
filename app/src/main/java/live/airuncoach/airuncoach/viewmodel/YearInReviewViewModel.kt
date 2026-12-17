package live.airuncoach.airuncoach.viewmodel

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import live.airuncoach.airuncoach.network.ApiService
import live.airuncoach.airuncoach.network.model.YearInReviewResponse
import javax.inject.Inject

/**
 * My Data → Your year (YearInReviewScreen, and the card on MyDataScreen). The server works the
 * year out (server/year-in-review.ts); the share cards come from the same data.
 */
@HiltViewModel
class YearInReviewViewModel @Inject constructor(
    private val apiService: ApiService,
) : ViewModel() {

    sealed interface State {
        data object Loading : State
        data class Ready(val data: YearInReviewResponse) : State
        data class Failed(val message: String) : State
    }

    private val _state = MutableStateFlow<State>(State.Loading)
    val state: StateFlow<State> = _state.asStateFlow()

    private var job: Job? = null

    init { load(null) }

    /** [year] null = the server's pick (Dec → this year, Jan → last year, else this year so far). */
    fun load(year: Int?) {
        job?.cancel()
        job = viewModelScope.launch {
            _state.value = State.Loading
            try {
                _state.value = State.Ready(apiService.getYearInReview(year))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w("YearInReviewVM", "load failed: ${e.message}")
                _state.value = State.Failed("Couldn't load your year. Check your connection and try again.")
            }
        }
    }
}
