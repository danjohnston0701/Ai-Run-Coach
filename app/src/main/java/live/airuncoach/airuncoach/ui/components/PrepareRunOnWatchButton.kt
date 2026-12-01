package live.airuncoach.airuncoach.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material.icons.filled.Watch
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * "Send to Garmin Watch" / "Send to Samsung Watch" button — only rendered when the companion app
 * is confirmed installed on the paired watch.
 *
 * IDLE state renders as a full-width row button: watch icon left, "Send to {brand} Watch" text.
 * When isPrimary = true the background is filled teal (watch = primary action).
 * When isPrimary = false it uses a dark background with a teal outline (secondary).
 * SENDING state shows a pulsing "Sending to watch…" indicator.
 * SENT state shows a green "✓ Watch Ready" confirmation.
 */

enum class WatchSendState { IDLE, SENDING, SENT }

@Composable
fun PrepareRunOnWatchButton(
    companionInstalled: Boolean,
    sendState: WatchSendState,
    onPrepare: () -> Unit,
    modifier: Modifier = Modifier,
    isPrimary: Boolean = false,
    isSamsungWatch: Boolean = false,
    /** False only in the onboarding tour, whose mock run sends nothing anywhere. */
    requireLocation: Boolean = true,
) {
    val sendLabel = "Send to ${if (isSamsungWatch) "Samsung" else "Garmin"} Watch"

    // ── Compulsory: Precise location before anything reaches the watch (Daniel, 2026-12-01) ──
    // The watch records the run, but the phone must keep running with the screen locked to
    // hear the watch, coach, and save the run and its summary, and it backs up the watch's GPS
    // if the watch drops out. Its run service is a location service, which Android won't start
    // without location. Asked here, before the session is sent, never on a run screen the
    // runner has already put in a pocket. iOS mirror: WatchLocationGate.
    val context = androidx.compose.ui.platform.LocalContext.current
    var locationDialog by remember { mutableStateOf<String?>(null) }   // "ask" | "settings"
    fun hasPreciseLocation() = androidx.core.content.ContextCompat.checkSelfPermission(
        context, android.Manifest.permission.ACCESS_FINE_LOCATION
    ) == android.content.pm.PackageManager.PERMISSION_GRANTED
    val locationLauncher = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions()
    ) { result ->
        if (result[android.Manifest.permission.ACCESS_FINE_LOCATION] == true) onPrepare()
        else locationDialog = "settings"
    }
    val gatedPrepare: () -> Unit = { if (!requireLocation || hasPreciseLocation()) onPrepare() else locationDialog = "ask" }

    locationDialog?.let { kind ->
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { locationDialog = null },
            title = { Text(if (kind == "ask") "Allow precise location" else "Turn on precise location") },
            text = {
                Text(
                    "Your watch tracks the run. Your phone needs precise location so Ai Run Coach keeps " +
                        "running with the screen locked: that's how your coach hears your watch and talks to you, " +
                        "your run is saved with its summary, and the phone takes over the GPS if your watch drops out." +
                        if (kind == "settings") "\n\nIn Settings, tap Permissions, then Location: choose Allow only while using the app and turn on Use precise location." else ""
                )
            },
            confirmButton = {
                androidx.compose.material3.TextButton(onClick = {
                    locationDialog = null
                    if (kind == "ask") {
                        locationLauncher.launch(arrayOf(
                            android.Manifest.permission.ACCESS_FINE_LOCATION,
                            android.Manifest.permission.ACCESS_COARSE_LOCATION,
                        ))
                    } else {
                        context.startActivity(android.content.Intent(
                            android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            android.net.Uri.fromParts("package", context.packageName, null),
                        ).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
                    }
                }) { Text(if (kind == "ask") "Continue" else "Open Settings") }
            },
            dismissButton = {
                androidx.compose.material3.TextButton(onClick = { locationDialog = null }) { Text("Not now") }
            },
        )
    }

    AnimatedVisibility(
        visible = companionInstalled,
        enter = fadeIn(tween(300)),
        exit  = fadeOut(tween(200)),
        modifier = modifier
    ) {
        when (sendState) {
            WatchSendState.IDLE -> {
                val teal = Color(0xFF00E5FF)
                if (isPrimary) {
                    // Filled teal — watch is the primary action
                    Button(
                        onClick = gatedPrepare,
                        modifier = Modifier.fillMaxWidth().height(56.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = teal),
                        shape = RoundedCornerShape(16.dp),
                        contentPadding = PaddingValues(horizontal = 12.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Watch,
                            contentDescription = null,
                            tint = Color(0xFF0A1628),
                            modifier = Modifier.size(22.dp)
                        )
                        Spacer(Modifier.width(10.dp))
                        Text(
                            sendLabel,
                            fontSize = 15.sp,
                            lineHeight = 17.sp,
                            textAlign = TextAlign.Center,
                            fontWeight = FontWeight.Bold,
                            color = Color(0xFF0A1628)
                        )
                    }
                } else {
                    // Outlined / dark background — secondary
                    Button(
                        onClick = gatedPrepare,
                        modifier = Modifier.fillMaxWidth().height(56.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF0A1628)),
                        shape = RoundedCornerShape(16.dp),
                        border = androidx.compose.foundation.BorderStroke(1.5.dp, teal),
                        contentPadding = PaddingValues(horizontal = 12.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Watch,
                            contentDescription = null,
                            tint = teal,
                            modifier = Modifier.size(22.dp)
                        )
                        Spacer(Modifier.width(10.dp))
                        Text(
                            sendLabel,
                            fontSize = 15.sp,
                            lineHeight = 17.sp,
                            textAlign = TextAlign.Center,
                            fontWeight = FontWeight.SemiBold,
                            color = teal
                        )
                    }
                }
            }

            WatchSendState.SENDING -> {
                val pulse by rememberInfiniteTransition(label = "pulse").animateFloat(
                    initialValue = 0.4f,
                    targetValue  = 1f,
                    animationSpec = infiniteRepeatable(tween(700), RepeatMode.Reverse),
                    label = "alpha"
                )
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(56.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color(0xFF0A1628))
                        .border(1.5.dp, Color(0xFF00E5FF).copy(alpha = pulse), RoundedCornerShape(12.dp)),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        "Sending…",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Color(0xFF00E5FF).copy(alpha = pulse)
                    )
                }
            }

            WatchSendState.SENT -> {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(56.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color(0xFF0D2B1A))
                        .border(1.5.dp, Color(0xFF00FF88), RoundedCornerShape(12.dp)),
                    contentAlignment = Alignment.Center
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                        modifier = Modifier.fillMaxSize()
                    ) {
                        Text("✓", fontSize = 16.sp, color = Color(0xFF00FF88), fontWeight = FontWeight.Bold)
                        Spacer(modifier = Modifier.height(2.dp))
                        Text(
                            "Ready",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Color(0xFF00FF88)
                        )
                    }
                }
            }
        }
    }
}

/**
 * Shown on the Waiting for Watch screen. Live AI coaching and
 * feedback come from the PHONE (the watch only relays them), so a runner who leaves the phone
 * at home, or starts on the watch alone, silently gets no coaching at all — the single most
 * common mismatch between what people expect and what they get. Stated as plainly as possible.
 */
@Composable
fun WatchNeedsPhoneCaption(isWalk: Boolean, modifier: Modifier = Modifier) {
    val teal = Color(0xFF00E5FF)
    val session = if (isWalk) "walk" else "run"
    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(teal.copy(alpha = 0.08f))
            .border(1.dp, teal.copy(alpha = 0.35f), RoundedCornerShape(12.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            imageVector = Icons.Default.PhoneAndroid,
            contentDescription = null,
            tint = teal,
            modifier = Modifier.size(20.dp)
        )
        Spacer(Modifier.width(10.dp))
        Text(
            text = buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = Color.White)) {
                    append("Take your phone and keep it connected for the whole $session.")
                }
                append(" Real-time AI coaching and feedback come from your phone — the watch can't coach on its own.")
            },
            fontSize = 13.sp,
            lineHeight = 17.sp,
            color = Color(0xFFB0BEC5)
        )
    }
}
