package live.airuncoach.airuncoach.ui.components

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.DirectionsRun
import androidx.compose.material.icons.automirrored.filled.DirectionsWalk
import androidx.compose.material.icons.automirrored.filled.TrendingDown
import androidx.compose.material.icons.automirrored.filled.TrendingUp
import androidx.compose.material.icons.filled.AcUnit
import androidx.compose.material.icons.filled.Park
import androidx.compose.material.icons.filled.TheaterComedy
import androidx.compose.material.icons.filled.CrueltyFree
import androidx.compose.material.icons.filled.Cake
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.Eco
import androidx.compose.material.icons.filled.Grass
import androidx.compose.material.icons.filled.AllInclusive
import androidx.compose.material.icons.filled.Diamond
import androidx.compose.material.icons.filled.FilterHdr
import androidx.compose.material.icons.filled.EventRepeat
import androidx.compose.material.icons.filled.AddRoad
import androidx.compose.material.icons.filled.Air
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.AvTimer
import androidx.compose.material.icons.filled.Bedtime
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.CardGiftcard
import androidx.compose.material.icons.filled.Celebration
import androidx.compose.material.icons.filled.EmojiEvents
import androidx.compose.material.icons.filled.Equalizer
import androidx.compose.material.icons.filled.EventAvailable
import androidx.compose.material.icons.filled.Explore
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Headset
import androidx.compose.material.icons.filled.Landscape
import androidx.compose.material.icons.filled.LocalFireDepartment
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Map
import androidx.compose.material.icons.filled.MilitaryTech
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.Public
import androidx.compose.material.icons.filled.Repeat
import androidx.compose.material.icons.filled.Route
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Terrain
import androidx.compose.material.icons.filled.Thunderstorm
import androidx.compose.material.icons.filled.Timer
import androidx.compose.material.icons.filled.TrackChanges
import androidx.compose.material.icons.filled.Watch
import androidx.compose.material.icons.filled.WaterDrop
import androidx.compose.material.icons.filled.WbSunny
import androidx.compose.material.icons.filled.WbTwilight
import androidx.compose.material.icons.filled.Weekend
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import live.airuncoach.airuncoach.ui.theme.Colors
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

/**
 * Badge medallion: a scalloped rosette rimmed in the tier's metal, a dark face with the badge's
 * icon, and a light sheen. Locked badges are grey with their progress as a cyan arc. Legendary
 * medals slowly shimmer. iOS draws the same medal in BadgeMedal.swift; keep tiers and icon keys
 * (server/badges.ts) in step.
 */

data class TierStyle(
    val label: String,
    val rim: List<Color>,     // sweep gradient around the rosette
    val accent: Color,        // icon + inner ring + text accents
)

fun tierStyle(tier: String): TierStyle = when (tier) {
    "silver" -> TierStyle("Silver", listOf(Color(0xFFF4F7FA), Color(0xFF9AA5B1), Color(0xFFE3E8EE), Color(0xFF7C8794), Color(0xFFF4F7FA)), Color(0xFFDCE3EA))
    "gold" -> TierStyle("Gold", listOf(Color(0xFFFFF0A8), Color(0xFFD9A21B), Color(0xFFFFE070), Color(0xFFB07D0E), Color(0xFFFFF0A8)), Color(0xFFFFD54F))
    "platinum" -> TierStyle("Platinum", listOf(Color(0xFFE8FBFF), Color(0xFF5CCFF2), Color(0xFFCFF4FF), Color(0xFF2A9CC4), Color(0xFFE8FBFF)), Color(0xFF7FE3FF))
    "legendary" -> TierStyle("Legendary", listOf(Color(0xFFB66DFF), Color(0xFFFF5FA2), Color(0xFFFFB347), Color(0xFF6E8BFF), Color(0xFFB66DFF)), Color(0xFFFF8AD8))
    else -> TierStyle("Bronze", listOf(Color(0xFFF2B98A), Color(0xFF9A5B2C), Color(0xFFE09A62), Color(0xFF7A4520), Color(0xFFF2B98A)), Color(0xFFF0A86E))
}

private val LOCKED_RIM = listOf(Color(0xFF4A5568), Color(0xFF2D3748), Color(0xFF4A5568), Color(0xFF2D3748), Color(0xFF4A5568))

fun badgeIcon(key: String): ImageVector = when (key) {
    "footprints" -> Icons.AutoMirrored.Filled.DirectionsRun
    "flag" -> Icons.Filled.Flag
    "medal" -> Icons.Filled.MilitaryTech
    "crown" -> Icons.Filled.WorkspacePremium
    "headset" -> Icons.Filled.Headset
    "calendar_check" -> Icons.Filled.EventAvailable
    "repeat" -> Icons.Filled.Repeat
    "watch" -> Icons.Filled.Watch
    "group" -> Icons.Filled.Groups
    "walk" -> Icons.AutoMirrored.Filled.DirectionsWalk
    "road" -> Icons.Filled.AddRoad
    "globe" -> Icons.Filled.Public
    "spark" -> Icons.Filled.AutoAwesome
    "shield" -> Icons.Filled.Shield
    "calendar" -> Icons.Filled.CalendarMonth
    "flame" -> Icons.Filled.LocalFireDepartment
    "bolt" -> Icons.Filled.Bolt
    "stopwatch" -> Icons.Filled.AvTimer
    "route" -> Icons.Filled.Route
    "timer" -> Icons.Filled.Timer
    "mountain" -> Icons.Filled.Terrain
    "trending_up" -> Icons.AutoMirrored.Filled.TrendingUp
    "summit" -> Icons.Filled.Landscape
    "target" -> Icons.Filled.TrackChanges
    "trending_down" -> Icons.AutoMirrored.Filled.TrendingDown
    "metronome" -> Icons.Filled.Equalizer
    "sunrise" -> Icons.Filled.WbTwilight
    "moon" -> Icons.Filled.Bedtime
    "rain" -> Icons.Filled.WaterDrop
    "storm" -> Icons.Filled.Thunderstorm
    "snow" -> Icons.Filled.AcUnit
    "sun" -> Icons.Filled.WbSunny
    "wind" -> Icons.Filled.Air
    "map" -> Icons.Filled.Map
    "compass" -> Icons.Filled.Explore
    "pin" -> Icons.Filled.Place
    "gift" -> Icons.Filled.CardGiftcard
    "party" -> Icons.Filled.Celebration
    "weekend" -> Icons.Filled.Weekend
    "lock" -> Icons.Filled.Lock
    "tree" -> Icons.Filled.Park
    "mask" -> Icons.Filled.TheaterComedy
    "rabbit" -> Icons.Filled.CrueltyFree
    "cake" -> Icons.Filled.Cake
    "heart" -> Icons.Filled.Favorite
    "brain" -> Icons.Filled.Psychology
    "leaf" -> Icons.Filled.Eco
    "clover" -> Icons.Filled.Grass
    "infinity" -> Icons.Filled.AllInclusive
    "gem" -> Icons.Filled.Diamond
    "mountain_snow" -> Icons.Filled.FilterHdr
    "leap" -> Icons.Filled.EventRepeat
    else -> Icons.Filled.EmojiEvents
}

/** Scalloped rosette outline (16 bumps). */
private fun rosettePath(center: Offset, outer: Float, inner: Float, bumps: Int = 16): Path {
    val path = Path()
    val steps = bumps * 8
    for (i in 0..steps) {
        val a = (i.toFloat() / steps) * 2f * PI.toFloat() - PI.toFloat() / 2f
        val wave = (cos(a * bumps) + 1f) / 2f
        val r = inner + (outer - inner) * wave
        val p = Offset(center.x + r * cos(a), center.y + r * sin(a))
        if (i == 0) path.moveTo(p.x, p.y) else path.lineTo(p.x, p.y)
    }
    path.close()
    return path
}

@Composable
fun BadgeMedal(
    icon: String,
    tier: String,
    earned: Boolean,
    modifier: Modifier = Modifier,
    size: Dp = 72.dp,
    progress: Float = 0f,
    isNew: Boolean = false,
) {
    val style = tierStyle(tier)
    val shimmer = if (earned && tier == "legendary") {
        val t = rememberInfiniteTransition(label = "legendary")
        t.animateFloat(0f, 360f, infiniteRepeatable(tween(6000, easing = LinearEasing), RepeatMode.Restart), label = "spin").value
    } else 0f

    Box(modifier = modifier.size(size), contentAlignment = Alignment.Center) {
        Canvas(modifier = Modifier.size(size)) {
            drawMedal(style, earned, progress, shimmer)
        }
        Icon(
            imageVector = badgeIcon(icon),
            contentDescription = null,
            tint = if (earned) style.accent else Colors.textMuted.copy(alpha = 0.7f),
            modifier = Modifier.size(size * 0.36f)
        )
        if (isNew && earned) {
            Text(
                "NEW",
                color = Colors.buttonText,
                fontSize = (size.value * 0.13f).coerceIn(8f, 12f).sp,
                fontWeight = FontWeight.ExtraBold,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .offset(x = size * 0.04f, y = -size * 0.02f)
                    .background(Colors.success, RoundedCornerShape(50))
                    .padding(horizontal = 5.dp, vertical = 1.dp)
            )
        }
    }
}

private fun DrawScope.drawMedal(style: TierStyle, earned: Boolean, progress: Float, shimmer: Float) {
    val c = Offset(size.width / 2f, size.height / 2f)
    val r = min(size.width, size.height) / 2f
    val rimColors = if (earned) style.rim else LOCKED_RIM

    // Soft glow behind earned medals
    if (earned) {
        drawCircle(
            brush = Brush.radialGradient(listOf(style.accent.copy(alpha = 0.35f), Color.Transparent), center = c, radius = r),
            radius = r, center = c
        )
    }
    val outer = r * 0.92f
    rotate(shimmer, c) {
        drawPath(rosettePath(c, outer, outer * 0.9f), brush = Brush.sweepGradient(rimColors, center = c))
    }
    // Face
    val face = outer * 0.76f
    drawCircle(
        brush = Brush.radialGradient(
            listOf(if (earned) Color(0xFF1C2638) else Color(0xFF1A202C), Color(0xFF0A0F1A)),
            center = Offset(c.x - face * 0.25f, c.y - face * 0.3f), radius = face * 1.4f
        ),
        radius = face, center = c
    )
    // Inner ring
    drawCircle(
        color = (if (earned) style.accent else Colors.borderLight).copy(alpha = if (earned) 0.85f else 0.5f),
        radius = face * 0.9f, center = c, style = Stroke(width = r * 0.035f)
    )
    // Sheen
    if (earned) {
        drawArc(
            brush = Brush.linearGradient(listOf(Color.White.copy(alpha = 0.28f), Color.Transparent), start = Offset(c.x - face, c.y - face), end = c),
            startAngle = 200f, sweepAngle = 110f, useCenter = false,
            topLeft = Offset(c.x - face * 0.8f, c.y - face * 0.8f), size = Size(face * 1.6f, face * 1.6f),
            style = Stroke(width = r * 0.06f, cap = StrokeCap.Round)
        )
    }
    // Progress arc for locked badges
    if (!earned && progress > 0f) {
        val pr = outer * 1.0f
        drawArc(
            color = Colors.primary,
            startAngle = -90f, sweepAngle = 360f * progress.coerceIn(0.02f, 1f), useCenter = false,
            topLeft = Offset(c.x - pr, c.y - pr), size = Size(pr * 2, pr * 2),
            style = Stroke(width = r * 0.07f, cap = StrokeCap.Round)
        )
    }
}
