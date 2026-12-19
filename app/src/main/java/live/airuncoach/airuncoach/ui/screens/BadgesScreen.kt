package live.airuncoach.airuncoach.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import live.airuncoach.airuncoach.network.model.BadgeCabinetResponse
import live.airuncoach.airuncoach.network.model.BadgeView
import live.airuncoach.airuncoach.ui.components.BadgeDetailSheet
import live.airuncoach.airuncoach.ui.components.BadgeMedal
import live.airuncoach.airuncoach.ui.components.NextUpCard
import live.airuncoach.airuncoach.ui.components.tierStyle
import live.airuncoach.airuncoach.ui.theme.AppTextStyles
import live.airuncoach.airuncoach.ui.theme.Colors
import live.airuncoach.airuncoach.viewmodel.BadgesViewModel

/**
 * Trophy cabinet: every badge, earned or locked, by category, with progress and how rare each
 * one is among runners. iOS: BadgesScreen.swift.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BadgesScreen(
    onNavigateBack: () -> Unit,
    onOpenRun: (String) -> Unit,
    /** Opens the share editor on the badge showcase cards. */
    onShare: () -> Unit = {},
    viewModel: BadgesViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsState()
    val newIds by viewModel.newIds.collectAsState()
    var selected by remember { mutableStateOf<BadgeView?>(null) }

    Scaffold(
        containerColor = Colors.backgroundRoot,
        // MainScreen's Scaffold already pads for the system bars (see ProfileScreen).
        contentWindowInsets = androidx.compose.foundation.layout.WindowInsets(0),
        topBar = {
            TopAppBar(
                title = { Text("Badges & Awards", style = AppTextStyles.h3.copy(fontWeight = FontWeight.ExtraBold), color = Colors.textPrimary) },
                navigationIcon = {
                    IconButton(onClick = onNavigateBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Colors.textPrimary)
                    }
                },
                actions = {
                    IconButton(onClick = onShare) {
                        Icon(Icons.Filled.Share, contentDescription = "Share your badges", tint = Colors.primary)
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Colors.backgroundRoot),
                windowInsets = androidx.compose.foundation.layout.WindowInsets(0)
            )
        }
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            when (val s = state) {
                is BadgesViewModel.State.Loading -> CircularProgressIndicator(color = Colors.primary, modifier = Modifier.align(Alignment.Center))
                is BadgesViewModel.State.Failed -> Column(
                    Modifier.align(Alignment.Center).padding(32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Text(s.message, style = AppTextStyles.body, color = Colors.textSecondary, textAlign = TextAlign.Center)
                    Button(onClick = { viewModel.load() }, colors = ButtonDefaults.buttonColors(containerColor = Colors.primary, contentColor = Colors.buttonText)) { Text("Try again") }
                }
                is BadgesViewModel.State.Ready -> Cabinet(s.data, newIds, onTap = { selected = it })
            }
        }
    }

    selected?.let { b ->
        BadgeDetailSheet(
            badge = b,
            onDismiss = { selected = null },
            onViewRun = { runId -> selected = null; onOpenRun(runId) }
        )
    }
}

private enum class Filter(val label: String) { ALL("All"), EARNED("Earned"), LOCKED("To earn") }

@Composable
private fun Cabinet(data: BadgeCabinetResponse, newIds: Set<String>, onTap: (BadgeView) -> Unit) {
    var filter by rememberSaveable { mutableStateOf(Filter.ALL) }
    val badges = data.badges.map { if (it.id in newIds && it.earned) it.copy(isNew = true) else it }
    val shown = when (filter) {
        Filter.ALL -> badges
        Filter.EARNED -> badges.filter { it.earned }
        Filter.LOCKED -> badges.filter { !it.earned }
    }
    val byCategory = data.categories.mapNotNull { c ->
        val list = shown.filter { it.category == c.id }
            // earned first (newest tier last), then closest to earning
            .sortedWith(compareByDescending<BadgeView> { it.earned }.thenByDescending { it.progress })
        if (list.isEmpty()) null else Triple(c.label, list, badges.filter { it.category == c.id })
    }

    LazyColumn(
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        item { CabinetHero(data) }

        val recent = data.recent.map { r -> badges.firstOrNull { it.id == r.id } ?: r }
        if (recent.isNotEmpty()) {
            item {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Recently earned", style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold), color = Colors.textPrimary)
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        recent.forEach { b -> MedalTile(b, onTap, width = 92) }
                    }
                }
            }
        }

        if (data.nextUp.isNotEmpty()) {
            item { NextUpCard(data.nextUp, onBadgeTap = onTap) }
        }

        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Filter.entries.forEach { f ->
                    FilterChip(
                        selected = filter == f,
                        onClick = { filter = f },
                        label = { Text(f.label) },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = Colors.primary.copy(alpha = 0.18f),
                            selectedLabelColor = Colors.primary,
                            labelColor = Colors.textSecondary,
                            containerColor = Colors.backgroundSecondary,
                        ),
                        border = FilterChipDefaults.filterChipBorder(
                            enabled = true, selected = filter == f,
                            borderColor = Colors.border, selectedBorderColor = Colors.primary
                        )
                    )
                }
            }
        }

        items(byCategory, key = { it.first }) { (label, list, all) ->
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(label, style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold), color = Colors.textPrimary, modifier = Modifier.weight(1f))
                    Text("${all.count { it.earned }} / ${all.size}", style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = Colors.textMuted)
                }
                list.chunked(3).forEach { row ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        row.forEach { b -> Box(Modifier.weight(1f), contentAlignment = Alignment.TopCenter) { MedalTile(b, onTap, width = 104) } }
                        repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
                    }
                }
            }
        }
    }
}

@Composable
private fun CabinetHero(data: BadgeCabinetResponse) {
    val s = data.summary
    val frac = if (s.total > 0) s.earned.toFloat() / s.total else 0f
    val topTier = data.badges.filter { it.earned }.maxByOrNull { it.points }?.tier ?: "bronze"
    val accent = tierStyle(topTier).accent
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(20.dp),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f)),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            Modifier
                .background(Brush.horizontalGradient(listOf(accent.copy(alpha = 0.14f), Colors.backgroundSecondary)))
                .padding(18.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(Modifier.size(104.dp), contentAlignment = Alignment.Center) {
                Canvas(Modifier.size(104.dp)) {
                    val stroke = 10.dp.toPx()
                    val inset = stroke / 2
                    drawArc(Colors.backgroundTertiary, -90f, 360f, false, topLeft = Offset(inset, inset), size = Size(size.width - stroke, size.height - stroke), style = Stroke(stroke))
                    drawArc(
                        Brush.sweepGradient(listOf(Colors.primary, accent, Colors.primary)), -90f, 360f * frac, false,
                        topLeft = Offset(inset, inset), size = Size(size.width - stroke, size.height - stroke), style = Stroke(stroke, cap = StrokeCap.Round)
                    )
                }
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("${s.earned}", style = AppTextStyles.h1.copy(fontWeight = FontWeight.ExtraBold), color = Colors.textPrimary)
                    Text("of ${s.total}", style = AppTextStyles.caption, color = Colors.textMuted)
                }
            }
            Spacer(Modifier.width(18.dp))
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("${"%,d".format(s.points)} points", style = AppTextStyles.h3.copy(fontWeight = FontWeight.ExtraBold), color = accent)
                Text(
                    when {
                        s.earned == 0 -> "Your first badge is one run away."
                        s.newCount > 0 -> "${s.newCount} new since you last looked"
                        else -> "${s.total - s.earned} still to earn"
                    },
                    style = AppTextStyles.body, color = Colors.textSecondary
                )
                TierCounts(data.badges)
            }
        }
    }
}

@Composable
private fun TierCounts(badges: List<BadgeView>) {
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        listOf("bronze", "silver", "gold", "platinum", "legendary").forEach { t ->
            val n = badges.count { it.earned && it.tier == t }
            if (n > 0) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(10.dp).clip(RoundedCornerShape(50)).background(tierStyle(t).accent))
                    Spacer(Modifier.width(4.dp))
                    Text("$n", style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = Colors.textSecondary)
                }
            }
        }
    }
}

@Composable
private fun MedalTile(b: BadgeView, onTap: (BadgeView) -> Unit, width: Int) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
            .width(width.dp)
            .clip(RoundedCornerShape(12.dp))
            .clickable { onTap(b) }
            .padding(vertical = 6.dp)
    ) {
        BadgeMedal(icon = b.icon, tier = b.tier, earned = b.earned, progress = b.progress.toFloat(), isNew = b.isNew, size = 76.dp)
        Spacer(Modifier.height(6.dp))
        Text(
            b.name, style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
            color = if (b.earned) Colors.textPrimary else Colors.textSecondary,
            textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis
        )
        if (!b.earned && b.progress > 0 && !b.secret) {
            Text("${(b.progress * 100).toInt()}%", style = AppTextStyles.caption, color = Colors.primary)
        } else if (b.earned) {
            Text(tierStyle(b.tier).label, style = AppTextStyles.caption, color = tierStyle(b.tier).accent)
        }
    }
}
