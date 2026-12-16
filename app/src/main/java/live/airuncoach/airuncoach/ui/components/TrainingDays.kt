package live.airuncoach.airuncoach.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import live.airuncoach.airuncoach.ui.theme.AppTextStyles
import live.airuncoach.airuncoach.ui.theme.Colors
import live.airuncoach.airuncoach.ui.theme.Spacing

// Preferred training days (server/plan-training-days.ts). Days are Monday-first 1–7
// (1 = Mon … 7 = Sun). The runner picks the exact days they run; their count is sessions per
// week. Optional long-run day. iOS TrainingDays.swift mirrors this: change both together.

val TRAINING_DAY_SHORT = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
private val TRAINING_DAY_LETTER = listOf("M", "T", "W", "T", "F", "S", "S")
val TRAINING_DAY_NAMES = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")

/** A sensible starting pattern for n sessions a week. */
fun defaultTrainingDays(n: Int): Set<Int> = when (n.coerceIn(1, 7)) {
    1 -> setOf(7)
    2 -> setOf(3, 7)
    3 -> setOf(2, 4, 7)
    4 -> setOf(2, 4, 6, 7)
    5 -> setOf(1, 2, 4, 6, 7)
    6 -> setOf(1, 2, 3, 4, 6, 7)
    else -> (1..7).toSet()
}

/** Sunday if picked, else Saturday, else the last day picked (matches the server). */
fun defaultLongRunDay(days: Set<Int>): Int? = when {
    days.isEmpty() -> null
    7 in days -> 7
    6 in days -> 6
    else -> days.max()
}

/** Two picked days in a row, Sunday → Monday included. */
fun hasBackToBackDays(days: Set<Int>): Boolean = days.any { (it % 7) + 1 in days }

fun describeTrainingDays(days: Collection<Int>): String = days.sorted().joinToString(", ") { TRAINING_DAY_SHORT[it - 1] }

/**
 * Day chips plus the long-run choice. [requiredCount] (a running plan) caps the picks at that
 * many; without it, any number of days is fine (their count is sessions per week).
 */
@Composable
fun TrainingDayPicker(
    days: Set<Int>,
    longRunDay: Int?,
    onDaysChange: (Set<Int>) -> Unit,
    onLongRunDayChange: (Int) -> Unit,
    requiredCount: Int? = null,
) {
    Column {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
            (1..7).forEach { d ->
                val selected = d in days
                val canAdd = requiredCount == null || days.size < requiredCount
                Box(
                    modifier = Modifier.weight(1f).aspectRatio(1f).clip(RoundedCornerShape(12.dp))
                        .background(if (selected) Colors.primary else Colors.backgroundTertiary)
                        .clickable {
                            when {
                                selected && days.size > 1 -> onDaysChange(days - d)
                                !selected && canAdd -> onDaysChange(days + d)
                            }
                        },
                    contentAlignment = Alignment.Center
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(TRAINING_DAY_LETTER[d - 1], style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold),
                            color = if (selected) Colors.buttonText else Colors.textPrimary)
                    }
                }
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(
            when {
                requiredCount != null && days.size < requiredCount -> "Pick ${requiredCount - days.size} more (your plan has $requiredCount sessions a week)"
                else -> "${days.size} ${if (days.size == 1) "session" else "sessions"} a week: ${describeTrainingDays(days)}"
            },
            style = AppTextStyles.small, color = if (requiredCount != null && days.size < requiredCount) Colors.warning else Colors.textSecondary
        )
        if (days.size >= 2) {
            Spacer(Modifier.height(Spacing.md))
            Text("Long run day", style = AppTextStyles.small.copy(fontWeight = FontWeight.SemiBold), color = Colors.textPrimary)
            Spacer(Modifier.height(4.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                days.sorted().forEach { d ->
                    val selected = d == longRunDay
                    Box(
                        modifier = Modifier.clip(RoundedCornerShape(16.dp))
                            .background(if (selected) Colors.primary.copy(alpha = 0.22f) else Colors.backgroundTertiary)
                            .border(1.dp, if (selected) Colors.primary else Colors.backgroundTertiary, RoundedCornerShape(16.dp))
                            .clickable { onLongRunDayChange(d) }
                            .padding(horizontal = 12.dp, vertical = 6.dp)
                    ) {
                        Text(TRAINING_DAY_SHORT[d - 1], style = AppTextStyles.small, color = if (selected) Colors.primary else Colors.textPrimary)
                    }
                }
            }
        }
        if (hasBackToBackDays(days)) {
            Spacer(Modifier.height(Spacing.sm))
            Text(
                "Some of your days are back to back. That's fine: your plan never puts two hard sessions next to each other, so one of them will be an easy run.",
                style = AppTextStyles.small, color = Colors.textMuted
            )
        }
    }
}

/** Change a running plan's days (PUT /api/training-plans/:id/training-days). Moves sessions from next week on. */
@Composable
fun TrainingDaysDialog(
    sessionsPerWeek: Int,
    initialDays: Set<Int>,
    initialLongRunDay: Int?,
    saving: Boolean,
    onSave: (List<Int>, Int?) -> Unit,
    onDismiss: () -> Unit,
) {
    var days by remember { mutableStateOf(initialDays.takeIf { it.size == sessionsPerWeek } ?: defaultTrainingDays(sessionsPerWeek)) }
    var longRun by remember { mutableStateOf(initialLongRunDay?.takeIf { it in days } ?: defaultLongRunDay(days)) }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Colors.backgroundSecondary,
        title = { Text("Training days", color = Colors.textPrimary) },
        text = {
            Column {
                Text("Pick the $sessionsPerWeek days you run. From next week, your sessions move to these days in the same order; this week stays as it is.",
                    style = AppTextStyles.small, color = Colors.textSecondary)
                Spacer(Modifier.height(Spacing.md))
                TrainingDayPicker(
                    days = days, longRunDay = longRun,
                    onDaysChange = { days = it; if (longRun !in it) longRun = defaultLongRunDay(it) },
                    onLongRunDayChange = { longRun = it },
                    requiredCount = sessionsPerWeek,
                )
            }
        },
        confirmButton = {
            Button(
                onClick = { onSave(days.sorted(), longRun) },
                enabled = !saving && days.size == sessionsPerWeek,
                colors = ButtonDefaults.buttonColors(containerColor = Colors.primary)
            ) {
                if (saving) CircularProgressIndicator(Modifier.size(16.dp), color = Colors.buttonText, strokeWidth = 2.dp)
                else Text("Save", color = Colors.buttonText)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel", color = Colors.textSecondary) } }
    )
}
