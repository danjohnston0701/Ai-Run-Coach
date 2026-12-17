package live.airuncoach.airuncoach.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.IosShare
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import live.airuncoach.airuncoach.network.model.ShareTemplate
import live.airuncoach.airuncoach.network.model.YearInReview
import live.airuncoach.airuncoach.network.model.YearInReviewResponse
import live.airuncoach.airuncoach.ui.components.BadgeMedal
import live.airuncoach.airuncoach.ui.theme.AppTextStyles
import live.airuncoach.airuncoach.ui.theme.Colors
import live.airuncoach.airuncoach.ui.theme.Spacing
import live.airuncoach.airuncoach.viewmodel.YearInReviewViewModel
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToInt

/**
 * My Data → Your year: the runner's calendar year (server/year-in-review.ts), any year they have
 * activities in, and the four year share cards, which open the share editor with no run behind
 * them. The Run Summary's share editor offers the same cards in December and January only.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun YearInReviewScreen(
    onNavigateBack: () -> Unit,
    /** Opens the share editor on [templateId] (null = the first year card) for [year]. */
    onShare: (year: Int, templateId: String?) -> Unit,
    viewModel: YearInReviewViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsState()

    Scaffold(
        containerColor = Colors.backgroundRoot,
        contentWindowInsets = WindowInsets(0),
        topBar = {
            TopAppBar(
                title = { Text("Your Year", style = AppTextStyles.h2, color = Colors.textPrimary) },
                navigationIcon = {
                    IconButton(onClick = onNavigateBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Colors.textPrimary)
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Colors.backgroundRoot),
                windowInsets = WindowInsets(0),
            )
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            when (val s = state) {
                is YearInReviewViewModel.State.Loading ->
                    CircularProgressIndicator(color = Colors.primary, modifier = Modifier.align(Alignment.Center))
                is YearInReviewViewModel.State.Failed ->
                    Column(Modifier.align(Alignment.Center).padding(Spacing.xl), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(s.message, color = Colors.textSecondary, style = AppTextStyles.body, textAlign = TextAlign.Center)
                        Spacer(Modifier.height(Spacing.md))
                        Button(onClick = { viewModel.load(null) }, colors = ButtonDefaults.buttonColors(containerColor = Colors.primary)) {
                            Text("Try again", color = Colors.buttonText)
                        }
                    }
                is YearInReviewViewModel.State.Ready ->
                    YearContent(s.data, onPickYear = { viewModel.load(it) }, onShare = onShare)
            }
        }
    }
}

@Composable
private fun YearContent(data: YearInReviewResponse, onPickYear: (Int) -> Unit, onShare: (Int, String?) -> Unit) {
    val y = data.review
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(Spacing.md),
        verticalArrangement = Arrangement.spacedBy(Spacing.lg),
    ) {
        if (data.years.size > 1) item {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                items(data.years) { yr ->
                    FilterChip(
                        selected = yr == data.year,
                        onClick = { if (yr != data.year) onPickYear(yr) },
                        label = { Text("$yr") },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = Colors.primary,
                            selectedLabelColor = Colors.buttonText,
                            containerColor = Colors.backgroundSecondary,
                            labelColor = Colors.textSecondary,
                        ),
                    )
                }
            }
        }

        item { YearHero(y) }

        if (y.activities == 0) {
            item {
                Text(
                    if (y.inProgress) "Nothing logged in ${y.year} yet. Your year fills in with every run and walk you record."
                    else "No runs or walks logged in ${y.year}.",
                    style = AppTextStyles.body, color = Colors.textSecondary,
                )
            }
            return@LazyColumn
        }

        item { ShareYearCard(data.templates, onShare = { onShare(data.year, it) }) }
        item { YearSection("Kilometres by month") { MonthBars(y.monthKm) } }
        item { YearSection("Highlights") { Highlights(y) } }
        item { YearSection("Habits") { Habits(y) } }
        if (y.badges.isNotEmpty()) item { YearSection("Badges earned · ${y.badges.size} · ${y.badgePoints} pts") { BadgeRow(y) } }
        item { Spacer(Modifier.height(Spacing.xl)) }
    }
}

@Composable
private fun YearHero(y: YearInReview) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(Colors.backgroundSecondary)
            .padding(Spacing.lg),
    ) {
        Text(
            if (y.inProgress) "${y.year} SO FAR" else "${y.year}",
            style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold, letterSpacing = 1.5.sp),
            color = Colors.primary,
        )
        Spacer(Modifier.height(Spacing.xs))
        Row(verticalAlignment = Alignment.Bottom) {
            Text(formatKm(y.km), style = AppTextStyles.statLarge, color = Colors.textPrimary)
            Spacer(Modifier.width(Spacing.xs))
            Text("km", style = AppTextStyles.h3, color = Colors.textSecondary, modifier = Modifier.padding(bottom = 6.dp))
        }
        Spacer(Modifier.height(Spacing.md))
        Row(Modifier.fillMaxWidth()) {
            HeroStat(activityLabel(y), "${y.activities}", Modifier.weight(1f))
            HeroStat("Hours", formatHours(y.seconds), Modifier.weight(1f))
            HeroStat("Climbed", "${y.climbM.roundToInt()} m", Modifier.weight(1f))
        }
    }
}

private fun activityLabel(y: YearInReview) = when {
    y.walks == 0 -> if (y.runs == 1) "Run" else "Runs"
    y.runs == 0 -> if (y.walks == 1) "Walk" else "Walks"
    else -> "Sessions"
}

@Composable
private fun HeroStat(label: String, value: String, modifier: Modifier) {
    Column(modifier) {
        Text(value, style = AppTextStyles.h3, color = Colors.textPrimary, fontWeight = FontWeight.Bold)
        Text(label, style = AppTextStyles.caption, color = Colors.textMuted)
    }
}

@Composable
private fun ShareYearCard(templates: List<ShareTemplate>, onShare: (String?) -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .border(1.dp, Colors.primary.copy(alpha = 0.4f), RoundedCornerShape(16.dp))
            .background(Colors.primary.copy(alpha = 0.08f))
            .padding(Spacing.md),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Default.IosShare, contentDescription = null, tint = Colors.primary, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(Spacing.sm))
            Text("Share your year", style = AppTextStyles.h4, color = Colors.textPrimary, fontWeight = FontWeight.Bold)
        }
        Spacer(Modifier.height(Spacing.xs))
        Text("Make an image for Instagram, Facebook or anywhere else.", style = AppTextStyles.small, color = Colors.textSecondary)
        Spacer(Modifier.height(Spacing.sm))
        templates.forEach { t ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .clickable { onShare(t.id) }
                    .padding(vertical = Spacing.sm),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Default.CalendarMonth, contentDescription = null, tint = Colors.textSecondary, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(Spacing.sm))
                Column(Modifier.weight(1f)) {
                    Text(t.name, style = AppTextStyles.body, color = Colors.textPrimary, fontWeight = FontWeight.SemiBold)
                    Text(t.description, style = AppTextStyles.caption, color = Colors.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = Colors.textMuted)
            }
        }
        Spacer(Modifier.height(Spacing.sm))
        Button(
            onClick = { onShare(null) },
            modifier = Modifier.fillMaxWidth(),
            colors = ButtonDefaults.buttonColors(containerColor = Colors.primary),
        ) {
            Text("Create share image", color = Colors.buttonText, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun YearSection(title: String, content: @Composable () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Colors.backgroundSecondary)
            .padding(Spacing.md),
    ) {
        Text(title, style = AppTextStyles.h4, color = Colors.textPrimary, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(Spacing.md))
        content()
    }
}

private val MONTH_LETTERS = listOf("J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D")

@Composable
private fun MonthBars(monthKm: List<Double>) {
    val max = (monthKm.maxOrNull() ?: 0.0).coerceAtLeast(1.0)
    val best = monthKm.indices.maxByOrNull { monthKm[it] }
    Row(Modifier.fillMaxWidth().height(130.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        MONTH_LETTERS.forEachIndexed { i, letter ->
            val km = monthKm.getOrNull(i) ?: 0.0
            Column(Modifier.weight(1f).fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.BottomCenter) {
                    if (km > 0) Box(
                        Modifier
                            .fillMaxWidth()
                            .fillMaxHeight((km / max).toFloat().coerceIn(0.03f, 1f))
                            .clip(RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp))
                            .background(if (i == best) Colors.primary else Colors.primary.copy(alpha = 0.45f)),
                    )
                }
                Spacer(Modifier.height(4.dp))
                Text(letter, style = AppTextStyles.caption, color = Colors.textMuted)
            }
        }
    }
    if (best != null && monthKm[best] > 0) {
        Spacer(Modifier.height(Spacing.sm))
        val name = java.time.Month.of(best + 1).getDisplayName(java.time.format.TextStyle.FULL, Locale.ENGLISH)
        Text("Biggest month: $name, ${formatKm(monthKm[best])} km", style = AppTextStyles.small, color = Colors.textSecondary)
    }
}

@Composable
private fun Highlights(y: YearInReview) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
        y.longest?.let { StatLine("Longest", "${formatKm(it.km)} km", listOfNotNull(it.name, formatDate(it.date)).joinToString(" · ")) }
        y.bests.forEach { StatLine("Fastest ${it.label}", formatDuration(it.seconds), formatDate(it.date)) }
        y.biggestClimb?.let { StatLine("Biggest climb", "${it.m.roundToInt()} m", listOfNotNull(it.name, formatDate(it.date)).joinToString(" · ")) }
        if (y.bestWeekKm > 0) StatLine("Biggest week", "${formatKm(y.bestWeekKm)} km", null)
        if (y.bestWeekStreak > 1) StatLine("Week streak", "${y.bestWeekStreak} weeks", "Weeks in a row with a session")
    }
}

private val WEEKDAYS = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")

@Composable
private fun Habits(y: YearInReview) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
        if (y.weeksSoFar > 0) StatLine("Active weeks", "${y.activeWeeks} of ${y.weeksSoFar}", null)
        val favDay = y.weekdayCount.indices.maxByOrNull { y.weekdayCount[it] }
        if (favDay != null && y.weekdayCount[favDay] > 0) StatLine("Favourite day", WEEKDAYS[favDay], "${y.weekdayCount[favDay]} sessions")
        val tod = y.timeOfDay.maxByOrNull { it.count }
        if (tod != null && tod.count > 0) StatLine("Time of day", tod.label, "${tod.count} sessions")
        y.favouriteRoute?.let { StatLine("Go-to route", it.name, "${it.count} times") }
        if (y.planSessions > 0) StatLine("Plan sessions", "${y.planSessions}", null)
        if (y.walks > 0 && y.runs > 0) StatLine("Runs · walks", "${y.runs} · ${y.walks}", null)
    }
}

@Composable
private fun StatLine(label: String, value: String, detail: String?) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(label, style = AppTextStyles.small, color = Colors.textSecondary)
            if (!detail.isNullOrBlank()) Text(detail, style = AppTextStyles.caption, color = Colors.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.width(Spacing.sm))
        Text(value, style = AppTextStyles.body, color = Colors.textPrimary, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun BadgeRow(y: YearInReview) {
    LazyRow(horizontalArrangement = Arrangement.spacedBy(Spacing.md)) {
        items(y.badges.sortedByDescending { it.points }) { b ->
            Column(Modifier.width(76.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                BadgeMedal(icon = b.icon, tier = b.tier, earned = true, size = 60.dp)
                Spacer(Modifier.height(4.dp))
                Text(b.name, style = AppTextStyles.caption, color = Colors.textSecondary, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/**
 * The My Data entry point: this year's headline numbers and a way into Your year. Hidden until
 * the year has an activity.
 */
@Composable
fun YearInReviewCard(
    onOpen: () -> Unit,
    bottomSpacing: androidx.compose.ui.unit.Dp = 0.dp,
    viewModel: YearInReviewViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsState()
    val y = (state as? YearInReviewViewModel.State.Ready)?.data?.review ?: return
    if (y.activities == 0) return
    Column {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Colors.backgroundSecondary)
            .border(1.dp, Colors.primary.copy(alpha = 0.35f), RoundedCornerShape(16.dp))
            .clickable(onClick = onOpen)
            .padding(Spacing.md),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(44.dp).clip(RoundedCornerShape(12.dp)).background(Colors.primary.copy(alpha = 0.15f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Default.CalendarMonth, contentDescription = null, tint = Colors.primary)
        }
        Spacer(Modifier.width(Spacing.md))
        Column(Modifier.weight(1f)) {
            Text(
                if (y.inProgress) "Your ${y.year} so far" else "Your ${y.year} in running",
                style = AppTextStyles.h4, color = Colors.textPrimary, fontWeight = FontWeight.Bold,
            )
            Text(
                "${formatKm(y.km)} km · ${y.activities} ${activityLabel(y).lowercase()} · ${formatHours(y.seconds)} h",
                style = AppTextStyles.small, color = Colors.textSecondary,
            )
            Text("View your year and share it", style = AppTextStyles.caption, color = Colors.primary)
        }
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = Colors.textMuted)
    }
    Spacer(Modifier.height(bottomSpacing))
    }
}

private fun formatKm(km: Double): String =
    if (km >= 100) String.format(Locale.US, "%,d", km.roundToInt()) else String.format(Locale.US, "%.1f", km)

private fun formatHours(seconds: Double): String {
    val h = seconds / 3600.0
    return if (h >= 10) "${h.roundToInt()}" else String.format(Locale.US, "%.1f", h)
}

private fun formatDuration(seconds: Double): String {
    val t = seconds.roundToInt()
    val h = t / 3600; val m = (t % 3600) / 60; val s = t % 60
    return if (h > 0) String.format(Locale.US, "%d:%02d:%02d", h, m, s) else String.format(Locale.US, "%d:%02d", m, s)
}

private fun formatDate(ymd: String): String? = try {
    LocalDate.parse(ymd.take(10)).format(DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH))
} catch (_: Exception) { null }
