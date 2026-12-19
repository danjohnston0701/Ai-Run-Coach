package live.airuncoach.airuncoach.network

import com.google.gson.annotations.SerializedName
import live.airuncoach.airuncoach.domain.model.*
import live.airuncoach.airuncoach.network.model.GroupRunsResponse
import live.airuncoach.airuncoach.network.model.CreateGroupRunRequest
import live.airuncoach.airuncoach.network.model.InviteFriendsRequest
import live.airuncoach.airuncoach.network.model.GroupRunRespondRequest
import live.airuncoach.airuncoach.network.model.GroupRunCompleteRequest
import live.airuncoach.airuncoach.network.model.GroupRunResultsResponse
import live.airuncoach.airuncoach.network.model.GroupRunLookupResponse
import live.airuncoach.airuncoach.network.model.*
import live.airuncoach.airuncoach.network.model.AppVersionCheckResponse
import live.airuncoach.airuncoach.network.model.HowToVideosResponse
import live.airuncoach.airuncoach.network.model.GeneratePlanRequest
import live.airuncoach.airuncoach.network.model.GeneratePlanResponse
import live.airuncoach.airuncoach.network.model.TrainingPlanSummary
import live.airuncoach.airuncoach.network.model.TrainingPlanDetails
import live.airuncoach.airuncoach.network.model.TodayWorkoutResponse
import live.airuncoach.airuncoach.network.model.TrainingPlanProgress
import live.airuncoach.airuncoach.network.model.CompleteWorkoutRequest
import live.airuncoach.airuncoach.network.model.CompleteWorkoutResponse
import live.airuncoach.airuncoach.domain.model.ConnectedDevice
import live.airuncoach.airuncoach.domain.model.WellnessSyncResponse
import okhttp3.MultipartBody
import retrofit2.Response
import retrofit2.http.*

interface ApiService {
    @POST("/api/auth/register")
    suspend fun register(@Body request: RegisterRequest): AuthResponse

    @POST("/api/auth/login")
    suspend fun login(@Body request: LoginRequest): AuthResponse

    @POST("/api/auth/forgot-password")
    suspend fun forgotPassword(@Body request: ForgotPasswordRequest): ForgotPasswordResponse

    @POST("/api/auth/verify-email")
    suspend fun verifyEmail(@Body request: VerifyEmailRequest): AuthResponse

    @POST("/api/auth/resend-verification")
    suspend fun resendVerification(@Body request: ResendVerificationRequest): retrofit2.Response<Unit>

    @POST("/api/auth/update-verification-email")
    suspend fun updateVerificationEmail(@Body request: UpdateVerificationEmailRequest): UpdateVerificationEmailResponse

    @POST("/api/auth/change-password")
    suspend fun changePassword(@Body request: ChangePasswordRequest): retrofit2.Response<Unit>

    // ── Pricing ──────────────────────────────────────────────────────────────

    /** Returns localized Google Play pricing for all tiers and billing periods. */
    @GET("/api/googlePlayPricing")
    suspend fun getGooglePlayPricing(): GooglePlayPricingResponse

    // ── Users ────────────────────────────────────────────────────────────────

    @GET("/api/users/{id}")
    suspend fun getUser(@Path("id") userId: String): User

    @GET("/api/users/me")
    suspend fun getCurrentUser(): User

    /** Fresh 30-day token for a still-valid session — see SubscriptionViewModel.refreshUserFromServer. */
    @POST("/api/auth/refresh")
    suspend fun refreshAuthToken(): live.airuncoach.airuncoach.network.model.TokenRefreshResponse

    @POST("/api/users/me/fcm-token")
    suspend fun saveFcmToken(@Body body: Map<String, String>): retrofit2.Response<Unit>

    @PUT("/api/users/{id}")
    suspend fun updateUser(@Path("id") userId: String, @Body request: UpdateUserRequest): User

    @DELETE("/api/users/{id}")
    suspend fun deleteUser(@Path("id") userId: String): retrofit2.Response<Unit>

    @PUT("/api/users/{id}/coach-settings")
    suspend fun updateCoachSettings(
        @Path("id") userId: String,
        @Body request: UpdateCoachSettingsRequest
    ): User

    // Force fresh fetch — bypass OkHttp cache to ensure newly created goals appear.
    // Without this, OkHttp serves cached responses and new goals don't show up
    // until the cache naturally expires.
    @Headers("Cache-Control: no-cache, no-store")
    @GET("/api/goals/{userId}")
    suspend fun getGoals(@Path("userId") userId: String): List<Goal>

    @POST("/api/goals")
    suspend fun createGoal(@Body request: CreateGoalRequest): Goal

    @DELETE("/api/goals/{id}")
    suspend fun deleteGoal(@Path("id") goalId: String): retrofit2.Response<Unit>

    @PUT("/api/goals/{id}")
    suspend fun updateGoal(@Path("id") goalId: String, @Body request: UpdateGoalRequest): Goal

    @GET("/api/users/{userId}/friends")
    suspend fun getFriends(@Path("userId") userId: String): List<Friend>

    @GET("/api/users/search")
    suspend fun searchUsers(@Query("q") query: String): List<Friend> 

    @POST("/api/friend-requests")
    suspend fun sendFriendRequest(@Body request: Map<String, String>)
    
    @GET("/api/friend-requests/{userId}")
    suspend fun getFriendRequests(@Path("userId") userId: String): FriendRequestsResponse
    
    @POST("/api/friend-requests/{id}/accept")
    suspend fun acceptFriendRequest(@Path("id") requestId: String)
    
    @POST("/api/friend-requests/{id}/decline")
    suspend fun declineFriendRequest(@Path("id") requestId: String)

    @POST("/api/friend-requests/{id}/withdraw")
    suspend fun withdrawFriendRequest(@Path("id") requestId: String)

    /** Remove an existing friendship (both directions). userId must be the signed-in user. */
    @DELETE("/api/friends/{userId}/{friendId}")
    suspend fun removeFriend(@Path("userId") userId: String, @Path("friendId") friendId: String)

    // ==================== SUPPORT ====================

    /** Logs a support ticket server-side (emails support@airuncoach.live + auto-replies to
     *  the user). Name/email are filled from the signed-in account by the server. */
    @POST("/api/support/contact")
    suspend fun submitSupportRequest(@Body request: SupportRequest): SupportRequestResponse

    // ==================== ONBOARDING TOUR TRACKING ====================

    @POST("/api/user/onboarding-tour-event")
    suspend fun recordOnboardingTourEvent(@Body request: live.airuncoach.airuncoach.network.model.OnboardingTourEventRequest)

    /** Stamps users.onboarding_completed_at (server-side, write-once) — see RootNavigationGraph. */
    @POST("/api/user/onboarding-complete")
    suspend fun recordOnboardingComplete()

    /** Pre-login tour telemetry (no auth) — see routes-guest-tour.ts / guest_tour_sessions. */
    @POST("/api/onboarding-tour/guest-event")
    suspend fun recordGuestTourEvent(@Body request: live.airuncoach.airuncoach.network.model.GuestTourEventRequest)

    @GET("/api/onboarding-tour/demo-run")
    suspend fun getOnboardingTourDemoRun(): live.airuncoach.airuncoach.network.model.OnboardingTourDemoRunResponse

    // ==================== INJURY MANAGEMENT ====================

    @GET("/api/user/injuries")
    suspend fun getInjuries(): InjuriesResponse

    @POST("/api/user/injuries")
    suspend fun addInjury(@Body injury: Injury): Injury

    @PUT("/api/user/injuries/{injuryId}")
    suspend fun updateInjury(@Path("injuryId") injuryId: String, @Body injury: Injury): Injury

    @DELETE("/api/user/injuries/{injuryId}")
    suspend fun deleteInjury(@Path("injuryId") injuryId: String): Response<Unit>

    @POST("/api/coaching/pace-update")
    suspend fun getPaceUpdate(@Body request: PaceUpdate): PaceUpdateResponse

    /**
     * One-time congratulatory message fired the moment a standalone run/walk crosses
     * its target distance or target time (e.g. "You crushed that 5K!").
     */
    @POST("/api/coaching/target-reached")
    suspend fun getTargetReachedCoaching(@Body request: TargetReachedRequest): TargetReachedResponse

    /**
     * Live AI coaching message when a session plan trigger fires.
     * Replaces the pre-written template substitution with a genuine OpenAI call
     * that analyzes the athlete's actual live data at the moment the trigger fires.
     */
    @POST("/api/coaching/session-trigger-live")
    suspend fun getSessionTriggerLive(@Body request: SessionTriggerLiveRequest): SessionTriggerLiveResponse

    @POST("/api/coaching/struggle-coaching")
    suspend fun getStruggleCoaching(@Body request: StruggleUpdate): StruggleUpdateResponse

    @POST("api/coaching/phase-coaching")
    suspend fun getPhaseCoaching(@Body request: PhaseCoachingUpdate): PhaseCoachingResponse

    @POST("/api/coaching/talk-to-coach")
    suspend fun talkToCoach(@Body request: TalkToCoachRequest): TalkToCoachResponse

    /** Generate Polly TTS audio for any short phrase (e.g. "Yes?", "Listening...") */
    @POST("/api/tts/generate")
    suspend fun generateTts(@Body request: GenerateTtsRequest): GenerateTtsResponse
    
    @POST("/api/coaching/hr-coaching")
    suspend fun getHeartRateCoaching(@Body request: HeartRateCoachingRequest): HeartRateCoachingResponse

    @PUT("/api/runs/{runId}/struggle-points/{pointId}/comment")
    suspend fun updateStrugglePointComment(
        @Path("runId") runId: String,
        @Path("pointId") pointId: String,
        @Body request: UpdateStrugglePointCommentRequest
    ): Response<Unit>

    @POST("/api/coaching/elevation-coaching")
    suspend fun getElevationCoaching(@Body request: ElevationCoachingRequest): ElevationCoachingResponse

    @POST("/api/coaching/pre-run-briefing-audio")
    suspend fun getPreRunBriefing(@Body request: PreRunBriefingRequest): PreRunBriefingResponse

    @POST("/api/coaching/pre-walk-briefing-audio")
    suspend fun getPreWalkBriefing(@Body request: PreRunBriefingRequest): PreRunBriefingResponse

    @POST("/api/coaching/start-run-audio")
    suspend fun getStartRunAudio(@Body request: StartRunAudioRequest): StartRunAudioResponse

    @POST("/api/coaching/start-walk-audio")
    suspend fun getStartWalkAudio(@Body request: StartRunAudioRequest): StartRunAudioResponse

    /**
     * Pre-generates Polly TTS audio for a batch of coaching trigger messages.
     * Called right after the coaching plan is fetched so all in-run cues are cached
     * locally before the run starts — ensuring zero-latency Polly audio mid-run.
     */
    @POST("/api/coaching/batch-tts")
    suspend fun batchGenerateTTS(@Body request: BatchTTSRequest): Response<BatchTTSResponse>

    @POST("/api/coaching/cadence-coaching")
    suspend fun getCadenceCoaching(@Body request: CadenceCoachingRequest): CadenceCoachingResponse

    @POST("/api/coaching/elite-coaching")
    suspend fun getEliteCoaching(@Body request: EliteCoachingRequest): EliteCoachingResponse

    @POST("/api/coaching/interval-coaching")
    suspend fun getIntervalCoaching(@Body request: IntervalCoachingRequest): IntervalCoachingResponse

    @GET("/api/group-runs")
    suspend fun getGroupRuns(@Query("my_groups") myGroups: Boolean? = null): GroupRunsResponse

    @GET("/api/group-runs/{id}")
    suspend fun getGroupRun(@Path("id") groupRunId: String): GroupRun

    @POST("/api/group-runs")
    suspend fun createGroupRun(@Body request: CreateGroupRunRequest): GroupRun

    /** Group run from the run setup screen: created at prepare, friends invited straight away. */
    @POST("/api/group-runs/now")
    suspend fun createGroupRunNow(@Body request: live.airuncoach.airuncoach.network.model.GroupRunNowRequest): live.airuncoach.airuncoach.network.model.GroupRunNowResponse

    @PUT("/api/group-runs/{id}")
    suspend fun updateGroupRun(
        @Path("id") groupRunId: String,
        @Body request: CreateGroupRunRequest
    ): GroupRun

    @POST("/api/group-runs/{id}/invite")
    suspend fun inviteFriendsToGroupRun(
        @Path("id") groupRunId: String,
        @Body request: InviteFriendsRequest
    ): Response<Unit>

    @POST("/api/group-runs/{id}/respond")
    suspend fun respondToGroupRun(
        @Path("id") groupRunId: String,
        @Body request: GroupRunRespondRequest
    ): GroupRun

    @POST("/api/group-runs/{id}/ready")
    suspend fun markReadyToStart(@Path("id") groupRunId: String): GroupRun

    @POST("/api/group-runs/{id}/start")
    suspend fun startGroupRun(@Path("id") groupRunId: String): GroupRun?

    /** This runner's app started recording the group run (idempotent — first start wins). */
    @POST("/api/group-runs/{id}/started")
    suspend fun markGroupRunStarted(@Path("id") groupRunId: String): GroupRun

    @POST("/api/group-runs/{id}/complete")
    suspend fun completeGroupRun(
        @Path("id") groupRunId: String,
        @Body request: GroupRunCompleteRequest
    ): GroupRun

    @GET("/api/group-runs/{id}/results")
    suspend fun getGroupRunResults(@Path("id") groupRunId: String): GroupRunResultsResponse

    /** Look up which group run a specific run session belongs to. Returns 404 if not a group run. */
    @GET("/api/group-runs/by-run/{runId}")
    suspend fun getGroupRunByRun(@Path("runId") runId: String): GroupRunLookupResponse

    @DELETE("/api/group-runs/{id}/leave")
    suspend fun leaveGroupRun(@Path("id") groupRunId: String): Response<Unit>

    @DELETE("/api/group-runs/{id}")
    suspend fun cancelGroupRun(@Path("id") groupRunId: String): Response<Unit>

    /** Generate AI post-run debrief comparing current user vs group */
    @POST("/api/group-runs/{id}/debrief")
    suspend fun getGroupRunDebrief(@Path("id") groupRunId: String): GroupRunDebriefResponse

    // ── Race Predictor ──────────────────────────────────────────────────────────
    /** Riegel formula race time predictions based on any run */
    @GET("/api/runs/{runId}/race-predictions")
    suspend fun getRacePredictions(@Path("runId") runId: String): RacePredictionsResponse

    // ── Training Load / Recovery ────────────────────────────────────────────────
    @GET("/api/fitness/current/{userId}")
    suspend fun getTrainingLoad(@Path("userId") userId: String): TrainingLoadResponse

    @GET("/api/events/grouped")
    suspend fun getEventsGrouped(): Map<String, List<Event>>

    @GET("/api/routes/{id}")
    suspend fun getRoute(@Path("id") routeId: String): Route

    @POST("/api/users/{id}/profile-picture")
    suspend fun uploadProfilePicture(@Path("id") userId: String, @Body request: UploadProfilePictureRequest): User

    @POST("/api/routes/generate-options")
    suspend fun generateAIRoutes(@Body request: RouteGenerationRequest): RouteGenerationResponse

    @POST("/api/routes/generate-intelligent")
    suspend fun generateIntelligentRoutes(@Body request: IntelligentRouteRequest): IntelligentRouteResponse

    @POST("/api/coaching/run-analysis")
    suspend fun getRunAnalysis(@Body request: RunAnalysisRequest): RunAnalysisResponse

    // AI analysis (new comprehensive flow)
    @GET("/api/runs/{id}/analysis")
    suspend fun getRunAnalysisRecord(@Path("id") runId: String): RunAnalysisRecord?

    @POST("/api/runs/{id}/analysis")
    suspend fun saveRunAnalysis(
        @Path("id") runId: String,
        @Body request: SaveRunAnalysisRequest
    ): RunAnalysisRecord

    @POST("/api/runs/{id}/comprehensive-analysis")
    suspend fun getComprehensiveRunAnalysis(
        @Path("id") runId: String,
        @Body request: ComprehensiveAnalysisRequest
    ): ComprehensiveAnalysisResponse

    @POST("/api/runs/{runId}/enrich-with-garmin-data")
    suspend fun enrichRunWithGarminData(@Path("runId") runId: String): RunSession

    /** Raw version — returns the full HTTP response so callers can inspect 202 Pending. */
    @POST("/api/runs/{runId}/enrich-with-garmin-data")
    suspend fun enrichRunWithGarminDataRaw(@Path("runId") runId: String): retrofit2.Response<RunSession>

    @POST("/api/runs/{id}/ai-insights")
    suspend fun getBasicRunInsights(
        @Path("id") runId: String,
        @Body request: Map<String, String> = emptyMap()
    ): BasicRunInsights

    @POST("/api/runs/{id}/freeform-analysis")
    suspend fun generateFreeformAnalysis(
        @Path("id") runId: String,
        @Body request: FreeformAnalysisRequest
    ): FreeformAnalysisResponse
    
    @GET("/api/runs/{id}/download-fit")
    suspend fun downloadRunAsFit(@Path("id") runId: String): retrofit2.Response<okhttp3.ResponseBody>
    
    @POST("/api/runs")
    suspend fun uploadRun(@Body request: UploadRunRequest): UploadRunResponse

    @POST("/api/runs/sync-progress")
    suspend fun updateRunProgress(@Body request: UpdateRunProgressRequest)
    
    @GET("/api/runs/{id}")
    suspend fun getRunById(@Path("id") runId: String): RunSession

    @DELETE("/api/runs/{runId}")
    suspend fun deleteRun(@Path("runId") runId: String)

    /** Compare 2–3 runs: overlays, splits, factors (+ cached AI analysis if any). */
    @POST("/api/run-compare")
    suspend fun compareRuns(@Body request: live.airuncoach.airuncoach.network.model.RunCompareRequest): live.airuncoach.airuncoach.network.model.RunCompareResponse

    /** The AI "why" for a comparison. A new one spends a post-run-analysis allowance. */
    @POST("/api/run-compare/analysis")
    suspend fun compareRunsAnalysis(@Body request: live.airuncoach.airuncoach.network.model.RunCompareRequest): live.airuncoach.airuncoach.network.model.RunCompareAnalysisResponse

    /** Trophy cabinet: every badge with progress and rarity (server/routes-badges.ts). */
    @GET("/api/badges")
    suspend fun getBadges(): live.airuncoach.airuncoach.network.model.BadgeCabinetResponse

    /** Badges this run earned, its personal bests and the closest badges still to get. */
    @GET("/api/runs/{id}/badges")
    suspend fun getRunBadges(@Path("id") runId: String): live.airuncoach.airuncoach.network.model.RunBadgesResponse

    /** Clears the "new" flag on badges (all of them when badgeIds is null). */
    @POST("/api/badges/seen")
    suspend fun markBadgesSeen(@Body request: live.airuncoach.airuncoach.network.model.MarkBadgesSeenRequest)

    @PATCH("/api/runs/{id}/rename")
    suspend fun renameRun(
        @Path("id") runId: String,
        @Body request: RenameRunRequest
    ): RunSession

    // "Forgot to stop" end trim — see server/routes-run-end-trim.ts
    @GET("/api/runs/{id}/end-trim")
    suspend fun getRunEndTrim(@Path("id") runId: String): RunEndTrimResponse

    @POST("/api/runs/{id}/end-trim/apply")
    suspend fun applyRunEndTrim(@Path("id") runId: String): RunEndTrimActionResponse

    @POST("/api/runs/{id}/end-trim/dismiss")
    suspend fun dismissRunEndTrim(@Path("id") runId: String): RunEndTrimResponse

    @POST("/api/runs/{id}/end-trim/undo")
    suspend fun undoRunEndTrim(@Path("id") runId: String): RunEndTrimActionResponse

    @PATCH("/api/runs/{id}/coaching-notes")
    suspend fun patchCoachingNotes(
        @Path("id") runId: String,
        @Body request: PatchCoachingNotesRequest
    ): Unit

    // Garmin OAuth
    @GET("/api/auth/garmin")
    suspend fun initiateGarminAuth(
        @Query("app_redirect") appRedirect: String,
        @Query("history_days") historyDays: Int = 30
    ): GarminAuthResponse
    
    @GET("/api/users/{userId}/runs")
    suspend fun getRunsForUser(@Path("userId") userId: String): List<RunSession>

    // ========== ROUTE MEMORY ENGINE ==========

    /**
     * Called at run start (first stable GPS fix) to detect known recurring routes.
     * Returns a Route Intelligence Packet if confidence ≥ 40%.
     * Non-blocking — failures are handled silently in the ViewModel.
     */
    @POST("/api/runs/recognize-route")
    suspend fun recognizeRoute(@Body request: RouteRecognitionRequest): RouteRecognitionResponse

    /** Returns all known (recurring) routes for the authenticated user. */
    @GET("/api/runs/known-routes")
    suspend fun getKnownRoutes(): List<Any>

    @GET("/api/users/{userId}/run-history-stats")
    suspend fun getRunHistoryStats(
        @Path("userId") userId: String,
        @Query("targetDistanceKm") targetDistanceKm: Double? = null
    ): RunHistoryStats

    // ========== FITNESS & FRESHNESS ==========
    
    @GET("/api/fitness/trend/{userId}")
    suspend fun getFitnessTrend(
        @Path("userId") userId: String,
        @Query("days") days: Int = 90
    ): FitnessTrend

    @GET("/api/fitness/current/{userId}")
    suspend fun getCurrentFitness(@Path("userId") userId: String): DailyFitness

    // ========== WEATHER ==========
    
    @GET("/api/weather")
    suspend fun getWeather(
        @Query("lat") latitude: Double,
        @Query("lng") longitude: Double
    ): BackendWeatherResponse

    // ========== WEATHER IMPACT ANALYSIS ==========
    
    @GET("/api/users/{userId}/weather-impact")
    suspend fun getWeatherImpact(@Path("userId") userId: String): WeatherImpactData

    // ========== SEGMENTS ==========
    
    @GET("/api/segments/nearby")
    suspend fun getNearbySegments(
        @Query("lat") latitude: Double,
        @Query("lng") longitude: Double,
        @Query("radius") radiusMeters: Int = 5000
    ): List<NearbySegment>

    @GET("/api/segments/{segmentId}")
    suspend fun getSegment(@Path("segmentId") segmentId: String): Segment

    @GET("/api/segments/{segmentId}/leaderboard")
    suspend fun getSegmentLeaderboard(
        @Path("segmentId") segmentId: String,
        @Query("period") period: String = "all_time" // all_time, year, month
    ): SegmentLeaderboard

    @POST("/api/segments/{segmentId}/efforts")
    suspend fun submitSegmentEffort(
        @Path("segmentId") segmentId: String,
        @Body effort: SegmentEffort
    )

    @POST("/api/segments")
    suspend fun createSegment(@Body segment: Segment): Segment

    @GET("/api/runs/{runId}/segments")
    suspend fun getSegmentsForRun(@Path("runId") runId: String): List<SegmentMatch>

    // ========== TRAINING PLANS ==========

    @POST("/api/training-plans/generate")
    suspend fun generateTrainingPlan(@Body request: GeneratePlanRequest): GeneratePlanResponse

    @GET("/api/plan-goal-match")
    suspend fun getPlanGoalMatch(
        @Query("goalType") goalType: String,
        @Query("goalId") goalId: String? = null,
        @Query("firstSessionStart") firstSessionStart: String = "tomorrow",
        @Query("tz") tz: String = java.util.TimeZone.getDefault().id,
        @Query("targetDate") targetDate: String? = null
    ): live.airuncoach.airuncoach.network.model.PlanGoalMatchResponse

    @GET("/api/training-plans/jobs/{jobId}")
    suspend fun getPlanJob(@Path("jobId") jobId: String): PlanJobResponse

    @GET("/api/training-plans/{userId}")
    suspend fun getUserTrainingPlans(
        @Path("userId") userId: String,
        @Query("status") status: String = "active"
    ): List<TrainingPlanSummary>

    @GET("/api/training-plans/details/{planId}")
    suspend fun getTrainingPlanDetails(@Path("planId") planId: String): TrainingPlanDetails

    // ── One-off AI sessions (server/routes-single-sessions.ts) ──────────────────
    @POST("/api/single-sessions")
    suspend fun createSingleSession(@Body body: live.airuncoach.airuncoach.network.model.CreateSingleSessionRequest): live.airuncoach.airuncoach.network.model.CreateSingleSessionResponse

    @GET("/api/single-sessions")
    suspend fun getSingleSessions(@Query("limit") limit: Int = 30): List<live.airuncoach.airuncoach.network.model.SingleSessionItem>

    @DELETE("/api/single-sessions/{workoutId}")
    suspend fun deleteSingleSession(@Path("workoutId") workoutId: String): retrofit2.Response<Unit>

    /** Suggested target paces for a setup-screen configured session ("Confirm session"). Free, no allowance. */
    @POST("/api/sessions/suggest-paces")
    suspend fun suggestSessionPaces(@Body body: live.airuncoach.airuncoach.network.model.SuggestPacesRequest): live.airuncoach.airuncoach.network.model.SuggestedPacesResponse

    /** The runner's open plan session today (or workout = null) — for the "count it / leave it open" prompt. */
    @GET("/api/plan-sessions/open-today")
    suspend fun getOpenPlanSessionToday(@Query("date") date: String? = null): live.airuncoach.airuncoach.network.model.OpenPlanSessionTodayResponse

    @GET("/api/training-plans/{planId}/today")
    suspend fun getTodayWorkout(
        @Path("planId") planId: String,
        @Query("timezone") timezone: String? = null
    ): TodayWorkoutResponse

    @GET("/api/training-plans/{planId}/progress")
    suspend fun getTrainingPlanProgress(@Path("planId") planId: String): TrainingPlanProgress

    @PUT("/api/training-plans/workouts/{workoutId}/complete")
    suspend fun completeWorkout(
        @Path("workoutId") workoutId: String,
        @Body request: CompleteWorkoutRequest
    ): Response<CompleteWorkoutResponse>

    @PUT("/api/training-plans/workouts/{workoutId}/skip")
    suspend fun skipWorkout(@Path("workoutId") workoutId: String): Response<Unit>

    @PUT("/api/training-plans/{planId}/reschedule-sessions")
    suspend fun rescheduleWeekSessions(
        @Path("planId") planId: String,
        @Body request: RescheduleSessionsRequest
    ): Response<RescheduleSessionsResponse>

    @PUT("/api/training-plans/{planId}/status")
    suspend fun updatePlanStatus(
        @Path("planId") planId: String,
        @Body request: Map<String, String>
    ): Response<Unit>

    @DELETE("/api/training-plans/{planId}")
    suspend fun deleteTrainingPlan(@Path("planId") planId: String): Response<Unit>

    // ── Training days (server/plan-training-days.ts) ──────────────────────────
    @PUT("/api/training-plans/{planId}/training-days")
    suspend fun changeTrainingDays(@Path("planId") planId: String, @Body request: TrainingDaysRequest): TrainingDaysResponse

    // ── Pause / resume (server/plan-pause.ts) ─────────────────────────────────
    @POST("/api/training-plans/{planId}/pause")
    suspend fun pausePlan(@Path("planId") planId: String, @Body request: PausePlanRequest): Response<Unit>

    @GET("/api/training-plans/{planId}/resume-preview")
    suspend fun getResumePreview(@Path("planId") planId: String): ResumePlanInfo

    @POST("/api/training-plans/{planId}/resume")
    suspend fun resumePlan(@Path("planId") planId: String): ResumePlanInfo

    // ── Rolling block generation ──────────────────────────────────────────────
    @GET("/api/training-plans/{planId}/block-status")
    suspend fun getBlockStatus(@Path("planId") planId: String): BlockStatus

    @POST("/api/training-plans/{planId}/next-block")
    suspend fun triggerNextBlock(@Path("planId") planId: String): Response<Map<String, String>>

    @POST("/api/training-plans/adaptations/{adaptationId}/accept")
    suspend fun acceptAdaptation(@Path("adaptationId") adaptationId: String): Response<AdaptationResponse>

    @POST("/api/training-plans/adaptations/{adaptationId}/decline")
    suspend fun declineAdaptation(@Path("adaptationId") adaptationId: String): Response<AdaptationResponse>

    @GET("/api/training-plans/{planId}/adaptations/pending")
    suspend fun getPendingAdaptations(@Path("planId") planId: String): PendingAdaptationsResponse

    /**
     * Get adaptations specific to a particular run record.
     * These are adaptations created as a result of analyzing this specific run.
     */
    @GET("/api/runs/{runId}/adaptations/pending")
    suspend fun getPendingAdaptationsByRunId(@Path("runId") runId: String): PendingAdaptationsResponse

    /**
     * Get adaptations specific to a particular planned workout.
     * These are adaptations created as a result of completing this specific workout.
     */
    @GET("/api/planned-workouts/{workoutId}/adaptations/pending")
    suspend fun getPendingAdaptationsByWorkoutId(@Path("workoutId") workoutId: String): PendingAdaptationsResponse

    // ========== NOTIFICATION PREFERENCES ==========

    @GET("/api/notification-preferences/{userId}")
    suspend fun getNotificationPreferences(@Path("userId") userId: String): NotificationPreferencesResponse

    @PUT("/api/notification-preferences/{userId}")
    suspend fun updateNotificationPreferences(
        @Path("userId") userId: String,
        @Body updates: Map<String, Boolean>
    ): Response<Unit>

    // ========== SOCIAL FEED ==========
    
    @GET("/api/feed")
    suspend fun getFeed(
        @Query("page") page: Int = 0,
        @Query("limit") limit: Int = 20
    ): List<FeedActivity>

    @POST("/api/feed/{activityId}/kudos")
    suspend fun giveKudos(@Path("activityId") activityId: String)

    @DELETE("/api/feed/{activityId}/kudos")
    suspend fun removeKudos(@Path("activityId") activityId: String)

    @POST("/api/feed/{activityId}/comments")
    suspend fun addComment(
        @Path("activityId") activityId: String,
        @Body comment: String
    ): ActivityComment

    @POST("/api/feed/post")
    suspend fun createPost(@Body activity: FeedActivity)

    // ========== CLUBS ==========
    
    @GET("/api/clubs")
    suspend fun getClubs(@Query("query") query: String?): List<Club>

    @GET("/api/clubs/{clubId}")
    suspend fun getClub(@Path("clubId") clubId: String): Club

    @POST("/api/clubs/{clubId}/join")
    suspend fun joinClub(@Path("clubId") clubId: String)

    @DELETE("/api/clubs/{clubId}/leave")
    suspend fun leaveClub(@Path("clubId") clubId: String)

    // ========== CHALLENGES ==========
    
    @GET("/api/challenges")
    suspend fun getChallenges(): List<Challenge>

    @POST("/api/challenges/{challengeId}/join")
    suspend fun joinChallenge(@Path("challengeId") challengeId: String)

    @GET("/api/challenges/{challengeId}/leaderboard")
    suspend fun getChallengeLeaderboard(@Path("challengeId") challengeId: String): List<ChallengeRank>

    // ========== HEATMAP ==========
    
    @GET("/api/heatmap/{userId}")
    suspend fun getPersonalHeatmap(
        @Path("userId") userId: String,
        @Query("startDate") startDate: String?,
        @Query("endDate") endDate: String?
    ): HeatmapData

    // ========== NOTIFICATIONS ==========
    
    @GET("/api/notifications")
    suspend fun getNotifications(): List<Notification>

    @PUT("/api/notifications/{notificationId}/read")
    suspend fun markNotificationRead(@Path("notificationId") notificationId: String)

    @PUT("/api/notifications/read-all")
    suspend fun markAllNotificationsRead()
    
    // ========== CONNECTED DEVICES & GARMIN ==========
    
    @GET("/api/connected-devices")
    @Headers("Cache-Control: no-cache")
    suspend fun getConnectedDevices(): List<ConnectedDevice>

    @POST("/api/connected-devices")
    suspend fun connectDevice(@Body request: Map<String, String>): ConnectedDevice
    
    @DELETE("/api/connected-devices/{deviceId}")
    suspend fun disconnectDevice(@Path("deviceId") deviceId: String)
    
    @GET("/api/auth/garmin")
    suspend fun startGarminAuth(@Query("app_redirect") appRedirect: String = "airuncoach://connected-devices"): String
    
    @POST("/api/garmin/wellness/sync")
    suspend fun syncGarminWellness(@Body date: Map<String, String> = emptyMap()): WellnessSyncResponse
    
    @POST("/api/garmin/upload-run")
    suspend fun uploadRunToGarmin(@Body request: GarminUploadRequest): GarminUploadResponse
    
    // Garmin Permissions Management
    @GET("/api/garmin/permissions")
    suspend fun getGarminPermissions(): GarminPermissionsResponse
    
    @POST("/api/garmin/reauthorize")
    suspend fun getGarminReauthorizationUrl(): GarminAuthUrlResponse
    
    @POST("/api/garmin/disconnect")
    suspend fun disconnectGarminDevice(): Unit

    // ========== SHARE RUN LINKS ==========
    @POST("/api/runs/{id}/share-link")
    suspend fun createShareLink(@Path("id") runId: String): ShareLinkResponse

    @GET("/api/shared-run/{token}")
    suspend fun getSharedRun(@Path("token") token: String): SharedRunResponse

    // ========== SHARE IMAGE CREATOR ==========
    @GET("/api/share/templates")
    suspend fun getShareTemplates(
        /** Set from My Data → Your year: only the year cards, no run stickers. */
        @Query("year") year: Int? = null,
        /** The run being shared: the server puts Session Ring first for a run with reps. */
        @Query("runId") runId: String? = null,
        /** 1 from the trophy cabinet: only the badge showcase cards. */
        @Query("badges") badges: Int? = null
    ): ShareTemplatesResponse

    /** Share video: start/join the render (same body as the preview); repeat until status is "ready". */
    @POST("/api/share/video")
    suspend fun requestShareVideo(@Body request: ShareImageRequest): ShareVideoStatus

    /** The finished share video (MP4), by the id POST /api/share/video returned. */
    @Streaming
    @GET("/api/share/video/{videoId}")
    suspend fun downloadShareVideo(@Path("videoId") videoId: String): okhttp3.ResponseBody

    /** My Data → Your year (server/routes-year-in-review.ts). No year = the server's pick. */
    @GET("/api/year-in-review")
    suspend fun getYearInReview(@Query("year") year: Int? = null): YearInReviewResponse

    @POST("/api/share/preview")
    suspend fun getSharePreview(@Body request: ShareImageRequest): SharePreviewResponse

    @POST("/api/share/generate")
    suspend fun generateShareImage(@Body request: ShareImageRequest): okhttp3.ResponseBody

    // ========== SUBSCRIPTIONS ==========

    /**
     * Verify a Google Play purchase and update the user's tier in the database.
     * Call this after every successful purchase acknowledgment, and also on
     * startup whenever the billing client finds an active subscription that is
     * not yet reflected in the database.
     */
    @POST("/api/subscriptions/verify-purchase")
    suspend fun verifyPurchase(@Body request: VerifyPurchaseRequest): VerifyPurchaseResponse

    // ========== USAGE & TIER LIMITS ==========

    @GET("/api/usage/current")
    suspend fun getCurrentUsage(): UsageResponse

    // ========== PROMO CODES ==========

    @POST("/api/promo-codes/redeem")
    suspend fun redeemPromoCode(@Body request: PromoCodeRequest): PromoCodeResponse

    @GET("/api/promo-codes/active-grants")
    suspend fun getActiveGrants(): Map<String, List<PromoGrant>>

    // ========== SESSION COACHING (Phase 1 — legacy) ==========
    
    @GET("/api/workouts/{workoutId}/session-instructions")
    suspend fun getSessionInstructions(@Path("workoutId") workoutId: String): SessionInstructionsResponse
    
    @POST("/api/coaching/session-events")
    suspend fun logCoachingEvent(@Body event: CoachingSessionEvent): Response<Unit>

    // ========== SESSION COACHING (Phase 2 — dynamic bespoke coaching) ==========

    /**
     * Generate (or return cached) bespoke SessionCoachingPlan for a workout.
     * Called at "Prepare Run" time. Returns phases, triggers, cueingStrategy.
     * Pass forceRegenerate=true to bypass cache.
     *
     * NOTE: body must be a concrete data class — Retrofit/Gson cannot serialize
     * wildcard types (Map<String, Any?>) at runtime.
     */
    @POST("/api/workouts/{workoutId}/prepare-coaching")
    suspend fun prepareSessionCoaching(
        @Path("workoutId") workoutId: String,
        @Query("force") forceRegenerate: Boolean = false,
        @Body body: PrepareCoachingRequest
    ): Response<PrepareCoachingResponse>

    /**
     * Fetch the current SessionCoachingPlan for a workout (read-only).
     * Returns 404 if not yet prepared.
     */
    @GET("/api/workouts/{workoutId}/coaching-plan")
    suspend fun getCoachingPlan(@Path("workoutId") workoutId: String): Response<CoachingPlanResponse>

    // ========== MY DATA - ANALYTICS & INSIGHTS ==========
    
    @GET("/api/my-data/personal-bests")
    suspend fun getMyDataPersonalBests(): Response<MyDataResponse>
    
    @GET("/api/my-data/statistics")
    suspend fun getMyDataStatistics(
        @Query("days") days: Int = 30,
        @Query("excludeStrava") excludeStrava: Boolean? = null
    ): Response<MyDataResponse>
    
    @GET("/api/my-data/trends")
    suspend fun getMyDataTrends(): Response<MyDataResponse>
    
    @GET("/api/my-data/detailed-trends")
    suspend fun getMyDataDetailedTrends(
        @Query("days") days: Int = 30
    ): Response<MyDataResponse>
    
    @GET("/api/my-data/all-time-stats")
    suspend fun getMyDataAllTimeStats(): Response<MyDataResponse>

    @GET("/api/my-data/coaching-summary")
    suspend fun getMyDataCoachingSummary(
        @Query("days") days: Int = 90
    ): Response<MyDataResponse>

    @GET("/api/my-data/runner-profile")
    suspend fun getMyDataRunnerProfile(): Response<MyDataResponse>

    // ── Feature Availability ────────────────────────────────────────────────
    
    @GET("/api/features/{featureName}/available")
    suspend fun checkFeatureAvailability(
        @Path("featureName") featureName: String
    ): live.airuncoach.airuncoach.viewmodel.FeatureAvailabilityResponse

    /**
     * Same endpoint for the AI-coaching km allowance. Separate return type because km usage is
     * fractional (45.7) and Gson refuses a decimal for [FeatureAvailabilityResponse]'s Int fields.
     */
    @GET("/api/features/aiCoachingKm/available")
    suspend fun checkCoachingQuota(): live.airuncoach.airuncoach.viewmodel.CoachingQuotaResponse

    // ========== STRAVA INTEGRATION ==========

    @POST("/api/strava/auth/authorize")
    suspend fun initiateStravaAuth(@Body body: Map<String, String> = emptyMap()): StravaAuthResponse

    /** Watch + phone demo videos for the Connected Devices tiles (public, published ones only). */
    @GET("/api/how-to-videos")
    suspend fun getHowToVideos(@Query("platform") platform: String = "android"): HowToVideosResponse

    // Force a fresh network fetch — bypass OkHttp's HTTP cache entirely.
    // Without this, OkHttp serves the last cached response (e.g. connected=false)
    // even after a successful OAuth callback, because the server's Cache-Control
    // header wasn't present in earlier responses already stored in the 50MB cache.
    @Headers("Cache-Control: no-cache, no-store")
    @GET("/api/strava/connection-status")
    suspend fun checkStravaConnection(): StravaConnectionStatus

    @POST("/api/strava/disconnect")
    suspend fun disconnectStrava(): Response<Unit>

    // DISABLED: Awaiting Strava write approval — publishing disabled temporarily
    // @POST("/api/runs/{runId}/publish-strava")
    // suspend fun publishRunToStrava(@Path("runId") runId: String): StravaPublishResponse

    @GET("/api/strava/activities")
    suspend fun getStravaActivities(): StravaActivitiesResponse

    @POST("/api/strava/import-history")
    suspend fun importStravaHistory(): StravaImportHistoryResponse

    /** One-off run history import from Health Connect (routes-health-import.ts), ≤ 25 per call. */
    @POST("/api/runs/import-health")
    suspend fun importHealthRuns(@Body body: HealthImportRequest): HealthImportResponse

    /** App-side actions for the user_activity log — see UserActivityReporter. */
    @POST("/api/user-activity")
    suspend fun reportUserActivity(@Body body: Map<String, @JvmSuppressWildcards Any?>): okhttp3.ResponseBody

    /**
     * Request a fresh 365-day companion JWT for the watch.
     * Called by the phone on every app open / watch connect, so the token on
     * the watch is silently renewed and the 1-year expiry is never reached in practice.
     */
    @POST("/api/garmin-companion/refresh-watch-token")
    suspend fun refreshWatchToken(@Body body: RefreshWatchTokenRequest): RefreshWatchTokenResponse

    /** Check whether the authenticated user has an active Garmin companion watch session. */
    @GET("/api/garmin-companion/session/active")
    suspend fun getGarminCompanionSession(): GarminCompanionSessionResponse

    /**
     * The user's single most-recent companion session regardless of status (active/paused/
     * completed/abandoned), for OS-kill recovery — see RunTrackingService.handleNullIntentRespawn.
     * Unlike [getGarminCompanionSession] above (active-only, used for the normal "Prepare for
     * Watch" ID-caching flow), this is deliberately status-agnostic so recovery can tell an
     * in-progress watch session apart from one that already finished while the phone was dead.
     */
    @GET("/api/garmin-companion/session/recoverable")
    suspend fun getRecoverableGarminCompanionSession(): GarminRecoverableSessionResponse

    // ========== LIVE RUN SESSIONS ==========
    
    /**
     * Get live session data for a runner.
     * Observers use this to view real-time location, pace, distance, and metrics.
     * @param sessionId The live session ID
     */
    @GET("/api/live-sessions/{sessionId}")
    suspend fun getLiveSession(@Path("sessionId") sessionId: String): live.airuncoach.airuncoach.viewmodel.LiveSessionApiResponse

    /**
     * Get the current active live session for a user.
     * Used to retrieve session ID after a run starts.
     */
    @GET("/api/users/{userId}/live-session")
    suspend fun getUserLiveSession(@Path("userId") userId: String): ObserveSessionData?

    // Observer endpoint - public access (no auth required) for non-registered users to watch live runs
    @GET("/api/observe/{token}")
    suspend fun getObserveSession(@Path("token") token: String): ObserveSessionResponse

    /**
     * Create a new live tracking session for the runner.
     * Must be called when a live tracking run starts, before inviting observers.
     * Returns the session ID used for all subsequent live tracking calls.
     */
    @POST("/api/live-sessions")
    suspend fun createLiveSession(@Body body: CreateLiveSessionRequest): CreateLiveSessionResponse

    /**
     * Invite an observer to watch a live run session.
     * Can invite by friendId (registered user) or email (any email address).
     *
     * @param sessionId The live session ID
     * @param body Contains either friendId or email
     * @return Response with success status
     */
    @POST("/api/live-sessions/{sessionId}/invite-observer")
    suspend fun inviteObserver(
        @Path("sessionId") sessionId: String,
        @Body body: InviteObserverRequest
    ): InviteObserverResponse

    /**
     * Mark the current user as actively viewing a live session.
     * Called when an observer opens the ObserverRunSessionScreen.
     * The server increments the session's active viewer count.
     */
    @POST("/api/live-sessions/{sessionId}/join")
    suspend fun joinLiveSession(@Path("sessionId") sessionId: String): JoinLiveSessionResponse

    /**
     * Invite a friend to participate in a group run session.
     * Sends push notification to the participant.
     *
     * @param sessionId The live session ID
     * @param body Contains the participantId (friend's user ID)
     * @return Response with success status
     */
    @POST("/api/live-sessions/{sessionId}/invite-participant")
    suspend fun inviteGroupRunParticipant(
        @Path("sessionId") sessionId: String,
        @Body body: InviteParticipantRequest
    ): InviteParticipantResponse

    /**
     * Sync live session state to the server.
     * Called when the run starts (to set hasStarted=true) and periodically during the run
     * to push GPS position and metrics to observers.
     *
     * @param body Contains sessionId plus any fields to update (hasStarted, location, metrics, etc.)
     */
    @PUT("/api/live-sessions/sync")
    suspend fun syncLiveSession(@Body body: SyncLiveSessionRequest): live.airuncoach.airuncoach.viewmodel.LiveSessionApiResponse

    /**
     * Validate an observer invitation token and check if the live session is still active.
     * Used by non-registered observers to verify they can watch a run.
     *
     * @param body Contains the invitation token from the email
     * @return Session info if valid and active, error if expired/invalid/ended
     */
    @POST("/api/observer-invitations/validate")
    suspend fun validateObserverInvitation(@Body body: ValidateObserverInvitationRequest): ValidateObserverInvitationResponse

    /**
     * Version check — called at startup (no auth required).
     * Returns latest Android and Garmin companion app versions so the app can
     * prompt for updates without a Play Store poll.
     */
    @GET("/api/app/version-check")
    suspend fun checkAppVersion(): AppVersionCheckResponse
}

data class RefreshWatchTokenRequest(
    val deviceId: String? = null,
    val deviceModel: String? = null
)

data class RefreshWatchTokenResponse(
    val token: String,
    val expiresIn: Long
)

data class GarminCompanionSession(
    // Raw Drizzle row (garminCompanionSessions table) — camelCase, same as every other
    // response in the /api/garmin-companion/* family (session/start, session/link, etc.).
    // There is no `is_active` field server-side; liveness is the `status` string.
    val sessionId: String,
    val userId: String? = null,
    val startedAt: String? = null,
    val status: String? = null,
    val activityType: String? = null,
    // Populated once the session has ended (status == "completed") and its run record was
    // created — lets OS-kill recovery hand off directly to an already-saved run instead of
    // uploading a duplicate. Null for active/paused sessions.
    val runId: String? = null
) {
    val isActive: Boolean get() = status == "active"
    val resolvedActivityType: String? get() = activityType
}

data class GarminCompanionSessionResponse(
    val session: GarminCompanionSession? = null,
    @SerializedName("has_active_session") val hasActiveSession: Boolean = false
)

/** One `garmin_realtime_data` row — the watch's most recent independently-streamed data point. */
data class GarminRealtimeDataPoint(
    val heartRate: Int? = null,
    val cadence: Int? = null,
    val pace: Float? = null,
    val cumulativeDistance: Float? = null, // meters
    val cumulativeAscent: Float? = null,
    val cumulativeDescent: Float? = null,
    val elapsedTime: Int? = null, // seconds
    val isPaused: Boolean? = null,
    val activityType: String? = null
)

data class GarminRecoverableSessionResponse(
    val session: GarminCompanionSession? = null,
    val latest: GarminRealtimeDataPoint? = null
)

// Observer session response - returned by GET /api/observe/{token}
data class ObserveSessionResponse(
    val sessionData: ObserveSessionData,
    val isExpired: Boolean
)

data class ObserveSessionData(
    val id: String,
    val userId: String,
    val runnerName: String,
    val currentLat: Double? = null,
    val currentLng: Double? = null,
    val distanceCovered: Double = 0.0,
    val elapsedTime: Int = 0,
    val currentPace: String? = null,
    val currentHeartRate: Int? = null,
    val hasStarted: Boolean = false,
    val isActive: Boolean = true,
    val startedAt: Long? = null,
    val routeId: String? = null,
    val gpsTrack: List<GpsPoint>? = null
)

data class GpsPoint(
    val lat: Double,
    val lng: Double,
    val timestamp: Long,
    val altitude: Double? = null
)

// POST /api/support/contact — in-app "Get Support" ticket
data class SupportRequest(
    val subject: String,
    val message: String,
    val platform: String = "android",
    val appVersion: String? = null,
    val deviceInfo: String? = null,
    val name: String? = null,       // optional — server fills from the signed-in account
    val email: String? = null
)

data class SupportRequestResponse(
    val ok: Boolean = false,
    val error: String? = null
)

// Request body for creating a new live tracking session
data class CreateLiveSessionRequest(
    val runnerName: String     // Display name shown to observers
)

// Response from creating a live tracking session
data class CreateLiveSessionResponse(
    val id: String,            // The live session ID — use for all subsequent invite calls
    val success: Boolean,
    val error: String? = null
)

// Response from joining a live session as an observer
data class JoinLiveSessionResponse(
    val success: Boolean,
    val viewerCount: Int? = null,
    val error: String? = null
)

// Request body for syncing live session state (runner → server → observers)
data class SyncLiveSessionRequest(
    val sessionId: String,
    val hasStarted: Boolean? = null,
    val isActive: Boolean? = null,
    val currentLat: Double? = null,
    val currentLng: Double? = null,
    val distanceCovered: Double? = null,
    val elapsedTime: Int? = null,
    val currentPace: String? = null,
    val currentHeartRate: Int? = null,
    val isPaused: Boolean? = null,      // Runner paused/resumed — observers show a "Paused" state
    val resultRunId: String? = null,    // The uploaded `runs` id, sent once after the run's upload succeeds
    // The last few AI coaching cues spoken to the runner ({time: elapsed ms, message}) so
    // observers can read what the runner is hearing. Text only; capped server-side at 10.
    val recentCoachingNotes: List<live.airuncoach.airuncoach.domain.model.AiCoachingNote>? = null
)

// Request body for inviting observers to a live session
data class InviteObserverRequest(
    val friendId: String? = null,  // User ID of a registered friend
    val email: String? = null       // Email address (can be registered or non-registered user)
)

// Response from inviting an observer
data class InviteObserverResponse(
    val success: Boolean,
    val type: String? = null,       // "registered" or "email"
    val pushSent: Boolean = false,
    val emailSent: Boolean = false,
    val error: String? = null
)

// Request body for inviting a group run participant
data class InviteParticipantRequest(
    val participantId: String
)

// Response from inviting a group run participant
data class InviteParticipantResponse(
    val success: Boolean,
    val pushSent: Boolean = false,
    val error: String? = null
)

// Request body for validating observer invitation token
data class ValidateObserverInvitationRequest(
    val token: String
)

// Response from validating observer invitation
data class ValidateObserverInvitationResponse(
    val success: Boolean,
    val sessionId: String? = null,
    val runnerId: String? = null,
    val runnerName: String? = null,
    val hasStarted: Boolean? = null,
    val status: String? = null,  // "waiting" or "running" or null if error
    val error: String? = null
)

/**
 * Generic response wrapper for My Data endpoints
 */
data class MyDataResponse(
    val success: Boolean = true,
    val data: Map<String, Any> = emptyMap(),
    val message: String? = null
)

// ========== STRAVA RESPONSE MODELS ==========

data class StravaAuthResponse(
    val authUrl: String,
    val state: String
)

data class StravaConnectionStatus(
    val connected: Boolean,
    val athleteName: String? = null,
    val athleteId: String? = null,
    val lastSync: String? = null,
    val tokenExpired: Boolean = false
)

data class StravaPublishResponse(
    val success: Boolean,
    val activityId: String? = null,
    val stravaUrl: String? = null,
    val error: String? = null
)

data class StravaActivitiesResponse(
    val activities: List<StravaActivityData> = emptyList()
)

data class StravaActivityData(
    val id: String,
    val name: String,
    val distance: Double,
    val duration: Int,
    val completedAt: String,
    val stravaUrl: String,
    val stravaId: String
)

data class HealthImportTrackPoint(
    val latitude: Double,
    val longitude: Double,
    val altitude: Double?,
    val timestamp: Long,
)

data class HealthImportWorkout(
    val externalId: String,
    val activityType: String,          // "run" | "walk"
    val startTime: String,             // ISO 8601
    val endTime: String,
    val durationSeconds: Long,
    val distanceMeters: Double,
    val avgHeartRate: Int? = null,
    val maxHeartRate: Int? = null,
    val calories: Int? = null,
    val elevationGainMeters: Double? = null,
    val cadence: Int? = null,
    val sourceApp: String? = null,
    val sourceName: String? = null,
    val gpsTrack: List<HealthImportTrackPoint>? = null,
)

data class HealthImportRequest(
    val source: String = "health_connect",
    val workouts: List<HealthImportWorkout>,
)

data class HealthImportResponse(
    val success: Boolean,
    val imported: Int = 0,
    val duplicates: Int = 0,
    val invalid: Int = 0,
    val error: String? = null,
    val code: String? = null,
)

data class StravaImportHistoryResponse(
    val success: Boolean,
    val imported: Int = 0,
    val skipped: Int = 0,
    val message: String? = null,
    val error: String? = null
)



/**
 * Heatmap data structure
 */
data class HeatmapData(
    val points: List<HeatmapPoint>,
    val bounds: MapBounds
)

data class HeatmapPoint(
    val latitude: Double,
    val longitude: Double,
    val intensity: Float  // 0.0 to 1.0
)

data class MapBounds(
    val north: Double,
    val south: Double,
    val east: Double,
    val west: Double
)
