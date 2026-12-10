package live.airuncoach.airuncoach.data

import android.content.Context
import android.util.Log
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ElevationGainedRecord
import androidx.health.connect.client.records.ExerciseRouteResult
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.TotalCaloriesBurnedRecord
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import dagger.hilt.android.qualifiers.ApplicationContext
import live.airuncoach.airuncoach.network.HealthImportWorkout
import live.airuncoach.airuncoach.network.HealthImportTrackPoint
import java.time.Instant
import java.time.temporal.ChronoUnit
import javax.inject.Inject
import javax.inject.Singleton

/**
 * One-off run history import from Health Connect (replaces the Strava import, 2026-12-10).
 * Reads running and walking sessions from the last [IMPORT_DAYS] days written by OTHER apps
 * (Samsung Health, Garmin Connect, Strava, Nike Run Club, …), with each session's distance,
 * heart rate, calories, climb and steps aggregated from that same app's records. iOS's
 * `HealthRunImporter.swift` is the Apple Health counterpart; the server is POST /api/runs/import-health.
 *
 * Routes: Health Connect 1.1 has no blanket permission to read other apps' routes (each one needs
 * its own consent screen), so a route is sent only when Health Connect returns it directly.
 * History: without READ_HEALTH_DATA_HISTORY Health Connect only returns the 30 days before the
 * first grant, so it's requested too where the device supports it.
 */
@Singleton
class HealthRunImporter @Inject constructor(@ApplicationContext private val context: Context) {

    companion object {
        const val IMPORT_DAYS = 90L
        private const val TAG = "HealthRunImporter"
        private val RUN_TYPES = setOf(
            ExerciseSessionRecord.EXERCISE_TYPE_RUNNING,
            ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL,
        )
        private val WALK_TYPES = setOf(ExerciseSessionRecord.EXERCISE_TYPE_WALKING)
    }

    private val client: HealthConnectClient? by lazy {
        if (isAvailable()) HealthConnectClient.getOrCreate(context) else null
    }

    fun isAvailable(): Boolean =
        HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE

    /** Health Connect is installable/updatable but not ready (send the runner to the Play Store). */
    fun needsProviderUpdate(): Boolean =
        HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED

    private val basePermissions = setOf(
        HealthPermission.getReadPermission(ExerciseSessionRecord::class),
        HealthPermission.getReadPermission(DistanceRecord::class),
        HealthPermission.getReadPermission(HeartRateRecord::class),
        HealthPermission.getReadPermission(TotalCaloriesBurnedRecord::class),
        HealthPermission.getReadPermission(ElevationGainedRecord::class),
        HealthPermission.getReadPermission(StepsRecord::class),
    )

    /** The permissions to ask for: the records, plus history where the device supports it. */
    suspend fun permissionsToRequest(): Set<String> {
        val c = client ?: return basePermissions
        val history = try {
            c.features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_HISTORY) ==
                HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
        } catch (e: Exception) { false }
        return if (history) basePermissions + HealthPermission.PERMISSION_READ_HEALTH_DATA_HISTORY else basePermissions
    }

    /** True once sessions and distance can be read (the rest is optional detail). */
    suspend fun hasRequiredPermissions(): Boolean {
        val granted = client?.permissionController?.getGrantedPermissions() ?: return false
        return granted.contains(HealthPermission.getReadPermission(ExerciseSessionRecord::class)) &&
            granted.contains(HealthPermission.getReadPermission(DistanceRecord::class))
    }

    suspend fun readWorkouts(): List<HealthImportWorkout> {
        val c = client ?: return emptyList()
        val end = Instant.now()
        val start = end.minus(IMPORT_DAYS, ChronoUnit.DAYS)
        val sessions = mutableListOf<ExerciseSessionRecord>()
        var pageToken: String? = null
        do {
            val response = c.readRecords(
                ReadRecordsRequest(
                    recordType = ExerciseSessionRecord::class,
                    timeRangeFilter = TimeRangeFilter.between(start, end),
                    pageSize = 500,
                    pageToken = pageToken,
                )
            )
            sessions += response.records
            pageToken = response.pageToken
        } while (pageToken != null)

        val ours = context.packageName
        return sessions
            .filter { (it.exerciseType in RUN_TYPES || it.exerciseType in WALK_TYPES) && it.metadata.dataOrigin.packageName != ours }
            .mapNotNull { session -> toWorkout(c, session) }
    }

    private suspend fun toWorkout(c: HealthConnectClient, s: ExerciseSessionRecord): HealthImportWorkout? = try {
        val origin = s.metadata.dataOrigin
        val agg = c.aggregate(
            AggregateRequest(
                metrics = setOf(
                    DistanceRecord.DISTANCE_TOTAL,
                    HeartRateRecord.BPM_AVG,
                    HeartRateRecord.BPM_MAX,
                    TotalCaloriesBurnedRecord.ENERGY_TOTAL,
                    ElevationGainedRecord.ELEVATION_GAINED_TOTAL,
                    StepsRecord.COUNT_TOTAL,
                    ExerciseSessionRecord.EXERCISE_DURATION_TOTAL,
                ),
                timeRangeFilter = TimeRangeFilter.between(s.startTime, s.endTime),
                dataOriginFilter = setOf(origin),
            )
        )
        val distance = agg[DistanceRecord.DISTANCE_TOTAL]?.inMeters
        if (distance == null || distance <= 0.0) {
            null // nothing to coach from (e.g. a treadmill session with no distance)
        } else {
            val activeSeconds = agg[ExerciseSessionRecord.EXERCISE_DURATION_TOTAL]?.seconds
                ?: ChronoUnit.SECONDS.between(s.startTime, s.endTime)
            val minutes = activeSeconds / 60.0
            val steps = agg[StepsRecord.COUNT_TOTAL]
            val route = (s.exerciseRouteResult as? ExerciseRouteResult.Data)?.exerciseRoute?.route
            HealthImportWorkout(
                externalId = s.metadata.id,
                activityType = if (s.exerciseType in WALK_TYPES) "walk" else "run",
                startTime = s.startTime.toString(),
                endTime = s.endTime.toString(),
                durationSeconds = activeSeconds,
                distanceMeters = distance,
                avgHeartRate = agg[HeartRateRecord.BPM_AVG]?.toInt(),
                maxHeartRate = agg[HeartRateRecord.BPM_MAX]?.toInt(),
                calories = agg[TotalCaloriesBurnedRecord.ENERGY_TOTAL]?.inKilocalories?.toInt(),
                elevationGainMeters = agg[ElevationGainedRecord.ELEVATION_GAINED_TOTAL]?.inMeters,
                cadence = if (steps != null && minutes > 1) (steps / minutes).toInt().takeIf { it in 60..250 } else null,
                sourceApp = origin.packageName,
                gpsTrack = route?.map {
                    HealthImportTrackPoint(it.latitude, it.longitude, it.altitude?.inMeters, it.time.toEpochMilli())
                },
            )
        }
    } catch (e: Exception) {
        Log.w(TAG, "Skipping session ${s.metadata.id}: ${e.message}")
        null
    }

}
