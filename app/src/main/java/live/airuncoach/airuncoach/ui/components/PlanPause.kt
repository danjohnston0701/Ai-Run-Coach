package live.airuncoach.airuncoach.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import live.airuncoach.airuncoach.R
import live.airuncoach.airuncoach.network.model.ResumePlanInfo
import live.airuncoach.airuncoach.ui.theme.AppTextStyles
import live.airuncoach.airuncoach.ui.theme.Colors
import live.airuncoach.airuncoach.ui.theme.Spacing

// Pause / resume a training plan (server/plan-pause.ts). While paused nothing is scheduled; on
// resume the server moves what's left forward by whole weeks (same weekdays), adds a lighter
// return week after 14+ days off, and keeps a race date fixed. The Resume dialog shows the
// server's own description of that. iOS mirrors these views in CoachingPlanScreens.swift
// (PausedPlanCard / PausePlanSheet / resume alert): change both together.

/** The pause reasons the server accepts, with their labels. */
val PLAN_PAUSE_REASONS = listOf("illness" to "Illness", "injury" to "Injury", "travel" to "Travel", "other" to "Something else")

/** "16 Dec" from the server's ISO timestamp, or null. */
fun formatPausedSince(iso: String?): String? = try {
    iso?.let {
        java.time.OffsetDateTime.parse(if (it.endsWith("Z") || it.contains("+")) it else "${it}Z")
            .atZoneSameInstant(java.time.ZoneId.systemDefault())
            .format(java.time.format.DateTimeFormatter.ofPattern("d MMM", java.util.Locale.ENGLISH))
    }
} catch (e: Exception) { null }

private fun reasonLabel(reason: String?): String? = PLAN_PAUSE_REASONS.firstOrNull { it.first == reason }?.second

/** Top of a paused plan: since when, why, what happens, and Resume. */
@Composable
fun PausedPlanCard(pausedAt: String?, pauseReason: String?, onResume: () -> Unit, loading: Boolean) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.warning.copy(alpha = 0.12f)),
        border = BorderStroke(1.dp, Colors.warning.copy(alpha = 0.4f)),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(Spacing.lg)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(painterResource(R.drawable.icon_pause_vector), null, tint = Colors.warning, modifier = Modifier.size(22.dp))
                Spacer(Modifier.width(Spacing.sm))
                Text("Plan paused", style = AppTextStyles.h4.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
            }
            val since = listOfNotNull(formatPausedSince(pausedAt)?.let { "Since $it" }, reasonLabel(pauseReason)).joinToString(" · ")
            if (since.isNotEmpty()) {
                Spacer(Modifier.height(4.dp))
                Text(since, style = AppTextStyles.small, color = Colors.warning)
            }
            Spacer(Modifier.height(Spacing.sm))
            Text(
                "Nothing is scheduled while your plan is paused. When you resume, it picks up from the week you paused in, on your usual days. After two weeks or more off, you start with a lighter return week.",
                style = AppTextStyles.small, color = Colors.textSecondary
            )
            Spacer(Modifier.height(Spacing.md))
            Button(
                onClick = onResume, enabled = !loading, modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.buttonColors(containerColor = Colors.primary)
            ) {
                Icon(painterResource(R.drawable.icon_play_vector), null, modifier = Modifier.size(18.dp), tint = Colors.buttonText)
                Spacer(Modifier.width(Spacing.sm))
                Text("Resume plan", color = Colors.buttonText)
            }
        }
    }
}

/** Pick a reason (optional) and pause. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PausePlanDialog(loading: Boolean, onDismiss: () -> Unit, onConfirm: (reason: String?) -> Unit) {
    var reason by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Pause your plan?", style = AppTextStyles.h3) },
        text = {
            Column {
                Text(
                    "Take a break for illness, injury or travel. Nothing is scheduled while it's paused, and your progress is kept. When you resume, it picks up from the week you paused in.",
                    style = AppTextStyles.body, color = Colors.textSecondary
                )
                Spacer(Modifier.height(Spacing.md))
                Text("Why are you pausing? (optional)", style = AppTextStyles.small.copy(fontWeight = FontWeight.SemiBold), color = Colors.textPrimary)
                Spacer(Modifier.height(Spacing.sm))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.sm), verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                    PLAN_PAUSE_REASONS.forEach { (key, label) ->
                        FilterChip(
                            selected = reason == key,
                            onClick = { reason = if (reason == key) null else key },
                            label = { Text(label) },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = Colors.primary.copy(alpha = 0.2f),
                                selectedLabelColor = Colors.primary,
                                labelColor = Colors.textSecondary
                            )
                        )
                    }
                }
            }
        },
        confirmButton = {
            Button(onClick = { onConfirm(reason) }, enabled = !loading, colors = ButtonDefaults.buttonColors(containerColor = Colors.primary)) {
                if (loading) CircularProgressIndicator(modifier = Modifier.size(16.dp), color = Colors.buttonText, strokeWidth = 2.dp)
                else Text("Pause plan", color = Colors.buttonText)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Not now", color = Colors.textPrimary) } },
        containerColor = Colors.backgroundSecondary
    )
}

/** Shows what resuming today will do (from the server) and resumes. */
@Composable
fun ResumePlanDialog(preview: ResumePlanInfo?, loading: Boolean, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Resume your plan?", style = AppTextStyles.h3) },
        text = {
            if (preview == null) {
                Box(Modifier.fillMaxWidth().padding(Spacing.md), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = Colors.primary, modifier = Modifier.size(24.dp))
                }
            } else {
                Text(preview.message ?: "Your plan picks up on your usual days.", style = AppTextStyles.body, color = Colors.textSecondary)
            }
        },
        confirmButton = {
            Button(onClick = onConfirm, enabled = !loading && preview != null, colors = ButtonDefaults.buttonColors(containerColor = Colors.primary)) {
                if (loading) CircularProgressIndicator(modifier = Modifier.size(16.dp), color = Colors.buttonText, strokeWidth = 2.dp)
                else Text("Resume", color = Colors.buttonText)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Stay paused", color = Colors.textPrimary) } },
        containerColor = Colors.backgroundSecondary
    )
}
