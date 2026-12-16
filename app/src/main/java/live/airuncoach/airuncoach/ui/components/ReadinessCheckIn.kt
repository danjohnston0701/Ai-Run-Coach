package live.airuncoach.airuncoach.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import live.airuncoach.airuncoach.network.model.ReadinessCheckin
import live.airuncoach.airuncoach.network.model.WorkoutDetails
import live.airuncoach.airuncoach.ui.theme.AppTextStyles
import live.airuncoach.airuncoach.ui.theme.Colors
import live.airuncoach.airuncoach.ui.theme.Spacing
import live.airuncoach.airuncoach.viewmodel.ReadinessViewModel

// Daily readiness check-in before a plan session (server/readiness.ts): sleep, legs and energy,
// 1–5, skippable, once a day. The server words the advice and, on a low day before a hard
// session, offers to swap in a shorter easy run (undoable). iOS ReadinessCheckIn.swift mirrors
// this card: change both together.

private val QUESTIONS = listOf(
    Triple("sleep", "Sleep", listOf("Awful", "Poor", "OK", "Good", "Great")),
    Triple("legs", "Legs", listOf("Very sore", "Heavy", "OK", "Fresh", "Bouncy")),
    Triple("energy", "Energy", listOf("Drained", "Low", "OK", "Good", "Buzzing")),
)

/** Only for a plan session that's due (today or overdue) and not done yet. */
fun readinessCheckInApplies(workout: WorkoutDetails): Boolean {
    if (workout.isCompleted || workout.workoutType.equals("rest", true)) return false
    val date = workout.scheduledDate?.take(10) ?: return false
    return try {
        !java.time.LocalDate.parse(date).isAfter(java.time.LocalDate.now())
    } catch (e: Exception) { false }
}

@Composable
fun ReadinessCheckInCard(workout: WorkoutDetails, onSessionChanged: (String) -> Unit) {
    val vm: ReadinessViewModel = hiltViewModel()
    LaunchedEffect(workout.id) { vm.load(workout.id) }
    val state by vm.state.collectAsState()
    val busy by vm.busy.collectAsState()
    val error by vm.error.collectAsState()
    var dismissed by rememberSaveable(workout.id) { mutableStateOf(false) }

    when (val s = state) {
        ReadinessViewModel.State.Loading, ReadinessViewModel.State.Hidden -> return
        ReadinessViewModel.State.Ask -> if (dismissed) return else AskCard(
            busy = busy, error = error,
            onSubmit = { sl, lg, en -> vm.submit(sl, lg, en, workout.id) },
            onSkip = { dismissed = true }
        )
        is ReadinessViewModel.State.Answered -> ResultCard(
            checkin = s.checkin, busy = busy, error = error,
            onSwap = { vm.swapToEasy(workout.id) { onSessionChanged("Swapped for an easy run. Your plan carries on as normal.") } },
            onUndo = { vm.undoSwap { onSessionChanged("Your original session is back.") } },
            onChange = { vm.change() }
        )
    }
}

@Composable
private fun AskCard(busy: Boolean, error: String?, onSubmit: (Int, Int, Int) -> Unit, onSkip: () -> Unit) {
    val answers = remember { mutableStateMapOf<String, Int>() }
    CheckInSurface {
        Text("How are you feeling today?", style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
        Text("Three taps. Your coach adjusts today's advice to it.", style = AppTextStyles.small, color = Colors.textSecondary)
        Spacer(Modifier.height(Spacing.md))
        QUESTIONS.forEach { (key, label, words) ->
            Text(label, style = AppTextStyles.small.copy(fontWeight = FontWeight.SemiBold), color = Colors.textPrimary)
            Spacer(Modifier.height(4.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                words.forEachIndexed { i, word ->
                    val selected = answers[key] == i + 1
                    Box(
                        modifier = Modifier.weight(1f).clip(RoundedCornerShape(10.dp))
                            .background(if (selected) Colors.primary.copy(alpha = 0.22f) else Colors.backgroundTertiary)
                            .clickable { answers[key] = i + 1 }
                            .padding(vertical = 8.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text("${i + 1}", style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                                color = if (selected) Colors.primary else Colors.textPrimary)
                            Text(word, style = AppTextStyles.caption, color = if (selected) Colors.primary else Colors.textMuted,
                                maxLines = 1, textAlign = TextAlign.Center)
                        }
                    }
                }
            }
            Spacer(Modifier.height(Spacing.sm))
        }
        error?.let { Text(it, style = AppTextStyles.small, color = Colors.warning) }
        Spacer(Modifier.height(Spacing.xs))
        Row(verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onSkip) { Text("Skip", color = Colors.textSecondary) }
            Spacer(Modifier.weight(1f))
            Button(
                onClick = { onSubmit(answers["sleep"]!!, answers["legs"]!!, answers["energy"]!!) },
                enabled = !busy && answers.size == 3,
                colors = ButtonDefaults.buttonColors(containerColor = Colors.primary)
            ) {
                if (busy) CircularProgressIndicator(Modifier.size(16.dp), color = Colors.buttonText, strokeWidth = 2.dp)
                else Text("Check in", color = Colors.buttonText)
            }
        }
    }
}

@Composable
private fun ResultCard(
    checkin: ReadinessCheckin, busy: Boolean, error: String?,
    onSwap: () -> Unit, onUndo: () -> Unit, onChange: () -> Unit
) {
    val accent: Color = when (checkin.level) { "good" -> Colors.success; "ok" -> Colors.primary; else -> Colors.warning }
    CheckInSurface(accent) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(checkin.title, style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold), color = accent, modifier = Modifier.weight(1f))
            Text("Sleep ${checkin.sleep} · Legs ${checkin.legs} · Energy ${checkin.energy}", style = AppTextStyles.caption, color = Colors.textMuted)
        }
        Spacer(Modifier.height(4.dp))
        val swapped = checkin.action == "swap_easy"
        Text(
            if (swapped) "You swapped today's session for an easy run. Your plan carries on as normal." else checkin.message,
            style = AppTextStyles.small, color = Colors.textSecondary
        )
        error?.let { Spacer(Modifier.height(4.dp)); Text(it, style = AppTextStyles.small, color = Colors.warning) }
        Spacer(Modifier.height(Spacing.sm))
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (!swapped) TextButton(onClick = onChange, enabled = !busy) { Text("Change answers", color = Colors.textSecondary) }
            Spacer(Modifier.weight(1f))
            when {
                swapped -> OutlinedButton(onClick = onUndo, enabled = !busy) { Text("Undo swap", color = Colors.textPrimary) }
                checkin.offerSwap -> Button(
                    onClick = onSwap, enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = Colors.primary)
                ) {
                    if (busy) CircularProgressIndicator(Modifier.size(16.dp), color = Colors.buttonText, strokeWidth = 2.dp)
                    else Text("Swap for an easy run", color = Colors.buttonText)
                }
            }
        }
    }
}

@Composable
private fun CheckInSurface(accent: Color = Colors.primary, content: @Composable ColumnScope.() -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        border = BorderStroke(1.dp, accent.copy(alpha = 0.35f)),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(Spacing.lg), content = content)
    }
}
