package live.airuncoach.airuncoach.ui.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.EmojiEvents
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import live.airuncoach.airuncoach.network.model.BadgeSummary
import live.airuncoach.airuncoach.network.model.BadgeView
import live.airuncoach.airuncoach.network.model.RunPersonalBest
import live.airuncoach.airuncoach.ui.theme.AppTextStyles
import live.airuncoach.airuncoach.ui.theme.Colors
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlin.random.Random

/**
 * Badge UI shared by the Run Summary's Badges tab and the trophy cabinet (BadgesScreen).
 * iOS mirrors these in BadgeViews.swift; change both together.
 */

// ── Wording ──────────────────────────────────────────────────────────────────

fun rarityLine(b: BadgeView): String {
    val p = b.rarityPercent
    return when {
        p <= 0.0 -> if (b.earned) "You're the first runner to earn this" else "No runner has earned this yet"
        p < 1.0 -> "Held by under 1% of runners"
        p <= 10.0 -> "Only ${p.toInt().coerceAtLeast(1)}% of runners have this"
        else -> "Held by ${p.toInt()}% of runners"
    }
}

fun earnedDateText(iso: String?): String? {
    if (iso.isNullOrBlank()) return null
    return try {
        val d = OffsetDateTime.parse(iso).atZoneSameInstant(ZoneId.systemDefault())
        d.format(DateTimeFormatter.ofPattern("d MMM yyyy", Locale.getDefault()))
    } catch (e: Exception) { null }
}

// ── Run Summary: what this run earned ────────────────────────────────────────

@Composable
fun RunEarnedBadgesCard(earned: List<BadgeView>, onBadgeTap: (BadgeView) -> Unit) {
    if (earned.isEmpty()) return
    val points = earned.sumOf { it.points }
    val best = earned.maxByOrNull { it.points }!!
    val style = tierStyle(best.tier)
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(20.dp),
        border = BorderStroke(1.5.dp, style.accent.copy(alpha = 0.7f)),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier
                .background(Brush.verticalGradient(listOf(style.accent.copy(alpha = 0.16f), Color.Transparent)))
                .padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(
                        if (earned.size == 1) "Badge unlocked on this run" else "${earned.size} badges unlocked on this run",
                        style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold),
                        color = Colors.textPrimary
                    )
                    Text("+$points points", style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = style.accent)
                }
            }
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                earned.forEach { b ->
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier
                            .width(96.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .clickable { onBadgeTap(b) }
                            .padding(vertical = 4.dp)
                    ) {
                        BadgeMedal(icon = b.icon, tier = b.tier, earned = true, size = 80.dp)
                        Spacer(Modifier.height(6.dp))
                        Text(
                            b.name, style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
                            color = Colors.textPrimary, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis
                        )
                        Text(tierStyle(b.tier).label, style = AppTextStyles.caption, color = tierStyle(b.tier).accent)
                    }
                }
            }
        }
    }
}

@Composable
fun RunNoNewBadgesCard(nextUp: List<BadgeView>) {
    val closest = nextUp.firstOrNull()
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f)),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.EmojiEvents, null, tint = Colors.warning, modifier = Modifier.size(28.dp))
            Spacer(Modifier.width(12.dp))
            Column {
                Text("No new badges on this run", style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
                Text(
                    if (closest != null) "You're closest to ${closest.name}. Every run counts." else "Every run counts towards your next badge.",
                    style = AppTextStyles.caption, color = Colors.textSecondary
                )
            }
        }
    }
}

@Composable
fun RunPersonalBestsCard(pbs: List<RunPersonalBest>) {
    if (pbs.isEmpty()) return
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.5.dp, Colors.warning),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Personal bests", style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold), color = Colors.warning)
            pbs.forEach { pb ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(pb.icon ?: "🏆", style = AppTextStyles.h3)
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(pb.title, style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
                        val imp = pb.improvementPercent
                        Text(
                            if (imp != null && imp > 0) String.format(Locale.getDefault(), "%.1f%% faster than your previous best", imp) else pb.description,
                            style = AppTextStyles.caption,
                            color = if (imp != null && imp > 0) Colors.success else Colors.textSecondary
                        )
                    }
                }
            }
        }
    }
}

// ── Nearly there ─────────────────────────────────────────────────────────────

@Composable
fun NextUpCard(nextUp: List<BadgeView>, title: String = "Nearly there", onBadgeTap: (BadgeView) -> Unit) {
    if (nextUp.isEmpty()) return
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, Colors.border.copy(alpha = 0.6f)),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(title, style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold), color = Colors.textPrimary)
            nextUp.forEach { BadgeProgressRow(it, onClick = { onBadgeTap(it) }) }
        }
    }
}

@Composable
fun BadgeProgressRow(b: BadgeView, onClick: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(vertical = 2.dp)
    ) {
        BadgeMedal(icon = b.icon, tier = b.tier, earned = false, progress = b.progress.toFloat(), size = 52.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(b.name, style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("${(b.progress * 100).toInt()}%", style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = Colors.primary)
            }
            LinearProgressIndicator(
                progress = { b.progress.toFloat() },
                modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(50)),
                color = Colors.primary,
                trackColor = Colors.backgroundTertiary,
            )
            Text(b.progressText ?: b.description, style = AppTextStyles.caption, color = Colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

// ── Cabinet link (Run Summary) ───────────────────────────────────────────────

@Composable
fun BadgeCabinetLinkCard(summary: BadgeSummary, onOpen: () -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, Colors.primary.copy(alpha = 0.5f)),
        modifier = Modifier.fillMaxWidth().clickable(onClick = onOpen)
    ) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.EmojiEvents, null, tint = Colors.primary, modifier = Modifier.size(28.dp))
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text("Your trophy cabinet", style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold), color = Colors.textPrimary)
                Text("${summary.earned} of ${summary.total} badges · ${"%,d".format(summary.points)} points", style = AppTextStyles.caption, color = Colors.textSecondary)
            }
            Icon(Icons.AutoMirrored.Filled.ArrowForward, null, tint = Colors.primary)
        }
    }
}

// ── Detail sheet ─────────────────────────────────────────────────────────────

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BadgeDetailSheet(badge: BadgeView, onDismiss: () -> Unit, onViewRun: ((String) -> Unit)? = null) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val style = tierStyle(badge.tier)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState, containerColor = Colors.backgroundDefault) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 24.dp).navigationBarsPadding()
        ) {
            BadgeMedal(icon = badge.icon, tier = badge.tier, earned = badge.earned, progress = badge.progress.toFloat(), size = 140.dp)
            Text(badge.name, style = AppTextStyles.h2.copy(fontWeight = FontWeight.ExtraBold), color = Colors.textPrimary, textAlign = TextAlign.Center)
            Text(
                "${style.label} · ${badge.points} pts · ${badge.categoryLabel}",
                style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold),
                color = if (badge.earned) style.accent else Colors.textMuted
            )
            Text(badge.description, style = AppTextStyles.body, color = Colors.textSecondary, textAlign = TextAlign.Center)
            if (badge.earned) {
                earnedDateText(badge.earnedAt)?.let {
                    Text("Earned $it", style = AppTextStyles.body.copy(fontWeight = FontWeight.Bold), color = Colors.success)
                }
            } else if (!badge.secret) {
                LinearProgressIndicator(
                    progress = { badge.progress.toFloat() },
                    modifier = Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(50)),
                    color = Colors.primary, trackColor = Colors.backgroundTertiary,
                )
                badge.progressText?.let { Text(it, style = AppTextStyles.body, color = Colors.textPrimary) }
            }
            if (!badge.secret || badge.earned) {
                Text(rarityLine(badge), style = AppTextStyles.caption, color = Colors.textMuted)
            }
            val runId = badge.runId
            if (badge.earned && runId != null && onViewRun != null) {
                Spacer(Modifier.height(4.dp))
                OutlinedButton(onClick = { onViewRun(runId) }, border = BorderStroke(1.dp, Colors.primary)) {
                    Text("See the run that earned it", color = Colors.primary)
                }
            }
        }
    }
}

// ── Celebration ──────────────────────────────────────────────────────────────

private data class Spark(val angle: Float, val speed: Float, val size: Float, val color: Color, val spin: Float)

@Composable
fun BadgeCelebrationDialog(
    badges: List<BadgeView>,
    onDismiss: () -> Unit,
    onViewAll: (() -> Unit)? = null,
) {
    if (badges.isEmpty()) return
    var index by remember { mutableIntStateOf(0) }
    val badge = badges[index.coerceIn(0, badges.lastIndex)]
    val style = tierStyle(badge.tier)

    val pop = remember(index) { Animatable(0.2f) }
    val burst = remember(index) { Animatable(0f) }
    LaunchedEffect(index) {
        pop.snapTo(0.2f); burst.snapTo(0f)
        coroutineScope {
            launch { pop.animateTo(1f, spring(dampingRatio = 0.45f, stiffness = Spring.StiffnessLow)) }
            launch { burst.animateTo(1f, tween(1400, easing = FastOutSlowInEasing)) }
        }
    }
    val sparks = remember(index) {
        val palette = style.rim + listOf(Colors.primary, Colors.success, Color.White)
        List(46) { Spark(Random.nextFloat() * 2f * PI.toFloat(), 0.45f + Random.nextFloat() * 0.6f, 4f + Random.nextFloat() * 7f, palette.random(), Random.nextFloat() * 720f - 360f) }
    }
    val rays = rememberInfiniteTransition(label = "rays").animateFloat(
        0f, 360f, infiniteRepeatable(tween(16000, easing = LinearEasing), RepeatMode.Restart), label = "rayspin"
    ).value

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(
            modifier = Modifier.fillMaxSize().background(Color(0xE6060A12)),
            contentAlignment = Alignment.Center
        ) {
            // Light rays + spark burst behind the medal
            Canvas(Modifier.fillMaxSize()) {
                val c = Offset(size.width / 2f, size.height * 0.36f)
                val len = size.minDimension * 0.75f
                rotate(rays, c) {
                    for (i in 0 until 12) {
                        val a = i * (2f * PI.toFloat() / 12f)
                        val a2 = a + 0.13f
                        val path = androidx.compose.ui.graphics.Path().apply {
                            moveTo(c.x, c.y)
                            lineTo(c.x + len * cos(a), c.y + len * sin(a))
                            lineTo(c.x + len * cos(a2), c.y + len * sin(a2))
                            close()
                        }
                        drawPath(path, Brush.radialGradient(listOf(style.accent.copy(alpha = 0.22f), Color.Transparent), center = c, radius = len))
                    }
                }
                val t = burst.value
                sparks.forEach { s ->
                    val d = len * s.speed * t
                    val p = Offset(c.x + d * cos(s.angle), c.y + d * sin(s.angle) + 260f * t * t)
                    val alpha = (1f - t).coerceIn(0f, 1f)
                    rotate(s.spin * t, p) {
                        drawRect(s.color.copy(alpha = alpha), topLeft = Offset(p.x - s.size / 2, p.y - s.size / 3), size = androidx.compose.ui.geometry.Size(s.size, s.size * 0.6f))
                    }
                }
            }
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.widthIn(max = 420.dp).padding(horizontal = 28.dp)
            ) {
                Text(
                    if (badges.size > 1) "BADGE UNLOCKED · ${index + 1} OF ${badges.size}" else "BADGE UNLOCKED",
                    style = AppTextStyles.caption.copy(fontWeight = FontWeight.ExtraBold, letterSpacing = androidx.compose.ui.unit.TextUnit(2f, androidx.compose.ui.unit.TextUnitType.Sp)),
                    color = style.accent
                )
                BadgeMedal(icon = badge.icon, tier = badge.tier, earned = true, size = 180.dp, modifier = Modifier.scale(pop.value))
                Text(badge.name, style = AppTextStyles.h1.copy(fontWeight = FontWeight.ExtraBold), color = Colors.textPrimary, textAlign = TextAlign.Center)
                Box(
                    Modifier
                        .border(1.dp, style.accent.copy(alpha = 0.6f), RoundedCornerShape(50))
                        .background(style.accent.copy(alpha = 0.12f), RoundedCornerShape(50))
                        .padding(horizontal = 12.dp, vertical = 4.dp)
                ) {
                    Text("${style.label} · +${badge.points} pts", style = AppTextStyles.caption.copy(fontWeight = FontWeight.Bold), color = style.accent)
                }
                Text(badge.description, style = AppTextStyles.body, color = Colors.textSecondary, textAlign = TextAlign.Center)
                Text(rarityLine(badge), style = AppTextStyles.caption, color = Colors.textMuted, textAlign = TextAlign.Center)
                Spacer(Modifier.height(8.dp))
                val last = index >= badges.lastIndex
                Button(
                    onClick = { if (last) onDismiss() else index += 1 },
                    colors = ButtonDefaults.buttonColors(containerColor = Colors.primary, contentColor = Colors.buttonText),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth().height(52.dp)
                ) {
                    Text(if (last) "Awesome" else "Next badge", style = AppTextStyles.body.copy(fontWeight = FontWeight.ExtraBold))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (!last) {
                        TextButton(onClick = onDismiss) { Text("Skip", color = Colors.textSecondary) }
                    }
                    if (onViewAll != null) {
                        TextButton(onClick = { onDismiss(); onViewAll() }) {
                            Text("See all my badges", color = Colors.primary)
                        }
                    }
                }
            }
        }
    }
}

// ── Profile strip ────────────────────────────────────────────────────────────

/** Profile entry to the trophy cabinet: latest medals, count, points and new badges. */
@Composable
fun ProfileBadgesCard(data: live.airuncoach.airuncoach.network.model.BadgeCabinetResponse?, onOpen: () -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Colors.backgroundSecondary),
        shape = RoundedCornerShape(20.dp),
        border = BorderStroke(1.dp, Colors.warning.copy(alpha = 0.45f)),
        modifier = Modifier.fillMaxWidth().clickable(onClick = onOpen)
    ) {
        Column(
            Modifier
                .background(Brush.verticalGradient(listOf(Colors.warning.copy(alpha = 0.10f), Color.Transparent)))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.EmojiEvents, null, tint = Colors.warning, modifier = Modifier.size(24.dp))
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text("Badges & Awards", style = AppTextStyles.h4.copy(fontWeight = FontWeight.ExtraBold), color = Colors.textPrimary)
                    val s = data?.summary
                    Text(
                        if (s == null) "Your trophy cabinet" else "${s.earned} of ${s.total} earned · ${"%,d".format(s.points)} points",
                        style = AppTextStyles.caption, color = Colors.textSecondary
                    )
                }
                val n = data?.summary?.newCount ?: 0
                if (n > 0) {
                    Text(
                        "$n NEW", style = AppTextStyles.caption.copy(fontWeight = FontWeight.ExtraBold), color = Colors.buttonText,
                        modifier = Modifier.background(Colors.success, RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 2.dp)
                    )
                    Spacer(Modifier.width(6.dp))
                }
                Icon(Icons.AutoMirrored.Filled.ArrowForward, null, tint = Colors.textMuted)
            }
            val medals = data?.recent.orEmpty().take(5)
            if (medals.isNotEmpty()) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    medals.forEach { BadgeMedal(icon = it.icon, tier = it.tier, earned = true, size = 54.dp) }
                }
            } else if (data != null) {
                val next = data.nextUp.firstOrNull()
                Text(
                    if (next != null) "Next up: ${next.name} — ${next.progressText ?: next.description}" else "Your first badge is one run away.",
                    style = AppTextStyles.body, color = Colors.textSecondary
                )
            }
        }
    }
}
