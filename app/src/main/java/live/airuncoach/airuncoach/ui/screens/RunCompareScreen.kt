package live.airuncoach.airuncoach.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.TrendingDown
import androidx.compose.material.icons.automirrored.filled.TrendingUp
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import live.airuncoach.airuncoach.network.model.CompareRun
import live.airuncoach.airuncoach.network.model.RunCompareAnalysis
import live.airuncoach.airuncoach.network.model.RunCompareResponse
import live.airuncoach.airuncoach.ui.theme.AppTextStyles
import live.airuncoach.airuncoach.ui.theme.BorderRadius
import live.airuncoach.airuncoach.ui.theme.Colors
import live.airuncoach.airuncoach.ui.theme.Spacing
import live.airuncoach.airuncoach.viewmodel.RunCompareViewModel
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt

/**
 * Compare 2–3 runs (server/routes-run-compare.ts). Runs are shown oldest → newest and keep
 * one colour everywhere (cyan, orange, violet), so every overlay reads the same way.
 * iOS port: RunCompareScreen.swift — change both together.
 */

private val CompareColors = listOf(Color(0xFF00D4FF), Color(0xFFFF6B35), Color(0xFFB388FF))

private data class ShownRun(val run: CompareRun, val color: Color, val label: String)

@Composable
fun RunCompareScreen(
    onNavigateBack: () -> Unit,
    onOpenRun: (String) -> Unit,
    viewModel: RunCompareViewModel = hiltViewModel()
) {
    val dataState by viewModel.data.collectAsState()
    val analysisState by viewModel.analysis.collectAsState()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Colors.backgroundRoot)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.sm)
                .padding(top = Spacing.xl, bottom = Spacing.sm),
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(onClick = onNavigateBack) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Colors.textPrimary)
            }
            Column {
                Text("COMPARE RUNS", style = AppTextStyles.h2.copy(fontWeight = FontWeight.Bold), color = Colors.primary)
                Text("Where you gained or lost time, and why", style = AppTextStyles.small, color = Colors.textSecondary)
            }
        }

        when (val s = dataState) {
            is RunCompareViewModel.DataState.Loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = Colors.primary)
            }
            is RunCompareViewModel.DataState.Failed -> Box(Modifier.fillMaxSize().padding(Spacing.xl), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(s.message, style = AppTextStyles.body, color = Colors.textSecondary)
                    Spacer(Modifier.height(Spacing.md))
                    Button(onClick = { viewModel.load() }, colors = ButtonDefaults.buttonColors(containerColor = Colors.primary)) {
                        Text("Try again", color = Colors.buttonText)
                    }
                }
            }
            is RunCompareViewModel.DataState.Ready -> CompareContent(
                data = s.data,
                analysisState = analysisState,
                onRetryAnalysis = { viewModel.generateAnalysis() },
                onOpenRun = onOpenRun
            )
        }
    }
}

@Composable
private fun CompareContent(
    data: RunCompareResponse,
    analysisState: RunCompareViewModel.AnalysisState,
    onRetryAnalysis: () -> Unit,
    onOpenRun: (String) -> Unit
) {
    val shown = remember(data) {
        val sorted = data.runs.sortedBy { it.date ?: "" }
        val dates = sorted.map { shortDate(it) }
        sorted.mapIndexed { i, r ->
            // Two runs on the same day: add the time so the labels differ.
            val label = if (dates.count { it == dates[i] } > 1) "${dates[i]} ${shortTime(r)}".trim() else dates[i]
            ShownRun(r, CompareColors[i % CompareColors.size], label)
        }
    }
    val reference = shown.firstOrNull { it.run.id == data.referenceId } ?: shown.first()
    val maxKm = shown.maxOf { it.run.distanceKm }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = Spacing.lg)
            .padding(bottom = Spacing.xxxxl)
    ) {
        RunLegend(shown, onOpenRun)
        Spacer(Modifier.height(Spacing.md))
        HeadlineDelta(shown)
        Spacer(Modifier.height(Spacing.md))
        AnalysisCard(analysisState, shown, onRetryAnalysis)

        val anyTrack = shown.any { it.run.series.isNotEmpty() }
        if (anyTrack) {
            Spacer(Modifier.height(Spacing.lg))
            ChartCard(
                title = "Pace",
                subtitle = "Higher is faster · drag to compare at any point",
                shown = shown,
                maxKm = maxKm,
                value = { p -> p.pace?.toDouble() },
                invertY = true,
                format = { formatPace(it.roundToInt()) + "/km" }
            )
            if (shown.size >= 2 && shown.any { it.run.gap.isNotEmpty() }) {
                Spacer(Modifier.height(Spacing.md))
                GapChartCard(shown, reference, maxKm)
            }
            if (shown.any { r -> r.run.series.any { it.hr != null } }) {
                Spacer(Modifier.height(Spacing.md))
                val noHr = shown.filter { r -> r.run.series.none { it.hr != null } }
                ChartCard(
                    title = "Heart rate",
                    subtitle = "Lower at the same pace = fitter",
                    shown = shown.filter { r -> r.run.series.any { it.hr != null } },
                    maxKm = maxKm,
                    value = { p -> p.hr?.toDouble() },
                    invertY = false,
                    format = { "${it.roundToInt()} bpm" },
                    note = noHr.takeIf { it.isNotEmpty() }?.let { runs ->
                        "No heart rate was recorded on ${runs.joinToString(" or ") { it.label }}."
                    }
                )
            }
            if (shown.any { r -> r.run.series.count { it.alt != null } > 5 }) {
                Spacer(Modifier.height(Spacing.md))
                ChartCard(
                    title = "Elevation",
                    subtitle = "Altitude along each run",
                    shown = shown.filter { r -> r.run.series.count { it.alt != null } > 5 },
                    maxKm = maxKm,
                    value = { p -> p.alt },
                    invertY = false,
                    format = { "${it.roundToInt()} m" }
                )
            }
        } else {
            Spacer(Modifier.height(Spacing.lg))
            Text(
                "These runs have no GPS track, so there are no overlays — the numbers below still compare them.",
                style = AppTextStyles.small, color = Colors.textMuted
            )
        }

        (analysisState as? RunCompareViewModel.AnalysisState.Ready)?.analysis?.let { a ->
            if (a.keyMoments.isNotEmpty()) {
                Spacer(Modifier.height(Spacing.lg))
                KeyMomentsCard(a)
            }
            if (a.factors.isNotEmpty()) {
                Spacer(Modifier.height(Spacing.lg))
                FactorsCard(a)
            }
        }

        Spacer(Modifier.height(Spacing.lg))
        MetricsTable(shown)

        if (shown.any { it.run.splits.isNotEmpty() }) {
            Spacer(Modifier.height(Spacing.lg))
            SplitsTable(shown)
        }

        (analysisState as? RunCompareViewModel.AnalysisState.Ready)?.analysis?.let { a ->
            if (a.takeaways.isNotEmpty() || a.nextSession.isNotBlank()) {
                Spacer(Modifier.height(Spacing.lg))
                TakeawaysCard(a)
            }
        }
    }
}

// ── Legend + headline ────────────────────────────────────────────────────────────

@Composable
private fun RunLegend(shown: List<ShownRun>, onOpenRun: (String) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm), modifier = Modifier.fillMaxWidth()) {
        shown.forEach { s ->
            Column(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(BorderRadius.sm))
                    .background(Colors.backgroundSecondary)
                    .clickable { onOpenRun(s.run.id) }
                    .padding(Spacing.sm)
            ) {
                Box(Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)).background(s.color))
                Spacer(Modifier.height(6.dp))
                Text(s.label, style = AppTextStyles.small.copy(fontWeight = FontWeight.Bold), color = s.color, maxLines = 1)
                Text(s.run.name, style = AppTextStyles.caption, color = Colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(4.dp))
                Text(formatDuration(s.run.durationSec), style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
                Text(
                    "${"%.2f".format(Locale.US, s.run.distanceKm)} km · ${formatPace(s.run.avgPaceSec)}/km",
                    style = AppTextStyles.caption, color = Colors.textMuted, maxLines = 1
                )
                val roles = s.run.roles.filter { it == "fastest" || it == "latest" }
                if (roles.isNotEmpty()) {
                    Spacer(Modifier.height(4.dp))
                    Text(
                        roles.joinToString(" · ") { it.replaceFirstChar { c -> c.uppercase() } },
                        style = AppTextStyles.caption.copy(fontWeight = FontWeight.SemiBold),
                        color = if ("fastest" in roles) Colors.success else Colors.textSecondary
                    )
                }
            }
        }
    }
}

/** Latest vs earliest: the number the runner came here for. */
@Composable
private fun HeadlineDelta(shown: List<ShownRun>) {
    if (shown.size < 2) return
    val first = shown.first().run
    val last = shown.last().run
    val firstLabel = shown.first().label
    // Same distance (within 1%): total time. Otherwise the time at the distance both
    // covered, from the gap line (a 4.77 km run vs a 4.93 km one isn't a fair total).
    // Under 1% either way is "level" (the server's AI prompt uses the same rules).
    val similarDistance = abs(first.distanceKm - last.distanceKm) <= first.distanceKm * 0.01
    val sharedGap = last.gap.lastOrNull()
    data class Delta(val sec: Int, val baseSec: Double, val where: String)
    val delta: Delta? = when {
        similarDistance -> Delta(last.durationSec - first.durationSec, first.durationSec.toDouble(), "than $firstLabel")
        sharedGap != null && sharedGap.d >= 1000 -> {
            val km = sharedGap.d / 1000.0
            Delta(-sharedGap.sec, (first.avgPaceSec ?: 360) * km, "over the same ${"%.1f".format(Locale.US, km)} km")
        }
        else -> null
    }
    val big: String
    val caption: String
    val tone: Int // 1 better, 0 level, -1 worse
    if (delta != null) {
        val level = abs(delta.sec) < delta.baseSec * 0.01
        tone = if (level) 0 else if (delta.sec < 0) 1 else -1
        big = if (level) "Level" else (if (delta.sec < 0) "−" else "+") + formatDuration(abs(delta.sec))
        caption = when (tone) {
            0 -> "within ${abs(delta.sec)} s ${delta.where}"
            1 -> "faster ${delta.where}"
            else -> "slower ${delta.where}"
        }
    } else {
        val a = first.avgPaceSec ?: return
        val b = last.avgPaceSec ?: return
        val diff = b - a
        tone = if (abs(diff) < a * 0.01) 0 else if (diff < 0) 1 else -1
        big = if (tone == 0) "Level" else (if (diff < 0) "−" else "+") + "${abs(diff)} s/km"
        caption = "pace vs $firstLabel (different distances)"
    }
    val color = when (tone) { 1 -> Colors.success; -1 -> Colors.warning; else -> Colors.textPrimary }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(BorderRadius.md))
            .background(Colors.backgroundSecondary)
            .padding(Spacing.md),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f)) {
            Text("${shown.last().label} vs $firstLabel", style = AppTextStyles.caption, color = Colors.textMuted)
            Text(big, style = AppTextStyles.statLarge.copy(fontSize = 34.sp), color = color)
            Text(caption, style = AppTextStyles.small, color = Colors.textSecondary)
        }
        Icon(
            when (tone) { 1 -> Icons.AutoMirrored.Filled.TrendingUp; -1 -> Icons.AutoMirrored.Filled.TrendingDown; else -> Icons.Filled.Remove },
            contentDescription = null,
            tint = color,
            modifier = Modifier.size(40.dp)
        )
    }
}

// ── AI analysis ───────────────────────────────────────────────────────────────────

@Composable
private fun AnalysisCard(state: RunCompareViewModel.AnalysisState, shown: List<ShownRun>, onRetry: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(BorderRadius.md))
            .background(Colors.backgroundSecondary)
            .border(1.dp, Colors.primary.copy(alpha = 0.35f), RoundedCornerShape(BorderRadius.md))
            .padding(Spacing.md)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.AutoAwesome, contentDescription = null, tint = Colors.primary, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text("COACH'S ANALYSIS", style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = Colors.primary)
        }
        Spacer(Modifier.height(Spacing.sm))
        when (state) {
            is RunCompareViewModel.AnalysisState.Idle,
            is RunCompareViewModel.AnalysisState.Loading -> {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(Modifier.size(20.dp), color = Colors.primary, strokeWidth = 2.dp)
                    Spacer(Modifier.width(Spacing.md))
                    Text(
                        "Your coach is comparing pacing, heart rate, terrain, conditions and your training before each run…",
                        style = AppTextStyles.small, color = Colors.textSecondary
                    )
                }
            }
            is RunCompareViewModel.AnalysisState.Failed -> {
                Text(state.message, style = AppTextStyles.small, color = Colors.textSecondary)
                if (state.canRetry) {
                    Spacer(Modifier.height(Spacing.sm))
                    OutlinedButton(onClick = onRetry) { Text("Try again", color = Colors.primary) }
                }
            }
            is RunCompareViewModel.AnalysisState.Ready -> {
                val a = state.analysis
                if (a.headline.isNotBlank()) {
                    Text(a.headline, style = AppTextStyles.h3.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
                    Spacer(Modifier.height(Spacing.sm))
                }
                if (a.summary.isNotBlank()) Text(a.summary, style = AppTextStyles.body, color = Colors.textSecondary)
                a.runVerdicts.forEach { v ->
                    val s = shown.firstOrNull { it.run.id == v.runId } ?: return@forEach
                    Spacer(Modifier.height(Spacing.sm))
                    Row {
                        Box(Modifier.padding(top = 6.dp).size(8.dp).clip(CircleShape).background(s.color))
                        Spacer(Modifier.width(Spacing.sm))
                        Text(v.verdict, style = AppTextStyles.small, color = Colors.textSecondary)
                    }
                }
            }
        }
    }
}

@Composable
private fun KeyMomentsCard(a: RunCompareAnalysis) {
    SectionCard("WHERE THE TIME WENT") {
        a.keyMoments.forEachIndexed { i, m ->
            if (i > 0) HorizontalDivider(color = Colors.border, modifier = Modifier.padding(vertical = Spacing.sm))
            Row {
                Text(
                    "${trimKm(m.fromKm)}–${trimKm(m.toKm)} km",
                    style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
                    color = Colors.primary,
                    modifier = Modifier
                        .clip(RoundedCornerShape(BorderRadius.xs))
                        .background(Colors.primary.copy(alpha = 0.12f))
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                )
                Spacer(Modifier.width(Spacing.sm))
                Column {
                    Text(m.title, style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold), color = Colors.textPrimary)
                    Text(m.detail, style = AppTextStyles.small, color = Colors.textSecondary)
                }
            }
        }
    }
}

@Composable
private fun FactorsCard(a: RunCompareAnalysis) {
    SectionCard("WHY") {
        a.factors.forEachIndexed { i, f ->
            if (i > 0) Spacer(Modifier.height(Spacing.md))
            val tint = when (f.direction) { "helped" -> Colors.success; "hurt" -> Colors.warning; else -> Colors.textMuted }
            Row(verticalAlignment = Alignment.Top) {
                Icon(
                    when (f.direction) {
                        "helped" -> Icons.AutoMirrored.Filled.TrendingUp
                        "hurt" -> Icons.AutoMirrored.Filled.TrendingDown
                        else -> Icons.Filled.Remove
                    },
                    contentDescription = f.direction, tint = tint, modifier = Modifier.size(20.dp)
                )
                Spacer(Modifier.width(Spacing.sm))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(f.name, style = AppTextStyles.body.copy(fontWeight = FontWeight.SemiBold), color = Colors.textPrimary)
                        Spacer(Modifier.width(Spacing.sm))
                        Text(
                            f.impact.uppercase(),
                            style = AppTextStyles.caption.copy(fontSize = 10.sp, fontWeight = FontWeight.Bold),
                            color = tint,
                            modifier = Modifier
                                .border(1.dp, tint.copy(alpha = 0.6f), RoundedCornerShape(BorderRadius.xs))
                                .padding(horizontal = 5.dp, vertical = 1.dp)
                        )
                    }
                    Text(f.detail, style = AppTextStyles.small, color = Colors.textSecondary)
                }
            }
        }
    }
}

@Composable
private fun TakeawaysCard(a: RunCompareAnalysis) {
    SectionCard("TAKEAWAYS") {
        a.takeaways.forEach { t ->
            Row(Modifier.padding(bottom = 6.dp)) {
                Text("•", color = Colors.primary, style = AppTextStyles.body)
                Spacer(Modifier.width(Spacing.sm))
                Text(t, style = AppTextStyles.small, color = Colors.textSecondary)
            }
        }
        if (a.nextSession.isNotBlank()) {
            Spacer(Modifier.height(Spacing.sm))
            Text("NEXT RUN", style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = Colors.accent)
            Text(a.nextSession, style = AppTextStyles.body, color = Colors.textPrimary)
        }
    }
}

@Composable
private fun SectionCard(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(BorderRadius.md))
            .background(Colors.backgroundSecondary)
            .padding(Spacing.md)
    ) {
        Text(title, style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = Colors.textMuted)
        Spacer(Modifier.height(Spacing.sm))
        content()
    }
}

// ── Charts ────────────────────────────────────────────────────────────────────────

/** One overlay chart over distance. Drag/tap to read every run's value at that point. */
@Composable
private fun ChartCard(
    title: String,
    subtitle: String,
    shown: List<ShownRun>,
    maxKm: Double,
    value: (live.airuncoach.airuncoach.network.model.ComparePoint) -> Double?,
    invertY: Boolean,
    format: (Double) -> String,
    note: String? = null
) {
    val lines = shown.map { s -> s to s.run.series.mapNotNull { p -> value(p)?.let { (p.d / 1000.0) to it } } }
        .filter { it.second.size >= 2 }
    if (lines.isEmpty()) return
    // Robust range: ignore the extreme 2% so one GPS spike can't flatten everything.
    val all = lines.flatMap { l -> l.second.map { it.second } }.sorted()
    val lo = all[(all.size * 0.02).toInt().coerceAtMost(all.size - 1)]
    val hi = all[(all.size * 0.98).toInt().coerceAtMost(all.size - 1)]
    val pad = maxOf((hi - lo) * 0.1, 1.0)
    val yMin = lo - pad
    val yMax = hi + pad
    OverlayChart(
        title = title, subtitle = subtitle, maxKm = maxKm, yMin = yMin, yMax = yMax, invertY = invertY,
        lines = lines.map { (s, pts) -> s.color to pts },
        baseline = null,
        readout = { km ->
            lines.map { (s, pts) -> Triple(s.color, s.label, nearest(pts, km)?.let(format) ?: "–") }
        },
        yLabel = format,
        note = note
    )
}

/**
 * The race "worm": one line per run, each its time ahead of (+) or behind (−) a steady par pace
 * at every point, par being the runs' average pace over the distance they all covered. A fast
 * start that fades begins high and sinks; an even run climbs; lines cross where one run overtakes
 * the other, and the gap between two lines is the time between those runs there.
 * Line-for-line with iOS GapChartCard (RunCompareScreen.swift) and web GapChart (RunCompare.tsx).
 */
@Composable
private fun GapChartCard(shown: List<ShownRun>, reference: ShownRun, maxKm: Double) {
    val worm = raceWorm(shown) ?: return
    val (parSecPerKm, lines) = worm
    val values = lines.flatMap { l -> l.second.map { it.second } } + 0.0
    val span = maxOf(values.max() - values.min(), 10.0)
    OverlayChart(
        title = "Time ahead / behind",
        subtitle = "Against an even ${formatPace(parSecPerKm.roundToInt())}/km (the average of these runs). Where the lines cross, one run overtook the other.",
        maxKm = maxKm,
        yMin = values.min() - span * 0.1,
        yMax = values.max() + span * 0.1,
        invertY = false,
        lines = lines.map { (s, pts) -> s.color to pts },
        baseline = 0.0,
        readout = { km ->
            lines.map { (s, pts) ->
                Triple(s.color, s.label, nearest(pts, km)?.let { v ->
                    val sec = v.roundToInt()
                    if (sec >= 0) "${formatDuration(sec)} ahead" else "${formatDuration(-sec)} behind"
                } ?: "–")
            }
        },
        yLabel = { v -> (if (v > 0) "+" else if (v < 0) "−" else "") + formatDuration(abs(v.roundToInt())) }
    )
}

/** Elapsed seconds at [d] metres along a run, interpolated between its resampled points. */
private fun timeAtMetres(series: List<live.airuncoach.airuncoach.network.model.ComparePoint>, d: Double): Double? {
    if (series.isEmpty()) return null
    if (d <= 0) return 0.0
    var prevD = 0.0; var prevT = 0.0
    for (p in series) {
        if (p.d >= d) {
            val span = p.d - prevD
            return if (span <= 0) p.t.toDouble() else prevT + (p.t - prevT) * (d - prevD) / span
        }
        prevD = p.d.toDouble(); prevT = p.t.toDouble()
    }
    return null
}

/** Par pace (s/km) and each run's (km, seconds ahead of par) line, over the distance all covered. */
private fun raceWorm(shown: List<ShownRun>): Pair<Double, List<Pair<ShownRun, List<Pair<Double, Double>>>>>? {
    val runs = shown.filter { it.run.series.size >= 2 }
    if (runs.size < 2) return null
    val sharedM = runs.minOf { r -> r.run.series.maxOf { it.d } }.toDouble()
    if (sharedM < 400) return null
    val ends = runs.map { timeAtMetres(it.run.series, sharedM) ?: return null }
    val parPerM = ends.average() / sharedM
    val lines = runs.map { r ->
        r to (listOf(0.0 to 0.0) + r.run.series.filter { it.d <= sharedM }.map { p ->
            (p.d / 1000.0) to (p.d * parPerM - p.t)
        })
    }
    return parPerM * 1000 to lines
}

@Composable
private fun OverlayChart(
    title: String,
    subtitle: String,
    maxKm: Double,
    yMin: Double,
    yMax: Double,
    invertY: Boolean,
    lines: List<Pair<Color, List<Pair<Double, Double>>>>,
    baseline: Double?,
    readout: (Double) -> List<Triple<Color, String, String>>,
    yLabel: (Double) -> String,
    baselineColor: Color = Colors.textMuted,
    note: String? = null
) {
    var scrubKm by remember { mutableStateOf<Double?>(null) }
    val measurer = rememberTextMeasurer()
    val axisStyle = TextStyle(color = Colors.textMuted, fontSize = 10.sp)

    SectionCard(title.uppercase()) {
        Text(subtitle, style = AppTextStyles.caption, color = Colors.textMuted)
        note?.let { Text(it, style = AppTextStyles.caption, color = Colors.textSecondary) }
        Spacer(Modifier.height(Spacing.sm))
        val values = scrubKm?.let(readout)
        Row(Modifier.fillMaxWidth().height(22.dp), verticalAlignment = Alignment.CenterVertically) {
            if (values != null && scrubKm != null) {
                Text("${"%.1f".format(Locale.US, scrubKm)} km", style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
                values.forEach { (c, _, v) ->
                    Spacer(Modifier.width(Spacing.sm))
                    Box(Modifier.size(8.dp).clip(CircleShape).background(c))
                    Spacer(Modifier.width(3.dp))
                    Text(v, style = AppTextStyles.caption, color = Colors.textSecondary, maxLines = 1)
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        Canvas(
            modifier = Modifier
                .fillMaxWidth()
                .height(180.dp)
                .pointerInput(maxKm) {
                    val left = 44.dp.toPx()
                    fun kmAt(x: Float) = ((x - left) / (size.width - left)).coerceIn(0f, 1f) * maxKm
                    detectTapGestures { scrubKm = kmAt(it.x) }
                }
                .pointerInput(maxKm) {
                    val left = 44.dp.toPx()
                    fun kmAt(x: Float) = ((x - left) / (size.width - left)).coerceIn(0f, 1f) * maxKm
                    // Horizontal only, so a vertical swipe over the chart still scrolls the page.
                    detectHorizontalDragGestures(
                        onDragStart = { scrubKm = kmAt(it.x) },
                        onHorizontalDrag = { change, _ -> scrubKm = kmAt(change.position.x) }
                    )
                }
        ) {
            val left = 44.dp.toPx()
            val bottom = size.height - 18.dp.toPx()
            val w = size.width - left
            val range = (yMax - yMin).takeIf { it > 0 } ?: 1.0
            fun x(km: Double) = left + (km / maxKm).toFloat() * w
            fun y(v: Double): Float {
                val f = ((v - yMin) / range).toFloat()
                return if (invertY) f * bottom else bottom - f * bottom
            }
            // grid + y labels on round values (e.g. every 30 s/km, 10 bpm)
            val tick = niceStep(range / 3)
            var v = ceil(yMin / tick) * tick
            while (v <= yMax + 1e-9) {
                val yy = y(v)
                drawLine(Colors.border, Offset(left, yy), Offset(size.width, yy), 1f)
                val t = measurer.measure(yLabel(v), axisStyle)
                drawText(t, topLeft = Offset(0f, (yy - t.size.height / 2f).coerceIn(0f, bottom - t.size.height)))
                v += tick
            }
            // x labels
            val step = when { maxKm <= 6 -> 1.0; maxKm <= 15 -> 2.0; maxKm <= 30 -> 5.0; else -> 10.0 }
            var k = 0.0
            while (k <= maxKm + 1e-6) {
                val t = measurer.measure("${k.roundToInt()}", axisStyle)
                drawText(t, topLeft = Offset((x(k) - t.size.width / 2f).coerceIn(left, size.width - t.size.width), bottom + 4.dp.toPx()))
                k += step
            }
            baseline?.let { b ->
                drawLine(baselineColor, Offset(left, y(b)), Offset(size.width, y(b)), 1.5f,
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(8f, 6f)))
            }
            lines.forEach { (color, pts) ->
                val path = Path()
                var started = false
                var prevKm = -1.0
                pts.forEach { (km, v) ->
                    val px = x(km)
                    val py = y(v.coerceIn(yMin, yMax))
                    // Break the line across gaps in the data (pauses, no HR).
                    if (!started || km - prevKm > 0.6) path.moveTo(px, py) else path.lineTo(px, py)
                    started = true
                    prevKm = km
                }
                drawPath(path, color, style = Stroke(width = 2.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
            scrubKm?.let { km ->
                val sx = x(km)
                drawLine(Colors.textPrimary.copy(alpha = 0.6f), Offset(sx, 0f), Offset(sx, bottom), 1.5f)
                lines.forEach { (color, pts) ->
                    nearest(pts, km)?.let { v -> drawCircle(color, 4.dp.toPx(), Offset(sx, y(v.coerceIn(yMin, yMax)))) }
                }
            }
        }
    }
}

/** A round step near `raw` from 1/2/5/10/15/30/60… (seconds and bpm both read well). */
private fun niceStep(raw: Double): Double {
    val steps = doubleArrayOf(1.0, 2.0, 5.0, 10.0, 15.0, 20.0, 30.0, 60.0, 120.0, 300.0, 600.0, 1200.0)
    return steps.firstOrNull { it >= raw } ?: (floor(raw / 600.0) + 1) * 600.0
}

private fun nearest(pts: List<Pair<Double, Double>>, km: Double): Double? {
    if (pts.isEmpty()) return null
    val best = pts.minByOrNull { abs(it.first - km) } ?: return null
    return if (abs(best.first - km) <= 0.3) best.second else null
}

// ── Tables ────────────────────────────────────────────────────────────────────────

private data class MetricRow(val label: String, val values: List<String>, val best: Int? = null)

@Composable
private fun MetricsTable(shown: List<ShownRun>) {
    fun <T : Comparable<T>> bestOf(vals: List<T?>, lowerIsBetter: Boolean): Int? {
        val present = vals.withIndex().filter { it.value != null }
        if (present.size < 2) return null
        val pick = if (lowerIsBetter) present.minByOrNull { it.value!! } else present.maxByOrNull { it.value!! }
        return if (present.all { it.value == pick?.value }) null else pick?.index
    }
    val runs = shown.map { it.run }
    val rows = buildList {
        add(MetricRow("Time", runs.map { formatDuration(it.durationSec) }))
        add(MetricRow("Avg pace", runs.map { formatPace(it.avgPaceSec) + "/km" }, bestOf(runs.map { it.avgPaceSec }, true)))
        add(MetricRow("1st half", runs.map { formatPace(it.factors.firstHalfPaceSec) }, bestOf(runs.map { it.factors.firstHalfPaceSec }, true)))
        add(MetricRow("2nd half", runs.map { formatPace(it.factors.secondHalfPaceSec) }, bestOf(runs.map { it.factors.secondHalfPaceSec }, true)))
        if (runs.any { it.avgHr != null }) {
            add(MetricRow("Avg HR", runs.map { it.avgHr?.let { h -> "$h" } ?: "–" }))
            add(MetricRow("Metres / beat", runs.map { it.factors.metresPerBeat?.let { m -> "%.2f".format(Locale.US, m) } ?: "–" },
                bestOf(runs.map { it.factors.metresPerBeat }, false)))
            add(MetricRow("HR drift", runs.map { it.factors.hrDriftPct?.let { d -> "%.1f%%".format(Locale.US, d) } ?: "–" },
                bestOf(runs.map { it.factors.hrDriftPct?.let { d -> abs(d) } }, true)))
        }
        if (runs.any { it.avgCadence != null }) add(MetricRow("Cadence", runs.map { it.avgCadence?.let { c -> "$c spm" } ?: "–" }))
        add(MetricRow("Climb", runs.map { it.factors.climbM?.let { c -> "$c m" } ?: "–" }))
        if (runs.any { it.factors.stoppedSec >= 20 }) add(MetricRow("Stopped", runs.map { formatDuration(it.factors.stoppedSec) }))
        if (runs.any { it.weather?.temperature != null }) add(MetricRow("Temp", runs.map { it.weather?.temperature?.let { t -> "${t.roundToInt()}°C" } ?: "–" }))
        if (runs.any { it.weather?.windSpeed != null }) add(MetricRow("Wind", runs.map { it.weather?.windSpeed?.let { w -> "${w.roundToInt()} km/h" } ?: "–" }))
        if (runs.any { it.training != null }) {
            add(MetricRow("Prev 7 days", runs.map { it.training?.let { t -> "${t.runs7d} runs · ${"%.0f".format(Locale.US, t.km7d)} km" } ?: "–" }))
            add(MetricRow("Prev 28 days", runs.map { it.training?.let { t -> "${t.runs28d} runs · ${"%.0f".format(Locale.US, t.km28d)} km" } ?: "–" }))
            add(MetricRow("Rest before", runs.map { it.training?.daysSinceLastRun?.let { d -> if (d < 1) "<1 day" else "${d.roundToInt()} d" } ?: "–" }))
        }
        if (runs.any { it.wellness?.sleepHours != null }) add(MetricRow("Sleep", runs.map { it.wellness?.sleepHours?.let { s -> "%.1f h".format(Locale.US, s) } ?: "–" }))
    }
    SectionCard("SIDE BY SIDE") {
        Row(Modifier.fillMaxWidth().padding(bottom = 6.dp)) {
            Spacer(Modifier.weight(1.2f))
            shown.forEach { s ->
                Text(s.label, style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = s.color,
                    modifier = Modifier.weight(1f), maxLines = 1)
            }
        }
        rows.forEach { r ->
            HorizontalDivider(color = Colors.border)
            Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(r.label, style = AppTextStyles.caption, color = Colors.textMuted, modifier = Modifier.weight(1.2f))
                r.values.forEachIndexed { i, v ->
                    Text(
                        v,
                        style = AppTextStyles.small.copy(fontWeight = if (r.best == i) FontWeight.Bold else FontWeight.Normal),
                        color = if (r.best == i) Colors.success else Colors.textPrimary,
                        modifier = Modifier.weight(1f), maxLines = 1
                    )
                }
            }
        }
    }
}

@Composable
private fun SplitsTable(shown: List<ShownRun>) {
    val maxKm = shown.maxOf { it.run.splits.size }
    SectionCard("KM SPLITS") {
        Row(Modifier.fillMaxWidth().padding(bottom = 6.dp)) {
            Text("KM", style = AppTextStyles.caption, color = Colors.textMuted, modifier = Modifier.weight(0.5f))
            shown.forEach { s ->
                Text(s.label, style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = s.color, modifier = Modifier.weight(1f), maxLines = 1)
            }
        }
        for (i in 0 until maxKm) {
            val splits = shown.map { it.run.splits.getOrNull(i) }
            val full = splits.filterNotNull().filter { it.distanceM >= 950 }
            val fastest = if (full.size >= 2) full.minOf { it.paceSec } else null
            HorizontalDivider(color = Colors.border)
            Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                val partial = splits.filterNotNull().firstOrNull()?.let { it.distanceM < 950 } == true
                Text(if (partial) "${i + 1}*" else "${i + 1}", style = AppTextStyles.small, color = Colors.textMuted, modifier = Modifier.weight(0.5f))
                splits.forEach { sp ->
                    Column(Modifier.weight(1f)) {
                        if (sp == null) {
                            Text("–", style = AppTextStyles.small, color = Colors.textMuted)
                        } else {
                            val isBest = fastest != null && sp.paceSec == fastest && sp.distanceM >= 950
                            Text(
                                formatPace(sp.paceSec),
                                style = AppTextStyles.small.copy(fontWeight = if (isBest) FontWeight.Bold else FontWeight.Normal),
                                color = if (isBest) Colors.success else Colors.textPrimary
                            )
                            val extra = listOfNotNull(sp.hr?.let { "$it bpm" }, sp.climbM?.takeIf { it >= 3 }?.let { "+$it m" }).joinToString(" · ")
                            if (extra.isNotEmpty()) Text(extra, style = AppTextStyles.caption.copy(fontSize = 10.sp), color = Colors.textMuted)
                        }
                    }
                }
            }
        }
        if (shown.any { r -> r.run.splits.any { it.distanceM < 950 } }) {
            Spacer(Modifier.height(4.dp))
            Text("* part km, shown as pace", style = AppTextStyles.caption.copy(fontSize = 10.sp), color = Colors.textMuted)
        }
    }
}

// ── Formatting ────────────────────────────────────────────────────────────────────

private fun formatPace(sec: Int?): String {
    if (sec == null || sec <= 0) return "–"
    var m = sec / 60
    var s = sec % 60
    if (s == 60) { m += 1; s = 0 }
    return "%d:%02d".format(m, s)
}

private fun formatDuration(sec: Int): String {
    val h = sec / 3600
    val m = (sec % 3600) / 60
    val s = sec % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
}

private fun trimKm(km: Double): String =
    if (abs(km - km.roundToInt()) < 0.05) "${km.roundToInt()}" else "%.1f".format(Locale.US, km)

/** "Sat 14 Dec" from the run's local date, else its UTC timestamp in the phone's zone. */
private fun shortDate(run: CompareRun): String {
    val fmt = DateTimeFormatter.ofPattern("EEE d MMM", Locale.getDefault())
    runCatching {
        run.date?.let { return OffsetDateTime.parse(it).atZoneSameInstant(ZoneId.systemDefault()).format(fmt) }
    }
    runCatching {
        run.localDate?.let { return java.time.LocalDate.parse(it).format(fmt) }
    }
    return run.name
}

private fun shortTime(run: CompareRun): String = runCatching {
    run.date?.let { OffsetDateTime.parse(it).atZoneSameInstant(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("HH:mm")) }
}.getOrNull() ?: run.localTime?.take(5) ?: ""
