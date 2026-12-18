import { sql } from "drizzle-orm";
import { pgTable, text, varchar, boolean, real, integer, timestamp, jsonb, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// Users table
export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: text("email").notNull().unique(),
  password: text("password").notNull(),
  name: text("name").notNull(),
  dob: text("dob"),
  gender: text("gender"),
  height: text("height"),
  weight: text("weight"),
  // true once the runner saved weight with the apps' lb/kg toggle (value is definitely kg).
  // false = entered in the old kg-only field, where US runners often typed pounds — only then
  // may parseWeightKg() infer pounds from an implausible BMI. Never guess for confirmed values.
  weightUnitConfirmed: boolean("weight_unit_confirmed").notNull().default(false),
  fitnessLevel: text("fitness_level"),
  desiredFitnessLevel: text("desired_fitness_level"),
  coachName: text("coach_name").default("AI Coach"),
  profilePic: text("profile_pic"),
  createdAt: timestamp("created_at").defaultNow(),
  // Platform of the app the user most recently registered or logged in from — "ios" | "android".
  // Set on both POST /api/auth/register and POST /api/auth/login; null for accounts that predate
  // this column or haven't logged in again since it was added.
  deviceSource: text("device_source"),
  // Handset the account was last seen on. Captured on register and refreshed on every login,
  // because OS-level behaviour varies enormously by manufacturer — an OPPO/ColorOS device
  // killing the app in the background made watch-paired runs unreliable for a beta tester in a
  // way that never reproduced on other hardware, and there was no way to see how many users
  // were exposed to it. Latest device rather than a history: the question is "what are our
  // users on", not "what have they ever used".
  deviceManufacturer: text("device_manufacturer"), // "OPPO", "Samsung", "Apple"
  deviceModel: text("device_model"),               // "CPH2695", "iPhone15,2"
  deviceOsVersion: text("device_os_version"),      // "14", "17.5"
  deviceAppVersion: text("device_app_version"),    // app version that last signed in
  deviceLastSeenAt: timestamp("device_last_seen_at"),
  isAdmin: boolean("is_admin").default(false),
  coachGender: text("coach_gender").default("female"),   // new runners: American female (Daniel, 2026-12-01)
  coachAccent: text("coach_accent").default("American"),
  coachTone: text("coach_tone").default("energetic"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  subscriptionTier: text("subscription_tier"),
  subscriptionStatus: text("subscription_status"),
  entitlementType: text("entitlement_type"),
  entitlementExpiresAt: timestamp("entitlement_expires_at"),
  // Orthogonal to subscriptionTier — a user on any tier's "no AI Plans" SKU has this false.
  // Every existing tier-string comparison (subscriptionTier === "lite" etc.) is unaffected;
  // only AI training-plan generation consults this flag.
  aiPlansEnabled: boolean("ai_plans_enabled").default(true),
  distanceMinKm: real("distance_min_km").default(0),
  distanceMaxKm: real("distance_max_km").default(50),
  // How many decimal places the target-distance control accepts (0–3). 0 and 1 keep the
  // slider; 2 and 3 replace it with a numeric field, since a slider can't express 21.0975 km.
  // Superseded the boolean distance_decimals_enabled (see migrations/add_target_distance_decimals.sql).
  targetDistanceDecimals: integer("target_distance_decimals").default(0),
  userCode: text("user_code").unique(),
  shortUserId: text("short_user_id").unique(), // 8-digit numeric ID for friend sharing (e.g., "12345678")
  // First-occurrence timestamps for the onboarding feature tour (OnboardingTourScreen) — null
  // means the user has never done that step. Set once and preserved on repeat visits (a user
  // can retake the tour from Profile later, but this tracks the FIRST start/completion so
  // "who is and isn't using it" reads as adoption, not a running total). "Started" = the tour
  // screen was actually reached (not just the onboarding button tapped); "completed" = the
  // user reached the natural end (tapped "Get Started"), not Skip at any point.
  onboardingTourStartedAt: timestamp("onboarding_tour_started_at"),
  onboardingTourCompletedAt: timestamp("onboarding_tour_completed_at"),
  // How far the tour got and how it ended — answers "started but never completed: did they
  // skip, close the app, or is it still in progress?" Step 0 = the watch-choice screen,
  // 1..totalSteps = the paged tour (see tourStepName in OnboardingTourScreen.kt/.swift for
  // the step vocabulary). furthestStep is a running max across attempts; skippedAt is
  // write-once like the timestamps above; lastEvent/lastEventAt always reflect the most
  // recent event ('started' | 'step' | 'left' | 'skipped' | 'completed') — 'left' = the app
  // was backgrounded/closed mid-tour. No completedAt, no skippedAt and lastEvent in
  // ('started','step','left') = abandoned (or the process was killed before 'left' sent).
  onboardingTourFurthestStep: integer("onboarding_tour_furthest_step"),
  onboardingTourTotalSteps: integer("onboarding_tour_total_steps"),
  onboardingTourFurthestStepName: text("onboarding_tour_furthest_step_name"),
  onboardingTourLastEvent: text("onboarding_tour_last_event"),
  onboardingTourLastEventAt: timestamp("onboarding_tour_last_event_at"),
  onboardingTourSkippedAt: timestamp("onboarding_tour_skipped_at"),
  onboardingTourSkippedAtStep: integer("onboarding_tour_skipped_at_step"),
  // How this user was acquired, on the user row itself rather than only in guest_tour_sessions.
  // 'guest_tour' = the install signed up after taking the pre-login "Take a Tour" (stamped by
  // markGuestTourConverted() in routes-guest-tour.ts from the register handler); NULL = a
  // direct sign-up, or an account created before 2026-09-20. Write-once — never overwritten.
  // guestTourDeviceId joins back to guest_tour_sessions.device_id for the full tour detail
  // (how far they got, completed vs skipped, the device they toured on).
  acquisitionSource: text("acquisition_source"),
  guestTourDeviceId: text("guest_tour_device_id"),
  guestTourConvertedAt: timestamp("guest_tour_converted_at"),
  // When the user finished the onboarding SCREENS (distinct from the optional feature tour
  // above). Completion was previously inferred only from local SharedPreferences/UserDefaults
  // flags that live on the device and are cleared by unrelated actions, so "who never finished
  // onboarding" was not a question the backend could answer — which is exactly why a cohort of
  // users with no fitness level went unnoticed. Server-stamped and write-once.
  onboardingCompletedAt: timestamp("onboarding_completed_at"),
  // In-Run AI Coaching feature preferences (all default to enabled)
  coachPaceEnabled: boolean("coach_pace_enabled").default(true),
  coachNavigationEnabled: boolean("coach_navigation_enabled").default(true),
  coachElevationEnabled: boolean("coach_elevation_enabled").default(true),
  coachHeartRateEnabled: boolean("coach_heart_rate_enabled").default(true),
  coachCadenceStrideEnabled: boolean("coach_cadence_stride_enabled").default(true),
  coachKmSplitsEnabled: boolean("coach_km_splits_enabled").default(true),
  coachStruggleEnabled: boolean("coach_struggle_enabled").default(true),
  coachMotivationalEnabled: boolean("coach_motivational_enabled").default(true),
  coachHalfKmCheckInEnabled: boolean("coach_half_km_check_in_enabled").default(true),
  coachKmSplitIntervalKm: integer("coach_km_split_interval_km").default(1),
  fcmToken: text("fcm_token"), // Firebase Cloud Messaging token for push notifications
  
  // Athletic profile for dynamic session coaching
  athleticGrade: text("athletic_grade"), // "beginner", "intermediate", "advanced", "elite"
  previousRunsCount: integer("previous_runs_count").default(0),
  averageWeeklyMileage: real("average_weekly_mileage").default(0),
  priorRaceExperience: text("prior_race_experience"), // "none", "local", "national", "elite"
  injuryHistory: jsonb("injury_history"), // [{date, type, resolved}]
  allowAiToneAdaptation: boolean("allow_ai_tone_adaptation").default(true), // Let AI adjust tone per session

  // Garmin Watch App (Connect IQ) tracking
  hasGarminWatchApp: boolean("has_garmin_watch_app").default(false), // TRUE if user has downloaded the Garmin companion IQ app
  garminWatchAppFirstSeenAt: timestamp("garmin_watch_app_first_seen_at"),   // When they first authenticated from the watch
  garminWatchAppLastSeenAt: timestamp("garmin_watch_app_last_seen_at"),     // Most recent companion auth
  garminWatchAppVersion: text("garmin_watch_app_version"),                   // Last-reported IQ app version
  // Last time an app said this runner has a heart-rate watch paired (plan-generation request,
  // server/hr-source.ts). Without any heart-rate source plans get effort targets, not HR zones.
  heartRateDeviceReportedAt: timestamp("heart_rate_device_reported_at"),

  // Session type preference
  defaultSessionType: text("default_session_type").default("run"), // "run" | "walk" | "interval" — user's preferred activity type

  // ── Trial / Subscription lifecycle ───────────────────────────────────────
  // Set to created_at + 14 days on account creation.
  // Free-tier users are hard-blocked after this date until they upgrade.
  // Null-safe: if missing (legacy accounts before this migration), the server
  // computes it on-the-fly from created_at.
  trialExpiresAt: timestamp("trial_expires_at"),

  // ── Email verification ────────────────────────────────────────────────────
  // New accounts are created unverified. A 6-digit OTP is emailed; the user
  // must enter it in-app before they can log in. Existing/legacy accounts
  // have this defaulted to true so they are not affected.
  emailVerified: boolean("email_verified").default(false),
  emailVerificationToken: text("email_verification_token"),     // Hashed OTP
  emailVerificationExpiry: timestamp("email_verification_expiry"), // OTP expiry (24h)

  // ── Localization & Timezone ──────────────────────────────────────────────
  // ISO 4217 currency code inferred from the user's device timezone on login.
  // Used to display the correct local price on the subscription screen.
  // Run migration: ADD_CURRENCY_TO_USERS.sql
  currency: text("currency").default("USD"),
  
  // IANA timezone identifier (e.g., "America/Los_Angeles", "Europe/London")
  // Inferred from device timezone at signup/login.
  // Used for scheduling, session timing, and future localization features.
  timezone: text("timezone").default("UTC"),
  
  // ISO 3166-1 alpha-2 country code (e.g., "US", "GB", "CA")
  // Inferred from device timezone at signup/login.
  // Used for regulatory compliance, content localization, and feature availability.
  country: text("country").default("US"),
});

// Friends table
export const friends = pgTable("friends", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  friendId: varchar("friend_id").notNull().references(() => users.id),
  status: text("status").default("pending"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Friend Requests table
export const friendRequests = pgTable("friend_requests", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  requesterId: varchar("requester_id").notNull().references(() => users.id),
  addresseeId: varchar("addressee_id").notNull().references(() => users.id),
  status: text("status").notNull().default("pending"),
  message: text("message"),
  createdAt: timestamp("created_at").defaultNow(),
  respondedAt: timestamp("responded_at"),
});

// Routes table
export const routes = pgTable("routes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  name: text("name"),
  distance: real("distance").notNull(),
  difficulty: text("difficulty").notNull(),
  startLat: real("start_lat").notNull(),
  startLng: real("start_lng").notNull(),
  endLat: real("end_lat"),
  endLng: real("end_lng"),
  waypoints: jsonb("waypoints"),
  elevation: real("elevation"),
  estimatedTime: integer("estimated_time"),
  terrainType: text("terrain_type"),
  createdAt: timestamp("created_at").defaultNow(),
  polyline: text("polyline"),
  elevationGain: real("elevation_gain"),
  elevationLoss: real("elevation_loss"),
  elevationProfile: jsonb("elevation_profile"),
  startLocationLabel: text("start_location_label"),
  isFavorite: boolean("is_favorite").default(false),
  lastStartedAt: timestamp("last_started_at"),
  maxInclinePercent: real("max_incline_percent"),
  maxInclineDegrees: real("max_incline_degrees"),
  maxDeclinePercent: real("max_decline_percent"),
  maxDeclineDegrees: real("max_decline_degrees"),
  turnInstructions: jsonb("turn_instructions"),
  source: text("source").default("ai"),
  sourceRunId: varchar("source_run_id"),
});

// Events table
export const events = pgTable("events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()::text`),
  name: text("name").notNull(),
  description: text("description"),
  eventType: text("event_type").notNull().default("parkrun"),
  country: text("country").notNull(),
  city: text("city"),
  routeId: varchar("route_id").notNull().references(() => routes.id),
  distance: real("distance"),
  difficulty: text("difficulty").default("moderate"),
  startLat: real("start_lat"),
  startLng: real("start_lng"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow(),
  scheduleType: text("schedule_type").default("recurring"),
  specificDate: timestamp("specific_date"),
  recurrencePattern: text("recurrence_pattern"),
  dayOfWeek: integer("day_of_week"),
  dayOfMonth: integer("day_of_month"),
  sourceRunId: varchar("source_run_id"),
  createdByUserId: varchar("created_by_user_id").notNull(),
});

// Runs table
export const runs = pgTable("runs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  routeId: varchar("route_id").references(() => routes.id),
  externalId: varchar("external_id"), // Garmin activity ID, Strava activity ID, etc.
  externalSource: varchar("external_source"), // 'garmin', 'strava', 'coros', etc.
  distance: real("distance").notNull(),
  duration: integer("duration").notNull(),
  avgPace: text("avg_pace"),
  avgHeartRate: integer("avg_heart_rate"),
  maxHeartRate: integer("max_heart_rate"),
  calories: integer("calories"),
  cadence: integer("cadence"),
  elevation: real("elevation"),
  difficulty: text("difficulty"),
  startLat: real("start_lat"),
  startLng: real("start_lng"),
  gpsTrack: jsonb("gps_track"),
  heartRateData: jsonb("heart_rate_data"),
  paceData: jsonb("pace_data"),
  aiInsights: text("ai_insights"),
  aiCoachingNotes: jsonb("ai_coaching_notes"),
  completedAt: timestamp("completed_at").defaultNow(),
  weatherData: jsonb("weather_data"),
  groupRunId: varchar("group_run_id"),
  name: text("name"),
  aiCoachEnabled: boolean("ai_coach_enabled"),
  runDate: text("run_date"),
  runTime: text("run_time"),
  elevationGain: real("elevation_gain"),
  elevationLoss: real("elevation_loss"),
  eventId: varchar("event_id").references(() => events.id),
  // New columns for analytics
  tss: integer("tss").default(0), // Training Stress Score
  gap: varchar("gap"), // Grade Adjusted Pace
  isPublic: boolean("is_public").default(true), // Social sharing
  strugglePoints: jsonb("struggle_points"), // Array of struggle point data
  kmSplits: jsonb("km_splits"), // Kilometer splits data
  minHeartRate: integer("min_heart_rate"), // Minimum HR
  terrainType: text("terrain_type"), // Terrain classification
  userComments: text("user_comments"), // Post-run user comments
  // Run goals for target tracking
  targetDistance: real("target_distance"), // User's target distance in km
  targetTime: integer("target_time"), // User's target time in milliseconds
  wasTargetAchieved: boolean("was_target_achieved"), // Whether target was met
  // Garmin upload tracking (two-way sync)
  uploadedToGarmin: boolean("uploaded_to_garmin").default(false), // TRUE if uploaded to Garmin Connect
  garminActivityId: varchar("garmin_activity_id"), // Garmin activity ID if uploaded
  hasGarminData: boolean("has_garmin_data").default(false), // TRUE if enriched with Garmin data

  // Extended metrics for detailed run data
  maxSpeed: real("max_speed"), // m/s
  avgSpeed: real("avg_speed"), // m/s
  movingTime: integer("moving_time"), // seconds
  elapsedTime: integer("elapsed_time"), // seconds  
  maxCadence: integer("max_cadence"), // spm
  avgStrideLength: real("avg_stride_length"), // meters
  minElevation: real("min_elevation"), // meters
  maxElevation: real("max_elevation"), // meters
  steepestIncline: real("steepest_incline"), // percent
  steepestDecline: real("steepest_decline"), // percent
  activeCalories: integer("active_calories"), // kcal
  restingCalories: integer("resting_calories"), // kcal
  estSweatLoss: real("est_sweat_loss"), // liters
  
  // Route Memory Engine — matched known route at run start
  knownRouteId: varchar("known_route_id"),
  // Phased sessions: the timeline as run [{label, kind, rep, startSec, endSec, startM, endM, targetPaceMinSec?, targetPaceMaxSec?}]
  // (Android SessionPhaseRecord / iOS SessionPhaseRecord). Drives the summary's session chart.
  sessionPhases: jsonb("session_phases"),        // FK to known_routes.id (set after route recognition)
  routeConfidence: real("route_confidence"),       // 0.0–1.0 confidence score at run start

  // Training plan context (if this run is part of a coached plan)
  linkedWorkoutId: varchar("linked_workout_id"), // ID of the planned workout this run executes
  linkedPlanId: varchar("linked_plan_id"), // ID of the training plan this run belongs to
  planProgressWeek: integer("plan_progress_week"), // Which week of the plan (1-12)
  planProgressWeeks: integer("plan_progress_weeks"), // Total weeks in the plan
  workoutType: varchar("workout_type"), // "easy", "tempo", "intervals", "long_run", etc.
  workoutIntensity: varchar("workout_intensity"), // "z1", "z2", "z3", "z4", "z5"
  workoutDescription: text("workout_description"), // Human-readable workout description
  
  // Run timing (startedAt is the actual run start; completedAt is when it finished)
  startedAt: timestamp("started_at"),              // Actual start of the run (from device clock)
  // Step count for the run (calculated from cadence × duration if step counter unavailable)
  totalSteps: integer("total_steps"),              // Total steps taken during the run

  // ── Running Dynamics (from Garmin companion watch) ────────────────────────
  // These biomechanical metrics are streamed in real-time from the watch
  // and stored as averages for run summary analysis and graphs
  avgGroundContactTime: real("avg_ground_contact_time"),    // ms – avg foot contact per step (200-300ms normal)
  minGroundContactTime: real("min_ground_contact_time"),    // ms – best (lowest) GCT during run
  maxGroundContactTime: real("max_ground_contact_time"),    // ms – worst (highest) GCT during run
  avgGroundContactBalance: real("avg_ground_contact_balance"), // % – left/right symmetry (50% = perfect)
  avgVerticalOscillation: real("avg_vertical_oscillation"), // cm – avg torso bounce per step (6-8cm efficient)
  maxVerticalOscillation: real("max_vertical_oscillation"), // cm – worst bounce reading
  avgVerticalRatio: real("avg_vertical_ratio"),             // % – oscillation / stride ratio (8-10% efficient)
  minStrideLength: real("min_stride_length"),               // m  – shortest stride (e.g. steep uphill)
  maxStrideLength: real("max_stride_length"),               // m  – longest stride

  // ── Training Effect & Recovery (from Garmin) ──────────────────────────────
  aerobicTrainingEffect: real("aerobic_training_effect"),   // 0-5 (aerobic load)
  anaerobicTrainingEffect: real("anaerobic_training_effect"),// 0-5 (anaerobic load)
  trainingEffectLabel: text("training_effect_label"),        // "Recovery" | "Base" | "Tempo" | "Threshold" | "VO2 Max"
  recoveryTimeMinutes: integer("recovery_time_minutes"),     // minutes until fully recovered
  vo2MaxEstimate: real("vo2_max_estimate"),                  // ml/kg/min estimated from this run

  // ── Environmental (from Garmin GPS) ──────────────────────────────────────
  avgAmbientPressure: real("avg_ambient_pressure"),         // Pa – used for altitude verification & weather
  avgBearing: real("avg_bearing"),                          // degrees – overall direction of run
  garminDeviceName: text("garmin_device_name"),             // e.g. "Fenix 7X", "VivoActive 4"
  // The watch companion app's own version (its manifest.xml version, e.g. "3.4.7"), reported in
  // the offline-batch upload. Tells us which watch build a run came from — i.e. whether the user
  // has a given watch-side fix — which the device model alone cannot. Null for phone-tracked
  // runs and for watch builds predating the field.
  watchAppVersion: text("watch_app_version"),

  // ── Time-series data from watch ───────────────────────────────────────────
  // Stored as JSONB arrays — one value per 2-second sample during the run.
  // Used to render graphs (GCT over time, VO over time, stride length trends, etc.)
  groundContactTimeData: jsonb("ground_contact_time_data"),   // number[] – GCT per sample
  groundContactBalanceData: jsonb("ground_contact_balance_data"), // number[] – balance per sample
  verticalOscillationData: jsonb("vertical_oscillation_data"), // number[] – VO per sample
  verticalRatioData: jsonb("vertical_ratio_data"),            // number[] – VR per sample
  strideLengthData: jsonb("stride_length_data"),              // number[] – stride per sample
  cadenceData: jsonb("cadence_data"),                         // number[] – cadence per sample (fine-grained)
  altitudeData: jsonb("altitude_data"),                       // number[] – altitude per GPS sample
  bearingData: jsonb("bearing_data"),                         // number[] – bearing per sample

  // ── Running Power (Fenix 7+, FR965 only; null on unsupported devices) ────────
  avgRunningPower: integer("avg_running_power"),              // watts – average running power
  maxRunningPower: integer("max_running_power"),              // watts – peak running power
  runningPowerData: jsonb("running_power_data"),              // number[] – watts per 2s sample

  // ── Respiration Rate (Fenix 7+, FR965 only; null on unsupported devices) ─────
  avgRespirationRate: real("avg_respiration_rate"),           // breaths/min – average respiration
  minRespirationRate: real("min_respiration_rate"),           // breaths/min – slowest breathing
  maxRespirationRate: real("max_respiration_rate"),           // breaths/min ��� fastest breathing
  respirationRateData: jsonb("respiration_rate_data"),        // number[] – breaths/min per 2s sample

  // ── Extended Cadence, Stride & Movement ──────────────────────────────��───────
  minCadence: integer("min_cadence"),                         // spm – slowest cadence
  minVerticalOscillation: real("min_vertical_oscillation"),   // cm – best (most efficient) VO
  maxVerticalRatio: real("max_vertical_ratio"),               // % – worst efficiency
  minVerticalRatio: real("min_vertical_ratio"),               // % – best efficiency

  // ── Ground Contact Balance Decomposed ────────────────────────────────────────
  avgGroundContactBalanceLeft: real("avg_ground_contact_balance_left"),   // % left leg
  avgGroundContactBalanceRight: real("avg_ground_contact_balance_right"), // % right leg

  // ── Extended Training Effects ────────────────────────────────────────────────
  maxTrainingEffect: real("max_training_effect"),             // 0-5 peak aerobic
  maxAnaerobicTrainingEffect: real("max_anaerobic_training_effect"), // 0-5 peak anaerobic
  fitnessLevelAfter: real("fitness_level_after"),             // ml/kg/min VO2 max estimate

  // ── Extended Running Power ───────────────────────────────────────────────────
  minRunningPower: integer("min_running_power"),              // watts – minimum output
  powerToPaceRatio: real("power_to_pace_ratio"),              // watts/(km/h) efficiency

  // ── Extended Speed & Pace ────────────────────────────────────────────────────
  minPace: real("min_pace"),                                  // min/km – fastest pace
  maxPace: real("max_pace"),                                  // min/km – slowest pace

  // ── Extended Heart Rate Zones ────────────────────────────────────────────────
  avgHeartRateZone: integer("avg_heart_rate_zone"),           // 1-5 average zone
  timeInZone1: integer("time_in_zone_1"),                     // seconds in Z1
  timeInZone2: integer("time_in_zone_2"),                     // seconds in Z2
  timeInZone3: integer("time_in_zone_3"),                     // seconds in Z3
  timeInZone4: integer("time_in_zone_4"),                     // seconds in Z4
  timeInZone5: integer("time_in_zone_5"),                     // seconds in Z5

  // ── Environmental Extended ───────────────────────────────────────────────────
  minAmbientPressure: real("min_ambient_pressure"),           // Pa – lowest pressure
  maxAmbientPressure: real("max_ambient_pressure"),           // Pa – highest pressure
  avgTemperature: real("avg_temperature"),                    // Celsius – avg wrist temp
  maxTemperature: real("max_temperature"),                    // Celsius – peak wrist temp
  minTemperature: real("min_temperature"),                    // Celsius – lowest wrist temp

  // ── GPS Quality ──────────────────────────────────────────────────────────────
  avgGpsAccuracy: real("avg_gps_accuracy"),                   // meters CEP
  worstGpsAccuracy: real("worst_gps_accuracy"),               // meters CEP
  // Phone-GPS filter diagnostics from Android's RunTrackingService: counts of fixes received /
  // accepted / rejected per reason plus anchor recoveries. Lets a "0 km" run be diagnosed from
  // the row alone (two 2026-09-20 runs froze at their first fix with no trace of why).
  gpsFilterStats: jsonb("gps_filter_stats"),

  // ── Additional Time-Series Data ──────────────────────────────────────────────
  stepsData: jsonb("steps_data"),                             // number[] steps per sample
  trainingEffectData: jsonb("training_effect_data"),          // number[] ATE per sample
  anaerobicEffectData: jsonb("anaerobic_effect_data"),        // number[] AnATE per sample
  temperatureData: jsonb("temperature_data"),                 // number[] wrist temp per sample
  powerToPaceRatioData: jsonb("power_to_pace_ratio_data"),   // number[] efficiency per sample

  // ── Basic Metrics Extended ───────────────────────────────────────────────────
  totalEnergy: integer("total_energy"),                       // kcal burned

  // ── Battery & Power Management ───────────────────────────────────────────────
  powerSaverModeDetected: boolean("power_saver_mode_detected").default(false), // TRUE if phone's power saver was active

  // ── Metadata ─────────────────────────────────────────────────────────────────
  // User-selected activity for this session — normalized to "run" or "walk".
  // Kept separate from Garmin's activityType classification.
  sessionType: text("session_type").notNull().default("run"),
  activityType: text("activity_type"),                        // "running", "trail_running"
  sportName: text("sport_name"),                              // Garmin sport classification
  subSportName: text("sub_sport_name"),                       // "trail_run", "fell_running"
  dataQualityScore: real("data_quality_score"),               // 0-100 valid sample percentage

  createdAt: timestamp("created_at").defaultNow(), // When record was created in database
  updatedAt: timestamp("updated_at").defaultNow(), // When record was last updated

  // ── Post-run coaching insight (generated by plan reassessment or comprehensive analysis) ──
  // Stores the AI-generated assessment of this specific run: why the training load was
  // appropriate/inappropriate, and a concrete recommendation for the runner's next session.
  // Shape: { reason: string, recommendation: string, adjustmentType: string, needsAdjustment: boolean }
  coachingInsight: jsonb("coaching_insight"),

  // ── "Forgot to stop" end trim (server/run-end-trim.ts) ──
  // null = never actioned. { status: "applied", original: {...pre-trim columns} } after the
  // runner accepts the Run Summary suggestion (original is restored verbatim by Undo), or
  // { status: "dismissed" } once they choose to keep the run as recorded.
  endTrim: jsonb("end_trim"),

  // The runner's answer to "You have a plan session today — should this count?" (asked when
  // they start a one-off AI session or a typed free run on a day with an open plan session).
  // "count" = also complete today's plan session; "leave_open" = never auto-match this run to
  // a plan session (server/plan-run-sync.ts). null = not asked, normal same-day matching.
  planSessionChoice: text("plan_session_choice"),

  // Where the session was recorded: "phone" | "apple_watch" | "garmin_watch" | "wear_os_watch" |
  // "phone_apple_watch" | "phone_garmin_watch" | "phone_wear_os_watch" | "strava_import".
  // Sent by the clients; inferred server-side otherwise (server/utils/run-derivation.ts).
  recordingSource: text("recording_source"),
});

// Watch Biometric Samples table
// Stores every 2-second biometric sample streamed from the Garmin companion watch
// during a run. Used for fine-grained time-series graphs and AI coaching analysis.
// Each row = one 2-second window of data from the watch.
export const watchBiometricSamples = pgTable("watch_biometric_samples", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  runId: varchar("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id),

  // When this sample was recorded (ms since run start)
  elapsedMs: integer("elapsed_ms").notNull(),            // ms from run start
  sampledAt: timestamp("sampled_at").defaultNow(),       // wall-clock timestamp

  // ── Location ─────────────────────────────────────────────────────────────
  latitude: real("latitude"),
  longitude: real("longitude"),
  altitude: real("altitude"),                            // meters
  bearing: real("bearing"),                              // degrees 0-360
  gpsAccuracy: real("gps_accuracy"),                    // meters CEP

  // ── Pace & Speed ──────────────────────────────────────────────────────────
  pace: real("pace"),                                    // min/km
  speed: real("speed"),                                  // m/s
  distanceSoFar: real("distance_so_far"),                // meters

  // ── Heart Rate ────────────────────────────────────────────────────────────
  heartRate: integer("heart_rate"),                      // bpm
  heartRateZone: integer("heart_rate_zone"),             // 1-5

  // ── Cadence & Stride ─────────────────────────────────────────────────────
  cadence: integer("cadence"),                           // spm
  strideLength: real("stride_length"),                   // meters

  // ── Running Dynamics ─────────────────────────────────────────────────────
  groundContactTime: real("ground_contact_time"),        // ms
  groundContactBalance: real("ground_contact_balance"),  // %
  verticalOscillation: real("vertical_oscillation"),     // cm
  verticalRatio: real("vertical_ratio"),                 // %

  // ── Running Power (Fenix 7+, FR965 only) ──────────────────────────────────
  runningPower: integer("running_power"),                // watts per sample

  // ── Respiration Rate (Fenix 7+, FR965 only) ───────────────────────────────
  respirationRate: real("respiration_rate"),             // breaths/min per sample
  respirationZone: integer("respiration_zone"),          // 0-5 (0=unknown, 1=easy, 5=max)

  // ── Cadence & Stride Extended ──────────────────────────────────────────────
  avgCadenceThisSample: integer("avg_cadence_this_sample"), // spm smoothed
  stepCountIncremental: integer("step_count_incremental"),  // steps in window

  // ── Vertical Oscillation Extended ──────────────────────────────────────────
  maxVerticalOscillationThisSample: real("max_vertical_oscillation_this_sample"), // cm peak in window

  // ── Ground Contact Balance Decomposed ───────────────────────────────────────
  groundContactBalanceLeft: real("ground_contact_balance_left"),   // % left leg
  groundContactBalanceRight: real("ground_contact_balance_right"), // % right leg

  // ── Running Power Extended ─────────────────────────────────────────────────
  powerToPaceRatio: real("power_to_pace_ratio"),         // watts/(km/h) efficiency

  // ── Training Effect (live updates) ─────────────────────────────────────────
  aerobicTrainingEffectCurrent: real("aerobic_training_effect_current"),   // 0-5 live
  anaerobicTrainingEffectCurrent: real("anaerobic_training_effect_current"), // 0-5 live

  // ── Cumulative Elevation ───────────────────────────────────────────────────
  altitudeGainSoFar: real("altitude_gain_so_far"),       // m cumulative gain
  altitudeLossSoFar: real("altitude_loss_so_far"),       // m cumulative loss

  // ── Environment (wrist sensor + GPS) ───────────────────────────────────────
  temperature: real("temperature"),                      // Celsius – wrist skin temp
  weatherCondition: text("weather_condition"),           // "sunny", "cloudy", "rain" (inferred)

  // ── Training Metrics (updated periodically) ───────────────────────────────
  trainingEffect: real("training_effect"),               // 0-5
  vo2Max: real("vo2_max"),                               // ml/kg/min

  // ── Environmental ─────────────────────────────────────────────────────────
  ambientPressure: real("ambient_pressure"),             // Pa

  // ── Computed Contextual Fields ────────────────────────────────────────────
  // Terrain grade computed server-side from adjacent altitude samples
  terrainGrade: real("terrain_grade"),                   // % (negative = downhill)
  // Fatigue estimate computed server-side
  estimatedFatigue: integer("estimated_fatigue"),        // 0-100
  // Coaching throttle
  timeSinceLastCoachingCue: integer("time_since_last_coaching_cue"),   // seconds
  recoveryHeartbeatsSincePeak: integer("recovery_heartbeats_since_peak"), // HB count

  // ── Coaching ──────────────────────────────────────────────────────────────
  // If AI coaching was generated for this moment, store it
  coachingCue: text("coaching_cue"),
  coachingCategory: text("coaching_category"),           // form|pacing|effort|fatigue|etc.
}, (table) => ({
  // Index for fast queries by run (all samples for a run, ordered by time)
  runIdx: index("watch_biometric_samples_run_idx").on(table.runId),
  // Index for user-level queries
  userIdx: index("watch_biometric_samples_user_idx").on(table.userId),
  // Index for efficiency analysis
  powerToPaceIdx: index("watch_biometric_samples_power_pace_idx").on(table.powerToPaceRatio),
  // Index for fatigue analysis
  fatigueIdx: index("watch_biometric_samples_fatigue_idx").on(table.estimatedFatigue),
  // Composite index for time-series queries
  runTimeIdx: index("watch_biometric_samples_run_time_idx").on(table.runId, table.elapsedMs),
}));

// Activity Merge Log table - tracks merged runs from different sources
export const activityMergeLog = pgTable("activity_merge_log", {
  id: text("id").primaryKey().default(sql`gen_random_uuid()::text`),
  aiRunCoachRunId: varchar("ai_run_coach_run_id").notNull().references(() => runs.id),
  garminActivityId: varchar("garmin_activity_id").notNull(),
  userId: varchar("user_id").notNull().references(() => users.id),
  mergeScore: real("merge_score").notNull(), // 0-100 confidence score
  matchedByTimeDistance: boolean("matched_by_time_distance").default(true),
  matchedByActivityType: boolean("matched_by_activity_type").default(true),
  matchedByDuration: boolean("matched_by_duration").default(true),
  mergedAt: timestamp("merged_at").notNull().defaultNow(),
  mergeDetails: jsonb("merge_details"), // Store detailed match criteria
});

// Goals table
export const goals = pgTable("goals", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  type: text("type").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  status: text("status").default("active"),
  priority: integer("priority").default(1),
  targetDate: timestamp("target_date"),
  distanceTarget: text("distance_target"),
  timeTargetSeconds: integer("time_target_seconds"),
  healthTarget: text("health_target"),
  targetWeightKg: real("target_weight_kg"),
  startingWeightKg: real("starting_weight_kg"),
  weeklyRunTarget: integer("weekly_run_target"),
  monthlyDistanceTarget: real("monthly_distance_target"),
  eventName: text("event_name"),
  eventLocation: text("event_location"),
  notes: text("notes"),
  progressPercent: integer("progress_percent").default(0),
  relatedRunSessionIds: jsonb("related_run_session_ids").default([]),
  linkedTrainingPlanId: varchar("linked_training_plan_id"),
  completedAt: timestamp("completed_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  // Injury Recovery goal fields (populated when healthTarget = "Injury Recovery")
  injuryBodyPart: text("injury_body_part"),    // knee, ankle, hip, shin, foot, back, shoulder, other
  injuryDate: text("injury_date"),              // ISO date string e.g. "2026-05-08"
  injurySeverity: text("injury_severity"),      // active, recovering, chronic
  injuryNotes: text("injury_notes"),            // free-text notes about the injury
  injurySide: text("injury_side"),              // left, right, both (for bilateral body parts)
});

// Notifications table
export const notifications = pgTable("notifications", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  type: text("type").notNull(),
  title: text("title").notNull(),
  message: text("message").notNull(),
  read: boolean("read").default(false),
  data: jsonb("data"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Notification Preferences table
export const notificationPreferences = pgTable("notification_preferences", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().unique().references(() => users.id),
  friendRequest: boolean("friend_request").default(true),
  friendAccepted: boolean("friend_accepted").default(true),
  groupRunInvite: boolean("group_run_invite").default(true),
  groupRunStarting: boolean("group_run_starting").default(true),
  runCompleted: boolean("run_completed").default(false),
  weeklyProgress: boolean("weekly_progress").default(false),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  liveRunInvite: boolean("live_run_invite").default(true),
  liveObserverJoined: boolean("live_observer_joined").default(true),
  coachingPlanReminder: boolean("coaching_plan_reminder").default(true),
  coachingPlanReminderTimezone: text("coaching_plan_reminder_timezone").default("UTC"), // e.g. "America/New_York", "Europe/London"
});

// Live Run Sessions table
export const liveRunSessions = pgTable("live_run_sessions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  routeId: varchar("route_id").references(() => routes.id),
  isActive: boolean("is_active").default(true),
  runnerName: text("runner_name"),   // Display name shown to observers
  currentLat: real("current_lat"),
  currentLng: real("current_lng"),
  currentPace: text("current_pace"),
  currentHeartRate: integer("current_heart_rate"),
  elapsedTime: integer("elapsed_time").default(0),
  distanceCovered: real("distance_covered").default(0),
  sharedWithFriends: boolean("shared_with_friends").default(false),
  startedAt: timestamp("started_at"),  // When the run actually started (not created)
  hasStarted: boolean("has_started").default(false),  // Whether the runner has begun the run
  sessionKey: text("session_key"),
  observeToken: text("observe_token"),  // Random token for share links
  difficulty: text("difficulty"),
  cadence: integer("cadence"),
  gpsTrack: jsonb("gps_track"),
  kmSplits: jsonb("km_splits"),
  observers: jsonb("observers"),  // JSON array of { userId, status, invitedAt }
  viewerCount: integer("viewer_count").default(0),  // Active viewer count (users who /join)
  observerCount: integer("observer_count").default(0),  // Count of active distinct observers
  inviteCode: varchar("invite_code").unique(),  // Session-level 8-char invite code for runners to share
  lastSyncedAt: timestamp("last_synced_at").defaultNow(),
  // Runner paused the run — observers show a "Paused" state instead of silently frozen metrics
  // (runner phones stop syncing while paused, so without this the observer can't tell a pause
  // from lost signal).
  isPaused: boolean("is_paused").default(false),
  // The `runs` row the finished session became, set by the runner's phone once its upload
  // succeeds — lets a signed-in observer open the full run summary from the finished screen.
  resultRunId: varchar("result_run_id"),
  // The last few AI coaching cues the runner has heard, as [{ time: <elapsed ms>, message }],
  // sent by the runner's phone with each sync so observers can read what the runner is being
  // told (text only, no audio). Capped server-side — see PUT /api/live-sessions/sync.
  recentCoachingNotes: jsonb("recent_coaching_notes"),
});

// Push Subscriptions table
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  endpoint: text("endpoint").notNull().unique(),
  p256dhKey: text("p256dh_key").notNull(),
  authKey: text("auth_key").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  userAgent: text("user_agent"),
  lastUsedAt: timestamp("last_used_at"),
  deviceId: text("device_id"),
  deviceName: text("device_name"),
  isActive: boolean("is_active").default(true),
});

// Observer Invitations table (for non-registered users)
export const observerInvitations = pgTable("observer_invitations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sessionId: varchar("session_id").notNull().references(() => liveRunSessions.id),
  runnerId: varchar("runner_id").notNull().references(() => users.id),
  email: varchar("email").notNull(),
  token: varchar("token").notNull().unique(),
  inviteCode: varchar("invite_code").notNull().unique(),  // Short 8-char alphanumeric code (case-insensitive)
  status: text("status").default("sent"),  // 'sent', 'viewed', 'expired'
  createdAt: timestamp("created_at").defaultNow(),
  expiresAt: timestamp("expires_at"),
  viewedAt: timestamp("viewed_at"),
  clickedAt: timestamp("clicked_at"),
});

// Route Ratings table
export const routeRatings = pgTable("route_ratings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  runId: varchar("run_id").references(() => runs.id),
  rating: integer("rating").notNull(),
  templateName: text("template_name"),
  backtrackRatio: real("backtrack_ratio"),
  routeDistance: real("route_distance"),
  startLat: real("start_lat"),
  startLng: real("start_lng"),
  polylineHash: text("polyline_hash"),
  feedback: text("feedback"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Run Analyses table
export const runAnalyses = pgTable("run_analyses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  runId: varchar("run_id").notNull().references(() => runs.id),
  analysis: jsonb("analysis"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Coupon Codes table
export const couponCodes = pgTable("coupon_codes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  code: text("code").notNull().unique(),
  type: text("type").notNull(),
  value: integer("value"),
  durationDays: integer("duration_days"),
  maxUses: integer("max_uses"),
  currentUses: integer("current_uses").default(0),
  isActive: boolean("is_active").default(true),
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

// User Coupons table
export const userCoupons = pgTable("user_coupons", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  couponId: varchar("coupon_id").notNull().references(() => couponCodes.id),
  redeemedAt: timestamp("redeemed_at").defaultNow(),
  expiresAt: timestamp("expires_at"),
});

// Garmin Wellness Metrics table (sleep, stress, Body Battery, HRV, etc.)
export const garminWellnessMetrics = pgTable("garmin_wellness_metrics", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  date: text("date").notNull(), // YYYY-MM-DD format
  
  // Sleep metrics
  totalSleepSeconds: integer("total_sleep_seconds"),
  deepSleepSeconds: integer("deep_sleep_seconds"),
  lightSleepSeconds: integer("light_sleep_seconds"),
  remSleepSeconds: integer("rem_sleep_seconds"),
  awakeSleepSeconds: integer("awake_sleep_seconds"),
  sleepScore: integer("sleep_score"),
  sleepQuality: text("sleep_quality"),
  sleepStartTimeGMT: text("sleep_start_time_gmt"),
  sleepEndTimeGMT: text("sleep_end_time_gmt"),
  sleepLevelsMap: jsonb("sleep_levels_map"), // Detailed sleep stages
  
  // Stress metrics
  averageStressLevel: integer("average_stress_level"),
  maxStressLevel: integer("max_stress_level"),
  stressDuration: integer("stress_duration"), // seconds
  restDuration: integer("rest_duration"), // seconds
  activityDuration: integer("activity_duration"), // seconds
  lowStressDuration: integer("low_stress_duration"), // seconds
  mediumStressDuration: integer("medium_stress_duration"), // seconds
  highStressDuration: integer("high_stress_duration"), // seconds
  stressQualifier: text("stress_qualifier"),
  
  // Body Battery metrics
  bodyBatteryHigh: integer("body_battery_high"),
  bodyBatteryLow: integer("body_battery_low"),
  bodyBatteryCurrent: integer("body_battery_current"),
  bodyBatteryCharged: integer("body_battery_charged"),
  bodyBatteryDrained: integer("body_battery_drained"),
  bodyBatteryVersion: real("body_battery_version"),
  
  // HRV metrics
  hrvWeeklyAvg: real("hrv_weekly_avg"),
  hrvLastNightAvg: real("hrv_last_night_avg"),
  hrvLastNight5MinHigh: real("hrv_last_night_5min_high"),
  hrvStatus: text("hrv_status"),
  hrvFeedback: text("hrv_feedback"),
  hrvBaselineLowUpper: real("hrv_baseline_low_upper"),
  hrvBaselineBalancedLower: real("hrv_baseline_balanced_lower"),
  hrvBaselineBalancedUpper: real("hrv_baseline_balanced_upper"),
  hrvStartTimeGMT: text("hrv_start_time_gmt"),
  hrvEndTimeGMT: text("hrv_end_time_gmt"),
  hrvReadings: jsonb("hrv_readings"), // Detailed HRV readings array
  
  // Heart rate metrics
  restingHeartRate: integer("resting_heart_rate"),
  minHeartRate: integer("min_heart_rate"),
  maxHeartRate: integer("max_heart_rate"),
  averageHeartRate: integer("average_heart_rate"),
  heartRateTimeOffsetValues: jsonb("heart_rate_time_offset_values"), // Detailed HR data
  
  // Readiness
  readinessScore: integer("readiness_score"),
  readinessRecommendation: text("readiness_recommendation"),
  
  // Respiration metrics
  avgWakingRespirationValue: real("avg_waking_respiration_value"),
  highestRespirationValue: real("highest_respiration_value"),
  lowestRespirationValue: real("lowest_respiration_value"),
  avgSleepRespirationValue: real("avg_sleep_respiration_value"),
  
  // Pulse Ox metrics
  avgSpO2: real("avg_spo2"),
  minSpO2: real("min_spo2"),
  avgAltitude: real("avg_altitude"),
  onDemandReadings: jsonb("on_demand_readings"), // Manual SpO2 readings
  sleepSpO2Readings: jsonb("sleep_spo2_readings"), // Sleep SpO2 readings
  
  // Activity/Daily metrics
  steps: integer("steps"),
  pushes: integer("pushes"), // Wheelchair metric
  distanceMeters: integer("distance_meters"),
  pushDistanceInMeters: real("push_distance_meters"), // Wheelchair metric
  activeKilocalories: integer("active_kilocalories"),
  bmrKilocalories: integer("bmr_kilocalories"),
  floorsClimbed: integer("floors_climbed"),
  floorsDescended: integer("floors_descended"),
  
  // Duration breakdown
  durationInSeconds: integer("duration_in_seconds"), // Total time awake
  activeTimeInSeconds: integer("active_time_in_seconds"), // Time in activity
  moderateIntensityDuration: integer("moderate_intensity_duration"),
  vigorousIntensityDuration: integer("vigorous_intensity_duration"),
  intensityDuration: integer("intensity_duration"),
  sedentaryDuration: integer("sedentary_duration"),
  sleepingDuration: integer("sleeping_duration"),
  activeDuration: integer("active_duration"),
  
  // Daily goals
  stepsGoal: integer("steps_goal"),
  pushesGoal: integer("pushes_goal"),
  floorsClimbedGoal: integer("floors_climbed_goal"),
  intensityGoal: integer("intensity_goal"),
  
  // Stress duration breakdown (additional fields)
  stressDurationInSeconds: integer("stress_duration_seconds"),
  restStressDurationInSeconds: integer("rest_stress_duration_seconds"),
  activityStressDurationInSeconds: integer("activity_stress_duration_seconds"),
  lowStressDurationInSeconds: integer("low_stress_duration_seconds"),
  mediumStressDurationInSeconds: integer("medium_stress_duration_seconds"),
  highStressDurationInSeconds: integer("high_stress_duration_seconds"),
  
  // Metadata
  summaryId: text("summary_id"),
  activityType: text("activity_type"),
  startTimeInSeconds: integer("start_time_in_seconds"),
  startTimeOffsetInSeconds: integer("start_time_offset_in_seconds"),
  
  // Raw data for debugging
  rawData: jsonb("raw_data"),
  
  syncedAt: timestamp("synced_at").defaultNow(),
});

// Garmin Activities table (stores full activity data from Garmin)
export const garminActivities = pgTable("garmin_activities", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  runId: varchar("run_id").references(() => runs.id), // Link to our runs table
  garminActivityId: text("garmin_activity_id").notNull().unique(),
  
  // Basic activity info
  activityName: text("activity_name"),
  activityType: text("activity_type"), // running, walking, cycling, etc.
  activitySubType: text("activity_sub_type"), // MoveIQ sub-type (e.g., Hurdles, Intervals, Trail)
  eventType: text("event_type"), // race, workout, training, etc.
  startTimeInSeconds: integer("start_time_in_seconds"),
  startTimeOffsetInSeconds: integer("start_time_offset_in_seconds"),
  durationInSeconds: integer("duration_in_seconds"),
  distanceInMeters: real("distance_in_meters"),
  
  // Heart rate data
  averageHeartRateInBeatsPerMinute: integer("average_heart_rate"),
  maxHeartRateInBeatsPerMinute: integer("max_heart_rate"),
  heartRateZones: jsonb("heart_rate_zones"), // Zone breakdown
  
  // Pace/Speed data
  averageSpeedInMetersPerSecond: real("average_speed"),
  maxSpeedInMetersPerSecond: real("max_speed"),
  averagePaceInMinutesPerKilometer: real("average_pace"),
  
  // Power data (for running power)
  averagePowerInWatts: real("average_power"),
  maxPowerInWatts: real("max_power"),
  normalizedPowerInWatts: real("normalized_power"),
  
  // Running dynamics
  averageRunCadenceInStepsPerMinute: real("average_cadence"),
  maxRunCadenceInStepsPerMinute: real("max_cadence"),
  averageStrideLength: real("average_stride_length"),
  groundContactTime: real("ground_contact_time"), // ms
  groundContactBalance: real("ground_contact_balance"), // %
  verticalOscillation: real("vertical_oscillation"), // cm
  verticalRatio: real("vertical_ratio"), // %
  
  // Elevation data
  startLatitude: real("start_latitude"),
  startLongitude: real("start_longitude"),
  totalElevationGainInMeters: real("elevation_gain"),
  totalElevationLossInMeters: real("elevation_loss"),
  minElevationInMeters: real("min_elevation"),
  maxElevationInMeters: real("max_elevation"),
  
  // Calories
  activeKilocalories: integer("active_kilocalories"),
  deviceActivateKilocalories: integer("device_active_kilocalories"),
  bmrKilocalories: integer("bmr_kilocalories"),
  
  // Training effect
  aerobicTrainingEffect: real("aerobic_training_effect"), // 1.0 - 5.0
  anaerobicTrainingEffect: real("anaerobic_training_effect"), // 1.0 - 5.0
  trainingEffectLabel: text("training_effect_label"),
  
  // Recovery
  vo2Max: real("vo2_max"),
  lactateThresholdBpm: integer("lactate_threshold_bpm"),
  lactateThresholdSpeed: real("lactate_threshold_speed"),
  recoveryTimeInMinutes: integer("recovery_time"),
  
  // Laps and splits
  laps: jsonb("laps"), // Array of lap data
  splits: jsonb("splits"), // km/mile splits
  samples: jsonb("samples"), // Time series data (GPS, HR, pace, etc.)
  
  // Environmental
  averageTemperature: real("average_temperature"),
  minTemperature: real("min_temperature"),
  maxTemperature: real("max_temperature"),
  
  // Device info
  deviceName: text("device_name"),
  
  // Wheelchair-specific metrics
  averagePushCadenceInPushesPerMinute: real("avg_push_cadence"),
  maxPushCadenceInPushesPerMinute: real("max_push_cadence"),
  pushes: integer("pushes"),
  
  // Additional activity info
  summaryId: text("summary_id"), // Alternate activity ID from Garmin
  activityDescription: text("activity_description"),
  
  // Webhook tracking
  userAccessToken: text("user_access_token"), // For lookup if needed
  webhookReceivedAt: timestamp("webhook_received_at").defaultNow(),
  
  // Full raw data
  rawData: jsonb("raw_data"),
  
  // Metadata
  isProcessed: boolean("is_processed").default(false),
  aiAnalysisGenerated: boolean("ai_analysis_generated").default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

// ==================== SKIN TEMPERATURE MONITORING ====================

// Garmin Skin Temperature table
export const garminSkinTemperature = pgTable("garmin_skin_temperature", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  date: text("date").notNull(), // YYYY-MM-DD
  
  // Temperature readings (Celsius)
  avgTemperature: real("avg_temperature"), // Average skin temp for the day
  minTemperature: real("min_temperature"), // Lowest recorded temp
  maxTemperature: real("max_temperature"), // Highest recorded temp
  
  // Context
  temperatureTrendType: text("temperature_trend_type"), // STABLE, WARMING, COOLING
  
  // Time-series data (5-min intervals)
  temperatureReadings: jsonb("temperature_readings"), // { "0": 36.5, "300": 36.6, ... }
  
  // Metadata
  summaryId: text("summary_id"),
  startTimeInSeconds: integer("start_time_in_seconds"),
  startTimeOffsetInSeconds: integer("start_time_offset_in_seconds"),
  rawData: jsonb("raw_data"),
  syncedAt: timestamp("synced_at").defaultNow(),
  createdAt: timestamp("created_at").defaultNow(),
});

// Garmin Body Composition table
export const garminBodyComposition = pgTable("garmin_body_composition", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  measurementTimeInSeconds: integer("measurement_time_in_seconds"),
  measurementDate: text("measurement_date"), // YYYY-MM-DD
  
  weightInGrams: integer("weight_in_grams"),
  bmi: real("bmi"),
  bodyFatPercentage: real("body_fat_percentage"),
  bodyWaterPercentage: real("body_water_percentage"),
  boneMassInGrams: integer("bone_mass_in_grams"),
  muscleMassInGrams: integer("muscle_mass_in_grams"),
  physiqueRating: integer("physique_rating"),
  visceralFatRating: integer("visceral_fat_rating"),
  metabolicAge: integer("metabolic_age"),
  
  rawData: jsonb("raw_data"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Garmin Blood Pressure table
export const garminBloodPressure = pgTable("garmin_blood_pressure", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  
  // Blood Pressure Readings
  systolic: integer("systolic").notNull(), // mmHg (top number)
  diastolic: integer("diastolic").notNull(), // mmHg (bottom number)
  pulse: integer("pulse"), // bpm (heart rate at measurement)
  
  // Measurement Details
  summaryId: text("summary_id"), // Garmin summary ID
  sourceType: text("source_type"), // 'MANUAL' | 'AUTOMATIC' | 'EXERCISE'
  measurementTimeInSeconds: integer("measurement_time_in_seconds"),
  measurementTimeOffsetInSeconds: integer("measurement_time_offset_in_seconds"), // Timezone offset
  
  // Classification (calculated from systolic/diastolic)
  classification: text("classification"), // 'OPTIMAL' | 'NORMAL' | 'ELEVATED' | 'STAGE_1_HYPERTENSION' | 'STAGE_2_HYPERTENSION' | 'CRISIS'
  
  // Metadata
  rawData: jsonb("raw_data"),
  createdAt: timestamp("created_at").defaultNow(),
});

// ==================== HEALTH SNAPSHOTS - REAL-TIME MULTI-METRIC DATA ====================

// Garmin Health Snapshots - Real-time health metrics (5-second intervals)
// Stores detailed multi-metric health data with minute-level granularity
export const garminHealthSnapshots = pgTable("garmin_health_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  
  // Snapshot Metadata
  summaryId: text("summary_id").notNull().unique(),
  snapshotDate: text("snapshot_date").notNull(), // YYYY-MM-DD
  startTimeInSeconds: integer("start_time_in_seconds").notNull(),
  durationInSeconds: integer("duration_in_seconds"),
  startTimeOffsetInSeconds: integer("start_time_offset_in_seconds"),
  
  // Heart Rate Metrics
  hrMinValue: real("hr_min_value"),
  hrMaxValue: real("hr_max_value"),
  hrAvgValue: real("hr_avg_value"),
  hrEpochs: jsonb("hr_epochs"), // 5-sec interval HR data
  
  // Stress Metrics
  stressMinValue: real("stress_min_value"),
  stressMaxValue: real("stress_max_value"),
  stressAvgValue: real("stress_avg_value"),
  stressEpochs: jsonb("stress_epochs"), // 5-sec interval stress
  
  // SpO2 (Oxygen Saturation) Metrics
  spo2MinValue: real("spo2_min_value"),
  spo2MaxValue: real("spo2_max_value"),
  spo2AvgValue: real("spo2_avg_value"),
  spo2Epochs: jsonb("spo2_epochs"), // 5-sec interval oxygen
  
  // Respiration Rate Metrics
  respMinValue: real("resp_min_value"),
  respMaxValue: real("resp_max_value"),
  respAvgValue: real("resp_avg_value"),
  respEpochs: jsonb("resp_epochs"), // 5-sec interval respiration
  
  // Full raw data (for reprocessing if needed)
  rawData: jsonb("raw_data"),
  
  // Storage Management
  createdAt: timestamp("created_at").defaultNow(),
  expiresAt: timestamp("expires_at"), // Auto-delete after 30 days for storage optimization
});

// ==================== EPOCHS - MINUTE-BY-MINUTE ACTIVITY DATA ====================

// Garmin Epochs - Compressed storage (keeping 7 days, compressed after that)
// Stores all raw epoch data for short-term detailed visualization
export const garminEpochsRaw = pgTable("garmin_epochs_raw", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  
  // Epoch Date Tracking
  date: text("date").notNull(), // YYYY-MM-DD
  startTimeInSeconds: integer("start_time_in_seconds").notNull(), // Epoch timestamp
  
  // Activity Classification
  activityType: text("activity_type"), // WALKING, RUNNING, WHEELCHAIR_PUSHING, SEDENTARY
  intensity: text("intensity"), // SEDENTARY | ACTIVE | HIGHLY_ACTIVE
  
  // Metrics
  met: real("met"), // Metabolic equivalent (intensity: 1.0 = resting, 50+ = max exertion)
  meanMotionIntensity: real("mean_motion_intensity"),
  maxMotionIntensity: real("max_motion_intensity"),
  
  // Activity Details
  activeKilocalories: real("active_kilocalories"),
  durationInSeconds: integer("duration_in_seconds"),
  activeTimeInSeconds: integer("active_time_in_seconds"),
  steps: integer("steps"),
  pushes: integer("pushes"), // Wheelchair metric
  distanceInMeters: real("distance_in_meters"),
  pushDistanceInMeters: real("push_distance_in_meters"), // Wheelchair metric
  
  // Metadata
  summaryId: text("summary_id"),
  startTimeOffsetInSeconds: integer("start_time_offset_in_seconds"),
  
  // Storage Management
  createdAt: timestamp("created_at").defaultNow(),
  expiresAt: timestamp("expires_at"), // Auto-delete after 7 days
});

// Garmin Epochs Aggregates - Compressed long-term storage
// Daily aggregates of epochs (keep forever, much smaller)
export const garminEpochsAggregate = pgTable("garmin_epochs_aggregate", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  epochDate: text("date").notNull(), // YYYY-MM-DD
  
  // Activity Type Distribution (seconds per type)
  sedentaryDurationSeconds: integer("sedentary_duration_seconds").default(0),
  activeDurationSeconds: integer("active_duration_seconds").default(0),
  highlyActiveDurationSeconds: integer("highly_active_duration_seconds").default(0),
  
  // Intensity Distribution (time in each intensity level)
  sedentaryIntensitySeconds: integer("sedentary_intensity_seconds").default(0),
  activeIntensitySeconds: integer("active_intensity_seconds").default(0),
  highlyActiveIntensitySeconds: integer("highly_active_intensity_seconds").default(0),
  
  // Activity Breakdown (seconds per activity type)
  walkingSeconds: integer("walking_seconds").default(0),
  runningSeconds: integer("running_seconds").default(0),
  wheelchairPushingSeconds: integer("wheelchair_pushing_seconds").default(0),
  
  // Aggregate Metrics
  totalMet: real("total_met").default(0),
  averageMet: real("average_met").default(0),
  peakMet: real("peak_met").default(0),
  
  averageMotionIntensity: real("average_motion_intensity").default(0),
  maxMotionIntensity: real("max_motion_intensity").default(0),
  
  // Activity Totals
  totalActiveKilocalories: real("total_active_kilocalories").default(0),
  totalSteps: integer("total_steps").default(0),
  totalPushes: integer("total_pushes").default(0),
  totalDistance: real("total_distance").default(0),
  totalPushDistance: real("total_push_distance").default(0),
  
  // Epoch Count
  totalEpochs: integer("total_epochs").default(0), // How many epochs in this day
  
  // Raw compressed data (for restore if needed)
  compressedData: text("compressed_data"), // gzip compressed JSON of all epochs
  
  createdAt: timestamp("created_at").defaultNow(),
  compressedAt: timestamp("compressed_at"), // When was this data compressed
});

// Device Data table (for Garmin, Samsung, Apple, Coros, Strava data)
export const deviceData = pgTable("device_data", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  runId: varchar("run_id").references(() => runs.id),
  deviceType: text("device_type").notNull(), // 'garmin' | 'samsung' | 'apple' | 'coros' | 'strava'
  activityId: text("activity_id"), // External activity ID from device
  heartRateZones: jsonb("heart_rate_zones"), // Zone breakdown { zone1Minutes, zone2Minutes, etc }
  vo2Max: real("vo2_max"), // Fitness level metric
  trainingEffect: real("training_effect"), // 1.0 - 5.0
  recoveryTime: integer("recovery_time"), // Hours until recovered
  stressLevel: integer("stress_level"), // 0-100
  bodyBattery: integer("body_battery"), // 0-100
  restingHeartRate: integer("resting_heart_rate"),
  caloriesBurned: integer("calories_burned"),
  rawData: jsonb("raw_data"), // Full device response for debugging
  syncedAt: timestamp("synced_at").defaultNow(),
});

// Connected Devices table
export const connectedDevices = pgTable("connected_devices", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  deviceType: text("device_type").notNull(), // 'garmin' | 'samsung' | 'apple' | 'coros' | 'strava'
  deviceName: text("device_name"),
  deviceId: text("device_id"), // External device/athlete ID
  accessToken: text("access_token"), // Encrypted OAuth token
  refreshToken: text("refresh_token"), // Encrypted refresh token
  tokenExpiresAt: timestamp("token_expires_at"),
  lastSyncAt: timestamp("last_sync_at"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(), // NEW: Track permission changes
  grantedScopes: text("granted_scopes"), // NEW: Comma-separated list of granted OAuth scopes (Garmin only)
});

// Garmin Companion Real-time Data table
export const garminRealtimeData = pgTable("garmin_realtime_data", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  runId: varchar("run_id").references(() => runs.id),
  sessionId: text("session_id").notNull(), // Companion app session ID
  timestamp: timestamp("timestamp").notNull().defaultNow(),
  
  // Heart Rate
  heartRate: integer("heart_rate"), // bpm
  heartRateZone: integer("heart_rate_zone"), // 1-5
  
  // Location & Movement
  latitude: real("latitude"),
  longitude: real("longitude"),
  altitude: real("altitude"), // meters
  speed: real("speed"), // m/s
  pace: real("pace"), // seconds per km
  
  // Running Dynamics (from Garmin HRM-Pro or watch)
  cadence: integer("cadence"), // steps per minute
  strideLength: real("stride_length"), // meters
  groundContactTime: real("ground_contact_time"), // milliseconds
  groundContactBalance: real("ground_contact_balance"), // percentage left/right
  verticalOscillation: real("vertical_oscillation"), // centimeters
  verticalRatio: real("vertical_ratio"), // percentage
  
  // Power & Performance (if available)
  power: integer("power"), // watts

  // Respiration & Training Effect — the watch has been sending these in its per-second
  // stream (RunView.mc) since the live-coaching-dynamics enrichment feature, but until this
  // column existed they were silently dropped on ingest (POST /api/garmin-companion/data
  // accepted them in the payload with nowhere to put them). Added 2026-09 so live-coaching
  // enrichment (getWatchDynamicsEnrichment() in routes.ts) can reference them.
  respirationRate: real("respiration_rate"), // breaths/min
  aerobicTrainingEffect: real("aerobic_training_effect"), // 0-5
  anaerobicTrainingEffect: real("anaerobic_training_effect"), // 0-5

  // Environmental
  temperature: real("temperature"), // celsius
  
  // Activity Status
  activityType: text("activity_type"), // running, walking, cycling
  isMoving: boolean("is_moving").default(true),
  isPaused: boolean("is_paused").default(false),

  // Data source — identifies which device/platform produced this row
  source: text("source").default("garmin_watch"), // 'garmin_watch', 'samsung_watch', etc.
  
  // Cumulative stats at this point
  cumulativeDistance: real("cumulative_distance"), // meters
  cumulativeAscent: real("cumulative_ascent"), // meters
  cumulativeDescent: real("cumulative_descent"), // meters
  elapsedTime: integer("elapsed_time"), // seconds
  
  createdAt: timestamp("created_at").defaultNow(),
});

// Garmin Companion Sessions table
export const garminCompanionSessions = pgTable("garmin_companion_sessions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  runId: varchar("run_id").references(() => runs.id),
  sessionId: text("session_id").notNull().unique(), // Unique session identifier from companion app
  deviceId: text("device_id"), // Garmin device ID/serial
  deviceModel: text("device_model"), // e.g., "Forerunner 965"
  activityType: text("activity_type").default("running"),
  // When the user starts a planned coaching session on the watch, the iOS/web app passes
  // this ID so the Garmin webhook can auto-complete the session after the run syncs.
  plannedWorkoutId: varchar("planned_workout_id").references(() => plannedWorkouts.id, { onDelete: "set null" }),
  status: text("status").notNull().default("active"), // active, paused, completed, abandoned
  startedAt: timestamp("started_at").defaultNow(),
  endedAt: timestamp("ended_at"),
  lastDataAt: timestamp("last_data_at"),
  dataPointCount: integer("data_point_count").default(0),
  
  // Session summary (populated on end)
  totalDistance: real("total_distance"),
  totalDuration: integer("total_duration"), // seconds
  avgHeartRate: integer("avg_heart_rate"),
  maxHeartRate: integer("max_heart_rate"),
  avgCadence: integer("avg_cadence"),
  avgPace: real("avg_pace"),
  totalAscent: real("total_ascent"),
  totalDescent: real("total_descent"),
  
  createdAt: timestamp("created_at").defaultNow(),
});

// Garmin ConnectIQ pairing diagnostics — the SDK's device-selection hand-off to Garmin
// Connect Mobile fails silently on-device with no error surfaced to the app, so this is
// our only server-side visibility into where pairing broke down for a given user/build.
// Console logs alone don't scale once this is shipped to thousands of users, so events
// are persisted here (in addition to the console.log) for querying/aggregating drop-off.
// userId is nullable: the pairing-code flow (see garminPairingCodes below) logs events
// from the watch before it has any authenticated user — those rows carry pairingCode
// instead and get no userId until POST /pairing/confirm links the code to an account.
export const garminPairingDiagnostics = pgTable("garmin_pairing_diagnostics", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  pairingCode: text("pairing_code"), // set for pairing-code-flow events; correlates start/status/confirm for one attempt
  event: text("event").notNull(), // e.g. "pairDevice", "needsToInstallConnectMobile", "pairingCode.start", "pairingCode.confirm.success"
  details: jsonb("details"), // event-specific key/value details reported by the client
  appVersion: text("app_version"),
  iosVersion: text("ios_version"),
  deviceModel: text("device_model"), // iPhone model
  watchModel: text("watch_model"), // Garmin watch model/name, when known
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Self-configured pairing-code fallback — does not depend on Garmin's ConnectIQ SDK
// device-selection UI at all. The watch (unauthenticated) requests a short-lived code
// from the backend and displays it; the user types it into the already-logged-in iOS
// app; the backend links the code to that user and hands the watch a companion JWT on
// its next status poll. Exists because the ConnectIQ hand-off to Garmin Connect Mobile
// is confirmed unreliable (see garminPairingDiagnostics) and this path has no dependency
// on GCM's own UI ever rendering correctly.
export const garminPairingCodes = pgTable("garmin_pairing_codes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  // 6-digit numeric. NOT a DB-level unique constraint — codes are reused over the app's
  // lifetime once expired/confirmed, so uniqueness is only enforced app-side among
  // currently-pending, non-expired rows (see pairing/start handler) to avoid exhausting
  // the ~900k code space at scale.
  code: text("code").notNull(),
  watchDeviceId: text("watch_device_id").notNull(), // Sys.getDeviceSettings().uniqueIdentifier
  watchModel: text("watch_model"), // Sys.getDeviceSettings().partNumber
  watchAppVersion: text("watch_app_version"),
  status: text("status").notNull().default("pending"), // pending | confirmed | expired | invalidated
  userId: varchar("user_id").references(() => users.id), // set on confirm
  companionToken: text("companion_token"), // set on confirm; delivered to the watch on its next status poll
  attemptCount: integer("attempt_count").default(0), // failed /confirm attempts against this code
  createdAt: timestamp("created_at").defaultNow(),
  expiresAt: timestamp("expires_at").notNull(),
  confirmedAt: timestamp("confirmed_at"),
});

// ==================== COACHING COOLDOWN STATE ====================
// Cross-instance shared state for the in-run coaching cooldown manager
// (server/coaching-cooldown.ts). Must be persisted here rather than kept in
// process memory: the backend runs on Replit's autoscale deployment, which can
// run multiple server instances simultaneously behind a load balancer — an
// in-memory Map is invisible across instances, silently defeating the cooldown
// whenever two consecutive coaching requests for the same user land on
// different instances. Confirmed 2026-09-05: coaching cues firing as close as
// 18-23s apart in production despite the intended 90s non-milestone / 45s
// post-milestone rule.
export const coachingCooldownState = pgTable("coaching_cooldown_state", {
  userId: varchar("user_id").primaryKey().references(() => users.id),
  lastNonMilestoneAt: timestamp("last_non_milestone_at"),
  lastMilestoneAt: timestamp("last_milestone_at"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ==================== FITNESS & FRESHNESS TABLES ====================

// Daily Fitness table (stores daily CTL/ATL/TSB calculations)
export const dailyFitness = pgTable("daily_fitness", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  date: text("date").notNull(), // YYYY-MM-DD format
  ctl: real("ctl").notNull(), // Chronic Training Load (42-day average)
  atl: real("atl").notNull(), // Acute Training Load (7-day average)
  tsb: real("tsb").notNull(), // Training Stress Balance (Fitness - Fatigue)
  trainingLoad: integer("training_load").default(0), // Daily TSS
  status: text("status").notNull(), // overtrained, optimal, maintaining, detraining, etc.
  rampRate: real("ramp_rate"), // Weekly change in CTL
  injuryRisk: text("injury_risk"), // low, moderate, high
  createdAt: timestamp("created_at").defaultNow(),
});

// ==================== SEGMENT TABLES ====================

// Segments table (popular running segments)
export const segments = pgTable("segments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  startLat: real("start_lat").notNull(),
  startLng: real("start_lng").notNull(),
  endLat: real("end_lat").notNull(),
  endLng: real("end_lng").notNull(),
  polyline: text("polyline").notNull(), // Encoded polyline for matching
  distance: real("distance").notNull(), // meters
  elevationGain: real("elevation_gain"), // meters
  elevationLoss: real("elevation_loss"), // meters
  avgGradient: real("avg_gradient"), // percentage
  maxGradient: real("max_gradient"), // percentage
  terrainType: text("terrain_type"), // road, trail, track, mixed
  city: text("city"),
  country: text("country"),
  category: text("category").default("community"), // kom, sprint, climb, community
  effortCount: integer("effort_count").default(0),
  starCount: integer("star_count").default(0),
  createdById: varchar("created_by_user_id").references(() => users.id),
  isVerified: boolean("is_verified").default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

// Segment Efforts table (user attempts on segments)
export const segmentEfforts = pgTable("segment_efforts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  segmentId: varchar("segment_id").notNull().references(() => segments.id),
  userId: varchar("user_id").notNull().references(() => users.id),
  runId: varchar("run_id").notNull().references(() => runs.id),
  elapsedTime: integer("elapsed_time").notNull(), // seconds
  movingTime: integer("moving_time"), // seconds (excluding pauses)
  startIndex: integer("start_index").notNull(), // GPS track array index
  endIndex: integer("end_index").notNull(),
  avgHeartRate: integer("avg_heart_rate"),
  maxHeartRate: integer("max_heart_rate"),
  avgCadence: integer("avg_cadence"),
  avgPower: integer("avg_power"), // watts (if available)
  isPersonalRecord: boolean("is_personal_record").default(false),
  leaderboardRank: integer("leaderboard_rank"), // All-time rank
  yearlyRank: integer("yearly_rank"),
  monthlyRank: integer("monthly_rank"),
  achievementType: text("achievement_type"), // new_pr, kom, top_10, etc.
  createdAt: timestamp("created_at").defaultNow(),
});

// Segment Stars table (user's starred/favorite segments)
export const segmentStars = pgTable("segment_stars", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  segmentId: varchar("segment_id").notNull().references(() => segments.id),
  userId: varchar("user_id").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow(),
});

// ==================== TRAINING PLAN TABLES ====================

// Training Plans table
export const trainingPlans = pgTable("training_plans", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  goalType: text("goal_type").notNull(), // 5k, 10k, half_marathon, marathon, ultra
  targetDistance: real("target_distance"), // km
  targetTime: integer("target_time"), // seconds
  targetDate: timestamp("target_date"),
  currentWeek: integer("current_week").default(1),
  totalWeeks: integer("total_weeks").notNull(),
  experienceLevel: text("experience_level").notNull(), // beginner, intermediate, advanced
  weeklyMileageBase: real("weekly_mileage_base"), // km
  daysPerWeek: integer("days_per_week").default(4),
  includeSpeedWork: boolean("include_speed_work").default(true),
  includeHillWork: boolean("include_hill_work").default(true),
  includeLongRuns: boolean("include_long_runs").default(true),
  status: text("status").default("active"), // active, completed, paused
  aiGenerated: boolean("ai_generated").default(true),
  // Rolling block generation — we generate a block of weeks at a time rather than the full plan.
  // generatedThroughWeek: how many weeks exist in the DB right now (e.g. 4 out of 20).
  // nextBlockAt: when the next block should be generated (start of the last week of current block).
  generatedThroughWeek: integer("generated_through_week"),  // null = legacy plans (all weeks exist)
  nextBlockAt: timestamp("next_block_at"),                  // null = next block not yet scheduled
  // Session enrichment architecture — enriches sessions with runner-specific numeric targets post-generation.
  // enrichedThroughWeek: how many weeks have been enriched with real pace/HR targets.
  // null = legacy plan (no enrichment architecture); 2 = weeks 1-2 enriched; etc.
  enrichedThroughWeek: integer("enriched_through_week"),
  // Free-trial plan: only the first N non-rest sessions are unlocked and later blocks aren't
  // generated until the runner has AI Plans (server/plan-trial-cap.ts). NULL = no cap.
  trialSessionCap: integer("trial_session_cap"),
  // Pause / resume (server/plan-pause.ts): when the runner paused (status 'paused'), and why
  // (illness / injury / travel / other). Cleared on resume.
  pausedAt: timestamp("paused_at"),
  pauseReason: text("pause_reason"),
  // Days the schedule has been moved forward in total (resumes and missed-week shifts), so the
  // week-1 Monday the apps count weeks from can be found from shifted weeks (planWeekOneAnchor).
  scheduleShiftDays: integer("schedule_shift_days").default(0),
  // The runner's training days, Monday-first 1–7 (plan-training-days.ts); null = the AI picks.
  trainingDays: jsonb("training_days").$type<number[]>(),
  longRunDay: integer("long_run_day"),
  // Regular sessions (club runs, parkrun), Monday-first days (server/plan-regular-sessions.ts).
  regularSessions: jsonb("regular_sessions").$type<Array<{ name: string; dayOfWeek: number; time?: string; distanceKm?: number; countsTowardWeeklyTotal: boolean }>>(),
  // Injury/safety — populated by AI when active injuries are present at plan creation time.
  // Stored as a JSON string: { medicalClearanceRequired, prerequisiteChecks, stopCriteria, progressionGates, disclaimer }
  safetyDisclaimer: text("safety_disclaimer"),
  // Injuries used at plan creation — stored for reference during adaptation
  injuriesAtCreation: text("injuries_at_creation"), // JSON stringified array of InjuryInput objects
  createdAt: timestamp("created_at").defaultNow(),
  completedAt: timestamp("completed_at"),
});

// Weekly Plans table (breakdown of each week's training)
export const weeklyPlans = pgTable("weekly_plans", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  trainingPlanId: varchar("training_plan_id").notNull().references(() => trainingPlans.id),
  weekNumber: integer("week_number").notNull(),
  weekDescription: text("week_description"),
  totalDistance: real("total_distance"), // km for the week
  totalDuration: integer("total_duration"), // seconds
  focusArea: text("focus_area"), // endurance, speed, recovery, race_prep
  intensityLevel: text("intensity_level"), // easy, moderate, hard
  createdAt: timestamp("created_at").defaultNow(),
});

// Planned Workouts table
export const plannedWorkouts = pgTable("planned_workouts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  weeklyPlanId: varchar("weekly_plan_id").notNull().references(() => weeklyPlans.id),
  trainingPlanId: varchar("training_plan_id").notNull().references(() => trainingPlans.id),
  dayOfWeek: integer("day_of_week").notNull(), // 0-6 (Sunday-Saturday)
  scheduledDate: timestamp("scheduled_date"),
  workoutType: text("workout_type").notNull(), // easy, tempo, intervals, long_run, hill_repeats, recovery, rest
  distance: real("distance"), // km
  duration: integer("duration"), // seconds
  targetPace: text("target_pace"), // min/km
  intensity: text("intensity"), // z1, z2, z3, z4, z5 (heart rate zones)
  // HR Zone metadata — added to support personalized guidance based on device/HR history
  hrZoneNumber: integer("hr_zone_number"), // 1-5 if this workout focuses on a specific HR zone
  hrZoneMinBpm: integer("hr_zone_min_bpm"), // minimum BPM for target zone (calculated from age)
  hrZoneMaxBpm: integer("hr_zone_max_bpm"), // maximum BPM for target zone (calculated from age)
  hrZoneScenario: text("hr_zone_scenario"), // 'device' | 'history' | 'effort' | null — which scenario applies
  effortDescription: text("effort_description"), // For non-device scenarios: "gentle jog", "comfortably hold conversation", etc.
  description: text("description"),
  instructions: text("instructions"), // Detailed workout instructions
  // Interval/repeat workout metadata (for workoutType = "intervals" or "hill_repeats")
  intervalCount: integer("interval_count"), // Number of repetitions (e.g., 6 for 6x400m)
  intervalDistanceMeters: integer("interval_distance_meters"), // Distance of each interval (e.g., 400 for 400m)
  intervalDurationSeconds: integer("interval_duration_seconds"), // Duration if time-based (e.g., 120 for 2min)
  restDistanceMeters: integer("rest_distance_meters"), // Rest/recovery distance between intervals
  restDurationSeconds: integer("rest_duration_seconds"), // Rest/recovery duration between intervals
  intervalTargetPace: text("interval_target_pace"), // Target pace for work phase (mm:ss/km)
  restTargetPace: text("rest_target_pace"), // Target pace for recovery phase (mm:ss/km)
  intervalHeartRateMin: integer("interval_heart_rate_min"), // Min HR for work phase
  intervalHeartRateMax: integer("interval_heart_rate_max"), // Max HR for work phase
  restHeartRateMax: integer("rest_heart_rate_max"), // Max HR for recovery phase
  isCompleted: boolean("is_completed").default(false),
  completedRunId: varchar("completed_run_id").references(() => runs.id),
  
  // Session coaching instructions linkage
  sessionInstructionsId: varchar("session_instructions_id").references(() => sessionInstructions.id),
  sessionGoal: text("session_goal"), // "build_fitness", "develop_speed", "active_recovery", "endurance"
  sessionIntent: text("session_intent"), // What the session is designed to achieve
  // Enrichment architecture — effortLabel is GPT's coaching intent (e.g. "easy_aerobic", "threshold", "temperval").
  // Stored at plan generation time; numeric targets (targetPace, hrZone etc.) are filled by enrichment service.
  effortLabel: text("effort_label"),
  // isEnrichmentPending: true when the session was created under the new architecture and hasn't been enriched yet.
  // Used to show placeholder copy to the user until enrichment fires.
  isEnrichmentPending: boolean("is_enrichment_pending").default(false),
  // Session activity type — whether this workout is a "run" or "walk"
  // Used for AI coaching generation and pre-run briefing (defaults to "run")
  sessionType: text("session_type").notNull().default("run"),

  createdAt: timestamp("created_at").defaultNow(),
});

// Plan Adaptations table (track when AI adjusts the plan)
export const planAdaptations = pgTable("plan_adaptations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  trainingPlanId: varchar("training_plan_id").notNull().references(() => trainingPlans.id),
  adaptationDate: timestamp("adaptation_date").defaultNow(),
  reason: text("reason").notNull(), // run_data_feedback, missed_workout, injury, over_training, ahead_of_schedule
  changes: jsonb("changes"), // What was changed
  aiSuggestion: text("ai_suggestion"),
  status: varchar("status", { length: 50 }).default("pending"), // pending, accepted, declined
  userAccepted: boolean("user_accepted").default(false), // kept for backwards compatibility
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  // Indexes for performance
  trainingPlanIdIdx: index("idx_plan_adaptations_training_plan").on(table.trainingPlanId),
  statusIdx: index("idx_plan_adaptations_status").on(table.status),
  compositeIdx: index("idx_plan_adaptations_plan_status").on(table.trainingPlanId, table.status),
}));

// ==================== SHARED RUNS ====================

// Shared run links — each share creates a unique token for deep linking
export const sharedRuns = pgTable("shared_runs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  shareToken: varchar("share_token").notNull().unique(), // Short unique token for the URL
  runId: varchar("run_id").notNull().references(() => runs.id),
  sharerId: varchar("sharer_id").notNull().references(() => users.id), // Who shared it
  sharerName: text("sharer_name"), // Cached for the landing page
  // Cached run summary data for the public landing page (so we don't need auth)
  distanceKm: real("distance_km"),
  durationSeconds: integer("duration_seconds"),
  avgPace: text("avg_pace"),
  completedAt: timestamp("completed_at"),
  // Referral tracking
  viewCount: integer("view_count").default(0),
  installCount: integer("install_count").default(0),
  createdAt: timestamp("created_at").defaultNow(),
  expiresAt: timestamp("expires_at"), // Optional expiry
});

// ==================== SOCIAL FEED TABLES ====================

// Feed Activities table (social feed posts)
export const feedActivities = pgTable("feed_activities", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  runId: varchar("run_id").references(() => runs.id),
  goalId: varchar("goal_id").references(() => goals.id),
  achievementId: varchar("achievement_id"),
  activityType: text("activity_type").notNull(), // run_completed, goal_achieved, pr_achieved, segment_kr, joined_challenge
  content: text("content"), // Optional user comment
  visibility: text("visibility").default("friends"), // public, friends, private
  reactionCount: integer("reaction_count").default(0),
  commentCount: integer("comment_count").default(0),
  createdAt: timestamp("created_at").defaultNow(),
});

// Reactions table (kudos, fire, etc.)
export const reactions = pgTable("reactions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  activityId: varchar("activity_id").notNull().references(() => feedActivities.id),
  userId: varchar("user_id").notNull().references(() => users.id),
  reactionType: text("reaction_type").notNull(), // kudos, fire, strong, clap, heart
  createdAt: timestamp("created_at").defaultNow(),
});

// Activity Comments table
export const activityComments = pgTable("activity_comments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  activityId: varchar("activity_id").notNull().references(() => feedActivities.id),
  userId: varchar("user_id").notNull().references(() => users.id),
  comment: text("comment").notNull(),
  likeCount: integer("like_count").default(0),
  createdAt: timestamp("created_at").defaultNow(),
});

// Comment Likes table
export const commentLikes = pgTable("comment_likes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  commentId: varchar("comment_id").notNull().references(() => activityComments.id),
  userId: varchar("user_id").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow(),
});

// Clubs table (running clubs)
export const clubs = pgTable("clubs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  clubPicture: text("club_picture"),
  isPublic: boolean("is_public").default(true),
  memberCount: integer("member_count").default(0),
  createdById: varchar("created_by_user_id").notNull().references(() => users.id),
  city: text("city"),
  country: text("country"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Club Memberships table
export const clubMemberships = pgTable("club_memberships", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  clubId: varchar("club_id").notNull().references(() => clubs.id),
  userId: varchar("user_id").notNull().references(() => users.id),
  role: text("role").default("member"), // admin, moderator, member
  joinedAt: timestamp("joined_at").defaultNow(),
});

// Challenges table
export const challenges = pgTable("challenges", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  challengeType: text("challenge_type").notNull(), // distance, duration, frequency, segment
  targetValue: real("target_value").notNull(), // km, minutes, or count
  startDate: timestamp("start_date").notNull(),
  endDate: timestamp("end_date").notNull(),
  isPublic: boolean("is_public").default(true),
  participantCount: integer("participant_count").default(0),
  createdById: varchar("created_by_user_id").notNull().references(() => users.id),
  badgeImage: text("badge_image"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Challenge Participants table
export const challengeParticipants = pgTable("challenge_participants", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  challengeId: varchar("challenge_id").notNull().references(() => challenges.id),
  userId: varchar("user_id").notNull().references(() => users.id),
  currentProgress: real("current_progress").default(0),
  progressPercent: integer("progress_percent").default(0),
  isCompleted: boolean("is_completed").default(false),
  completedAt: timestamp("completed_at"),
  rank: integer("rank"), // Leaderboard rank
  joinedAt: timestamp("joined_at").defaultNow(),
});

// ==================== ACHIEVEMENTS TABLES ====================

// Achievements table (badge definitions)
export const achievements = pgTable("achievements", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description").notNull(),
  category: text("category").notNull(), // distance, speed, consistency, social, segment
  badgeImage: text("badge_image"),
  requirement: jsonb("requirement"), // Criteria for earning
  rarity: text("rarity").default("common"), // common, rare, epic, legendary
  points: integer("points").default(10),
  createdAt: timestamp("created_at").defaultNow(),
});

// User Achievements table
export const userAchievements = pgTable("user_achievements", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  achievementId: varchar("achievement_id").notNull().references(() => achievements.id),
  runId: varchar("run_id").references(() => runs.id), // Run that earned it
  earnedAt: timestamp("earned_at").defaultNow(),
  notificationSent: boolean("notification_sent").default(false),
});

// ==================== MOVEIQ ACTIVITY CLASSIFICATION ====================

// Garmin MoveIQ - AI-powered activity type detection
// Classifies activities into sub-types (e.g., Hurdles, Intervals, Trail)
export const garminMoveIQ = pgTable("garmin_move_iq", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  runId: varchar("run_id").references(() => runs.id), // Link to our runs table
  garminActivityId: text("garmin_activity_id"), // Reference to activity
  
  // MoveIQ Classification
  summaryId: text("summary_id"), // MoveIQ summary ID
  activityType: text("activity_type"), // e.g., "Running"
  activitySubType: text("activity_sub_type"), // e.g., "Hurdles", "Intervals", "Trail"
  
  // Timing
  calendarDate: text("calendar_date"), // YYYY-MM-DD
  startTimeInSeconds: integer("start_time_in_seconds"),
  durationInSeconds: integer("duration_in_seconds"),
  offsetInSeconds: integer("offset_in_seconds"), // Timezone offset
  
  // Metadata
  detectedAt: timestamp("detected_at").defaultNow(),
  rawData: jsonb("raw_data"), // Full MoveIQ payload
});

// ==================== WEBHOOK PROCESSING TABLES ====================

// OAuth State Store for secure OAuth flow (temporary, expires after 10 min)
export const oauthStateStore = pgTable("oauth_state_store", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  state: varchar("state").notNull().unique(), // The state parameter sent to OAuth provider
  userId: varchar("user_id").notNull(), // User who initiated the OAuth flow
  provider: varchar("provider").notNull(), // 'garmin', 'strava', etc.
  appRedirect: text("app_redirect"), // Deep link URL to redirect back to mobile app
  historyDays: integer("history_days").default(30), // Days of history to sync
  nonce: varchar("nonce"), // PKCE nonce for verifier lookup
  expiresAt: timestamp("expires_at").notNull(), // State expiration (10 minutes)
  createdAt: timestamp("created_at").defaultNow(),
});

// Garmin Webhook Failure Queue for retry logic
export const webhookFailureQueue = pgTable("webhook_failure_queue", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  webhookType: text("webhook_type").notNull(), // 'activities', 'sleep', 'daily', etc.
  userId: varchar("user_id"), // User ID if known
  payload: jsonb("payload").notNull(), // Full webhook payload
  error: text("error"), // Error message from processing
  retryCount: integer("retry_count").default(0),
  maxRetries: integer("max_retries").default(3),
  nextRetryAt: timestamp("next_retry_at").defaultNow(),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Garmin Webhook Events Log - comprehensive tracking of all webhook events
export const garminWebhookEvents = pgTable("garmin_webhook_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  webhookType: text("webhook_type").notNull().default('activities'), // 'activities', 'activity-details', etc.
  activityId: varchar("activity_id"), // Garmin activity ID
  userId: varchar("user_id"), // User ID if known
  deviceId: varchar("device_id"), // Garmin device ID
  status: text("status").notNull(), // 'received', 'created_run', 'merged_run', 'failed', 'skipped'
  matchScore: real("match_score"), // Fuzzy match score (0-100) if merged
  matchedRunId: varchar("matched_run_id"), // ID of existing run if merged
  newRunId: varchar("new_run_id"), // ID of new run if created
  activityType: text("activity_type"), // 'RUNNING', 'WALKING', etc.
  distanceInMeters: real("distance_in_meters"),
  durationInSeconds: integer("duration_in_seconds"),
  errorMessage: text("error_message"), // Error details if failed
  notificationSent: boolean("notification_sent").default(false), // Whether push notification was sent
  notificationType: text("notification_type"), // 'new_activity', 'run_enriched'
  isProcessed: boolean("is_processed").default(false), // Whether processing is complete
  processedAt: timestamp("processed_at"), // When processing completed
  rawPayload: jsonb("raw_payload"), // Full webhook payload for debugging
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Insert schemas
export const insertUserSchema = createInsertSchema(users).omit({ id: true, createdAt: true });
export const insertRunSchema = createInsertSchema(runs).omit({ id: true, completedAt: true });
export const insertRouteSchema = createInsertSchema(routes).omit({ id: true, createdAt: true });
export const insertGoalSchema = createInsertSchema(goals).omit({ id: true, createdAt: true, updatedAt: true });
export const insertFriendSchema = createInsertSchema(friends).omit({ id: true, createdAt: true });
export const insertFriendRequestSchema = createInsertSchema(friendRequests).omit({ id: true, createdAt: true });
export const insertNotificationSchema = createInsertSchema(notifications).omit({ id: true, createdAt: true });

// Types
export type User = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;
export type Run = typeof runs.$inferSelect;
export type InsertRun = z.infer<typeof insertRunSchema>;
export type ActivityMergeLog = typeof activityMergeLog.$inferSelect;
export type WatchBiometricSample = typeof watchBiometricSamples.$inferSelect;
export type InsertWatchBiometricSample = typeof watchBiometricSamples.$inferInsert;
export type Route = typeof routes.$inferSelect;
export type InsertRoute = z.infer<typeof insertRouteSchema>;
export type Goal = typeof goals.$inferSelect;
export type InsertGoal = z.infer<typeof insertGoalSchema>;
export type Friend = typeof friends.$inferSelect;
export type InsertFriend = z.infer<typeof insertFriendSchema>;
export type FriendRequest = typeof friendRequests.$inferSelect;
export type InsertFriendRequest = z.infer<typeof insertFriendRequestSchema>;
export type Notification = typeof notifications.$inferSelect;
export type InsertNotification = z.infer<typeof insertNotificationSchema>;
export type NotificationPreference = typeof notificationPreferences.$inferSelect;
export type LiveRunSession = typeof liveRunSessions.$inferSelect;
export type ObserverInvitation = typeof observerInvitations.$inferSelect;
export type GroupRun = typeof groupRuns.$inferSelect;
export type GroupRunParticipant = typeof groupRunParticipants.$inferSelect;
export type Event = typeof events.$inferSelect;
export type RouteRating = typeof routeRatings.$inferSelect;
export type RunAnalysis = typeof runAnalyses.$inferSelect;
export type DeviceData = typeof deviceData.$inferSelect;
export type ConnectedDevice = typeof connectedDevices.$inferSelect;
export type GarminWellnessMetric = typeof garminWellnessMetrics.$inferSelect;
export type GarminActivity = typeof garminActivities.$inferSelect;
export type GarminBodyComposition = typeof garminBodyComposition.$inferSelect;
export type GarminSkinTemperature = typeof garminSkinTemperature.$inferSelect;
export type GarminRealtimeData = typeof garminRealtimeData.$inferSelect;
export type GarminCompanionSession = typeof garminCompanionSessions.$inferSelect;
export type GarminPairingDiagnostic = typeof garminPairingDiagnostics.$inferSelect;
export type GarminPairingCode = typeof garminPairingCodes.$inferSelect;
export type DailyFitness = typeof dailyFitness.$inferSelect;
export type Segment = typeof segments.$inferSelect;
export type SegmentEffort = typeof segmentEfforts.$inferSelect;
export type SegmentStar = typeof segmentStars.$inferSelect;
export type TrainingPlan = typeof trainingPlans.$inferSelect;
export type WeeklyPlan = typeof weeklyPlans.$inferSelect;
export type PlannedWorkout = typeof plannedWorkouts.$inferSelect;
export type PlanAdaptation = typeof planAdaptations.$inferSelect;
export type FeedActivity = typeof feedActivities.$inferSelect;
export type Reaction = typeof reactions.$inferSelect;
export type ActivityComment = typeof activityComments.$inferSelect;
export type CommentLike = typeof commentLikes.$inferSelect;
export type Club = typeof clubs.$inferSelect;
export type ClubMembership = typeof clubMemberships.$inferSelect;
export type Challenge = typeof challenges.$inferSelect;
export type ChallengeParticipant = typeof challengeParticipants.$inferSelect;
export type Achievement = typeof achievements.$inferSelect;
export type UserAchievement = typeof userAchievements.$inferSelect;
export type SharedRun = typeof sharedRuns.$inferSelect;
export type OauthStateStore = typeof oauthStateStore.$inferSelect;
export type WebhookFailureQueue = typeof webhookFailureQueue.$inferSelect;
export type GarminWebhookEvent = typeof garminWebhookEvents.$inferSelect;
export type GarminMoveIQ = typeof garminMoveIQ.$inferSelect;
export type GarminBloodPressure = typeof garminBloodPressure.$inferSelect;
export type GarminEpochRaw = typeof garminEpochsRaw.$inferSelect;
export type GarminEpochAggregate = typeof garminEpochsAggregate.$inferSelect;
export type GarminHealthSnapshot = typeof garminHealthSnapshots.$inferSelect;

// ==================== SESSION COACHING INSTRUCTIONS ====================

// Session instructions table — stores AI-generated coaching plan per workout
export const sessionInstructions = pgTable("session_instructions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  plannedWorkoutId: varchar("planned_workout_id")
    .notNull()
    .unique()
    .references(() => plannedWorkouts.id, { onDelete: "cascade" }),

  // Pre-run brief
  preRunBrief: text("pre_run_brief").notNull(),

  // Session structure with phases, triggers, and guidance
  sessionStructure: jsonb("session_structure").notNull(),

  // Tone/style AI-determined for THIS specific session (can differ from user preference)
  aiDeterminedTone: text("ai_determined_tone").notNull(), // "light_fun", "direct", "motivational", "calm", "serious"
  aiDeterminedIntensity: text("ai_determined_intensity").notNull(), // "relaxed", "moderate", "intense"
  toneReasoning: text("tone_reasoning"), // Why AI chose this tone (for debugging/insights)

  // Coaching style details
  coachingStyle: jsonb("coaching_style").notNull(), // { tone, encouragementLevel, detailDepth, technicalDepth }
  insightFilters: jsonb("insight_filters"), // { include: [...], exclude: [...] }

  // Metadata for reference
  generatedAt: timestamp("generated_at").defaultNow(),
  generatedVersion: text("generated_version").default("1.0"),

  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type SessionInstructions = typeof sessionInstructions.$inferSelect;
export type InsertSessionInstructions = typeof sessionInstructions.$inferInsert;

// ==================== COACHING SESSION EVENTS ====================

// Coaching session events — tracks what coaching was delivered during a run
export const coachingSessionEvents = pgTable("coaching_session_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  runId: varchar("run_id")
    .notNull()
    .references(() => runs.id, { onDelete: "cascade" }),
  plannedWorkoutId: varchar("planned_workout_id").references(() => plannedWorkouts.id),

  eventType: text("event_type").notNull(), // "interval_start", "pace_coaching", "recovery_guidance", etc
  eventPhase: text("event_phase"), // "warmup", "interval_2_of_6", "recovery", etc
  coachingMessage: text("coaching_message"),
  coachingAudioUrl: text("coaching_audio_url"),

  userMetrics: jsonb("user_metrics"), // Current pace, HR, distance, etc at time of coaching
  toneUsed: text("tone_used"), // Actual tone delivered
  userEngagement: text("user_engagement"), // "positive", "neutral", "struggled"

  triggeredAt: timestamp("triggered_at").defaultNow(),
  createdAt: timestamp("created_at").defaultNow(),
});

export type CoachingSessionEvent = typeof coachingSessionEvents.$inferSelect;
export type InsertCoachingSessionEvent = typeof coachingSessionEvents.$inferInsert;

// ==================== KNOWN ROUTES (Route Memory Engine) ====================

/**
 * Stores fingerprints of recurring routes for each user.
 * Auto-created after a user runs from the same GPS location 2+ times.
 * Powers the Route Memory Engine — enables split comparisons, elevation
 * anticipation, and personalised coaching on familiar runs.
 */
export const knownRoutes = pgTable("known_routes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),

  // Human-readable names
  name: text("name"),                  // Auto-generated (e.g. "Saturday Morning Loop")
  displayName: text("display_name"),   // User-editable friendly name
  // "run" | "walk" — a route only matches and learns from sessions of its own type
  sessionType: text("session_type").notNull().default("run"),

  // Location fingerprint — centroid of all observed start points
  startLat: real("start_lat").notNull(),
  startLng: real("start_lng").notNull(),
  startRadiusM: real("start_radius_m").default(75), // Adaptive match radius in metres

  // Route characteristics
  typicalDistanceKm: real("typical_distance_km"),
  elevationProfile: jsonb("elevation_profile"),    // [{pct: 0.0, altM: 45}, ...] normalised 0–1
  notableSegments: jsonb("notable_segments"),      // [{name, startPct, endPct, gradient, severity, coachingNote}]
  terrainType: text("terrain_type"),               // "road" | "trail" | "track" | "mixed"

  // Temporal fingerprint — when does the user typically run this route?
  typicalDaysOfWeek: jsonb("typical_days_of_week"), // [6] = Saturday, [1,3] = Mon+Wed
  typicalStartHour: integer("typical_start_hour"),  // 8 = 8am
  typicalStartMinute: integer("typical_start_minute"), // 0 = on the hour

  // Run history summary
  runCount: integer("run_count").default(0).notNull(),
  firstRunAt: timestamp("first_run_at"),
  lastRunAt: timestamp("last_run_at"),
  constituentRunIds: jsonb("constituent_run_ids"), // string[] — IDs of runs that built this fingerprint

  // All-time stats for this route
  bestTimeMs: integer("best_time_ms"),             // Personal best duration in milliseconds
  avgTimeMs: integer("avg_time_ms"),
  avgPaceSecPerKm: real("avg_pace_sec_per_km"),

  // km-by-km split profiles — averages across all runs on this route
  splitProfiles: jsonb("split_profiles"),          // [{km, avgSecPerKm, bestSecPerKm, worstSecPerKm, runCount}]

  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type KnownRoute = typeof knownRoutes.$inferSelect;
export type InsertKnownRoute = typeof knownRoutes.$inferInsert;

// ==================== USER STATS CACHE ====================

/**
 * Pre-computed all-time stats and personal bests per user.
 *
 * Updated incrementally after each run save — makes My Data screen reads O(1)
 * regardless of how many runs a user has accumulated. Backfilled for existing
 * users on first cache miss (see user-stats-cache.ts).
 */
export const userStats = pgTable("user_stats", {
  userId: varchar("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  updatedAt: timestamp("updated_at").defaultNow(),

  // ── All-time cumulative totals (incremented on each run save) ────────────
  totalRuns:            integer("total_runs").default(0).notNull(),
  totalDistanceKm:      real("total_distance_km").default(0).notNull(),
  totalDurationSeconds: integer("total_duration_seconds").default(0).notNull(),
  totalElevationGainM:  real("total_elevation_gain_m").default(0).notNull(),
  totalCalories:        integer("total_calories").default(0).notNull(),
  totalActiveCalories:  integer("total_active_calories").default(0).notNull(),
  avgPaceMinPerKm:      real("avg_pace_min_per_km"),
  fastestPaceMinPerKm:  real("fastest_pace_min_per_km"),
  longestRunKm:         real("longest_run_km").default(0).notNull(),

  // ── Personal bests — only updated when a new run beats the record ────────
  pb1kDurationMs:       integer("pb_1k_duration_ms"),
  pb1kRunId:            varchar("pb_1k_run_id"),
  pb1kDate:             timestamp("pb_1k_date"),

  pbMileDurationMs:     integer("pb_mile_duration_ms"),
  pbMileRunId:          varchar("pb_mile_run_id"),
  pbMileDate:           timestamp("pb_mile_date"),

  pb5kDurationMs:       integer("pb_5k_duration_ms"),
  pb5kRunId:            varchar("pb_5k_run_id"),
  pb5kDate:             timestamp("pb_5k_date"),

  pb10kDurationMs:      integer("pb_10k_duration_ms"),
  pb10kRunId:           varchar("pb_10k_run_id"),
  pb10kDate:            timestamp("pb_10k_date"),

  pb20kDurationMs:      integer("pb_20k_duration_ms"),
  pb20kRunId:           varchar("pb_20k_run_id"),
  pb20kDate:            timestamp("pb_20k_date"),

  pbHalfDurationMs:     integer("pb_half_duration_ms"),
  pbHalfRunId:          varchar("pb_half_run_id"),
  pbHalfDate:           timestamp("pb_half_date"),

  pbMarathonDurationMs: integer("pb_marathon_duration_ms"),
  pbMarathonRunId:      varchar("pb_marathon_run_id"),
  pbMarathonDate:       timestamp("pb_marathon_date"),

  // ── All-time achievements ────────────────────────────────────────
  longestRunTimeSec:    integer("longest_run_time_sec"),
  highestElevationM:    real("highest_elevation_m"),
  mostConsecutiveRuns:  integer("most_consecutive_runs").default(0),
  goalsAchieved:        integer("goals_achieved").default(0),

  // ── AI Runner Profile — "What I know about you" ──────────────────────────
  // A living, AI-generated plain-text summary of this runner. Updated after
  // every run. Injected into AI prompts across the app (plan generation,
  // pre-run insights, route suggestions, in-run coaching, post-run analysis)
  // so every feature has immediate personal context without re-joining tables.
  //
  // Example content:
  //   "Dan is an intermediate runner, 34M, training for a half marathon in
  //    June. Averages 3 runs/week, 25km/week. Strong on flat tempo runs but
  //    struggles with hills — often gets a stitch at ~3km on hilly routes.
  //    Best 5K: 24:12 (improving). Current plan: Week 6 of 12. Last run: 8km
  //    easy, felt good. Focus: build aerobic base, avoid overstriding."
  aiRunnerProfile:      text("ai_runner_profile"),
  aiRunnerProfileUpdatedAt: timestamp("ai_runner_profile_updated_at"),

  // ── Coaching Observations — "What the AI coach has learned about this runner" ──
  // A rolling JSONB array of up to 20 structured observations extracted from
  // post-run analyses.  Each entry captures patterns, tendencies, pacing habits,
  // mental game notes, and adaptation signals that emerge from actual run data.
  //
  // This powers the two-layer learning loop:
  //   Approach B — observations feed directly into profile regeneration as context
  //   Approach C — the profile itself is updated (not rewritten) each run, so
  //                insights accumulate rather than being reset from raw data.
  //
  // Example entry:
  //   { date: "2026-05-10", workoutType: "tempo", distanceKm: 8.5,
  //     patternObserved: "Negative split on flat tempo — runner is learning to pace",
  //     progressionNote: "Pace 8s/km faster than 3 weeks ago at same HR",
  //     struggleNote: "Cadence drops from 172 to 163 in final 2km under fatigue",
  //     adaptationSignal: "HR 10bpm lower at equivalent effort — aerobic base building",
  //     performanceScore: 82 }
  coachingObservations: jsonb("coaching_observations"),
});

export type UserStats = typeof userStats.$inferSelect;
export type InsertUserStats = typeof userStats.$inferInsert;

// Password reset tokens
export const passwordResetTokens = pgTable("password_reset_tokens", {
  token: text("token").primaryKey(),
  userId: varchar("user_id").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;

// Monthly Usage Tracking — one row per (user, calendar month).
// Each gated feature increments its counter here; the server checks these
// against tier limits before allowing each operation.
//
// yearMonth format: "YYYY-MM" e.g. "2026-04"  — resets automatically because
// each month gets a fresh row via INSERT ... ON CONFLICT DO UPDATE.
export const monthlyUsage = pgTable("monthly_usage", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  yearMonth: text("year_month").notNull(), // e.g. "2026-04"
  // Feature usage counters
  aiCoachingKm: real("ai_coaching_km").notNull().default(0),
  trainingPlansGenerated: integer("training_plans_generated").notNull().default(0),
  routesGenerated: integer("routes_generated").notNull().default(0),
  postRunAnalyses: integer("post_run_analyses").notNull().default(0),
  // One-off AI-designed sessions (server/routes-single-sessions.ts)
  singleSessionsGenerated: integer("single_sessions_generated").notNull().default(0),
  // Features for which the "approaching your monthly limit" email has already gone out
  // this month (values are TierLimits keys) — sent at most once per feature per month.
  // See usage-service.ts maybeSendUsageAlert().
  usageAlertsSent: text("usage_alerts_sent").array().notNull().default(sql`'{}'::text[]`),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type MonthlyUsage = typeof monthlyUsage.$inferSelect;
export type InsertMonthlyUsage = typeof monthlyUsage.$inferInsert;

// ─── Group Runs ──────────────────────────────────────────────────────────────

export const groupRuns = pgTable("group_runs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  hostUserId: varchar("host_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  routeId: varchar("route_id"),
  mode: text("mode"),
  title: text("title"),
  description: text("description").notNull().default(""),
  targetDistance: real("target_distance"),
  targetPace: text("target_pace"),
  inviteToken: text("invite_token"),
  status: text("status").notNull().default("upcoming"),
  plannedStartAt: timestamp("planned_start_at"),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  createdAt: timestamp("created_at").defaultNow(),
  meetingPoint: text("meeting_point"),
  meetingLat: real("meeting_lat"),
  meetingLng: real("meeting_lng"),
  maxParticipants: integer("max_participants").default(10),
  isPublic: boolean("is_public").notNull().default(true),
});

export type GroupRun = typeof groupRuns.$inferSelect;
export type InsertGroupRun = typeof groupRuns.$inferInsert;

export const groupRunParticipants = pgTable("group_run_participants", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  groupRunId: varchar("group_run_id").notNull().references(() => groupRuns.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("participant"),              // organiser|participant
  invitationStatus: text("invitation_status").notNull().default("accepted"), // pending|accepted|declined
  readyToStart: boolean("ready_to_start").notNull().default(false),
  runId: varchar("run_id").references(() => runs.id),              // linked completed run
  joinedAt: timestamp("joined_at").defaultNow(),
  startedAt: timestamp("started_at"),                                // when the participant's app started recording this group run
  completedAt: timestamp("completed_at"),                            // when the participant finished their run
});

export type GroupRunParticipant = typeof groupRunParticipants.$inferSelect;
export type InsertGroupRunParticipant = typeof groupRunParticipants.$inferInsert;

// Interest registrations — pre-launch waitlist
export const interestRegistrations = pgTable("interest_registrations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  email: text("email").notNull(),
  country: text("country").notNull(),
  message: text("message"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertInterestRegistrationSchema = createInsertSchema(interestRegistrations).omit({ id: true, createdAt: true });
export type InsertInterestRegistration = z.infer<typeof insertInterestRegistrationSchema>;
export type InterestRegistration = typeof interestRegistrations.$inferSelect;

// ─── API Cost Logs ────────────────────────────────────────────────────────────
// Tracks every paid API call made by the platform.
// Used by the admin cost dashboard to show real spend broken down by service.
//
// service values: 'openai_chat' | 'openai_tts' | 'polly' | 'graphhopper'
// operation examples: 'coaching', 'post_run_analysis', 'training_plan', 'tts', 'route_generation'
export const apiCostLogs = pgTable("api_cost_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  service: text("service").notNull(),
  operation: text("operation").notNull(),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  characters: integer("characters"),
  requests: integer("requests").notNull().default(1),
  estimatedCostUsd: real("estimated_cost_usd").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow(),
});

export type ApiCostLog = typeof apiCostLogs.$inferSelect;
export type InsertApiCostLog = typeof apiCostLogs.$inferInsert;

// ─── Infrastructure Cost Overrides ────────────────────────────────────────────
// Admin can manually enter monthly Replit and Neon costs here.
// These can't be tracked programmatically so they're entered by hand each month.
export const infraCosts = pgTable("infra_costs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  yearMonth: text("year_month").notNull().unique(),
  replitCostUsd: real("replit_cost_usd").default(0),
  neonCostUsd: real("neon_cost_usd").default(0),
  otherCostUsd: real("other_cost_usd").default(0),
  notes: text("notes"),
  updatedAt: timestamp("updated_at").defaultNow(),
});
