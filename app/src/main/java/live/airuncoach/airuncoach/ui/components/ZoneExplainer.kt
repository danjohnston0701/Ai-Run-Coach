package live.airuncoach.airuncoach.ui.components

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import live.airuncoach.airuncoach.domain.model.HeartRateZones
import live.airuncoach.airuncoach.ui.theme.AppTextStyles
import live.airuncoach.airuncoach.ui.theme.Colors
import live.airuncoach.airuncoach.ui.theme.Spacing

/**
 * "About your zones" (2026-12-18). Runners google "Zone 2" and get 60–70% of max HR (110–129 bpm
 * for Daniel), and most watches show that general-fitness scale too, so a plan saying
 * "Zone 2: 124–145" looked wrong. This explains our running zones in the runner's own numbers.
 * iOS `AboutYourZonesSheet` (HeartRateZoneModel.swift) and web `AboutYourZones` — change all three together.
 */
@Composable
fun AboutZonesLink(onClick: () -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier.clickable(onClick = onClick).padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.Info, contentDescription = null, tint = Colors.primary, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(6.dp))
        Text("About your zones", style = AppTextStyles.small.copy(fontWeight = FontWeight.SemiBold), color = Colors.primary)
    }
}

/** The explainer text, shared by the sheet and anywhere it's shown inline. */
fun aboutZonesParagraphs(zone: Int?, minBpm: Int?, maxBpm: Int?, maxHr: Int?): List<Pair<String?, String>> {
    val z = (zone ?: 2).coerceIn(1, 5)
    val name = HeartRateZones.effortName(z)
    val lo = (HeartRateZones.ZONE_BOUNDS[z - 1] * 100).toInt()
    val hi = (HeartRateZones.ZONE_BOUNDS[z] * 100).toInt()
    val bpm = if (minBpm != null && maxBpm != null && minBpm in 51 until maxBpm) "$minBpm–$maxBpm bpm" else null
    val first = buildString {
        append("$name (Zone $z) for you is ")
        append(bpm ?: "$lo–$hi% of your max heart rate")
        if (bpm != null) append(": $lo–$hi% of your max heart rate")
        if (maxHr != null && maxHr > 0) append(" of about $maxHr")
        append(".")
    }
    return listOf(
        null to first,
        null to "Google, gym machines and most watches use a general-fitness scale where Zone 2 is 60–70% of max. " +
            "On that scale a lot of genuinely easy running shows up as Zone 3, so your watch may disagree with us. " +
            "Neither is wrong, they're different scales. For your plan, go by the bpm shown here.",
        "How we set your max" to "We start from your age (208 − 0.7 × age) and raise it when your runs show a higher heart rate, so it updates as you train.",
        "Your zones" to HeartRateZones.EFFORT_NAMES.mapIndexed { i, n ->
            val a = (HeartRateZones.ZONE_BOUNDS[i] * 100).toInt(); val b = (HeartRateZones.ZONE_BOUNDS[i + 1] * 100).toInt()
            val range = maxHr?.takeIf { it > 0 }?.let { m -> " · ${(m * HeartRateZones.ZONE_BOUNDS[i]).toInt()}–${(m * HeartRateZones.ZONE_BOUNDS[i + 1]).toInt()} bpm" } ?: ""
            "Zone ${i + 1} · $n · $a–$b%$range"
        }.joinToString("\n"),
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AboutYourZonesSheet(
    zone: Int?,
    minBpm: Int?,
    maxBpm: Int?,
    maxHr: Int?,
    onDismiss: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState, containerColor = Colors.backgroundSecondary) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Spacing.lg)
                .padding(bottom = Spacing.xl)
                .navigationBarsPadding(),
        ) {
            Text("Your zones are set for running", style = AppTextStyles.h3.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
            for ((heading, body) in aboutZonesParagraphs(zone, minBpm, maxBpm, maxHr)) {
                Spacer(Modifier.height(Spacing.md))
                heading?.let {
                    Text(it, style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold), color = Colors.textPrimary)
                    Spacer(Modifier.height(4.dp))
                }
                Text(body, style = AppTextStyles.body, color = Colors.textSecondary)
            }
        }
    }
}
