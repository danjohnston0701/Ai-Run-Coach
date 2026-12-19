import { normalizeEmail } from "./utils/normalize-email";
import { syncCurrentWeek } from "./plan-current-week";
import type { Express, Request, Response, NextFunction } from "express";
import { nameUseRule, noteCueSpoken } from "./coach-name-use";
import { ageFromDob } from "./heart-rate-zones";
import { sendNewPlanReviewEmail } from "./plan-review-email";
import { ensureRunWeather, weatherCodeToCondition, weatherFromClientFields } from "./run-weather";
import { createServer, type Server } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { eq, and, or, gte, gt, lt, desc, asc, lte, count, isNull, isNotNull, inArray } from "drizzle-orm";
import { storage } from "./storage";
import { toClientUser, normalizeSessionType } from "./user-serializer";
import { db } from "./db";
import { onWatchCompanionSeen, onRunSavedForWatchOnboarding } from "./watch-onboarding";
import { onRunSaved, onRunDeleted } from "./user-stats-cache";
import { claimCompanionSessionRun } from "./companion-run-claim";
import { afterWatchRunSaved, fillTimeInZones } from "./run-post-save";
import { getRunForReader, getRunForOwner, ONBOARDING_TOUR_DEMO_RUN_ID } from "./run-access";
import { getRunnerProfile, runnerProfileBlock, persistCoachingObservation, refreshRunnerProfile } from "./runner-profile-service";
import { 
  garminWellnessMetrics, connectedDevices, garminActivities, garminBodyComposition, 
  runs, garminRealtimeData, garminCompanionSessions, garminPairingDiagnostics, garminPairingCodes,
  dailyFitness, segmentEfforts, segmentStars, segments,
  trainingPlans, weeklyPlans, plannedWorkouts, planAdaptations, sessionInstructions as sessionInstructionsTable,
  feedActivities, reactions, activityComments, commentLikes,
  clubs, clubMemberships, challenges, challengeParticipants, groupRunParticipants, groupRuns,
  achievements, userAchievements, goals, users, notificationPreferences,
  sharedRuns, webhookFailureQueue, garminMoveIQ, garminBloodPressure,
  garminEpochsRaw, garminEpochsAggregate, garminHealthSnapshots, garminSkinTemperature,
  friendRequests, userStats, apiCostLogs, infraCosts, monthlyUsage
} from "@shared/schema";
import { DateTime } from "luxon";
import polylineCodec from "@mapbox/polyline";
import { sql } from "drizzle-orm";
import { resolveWatchModel } from "./garmin-device-models";
import { 
  generateToken, 
  hashPassword, 
  comparePassword, 
  authMiddleware, 
  optionalAuthMiddleware,
  requireEntitledUser,
  requireCoachingQuota,
  userLoadedForRequest,
  type AuthenticatedRequest 
} from "./auth";
import {
  calculateTSS,
  updateDailyFitness,
  recalculateHistoricalFitness,
  getFitnessTrend,
  getCurrentFitness,
  getFitnessRecommendations
} from "./fitness-service";
import {
  fuzzyMatchGarminToAiRunCoachRun,
  mergeGarminActivityWithAiRunCoachRun,
  processGarminActivityForMerge,
} from "./activity-merge-service";
import {
  matchRunToSegments,
  reprocessRunForSegments,
  createSegmentFromRun
} from "./segment-matching-service";
import {
  generateTrainingPlan,
  adaptTrainingPlan,
  completeWorkout,
  reassessTrainingPlansWithRunData,
  generateNextBlock,
  checkAndGeneratePendingBlocks,
  isNextBlockGenerating,
} from "./training-plan-service";
import {
  sendActivityNotification,
  getUnreadNotificationCount
} from "./notification-service";
import { getUsageWithLimits, checkAndEnforceLimit, recordUsage, FEATURE_LABELS, featureNotIncludedResponse, effectiveTier as resolveEffectiveTier, WHOLE_TRIAL_FEATURES } from "./usage-service";
import { FREE_TRIAL_DAYS } from "./tier-limits";
import { checkCooldown, recordFired, buildSkipResponse } from "./coaching-cooldown";
import {
  checkAchievementsAfterRun,
  getUserAchievements,
  initializeAchievements
} from "./achievements-service";
import garminOAuthRouter from "./garmin-oauth-bridge";
import stravaOAuthRouter, { ensureStravaWebhookSubscription } from "./strava-oauth-bridge";
import { revokeDisconnectedStravaAuthorisations } from "./strava-slot-swap";
import {
  extractHeartRateData,
  extractPaceData as extractPaceDataDetailed,
  extractKmSplits,
  extractGpsTrack,
  buildDetailedMetricsFromGarminActivity,
  computeKmSplitsFromSamples,
  computeKmSplitsFromGpsTrack,
  hasIdenticalKmSplits,
} from "./garmin-detailed-metrics";
import { generateFitFile } from "./fit-file-generator";
import {
  uploadRunToStrava,
  pollUploadStatus,
} from "./strava-upload-service";
import { refreshStravaToken } from "./strava-oauth-service";
import adaptationRouter from "./routes-adaptation";
import myDataRouter from "./routes-my-data";
import achievementsRouter from "./routes-achievements";
import healthImportRouter from "./routes-health-import";
import googlePlayRouter from "./routes-google-play";
import guestTourRouter, { markGuestTourConverted } from "./routes-guest-tour";
import { runDistanceKm } from "./utils/run-units";
import { rankGroupResults } from "./group-run-results";
import realtimeCoachingRouter from "./real-time-coaching-integration";
import { registerSessionCoachingRoutes } from "./routes-session-coaching";
import { registerSingleSessionRoutes } from "./routes-single-sessions";
import { registerDevUpdatesRoutes } from "./routes-dev-updates";
import { registerAdminPushRoutes } from "./routes-admin-push";
import { registerGroupRunNowRoutes, notifyGroupRunInvite } from "./routes-group-runs-now";
import { registerTeamRoutes } from "./routes-teams";
import { registerRunEndTrimRoutes } from "./routes-run-end-trim";
import { registerRunCompareRoutes } from "./routes-run-compare";
import { registerPlanPauseRoutes } from "./routes-plan-pause";
import { parseTrainingDays, changeTrainingDays, TrainingDaysError } from "./plan-training-days";
import { pausePlan, resumePlan, PlanPauseError } from "./plan-pause";
import { registerBadgeRoutes } from "./routes-badges";
import { registerYearInReviewRoutes } from "./routes-year-in-review";
import { registerLifecycleEmailRoutes } from "./routes-lifecycle-emails";
import { registerHowToVideoRoutes } from "./routes-how-to-videos";
import { registerUserActivityRoutes, logUserActivity, clientPlatform } from "./user-activity";
import { autoCompleteLinkedWorkout, enrichWeeksAfterOrientation, normalizePlanSessionChoice } from "./plan-run-sync";
import { createPlanJob, finishPlanJob, failPlanJob, getPlanJob, getGeneratingPlanJob } from "./plan-jobs";
import { whileRunnerWaits } from "./plan-ai";
import { recognizeRoute, updateKnownRoutes, dropMismatchedRouteContext } from "./route-recognition-service";
import { resolveGarminUser, resolveGarminUserByActivity } from "./garmin-user-resolver";
import { normalizeSeriesFields, RECORDING_SOURCES, NON_PLAN_WORKOUT_TYPES, parseWeightKg, localDateTime, defaultRunName, upgradedSessionName, phoneWinsOverWatchDefaults } from "./utils/run-derivation";
import { firstNameOf } from "./utils/first-name";
import { parseGoalDate } from "./utils/parse-goal-date";
import { findGoalForPlan, MAX_RACE_PLAN_WEEKS, weeksToRace } from "./plan-goal-match";
import { isWellbeingPlanType, standardDistanceKm, planTypeForHealthTarget, wellbeingGoalTitle } from "./plan-wellbeing";
import { recordHeartRateDeviceReported } from "./hr-source";
import { saneWatchElevation } from "./utils/watch-elevation";
import { capForNewPlan, isWorkoutLocked, lockedWorkoutIdsForPlan, activePlanCap, PLAN_SESSION_LOCKED, TRIAL_PLAN_SESSION_CAP } from "./plan-trial-cap";
import {
  snapTrackToOSMSegments,
  recordSegmentUsage,
  analyzeRouteCharacteristics
} from "./osm-segment-intelligence";
import {
  generateIntelligentRoute,
  NoRoutesError
} from "./intelligent-route-generation";

// run_date/run_time are the runner's LOCAL date/time of the START (what createRun's
// derivation writes). The watch insert paths below used to stamp the server's clock
// (UTC on Replit) at the END of the run — a 07:10 Houston run read "12:51", hours away
// from the phone run the same runner did three minutes later.
async function runLocalStart(userId: string, startedAt: Date): Promise<{ runDate: string; runTime: string }> {
  const [u] = await db.select({ timezone: users.timezone }).from(users).where(eq(users.id, userId)).limit(1);
  const local = localDateTime(startedAt, u?.timezone);
  return { runDate: local.date, runTime: local.time };
}

export async function registerRoutes(app: Express): Promise<Server> {

  // ==================== ANDROID APP LINKS ====================
  // Digital Asset Links — required for Android App Links (verified domain ownership).
  // Google Play Console checks this URL to confirm the app is authorised to handle
  // links for airuncoach.live. Must be served with Content-Type: application/json.
  app.get("/.well-known/assetlinks.json", (_req: Request, res: Response) => {
    res.setHeader("Content-Type", "application/json");
    res.json([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "live.airuncoach.airuncoach",
          sha256_cert_fingerprints: [
            "C2:39:48:B9:28:2C:8E:C5:39:69:37:36:64:5B:8F:CB:20:A6:F6:41:9C:AC:E3:DE:54:92:7A:73:F2:2E:0D:25",
          ],
        },
      },
    ]);
  });

  // ==================== GARMIN OAUTH BRIDGE ====================
  app.use(garminOAuthRouter);
  
  // ==================== STRAVA OAUTH BRIDGE ====================
  app.use(stravaOAuthRouter);
  app.use(healthImportRouter); // POST /api/runs/import-health (replaces the Strava import)

  // Ensure Strava webhook subscription is active (runs asynchronously, won't block startup)
  ensureStravaWebhookSubscription().catch(err =>
    console.error('[Strava Webhook] Startup auto-register failed:', err.message)
  );
  // Revoke Strava for runners who disconnected before revoking worked (strava-slot-swap.ts).
  // Not on local test servers: a Neon branch holds production tokens. Not on a host with
  // CRON_ENABLED=false either: like every other sweep, it runs on one host only while two serve.
  if (process.env.DISABLE_SCHEDULER !== "1" && process.env.CRON_ENABLED !== "false") {
    setTimeout(() => { void revokeDisconnectedStravaAuthorisations(); }, 30_000);
  }
  
  app.use("/api", adaptationRouter);
  app.use("/api/my-data", myDataRouter);
  app.use("/api/coaching", realtimeCoachingRouter); // Real-time biomechanical coaching
  app.use("/api", achievementsRouter);
  app.use("/api", googlePlayRouter); // Google Play RTDN (Pub/Sub push) — see routes-google-play.ts
  app.use("/api", guestTourRouter); // pre-login "Take a Tour" tracking — see routes-guest-tour.ts
  registerSessionCoachingRoutes(app);
  registerSingleSessionRoutes(app); // one-off AI-designed sessions — see routes-single-sessions.ts
  registerGroupRunNowRoutes(app); // Setup-screen group run: real group run + invites at prepare — see routes-group-runs-now.ts
  registerAdminPushRoutes(app); // Admin "Send push" to one runner (/admin/push) — see routes-admin-push.ts
  registerDevUpdatesRoutes(app); // Development updates & asks (/admin/dev-updates) — see routes-dev-updates.ts
  registerTeamRoutes(app); // teams + coach console (/join/:code, /coach) — see teams.ts
  registerRunEndTrimRoutes(app, transformRunForAndroid); // "forgot to stop" Run Summary trim
  registerRunCompareRoutes(app); // compare 2–3 runs: overlays + AI "why"
  registerPlanPauseRoutes(app); // pause / resume a training plan (plan-pause.ts)
  // Change a running plan's training days from next week on (plan-training-days.ts)
  app.put("/api/training-plans/:planId/training-days", authMiddleware, async (req: any, res: any) => {
    try {
      res.json(await changeTrainingDays(req.params.planId, req.user!.userId, req.body));
    } catch (err: any) {
      if (err instanceof TrainingDaysError) return res.status(err.status).json({ error: err.message });
      console.error("[TrainingDays] change failed:", err);
      res.status(500).json({ error: "Couldn't change your training days" });
    }
  });
  registerBadgeRoutes(app); // badges: trophy cabinet + per-run badges (server/badges.ts)
  registerYearInReviewRoutes(app); // My Data → Your year (server/year-in-review.ts)
  registerLifecycleEmailRoutes(app); // welcome / trial reminder emails: unsubscribe + admin preview
  registerHowToVideoRoutes(app); // Connected Devices "watch the demo" videos
  registerUserActivityRoutes(app); // POST /api/user-activity — app-side actions for the user_activity log

  // Version probe — tells us immediately which build is running
  app.get("/api/version", (_req: Request, res: Response) => {
    res.json({ v: "2026-03-25-v5", status: "ok" });
  });

  // GET /api/googlePlayPricing — Public endpoint for Android app pricing
  // Returns all Google Play Store pricing by currency for all subscription tiers and periods
  // iOS should use /api/applePricing (managed separately in App Store Connect)
  app.get("/api/googlePlayPricing", (_req: Request, res: Response) => {
    try {
      // Keys are at the ROOT of the response (not nested under "subscriptions")
      // so the Android GooglePlayPricingResponse / iOS Codable models decode directly.
      const pricingData = {
        source: "Google Play Store",
        updated_at: "2026-07-14",
        note: "All prices in local currency. Annual subscriptions offer ~1 month free vs monthly.",
        "lite_monthly": {
          tier: "Lite",
          period: "monthly",
          default_usd: 5.99,
          by_currency: {
            "USD": 5.99, "EUR": 6.99, "GBP": 5.49, "JPY": 1160, "CAD": 8.99, "AUD": 10.99, "NZD": 9.99, "CHF": 5.50, "INR": 725, "MXN": 132.50, "BRL": 33.99, "SGD": 8.99, "THB": 237.50, "KRW": 10500, "AED": 24.99, "RUB": 499.00, "ZAR": 122.49, "DZD": 862.50, "BDT": 900.00, "CZK": 169.99, "DKK": 52.50, "EGP": 369.99, "GHS": 90.00, "HKD": 49.95, "HUF": 2599.50, "IDR": 119500.00, "IQD": 8500.00, "ILS": 19.50, "KES": 950.00, "KZT": 3595.00, "MAD": 72.49, "MYR": 28.49, "MMK": 13500.00, "NOK": 79.50, "NGN": 9750.00, "PKR": 1800.00, "PHP": 449.50, "PLN": 30.49, "QAR": 23.50, "RON": 34.99, "SAR": 27.99, "RSD": 799.50, "SEK": 79.50, "LKR": 2187.50, "TRY": 364.99, "UAH": 349.99, "VND": 170500.00, "BOB": 44.49, "CLP": 7200.00, "COP": 21000.00, "CRC": 2950.00, "GEL": 19.50, "MNT": 23250.00, "MOP": 54.00, "PEN": 21.99, "PYG": 40000.00, "TWD": 220.00, "TZS": 17000.00, "XAF": 4450.00, "XOF": 4400.00
          }
        },
        "lite_annual": {
          tier: "Lite",
          period: "annual",
          default_usd: 59.99,
          by_currency: {
            "USD": 59.99, "EUR": 64.99, "GBP": 53.99, "JPY": 10700, "CAD": 84.99, "AUD": 94.99, "NZD": 99.99, "CHF": 49.00, "INR": 6800, "MXN": 1199.00, "BRL": 309.99, "SGD": 84.98, "THB": 2150.00, "KRW": 99000, "AED": 229.99, "RUB": 4599.00, "ZAR": 1149.99, "DZD": 8000.00, "BDT": 8500.00, "CZK": 1499.99, "DKK": 495.00, "EGP": 3449.99, "GHS": 830.00, "HKD": 469.00, "HUF": 23999.00, "IDR": 1090000.00, "IQD": 78600.00, "ILS": 175.00, "KES": 9000.00, "KZT": 32990.00, "MAD": 669.99, "MYR": 264.99, "MMK": 125000.00, "NOK": 729.00, "NGN": 89000.00, "PKR": 16700.00, "PHP": 4150.00, "PLN": 279.99, "QAR": 220.00, "RON": 334.99, "SAR": 259.99, "RSD": 7499.00, "SEK": 729.00, "LKR": 20125.00, "TRY": 3389.99, "UAH": 3199.99, "VND": 1550000.00, "BOB": 409.99, "CLP": 67000.00, "COP": 195000.00, "CRC": 27100.00, "GEL": 174.00, "MNT": 214900.00, "MOP": 488.00, "PEN": 204.99, "PYG": 375000.00, "TWD": 2030.00, "TZS": 158000.00, "XAF": 41200.00, "XOF": 40800.00
          }
        },
        "standard_monthly": {
          tier: "Standard",
          period: "monthly",
          default_usd: 12.99,
          by_currency: {
            "USD": 12.99, "EUR": 13.99, "GBP": 11.49, "JPY": 2320, "CAD": 17.99, "AUD": 20.99, "NZD": 19.99, "CHF": 11.00, "INR": 1450, "MXN": 265.00, "BRL": 66.99, "SGD": 17.99, "THB": 475.00, "KRW": 21000, "AED": 49.99, "RUB": 999.00, "ZAR": 244.99, "DZD": 1725.00, "BDT": 1800.00, "CZK": 339.99, "DKK": 105.00, "EGP": 739.99, "GHS": 180.00, "HKD": 99.90, "HUF": 5199.00, "IDR": 239000.00, "IQD": 17000.00, "ILS": 39.00, "KES": 1900.00, "KZT": 7190.00, "MAD": 144.99, "MYR": 56.99, "MMK": 27000.00, "NOK": 159.00, "NGN": 19500.00, "PKR": 3600.00, "PHP": 899.00, "PLN": 60.99, "QAR": 47.00, "RON": 69.99, "SAR": 55.99, "RSD": 1599.00, "SEK": 159.00, "LKR": 4375.00, "TRY": 729.99, "UAH": 699.99, "VND": 341000.00, "BOB": 88.99, "CLP": 14400.00, "COP": 42000.00, "CRC": 5900.00, "GEL": 39.00, "MNT": 46500.00, "MOP": 108.00, "PEN": 43.99, "PYG": 80000.00, "TWD": 440.00, "TZS": 34000.00, "XAF": 8900.00, "XOF": 8800.00
          }
        },
        "standard_annual": {
          tier: "Standard",
          period: "annual",
          default_usd: 129.99,
          by_currency: {
            "USD": 129.99, "EUR": 134.99, "GBP": 114.99, "JPY": 23200, "CAD": 184.99, "AUD": 204.99, "NZD": 199.99, "CHF": 110.00, "INR": 14700, "MXN": 2649.00, "BRL": 669.99, "SGD": 179.99, "THB": 4650.00, "KRW": 210000, "AED": 499.99, "RUB": 9990.00, "ZAR": 2449.99, "DZD": 17375.00, "BDT": 18000.00, "CZK": 3399.99, "DKK": 1049.00, "EGP": 7449.99, "GHS": 1800.00, "HKD": 1019.00, "HUF": 51999.00, "IDR": 2390000.00, "IQD": 170000.00, "ILS": 399.90, "KES": 19000.00, "KZT": 70990.00, "MAD": 1459.99, "MYR": 569.99, "MMK": 275000.00, "NOK": 1599.00, "NGN": 193000.00, "PKR": 36200.00, "PHP": 9000.00, "PLN": 609.99, "QAR": 475.00, "RON": 699.99, "SAR": 559.99, "RSD": 15999.00, "SEK": 1599.00, "LKR": 43750.00, "TRY": 7339.99, "UAH": 6999.99, "VND": 3400000.00, "BOB": 889.99, "CLP": 144000.00, "COP": 422000.00, "CRC": 59000.00, "GEL": 399.00, "MNT": 465600.00, "MOP": 1080.00, "PEN": 444.99, "PYG": 800000.00, "TWD": 4400.00, "TZS": 342000.00, "XAF": 89300.00, "XOF": 88300.00
          }
        },
        // ── "No AI Plans" variants ──────────────────────────────────────────────
        // PLACEHOLDER pricing per user's initial estimate (2026-08-14), USD only —
        // unlike the tiers above, these are NOT yet localized to other currencies.
        // Update default_usd/by_currency here once final pricing is confirmed, and
        // extend by_currency to match the other tiers' currency coverage before launch.
        "lite_noaiplan_monthly": {
          tier: "Lite",
          period: "monthly",
          aiPlansEnabled: false,
          default_usd: 3.99,
          by_currency: {
            "USD": 3.99, "EUR": 4.19, "GBP": 3.59, "JPY": 700, "CAD": 5.49, "AUD": 5.99, "NZD": 6.99, "CHF": 3.20, "INR": 450.00, "MXN": 79.00, "BRL": 20.99, "SGD": 5.49, "THB": 150.00, "KRW": 6000, "AED": 14.99, "RUB": 329.00, "ZAR": 73.99, "DZD": 525.00, "BDT": 550.00, "CZK": 99.99, "DKK": 32.00, "EGP": 229.99, "GHS": 50.00, "HKD": 29.90, "HUF": 1599, "IDR": 71000.00, "IQD": 5250.00, "ILS": 11.90, "KES": 600.00, "KZT": 2190.00, "MAD": 44.99, "MYR": 17.99, "MMK": 8000.00, "NOK": 47.00, "NGN": 5830.00, "PKR": 1100.00, "PHP": 275.00, "PLN": 17.99, "QAR": 15.00, "RON": 21.99, "SAR": 16.99, "RSD": 499, "SEK": 48.00, "LKR": 1325.00, "TRY": 229.99, "UAH": 214.99, "VND": 104000.00, "BOB": 46.99, "CLP": 4300.00, "COP": 12500.00, "CRC": 1800.00, "GEL": 14.00, "MNT": 14300.00, "MOP": 31.99, "PEN": 12.99, "PYG": 20000.00, "TWD": 130.00, "TZS": 11000.00, "XAF": 2700, "XOF": 2700, "JOD": 2.85
          }
        },
        "lite_noaiplan_annual": {
          tier: "Lite",
          period: "annual",
          aiPlansEnabled: false,
          default_usd: 39.99,
          by_currency: {
            "USD": 39.99, "EUR": 41.99, "GBP": 35.49, "JPY": 7000, "CAD": 55.99, "AUD": 61.99, "NZD": 69.99, "CHF": 33.00, "INR": 4500.00, "MXN": 789.00, "BRL": 204.99, "SGD": 55.98, "THB": 1425.00, "KRW": 60000, "AED": 154.99, "RUB": 3299.00, "ZAR": 739.99, "DZD": 5325.00, "BDT": 5700.00, "CZK": 999.99, "DKK": 325.00, "EGP": 2299.99, "GHS": 530.00, "HKD": 318.00, "HUF": 15999, "IDR": 690000.00, "IQD": 52400.00, "ILS": 125.00, "KES": 6000.00, "KZT": 21990.00, "MAD": 444.99, "MYR": 174.99, "MMK": 84000.00, "NOK": 475.00, "NGN": 58500.00, "PKR": 11100.00, "PHP": 2750.00, "PLN": 184.99, "QAR": 145.00, "RON": 219.99, "SAR": 174.99, "RSD": 4899, "SEK": 479.00, "LKR": 13375.00, "TRY": 2299.99, "UAH": 2149.99, "VND": 1050000.00, "BOB": 464.99, "CLP": 43500.00, "COP": 125000.00, "CRC": 18000.00, "GEL": 124.00, "MNT": 143800.00, "MOP": 319.00, "PEN": 134.99, "PYG": 250000.00, "TWD": 1350.00, "TZS": 105000.00, "XAF": 27100, "XOF": 26800, "JOD": 28.35
          }
        },
        "standard_noaiplan_monthly": {
          tier: "Standard",
          period: "monthly",
          aiPlansEnabled: false,
          default_usd: 8.99,
          by_currency: {
            "USD": 8.99, "EUR": 9.49, "GBP": 7.99, "JPY": 1580, "CAD": 12.99, "AUD": 13.99, "NZD": 14.99, "CHF": 7.30, "INR": 1000.00, "MXN": 179.00, "BRL": 46.99, "SGD": 12.98, "THB": 325.00, "KRW": 14000, "AED": 34.99, "RUB": 790.00, "ZAR": 164.99, "DZD": 1200.00, "BDT": 1300.00, "CZK": 229.99, "DKK": 75.00, "EGP": 519.99, "GHS": 120.00, "HKD": 70.90, "HUF": 3599, "IDR": 159000.00, "IQD": 11800.00, "ILS": 26.90, "KES": 1300.00, "KZT": 4890.00, "MAD": 99.99, "MYR": 39.99, "MMK": 19000.00, "NOK": 105.00, "NGN": 13000.00, "PKR": 2500.00, "PHP": 619.00, "PLN": 40.99, "QAR": 33.00, "RON": 48.99, "SAR": 38.99, "RSD": 1099, "SEK": 109.00, "LKR": 3000.00, "TRY": 519.99, "UAH": 479.99, "VND": 234000.00, "BOB": 104.99, "CLP": 9800.00, "COP": 28000.00, "CRC": 4000.00, "GEL": 29.00, "MNT": 32300.00, "MOP": 72.88, "PEN": 29.99, "PYG": 50000.00, "TWD": 300.00, "TZS": 24000.00, "XAF": 6100, "XOF": 6000, "JOD": 6.35
          }
        },
        "standard_noaiplan_annual": {
          tier: "Standard",
          period: "annual",
          aiPlansEnabled: false,
          default_usd: 89.99,
          by_currency: {
            "USD": 89.99, "EUR": 94.99, "GBP": 79.99, "JPY": 15800, "CAD": 124.99, "AUD": 139.99, "NZD": 149.99, "CHF": 75.00, "INR": 10100.00, "MXN": 1799.00, "BRL": 464.99, "SGD": 129.98, "THB": 3200.00, "KRW": 140000, "AED": 344.99, "RUB": 7499.00, "ZAR": 1699.99, "DZD": 12000.00, "BDT": 13000.00, "CZK": 2299.99, "DKK": 729.00, "EGP": 5149.99, "GHS": 1200.00, "HKD": 708.00, "HUF": 35999, "IDR": 1590000.00, "IQD": 118000.00, "ILS": 275.00, "KES": 13000.00, "KZT": 48990.00, "MAD": 999.99, "MYR": 394.99, "MMK": 190000.00, "NOK": 1049.00, "NGN": 131500.00, "PKR": 25000.00, "PHP": 6200.00, "PLN": 414.99, "QAR": 330.00, "RON": 494.99, "SAR": 389.99, "RSD": 10999, "SEK": 1099.00, "LKR": 30000.00, "TRY": 5169.99, "UAH": 4849.99, "VND": 2350000.00, "BOB": 1049.99, "CLP": 98000.00, "COP": 281000.00, "CRC": 40400.00, "GEL": 274.00, "MNT": 323600.00, "MOP": 728.00, "PEN": 304.99, "PYG": 550000.00, "TWD": 3040.00, "TZS": 237000.00, "XAF": 61000, "XOF": 60400, "JOD": 64.00
          }
        }
      };
      res.json(pricingData);
    } catch (error: any) {
      console.error("[GET /api/googlePlayPricing] Error:", error);
      res.status(500).json({ error: "Failed to fetch pricing data" });
    }
  });

  // Friends list — registered early to avoid being blocked by late-loading routes
  app.get("/api/users/:userId/friends", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userId } = req.params;
      const friendUsers = await storage.getFriends(userId);
      res.json(friendUsers.map(f => ({
        id: f.id,
        name: f.name,
        profilePic: f.profilePic,
        userCode: f.userCode,
        shortUserId: f.shortUserId,
      })));
    } catch (error: any) {
      console.error("[GET /api/users/:userId/friends] Error:", error);
      res.status(500).json({ error: "Failed to fetch friends" });
    }
  });

  // Friend requests — registered early
  app.get("/api/friend-requests/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userId } = req.params;
      if (req.user?.userId !== userId) return res.status(403).json({ error: "Forbidden" });

      const sentResult = await db.execute(
        sql`SELECT fr.id, fr.requester_id, fr.addressee_id, fr.status, fr.message, fr.created_at,
                   u.name AS addressee_name, u.profile_pic AS addressee_profile_pic
            FROM friend_requests fr
            LEFT JOIN users u ON u.id = fr.addressee_id
            WHERE fr.requester_id = ${userId} AND fr.status = 'pending'`
      );
      const receivedResult = await db.execute(
        sql`SELECT fr.id, fr.requester_id, fr.addressee_id, fr.status, fr.message, fr.created_at,
                   u.name AS requester_name, u.profile_pic AS requester_profile_pic
            FROM friend_requests fr
            LEFT JOIN users u ON u.id = fr.requester_id
            WHERE fr.addressee_id = ${userId} AND fr.status = 'pending'`
      );

      const toRows = (r: any) => Array.isArray(r) ? r : (r.rows ?? []);
      const sent = toRows(sentResult).map((r: any) => ({
        id: r.id, requesterId: r.requester_id, addresseeId: r.addressee_id,
        status: r.status, message: r.message, createdAt: r.created_at,
        addresseeName: r.addressee_name ?? null, addresseeProfilePic: r.addressee_profile_pic ?? null,
        requesterName: null, requesterProfilePic: null,
      }));
      const received = toRows(receivedResult).map((r: any) => ({
        id: r.id, requesterId: r.requester_id, addresseeId: r.addressee_id,
        status: r.status, message: r.message, createdAt: r.created_at,
        requesterName: r.requester_name ?? null, requesterProfilePic: r.requester_profile_pic ?? null,
        addresseeName: null, addresseeProfilePic: null,
      }));

      console.log(`[FriendRequests] userId=${userId} sent=${sent.length} received=${received.length}`);
      // Prevent CDN/proxy caching so UI always reflects latest state after send/withdraw/accept
      res.set("Cache-Control", "no-store, no-cache, must-revalidate");
      res.json({ v: 5, sent, received });
    } catch (error: any) {
      console.error("Get friend requests error:", error);
      res.status(500).json({ error: "Failed to get friend requests", detail: String(error) });
    }
  });
  
  // ==================== AUTH ENDPOINTS ====================

  // Temporary kill-switch: the email-verification-OTP step at signup was
  // causing new-user abandonment. Flip back to `true` to restore requiring
  // verification before login. Both apps only react to `requiresVerification`
  // from register/login, so this single flag is sufficient without any
  // Android/iOS changes. (2026-08-27)
  const EMAIL_VERIFICATION_ENABLED = false;

  /**
   * Device make/model/OS reported by the client on register and login.
   *
   * Sent as a `device` object so the auth bodies don't sprout four more loose fields. Every
   * part is optional and anything absent is simply not written — an older client build that
   * sends nothing must keep signing in exactly as before.
   */
  function parseDeviceInfo(body: any): Record<string, any> {
    const d = body?.device;
    if (!d || typeof d !== "object") return {};
    const str = (v: any) => (typeof v === "string" && v.trim().length > 0 && v.length <= 120 ? v.trim() : undefined);
    const fields: Record<string, any> = {
      deviceManufacturer: str(d.manufacturer),
      deviceModel:        str(d.model),
      deviceOsVersion:    str(d.osVersion),
      deviceAppVersion:   str(d.appVersion),
    };
    for (const k of Object.keys(fields)) if (fields[k] === undefined) delete fields[k];
    if (Object.keys(fields).length === 0) return {};
    fields.deviceLastSeenAt = new Date();
    return fields;
  }

  /**
   * POST /api/auth/refresh — issue a fresh 30-day token for a still-valid session. Tokens
   * had no refresh at all, so every user was signed out every 30 days. Both apps call this
   * on foreground when their token is within a week of expiry.
   */
  app.post("/api/auth/refresh", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const user = await storage.getUser(req.user!.userId);
      if (!user) return res.status(401).json({ error: "User not found" });
      const token = generateToken({ userId: user.id, email: user.email });
      res.json({ token });
    } catch (error: any) {
      console.error("[POST /api/auth/refresh] error:", error);
      res.status(500).json({ error: "Failed to refresh token" });
    }
  });

  app.post("/api/auth/register", async (req: Request, res: Response) => {
    try {
      const { password, name, timezone, country, platform } = req.body;
      const email = typeof req.body.email === "string" ? normalizeEmail(req.body.email) : req.body.email;
      // Which app the account was created from — "ios" | "android". Anything else
      // (missing, web, typo) is left null rather than stored as garbage.
      const normalizedPlatform: "ios" | "android" | undefined =
        platform === "ios" || platform === "android" ? platform : undefined;

      if (!email || !password || !name) {
        return res.status(400).json({ error: "Email, password, and name are required" });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: "Please enter a valid email address" });
      }
      if (typeof password !== "string" || password.length < 8) {
        return res.status(400).json({ error: "Password must be at least 8 characters" });
      }
      
      const existingUser = await storage.getUserByEmail(email);
      if (existingUser) {
        return res.status(400).json({ error: "Email already registered" });
      }
      
      const hashedPassword = await hashPassword(password);
      const userCode = `RC${Date.now().toString(36).toUpperCase()}`;
      
      // Generate a short 6-character user ID for friend sharing
      const generateShortUserId = () => {
        const min = 10000000;
        const max = 99999999;
        return Math.floor(Math.random() * (max - min + 1) + min).toString();
      };
      const shortUserId = generateShortUserId();

      // Trial expires FREE_TRIAL_DAYS after account creation (no card taken — nothing to charge)
      const trialExpiresAt = new Date();
      trialExpiresAt.setDate(trialExpiresAt.getDate() + FREE_TRIAL_DAYS);

      // Generate 6-digit OTP and hash it for safe storage
      const cryptoMod = await import("crypto");
      const otp = Math.floor(100000 + Math.random() * 900000).toString();
      const otpHash = cryptoMod.createHash("sha256").update(otp).digest("hex");
      const otpExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

      // Resolve timezone and country from device timezone (if provided).
      // resolveTimezoneAndCountry uses Luxon for reliable IANA validation —
      // handles 3-part zones (America/Indiana/Indianapolis), hyphens, etc.
      const { resolveTimezoneAndCountry } = await import("./timezone-country-resolver");
      const { inferCurrencyFromTimezone } = await import("./utils/timezone-to-currency");

      const resolved = resolveTimezoneAndCountry(timezone);
      let resolvedTimezone = resolved.timezone;
      let resolvedCountry = resolved.country;

      // Device-supplied country takes precedence over timezone-inferred country
      if (country && /^[A-Za-z]{2}$/.test(country)) {
        resolvedCountry = country.toUpperCase();
      }

      // Infer currency from the resolved timezone.
      // If timezone resolved to UTC (device didn't send one), try raw device
      // timezone string as a fallback so at least the currency is right.
      const tzForCurrency = resolvedTimezone !== "UTC" ? resolvedTimezone : (timezone ?? "UTC");
      const inferredCurrency = inferCurrencyFromTimezone(tzForCurrency);

      console.log(`[Register] device_tz="${timezone}" → resolved: timezone=${resolvedTimezone}, country=${resolvedCountry}, currency=${inferredCurrency}`);

      const user = await storage.createUser({
        email,
        password: hashedPassword,
        name,
        userCode,
        shortUserId,
        trialExpiresAt,
        timezone: resolvedTimezone,
        country: resolvedCountry,
        currency: inferredCurrency,
        emailVerified: !EMAIL_VERIFICATION_ENABLED,
        emailVerificationToken: otpHash,
        emailVerificationExpiry: otpExpiry,
        deviceSource: normalizedPlatform,
        ...parseDeviceInfo(req.body),
      });

      // If this install took the pre-login tour, record that it became this user
      // (guest_tour_sessions.converted_*). Clients send their install id as guestDeviceId.
      await markGuestTourConverted(req.body?.guestDeviceId, user.id);

      if (EMAIL_VERIFICATION_ENABLED) {
        // Send verification email (non-blocking — don't fail registration if email fails)
        try {
          const { sendEmailVerificationEmail } = await import("./email-service");
          await sendEmailVerificationEmail({ email, name, otp });
          console.log(`[Register] Verification OTP sent to ${email}`);
        } catch (emailErr) {
          console.error(`[Register] Failed to send verification email to ${email}:`, emailErr);
        }

        // Return requiresVerification flag with user data (but no auth token yet)
        const userWithoutPassword = toClientUser(user);
        return res.status(201).json({
          requiresVerification: true,
          user: userWithoutPassword,
          email: user.email,
          message: "Account created. Please check your email for a 6-digit verification code.",
        });
      }

      // Verification disabled — sign the user in immediately, same response
      // shape as a successful login so both apps' existing "token present"
      // auto-login handling picks it up with no client-side change.
      const token = generateToken({ userId: user.id, email: user.email });
      const userWithoutPassword = toClientUser(user);
      res.status(201).json({ user: userWithoutPassword, token });
    } catch (error: any) {
      console.error("Register error:", error);
      res.status(500).json({ error: "Failed to register user" });
    }
  });

  // POST /api/auth/verify-email
  app.post("/api/auth/verify-email", async (req: Request, res: Response) => {
    try {
      const { email, otp } = req.body;
      if (!email || !otp) {
        return res.status(400).json({ error: "Email and OTP are required" });
      }

      const user = await storage.getUserByEmail(email);
      if (!user) {
        return res.status(400).json({ error: "Invalid verification request" });
      }

      if (user.emailVerified) {
        // Already verified — just return a token so the app can continue
        const token = generateToken({ userId: user.id, email: user.email });
        const userWithoutPassword = toClientUser(user);
        return res.json({ user: userWithoutPassword, token });
      }

      if (!user.emailVerificationToken || !user.emailVerificationExpiry) {
        return res.status(400).json({ error: "No pending verification found" });
      }

      if (new Date() > user.emailVerificationExpiry) {
        return res.status(400).json({ error: "Verification code has expired. Please request a new one." });
      }

      const cryptoMod = await import("crypto");
      const otpHash = cryptoMod.createHash("sha256").update(otp.trim()).digest("hex");
      if (otpHash !== user.emailVerificationToken) {
        return res.status(400).json({ error: "Invalid verification code" });
      }

      // Mark as verified and clear the token
      await storage.updateUser(user.id, {
        emailVerified: true,
        emailVerificationToken: null,
        emailVerificationExpiry: null,
      });

      const token = generateToken({ userId: user.id, email: user.email });
      const userWithoutPassword = toClientUser(user);
      res.json({ user: { ...userWithoutPassword, emailVerified: true }, token });
    } catch (error: any) {
      console.error("Verify email error:", error);
      res.status(500).json({ error: "Failed to verify email" });
    }
  });

  // POST /api/auth/resend-verification
  app.post("/api/auth/resend-verification", async (req: Request, res: Response) => {
    try {
      const { email } = req.body;
      if (!email) return res.status(400).json({ error: "Email is required" });

      const user = await storage.getUserByEmail(email);
      if (!user) return res.status(400).json({ error: "No account found with this email" });
      if (user.emailVerified) return res.json({ ok: true, message: "Email is already verified" });

      const cryptoMod = await import("crypto");
      const otp = Math.floor(100000 + Math.random() * 900000).toString();
      const otpHash = cryptoMod.createHash("sha256").update(otp).digest("hex");
      const otpExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000);

      await storage.updateUser(user.id, {
        emailVerificationToken: otpHash,
        emailVerificationExpiry: otpExpiry,
      });

      const { sendEmailVerificationEmail } = await import("./email-service");
      await sendEmailVerificationEmail({ email, name: user.name, otp });

      console.log(`[ResendVerification] New OTP sent to ${email}`);
      res.json({ ok: true });
    } catch (error: any) {
      console.error("Resend verification error:", error);
      res.status(500).json({ error: "Failed to resend verification email" });
    }
  });

  // POST /api/auth/update-verification-email
  // Allows a user to correct their email address before verifying.
  // Only permitted while the account is still unverified.
  app.post("/api/auth/update-verification-email", async (req: Request, res: Response) => {
    try {
      const { currentEmail, newEmail } = req.body;
      if (!currentEmail || !newEmail) {
        return res.status(400).json({ error: "Current email and new email are required" });
      }

      const trimmedNew = newEmail.trim().toLowerCase();

      // Basic format check
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(trimmedNew)) {
        return res.status(400).json({ error: "Please enter a valid email address" });
      }

      const user = await storage.getUserByEmail(currentEmail);
      if (!user) return res.status(400).json({ error: "Account not found" });
      if (user.emailVerified) {
        return res.status(400).json({ error: "This account is already verified — email cannot be changed here" });
      }

      // Make sure the new email isn't already taken by a different account
      const existingNew = await storage.getUserByEmail(trimmedNew);
      if (existingNew && existingNew.id !== user.id) {
        return res.status(400).json({ error: "That email address is already registered" });
      }

      // Generate a fresh OTP for the new address
      const cryptoMod = await import("crypto");
      const otp = Math.floor(100000 + Math.random() * 900000).toString();
      const otpHash = cryptoMod.createHash("sha256").update(otp).digest("hex");
      const otpExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000);

      await storage.updateUser(user.id, {
        email: trimmedNew,
        emailVerificationToken: otpHash,
        emailVerificationExpiry: otpExpiry,
      });

      const { sendEmailVerificationEmail } = await import("./email-service");
      await sendEmailVerificationEmail({ email: trimmedNew, name: user.name, otp });

      console.log(`[UpdateVerificationEmail] Email updated from ${currentEmail} to ${trimmedNew}, OTP sent`);
      res.json({ ok: true, email: trimmedNew });
    } catch (error: any) {
      console.error("Update verification email error:", error);
      res.status(500).json({ error: "Failed to update email" });
    }
  });

  app.post("/api/auth/login", async (req: Request, res: Response) => {
    try {
      const { email, password, timezone, country, platform } = req.body;
      // Which app this login came from — "ios" | "android". Kept up to date on every
      // login so it reflects the device the account is currently active on.
      const normalizedPlatform: "ios" | "android" | undefined =
        platform === "ios" || platform === "android" ? platform : undefined;

      if (!email || !password) {
        return res.status(400).json({ error: "Email and password are required" });
      }

      const user = await storage.getUserByEmail(email);
      if (!user) {
        return res.status(401).json({ error: "Invalid credentials" });
      }

      const isValid = await comparePassword(password, user.password);
      if (!isValid) {
        return res.status(401).json({ error: "Invalid credentials" });
      }

      // Block unverified accounts — silently resend OTP and inform the app
      if (EMAIL_VERIFICATION_ENABLED && user.emailVerified === false) {
        try {
          const cryptoMod = await import("crypto");
          const otp = Math.floor(100000 + Math.random() * 900000).toString();
          const otpHash = cryptoMod.createHash("sha256").update(otp).digest("hex");
          const otpExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000);
          await storage.updateUser(user.id, {
            emailVerificationToken: otpHash,
            emailVerificationExpiry: otpExpiry,
          });
          const { sendEmailVerificationEmail } = await import("./email-service");
          await sendEmailVerificationEmail({ email, name: user.name, otp });
          console.log(`[Login] Unverified account — resent OTP to ${email}`);
        } catch (emailErr) {
          console.error(`[Login] Failed to resend OTP to ${email}:`, emailErr);
        }
        return res.status(403).json({
          requiresVerification: true,
          email,
          error: "Please verify your email address. A new code has been sent to your inbox.",
        });
      }

      // Update user's timezone preference if provided (from device)
      if (timezone) {
        try {
          // Validate timezone using Luxon
          const validatedTimezone = DateTime.now().setZone(timezone);
          if (!validatedTimezone.isValid) {
            throw new Error(`Invalid timezone: ${validatedTimezone.invalidReason || "unknown"}`);
          }
          
          // Ensure notification preferences exist, then update timezone
          const existingPrefs = await db
            .select()
            .from(notificationPreferences)
            .where(eq(notificationPreferences.userId, user.id))
            .limit(1);
          
          if (existingPrefs.length > 0) {
            await db
              .update(notificationPreferences)
              .set({ 
                coachingPlanReminderTimezone: timezone,
                updatedAt: new Date(),
              })
              .where(eq(notificationPreferences.userId, user.id));
          } else {
            await db.insert(notificationPreferences).values({
              userId: user.id,
              coachingPlanReminderTimezone: timezone,
            });
          }
          
          console.log(`[Login] Updated timezone for user ${user.id}: ${timezone}`);
        } catch (tzError: any) {
          console.warn(`Invalid timezone "${timezone}" provided during login for user ${user.id}: ${tzError.message}`);
        }
      }

      // Always resolve and persist locale data before returning the user. This
      // ensures new and legacy users have localized onboarding prices on their
      // first login, rather than only after logging out and back in again.
      try {
        const { resolveTimezoneAndCountry } = await import("./timezone-country-resolver");
        const { inferCurrencyFromTimezone } = await import("./utils/timezone-to-currency");
        // Prefer device timezone; fall back to previously saved value.
        const rawTz = timezone || user.timezone || "UTC";
        const resolved = resolveTimezoneAndCountry(rawTz);
        const resolvedCountry = country && /^[A-Za-z]{2}$/.test(country)
          ? country.toUpperCase()
          : resolved.country;
        // If Luxon couldn't validate the resolved timezone, try raw device tz for currency.
        const tzForCurrency = resolved.timezone !== "UTC" ? resolved.timezone : rawTz;
        const inferredCurrency = inferCurrencyFromTimezone(tzForCurrency);

        await db
          .update(users)
          .set({
            timezone: resolved.timezone,
            country: resolvedCountry,
            currency: inferredCurrency,
            ...(normalizedPlatform ? { deviceSource: normalizedPlatform } : {}),
            ...parseDeviceInfo(req.body),
          })
          .where(eq(users.id, user.id));

        user.timezone = resolved.timezone;
        user.country = resolvedCountry;
        user.currency = inferredCurrency;
        if (normalizedPlatform) user.deviceSource = normalizedPlatform;
        const deviceInfo = parseDeviceInfo(req.body);
        if (deviceInfo.deviceModel) {
          console.log(`[Login] Device for user ${user.id}: ${deviceInfo.deviceManufacturer ?? '?'} ${deviceInfo.deviceModel} (${normalizedPlatform ?? '?'} ${deviceInfo.deviceOsVersion ?? '?'}, app ${deviceInfo.deviceAppVersion ?? '?'})`);
        }
        console.log(`[Login] Updated user ${user.id}: timezone=${resolved.timezone}, country=${resolvedCountry}, currency=${inferredCurrency}`);
      } catch (error: any) {
        console.warn(`[Login] Failed to update timezone/country/currency for user ${user.id}: ${error.message}`);
      }

      const token = generateToken({ userId: user.id, email: user.email });

      const userWithoutPassword = toClientUser(user);
      res.json({ user: userWithoutPassword, token });
    } catch (error: any) {
      console.error("Login error:", error);
      res.status(500).json({ error: "Failed to login" });
    }
  });

  // POST /api/support/contact — public, no auth required
  // Public (web contact form) AND the mobile apps' in-app "Get Support" form. optionalAuth so a
  // signed-in app user can omit name/email — filled from their account — and the ticket carries
  // their user ID for support. Previously both apps just opened a mailto: link, so no ticket
  // was ever logged unless the phone had a configured mail client and the user tapped send.
  app.post("/api/support/contact", optionalAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { subject, message, screenshots, platform, appVersion, deviceInfo } = req.body;
      let { name, email } = req.body;
      const userId = req.user?.userId ?? null;
      if (userId && (!name?.trim() || !email?.trim())) {
        const user = await storage.getUser(userId);
        if (user) {
          name = name?.trim() || user.name || "App user";
          email = email?.trim() || user.email;
        }
      }
      if (!name?.trim() || !email?.trim() || !message?.trim()) {
        return res.status(400).json({ error: "Name, email, and message are required" });
      }
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) {
        return res.status(400).json({ error: "Invalid email address" });
      }
      // Validate screenshots: max 3, each base64 string max ~5MB
      const MAX_SCREENSHOTS = 3;
      const MAX_B64_LEN = 7 * 1024 * 1024; // ~5MB raw → ~7MB base64
      if (screenshots && (!Array.isArray(screenshots) || screenshots.length > MAX_SCREENSHOTS)) {
        return res.status(400).json({ error: `Maximum ${MAX_SCREENSHOTS} screenshots allowed` });
      }
      if (screenshots) {
        for (const s of screenshots) {
          if (typeof s.base64 !== "string" || s.base64.length > MAX_B64_LEN) {
            return res.status(400).json({ error: "One or more screenshots exceed the 5MB size limit" });
          }
        }
      }
      const { sendSupportEmail } = await import("./email-service");
      await sendSupportEmail({
        name: name.trim(),
        email: email.trim(),
        subject: subject?.trim() || "",
        message: message.trim(),
        screenshots: screenshots ?? [],
        userId,
        platform: typeof platform === "string" ? platform : null,
        appVersion: typeof appVersion === "string" ? appVersion : null,
        deviceInfo: typeof deviceInfo === "string" ? deviceInfo : null,
      });
      console.log(`[Support] Ticket from ${email.trim()} (user ${userId ?? "anon"}, ${platform ?? "web"}) delivered`);
      res.json({ ok: true });
    } catch (error: any) {
      console.error("Support contact error:", error);
      res.status(500).json({ error: "Failed to send support message" });
    }
  });

  // POST /api/register-interest — public waitlist signup
  app.post("/api/register-interest", async (req: Request, res: Response) => {
    try {
      const { name, email, country, message } = req.body;
      if (!name?.trim() || !email?.trim() || !country?.trim()) {
        return res.status(400).json({ error: "Name, email, and country are required" });
      }
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) {
        return res.status(400).json({ error: "Invalid email address" });
      }
      const registration = await storage.createInterestRegistration({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        country: country.trim(),
        message: message?.trim() || null,
      });
      // Fire-and-forget confirmation emails
      import("./email-service").then(({ sendInterestRegistrationEmail }) => {
        sendInterestRegistrationEmail({ name: name.trim(), email: email.trim(), country: country.trim(), message: message?.trim() || undefined })
          .catch((err: Error) => console.error("Interest registration email failed:", err));
      });
      res.json({ ok: true, id: registration.id });
    } catch (error: any) {
      console.error("Interest registration error:", error);
      res.status(500).json({ error: "Failed to save registration" });
    }
  });

  // POST /api/auth/forgot-password
  app.post("/api/auth/forgot-password", async (req: Request, res: Response) => {
    try {
      const { email } = req.body;
      if (!email) return res.status(400).json({ error: "Email is required" });

      const user = await storage.getUserByEmail(email.toLowerCase().trim());
      // Always respond with 200 to avoid user enumeration
      if (!user) return res.json({ ok: true });

      const crypto = await import("crypto");
      const token = crypto.randomBytes(32).toString("hex");
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

      await storage.createPasswordResetToken(token, user.id, expiresAt);

      const { sendPasswordResetEmail } = await import("./email-service");
      await sendPasswordResetEmail(user.email, token);

      res.json({ ok: true });
    } catch (error: any) {
      console.error("Forgot password error:", error);
      res.status(500).json({ error: "Failed to send reset email" });
    }
  });

  // GET /api/auth/verify-reset-token
  app.get("/api/auth/verify-reset-token", async (req: Request, res: Response) => {
    try {
      const { token } = req.query as { token: string };
      if (!token) return res.status(400).json({ error: "Token is required" });

      const record = await storage.getPasswordResetToken(token);
      if (!record || record.expiresAt < new Date()) {
        return res.status(400).json({ error: "Invalid or expired token" });
      }
      res.json({ ok: true });
    } catch (error: any) {
      console.error("Verify reset token error:", error);
      res.status(500).json({ error: "Failed to verify token" });
    }
  });

  // POST /api/auth/reset-password
  app.post("/api/auth/reset-password", async (req: Request, res: Response) => {
    try {
      const { token, password } = req.body;
      if (!token || !password) return res.status(400).json({ error: "Token and password are required" });
      if (password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters" });

      const record = await storage.getPasswordResetToken(token);
      if (!record || record.expiresAt < new Date()) {
        return res.status(400).json({ error: "Invalid or expired reset link" });
      }

      const hashed = await hashPassword(password);
      await storage.updateUser(record.userId, { password: hashed });
      await storage.deletePasswordResetToken(token);

      res.json({ ok: true });
    } catch (error: any) {
      console.error("Reset password error:", error);
      res.status(500).json({ error: "Failed to reset password" });
    }
  });

  // POST /api/auth/change-password
  app.post("/api/auth/change-password", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { currentPassword, newPassword, confirmPassword } = req.body;
      const userId = req.user?.userId;

      if (!userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      if (!currentPassword || !newPassword || !confirmPassword) {
        return res.status(400).json({ error: "All fields are required" });
      }

      if (newPassword.length < 6) {
        return res.status(400).json({ error: "Password must be at least 6 characters" });
      }

      if (newPassword !== confirmPassword) {
        return res.status(400).json({ error: "New passwords do not match" });
      }

      // Fetch the user
      const user = await storage.getUser(userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      // Verify current password
      const isPasswordValid = await comparePassword(currentPassword, user.password);
      if (!isPasswordValid) {
        return res.status(401).json({ error: "Current password is incorrect" });
      }

      // Hash and update the new password
      const hashed = await hashPassword(newPassword);
      await storage.updateUser(userId, { password: hashed });

      res.json({ ok: true });
    } catch (error: any) {
      console.error("Change password error:", error);
      res.status(500).json({ error: "Failed to change password" });
    }
  });

  // ==================== TEST ENDPOINTS ====================
  // Admin-only. Both used to be open to anyone: given just a user's email they pushed an
  // arbitrary title/body to that user's phone (found 2026-10-11). No client calls them.
  const requireAdmin = async (req: AuthenticatedRequest, res: Response, next: () => void) => {
    const [u] = await db.select({ isAdmin: users.isAdmin }).from(users).where(eq(users.id, req.user!.userId)).limit(1);
    if (!u?.isAdmin) return res.status(403).json({ error: "Admin access required" });
    next();
  };

  /**
   * Debug endpoint to send a test coaching plan reminder notification.
   * Usage: POST /api/test/coaching-plan-reminder
   * Body: { userEmail: "user@example.com", workoutName: "6x400m Intervals", distance: 5, intensity: "z4" }
   */
  app.post("/api/test/coaching-plan-reminder", authMiddleware, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userEmail, workoutName, distance, intensity } = req.body;

      if (!userEmail || !workoutName) {
        return res.status(400).json({ error: "userEmail and workoutName are required" });
      }

      // Find user by email
      const user = await storage.getUserByEmail(userEmail);
      if (!user) {
        return res.status(404).json({ error: `User not found: ${userEmail}` });
      }

      // Import sendCoachingPlanReminder here (avoids circular imports)
      const { sendCoachingPlanReminder } = await import("./notification-service");

      // Send the test reminder
      const result = await sendCoachingPlanReminder(
        user.id,
        workoutName,
        distance ? parseFloat(distance) : undefined,
        intensity
      );

      console.log(`[Test] Coaching plan reminder sent to ${userEmail}:`, result);
      res.json({
        success: true,
        message: `Test notification sent to ${userEmail}`,
        result,
      });
    } catch (error: any) {
      console.error("[Test] Failed to send test notification:", error);
      res.status(500).json({ error: "Failed to send test notification", details: error.message });
    }
  });

  /**
   * Test endpoint to send a push notification to verify Firebase setup.
   * Usage: POST /api/test/push-notification
   * Body: { userEmail: "user@example.com", title: "Test", body: "Test message" }
   */
  app.post("/api/test/push-notification", authMiddleware, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userEmail, title, body } = req.body;

      if (!userEmail || !title || !body) {
        return res.status(400).json({ error: "userEmail, title, and body are required" });
      }

      // Find user by email
      const user = await storage.getUserByEmail(userEmail);
      if (!user) {
        return res.status(404).json({ error: `User not found: ${userEmail}` });
      }

      if (!user.fcmToken) {
        return res.status(400).json({
          error: `User ${userEmail} has no FCM token registered`,
          hint: "User needs to login with notification permissions granted",
        });
      }

      // Import sendFirebasePush here (avoids circular imports)
      const { sendFirebasePush } = await import("./notification-service");

      // Send the test push
      const result = await sendFirebasePush(
        user.id,
        title,
        body,
        { type: "test_notification" }
      );

      console.log(`[Test] Push notification sent to ${userEmail}:`, result);
      res.json({
        success: result,
        message: result
          ? `Test push notification sent to ${userEmail}`
          : `Failed to send push notification (check logs)`,
        userEmail,
        hasToken: !!user.fcmToken,
        tokenPreview: user.fcmToken?.substring(0, 30) + "...",
      });
    } catch (error: any) {
      console.error("[Test] Failed to send test push notification:", error);
      res.status(500).json({ error: "Failed to send test notification", details: error.message });
    }
  });

  // ==================== USER ENDPOINTS ====================

  /**
   * GET /api/invite/:userId
   * Public endpoint — returns just enough profile info to show a "Add friend" preview
   * when someone opens a friend invite link.
   */
  app.get("/api/invite/:userId", async (req: Request, res: Response) => {
    try {
      const { userId } = req.params;
      const user = await storage.getUser(userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }
      // Return minimal public info only
      res.json({
        id: user.id,
        name: user.name,
        profilePic: user.profilePic ?? null,
        inviteUrl: `https://airuncoach.live/invite/${user.id}`,
      });
    } catch (error: any) {
      console.error("Invite lookup error:", error);
      res.status(500).json({ error: "Failed to look up invite" });
    }
  });

  app.get("/api/users/search", optionalAuthMiddleware, async (req: any, res: Response) => {
    try {
      console.log("[Search] Raw query params:", JSON.stringify(req.query));
      
      // Support both ?q= and ?query= param names for flexibility
      const query = String(req.query.q || req.query.query || "").trim().toLowerCase();
      if (!query || query.length < 2) {
        console.log("[Search] Query too short or empty:", { q: req.query.q, query: req.query.query });
        return res.json([]);
      }

      const currentUserId = req.user?.userId;
      console.log(`[Search] Searching for "${query}" by user ${currentUserId}`);
      const users = await storage.searchUsers(query);
      console.log(`[Search] Found ${users.length} users for query "${query}"`);

      // Enrich each result with current friendship/request status
      const enriched = await Promise.all(users.map(async (u) => {
        let friendRequestStatus: string | null = null;
        let friendRequestId: string | null = null;

        if (currentUserId && currentUserId !== u.id) {
          // Check for any outgoing request from current user to this user
          const outgoingRequests = await storage.getRequestBetweenUsers(currentUserId, u.id);
          const incomingRequests = await storage.getRequestBetweenUsers(u.id, currentUserId);

          if (outgoingRequests) {
            friendRequestStatus = outgoingRequests.status; // "pending", "declined", "withdrawn", "accepted"
            friendRequestId = outgoingRequests.id;
          } else if (incomingRequests) {
            friendRequestStatus = `received_${incomingRequests.status}`; // "received_pending", etc.
            friendRequestId = incomingRequests.id;
          }
        }

        return {
          id: u.id,
          name: u.name,
          profilePic: u.profilePic,
          userCode: u.userCode,
          shortUserId: u.shortUserId,
          friendRequestStatus,
          friendRequestId,
        };
      }));

      res.json(enriched);
    } catch (error: any) {
      console.error("Search users error:", error);
      res.status(500).json({ error: "Failed to search users" });
    }
  });

  // Get current authenticated user — MUST be registered before /api/users/:id
  // to prevent Express matching "me" as a :id parameter
  app.get("/api/users/me", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const user = await storage.getUser(userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }
      
      const userWithoutPassword = toClientUser(user);
      // Map injuryHistory → injuries so Android model (which uses 'injuries') deserializes correctly
      const response = {
        ...userWithoutPassword,
        injuries: userWithoutPassword.injuryHistory ?? [],
      };
      res.json(response);
    } catch (error: any) {
      console.error("Get current user error:", error);
      res.status(500).json({ error: "Failed to get current user" });
    }
  });

  // Requires a session: this was public, exposing any user's email/DOB/body metrics/
  // subscription to anyone holding a user id (ids travel in share links and invites).
  app.get("/api/users/:id", authMiddleware, async (req: Request, res: Response) => {
    try {
      const user = await storage.getUser(req.params.id);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }
      
      const userWithoutPassword = toClientUser(user);
      res.json(userWithoutPassword);
    } catch (error: any) {
      console.error("Get user error:", error);
      res.status(500).json({ error: "Failed to get user" });
    }
  });

  // Save/update FCM push token for the current user
  app.post("/api/users/me/fcm-token", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { fcmToken } = req.body;
      if (!fcmToken || typeof fcmToken !== "string") {
        return res.status(400).json({ error: "fcmToken is required" });
      }
      await storage.updateUser(req.user!.userId, { fcmToken });
      res.json({ success: true });
    } catch (error: any) {
      console.error("Save FCM token error:", error);
      res.status(500).json({ error: "Failed to save FCM token" });
    }
  });

  // Unified device token registration endpoint (supports iOS and Android)
  // iOS calls this with platform: "ios", Android can call this with platform: "android"
  // Firebase automatically bridges FCM tokens to APNs for iOS, so we store a single fcmToken
  // The platform field is logged for debugging but the actual token is stored as fcmToken
  app.post("/api/notifications/register-device", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { deviceToken, platform, fcmToken, device_token, fcm_token } = req.body;
      // iOS (APIService.registerDeviceToken) sends snake_case (fcm_token) via explicit
      // CodingKeys — without these aliases every iOS registration call 400s here silently
      // (fire-and-forget on the client), leaving users.fcmToken permanently unset for iOS
      // users and breaking all push notifications (group-run invites/start, friend requests,
      // coaching reminders, etc.) to iOS devices.
      const token = deviceToken || fcmToken || device_token || fcm_token;

      if (!token || typeof token !== "string") {
        return res.status(400).json({ error: "deviceToken or fcmToken is required" });
      }

      const platformStr = platform || "unknown";
      console.log(`[RegisterDevice] User ${req.user!.userId} registered ${platformStr} token: ${token.substring(0, 30)}...`);
      
      // Store as fcmToken (Firebase bridges to APNs for iOS automatically)
      await storage.updateUser(req.user!.userId, { fcmToken: token });
      res.json({ success: true, platform: platformStr });
    } catch (error: any) {
      console.error("Register device error:", error);
      res.status(500).json({ error: "Failed to register device token" });
    }
  });

  // Clear the FCM token on logout so a signed-out device stops receiving pushes for the
  // account. iOS (APIService.unregisterDeviceToken, called from SessionManager on logout)
  // has called this endpoint since it was added client-side, but it never existed
  // server-side — every logout call 404'd (swallowed by `try?` client-side, so no crash,
  // just a silent no-op leaving the stale token in place until the next login overwrites it).
  app.post("/api/notifications/unregister-device", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { fcmToken, fcm_token, deviceToken, device_token } = req.body;
      const token = fcmToken || fcm_token || deviceToken || device_token;

      const [user] = await db.select({ fcmToken: users.fcmToken }).from(users).where(eq(users.id, req.user!.userId)).limit(1);
      // Only clear if it still matches the token being unregistered — avoids a stale/delayed
      // logout request from a previous session clobbering a newer token another login already set.
      if (user && (!token || user.fcmToken === token)) {
        await storage.updateUser(req.user!.userId, { fcmToken: null });
      }
      res.json({ success: true });
    } catch (error: any) {
      console.error("Unregister device error:", error);
      res.status(500).json({ error: "Failed to unregister device token" });
    }
  });

  app.put("/api/users/:id", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (req.user?.userId !== req.params.id) {
        return res.status(403).json({ error: "Not authorized" });
      }
      
      const updateData = { ...req.body };
      // Height is centimetres. Anything outside 100–250 is a unit slip (Karen, 2026-11-23, typed
      // 5'5" as "55"), which skews calories, cadence and BMI — keep the stored value instead.
      if (updateData.height !== undefined && updateData.height !== null) {
        const h = Number(updateData.height);
        if (!(h >= 100 && h <= 250)) {
          console.warn(`[PUT /api/users/:id] Ignoring implausible height ${JSON.stringify(updateData.height)} cm`);
          delete updateData.height;
        }
      }
      // Weight from the lb/kg toggle (new apps send weightUnitConfirmed: true) is definitely kg;
      // weight from an older app came from the kg-only field — unit unknown again.
      if (updateData.weight !== undefined) updateData.weightUnitConfirmed = updateData.weightUnitConfirmed === true;
      else delete updateData.weightUnitConfirmed;
      // Older clients still send the retired boolean; the column is gone from the schema, so
      // drop it rather than let Drizzle reject the whole update. Clamp the replacement to 0–3.
      delete updateData.distanceDecimalsEnabled;
      // iOS sends the walk/run preference as `defaultActivityMode` ("RUN"/"WALK"); the column is
      // `defaultSessionType` ("run"/"walk"). Drizzle silently drops keys that aren't columns —
      // and when it was the ONLY key the generated `update users set  where …` failed outright —
      // so a Walk selection from iOS never persisted. Map it, and normalise either spelling.
      if (updateData.defaultActivityMode !== undefined) {
        const mapped = normalizeSessionType(updateData.defaultActivityMode);
        if (mapped && updateData.defaultSessionType === undefined) updateData.defaultSessionType = mapped;
        delete updateData.defaultActivityMode;
      }
      if (updateData.defaultSessionType !== undefined) {
        const mapped = normalizeSessionType(updateData.defaultSessionType);
        if (mapped) updateData.defaultSessionType = mapped; else delete updateData.defaultSessionType;
      }
      // Nothing left to write (e.g. an unknown-field-only body) — return the current user rather
      // than letting Drizzle throw "No values to set".
      if (Object.keys(updateData).length === 0) {
        const current = await storage.getUser(req.params.id);
        if (!current) return res.status(404).json({ error: "User not found" });
        return res.json(toClientUser(current));
      }
      if (updateData.targetDistanceDecimals !== undefined) {
        const n = Number(updateData.targetDistanceDecimals);
        updateData.targetDistanceDecimals = Number.isInteger(n) ? Math.min(3, Math.max(0, n)) : 0;
      }
      if (typeof updateData.dob === "string") {
        const match = updateData.dob.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        if (match) {
          const [, day, month, year] = match;
          updateData.dob = `${year}-${month}-${day}`;
        }
      }

      const updated = await storage.updateUser(req.params.id, updateData);
      if (!updated) {
        return res.status(404).json({ error: "User not found" });
      }
      
      const userWithoutPassword = toClientUser(updated);
      res.json(userWithoutPassword);
    } catch (error: any) {
      console.error("Update user error:", error);
      res.status(500).json({ error: "Failed to update user" });
    }
  });

  /**
   * DELETE /api/users/:id
   *
   * Permanently deletes a user account and all associated data.
   *
   * Steps:
   *  1. Ownership check — only the authenticated user can delete their own account
   *  2. Fetch Garmin access token BEFORE any deletion (needed for outbound deregister call)
   *  3. Call Garmin Health API to deregister the user (stop future webhook delivery)
   *  4. Delete all user data from every table via storage.deleteUser()
   *  5. Respond 204 No Content
   */
  app.delete("/api/users/:id", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.params.id;

    // Ownership check — users can only delete their own account
    if (req.user?.userId !== userId) {
      return res.status(403).json({ error: "Not authorized to delete this account" });
    }

    try {
      // ── Step 1: Fetch Garmin token BEFORE we delete anything ───────────────
      // We need it to call Garmin's deregistration endpoint. Once connected_devices
      // is deleted, the token is gone and we can no longer deregister.
      let garminAccessToken: string | null = null;
      try {
        const [garminDevice] = await db
          .select({ accessToken: connectedDevices.accessToken })
          .from(connectedDevices)
          .where(
            and(
              eq(connectedDevices.userId, userId),
              eq(connectedDevices.deviceType, "garmin"),
              eq(connectedDevices.isActive, true)
            )
          )
          .limit(1);
        garminAccessToken = garminDevice?.accessToken ?? null;
      } catch (e) {
        console.warn("[DeleteUser] Could not fetch Garmin token (non-fatal):", e);
      }

      // ── Step 2: Deregister from Garmin Health API ─────────────────────────
      // Per Garmin developer terms, apps must call the deregistration endpoint
      // when a user deletes their account so Garmin stops sending webhook data.
      // Endpoint: DELETE https://apis.garmin.com/wellness-api/rest/user/registration
      // Auth: Bearer <userAccessToken>
      if (garminAccessToken) {
        try {
          const garminDeregisterRes = await fetch(
            "https://apis.garmin.com/wellness-api/rest/user/registration",
            {
              method: "DELETE",
              headers: {
                Authorization: `Bearer ${garminAccessToken}`,
              },
            }
          );

          if (garminDeregisterRes.ok || garminDeregisterRes.status === 204) {
            console.log(`[DeleteUser] Garmin deregistration successful for user ${userId}`);
          } else {
            // Log but do NOT block account deletion — Garmin deregister is best-effort
            const body = await garminDeregisterRes.text().catch(() => "");
            console.warn(
              `[DeleteUser] Garmin deregistration returned ${garminDeregisterRes.status} (non-fatal): ${body.slice(0, 200)}`
            );
          }
        } catch (e) {
          // Network error calling Garmin — non-fatal, continue with deletion
          console.warn("[DeleteUser] Garmin deregistration request failed (non-fatal):", e);
        }
      } else {
        console.log(`[DeleteUser] No active Garmin connection for user ${userId} — skipping deregistration`);
      }

      // ── Step 3: Send deletion notification email to support ─────────────
      try {
        const user = await storage.getUser(userId);
        if (user) {
          const { sendAccountDeletionNotification } = await import("./email-service");
          await sendAccountDeletionNotification({
            userId: user.id,
            email: user.email,
            name: user.name || user.email
          });
        }
      } catch (e) {
        console.warn("[DeleteUser] Failed to send deletion notification email (non-fatal):", e);
        // Non-fatal: continue with deletion even if email fails
      }

      // ── Step 4: Cascade delete all user data ─────────────────────────────
      await storage.deleteUser(userId);

      console.log(`[DeleteUser] Account deletion complete for user ${userId}`);
      return res.status(204).send();

    } catch (error: any) {
      console.error(`[DeleteUser] Failed to delete user ${userId}:`, error);
      return res.status(500).json({ error: "Failed to delete account. Please try again." });
    }
  });

  // Upload profile picture (base64)
  app.post("/api/users/:id/profile-picture", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (req.user?.userId !== req.params.id) {
        return res.status(403).json({ error: "Not authorized" });
      }

      let { imageData } = req.body; // base64 encoded image or data URL
      
      if (!imageData) {
        return res.status(400).json({ error: "No image data provided" });
      }

      // Strip data URL prefix if present (e.g., "data:image/jpeg;base64,")
      if (imageData.includes(',')) {
        imageData = imageData.split(',')[1];
      }

      // Validate base64 format
      const base64Regex = /^[A-Za-z0-9+/]*={0,2}$/;
      if (!base64Regex.test(imageData)) {
        return res.status(400).json({ error: "Invalid base64 image data" });
      }

      // Check image size (2MB limit for base64)
      // Base64 is ~4/3 the size of binary, so 2MB = ~2.67MB base64 = ~2.8M chars
      const MAX_BASE64_SIZE = 2.8 * 1024 * 1024; // ~2.8M characters
      if (imageData.length > MAX_BASE64_SIZE) {
        return res.status(400).json({ error: "Image too large. Max size is 2MB" });
      }

      // Update user's profile picture (store clean base64 without prefix)
      const updated = await storage.updateUser(req.params.id, {
        profilePic: imageData
      });

      if (!updated) {
        return res.status(404).json({ error: "User not found" });
      }

      const userWithoutPassword = toClientUser(updated);
      res.json(userWithoutPassword);
    } catch (error: any) {
      console.error("Upload profile picture error:", error);
      res.status(500).json({ error: "Failed to upload profile picture" });
    }
  });

  // ==================== INJURY MANAGEMENT ENDPOINTS ====================

  /**
   * GET /api/user/injuries
   * Get all injuries for the authenticated user, organized by status
   */
  app.get("/api/user/injuries", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const user = await storage.getUser(userId);
      if (!user) return res.status(404).json({ error: "User not found" });

      const injuries = user.injuryHistory || [];
      
      // Separate by status
      const active = injuries.filter((i: any) => 
        ['RECOVERING','ACTIVE'].includes(i.status?.toUpperCase())
      );
      const chronic = injuries.filter((i: any) => 
        i.status?.toUpperCase() === 'CHRONIC'
      );
      const healed = injuries.filter((i: any) => 
        i.status?.toUpperCase() === 'HEALED'
      );

      res.json({ active, chronic, healed, all: injuries });
    } catch (error: any) {
      console.error("[GET /api/user/injuries] Error:", error);
      res.status(500).json({ error: "Failed to fetch injuries" });
    }
  });

  /**
   * POST /api/user/injuries
   * Add a new injury to the user's history
   */
  app.post("/api/user/injuries", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      console.log(`[POST /api/user/injuries] Adding injury for user ${userId}`);
      
      const user = await storage.getUser(userId);
      if (!user) {
        console.error(`[POST /api/user/injuries] User not found: ${userId}`);
        return res.status(404).json({ error: "User not found" });
      }

      const { bodyPart, injurySide, status, severity, notes, injuryDate, estimatedRecoveryWeeks, isProstheticOrAFO, prostheticType } = req.body;
      if (!bodyPart || !status) {
        return res.status(400).json({ error: "bodyPart and status are required" });
      }
      const newInjury = {
        id: Math.random().toString(36).substring(2, 11),
        bodyPart,
        injurySide: injurySide ?? null,
        status,
        severity: severity ?? "MODERATE",
        notes: notes ?? null,
        injuryDate: injuryDate ?? null,
        estimatedRecoveryWeeks: estimatedRecoveryWeeks ?? null,
        isProstheticOrAFO: isProstheticOrAFO ?? false,
        prostheticType: prostheticType ?? null,
        recoveryDate: null,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };

      const injuries = (user.injuryHistory || []) as any[];
      injuries.push(newInjury);
      console.log(`[POST /api/user/injuries] Updated injuries array, length: ${injuries.length}`);

      const updated = await storage.updateUser(userId, { injuryHistory: injuries });
      console.log(`[POST /api/user/injuries] Updated user, update result:`, updated ? "success" : "null");
      
      res.status(201).json(newInjury);
    } catch (error: any) {
      console.error("[POST /api/user/injuries] Error:", error);
      res.status(500).json({ error: "Failed to add injury" });
    }
  });

  /**
   * POST /api/user/onboarding-tour-event
   * Records the onboarding feature tour's lifecycle — see OnboardingTourScreen.kt/.swift.
   * Body: { event, step?, totalSteps?, stepName? }
   *   started   — the tour screen was actually reached (write-once onboardingTourStartedAt)
   *   step      — a page was shown; step 0 = watch choice, 1..totalSteps = the paged tour
   *   left      — the app went to the background / was closed while on `step`
   *   skipped   — Skip tapped on `step` (write-once onboardingTourSkippedAt / …AtStep)
   *   completed — reached the natural end (write-once onboardingTourCompletedAt)
   * First-occurrence timestamps are preserved so a user retaking the tour from their profile
   * doesn't overwrite their original adoption data; furthestStep is a running max; lastEvent
   * is always the most recent, which is what tells "still going" from "closed the app".
   */
  app.post("/api/user/onboarding-tour-event", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const { event, step, totalSteps, stepName } = req.body as {
        event?: string; step?: number; totalSteps?: number; stepName?: string;
      };
      const TOUR_EVENTS = ["started", "step", "left", "skipped", "completed"] as const;
      if (!TOUR_EVENTS.includes(event as any)) {
        return res.status(400).json({ error: `event must be one of ${TOUR_EVENTS.join(", ")}` });
      }

      const user = await storage.getUser(userId);
      if (!user) return res.status(404).json({ error: "User not found" });

      const now = new Date();
      const stepNum = Number.isInteger(step) ? (step as number) : null;
      const totalNum = Number.isInteger(totalSteps) && (totalSteps as number) > 0 ? (totalSteps as number) : null;
      const patch: Record<string, any> = {
        onboardingTourLastEvent: event,
        onboardingTourLastEventAt: now,
      };
      if (totalNum) patch.onboardingTourTotalSteps = totalNum;

      // Running max of how far they've been, with the page name at that point.
      const reached = event === "completed" ? (totalNum ?? user.onboardingTourTotalSteps ?? stepNum) : stepNum;
      if (reached != null && reached >= (user.onboardingTourFurthestStep ?? -1)) {
        patch.onboardingTourFurthestStep = reached;
        if (event === "completed") patch.onboardingTourFurthestStepName = "completed";
        else if (typeof stepName === "string" && stepName) patch.onboardingTourFurthestStepName = stepName.slice(0, 60);
      }

      if (event === "started" && !user.onboardingTourStartedAt) patch.onboardingTourStartedAt = now;
      if (event === "completed" && !user.onboardingTourCompletedAt) patch.onboardingTourCompletedAt = now;
      if (event === "skipped" && !user.onboardingTourSkippedAt) {
        patch.onboardingTourSkippedAt = now;
        patch.onboardingTourSkippedAtStep = stepNum;
      }

      await storage.updateUser(userId, patch as any);
      res.json({ success: true });
    } catch (error: any) {
      console.error("[POST /api/user/onboarding-tour-event] Error:", error);
      res.status(500).json({ error: "Failed to record onboarding tour event" });
    }
  });

  /**
   * POST /api/user/onboarding-complete
   * Records the first time a user finishes the onboarding SCREENS (profile → fitness level →
   * coach setup → subscription → permissions) — distinct from the optional feature tour above.
   * Before this, completion was only ever inferred from local device flags, which are cleared
   * by unrelated actions, so the backend could not answer "who never finished onboarding" — the
   * exact question that would have surfaced the users with no fitness level much sooner.
   * Server-stamped, write-once: a retaken onboarding never overwrites the original timestamp.
   */
  app.post("/api/user/onboarding-complete", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const user = await storage.getUser(userId);
      if (!user) return res.status(404).json({ error: "User not found" });

      if (!user.onboardingCompletedAt) {
        await storage.updateUser(userId, { onboardingCompletedAt: new Date() });
      }

      res.json({ success: true });
    } catch (error: any) {
      console.error("[POST /api/user/onboarding-complete] Error:", error);
      res.status(500).json({ error: "Failed to record onboarding completion" });
    }
  });

  /**
   * PUT /api/user/injuries/:injuryId
   * Update an existing injury (status, notes, recovery date, etc.)
   */
  app.put("/api/user/injuries/:injuryId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const { injuryId } = req.params;
      const user = await storage.getUser(userId);
      if (!user) return res.status(404).json({ error: "User not found" });

      const injuries = user.injuryHistory || [];
      const injuryIndex = injuries.findIndex((i: any) => i.id === injuryId);

      if (injuryIndex === -1) {
        return res.status(404).json({ error: "Injury not found" });
      }

      // Update injury with new data
      injuries[injuryIndex] = {
        ...injuries[injuryIndex],
        ...req.body,
        updatedAt: Date.now()  // Always update timestamp
      };

      await storage.updateUser(userId, { injuryHistory: injuries });
      
      res.json(injuries[injuryIndex]);
    } catch (error: any) {
      console.error("[PUT /api/user/injuries/:injuryId] Error:", error);
      res.status(500).json({ error: "Failed to update injury" });
    }
  });

  /**
   * DELETE /api/user/injuries/:injuryId
   * Delete a healed or chronic injury from the user's history
   */
  app.delete("/api/user/injuries/:injuryId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const { injuryId } = req.params;
      const user = await storage.getUser(userId);
      if (!user) return res.status(404).json({ error: "User not found" });

      const injuries = user.injuryHistory || [];
      const injury = injuries.find((i: any) => i.id === injuryId);

      if (!injury) {
        return res.status(404).json({ error: "Injury not found" });
      }

      // Allow deleting injuries at any stage

      const updatedInjuries = injuries.filter((i: any) => i.id !== injuryId);
      await storage.updateUser(userId, { injuryHistory: updatedInjuries });

      res.json({ message: "Injury deleted successfully" });
    } catch (error: any) {
      console.error("[DELETE /api/user/injuries/:injuryId] Error:", error);
      res.status(500).json({ error: "Failed to delete injury" });
    }
  });

  // ==================== FRIENDS ENDPOINTS ====================

  // GET /api/friends/:userId — Android app primary friends endpoint
  app.get("/api/friends/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userId } = req.params;
      const friends = await storage.getFriends(userId);
      res.json(friends.map(f => ({
        id: f.id,
        name: f.name,
        email: f.email,
        profilePic: f.profilePic,
        userCode: f.userCode,
      })));
    } catch (error: any) {
      console.error("[GET /api/friends/:userId] Error:", error);
      res.status(500).json({ error: "Failed to get friends" });
    }
  });

  // POST /api/friends/:userId/add — Android app send friend request
  app.post("/api/friends/:userId/add", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const requesterId = req.user!.userId;
      const { userId: addresseeId } = req.params;
      const { message } = req.body;
      if (!addresseeId) return res.status(400).json({ error: "Addressee ID is required" });
      const request = await storage.upsertFriendRequest(requesterId, addresseeId, message);
      res.status(201).json(request);
    } catch (error: any) {
      console.error("[POST /api/friends/:userId/add] Error:", error);
      res.status(500).json({ error: "Failed to send friend request" });
    }
  });

  // DELETE /api/friends/:userId/:friendId — Android app remove friend
  // Unfriend. Only the authenticated user may remove their own friendships — this used to be
  // registered twice, and the earlier copy (no ownership check) shadowed the safer one.
  app.delete("/api/friends/:userId/:friendId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userId, friendId } = req.params;
      if (req.user?.userId !== userId) {
        return res.status(403).json({ error: "Forbidden" });
      }
      await storage.removeFriend(userId, friendId);
      res.json({ success: true });
    } catch (error: any) {
      console.error("[DELETE /api/friends/:userId/:friendId] Error:", error);
      res.status(500).json({ error: "Failed to remove friend" });
    }
  });

  app.get("/api/friends", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = String(req.query.userId || req.user?.userId);
      const friends = await storage.getFriends(userId);
      res.json(friends.map(f => ({
        id: f.id,
        name: f.name,
        email: f.email,
        profilePic: f.profilePic,
        userCode: f.userCode,
      })));
    } catch (error: any) {
      console.error("Get friends error:", error);
      res.status(500).json({ error: "Failed to get friends" });
    }
  });

  app.post("/api/friend-requests", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { addresseeId, message } = req.body;
      const requesterId = req.user!.userId;
      
      if (!addresseeId) {
        return res.status(400).json({ error: "Addressee ID is required" });
      }
      
      // Re-use any existing declined/withdrawn request (set back to pending) instead of creating a duplicate
      const request = await storage.upsertFriendRequest(requesterId, addresseeId, message);

      // Send push notification to the addressee so they see the request immediately
      try {
        const requester = await storage.getUser(requesterId);
        const requesterName = requester?.name || "Someone";
        const notificationService = await import("./notification-service");
        const pushSent = await notificationService.sendFirebasePush(
          addresseeId,
          `${requesterName} sent you a friend request`,
          "Open the app to accept or decline.",
          { type: "friend_request", requestId: request.id, requesterId }
        );
        console.log(`[FriendRequests] Push notification sent to ${addresseeId}: ${pushSent}`);
      } catch (pushError) {
        // Don't fail the request if push notification fails
        console.error("[FriendRequests] Failed to send push notification:", pushError);
      }

      res.status(201).json(request);
    } catch (error: any) {
      console.error("Create friend request error:", error);
      res.status(500).json({ error: "Failed to create friend request" });
    }
  });

  // DEBUG endpoint — returns ALL friend requests for a user regardless of status
  app.get("/api/friend-requests/:userId/debug", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userId } = req.params;
      const all = await db.select().from(friendRequests).where(
        or(
          eq(friendRequests.requesterId, userId),
          eq(friendRequests.addresseeId, userId)
        )
      );
      console.log(`[DEBUG] All friend requests involving ${userId}:`, JSON.stringify(all));
      res.json({ total: all.length, requests: all });
    } catch (error: any) {
      res.status(500).json({ error: String(error) });
    }
  });

  app.post("/api/friend-requests/:id/withdraw", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      const requesterId = req.user!.userId;  // fix: was .id (undefined), correct field is .userId
      await storage.withdrawFriendRequest(id, requesterId);
      res.json({ success: true });
    } catch (error) {
      console.error("Error withdrawing friend request:", error);
      res.status(500).json({ error: "Failed to withdraw friend request" });
    }
  });

  app.post("/api/friend-requests/:id/accept", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const request = await storage.acceptFriendRequest(req.params.id);

      // Send push notification to the requester (non-fatal — never fail the accept)
      if (request) {
        try {
          const requesterUser = await storage.getUser(request.requesterId);
          const addresseeUser = await storage.getUser(request.addresseeId);
          if (requesterUser && addresseeUser) {
            const notificationService = await import("./notification-service");
            await notificationService.sendFirebasePush(
              request.requesterId,
              `${addresseeUser.name} accepted your friend request! 🎉`,
              `You and ${addresseeUser.name} are now friends.`,
              { type: "friend_request_accepted", friendId: request.addresseeId, friendName: addresseeUser.name }
            );
          }
        } catch (pushErr: any) {
          console.warn("[AcceptFriend] Push notification failed (non-fatal):", pushErr.message);
        }
      }

      res.json({ success: true });
    } catch (error: any) {
      console.error("Accept friend request error:", error);
      res.status(500).json({ error: "Failed to accept friend request" });
    }
  });

  app.post("/api/friend-requests/:id/decline", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      await storage.declineFriendRequest(req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Decline friend request error:", error);
      res.status(500).json({ error: "Failed to decline friend request" });
    }
  });

  // ==================== RUNS ENDPOINTS ====================
  
  // Normalize distance: DB may store meters or km depending on source
  // Returns value in meters
  function normalizeDistanceMeters(run: any): number {
    let d = run.distance || 0;
    if (!d) return 0;
    // If already meters (typical for native app uploads), leave as-is.
    if (d > 1000) return d;

    const hasSplits = Array.isArray(run.kmSplits) && run.kmSplits.length > 0;
    const hasPace = typeof run.avgPace === "string" && run.avgPace.length > 0;
    const hasTrack = Array.isArray(run.gpsTrack) && run.gpsTrack.length > 1;
    if (hasSplits || hasPace || hasTrack) return d * 1000;
    return d;
  }

  // Normalize duration: DB should store seconds, but old runs may have ms
  function normalizeDurationSeconds(run: any): number {
    const rawDur = run.duration || 0;
    return rawDur > 86400 ? Math.round(rawDur / 1000) : rawDur;
  }

  // Helper function to transform database run to Android format
  /**
   * Full transform — used for GET /api/runs/:id (single run detail).
   * Includes all Garmin scalar fields AND all time-series arrays.
   */
  /**
 * Removes outlier altitude readings caused by GPS lock errors (e.g., a 55m spike
 * in the first 3 GPS points before the chipset stabilises).
 *
 * Algorithm: IQR-based rejection — remove any value outside Q1 − 3×IQR … Q3 + 3×IQR.
 * After rejection, null gaps are forward-filled with the last valid value so the
 * array length and index positions are preserved for chart rendering.
 */
function filterAltitudeSpikes(altitudes: number[]): number[] {
  if (altitudes.length < 8) return altitudes;
  const sorted = [...altitudes].sort((a, b) => a - b);
  const q1  = sorted[Math.floor(sorted.length * 0.25)];
  const q3  = sorted[Math.floor(sorted.length * 0.75)];
  const iqr = q3 - q1;
  const lo  = q1 - 3 * iqr;
  const hi  = q3 + 3 * iqr;
  let last = altitudes.find(a => a >= lo && a <= hi) ?? altitudes[0];
  return altitudes.map(a => {
    if (a >= lo && a <= hi) { last = a; return a; }
    return last; // forward-fill rejected spike with last good value
  });
}

/**
 * Derives a numeric time-series from individual GPS track points when the
 * dedicated DB column (cadenceData / altitudeData) is null.
 * Only returns data if at least 10 non-zero values exist (guards against
 * runs where the watch didn't send that field).
 */
function deriveFromGpsTrack(gpsTrack: any, field: string): number[] | null {
  // Unwrap Garmin cloud format { samples: [...] } or phone format (plain array)
  const track: any[] = Array.isArray(gpsTrack)
    ? gpsTrack
    : (Array.isArray(gpsTrack?.samples) ? gpsTrack.samples : null);
  if (!track) return null;
  // Field aliases: Garmin cloud GPS samples use 'hr' for heart rate; Android uses 'heartRate'
  const altField = field === 'heartRate' ? 'hr'
                 : field === 'hr' ? 'heartRate'
                 : null;
  const values = track
    .map((p: any) => {
      const v = typeof p[field] === 'number' ? p[field]
              : (altField && typeof p[altField] === 'number') ? p[altField]
              : null;
      return (v !== null && v > 0) ? v : null;
    })
    .filter((v): v is number => v !== null);
  return values.length >= 10 ? values : null;
}

function transformRunForAndroid(run: any) {

  function normalizeNumericSeries(series: any): number[] {
    if (!series) return [];
    const raw = Array.isArray(series)
      ? series
      : (Array.isArray(series?.samples) ? series.samples : []);

    return raw
      .map((entry: any) => {
        if (typeof entry === "number") return entry;
        if (typeof entry?.value === "number") return entry.value;
        if (typeof entry?.bpm === "number") return entry.bpm;
        // .heartRate is used by old Android format; .hr is used by Garmin cloud
        // activity-processor samples ({ timestamp, hr: number })
        if (typeof entry?.heartRate === "number") return entry.heartRate;
        if (typeof entry?.hr === "number") return entry.hr;
        if (typeof entry?.paceSeconds === "number") return entry.paceSeconds;
        if (typeof entry?.pace === "number") return entry.pace;
        if (typeof entry?.speed === "number") return entry.speed;
        return null;
      })
      .filter((v: any) => typeof v === "number") as number[];
  }

    // Convert completedAt timestamp to milliseconds
    const completedAtMs = run.completedAt ? new Date(run.completedAt).getTime() : Date.now();

    // Duration handling: the database may contain values in either seconds OR milliseconds
    // depending on the source (Garmin imports use seconds, Android app historically sent milliseconds).
    // Heuristic: if duration > 86400 (more than 1 day in seconds = impossible single run), it's likely milliseconds.
    const rawDuration = run.duration || 0;
    const durationMs = rawDuration > 86400 ? rawDuration : rawDuration * 1000;

    // Also use the startTime field from the DB if available (more accurate than computing from completedAt)
    const dbStartTime = run.startTime ? new Date(run.startTime).getTime() : 0;
    
    // Calculate startTime and endTime
    const endTime = completedAtMs;
    const startTime = dbStartTime > 0 ? dbStartTime : (completedAtMs - durationMs);

    // Transform weather data to match Android format (if exists)
    let weatherData = null;
    if (run.weatherData) {
      try {
        weatherData = {
          temperature: run.weatherData.temperature || 0,
          humidity: run.weatherData.humidity || 0,
          windSpeed: run.weatherData.windSpeed || 0,
          description: run.weatherData.description || run.weatherData.condition || "Unknown",
          feelsLike: run.weatherData.feelsLike || null,
          // Convert wind direction to degrees (0-360) if it's a string, otherwise use as-is
          windDirection: typeof run.weatherData.windDirection === 'string' ? null : (run.weatherData.windDirection || null),
          uvIndex: run.weatherData.uvIndex || null,
          condition: run.weatherData.condition || run.weatherData.description || null
        };
      } catch (e) {
        console.error('Error transforming weather data:', e);
        weatherData = null;
      }
    }

    return {
      id: run.id,
      startTime: startTime,
      endTime: endTime,
      duration: durationMs,
      distance: normalizeDistanceMeters(run),
      // NOTE: must divide by durationMs (normalized above), NOT the raw run.duration —
      // Garmin imports store duration in seconds while legacy Android uploads used
      // milliseconds. Dividing by the raw (unnormalized) value here previously produced
      // wildly incorrect averageSpeed (often 1000x too high) for any run whose raw
      // duration was in seconds, which in turn broke the personalized cadence target
      // calculation on the Run Summary screen (it would clamp to the fastest possible
      // pace and show a constant, too-high target for every run).
      averageSpeed: normalizeDistanceMeters(run) && durationMs ? (normalizeDistanceMeters(run) / (durationMs / 1000)) : 0,
      maxSpeed: run.maxSpeed ?? null,
      averagePace: run.avgPace || "0'00\"/km",
      calories: run.calories || 0,
      cadence: run.cadence || 0,
      maxCadence: run.maxCadence ?? null,
      heartRate: run.avgHeartRate || 0,
      routePoints: (() => {
        // Normalise gpsTrack to a routePoints array regardless of storage format.
        // Three formats can exist in the DB:
        //   1. Array of {latitude,longitude,...} — phone-recorded (canonical, epoch ms timestamps)
        //   2. Array of {lat,lng,...}            — Garmin sample points (may have relative-second timestamps)
        //   3. { polyline: "encoded_string" }    — legacy corrupt format from Garmin
        //                                           enrichment bug; decode on read
        //                                           so existing runs render correctly.
        if (Array.isArray(run.gpsTrack)) {
          const points = run.gpsTrack.map((pt: any) => ({
            latitude:  pt.latitude  ?? pt.lat  ?? 0,
            longitude: pt.longitude ?? pt.lng  ?? 0,
            timestamp: pt.timestamp ?? pt.time ?? 0,
            speed:     pt.speed     ?? pt.pace ?? null,
            altitude:  pt.altitude  ?? null,
            heartRate: pt.heartRate ?? pt.hr   ?? null,
            bearing:   pt.bearing   ?? null,
            cadence:   pt.cadence   ?? null,
          }));
          // Detect and fix relative-second timestamps (Garmin companion runs stored before
          // the timestamp fix).  If ALL timestamps are < 100000 (< ~27 hours in seconds,
          // impossible as epoch ms) they are relative seconds from run start.  Convert to
          // epoch ms using the run's startTime so that buildPaceSegments() on Android gets
          // valid deltas (it divides by 1000 assuming ms).
          if (points.length >= 2) {
            const maxTs = Math.max(...points.map((p: any) => p.timestamp || 0));
            if (maxTs > 0 && maxTs < 100_000) {
              // Relative seconds → absolute epoch ms
              for (const p of points) {
                p.timestamp = startTime + (p.timestamp * 1000);
              }
            } else if (maxTs === 0 && points.length >= 3) {
              // All timestamps are 0 — synthesize evenly-spaced timestamps so pace
              // charts and map coloring have something to work with.
              const interval = durationMs / points.length;
              for (let i = 0; i < points.length; i++) {
                points[i].timestamp = startTime + Math.round(i * interval);
              }
            }
          }
          return points;
        }
        // Recovery path: decode legacy { polyline: "..." } stored by old enrichment code
        if (run.gpsTrack && typeof run.gpsTrack === 'object' && (run.gpsTrack as any).polyline) {
          try {
            const decoded = polylineCodec.decode((run.gpsTrack as any).polyline);
            return decoded.map(([lat, lng]: [number, number]) => ({
              latitude: lat, longitude: lng,
              timestamp: 0, speed: null, altitude: null,
              heartRate: null, bearing: null, cadence: null,
            }));
          } catch {
            // Polyline decode failed — return empty rather than crash
          }
        }
        return [];
      })(),
      kmSplits: (() => {
        // ── Step 1: normalise whatever is in the DB ──────────────────────────
        function normaliseSplit(s: any) {
          // Normalise pace to "M:SS" string for the Android KmSplit model.
          // DB may store pace as:
          //   (a) integer seconds per km  → 442  → "7:22"
          //   (b) float min/km (legacy)   → 5.38 → "5:23"
          //   (c) "M:SS" string already   → "5:22" → unchanged
          //   (d) undefined / null (raw Garmin splits with no pace field) → "0:00"
          const paceVal = s.pace;
          let paceStr: string;
          if (typeof paceVal === 'number') {
            const totalSec = paceVal >= 60 ? Math.round(paceVal) : Math.round(paceVal * 60);
            const mins = Math.floor(totalSec / 60);
            const secs = totalSec % 60;
            paceStr = `${mins}:${secs.toString().padStart(2, '0')}`;
          } else if (typeof paceVal === 'string' && paceVal.includes(':')) {
            paceStr = paceVal;
          } else if (typeof paceVal === 'string' && paceVal.length > 0) {
            const num = parseFloat(paceVal);
            if (!isNaN(num) && num > 0) {
              const totalSec = num >= 60 ? Math.round(num) : Math.round(num * 60);
              const mins = Math.floor(totalSec / 60);
              const secs = totalSec % 60;
              paceStr = `${mins}:${secs.toString().padStart(2, '0')}`;
            } else {
              paceStr = '0:00';
            }
          } else {
            paceStr = '0:00';
          }
          const timeMs = typeof s.duration === 'number' ? s.duration * 1000
                       : (typeof s.time === 'number' ? (s.time > 86400 ? s.time : s.time * 1000) : 0);
          return { ...s, pace: paceStr, time: timeMs };
        }

        const storedSplits: any[] = Array.isArray(run.kmSplits) ? run.kmSplits : [];
        const normalised = storedSplits.map(normaliseSplit);

        // ── Step 2: repair malformed legacy Garmin splits for this response ──
        // Reads must be side-effect free. Persisting a derived split set here
        // could overwrite canonical phone splits during a concurrent upload.
        if (hasIdenticalKmSplits(storedSplits)) {
          const gpsTrack = Array.isArray(run.gpsTrack) ? run.gpsTrack
                         : Array.isArray(run.gpsTrack?.samples) ? run.gpsTrack.samples
                         : null;
          if (gpsTrack && gpsTrack.length >= 5) {
            const recomputed = computeKmSplitsFromGpsTrack(gpsTrack);
            if (recomputed.length > 0) {
              console.log(`[transformRunForAndroid] Recomputed ${recomputed.length} km splits from GPS track for run ${run.id} (was identical)`);
              return recomputed;
            }
          }
        }

        return normalised;
      })(),
      // heartRateData: prefer dedicated column; vívoactive 4 embeds HR per GPS point
      heartRateData: normalizeNumericSeries(run.heartRateData).filter(v => v > 0).length > 0
        ? normalizeNumericSeries(run.heartRateData)
        : (deriveFromGpsTrack(run.gpsTrack, 'heartRate') ?? []),
      paceData: normalizeNumericSeries(run.paceData),
      strugglePoints: Array.isArray(run.strugglePoints) ? run.strugglePoints : [],
      aiCoachingNotes: Array.isArray(run.aiCoachingNotes) ? run.aiCoachingNotes : [],
      userComments: run.userComments || null,
      name: run.name || null,
      difficulty: run.difficulty || null,
      isStruggling: false,
      phase: "GENERIC",
      weatherAtStart: weatherData,
      weatherAtEnd: weatherData,
      totalElevationGain: run.elevationGain || 0,
      totalElevationLoss: run.elevationLoss || 0,
      averageGradient: 0,
      maxGradient: 0,
      terrainType: run.terrainType || "FLAT",
      routeHash: null,
      routeName: run.name || null,
      externalSource: run.externalSource || null,
      externalId: run.externalId || null,
      sessionType: run.sessionType === "walk" ? "walk" : "run",
      uploadedToGarmin: run.uploadedToGarmin || false,
      garminActivityId: run.garminActivityId || null,
      targetDistance: run.targetDistance || null,
      targetTime: run.targetTime || null,
      wasTargetAchieved: typeof run.wasTargetAchieved === "boolean" ? run.wasTargetAchieved : null,
      isActive: false,
      // Training plan context — required for auto-completing the linked workout on the summary screen
      linkedWorkoutId: run.linkedWorkoutId || null,
      linkedPlanId: run.linkedPlanId || null,
      // Both clients gate the Run Summary "Group" tab on this; it was never emitted before.
      groupRunId: run.groupRunId || null,
      planProgressWeek: run.planProgressWeek || null,
      planProgressWeeks: run.planProgressWeeks || null,
      workoutType: run.workoutType || null,
      workoutIntensity: run.workoutIntensity || null,
      workoutDescription: run.workoutDescription || null,
      // Phased sessions' timeline as run (null for other runs): the summary's session chart.
      sessionPhases: Array.isArray(run.sessionPhases) ? run.sessionPhases : null,

      // ── Extended scalars (always included — these are tiny) ──────────────────
      avgSpeed:        run.avgSpeed        ?? null,
      movingTime:      run.movingTime      ?? null,
      elapsedTime:     run.elapsedTime     ?? null,
      avgStrideLength: run.avgStrideLength ?? null,
      minElevation:    run.minElevation    ?? null,
      maxElevation:    run.maxElevation    ?? null,
      steepestIncline: run.steepestIncline ?? null,
      steepestDecline: run.steepestDecline ?? null,
      totalSteps:      run.totalSteps      ?? null,
      activeCalories:  run.activeCalories  ?? null,
      restingCalories: run.restingCalories ?? null,
      estSweatLoss:    run.estSweatLoss    ?? null,
      minHeartRate:    run.minHeartRate    ?? null,

      // ── Garmin flag (critical — iOS/Android charts gate on this) ────────────
      hasGarminData:    run.hasGarminData    ?? false,
      garminDeviceName: run.garminDeviceName ?? null,

      // ── Running Dynamics scalars (from Garmin watch) ─────────────────────────
      avgGroundContactTime:    run.avgGroundContactTime    ?? null,
      minGroundContactTime:    run.minGroundContactTime    ?? null,
      maxGroundContactTime:    run.maxGroundContactTime    ?? null,
      avgGroundContactBalance: run.avgGroundContactBalance ?? null,
      avgVerticalOscillation:  run.avgVerticalOscillation  ?? null,
      maxVerticalOscillation:  run.maxVerticalOscillation  ?? null,
      avgVerticalRatio:        run.avgVerticalRatio        ?? null,
      minStrideLength:         run.minStrideLength         ?? null,
      maxStrideLength:         run.maxStrideLength         ?? null,

      // ── Training Effect & Recovery ───────────────────────────────────────────
      aerobicTrainingEffect:   run.aerobicTrainingEffect   ?? null,
      anaerobicTrainingEffect: run.anaerobicTrainingEffect ?? null,
      trainingEffectLabel:     run.trainingEffectLabel     ?? null,
      recoveryTimeMinutes:     run.recoveryTimeMinutes     ?? null,
      vo2MaxEstimate:          run.vo2MaxEstimate          ?? null,

      // ── Power & Respiration ──────────────────────────────────────────────────
      avgRunningPower:   run.avgRunningPower   ?? null,
      maxRunningPower:   run.maxRunningPower   ?? null,
      avgRespirationRate: run.avgRespirationRate ?? null,

      // ── Environmental ────────────────────────────────────────────────────────
      avgAmbientPressure: run.avgAmbientPressure ?? null,

      // ── HR Zone breakdown ────────────────────────────────────────────────────
      avgHeartRateZone: run.avgHeartRateZone ?? null,
      timeInZone1: run.timeInZone1 ?? null,
      timeInZone2: run.timeInZone2 ?? null,
      timeInZone3: run.timeInZone3 ?? null,
      timeInZone4: run.timeInZone4 ?? null,
      timeInZone5: run.timeInZone5 ?? null,

      // ── Time-series arrays (for graphs) ──────────────────────────────────────
      // Each is a flat number[] or null. normalizeNumericSeries handles the
      // various storage formats (plain arrays, {value:n} objects, etc.).
      // Cadence: prefer dedicated column; derive from GPS track if null (vívoactive 4 etc.)
      cadenceData:             normalizeNumericSeries(run.cadenceData)
                                 .filter(v => v > 0).length > 0
                                 ? normalizeNumericSeries(run.cadenceData)
                                 : (deriveFromGpsTrack(run.gpsTrack, 'cadence') ?? []),
      // Altitude: prefer dedicated column; otherwise derive from GPS track then strip spikes
      altitudeData:            (() => {
        const stored = normalizeNumericSeries(run.altitudeData).filter(v => v !== 0);
        const raw = stored.length >= 10
          ? stored
          : (deriveFromGpsTrack(run.gpsTrack, 'altitude') ?? []);
        return raw.length >= 10 ? filterAltitudeSpikes(raw) : raw;
      })(),
      groundContactTimeData:   normalizeNumericSeries(run.groundContactTimeData),
      groundContactBalanceData: normalizeNumericSeries(run.groundContactBalanceData),
      verticalOscillationData: normalizeNumericSeries(run.verticalOscillationData),
      verticalRatioData:       normalizeNumericSeries(run.verticalRatioData),
      strideLengthData:        normalizeNumericSeries(run.strideLengthData),
      runningPowerData:        normalizeNumericSeries(run.runningPowerData),
      respirationRateData:     normalizeNumericSeries(run.respirationRateData),
      bearingData:             normalizeNumericSeries(run.bearingData),
    };
  }

  /**
   * Lightweight transform — used for list endpoints (GET /api/users/:userId/runs).
   * Omits large time-series arrays to keep list payloads small (~50 runs × arrays
   * could be hundreds of KB). The full arrays are fetched on-demand via GET /api/runs/:id.
   * Still includes all scalar fields so the history list has complete summary stats.
   */
  function transformRunForAndroidList(run: any) {
    const full = transformRunForAndroid(run);
    // Drop the potentially large time-series arrays
    const {
      cadenceData, altitudeData,
      groundContactTimeData, groundContactBalanceData,
      verticalOscillationData, verticalRatioData,
      strideLengthData, runningPowerData,
      respirationRateData, bearingData,
      routePoints, // also skip routePoints in list — saves massive bandwidth
      paceData,
      heartRateData,
      ...summary
    } = full;
    return summary;
  }

  app.get("/api/runs/user/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      // ⚡ Pagination: default to 50 most recent runs; clients can request more with ?limit=N&offset=N
      const limit = req.query.limit ? Math.min(parseInt(req.query.limit as string), 200) : 50;
      const offset = req.query.offset ? parseInt(req.query.offset as string) : 0;
      const runs = await storage.getUserRuns(req.params.userId, { limit, offset });
      const transformedRuns = runs.map(transformRunForAndroidList);
      res.json(transformedRuns);
    } catch (error: any) {
      console.error("Get user runs error:", error);
      res.status(500).json({ error: "Failed to get runs" });
    }
  });

  // Alias for Android app compatibility
  app.get("/api/users/:userId/runs", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const requestedUserId = req.params.userId;
      const tokenUserId = req.user?.userId;

      if (requestedUserId !== tokenUserId) {
        console.warn(`⚠️ userId MISMATCH: URL param="${requestedUserId}" vs token="${tokenUserId}"`);
      }

      // ⚡ Pagination: default to 50 most recent runs — prevents unbounded payload as run count grows
      const limit = req.query.limit ? Math.min(parseInt(req.query.limit as string), 200) : 50;
      const offset = req.query.offset ? parseInt(req.query.offset as string) : 0;
      const runs = await storage.getUserRuns(requestedUserId, { limit, offset });

      const transformedRuns = runs.map(transformRunForAndroidList);
      res.json(transformedRuns);
    } catch (error: any) {
      console.error("Get user runs error:", error);
      res.status(500).json({ error: "Failed to get runs" });
    }
  });

  // ─── Run History Stats ───────────────────────────────────────────────────────
  // Returns aggregated stats from the user's recent runs to personalise AI coaching.
  // Fetches the last 10 completed runs, filters to the 4 most similar in distance,
  // and computes trends the coaching engine can reference.
  app.get("/api/users/:userId/run-history-stats", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.params.userId;
      const targetDistanceKm = req.query.targetDistanceKm ? parseFloat(req.query.targetDistanceKm as string) : null;

      // ⚡ Use getRecentUserRuns() — only fetches last 20 runs instead of entire run history.
      // Further JS filtering still happens, but on 20 rows max rather than potentially 500+.
      const recentPool = await storage.getRecentUserRuns(userId, 20);
      const completedRuns = recentPool
        .filter(r => r.completedAt && (r.distance ?? 0) > 0.5);

      if (completedRuns.length === 0) {
        return res.json({ runsAnalysed: 0, avgPaceSecondsPerKm: 0, avgPaceFormatted: 'N/A', avgDistanceKm: 0, consistencyTrend: 'consistent' });
      }

      // Filter to similar-distance runs if a target is provided (within 50%)
      const recentRuns = (targetDistanceKm && targetDistanceKm > 0)
        ? completedRuns.filter(r => {
            const dKm = r.distance ?? 0;
            return dKm >= targetDistanceKm * 0.5 && dKm <= targetDistanceKm * 1.5;
          }).slice(0, 4)
        : completedRuns.slice(0, 5);

      const analysedRuns = recentRuns.length > 0 ? recentRuns : completedRuns.slice(0, 4);

      // Helper: parse "M:SS" pace string → seconds
      const paceToSeconds = (pace: string | null | undefined): number | null => {
        if (!pace) return null;
        const clean = pace.replace('/km', '').trim();
        const parts = clean.split(':');
        if (parts.length !== 2) return null;
        const mins = parseInt(parts[0]);
        const secs = parseInt(parts[1]);
        if (isNaN(mins) || isNaN(secs)) return null;
        return mins * 60 + secs;
      };

      const paceSeconds = analysedRuns.map(r => paceToSeconds(r.avgPace)).filter((s): s is number => s !== null && s > 60 && s < 900);
      const avgPaceSec = paceSeconds.length > 0 ? Math.round(paceSeconds.reduce((a, b) => a + b, 0) / paceSeconds.length) : 0;
      const bestPaceSec = paceSeconds.length > 0 ? Math.min(...paceSeconds) : null;
      const avgDistanceKm = analysedRuns.reduce((a, r) => a + (r.distance ?? 0), 0) / analysedRuns.length;

      const cadences = analysedRuns.map(r => r.cadence).filter((c): c is number => !!c && c > 100);
      const avgCadence = cadences.length > 0 ? Math.round(cadences.reduce((a, b) => a + b, 0) / cadences.length) : undefined;

      const heartRates = analysedRuns.map(r => r.avgHeartRate).filter((h): h is number => !!h && h > 40);
      const avgHeartRate = heartRates.length > 0 ? Math.round(heartRates.reduce((a, b) => a + b, 0) / heartRates.length) : undefined;

      // Consistency trend: compare first half pace vs second half pace of analysed runs
      let consistencyTrend: 'improving' | 'declining' | 'consistent' | 'inconsistent' = 'consistent';
      if (paceSeconds.length >= 3) {
        const mid = Math.floor(paceSeconds.length / 2);
        const older = paceSeconds.slice(mid);
        const newer = paceSeconds.slice(0, mid);
        const olderAvg = older.reduce((a, b) => a + b, 0) / older.length;
        const newerAvg = newer.reduce((a, b) => a + b, 0) / newer.length;
        const diff = newerAvg - olderAvg; // negative = getting faster = improving
        if (diff < -10) consistencyTrend = 'improving';
        else if (diff > 10) consistencyTrend = 'declining';
        else if (Math.max(...paceSeconds) - Math.min(...paceSeconds) > 45) consistencyTrend = 'inconsistent';
        else consistencyTrend = 'consistent';
      }

      // Format seconds → "M:SS"
      const secToFormatted = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

      // Last run context
      const lastRun = completedRuns[0];
      const lastRunPace = lastRun ? paceToSeconds(lastRun.avgPace) : null;
      const daysSinceLastRun = lastRun?.completedAt
        ? Math.round((Date.now() - new Date(lastRun.completedAt).getTime()) / 86400000)
        : null;
      const lastRunDateLabel = daysSinceLastRun !== null
        ? daysSinceLastRun === 0 ? 'today' : daysSinceLastRun === 1 ? 'yesterday' : `${daysSinceLastRun} days ago`
        : undefined;

      res.json({
        runsAnalysed: analysedRuns.length,
        avgPaceSecondsPerKm: avgPaceSec,
        avgPaceFormatted: avgPaceSec > 0 ? secToFormatted(avgPaceSec) : 'N/A',
        bestPaceFormatted: bestPaceSec ? secToFormatted(bestPaceSec) : undefined,
        avgDistanceKm: Math.round(avgDistanceKm * 10) / 10,
        avgCadence,
        avgHeartRate,
        consistencyTrend,
        lastRunPaceFormatted: lastRunPace ? secToFormatted(lastRunPace) : undefined,
        lastRunDate: lastRunDateLabel,
        totalRunsAllTime: completedRuns.length,
      });
    } catch (error: any) {
      console.error("Run history stats error:", error);
      res.status(500).json({ error: "Failed to compute run history stats" });
    }
  });

  // Weather impact analysis - how weather conditions affect performance
  app.get("/api/users/:userId/weather-impact", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.params.userId;

      // Fetch all runs from the last 12 months with weather data
      // We'll limit the analysis to the most recent 30 runs
      const twelvMonthsAgo = new Date();
      twelvMonthsAgo.setDate(twelvMonthsAgo.getDate() - 365);
      
      const allRecentRuns = await storage.getUserRuns(userId, {
        limit: 500,
        offset: 0,
      });

      // Filter for runs within 12 months with weather data
      // IMPORTANT: Exclude ALL Garmin-synced activities (externalSource === 'garmin')
      // These have significantly less data and taint the analysis
      const windowedRuns = allRecentRuns.filter(r =>
        r.completedAt &&
        new Date(r.completedAt) >= twelvMonthsAgo &&
        (r.distance ?? 0) > 0.5 &&
        !!r.weatherData &&  // Only include runs with weather data
        (!r.externalSource || r.externalSource === 'airuncoach')  // Exclude Garmin-synced activities
      );

      // Limit to the most recent 30 runs for analysis
      const runsForAnalysis = windowedRuns.slice(0, 30);

      // Use the existing calculateWeatherImpact function
      const weatherImpact = await calculateWeatherImpact(userId, runsForAnalysis);
      console.log(`[Weather Impact] Analysis: ${runsForAnalysis.length} AI app runs (most recent 30 from 12-month window) with weather data, hasEnoughData=${weatherImpact.hasEnoughData}`);

      res.json({ ...weatherImpact, dateRangeUsed: "12m", runsAnalyzed: runsForAnalysis.length });
    } catch (error: any) {
      console.error("Weather impact analysis error:", error);
      res.status(500).json({ error: "Failed to compute weather impact analysis", details: error.message });
    }
  });

  // ── Race Predictor ── GET /api/runs/:id/race-predictions ────────────────────
  // Uses the Riegel formula (T2 = T1 �� (D2/D1)^1.06) to predict finish times
  // for standard race distances based on any run's distance + duration.
  app.get("/api/runs/:id/race-predictions", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const run = await storage.getRun(req.params.id);
      if (!run) return res.status(404).json({ error: "Run not found" });

      const distanceKm: number = Number(run.distance);
      const durationSec: number = Number(run.duration);

      if (!distanceKm || !durationSec || distanceKm < 1) {
        return res.status(400).json({ error: "Run needs at least 1km of data for predictions" });
      }

      // Riegel formula: T2 = T1 × (D2 / D1) ^ 1.06
      const riegel = (targetKm: number): number =>
        durationSec * Math.pow(targetKm / distanceKm, 1.06);

      const formatTime = (sec: number): string => {
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = Math.round(sec % 60);
        if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        return `${m}:${String(s).padStart(2, '0')}`;
      };

      const formatPace = (targetKm: number, timeSec: number): string => {
        const secPerKm = timeSec / targetKm;
        const m = Math.floor(secPerKm / 60);
        const s = Math.round(secPerKm % 60);
        return `${m}:${String(s).padStart(2, '0')}/km`;
      };

      const targets = [
        { name: "5K",          distanceKm: 5 },
        { name: "10K",         distanceKm: 10 },
        { name: "Half Marathon", distanceKm: 21.0975 },
        { name: "Marathon",    distanceKm: 42.195 },
      ];

      const predictions = targets.map(t => {
        const predictedSec = riegel(t.distanceKm);
        return {
          race: t.name,
          distanceKm: t.distanceKm,
          predictedTimeSeconds: Math.round(predictedSec),
          predictedTime: formatTime(predictedSec),
          predictedPace: formatPace(t.distanceKm, predictedSec),
          // Flag impossible predictions (e.g. predicting 5K from a 10K is fine, but
          // predicting a marathon from a 100m sprint is not meaningful)
          reliable: distanceKm >= t.distanceKm * 0.25,
        };
      });

      // Include the source run context
      const sourceRunPace = durationSec / distanceKm;
      const m = Math.floor(sourceRunPace / 60);
      const s = Math.round(sourceRunPace % 60);

      res.json({
        sourceRunId: run.id,
        sourceDistanceKm: distanceKm,
        sourceDurationSeconds: durationSec,
        sourcePace: `${m}:${String(s).padStart(2, '0')}/km`,
        predictions,
        disclaimer: "Predictions use the Riegel formula and assume similar effort level. Accuracy improves with race-specific training."
      });
    } catch (error: any) {
      console.error("Race predictor error:", error);
      res.status(500).json({ error: "Failed to generate race predictions" });
    }
  });

  app.get("/api/runs/:id", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      console.log(`[GET /api/runs/${req.params.id}] Fetching run for user: ${req.user?.userId}`);
      // Ownership was never checked here — any signed-in user could read any run's full GPS
      // track by ID. Observers, group-run participants and the tour demo run stay allowed;
      // see server/run-access.ts. A denied read answers 404, same as a missing run, so the
      // response can't be used to confirm an ID exists.
      const access = await getRunForReader(req.params.id, req.user!.userId);
      if (!access) {
        console.error(`[GET /api/runs/${req.params.id}] Run not found or not accessible to ${req.user?.userId}`);
        return res.status(404).json({ error: "Run not found" });
      }
      const run = access.run;
      console.log(`[GET /api/runs/${req.params.id}] Run found (${access.reason}) - userId: ${run.userId}, distance: ${run.distance}`);
      const transformedRun = transformRunForAndroid(run);
      // Effort score (server/effort-score.ts): one calculation for every app, relative to the runner.
      try {
        const [{ computeEffortScore }, { pool }] = await Promise.all([import("./effort-score"), import("./db")]);
        const histRes = await pool.query(
          `SELECT distance, duration, moving_time AS "movingTime", completed_at AS "completedAt", max_heart_rate AS "maxHeartRate"
             FROM runs WHERE user_id = $1 AND id <> $2 AND completed_at < $3 AND completed_at > $3::timestamp - interval '120 days'`,
          [run.userId, run.id, run.completedAt ?? new Date()],
        );
        const owner = await storage.getUser(run.userId);
        (transformedRun as any).effortScore = computeEffortScore({ run, history: histRes.rows, dob: owner?.dob });
      } catch (e: any) {
        console.warn(`[GET /api/runs/${req.params.id}] effort score failed:`, e?.message ?? e);
      }
      res.json(transformedRun);
    } catch (error: any) {
      console.error("[GET /api/runs/:id] Get run error:", error);
      res.status(500).json({ error: "Failed to get run" });
    }
  });

  // ── Onboarding-tour demo run ──────────────────────────────────────────────────────────
  // The feature tour's Run Summary step (Android OnboardingTourScreen.kt / iOS
  // OnboardingTourScreen.swift) renders the REAL run-summary screen over a genuine run so a
  // new user sees actual data rather than a mock. Any signed-in user may read this one run
  // (and only this one) regardless of ownership, in the same transformed shape as
  // GET /api/runs/:id, plus its saved analysis (same object GET /api/runs/:id/analysis
  // returns under `analysis`). Owner-identifying fields are stripped. The ID lives in
  // server/run-access.ts, which also exempts it from the ownership check on GET /api/runs/:id
  // so the tour's fallback path keeps working — change it there to swap the demo run
  // everywhere, no client release needed.
  app.get("/api/onboarding-tour/demo-run", authMiddleware, async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const run = await storage.getRun(ONBOARDING_TOUR_DEMO_RUN_ID);
      if (!run) {
        console.error(`[GET /api/onboarding-tour/demo-run] Demo run ${ONBOARDING_TOUR_DEMO_RUN_ID} not found`);
        return res.status(404).json({ error: "Demo run not available" });
      }
      const transformed: any = transformRunForAndroid(run);
      for (const key of ["userId", "user_id", "groupRunId", "group_run_id", "linkedWorkoutId", "linked_workout_id", "linkedPlanId", "linked_plan_id", "eventId", "event_id"]) {
        delete transformed[key];
      }
      const analysisRecord = await storage.getRunAnalysis(ONBOARDING_TOUR_DEMO_RUN_ID).catch(() => null);
      res.json({ run: transformed, analysis: (analysisRecord as any)?.analysis ?? null });
    } catch (error: any) {
      console.error("[GET /api/onboarding-tour/demo-run] error:", error);
      res.status(500).json({ error: "Failed to load demo run" });
    }
  });

  // GET /api/runs/:id/download-fit — Download run as FIT file for Garmin/Strava
  app.get("/api/runs/:id/download-fit", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      console.log(`[GET /api/runs/${req.params.id}/download-fit] Generating FIT file for user: ${req.user?.userId}`);
      const run = await storage.getRun(req.params.id);
      if (!run) {
        console.error(`[GET /api/runs/${req.params.id}/download-fit] Run NOT FOUND`);
        return res.status(404).json({ error: "Run not found" });
      }
      
      // Verify user owns this run
      if (run.userId !== req.user!.userId) {
        console.error(`[GET /api/runs/${req.params.id}/download-fit] Unauthorized — user mismatch`);
        return res.status(403).json({ error: "Unauthorized" });
      }

      // Generate FIT file
      let fitBuffer: Buffer;
      try {
        fitBuffer = await generateFitFile(run);
      } catch (genError: any) {
        console.error(`[GET /api/runs/${req.params.id}/download-fit] FIT generation error: ${genError.message}`);
        return res.status(500).json({ error: `FIT generation failed: ${genError.message}` });
      }
      
      if (!fitBuffer || fitBuffer.length === 0) {
        console.error(`[GET /api/runs/${req.params.id}/download-fit] FIT generation returned empty buffer`);
        return res.status(500).json({ error: "Failed to generate FIT file - empty output" });
      }
      
      // Set response headers for file download with unique filename using current timestamp
      const now = new Date();
      const dateTimeSuffix = now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '_');  // YYYYMMDD_HHMMSS
      const fileName = `run_${dateTimeSuffix}.gpx`;
      res.setHeader('Content-Type', 'application/gpx+xml');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Content-Length', fitBuffer.length);
      
      res.send(fitBuffer);
      console.log(`[GET /api/runs/${req.params.id}/download-fit] FIT file sent successfully (${fitBuffer.length} bytes)`);
    } catch (error: any) {
      console.error("[GET /api/runs/:id/download-fit] Error:", error);
      res.status(500).json({ error: "Failed to generate FIT file" });
    }
  });

  app.post("/api/runs", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const runData = req.body;
      // iOS sends every time series as a JSON string; the array-only extractions below dropped
      // them (heart_rate_data, cadence_data, altitude_data … NULL on every iOS run).
      normalizeSeriesFields(runData);
      weatherFromClientFields(runData); // iOS: the weather the runner saw, not a later model reading
      // Phased sessions' timeline; iOS sends JSON blobs as strings.
      if (typeof runData.sessionPhases === "string") {
        try { runData.sessionPhases = JSON.parse(runData.sessionPhases); } catch { runData.sessionPhases = null; }
      }
      if (runData.sessionPhases == null && runData.session_phases != null) runData.sessionPhases = runData.session_phases;
      if (runData.sessionPhases != null && !Array.isArray(runData.sessionPhases)) runData.sessionPhases = null;
      // Garmin/Wear companion session ID, when this run was started via "Prepare for
      // Watch" — lets Case 2 below (and the later /session/end handler) deterministically
      // link the phone's upload to the watch's companion session instead of guessing from
      // distance. iOS sends both key casings; accept either.
      const companionSessionId: string | null =
        runData.garmin_companion_session_id ?? runData.garminCompanionSessionId ?? null;
      // Persist only the two supported coaching activities. Older clients and
      // Garmin imports default to run; Garmin's separate activityType remains
      // available for device classification.
      const sessionType = String(runData.sessionType ?? runData.activityType ?? "")
        .trim()
        .toLowerCase() === "walk" ? "walk" : "run";
      // "count" / "leave_open": the runner's answer to "you have a plan session today" (see
      // plan-run-sync.ts). Merged into a watch/duplicate row too, so the matcher always sees it.
      const planSessionChoice = normalizePlanSessionChoice(runData.planSessionChoice ?? runData.plan_session_choice);
      
      // Validate required fields before processing
      // Support both iOS (distance_meters) and Android (distance in km) formats
      let distance = runData.distance || 0;
      if (!distance && runData.distance_meters) {
        distance = runData.distance_meters / 1000.0; // Convert meters to km
        console.log(`[POST /api/runs] Converted iOS distance_meters=${runData.distance_meters} to distance=${distance}km`);
      }
      
      // NO minimum-distance gate. This used to 400 on distance <= 0, which meant a
      // stationary or GPS-less session was refused outright: the phone's stopTracking()
      // fell into uploadRunToBackend()'s 4xx branch with no companion run to fall back
      // to, so the run was lost and the run screen was left with nothing valid to
      // navigate to. Garmin saves a 0.00 km activity if you start and stop one; so do we.
      // Coerce to a non-negative number so a malformed/absent field can't poison the
      // arithmetic below (NaN would propagate into pace/TSS and the stats cache).
      distance = Number(distance);
      if (!Number.isFinite(distance) || distance < 0) {
        console.warn(`[POST /api/runs] Non-numeric distance (${runData.distance}) — saving run with distance 0`);
        distance = 0;
      }
      
      // Normalize duration to seconds for database storage.
      // The Android always sends duration in MILLISECONDS; however the old threshold of >86400
      // only caught runs longer than ~86 seconds, silently leaving shorter runs (e.g. stopped early)
      // with a 1000x inflated duration.
      //
      // Smart detection: compare rawDuration against the actual elapsed wall-clock time derived
      // from startTime (always sent by Android) vs server "now".  Whichever interpretation
      // (ms or seconds) is closer to the true elapsed time wins.
      const rawDuration = runData.duration || 0;
      let durationInSeconds: number;
      {
        const startedAtMs = (() => {
          const v = runData.startTime || runData.start_time || runData.started_at;
          if (!v) return null;
          const d = new Date(v);
          return isNaN(d.getTime()) ? null : d.getTime();
        })();

        // Sanity check: startedAtMs must be a plausible recent date (after year 2020).
        // If startedAtMs == 0 (Unix epoch) the Android service had startTime=0 due to a
        // service-restart bug — in that case the anchor heuristic would mistakenly treat
        // rawDuration ≈ currentTimeMillis as "correct" and store a Unix-timestamp-as-duration.
        const MIN_VALID_START_MS = new Date('2020-01-01').getTime(); // 1577836800000
        if (startedAtMs !== null && startedAtMs >= MIN_VALID_START_MS) {
          const actualElapsedMs = Date.now() - startedAtMs;
          // Pick whichever interpretation is closer to the real elapsed time
          const diffAsMs  = Math.abs(rawDuration - actualElapsedMs);
          const diffAsSec = Math.abs(rawDuration * 1000 - actualElapsedMs);
          const treatedAsMs = rawDuration > 1000 && diffAsMs < diffAsSec;
          durationInSeconds = treatedAsMs ? Math.round(rawDuration / 1000) : rawDuration;
          console.log(`[POST /api/runs] Duration normalization (anchor): raw=${rawDuration} → ${durationInSeconds}s (treated as ${treatedAsMs ? 'ms' : 'seconds'}, actualElapsed=${Math.round(actualElapsedMs / 1000)}s)`);
        } else {
          // Fallback: the old heuristic (handles most runs > ~86 s)
          const treatedAsMs = rawDuration > 86400;
          durationInSeconds = treatedAsMs ? Math.round(rawDuration / 1000) : rawDuration;
          console.log(`[POST /api/runs] Duration normalization (fallback): raw=${rawDuration} → ${durationInSeconds}s (was ${treatedAsMs ? 'ms' : 'seconds'})`);
        }

        // Final sanity cap: no legitimate run can last more than 24 hours (86400 s).
        // If durationInSeconds is still impossibly large after normalization, the Android client
        // sent a corrupted value (e.g. startTime=0 caused duration ≈ Unix-timestamp-in-ms).
        // In that case, clamp to 0 so the run is saved with an obviously-wrong-but-fixable
        // zero duration rather than a 496-hour value that looks like a valid long number.
        if (durationInSeconds > 86400) {
          console.error(`[POST /api/runs] Duration sanity cap triggered: ${durationInSeconds}s > 86400s — clamping to 0 (raw=${rawDuration}, startedAtMs=${startedAtMs})`);
          durationInSeconds = 0;
        }
      }

      // Detect if distance was sent in METERS instead of km.
      // When the run is started on a Garmin watch (or some Android configurations) the app
      // may send distance as raw GPS meters.  This produces an implied average speed that is
      // physically impossible for a runner — we use that as the detector.
      // Max realistic running speed ≈ 10 m/s (world-record sprint); cap detection at 15 m/s.
      if (distance > 0 && durationInSeconds > 0) {
        const impliedSpeedMs = (distance * 1000) / durationInSeconds; // km → m, then m/s
        if (impliedSpeedMs > 15) {
          const distanceKm = distance / 1000;
          console.log(`[POST /api/runs] Distance detected as METERS (implied speed ${impliedSpeedMs.toFixed(1)} m/s > 15 m/s) — converting ${distance}m → ${distanceKm}km`);
          distance = distanceKm;
        }
      }
      
      // Calculate TSS if not provided (needs duration in seconds)
      let tss = runData.tss || 0;
      if (tss === 0 && durationInSeconds) {
        tss = calculateTSS(
          durationInSeconds,
          runData.avgHeartRate,
          runData.maxHeartRate,
          60, // Default resting HR (could get from user profile)
          runData.difficulty
        );
      }
      
      // Calculate totalSteps from cadence if available
      // Simple formula: steps = avg_cadence (steps/min) × duration (minutes)
      let totalSteps = runData.totalSteps || 0;
      if ((totalSteps === 0 || !totalSteps) && runData.cadence && durationInSeconds > 0) {
        const durationMinutes = durationInSeconds / 60;
        totalSteps = Math.round(runData.cadence * durationMinutes);
        console.log(`[POST /api/runs] Calculated totalSteps: ${runData.cadence} spm × ${durationMinutes.toFixed(1)} min = ${totalSteps} steps`);
      }

      // Helper to safely parse dates - handles both ISO strings and Unix timestamps
      const parseDate = (val: any): Date | undefined => {
        if (!val) return undefined;
        if (val instanceof Date) return val;
        // If it's a string, try to parse it
        if (typeof val === 'string') return new Date(val);
        // If it's a number, treat as milliseconds if < year 3000, else seconds
        if (typeof val === 'number') {
          return val > 1e10 ? new Date(val) : new Date(val * 1000);
        }
        return undefined;
      };

      // Now that a zero-distance run is savable, make sure it doesn't fabricate a pace.
      // Android sends avgPace "0:00" when it has no distance to derive one from. Stored
      // as-is that string LOOKS like a real pace to every aggregate that parses "M:SS"
      // (my-data-service's period/trend averages, the user_stats cache) and drags the
      // user's average pace toward zero. Those aggregates already skip NULL, so store
      // NULL whenever there's no genuine pace to record.
      const normalizedAvgPace = (() => {
        const raw = runData.avgPace;
        if (typeof raw !== "string") return raw ?? null;
        const m = raw.match(/^(\d+):(\d{1,2})$/);
        if (!m) return null;
        const secs = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
        return secs > 0 && distance > 0 ? raw : null;
      })();

      // Convert timestamp fields from numbers to Date objects for database compatibility
      const processedRunData = {
        ...runData,
        sessionType,
        distance, // Use the validated/converted distance
        avgPace: normalizedAvgPace,
        duration: durationInSeconds,
        totalSteps, // Use calculated or provided value
        completedAt: parseDate(runData.completedAt),
        startTime: parseDate(runData.startTime || runData.start_time),
        endTime: parseDate(runData.endTime || runData.end_time),
        // aiCoachingNotes.time is elapsed ms since run start (not a calendar date).
        // Do NOT run it through parseDate() — that would multiply it by 1000 treating
        // it as seconds-since-epoch and corrupt the value.  Pass it through unchanged.
        aiCoachingNotes: runData.aiCoachingNotes?.map((note: any) => ({
          ...note,
          time: typeof note.time === 'number' ? note.time : 0,
        })),
        // Convert strugglePoints timestamps if present
        strugglePoints: runData.strugglePoints?.map((sp: any) => ({
          ...sp,
          timestamp: parseDate(sp.timestamp),
        })),
      };

      // FK SAFETY: Validate routeId before it reaches the INSERT.
      // If the client sends a routeId that no longer exists in the routes table
      // (e.g. route was deleted, stale cache, different environment), the DB would
      // reject the entire run with a foreign-key violation.  Null it out gracefully.
      if (processedRunData.routeId) {
        const routeExists = await storage.getRoute(processedRunData.routeId);
        if (!routeExists) {
          console.warn(`[POST /api/runs] routeId '${processedRunData.routeId}' not found in routes table — clearing to null to avoid FK violation`);
          processedRunData.routeId = null;
        }
      }

      // Explicitly extract fields that have naming mismatches or type ambiguities.
      // These can be lost when Drizzle maps a Record<string,any> spread through the
      // InsertRun type boundary — explicit extraction guarantees they reach the INSERT.
      const targetDistance    = typeof runData.targetDistance    === 'number'  ? runData.targetDistance    : null;
      const targetTime        = typeof runData.targetTime        === 'number'  ? runData.targetTime        : null;
      const wasTargetAchieved = typeof runData.wasTargetAchieved === 'boolean' ? runData.wasTargetAchieved : null;

      // GROUP RUN LINK — explicitly extract so it is guaranteed to reach the INSERT even if
      // Drizzle silently drops unknown keys from the spread.  This is the only reliable way
      // to tie an individual run record to its parent group run in the database.
      const groupRunId = typeof runData.groupRunId === 'string' && runData.groupRunId.length > 0
        ? runData.groupRunId
        : null;
      if (groupRunId) {
        console.log(`[POST /api/runs] Group run link — groupRunId: ${groupRunId}`);
      }

      // NAMING MISMATCH FIX: Android sends maxInclinePercent/maxDeclinePercent but the
      // DB schema columns are named steepestIncline/steepestDecline.  The spread passes
      // the Android names, which Drizzle silently ignores.  Map explicitly here.
      const steepestIncline = typeof runData.maxInclinePercent === 'number'
        ? runData.maxInclinePercent
        : (typeof runData.steepestIncline === 'number' ? runData.steepestIncline : null);
      const steepestDecline = typeof runData.maxDeclinePercent === 'number'
        ? runData.maxDeclinePercent
        : (typeof runData.steepestDecline === 'number' ? runData.steepestDecline : null);

      // MISSING COLUMN FIX: Android sends startTime (epoch ms) but the runs table has
      // no startTime column.  Store it as startedAt (we add this column in the migration).
      // Support both startTime (Android) and start_time (iOS)
      const startedAt = parseDate(runData.startTime || runData.start_time) ?? null;

      console.log(`[POST /api/runs] Distance handling — received distance: ${distance}km${runData.distance_meters ? ` (from ${runData.distance_meters}m)` : ''}`);
      console.log(`[POST /api/runs] Target fields — targetDistance: ${targetDistance} km, targetTime: ${targetTime} ms, wasTargetAchieved: ${wasTargetAchieved}`);
      console.log(`[POST /api/runs] Elevation fields — steepestIncline: ${steepestIncline}%, steepestDecline: ${steepestDecline}%`);
      console.log(`[POST /api/runs] Date fields — startedAt: ${processedRunData.startTime}, completedAt: ${processedRunData.completedAt}`);

      // A companion-created record can arrive moments before the Android upload.
      // Merge every missing scalar and series field from that richer upload into
      // the surviving watch record instead of leaving a partial Neon row.
      const mergeMissingRunSummary = (existing: any, incoming: any, target: Record<string, any>) => {
        const fields = [
          "aiCoachEnabled", "startLat", "startLng", "calories", "minHeartRate",
          "terrainType", "maxSpeed", "avgSpeed", "movingTime", "elapsedTime",
          "maxCadence", "minCadence", "avgStrideLength", "minElevation", "maxElevation",
          "steepestIncline", "steepestDecline", "totalSteps", "activeCalories",
          "restingCalories", "estSweatLoss", "hasGarminData", "garminDeviceName",
          "avgGroundContactTime", "minGroundContactTime", "maxGroundContactTime",
          "avgGroundContactBalance", "avgVerticalOscillation", "maxVerticalOscillation",
          "avgVerticalRatio", "minStrideLength", "maxStrideLength",
          "aerobicTrainingEffect", "anaerobicTrainingEffect", "trainingEffectLabel",
          "recoveryTimeMinutes", "vo2MaxEstimate", "avgRunningPower", "maxRunningPower",
          "avgRespirationRate", "avgAmbientPressure", "avgBearing", "avgHeartRateZone",
          "timeInZone1", "timeInZone2", "timeInZone3", "timeInZone4", "timeInZone5",
          "minPace", "maxPace", "avgGpsAccuracy", "worstGpsAccuracy", "gpsFilterStats",
          "startedAt"
        ];
        for (const field of fields) {
          if (incoming[field] != null && existing[field] == null) target[field] = incoming[field];
        }
        // The phone knows it took part; a watch-only classification inferred for the
        // companion-created record is superseded by the phone's phone+watch value.
        const inSource = incoming.recordingSource;
        if (typeof inSource === "string" && RECORDING_SOURCES.has(inSource) &&
            (existing.recordingSource == null || (inSource.startsWith("phone_") && !String(existing.recordingSource).startsWith("phone")))) {
          target.recordingSource = inSource;
        }
        const seriesFields = [
          "groundContactTimeData", "groundContactBalanceData", "verticalOscillationData",
          "verticalRatioData", "strideLengthData", "runningPowerData", "respirationRateData",
          "bearingData", "stepsData"
        ];
        for (const field of seriesFields) {
          if (Array.isArray(incoming[field]) && incoming[field].length > 0 &&
              (!Array.isArray(existing[field]) || existing[field].length === 0)) {
            target[field] = incoming[field];
          }
        }
      };

      // The watch's run is the master: the phone only fills in what the watch doesn't have
      // (coaching notes, plan link, weather...), never its time, distance or pace.
      const mergePhoneUploadIntoWatchRun = async (garminDup: any) => {
        console.log(`[POST /api/runs] Case 2 — phone upload matches watch run ${garminDup.id} — merging phone data in`);

        const c2Merge: Record<string, any> = {};

        // heartRateData: phone's watchHrSeries is a flat number[] at 1-sample/sec — far
        // richer than either the garmin_companion session/end stub ({time,value} kmSplit
        // objects) OR the upload-batch's per-GPS-point {time,value} series.
        // Upgrade whenever the existing data is absent OR is still an object array.
        // Only preserve if the existing is already a flat number[] (from a previous phone sync).
        const c2ExistingHR = (garminDup as any).heartRateData;
        const c2IncomingHRIsFlat = Array.isArray(runData.heartRateData) && (runData.heartRateData as any[]).length > 0 &&
          typeof (runData.heartRateData as any[])[0] !== 'object';
        const c2ExistingHRIsFlatArray = Array.isArray(c2ExistingHR) && (c2ExistingHR as any[]).length > 0 &&
          typeof c2ExistingHR[0] !== 'object';
        if (c2IncomingHRIsFlat && !c2ExistingHRIsFlatArray) {
          c2Merge.heartRateData = runData.heartRateData;
          console.log(`[POST /api/runs] Case 2: upgrading heartRateData to phone flat watchHrSeries (${(runData.heartRateData as any[]).length} samples)`);
        }

        // GPS track: phone has full array with embedded HR/cadence per point
        const c2ExistingGps = (garminDup as any).gpsTrack;
        if (runData.gpsTrack != null && (!Array.isArray(c2ExistingGps) && Array.isArray(runData.gpsTrack))) {
          c2Merge.gpsTrack = runData.gpsTrack;
        }

        // Coaching notes, struggle points, km splits (computed by phone only)
        const c2IncomingNotes = runData.aiCoachingNotes;
        if (Array.isArray(c2IncomingNotes) && c2IncomingNotes.length > 0 &&
            (!(garminDup as any).aiCoachingNotes || (garminDup as any).aiCoachingNotes?.length === 0)) {
          c2Merge.aiCoachingNotes = c2IncomingNotes;
        }
        if (runData.strugglePoints != null && (garminDup as any).strugglePoints == null) {
          c2Merge.strugglePoints = runData.strugglePoints;
        }
        if (runData.kmSplits != null && (garminDup as any).kmSplits == null) {
          c2Merge.kmSplits = runData.kmSplits;
        }

        // Cadence / altitude time-series
        // paceData: phone's watchPaceSeries is a flat number[] at 1-sample/sec, but it is a
        // heavily SMOOTHED series — Garmin's BT frames report a rolling-average pace that looks
        // almost flat (all values clustered around avg pace with < 5 sec/km variation).
        //
        // The watch's offline upload-batch produces a per-second {time,value} object array
        // with real pace variation (20–80 sec/km range across the run) that is far superior
        // for chart rendering and pacing analysis.
        //
        // Rule: only upgrade from the minimal kmSplits stub (≤ 5 entries, one per km) to the
        // phone's flat series.  If the existing paceData already has ≥ 20 entries it has
        // been populated by the offline batch — NEVER overwrite it with the smoothed BT data.
        const c2ExistingPace = (garminDup as any).paceData;
        const c2IncomingPaceIsFlat = Array.isArray(runData.paceData) && (runData.paceData as any[]).length > 0 &&
          typeof (runData.paceData as any[])[0] !== 'object';
        const c2ExistingPaceIsFlatArray = Array.isArray(c2ExistingPace) && c2ExistingPace.length > 0 &&
          typeof c2ExistingPace[0] !== 'object';
        // Rich = offline batch already stored per-second data (>= 20 entries, object format)
        const c2ExistingPaceIsRich = Array.isArray(c2ExistingPace) && c2ExistingPace.length >= 20;
        if (c2IncomingPaceIsFlat && !c2ExistingPaceIsFlatArray && !c2ExistingPaceIsRich) {
          c2Merge.paceData = runData.paceData;
          console.log(`[POST /api/runs] Case 2: upgrading paceData to phone flat watchPaceSeries (${(runData.paceData as any[]).length} samples)`);
        } else if (c2ExistingPaceIsRich) {
          console.log(`[POST /api/runs] Case 2: preserved rich offline-batch paceData (${(c2ExistingPace as any[]).length} entries) — phone BT series skipped`);
        }

        // cadenceData: same logic — upgrade from object array to flat number[]
        const c2ExistingCad = (garminDup as any).cadenceData;
        const c2IncomingCadIsFlat = Array.isArray(runData.cadenceData) && (runData.cadenceData as any[]).length > 0 &&
          typeof (runData.cadenceData as any[])[0] !== 'object';
        const c2ExistingCadIsFlatArray = Array.isArray(c2ExistingCad) && c2ExistingCad.length > 0 &&
          typeof c2ExistingCad[0] !== 'object';
        if (c2IncomingCadIsFlat && !c2ExistingCadIsFlatArray) c2Merge.cadenceData = runData.cadenceData;

        const c2AltArr = Array.isArray(runData.altitudeData) && (runData.altitudeData as any[]).length > 0;
        const c2ExistingAlt = (garminDup as any).altitudeData;
        // For altitude we PRESERVE the upload-batch's GPS-based {time,value} series —
        // it is more accurate than the phone's barometric watchAltSeries (which is a
        // raw flat float[]).  Only overwrite if existing is the OLD {km,value} kmSplits
        // stub (which has only 1 value per km and can't be deserialized by Android).
        // We identify the old format by the presence of a 'km' key on the first element.
        const c2ExistingAltIsKmFormat = Array.isArray(c2ExistingAlt) &&
          c2ExistingAlt.length > 0 && typeof c2ExistingAlt[0] === 'object' && 'km' in c2ExistingAlt[0];
        if (c2AltArr && (!c2ExistingAlt || c2ExistingAltIsKmFormat)) {
          c2Merge.altitudeData = runData.altitudeData;
          console.log(`[POST /api/runs] Case 2: upgrading altitudeData from ${c2ExistingAltIsKmFormat ? '{km,value} kmSplits stub' : 'null'} to phone series`);
        } else if (c2ExistingAlt && !c2ExistingAltIsKmFormat) {
          console.log(`[POST /api/runs] Case 2: preserved existing GPS altitude data (${c2ExistingAlt.length} pts) — phone barometric series skipped`);
        }

        // Weather data — phone captures weather at run start; watch record never has it
        if (runData.weatherData != null && (garminDup as any).weatherData == null) {
          c2Merge.weatherData = runData.weatherData;
          console.log(`[POST /api/runs] Case 2: merging weatherData from phone upload`);
        }

        // Target / achievement
        if (targetDistance != null && (garminDup as any).targetDistance == null) c2Merge.targetDistance = targetDistance;
        if (targetTime    != null && (garminDup as any).targetTime    == null) c2Merge.targetTime    = targetTime;
        if (wasTargetAchieved != null && (garminDup as any).wasTargetAchieved == null) c2Merge.wasTargetAchieved = wasTargetAchieved;

        // See the matching block in Case 0 for why these three are here.
        {
          const inSteps = runData.totalSteps ?? runData.total_steps;
          const inCals  = runData.calories;
          const inAi    = runData.aiCoachEnabled ?? runData.ai_coach_enabled;
          if (typeof inSteps === 'number' && inSteps > 0 && (garminDup as any).totalSteps == null) c2Merge.totalSteps = inSteps;
          if (typeof inCals  === 'number' && inCals  > 0 && (garminDup as any).calories   == null) c2Merge.calories   = inCals;
          if (typeof inAi    === 'boolean'                && (garminDup as any).aiCoachEnabled == null) c2Merge.aiCoachEnabled = inAi;
        }

        // Training plan linking — the garmin_companion run has no knowledge of the
        // coaching plan; only the phone knows which workout was being executed.
        // Transfer all plan context so the run is properly linked and the workout
        // can be marked complete (both server-side and in RunSummaryViewModel).
        if (runData.linkedWorkoutId   && !(garminDup as any).linkedWorkoutId)   c2Merge.linkedWorkoutId   = runData.linkedWorkoutId;
        if (planSessionChoice && !(garminDup as any).planSessionChoice)        c2Merge.planSessionChoice = planSessionChoice;
        if (runData.linkedPlanId      && !(garminDup as any).linkedPlanId)      c2Merge.linkedPlanId      = runData.linkedPlanId;
        if (runData.workoutType       && !(garminDup as any).workoutType)       c2Merge.workoutType       = runData.workoutType;
        if (runData.workoutIntensity  && !(garminDup as any).workoutIntensity)  c2Merge.workoutIntensity  = runData.workoutIntensity;
        if (runData.workoutDescription && !(garminDup as any).workoutDescription) c2Merge.workoutDescription = runData.workoutDescription;
        if (runData.planProgressWeek  && !(garminDup as any).planProgressWeek)  c2Merge.planProgressWeek  = runData.planProgressWeek;
        if (runData.planProgressWeeks && !(garminDup as any).planProgressWeeks) c2Merge.planProgressWeeks = runData.planProgressWeeks;
        // Group run link — Garmin-created run won't have this; phone knows it
        if (groupRunId && !(garminDup as any).groupRunId) {
          c2Merge.groupRunId = groupRunId;
          console.log(`[POST /api/runs] Case 2: merging groupRunId=${groupRunId} into run ${garminDup.id}`);
        }
        mergeMissingRunSummary(garminDup as any, {
          ...runData,
          startedAt,
          steepestIncline,
          steepestDecline,
        }, c2Merge);

        if (Array.isArray(runData.sessionPhases) && !(garminDup as any).sessionPhases) c2Merge.sessionPhases = runData.sessionPhases;
        phoneWinsOverWatchDefaults(garminDup as any, runData, c2Merge);
        if (Object.keys(c2Merge).length > 0) {
          { const nm = upgradedSessionName((garminDup as any).name, (garminDup as any).sessionType, c2Merge.workoutType ?? (garminDup as any).workoutType); if (nm && nm !== (garminDup as any).name) c2Merge.name = nm; }
          await db.update(runs).set(c2Merge).where(eq(runs.id, garminDup.id));
          console.log(`[POST /api/runs] Case 2 merge applied to run ${garminDup.id}:`, Object.keys(c2Merge).join(', '));
        }

        // Kick off profile refresh with the enriched data
        refreshRunnerProfile(userId).catch((err: any) =>
          console.error('[POST /api/runs] Case 2 merge: runner profile refresh failed:', err)
        );

        // Auto-complete the linked workout now that the plan context has been merged in
        autoCompleteLinkedWorkout(garminDup.id).catch((err: any) =>
          console.error('[POST /api/runs] Case 2: workout auto-complete failed (non-fatal):', err)
        );

        // If this match came from the fuzzy-distance fallback (not already ID-linked),
        // record the link now so any future lookup for this session is deterministic.
        // Awaited — a fast-following /session/end request reads this same row to decide
        // whether a run is already linked; if this write weren't committed yet, that read
        // would see stale pre-link state and could create a duplicate run.
        if (companionSessionId) {
          try {
            await db.update(garminCompanionSessions)
              .set({ runId: garminDup.id })
              .where(and(
                eq(garminCompanionSessions.sessionId, companionSessionId),
                eq(garminCompanionSessions.userId, userId),
              ));
          } catch (err) {
            console.error('[POST /api/runs] Case 2: Failed to link companion session:', err);
          }
        }

        if (groupRunId) await linkRunToGroupRun(groupRunId, userId, garminDup.id);
        // The watch-created row skipped createRun's derived fields and the route-memory update.
        afterWatchRunSaved(garminDup.id);

        const [updated2] = await db.select().from(runs).where(eq(runs.id, garminDup.id)).limit(1);
        return res.status(200).json(transformRunForAndroid(updated2 ?? garminDup));
      };

      // ── Deduplication guard ──────────────────────────────────────────────────
      // Three cases to catch, checked in order of specificity:
      //
      // 0. Exact external_id match — highest fidelity.  Garmin companion sends the
      //    same external_id (Garmin activity ID) for every upload of the same run.
      //    Checking this FIRST catches race-condition duplicates (two requests that
      //    arrive within ms of each other) as long as the first has already committed.
      //    The DB unique constraint (idx_runs_user_external_id_unique) is the final
      //    safety net for requests that truly race past this point simultaneously.
      //
      // 1. Rapid retries (Android exponential-backoff / SyncWorker): same user +
      //    same distance created within the last 30 seconds.
      //
      // 2. Watch-battery-died fallback: the phone now always uploads after a
      //    watch-initiated run (even when the watch was disconnected at stop) so
      //    that a run is never lost when the watch dies mid-run.  On the rare
      //    occasion the watch DID successfully call session/end before disconnecting
      //    (normal out-of-range scenario), the server deduplicates here: look for
      //    an existing Garmin-companion run for this user with a similar distance
      //    (±10 %) created within the last 3 hours.
      const distanceRounded  = Math.round(distance * 100) / 100; // round to 10m
      // Support both camelCase (Android) and snake_case (iOS/legacy) field names
      const externalId     = runData.externalId     || runData.external_id     || null;
      const externalSource = runData.externalSource || runData.external_source || null;
      try {
        // Case 0 — exact external_id match (race-condition safe with DB constraint)
        if (externalId) {
          const [existingByExternalId] = await db.select()
            .from(runs)
            .where(and(
              eq(runs.userId, userId),
              eq(runs.externalId, externalId),
            ))
            .limit(1);
          if (existingByExternalId) {
            console.log(`[POST /api/runs] External-ID duplicate detected (${externalId}) — checking for richer data to merge into existing run ${existingByExternalId.id}`);

            // MERGE STRATEGY: The watch creates the run record first (minimal data), then
            // the phone uploads the same run with coaching notes, GPS track, HR data, etc.
            // Rather than silently discarding the richer upload, merge any non-null fields
            // that the existing record is missing into the surviving record.
            const mergeFields: Record<string, any> = {};

            // The phone upload carries the user-selected activity. Preserve it on
            // Garmin-first records so post-run analysis uses walk/run correctly.
            if ((existingByExternalId as any).sessionType !== sessionType) {
              mergeFields.sessionType = sessionType;
            }

            // Coaching notes — the most important: the watch never has these
            const incomingNotes = runData.aiCoachingNotes;
            if (
              incomingNotes != null &&
              Array.isArray(incomingNotes) &&
              incomingNotes.length > 0 &&
              (!(existingByExternalId as any).aiCoachingNotes ||
               (existingByExternalId as any).aiCoachingNotes?.length === 0)
            ) {
              mergeFields.aiCoachingNotes = incomingNotes;
              console.log(`[POST /api/runs] Merging ${incomingNotes.length} coaching note(s) into run ${existingByExternalId.id}`);
            }

            // GPS track — phone has full array track; Garmin cloud stores { samples: [...] }
            // Prefer the phone's array format (direct routePoints with embedded HR/cadence)
            // over the Garmin cloud object format, which loses HR embedding on read.
            const existingGps = (existingByExternalId as any).gpsTrack;
            const incomingGpsIsArray = Array.isArray(runData.gpsTrack);
            const existingGpsIsArray = Array.isArray(existingGps);
            if (runData.gpsTrack != null && (existingGps == null || (!existingGpsIsArray && incomingGpsIsArray))) {
              mergeFields.gpsTrack = runData.gpsTrack;
            }

            // Heart-rate time-series — prefer phone's flat number[] over Garmin cloud's
            // { min, max, avg, samples: [{timestamp, hr}] } object format.
            // The Garmin cloud format is non-null even with zero samples, so the old
            // "if existing is null" guard silently discarded the phone's real watchHrSeries.
            const existingHR = (existingByExternalId as any).heartRateData;
            const incomingHRIsArray = Array.isArray(runData.heartRateData) && (runData.heartRateData as any[]).length > 0;
            const existingHRIsArray = Array.isArray(existingHR) && (existingHR as any[]).length > 0;
            if (incomingHRIsArray && !existingHRIsArray) {
              // Phone has a real per-sample array; existing has null or a Garmin cloud object
              mergeFields.heartRateData = runData.heartRateData;
              console.log(`[POST /api/runs] Upgrading heartRateData to phone watchHrSeries (${(runData.heartRateData as any[]).length} samples)`);
            } else if (runData.heartRateData != null && existingHR == null) {
              mergeFields.heartRateData = runData.heartRateData;
            }
            if (runData.paceData != null && (existingByExternalId as any).paceData == null) {
              mergeFields.paceData = runData.paceData;
            }

            // Struggle points and km splits (computed by the phone, never by the watch)
            if (runData.strugglePoints != null && (existingByExternalId as any).strugglePoints == null) {
              mergeFields.strugglePoints = runData.strugglePoints;
            }
            if (runData.kmSplits != null && (existingByExternalId as any).kmSplits == null) {
              mergeFields.kmSplits = runData.kmSplits;
            }

            // Altitude time-series — only replace the old {km,value} kmSplits stub (which
            // Android can't deserialize as List<Float>).  Preserve {time,value} GPS altitude
            // that upload-batch built — it is more accurate than the phone's barometric watchAltSeries.
            if (Array.isArray(runData.altitudeData) && (runData.altitudeData as any[]).length > 0) {
              const existingAlt = (existingByExternalId as any).altitudeData;
              const existingAltIsKmFormat = Array.isArray(existingAlt) &&
                existingAlt.length > 0 && typeof existingAlt[0] === 'object' && 'km' in existingAlt[0];
              if (!existingAlt || existingAltIsKmFormat) {
                mergeFields.altitudeData = runData.altitudeData;
              }
            }
            // Cadence time-series
            if (Array.isArray(runData.cadenceData) && (runData.cadenceData as any[]).length > 0 &&
                !(existingByExternalId as any).cadenceData) {
              mergeFields.cadenceData = runData.cadenceData;
            }

            // Weather data
            if (runData.weatherData != null && (existingByExternalId as any).weatherData == null) {
              mergeFields.weatherData = runData.weatherData;
            }

            // Target fields — phone knows the target, watch may not
            if (targetDistance != null && (existingByExternalId as any).targetDistance == null) {
              mergeFields.targetDistance = targetDistance;
            }
            if (targetTime != null && (existingByExternalId as any).targetTime == null) {
              mergeFields.targetTime = targetTime;
            }
            if (wasTargetAchieved != null && (existingByExternalId as any).wasTargetAchieved == null) {
              mergeFields.wasTargetAchieved = wasTargetAchieved;
            }
            // Phone-only summary fields. The watch's session/end insert never writes these —
            // it has no notion of the phone's AI-coach setting, and its own step/calorie
            // figures are frequently absent — so when a phone upload merges into a
            // watch-created run they were silently dropped and the run showed no calories and
            // no steps at all. Confirmed on a real 2026-09-14 session: the phone-owned run had
            // calories 263 / steps 2945 / aiCoachEnabled true, while the watch-created run from
            // the same morning had all three NULL. Same "only fill a genuine gap" rule as the
            // target fields directly above.
            {
              const inSteps = runData.totalSteps ?? runData.total_steps;
              const inCals  = runData.calories;
              const inAi    = runData.aiCoachEnabled ?? runData.ai_coach_enabled;
              if (typeof inSteps === 'number' && inSteps > 0 && (existingByExternalId as any).totalSteps == null) {
                mergeFields.totalSteps = inSteps;
              }
              if (typeof inCals === 'number' && inCals > 0 && (existingByExternalId as any).calories == null) {
                mergeFields.calories = inCals;
              }
              if (typeof inAi === 'boolean' && (existingByExternalId as any).aiCoachEnabled == null) {
                mergeFields.aiCoachEnabled = inAi;
              }
            }

            // Workout/plan linking — phone sends linkedWorkoutId and linkedPlanId when starting
            // from a coaching plan session; the Garmin run record won't have these.
            if (runData.linkedWorkoutId && !(existingByExternalId as any).linkedWorkoutId) {
              mergeFields.linkedWorkoutId = runData.linkedWorkoutId;
              console.log(`[POST /api/runs] Case 0: merging linkedWorkoutId=${runData.linkedWorkoutId} into run ${existingByExternalId.id}`);
            }
            if (runData.linkedPlanId && !(existingByExternalId as any).linkedPlanId) {
              mergeFields.linkedPlanId = runData.linkedPlanId;
            }
            if (planSessionChoice && !(existingByExternalId as any).planSessionChoice) {
              mergeFields.planSessionChoice = planSessionChoice;
            }
            // Group run link — always merge if incoming has it and existing doesn't.
            // Critical: without this, a watch-run duplicate merge would lose the group run association.
            if (groupRunId && !(existingByExternalId as any).groupRunId) {
              mergeFields.groupRunId = groupRunId;
              console.log(`[POST /api/runs] Case 0: merging groupRunId=${groupRunId} into run ${existingByExternalId.id}`);
            }
            mergeMissingRunSummary(existingByExternalId as any, {
              ...runData,
              startedAt,
              steepestIncline,
              steepestDecline,
            }, mergeFields);

            if (groupRunId) await linkRunToGroupRun(groupRunId, userId, existingByExternalId.id);

            if (Array.isArray(runData.sessionPhases) && !(existingByExternalId as any).sessionPhases) mergeFields.sessionPhases = runData.sessionPhases;
            phoneWinsOverWatchDefaults(existingByExternalId as any, runData, mergeFields);
            { const nm = upgradedSessionName((existingByExternalId as any).name, (existingByExternalId as any).sessionType, mergeFields.workoutType ?? (existingByExternalId as any).workoutType); if (nm && nm !== (existingByExternalId as any).name) mergeFields.name = nm; }
            if (Object.keys(mergeFields).length > 0) {
              console.log(`[POST /api/runs] Merging ${Object.keys(mergeFields).join(', ')} into run ${existingByExternalId.id}`);
              const [merged] = await db.update(runs)
                .set(mergeFields)
                .where(eq(runs.id, existingByExternalId.id))
                .returning();
              afterWatchRunSaved(existingByExternalId.id); // time in zones, derived fields, route memory
              // Refresh the runner profile now that we've merged richer data (coaching notes etc.)
              refreshRunnerProfile(userId).catch(err =>
                console.error('[POST /api/runs] Case 0 merge: runner profile refresh failed:', err)
              );
              autoCompleteLinkedWorkout(existingByExternalId.id).catch(err =>
                console.error('[POST /api/runs] Case 0: workout auto-complete failed (non-fatal):', err)
              );
              return res.status(200).json(transformRunForAndroid(merged));
            }

            // No new data to merge — still refresh the profile so "Last reviewed" timestamp
            // always advances after any run-related upload, matching user expectations.
            refreshRunnerProfile(userId).catch(err =>
              console.error('[POST /api/runs] Case 0 no-merge: runner profile refresh failed:', err)
            );
            autoCompleteLinkedWorkout(existingByExternalId.id).catch(err =>
              console.error('[POST /api/runs] Case 0 no-merge: workout auto-complete failed (non-fatal):', err)
            );
            return res.status(200).json(transformRunForAndroid(existingByExternalId));
          }
        }

        // Case 1 — rapid retry window (30 s)
        const thirtySecondsAgo = new Date(Date.now() - 30_000);
        const recentCandidates = await db.select()
          .from(runs)
          .where(and(
            eq(runs.userId, userId),
            gte(runs.createdAt, thirtySecondsAgo),
          ))
          .limit(5);
        const rapidDup = recentCandidates.find(r =>
          Math.abs((r as any).distance - distanceRounded) < 0.05
        );
        if (rapidDup) {
          console.log(`[POST /api/runs] Case 1 — rapid-retry duplicate detected (run ${rapidDup.id}) — merging phone data`);

          // Merge phone's richer data into the existing record (same strategy as Case 0/2).
          // Previously this returned immediately, silently discarding coaching notes,
          // weatherData, linkedWorkoutId, and GPS track from the phone's upload.
          const c1Merge: Record<string, any> = {};

          if ((rapidDup as any).sessionType !== sessionType) {
            c1Merge.sessionType = sessionType;
          }

          // Coaching notes
          const c1IncomingNotes = runData.aiCoachingNotes;
          if (Array.isArray(c1IncomingNotes) && c1IncomingNotes.length > 0 &&
              (!(rapidDup as any).aiCoachingNotes || (rapidDup as any).aiCoachingNotes?.length === 0)) {
            c1Merge.aiCoachingNotes = c1IncomingNotes;
          }
          // Weather data
          if (runData.weatherData != null && (rapidDup as any).weatherData == null) {
            c1Merge.weatherData = runData.weatherData;
          }
          // Workout/plan linking
          if (runData.linkedWorkoutId && !(rapidDup as any).linkedWorkoutId) {
            c1Merge.linkedWorkoutId = runData.linkedWorkoutId;
          }
          if (runData.linkedPlanId && !(rapidDup as any).linkedPlanId) {
            c1Merge.linkedPlanId = runData.linkedPlanId;
          }
          if (planSessionChoice && !(rapidDup as any).planSessionChoice) {
            c1Merge.planSessionChoice = planSessionChoice;
          }
          if (runData.workoutType && !(rapidDup as any).workoutType)             c1Merge.workoutType = runData.workoutType;
          if (runData.workoutIntensity && !(rapidDup as any).workoutIntensity)   c1Merge.workoutIntensity = runData.workoutIntensity;
          if (runData.workoutDescription && !(rapidDup as any).workoutDescription) c1Merge.workoutDescription = runData.workoutDescription;
          if (runData.planProgressWeek && !(rapidDup as any).planProgressWeek)   c1Merge.planProgressWeek = runData.planProgressWeek;
          if (runData.planProgressWeeks && !(rapidDup as any).planProgressWeeks) c1Merge.planProgressWeeks = runData.planProgressWeeks;
          // GPS track — phone's array has timestamps needed for pace coloring
          if (Array.isArray(runData.gpsTrack) && runData.gpsTrack.length > 0 && !Array.isArray((rapidDup as any).gpsTrack)) {
            c1Merge.gpsTrack = runData.gpsTrack;
          }
          // Heart-rate time-series
          const c1IncomingHR = Array.isArray(runData.heartRateData) && (runData.heartRateData as any[]).length > 0;
          const c1ExistingHR = Array.isArray((rapidDup as any).heartRateData) && ((rapidDup as any).heartRateData as any[]).length > 0;
          if (c1IncomingHR && !c1ExistingHR) c1Merge.heartRateData = runData.heartRateData;
          // Pace data
          if (runData.paceData != null && (rapidDup as any).paceData == null) c1Merge.paceData = runData.paceData;
          // Struggle points
          if (runData.strugglePoints != null && (rapidDup as any).strugglePoints == null) c1Merge.strugglePoints = runData.strugglePoints;
          // Group run link
          if (groupRunId && !(rapidDup as any).groupRunId) {
            c1Merge.groupRunId = groupRunId;
            console.log(`[POST /api/runs] Case 1: merging groupRunId=${groupRunId} into run ${rapidDup.id}`);
          }
          if (groupRunId) await linkRunToGroupRun(groupRunId, userId, rapidDup.id);

          if (Array.isArray(runData.sessionPhases) && !(rapidDup as any).sessionPhases) c1Merge.sessionPhases = runData.sessionPhases;
          phoneWinsOverWatchDefaults(rapidDup as any, runData, c1Merge);
          if (Object.keys(c1Merge).length > 0) {
          { const nm = upgradedSessionName((rapidDup as any).name, (rapidDup as any).sessionType, c1Merge.workoutType ?? (rapidDup as any).workoutType); if (nm && nm !== (rapidDup as any).name) c1Merge.name = nm; }
            await db.update(runs).set(c1Merge).where(eq(runs.id, rapidDup.id));
            console.log(`[POST /api/runs] Case 1 merge applied to run ${rapidDup.id}:`, Object.keys(c1Merge).join(', '));
            afterWatchRunSaved(rapidDup.id); // time in zones, derived fields, route memory
            const [updated1] = await db.select().from(runs).where(eq(runs.id, rapidDup.id)).limit(1);
            autoCompleteLinkedWorkout(rapidDup.id).catch(err =>
              console.error('[POST /api/runs] Case 1: workout auto-complete failed (non-fatal):', err)
            );
            return res.status(200).json(transformRunForAndroid(updated1 ?? rapidDup));
          }

          return res.status(200).json(transformRunForAndroid(rapidDup));
        }

        // Case 2 — watch companion run (Garmin or Samsung/Wear OS) created in the last 3 hours
        // with similar distance. The watch uploads a standalone session; the phone then
        // uploads its richer copy (with watchHrSeries, full GPS track, coaching notes, etc).
        // Rather than discarding the phone's data, merge it into the watch's record — same
        // logic as Case 0 — then return the now-enriched record.
        //
        // Deterministic link takes priority over fuzzy matching: if this upload carries the
        // companion session ID (cached by the phone at "Prepare for Watch" time), and that
        // session is already linked to a run (e.g. the watch's session/end fired first), use
        // that exact run instead of guessing from distance — which fails whenever one side's
        // track is corrupted/incomplete.
        let garminDup: any = undefined;
        if (companionSessionId) {
          // Scoped by userId on both lookups — sessionId is client-supplied with no
          // server-enforced uniqueness/ownership at /session/start, so an unscoped lookup here
          // could merge a different user's run (GPS track, HR series, coaching notes) into this
          // upload's response.
          const [linkedSession] = await db.select({ runId: garminCompanionSessions.runId })
            .from(garminCompanionSessions)
            .where(and(
              eq(garminCompanionSessions.sessionId, companionSessionId),
              eq(garminCompanionSessions.userId, userId),
            ))
            .limit(1);
          if (linkedSession?.runId) {
            const [linkedRun] = await db.select().from(runs)
              .where(and(eq(runs.id, linkedSession.runId), eq(runs.userId, userId)))
              .limit(1);
            garminDup = linkedRun;
            if (garminDup) {
              console.log(`[POST /api/runs] Case 2 — deterministic session link found run ${garminDup.id}, skipping fuzzy match`);
            }
          }
        }
        if (!garminDup) {
          const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000);
          const garminCandidates = await db.select()
            .from(runs)
            .where(and(
              eq(runs.userId, userId),
              gte(runs.createdAt, threeHoursAgo),
              inArray(runs.externalSource, ['garmin_companion', 'wearos_companion']),
            ))
            .limit(10);
          // 15% tolerance fallback — used when no deterministic session↔run link exists yet
          // (e.g. an older client build that doesn't send the companion session ID, or the
          // watch session hasn't ended/linked yet). Phone GPS and watch GPS commonly disagree
          // by 5–12% due to different satellite acquisition, algorithms, and BLE dropout gaps.
          // ...and it must be the same outing: starts within 15 min. Distance alone merged a
          // phone run done hours after a similar-length watch run into that watch run (found
          // replaying Daniel's 18 Dec session; a second run of the day would vanish the same way).
          const startMs = (r: any): number | null => {
            if (r.startedAt) return new Date(r.startedAt).getTime();
            if (r.completedAt && r.duration) return new Date(r.completedAt).getTime() - Number(r.duration) * 1000;
            return null;
          };
          const phoneStartMs = startedAt ? startedAt.getTime() : null;
          garminDup = garminCandidates.find(r => {
            const rDist = (r as any).distance ?? 0;
            if (!(rDist > 0 && Math.abs(rDist - distanceRounded) / Math.max(rDist, 0.1) < 0.15)) return false;
            const watchStartMs = startMs(r);
            return phoneStartMs == null || watchStartMs == null || Math.abs(watchStartMs - phoneStartMs) <= 15 * 60 * 1000;
          });
        }
        if (garminDup) {
          return await mergePhoneUploadIntoWatchRun(garminDup);
        }
      } catch (dupErr) {
        console.warn('[POST /api/runs] Dedup check failed (non-fatal):', dupErr);
      }

      // Create run with TSS and calculated steps
      console.log(`[POST /api/runs] Creating run for user: ${userId}`);
      // Also extract maxSpeed, totalSteps explicitly (safe names but good habit)
      const maxSpeed    = typeof runData.maxSpeed    === 'number' ? runData.maxSpeed    : null;
      const totalSteps2 = typeof runData.totalSteps  === 'number' ? runData.totalSteps  : (totalSteps || null);

      // Explicit scalar extractions — come through the spread but explicit assignment
      // guarantees they survive the Drizzle type boundary without silent drops.
      const minCadenceVal      = typeof runData.minCadence      === 'number' ? runData.minCadence      : null;
      const avgHRZoneVal       = typeof runData.avgHeartRateZone === 'number' ? runData.avgHeartRateZone : null;
      const timeInZone1Val     = typeof runData.timeInZone1     === 'number' ? runData.timeInZone1     : null;
      const timeInZone2Val     = typeof runData.timeInZone2     === 'number' ? runData.timeInZone2     : null;
      const timeInZone3Val     = typeof runData.timeInZone3     === 'number' ? runData.timeInZone3     : null;
      const timeInZone4Val     = typeof runData.timeInZone4     === 'number' ? runData.timeInZone4     : null;
      const timeInZone5Val     = typeof runData.timeInZone5     === 'number' ? runData.timeInZone5     : null;
      const minPaceVal         = typeof runData.minPace         === 'number' ? runData.minPace         : null;
      const maxPaceVal         = typeof runData.maxPace         === 'number' ? runData.maxPace         : null;
      const avgGpsAccVal       = typeof runData.avgGpsAccuracy  === 'number' ? runData.avgGpsAccuracy  : null;
      const worstGpsAccVal     = typeof runData.worstGpsAccuracy === 'number' ? runData.worstGpsAccuracy : null;
      const minHeartRateVal    = typeof runData.minHeartRate    === 'number' ? runData.minHeartRate    : null;
      const aiCoachEnabledVal  = typeof runData.aiCoachEnabled  === 'boolean' ? runData.aiCoachEnabled : null;

      // Estimate resting calories (BMR-based): ~75 kcal/hr for a 70 kg person.
      // This approximates the calories burned at rest during the run's elapsed time.
      const durationHours = durationInSeconds / 3600;
      const restingCalsVal = durationHours > 0 ? Math.round(75 * durationHours) : null;

      // Estimate sweat loss: moderate ~0.8L/hr; increase by HR zone intensity.
      // Zone 1-2 ≈ 0.6L/hr, Zone 3 ≈ 0.9L/hr, Zone 4-5 ≈ 1.2L/hr.
      const avgHRForSweat = runData.avgHeartRate;
      const sweatRateLitresPerHr = avgHRForSweat
        ? (avgHRForSweat > 160 ? 1.2 : avgHRForSweat > 140 ? 0.9 : 0.6)
        : 0.8;
      const estSweatLossVal = durationHours > 0 ? Math.round(sweatRateLitresPerHr * durationHours * 100) / 100 : null;

      // Explicit time-series array extractions — the spread passes camelCase arrays but
      // Drizzle sometimes strips unknown keys at the type boundary.  Explicit assignment
      // guarantees they reach the INSERT for all platforms (Android + iOS).
      const heartRateDataArr       = Array.isArray(runData.heartRateData)       ? runData.heartRateData       : null;
      const cadenceDataArr         = Array.isArray(runData.cadenceData)         ? runData.cadenceData         : null;
      const altitudeDataArr        = Array.isArray(runData.altitudeData)        ? runData.altitudeData        : null;
      const groundContactTimeArr   = Array.isArray(runData.groundContactTimeData)    ? runData.groundContactTimeData    : null;
      const groundContactBalArr    = Array.isArray(runData.groundContactBalanceData) ? runData.groundContactBalanceData : null;
      const verticalOscArr         = Array.isArray(runData.verticalOscillationData)  ? runData.verticalOscillationData  : null;
      const verticalRatioArr       = Array.isArray(runData.verticalRatioData)        ? runData.verticalRatioData        : null;
      const strideLengthArr        = Array.isArray(runData.strideLengthData)         ? runData.strideLengthData         : null;
      const runningPowerArr        = Array.isArray(runData.runningPowerData)         ? runData.runningPowerData         : null;
      const respirationRateArr     = Array.isArray(runData.respirationRateData)      ? runData.respirationRateData      : null;
      const bearingDataArr         = Array.isArray(runData.bearingData)              ? runData.bearingData              : null;
      const stepsDataArr           = Array.isArray(runData.stepsData)                ? runData.stepsData                : null;

      const run = await storage.createRun({
        ...processedRunData,
        userId,
        tss,
        // Explicit overrides — guaranteed to reach the INSERT statement
        targetDistance,
        targetTime,
        wasTargetAchieved,
        steepestIncline,
        steepestDecline,
        startedAt,
        maxSpeed,
        totalSteps: totalSteps2,
        // Explicitly extracted scalars (survive Drizzle type boundary)
        minCadence:       minCadenceVal,
        avgHeartRateZone: avgHRZoneVal,
        timeInZone1:      timeInZone1Val,
        timeInZone2:      timeInZone2Val,
        timeInZone3:      timeInZone3Val,
        timeInZone4:      timeInZone4Val,
        timeInZone5:      timeInZone5Val,
        minPace:          minPaceVal,
        maxPace:          maxPaceVal,
        avgGpsAccuracy:   avgGpsAccVal,
        worstGpsAccuracy: worstGpsAccVal,
        gpsFilterStats:   (runData.gpsFilterStats && typeof runData.gpsFilterStats === 'object') ? runData.gpsFilterStats : null,
        minHeartRate:     minHeartRateVal,
        aiCoachEnabled:   aiCoachEnabledVal,
        restingCalories:  restingCalsVal,
        estSweatLoss:     estSweatLossVal,
        // Power saver mode telemetry — flag indicating phone's power saver was active during run
        powerSaverModeDetected: typeof runData.powerSaverModeDetected === 'boolean' ? runData.powerSaverModeDetected : false,
        // Group run link — must be explicit to survive the Drizzle type boundary
        groupRunId,
        planSessionChoice,
        // Time-series arrays (graphs)
        heartRateData:            heartRateDataArr,
        cadenceData:              cadenceDataArr,
        altitudeData:             altitudeDataArr,
        groundContactTimeData:    groundContactTimeArr,
        groundContactBalanceData: groundContactBalArr,
        verticalOscillationData:  verticalOscArr,
        verticalRatioData:        verticalRatioArr,
        strideLengthData:         strideLengthArr,
        runningPowerData:         runningPowerArr,
        respirationRateData:      respirationRateArr,
        bearingData:              bearingDataArr,
        stepsData:                stepsDataArr,
      });
      console.log(`[POST /api/runs] Run created successfully with ID: ${run.id}`);
      // Only the watch path filled time in zones; a phone run with a strap saved none (replay, 2026-12-18).
      fillTimeInZones(run.id).catch(e => console.warn(`[POST /api/runs] time in zones failed for ${run.id}:`, e?.message));

      // Link this newly-created run back to its companion session (if any), so a later
      // watch session/end call finds the link deterministically instead of falling back
      // to fuzzy distance matching. Awaited — a fast-following /session/end request reads
      // this same row, and an un-awaited write here could lose that race and cause a
      // duplicate run to be created for the same session.
      if (companionSessionId) {
        try {
          const sessionRunId = await claimCompanionSessionRun(companionSessionId, userId, run.id);
          if (sessionRunId !== run.id) {
            // The watch's session/end saved its run while this one was inserting. The watch's
            // run is the master, so this copy goes once its extras are merged in.
            const [watchRun] = await db.select().from(runs)
              .where(and(eq(runs.id, sessionRunId), eq(runs.userId, userId)))
              .limit(1);
            if (watchRun) {
              console.log(`[POST /api/runs] Watch saved run ${watchRun.id} at the same moment — merging and removing phone copy ${run.id}`);
              const merged = await mergePhoneUploadIntoWatchRun(watchRun);
              await storage.deleteRun(run.id);
              void onRunDeleted(userId);
              return merged;
            }
          }
          console.log(`[POST /api/runs] Linked companion session ${companionSessionId} → run ${run.id}`);
        } catch (err) {
          console.error('[POST /api/runs] Failed to link companion session:', err);
        }
      }

      // ⚡ Update user stats cache asynchronously (don't block response)
      // First standalone Apple Watch run → the one-off watch welcome email.
      void onRunSavedForWatchOnboarding(userId, (run as any).workoutType);
      onRunSaved(userId, run).catch(err =>
        console.error('[UserStatsCache] onRunSaved failed:', err)
      );

      // ── Track AI coaching km usage ─────────────────────────────────────────
      // If AI coaching was active for this run, count its distance toward the
      // user's monthly AI coaching quota. Fire-and-forget; never blocks the save.
      // Track AI coaching km based on whether coaching actually happened (notes were generated),
      // not just whether the flag was set. This correctly handles watch-started runs,
      // runs where the coach was toggled mid-run, and any edge cases where the flag
      // was true but no coaching fired.
      const hasAiCoachingNotes = Array.isArray(run.aiCoachingNotes) && run.aiCoachingNotes.length > 0;
      if (hasAiCoachingNotes && (run.distance ?? 0) > 0) {
        recordUsage(userId, "aiCoachingKm", run.distance ?? 0);
      }

      // Update fitness metrics asynchronously (don't block response)
      if (run.completedAt && tss > 0) {
        const completedAtDate = typeof run.completedAt === 'number'
          ? new Date(run.completedAt)
          : run.completedAt;
        const runDate = completedAtDate.toISOString().split('T')[0];
        updateDailyFitness(userId, runDate, tss).catch(err => {
          console.error("Error updating daily fitness:", err.message || err);
        });
      }
      
      // Match segments asynchronously (don't block response)
      if (run.gpsTrack && Array.isArray(run.gpsTrack)) {
        matchRunToSegments(
          run.id,
          userId,
          run.gpsTrack as any,
          run.avgHeartRate || undefined,
          run.maxHeartRate || undefined,
          run.cadence || undefined
        ).catch(err => {
          console.error("Failed to match segments:", err);
        });
        
        // NEW: Track OSM segments for route intelligence
        (async () => {
          try {
            const osmSegments = await snapTrackToOSMSegments(run.gpsTrack as any);
            await recordSegmentUsage(run.id, userId, osmSegments);
            
            // Analyze route characteristics
            const characteristics = analyzeRouteCharacteristics(run.gpsTrack as any);
            console.log(`Run ${run.id} characteristics:`, characteristics);
            
            // Update run with characteristics (optional)
            await db.execute(sql`
              UPDATE runs 
              SET route_characteristics = ${JSON.stringify(characteristics)}
              WHERE id = ${run.id}
            `);
          } catch (err) {
            console.error("Failed to track OSM segments:", err);
          }
        })();
      }
      
      // Check for achievements asynchronously (don't block response)
      checkAchievementsAfterRun(run.id, userId).catch(err => {
        console.error("Failed to check achievements:", err);
      });

      // ── Server-side planned workout auto-complete ─────────────────────────
      // Mark the linked planned workout as done the moment a run is saved.
      // This is the definitive completion path — it works even if the phone
      // crashes, goes offline, or RunSummaryViewModel never fires.
      autoCompleteLinkedWorkout(run.id).catch(err =>
        console.error("[Run] Server-side workout auto-complete failed (non-fatal):", err)
      );

      // ── Server-side group-run link — same rationale as the workout auto-complete above.
      if (groupRunId) await linkRunToGroupRun(groupRunId, userId, run.id);

      // Reassess training plans asynchronously (don't block response)
      setImmediate(() => {
        (async () => {
          try {
            console.log(`[Run] Triggering plan reassessment for run ${run.id}`);
            await reassessTrainingPlansWithRunData(userId, run.id);
          } catch (err) {
            console.error("[Run] Plan reassessment failed:", err);
          }
        })();
      });

      // Rolling block: check if any active plans need their next block generated
      setImmediate(() => {
        checkAndGeneratePendingBlocks(userId).catch(err =>
          console.error("[Run] Rolling block check failed:", err)
        );
      });

      // Route Memory Engine — update/create known route fingerprint (non-blocking)
      setImmediate(() => {
        (async () => {
          try {
            if (run.startLat && run.startLng) {
              await updateKnownRoutes(userId, {
                id: run.id,
                startLat: run.startLat,
                startLng: run.startLng,
                distance: run.distance,
                duration: run.duration,
                completedAt: run.completedAt ?? new Date(),
                kmSplits: run.kmSplits,
                gpsTrack: run.gpsTrack,
                terrainType: run.terrainType ?? null,
                sessionType: run.sessionType ?? null,
              });
            }
          } catch (err) {
            console.error("[RouteMemory] updateKnownRoutes failed (non-fatal):", err);
          }
        })();
      });

      res.status(201).json(run);
    } catch (error: any) {
      console.error("Create run error:", error);
      res.status(500).json({ error: "Failed to create run" });
    }
  });

  // ─── Route Memory Engine ──────────────────────────────────────────────────────
  // POST /api/runs/recognize-route
  // Called by the Android app when the first stable GPS fix is received at run start.
  // Returns a Route Intelligence Packet if a known recurring route is matched.
  // Non-blocking — any failure falls back to standard coaching gracefully.
  app.post("/api/runs/recognize-route", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const { latitude, longitude, timestamp, intendedDistanceKm, sessionType } = req.body;

      if (typeof latitude !== "number" || typeof longitude !== "number") {
        return res.status(400).json({ error: "latitude and longitude are required numbers" });
      }

      const ts = timestamp ? new Date(timestamp) : new Date();
      const result = await recognizeRoute(userId, latitude, longitude, ts, intendedDistanceKm ?? undefined, sessionType ?? undefined);
      res.json(result);
    } catch (error: any) {
      console.error("[Route Recognition] Error:", error?.message ?? error);
      // Return a safe no-match response so the client never gets a hard error
      res.json({ matched: false, confidence: 0, confidenceLabel: "none", knownRoute: null, routeIntelligence: null, confidenceBreakdown: null });
    }
  });

  // GET /api/runs/known-routes — returns all known routes for the authenticated user
  app.get("/api/runs/known-routes", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const { knownRoutes: knownRoutesTable } = await import("../shared/schema");
      const { eq: eqFn } = await import("drizzle-orm");
      const routes = await db.select().from(knownRoutesTable).where(eqFn(knownRoutesTable.userId, userId));
      res.json(routes);
    } catch (error: any) {
      console.error("[Known Routes] Error:", error?.message ?? error);
      res.status(500).json({ error: "Failed to fetch known routes" });
    }
  });

  // ── Rename a run (iOS & Android) ─────────────────────────────────────────────
  app.patch("/api/runs/:id/rename", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const run = await storage.getRun(req.params.id);
      if (!run) return res.status(404).json({ error: "Run not found" });
      if (req.user?.userId && run.userId !== req.user.userId) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const newName = req.body.name ?? null;
      const updated = await storage.updateRun(req.params.id, { name: newName });
      if (!updated) return res.status(404).json({ error: "Run not found after update" });
      console.log(`[PATCH /api/runs/:id/rename] ✅ Run ${req.params.id} renamed to: ${newName ?? "(cleared)"}`);
      // Return the run in Android-compatible format so the app can update its state correctly
      res.json(transformRunForAndroid(updated));
    } catch (error: any) {
      console.error("[PATCH /api/runs/:id/rename]", error);
      res.status(500).json({ error: "Failed to rename run" });
    }
  });

  // ── Patch coaching notes onto an existing run ────────────────────────────────
  // Used when the watch created the run record first (no coaching notes) and the
  // phone wants to attach the notes it generated during the run.  Also supports
  // manual re-attachment of lost coaching notes (e.g. after a dedup cleanup).
  app.patch("/api/runs/:id/coaching-notes", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const run = await storage.getRun(req.params.id);
      if (!run) return res.status(404).json({ error: "Run not found" });
      if (req.user?.userId && run.userId !== req.user.userId) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const { aiCoachingNotes } = req.body;
      if (!Array.isArray(aiCoachingNotes)) {
        return res.status(400).json({ error: "aiCoachingNotes must be an array" });
      }
      // This is the phone's only write onto a run the watch already saved on its own (the
      // watch's "stop" never reached the phone, so no full POST /api/runs upload happened —
      // see RunTrackingService.handOffToAlreadySavedRun). Besides the notes, the phone also
      // holds context the watch record can never have: weather at start, the session's
      // target distance/time, the phone's own step count. Fill those in when missing so a
      // dropped BT stop no longer costs the run its weather/target/steps.
      const patch: Record<string, any> = { aiCoachingNotes };
      const r: any = run;
      if (req.body.weatherData != null && r.weatherData == null) patch.weatherData = req.body.weatherData;
      if (typeof req.body.targetDistance === 'number' && req.body.targetDistance > 0 && r.targetDistance == null) patch.targetDistance = req.body.targetDistance;
      if (typeof req.body.targetTime === 'number' && req.body.targetTime > 0 && r.targetTime == null) patch.targetTime = req.body.targetTime;
      if (typeof req.body.wasTargetAchieved === 'boolean' && r.wasTargetAchieved == null) patch.wasTargetAchieved = req.body.wasTargetAchieved;
      if (typeof req.body.totalSteps === 'number' && req.body.totalSteps > 0 && r.totalSteps == null) patch.totalSteps = req.body.totalSteps;
      if (typeof req.body.calories === 'number' && req.body.calories > 0 && r.calories == null) patch.calories = req.body.calories;
      // The phone that sent coaching notes knows whether it coached (watch runs default to false).
      if (typeof req.body.aiCoachEnabled === 'boolean') patch.aiCoachEnabled = req.body.aiCoachEnabled;
      else if (aiCoachingNotes.length > 0 && r.aiCoachEnabled !== true) patch.aiCoachEnabled = true;
      const updated = await storage.updateRun(req.params.id, patch);
      console.log(`[PATCH /api/runs/:id/coaching-notes] Patched ${aiCoachingNotes.length} note(s) + [${Object.keys(patch).filter(k => k !== 'aiCoachingNotes').join(', ') || 'no extra context'}] onto run ${req.params.id}`);
      res.json(updated);
    } catch (error: any) {
      console.error("[PATCH /api/runs/:id/coaching-notes]", error);
      res.status(500).json({ error: "Failed to patch coaching notes" });
    }
  });

  // ── iOS: Save user comments + struggle points ────────────────────────────────
  app.put("/api/runs/:id/struggle-points", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const run = await storage.getRun(req.params.id);
      if (!run) return res.status(404).json({ error: "Run not found" });
      if (req.user?.userId && run.userId !== req.user.userId) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const updated = await storage.updateRun(req.params.id, {
        userComments: req.body.user_comments ?? req.body.userComments ?? run.userComments,
        strugglePoints: req.body.struggle_points ?? req.body.strugglePoints ?? run.strugglePoints,
      } as any);
      res.json(updated);
    } catch (error: any) {
      console.error("[PUT /api/runs/:id/struggle-points]", error);
      res.status(500).json({ error: "Failed to save struggle points" });
    }
  });

  app.post("/api/runs/sync-progress", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { runId, ...data } = req.body;
      if (runId) {
        const run = await storage.updateRun(runId, data);
        res.json(run);
      } else {
        const run = await storage.createRun({
          ...data,
          userId: req.user!.userId,
        });
        res.json(run);
      }
    } catch (error: any) {
      console.error("Sync run progress error:", error);
      res.status(500).json({ error: "Failed to sync run progress" });
    }
  });

  app.get("/api/runs/:id/analysis", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      // Was unauthenticated — anyone with a run ID could read its AI analysis. Same reader
      // rules as GET /api/runs/:id (see server/run-access.ts).
      const access = await getRunForReader(req.params.id, req.user!.userId);
      if (!access) return res.status(404).json({ error: "Run not found" });
      const analysis = await storage.getRunAnalysis(req.params.id);
      res.json(analysis || null);
    } catch (error: any) {
      console.error("Get run analysis error:", error);
      res.status(500).json({ error: "Failed to get analysis" });
    }
  });

  app.post("/api/runs/:id/analysis", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      // Authenticated but unowned before — any signed-in user could write an analysis onto
      // anyone's run. Writes are owner-only.
      const run = await getRunForOwner(req.params.id, req.user!.userId);
      if (!run) return res.status(404).json({ error: "Run not found" });
      const analysis = await storage.createRunAnalysis(req.params.id, req.body);
      res.status(201).json(analysis);
    } catch (error: any) {
      console.error("Create run analysis error:", error);
      res.status(500).json({ error: "Failed to create analysis" });
    }
  });

  // Comprehensive AI run analysis using all Garmin data
  app.post("/api/runs/:id/comprehensive-analysis", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const runId = req.params.id;
      const userId = req.user!.userId;
      
      // Extract Garmin data summary and user profile from request body (if provided)
      const garminDataSummary = req.body?.garminDataSummary || null;
      const userProfileFromRequest = req.body?.userProfile || null;
      
      console.log(`[comprehensive-analysis] Starting analysis for run ${runId}, user ${userId}` +
        (garminDataSummary?.deviceName ? ` [WITH Garmin data from ${garminDataSummary.deviceName}]` : ` [NO Garmin data]`));
      
      // Check for existing analysis first — return cached if available (no quota cost for cached results)
      const existingAnalysis = await storage.getRunAnalysis(runId);
      console.log(`[comprehensive-analysis] Checked cache, found: ${!!existingAnalysis?.analysis}`);
      if (existingAnalysis?.analysis) {
        // Unwrap the analysis — handle both direct and nested formats
        let cachedAnalysis = existingAnalysis.analysis as any;
        if (cachedAnalysis.analysis && typeof cachedAnalysis.analysis === 'object' && cachedAnalysis.analysis.performanceScore !== undefined) {
          cachedAnalysis = cachedAnalysis.analysis; // Unwrap legacy double-nested format
        }
        if (cachedAnalysis.performanceScore !== undefined) {
          console.log(`[comprehensive-analysis] Returning cached analysis for run ${runId}`);
          return res.json({
            success: true,
            analysis: cachedAnalysis,
            hasGarminData: false,
            hasWellnessData: false,
            cached: true,
          });
        }
      }

      // ── Tier limit check (only for new analyses, not cached returns) ──────
      const analysisUser = await storage.getUser(userId);
      const analysisAllowed = await checkAndEnforceLimit(res, userId, analysisUser?.subscriptionTier, "postRunAnalyses", 1, analysisUser?.trialExpiresAt ?? null, analysisUser?.createdAt ?? null, analysisUser?.aiPlansEnabled ?? true);
      if (!analysisAllowed) return;
      
      // Get the run data
      const run = await storage.getRun(runId);
      if (!run) {
        return res.status(404).json({ error: "Run not found" });
      }
      
      // Get user profile for coach settings
      const user = await storage.getUser(userId);
      const coachName = user?.coachName || "AI Coach";
      const coachTone = user?.coachTone || "energetic";
      
      // Get linked Garmin activity if exists
      // Wrapped in try/catch - missing DB columns should not block AI analysis
      let garminActivity: any = null;
      try {
        garminActivity = await db.query.garminActivities.findFirst({
          where: eq(garminActivities.runId, runId),
        });
      } catch (garminErr: any) {
        console.warn(`[comprehensive-analysis] Could not fetch Garmin activity (DB column missing?): ${garminErr?.message}`);
        // Proceed without Garmin data - analysis still works with just run data
      }
      
      // Get latest wellness metrics for the run date
      // Wrapped in try/catch - missing DB columns should not block AI analysis
      const runDate = run.runDate || (run.completedAt ? (typeof run.completedAt === 'number' ? new Date(run.completedAt) : run.completedAt).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
      let wellness: any = null;
      try {
        wellness = await db.query.garminWellnessMetrics.findFirst({
          where: and(
            eq(garminWellnessMetrics.userId, userId),
            eq(garminWellnessMetrics.date, runDate)
          ),
        });
      } catch (wellnessErr: any) {
        console.warn(`[comprehensive-analysis] Could not fetch wellness metrics (DB column missing?): ${wellnessErr?.message}`);
        // Proceed without wellness data
      }
      
      // Initialize weatherImpactAnalysis as null (used in learning loop below)
      let weatherImpactAnalysis: string | null = null;
      
      // Get previous runs for context — filter to same session type (walk vs run)
      // so a walk session is not compared against run history and vice versa.
      const currentSessionType = run.sessionType === "walk" ? "walk" : "run";
      const previousRuns = await db.query.runs.findMany({
        where: and(
          eq(runs.userId, userId),
          eq(runs.sessionType, currentSessionType)
        ),
        orderBy: desc(runs.completedAt),
        limit: 10,
      });
      
      
      // ========== SESSION COACHING CONTEXT (Phase 2 Enhancement) ==========
      // Fetch session instructions and planned workout if this run is linked to a planned workout
      let sessionInstructions: any = null;
      let coachingEvents: any[] = [];
      let expectedSessionGoal: string | undefined = undefined;
      let linkedPlannedWorkout: any = null;
      
      let nextPlannedWorkout: any = null;

      if (run.linkedWorkoutId) {
        try {
          // Fetch the planned workout with all details for AI analysis context
          linkedPlannedWorkout = await storage.getPlannedWorkout(run.linkedWorkoutId);
          
          if (linkedPlannedWorkout?.sessionInstructionsId) {
            // Fetch session instructions
            sessionInstructions = await db.query.sessionInstructions.findFirst({
              where: eq(sessionInstructions.id, linkedPlannedWorkout.sessionInstructionsId),
            });
            
            expectedSessionGoal = linkedPlannedWorkout.sessionGoal || undefined;
          }
          
          // Fetch all coaching events from this run
          coachingEvents = await db.query.coachingSessionEvents.findMany({
            where: eq(coachingSessionEvents.runId, runId),
          });

          // Fetch the next planned workout in the same training plan so the post-run summary
          // can reference the actual upcoming session rather than giving generic advice
          if (linkedPlannedWorkout?.trainingPlanId && linkedPlannedWorkout?.scheduledDate) {
            const nextWorkouts = await db
              .select()
              .from(plannedWorkouts)
              .where(
                and(
                  eq(plannedWorkouts.trainingPlanId, linkedPlannedWorkout.trainingPlanId),
                  eq(plannedWorkouts.isCompleted, false),
                  gt(plannedWorkouts.scheduledDate, linkedPlannedWorkout.scheduledDate),
                )
              )
              .orderBy(asc(plannedWorkouts.scheduledDate))
              .limit(1);
            nextPlannedWorkout = nextWorkouts[0] ?? null;
          } else if (linkedPlannedWorkout?.trainingPlanId) {
            // Fallback: no scheduledDate stored — find next incomplete workout by weekNumber/dayOfWeek
            const allIncomplete = await db
              .select()
              .from(plannedWorkouts)
              .where(
                and(
                  eq(plannedWorkouts.trainingPlanId, linkedPlannedWorkout.trainingPlanId),
                  eq(plannedWorkouts.isCompleted, false),
                )
              )
              .orderBy(asc(plannedWorkouts.weeklyPlanId), asc(plannedWorkouts.dayOfWeek))
              .limit(2);
            // Skip the current workout if it appears (edge case: just marked complete)
            nextPlannedWorkout = allIncomplete.find(w => w.id !== linkedPlannedWorkout!.id) ?? null;
          }
          
          console.log(`[comprehensive-analysis] Loaded session context: workout=${!!linkedPlannedWorkout}, instructions=${!!sessionInstructions}, events=${coachingEvents.length}, nextWorkout=${!!nextPlannedWorkout}`);
        } catch (sessionErr: any) {
          console.warn(`[comprehensive-analysis] Could not fetch session context: ${sessionErr?.message}`);
          // Proceed without session context - analysis still works
        }
      }

      // Import and call the comprehensive analysis function
      console.log(`[comprehensive-analysis] About to call generateComprehensiveRunAnalysis for run ${runId}`);
      const aiService = await import("./ai-service");
      const analysisStartTime = Date.now();
      const analysis = await aiService.generateComprehensiveRunAnalysis({
        runData: run,
        sessionType: (run as any).sessionType === "walk" ? "walk" : "run",
        
        // NEW: Rich Garmin watch data from client (from ComprehensiveAnalysisRequest)
        garminDataFromWatch: garminDataSummary,
        userProfileContext: userProfileFromRequest,
        
        garminActivity: garminActivity ? {
          activityType: garminActivity.activityType || undefined,
          durationInSeconds: garminActivity.durationInSeconds || undefined,
          distanceInMeters: garminActivity.distanceInMeters || undefined,
          averageHeartRate: garminActivity.averageHeartRateInBeatsPerMinute || undefined,
          maxHeartRate: garminActivity.maxHeartRateInBeatsPerMinute || undefined,
          averagePace: garminActivity.averagePaceInMinutesPerKilometer || undefined,
          averageCadence: garminActivity.averageRunCadenceInStepsPerMinute || undefined,
          maxCadence: garminActivity.maxRunCadenceInStepsPerMinute || undefined,
          averageStrideLength: garminActivity.averageStrideLength || undefined,
          groundContactTime: garminActivity.groundContactTime || undefined,
          verticalOscillation: garminActivity.verticalOscillation || undefined,
          verticalRatio: garminActivity.verticalRatio || undefined,
          elevationGain: garminActivity.totalElevationGainInMeters || undefined,
          elevationLoss: garminActivity.totalElevationLossInMeters || undefined,
          aerobicTrainingEffect: garminActivity.aerobicTrainingEffect || undefined,
          anaerobicTrainingEffect: garminActivity.anaerobicTrainingEffect || undefined,
          vo2Max: garminActivity.vo2Max || undefined,
          recoveryTime: garminActivity.recoveryTimeInMinutes || undefined,
          activeKilocalories: garminActivity.activeKilocalories || undefined,
          averagePower: garminActivity.averagePowerInWatts || undefined,
          laps: garminActivity.laps as any[] || undefined,
          splits: garminActivity.splits as any[] || undefined,
        } : undefined,
        wellness: wellness ? {
          totalSleepSeconds: wellness.totalSleepSeconds || undefined,
          deepSleepSeconds: wellness.deepSleepSeconds || undefined,
          lightSleepSeconds: wellness.lightSleepSeconds || undefined,
          remSleepSeconds: wellness.remSleepSeconds || undefined,
          sleepScore: wellness.sleepScore || undefined,
          sleepQuality: wellness.sleepQuality || undefined,
          averageStressLevel: wellness.averageStressLevel || undefined,
          bodyBatteryCurrent: wellness.bodyBatteryCurrent || undefined,
          bodyBatteryHigh: wellness.bodyBatteryHigh || undefined,
          bodyBatteryLow: wellness.bodyBatteryLow || undefined,
          hrvWeeklyAvg: wellness.hrvWeeklyAvg || undefined,
          hrvLastNightAvg: wellness.hrvLastNightAvg || undefined,
          hrvStatus: wellness.hrvStatus || undefined,
          steps: wellness.steps || undefined,
          restingHeartRate: wellness.restingHeartRate || undefined,
          readinessScore: wellness.readinessScore || undefined,
          avgSpO2: wellness.avgSpO2 || undefined,
          avgWakingRespirationValue: wellness.avgWakingRespirationValue || undefined,
        } : undefined,
        previousRuns: previousRuns.filter(r => r.id !== runId).slice(0, 10),
        accountCreatedAt: analysisUser?.createdAt ?? null,
        userProfile: user ? {
          fitnessLevel: user.fitnessLevel || undefined,
          age: ageFromDob(user.dob) ?? undefined,
          weight: parseWeightKg(user.weight, user.height, user.weightUnitConfirmed) ?? undefined,
          injuries: aiService.activeInjuriesForPrompt(user.injuryHistory),
        } : undefined,
        coachName,
        coachTone,
        coachAccent: user?.coachAccent || undefined,
        // Training plan context for personalized post-run analysis
        // Note: planGoalType is not stored on runs — derive it from the linked plan if needed,
        // or pass a descriptive workoutType instead.
        linkedPlanId: run.linkedPlanId || undefined,
        planProgressWeek: run.planProgressWeek || undefined,
        planProgressWeeks: run.planProgressWeeks || undefined,
        // "free" / "watch_standalone" mark a run outside any plan — not plan context.
        workoutType: run.workoutType && !NON_PLAN_WORKOUT_TYPES.has(run.workoutType) ? run.workoutType : undefined,
        workoutIntensity: run.workoutIntensity || undefined,
        workoutDescription: run.workoutDescription || undefined,
        // NEW: Session coaching context (Phase 2 Enhancement)
        sessionInstructions: sessionInstructions ? {
          aiDeterminedTone: sessionInstructions.aiDeterminedTone,
          coachingStyle: sessionInstructions.coachingStyle,
          insightFilters: sessionInstructions.insightFilters,
          sessionStructure: sessionInstructions.sessionStructure,
          preRunBrief: sessionInstructions.preRunBrief,
        } : undefined,
        coachingEvents: coachingEvents.length > 0 ? coachingEvents.map((e: any) => ({
          eventType: e.eventType,
          eventPhase: e.eventPhase,
          coachingMessage: e.coachingMessage,
          toneUsed: e.toneUsed,
          userEngagement: e.userEngagement,
          triggeredAt: e.triggeredAt,
        })) : undefined,
        expectedSessionGoal: expectedSessionGoal,
        weatherImpactAnalysis: weatherImpactAnalysis || undefined,
        // Plan reassessment insight — persisted to runs.coaching_insight after run save.
        // Contains reason + recommendation from the AI coach's post-run training assessment.
        // May be null for users without a training plan (inline assessment handles this).
        coachingInsight: (run as any).coachingInsight ?? null,
        // Next planned workout — so the post-run summary references the actual upcoming session
        nextPlannedWorkout: nextPlannedWorkout ? {
          workoutType: nextPlannedWorkout.workoutType,
          distance: nextPlannedWorkout.distance,
          duration: nextPlannedWorkout.duration,
          targetPace: nextPlannedWorkout.targetPace,
          scheduledDate: nextPlannedWorkout.scheduledDate,
          description: nextPlannedWorkout.description,
          sessionGoal: nextPlannedWorkout.sessionGoal,
          sessionIntent: nextPlannedWorkout.sessionIntent,
          effortLabel: (nextPlannedWorkout as any).effortLabel,
          hrZoneNumber: nextPlannedWorkout.hrZoneNumber,
          hrZoneMinBpm: nextPlannedWorkout.hrZoneMinBpm,
          hrZoneMaxBpm: nextPlannedWorkout.hrZoneMaxBpm,
          intervalCount: nextPlannedWorkout.intervalCount,
          intensity: nextPlannedWorkout.intensity,
        } : null,
        // NEW: Planned workout context for comparative analysis
        plannedWorkout: linkedPlannedWorkout ? {
          workoutType: linkedPlannedWorkout.workoutType,
          distance: linkedPlannedWorkout.distance,
          duration: linkedPlannedWorkout.duration,
          targetPace: linkedPlannedWorkout.targetPace,
          intensity: linkedPlannedWorkout.intensity,
          // HR Zone expectations
          hrZoneNumber: linkedPlannedWorkout.hrZoneNumber,
          hrZoneMinBpm: linkedPlannedWorkout.hrZoneMinBpm,
          hrZoneMaxBpm: linkedPlannedWorkout.hrZoneMaxBpm,
          hrZoneScenario: linkedPlannedWorkout.hrZoneScenario,
          effortDescription: linkedPlannedWorkout.effortDescription,
          // Interval/repeat workout details
          intervalCount: linkedPlannedWorkout.intervalCount,
          intervalDistanceMeters: linkedPlannedWorkout.intervalDistanceMeters,
          intervalDurationSeconds: linkedPlannedWorkout.intervalDurationSeconds,
          restDistanceMeters: linkedPlannedWorkout.restDistanceMeters,
          restDurationSeconds: linkedPlannedWorkout.restDurationSeconds,
          intervalTargetPace: linkedPlannedWorkout.intervalTargetPace,
          restTargetPace: linkedPlannedWorkout.restTargetPace,
          intervalHeartRateMin: linkedPlannedWorkout.intervalHeartRateMin,
          intervalHeartRateMax: linkedPlannedWorkout.intervalHeartRateMax,
          restHeartRateMax: linkedPlannedWorkout.restHeartRateMax,
          // Session context
          sessionGoal: linkedPlannedWorkout.sessionGoal,
          sessionIntent: linkedPlannedWorkout.sessionIntent,
          description: linkedPlannedWorkout.description,
          instructions: linkedPlannedWorkout.instructions,
        } : null,
      });
      const analysisEndTime = Date.now();
      console.log(`[comprehensive-analysis] AI analysis generated in ${analysisEndTime - analysisStartTime}ms for run ${runId}`);
      
      // Store the analysis (save the analysis object directly, not wrapped)
      await storage.upsertRunAnalysis(runId, analysis);
      
      // Update run with ai insights summary — only update aiInsights, never touch aiCoachingNotes
      await storage.updateRun(runId, { 
        aiInsights: JSON.stringify({
          summary: analysis.summary,
          performanceScore: analysis.performanceScore,
          highlights: analysis.highlights,
        } as any),
      } as any);
      
      console.log(`[comprehensive-analysis] Successfully returning analysis for run ${runId}`);
      // Record usage AFTER successful analysis (fire and forget)
      recordUsage(userId, "postRunAnalyses");

      res.json({
        success: true,
        analysis,
        hasGarminData: !!garminActivity,
        hasWellnessData: !!wellness,
      });

      // ── Learning Loop: persist coaching observations + refresh runner profile ──
      // Extract the AI-interpreted patterns from this analysis and store them
      // in user_stats.coaching_observations.  This is the feed-forward signal
      // that makes the "What I know about you" profile accumulate knowledge
      // over time rather than being rebuilt from raw data each run.
      // Non-blocking — response has already been sent.
      setImmediate(() => {
        // Build weather note if weather impact analysis identified a meaningful pattern
        // (e.g. "this runner performs significantly worse in heat/humidity")
        let weatherNote: string | null = null;
        if (weatherImpactAnalysis && weatherImpactAnalysis.length > 20) {
          // Only capture if it's a real insight, not a generic fallback message
          const isGenericFallback = weatherImpactAnalysis.includes('still performed well');
          if (!isGenericFallback) {
            weatherNote = weatherImpactAnalysis;
          }
        }

        const observation = {
          date:             new Date().toISOString().split('T')[0],
          runId,
          distanceKm:       Math.round(runDistanceKm(run.distance) * 100) / 100,
          workoutType:      run.workoutType ?? null,
          performanceScore: (analysis as any).performanceScore ?? null,
          patternObserved:  (analysis as any).runPatternAnalysis ?? null,
          progressionNote:  (analysis as any).progressionTrend ?? null,
          adaptationSignal: (analysis as any).fitnessContext?.adaptationSignals
            // Append weather impact to adaptation signal when meaningful
            ? ((analysis as any).fitnessContext.adaptationSignals + (weatherNote ? ` Weather note: ${weatherNote}` : ''))
            : (weatherNote ?? null),
          struggleNote:     (analysis as any).strugglePointsAnalysis?.likelyReasons ?? null,
          pacingNote:       (analysis as any).pacingStrategy?.assessment ?? null,
          coachingSummary:  (analysis as any).summary ?? null,
        };
        persistCoachingObservation(userId, observation).catch(err =>
          console.error('[Learning] Failed to persist coaching observation:', err)
        );
      });

      // NOTE: Plan reassessment is intentionally NOT re-triggered here.
      // It already fires once from onRunSaved (POST /api/runs) and persists its
      // insights to runs.coaching_insight. Re-running it on every "Generate AI Summary"
      // tap would cause expensive GPT-4o duplicate calls and flood the training plan
      // with redundant adaptations. The coaching insight loaded above is the canonical
      // source — no need to regenerate it.
    } catch (error: any) {
      console.error("Comprehensive run analysis error:", {
        message: error?.message,
        code: error?.code,
        stack: error?.stack,
        errorFull: JSON.stringify(error)
      });
      res.status(500).json({ 
        error: "Failed to generate comprehensive analysis",
        details: error?.message || "Unknown error"
      });
    }
  });

  // Freeform AI analysis of a run (conversational, lightweight)
  app.post("/api/runs/:id/freeform-analysis", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const runId = req.params.id;
      const userId = req.user!.userId;
      const { question } = req.body;

      const run = await storage.getRun(runId);
      if (!run || run.userId !== userId) {
        return res.status(404).json({ error: "Run not found" });
      }

      // Strip heavy arrays to keep payload small for OpenAI
      const { gpsData, heartRateData, routePoints, splitData, ...runSummary } = run as any;

      const [userRows, aiRunnerProfileResult] = await Promise.all([
        db.select().from(users).where(eq(users.id, userId)).limit(1),
        getRunnerProfile(userId).catch(() => null),
      ]);
      const aiRunnerProfile = aiRunnerProfileResult?.profile ?? null;
      const coachName = (userRows[0] as any)?.coachName || "Coach";
      const coachPersonality = (userRows[0] as any)?.coachPersonality || "motivating";

      const contextJson = JSON.stringify(runSummary, null, 2);

      const prompt = question
        ? `The user asks: "${question}"\n\nRun data:\n${contextJson}`
        : `Provide a brief, insightful analysis of this run. Highlight what went well and one area to improve.\n\nRun data:\n${contextJson}`;

      const OpenAI = (await import("openai")).default;
      const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

      const completion = await openai.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          {
            role: "system",
            content: `You are ${coachName}, a ${coachPersonality} running coach. Write in markdown format. Be concise but insightful. Keep response under 300 words.${runnerProfileBlock(aiRunnerProfile)}`
          },
          { role: "user", content: prompt }
        ],
        max_tokens: 1000,
        temperature: 0.7,
      });

      const analysis = completion.choices[0].message.content || "";
      res.json({ success: true, analysis });
    } catch (error: any) {
      console.error("[freeform-analysis] Error:", error);
      res.status(500).json({ error: "Failed to generate analysis" });
    }
  });

  // ==================== ROUTES ENDPOINTS ====================
  
  app.get("/api/routes/user/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const routes = await storage.getUserRoutes(req.params.userId);
      res.json(routes);
    } catch (error: any) {
      console.error("Get user routes error:", error);
      res.status(500).json({ error: "Failed to get routes" });
    }
  });

  app.get("/api/routes/:id", async (req: Request, res: Response) => {
    try {
      const route = await storage.getRoute(req.params.id);
      if (!route) {
        return res.status(404).json({ error: "Route not found" });
      }
      res.json(route);
    } catch (error: any) {
      console.error("Get route error:", error);
      res.status(500).json({ error: "Failed to get route" });
    }
  });

  app.post("/api/routes", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const route = await storage.createRoute({
        ...req.body,
        userId: req.user!.userId,
      });
      res.status(201).json(route);
    } catch (error: any) {
      console.error("Create route error:", error);
      res.status(500).json({ error: "Failed to create route" });
    }
  });

  app.post("/api/routes/generate-options", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { 
        startLat, 
        startLng, 
        distance, 
        difficulty, 
        activityType, 
        terrainPreference, 
        avoidHills,
        sampleSize,
        returnTopN
      } = req.body;
      
      // Default values for new parameters
      const templatesample = sampleSize !== undefined ? parseInt(sampleSize) : 50;
      const topN = returnTopN !== undefined ? parseInt(returnTopN) : 5;
      
      console.log("[API] Generate routes request:", { 
        startLat, 
        startLng, 
        distance, 
        activityType,
        sampleSize: templatesample,
        returnTopN: topN
      });
      
      if (!startLat || !startLng || !distance) {
        return res.status(400).json({ error: "Missing required fields: startLat, startLng, distance" });
      }
      
      const routeGen = await import("./route-generation");
      const routes = await routeGen.generateRouteOptions(
        parseFloat(startLat),
        parseFloat(startLng),
        parseFloat(distance),
        activityType || 'run',
        templatesample,
        topN
      );
      
      console.log("[API] Generated routes count:", routes.length);
      
      const formattedRoutes = routes.map((route, index) => ({
        id: route.id,
        name: route.name,
        distance: route.distance,
        estimatedTime: route.duration,
        elevationGain: route.elevationGain,
        elevationLoss: route.elevationLoss,
        maxGradientPercent: route.maxGradientPercent,
        maxGradientDegrees: route.maxGradientDegrees,
        difficulty: route.difficulty,
        polyline: route.polyline,
        waypoints: route.waypoints,
        description: `${route.templateName} - ${route.distance.toFixed(1)}km circuit with ${route.elevationGain}m climb / ${route.elevationLoss}m descent`,
        turnByTurn: route.instructions,
        turnInstructions: route.turnInstructions,
        circuitQuality: {
          backtrackRatio: route.backtrackRatio,
          angularSpread: route.angularSpread,
        }
      }));
      
      res.json({ routes: formattedRoutes });
    } catch (error: any) {
      console.error("Generate routes error:", error);
      res.status(500).json({ error: "Failed to generate routes" });
    }
  });
  
  // NEW: GraphHopper-based intelligent route generation  
  app.post("/api/routes/generate-intelligent", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    console.log("🎯 Route generation endpoint HIT!");
    console.log("📦 Request body:", JSON.stringify(req.body, null, 2));
    console.log("📋 Body keys:", Object.keys(req.body));
    
    try {
      // Support both old and new parameter names for backward compatibility
      const latitude = req.body.latitude || req.body.startLat;
      const longitude = req.body.longitude || req.body.startLng;
      const distanceKm = req.body.distanceKm || req.body.distance || req.body.targetDistance;
      const preferTrails = req.body.preferTrails !== false;
      const avoidHills = req.body.avoidHills === true;
      
      console.log(`📍 Parsed values - Lat: ${latitude}, Lng: ${longitude}, Distance: ${distanceKm}, Trails: ${preferTrails}, AvoidHills: ${avoidHills}`);
      
      if (!latitude || !longitude || !distanceKm) {
        console.log("❌ Missing required fields!");
        console.log(`   latitude: ${latitude}, longitude: ${longitude}, distanceKm: ${distanceKm}`);
        return res.status(400).json({ 
          error: "Missing required fields. Received: " + JSON.stringify({latitude, longitude, distanceKm}),
          receivedBody: req.body
        });
      }
      
      console.log(`🗺️  Intelligent route generation: ${distanceKm}km at (${latitude}, ${longitude})`);
      console.log(`🌲 Trails: ${preferTrails}, ⛰️ Avoid Hills: ${avoidHills}`);
      
      console.log("⏳ Calling generateIntelligentRoute()...");
      const startTime = Date.now();
      
      const routes = await generateIntelligentRoute({
        latitude: parseFloat(latitude),
        longitude: parseFloat(longitude),
        distanceKm: parseFloat(distanceKm),
        preferTrails: preferTrails !== false,
        avoidHills: avoidHills === true,
      });
      
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
      console.log(`✅ Route generation completed in ${elapsed}s`);
      console.log(`📊 Generated ${routes.length} routes`);
      
      res.json({
        success: true,
        routes: routes.map(route => ({
          id: route.id,
          polyline: route.polyline,
          distance: route.distance,
          elevationGain: route.elevationGain,
          elevationLoss: route.elevationLoss,
          maxInclineDegrees: route.maxInclineDegrees,
          maxDeclineDegrees: route.maxDeclineDegrees,
          elevation: route.elevationProfile,
          difficulty: route.difficulty,
          estimatedTime: route.duration,
          popularityScore: route.popularityScore,
          qualityScore: route.qualityScore,
          turnInstructions: route.turnInstructions,
        })),
      });
    } catch (error: any) {
      console.error("Intelligent route generation error:", error);
      
      if (error instanceof NoRoutesError) {
        // No valid routes found — not a server error, just no suitable routes in this area
        res.status(422).json({ 
          error: error.message,
          code: 'NO_ROUTES_FOUND'
        });
      } else {
        res.status(500).json({ 
          error: error.message || "Failed to generate intelligent route" 
        });
      }
    }
  });

  // AI Route Generation - Premium+ Plans Only
  app.post("/api/routes/generate-ai", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { startLat, startLng, distance, activityType } = req.body;
      
      console.log("[API] 🤖 AI Route Generation (Premium+) request:", { startLat, startLng, distance, activityType });
      
      if (!startLat || !startLng || !distance) {
        return res.status(400).json({ error: "Missing required fields: startLat, startLng, distance" });
      }
      
      const userId = (req as AuthenticatedRequest).user?.userId;

      // ── Tier limit check ─────────────────────────────────────────────────
      if (userId) {
        const routeUser = await storage.getUser(userId);
        const routeAllowed = await checkAndEnforceLimit(res, userId, routeUser?.subscriptionTier, "routesGenerated", 1, routeUser?.trialExpiresAt ?? null, routeUser?.createdAt ?? null, routeUser?.aiPlansEnabled ?? true);
        if (!routeAllowed) return;
      }

      const aiRunnerProfile = userId
        ? (await getRunnerProfile(userId).catch(() => null))?.profile ?? null
        : null;

      const routeGenAI = await import("./route-generation-ai");
      const routes = await routeGenAI.generateAIRoutesWithGoogle(
        parseFloat(startLat),
        parseFloat(startLng),
        parseFloat(distance),
        activityType || 'run',
        aiRunnerProfile,
      );
      
      console.log("[API] ✅ Generated AI routes count:", routes.length);
      
      const formattedRoutes = routes.map((route) => ({
        id: route.id,
        name: route.name,
        distance: route.distance,
        estimatedTime: route.duration,
        elevationGain: route.elevationGain,
        elevationLoss: route.elevationLoss,
        maxGradientPercent: route.maxGradientPercent,
        maxGradientDegrees: route.maxGradientDegrees,
        difficulty: route.difficulty,
        polyline: route.polyline,
        waypoints: route.waypoints,
        description: `${route.name} - ${route.distance.toFixed(1)}km AI-designed circuit`,
        turnByTurn: route.instructions,
        turnInstructions: route.turnInstructions,
        circuitQuality: {
          backtrackRatio: route.circuitQuality.backtrackRatio,
          angularSpread: route.circuitQuality.angularSpread,
          loopQuality: route.circuitQuality.loopQuality,
        },
      }));
      
      // Record against monthly quota (fire and forget)
      if (userId) recordUsage(userId, "routesGenerated");

      res.json({ routes: formattedRoutes });
    } catch (error: any) {
      console.error("Generate AI routes error:", error);
      res.status(500).json({ error: "Failed to generate routes" });
    }
  });

  // V1 Template Route Generation - Free & Lite Plans
  app.post("/api/routes/generate-template", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { startLat, startLng, distance, activityType } = req.body;
      
      console.log("[API] 📐 Template Route Generation (Free/Lite) request:", { startLat, startLng, distance, activityType });
      
      if (!startLat || !startLng || !distance) {
        return res.status(400).json({ error: "Missing required fields: startLat, startLng, distance" });
      }

      // ── Tier limit check ─────────────────────────────────────────────────
      const templateRouteUserId = req.user!.userId;
      const templateRouteUser = await storage.getUser(templateRouteUserId);
      const templateRouteAllowed = await checkAndEnforceLimit(res, templateRouteUserId, templateRouteUser?.subscriptionTier, "routesGenerated", 1, templateRouteUser?.trialExpiresAt ?? null, templateRouteUser?.createdAt ?? null, templateRouteUser?.aiPlansEnabled ?? true);
      if (!templateRouteAllowed) return;
      
      const routeGenV1 = await import("./route-generation");
      const routes = await routeGenV1.generateRouteOptions(
        parseFloat(startLat),
        parseFloat(startLng),
        parseFloat(distance),
        activityType || 'run',
        50, // sampleSize
        5   // returnTopN
      );
      
      console.log("[API] ✅ Generated template routes count:", routes.length);
      
      const formattedRoutes = routes.map((route) => ({
        id: route.id,
        name: route.name,
        distance: route.distance,
        estimatedTime: route.duration,
        elevationGain: route.elevationGain,
        elevationLoss: route.elevationLoss,
        maxGradientPercent: route.maxGradientPercent,
        maxGradientDegrees: route.maxGradientDegrees,
        difficulty: route.difficulty,
        polyline: route.polyline,
        waypoints: route.waypoints,
        description: `${route.templateName} - ${route.distance.toFixed(1)}km circuit with ${route.elevationGain}m climb`,
        turnByTurn: route.instructions,
        turnInstructions: route.turnInstructions,
        circuitQuality: {
          backtrackRatio: route.backtrackRatio,
          angularSpread: route.angularSpread,
        },
      }));
      
      // Record against monthly quota (fire and forget)
      recordUsage(templateRouteUserId, "routesGenerated");

      res.json({ routes: formattedRoutes });
    } catch (error: any) {
      console.error("Generate template routes error:", error);
      res.status(500).json({ error: "Failed to generate routes" });
    }
  });

  app.get("/api/routes/:id/ratings", async (req: Request, res: Response) => {
    try {
      const ratings = await storage.getRouteRatings(req.params.id);
      res.json(ratings);
    } catch (error: any) {
      console.error("Get route ratings error:", error);
      res.status(500).json({ error: "Failed to get ratings" });
    }
  });

  app.post("/api/routes/:id/ratings", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const rating = await storage.createRouteRating({
        ...req.body,
        userId: req.user!.userId,
      });
      res.status(201).json(rating);
    } catch (error: any) {
      console.error("Create route rating error:", error);
      res.status(500).json({ error: "Failed to create rating" });
    }
  });

  // ==================== GOALS ENDPOINTS ====================
  
  // Get goals by userId (path parameter for Android app compatibility)
  app.get("/api/goals/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.params.userId;
      if (req.user!.userId !== userId) {
        return res.status(403).json({ error: "Forbidden" });
      }
      console.log(`[GET /api/goals/:userId] Fetching goals for userId: ${userId}`);
      
      const rawGoals = await storage.getUserGoals(userId);
      console.log(`[GET /api/goals/:userId] Found ${rawGoals.length} goals for user ${userId}`);
      
      // Transform to match Android app's expected format
      const goals = rawGoals.map(goal => ({
        id: goal.id,
        userId: goal.userId,
        type: goal.type,
        title: goal.title,
        description: goal.description,
        notes: goal.notes,
        targetDate: goal.targetDate?.toISOString().split('T')[0], // YYYY-MM-DD
        eventName: goal.eventName,
        eventLocation: goal.eventLocation,
        distanceTarget: goal.distanceTarget,
        timeTargetSeconds: goal.timeTargetSeconds,
        healthTarget: goal.healthTarget,
        weeklyRunTarget: goal.weeklyRunTarget,
        targetWeightKg: (goal as any).targetWeightKg ?? null,
        startingWeightKg: (goal as any).startingWeightKg ?? null,
        // Injury Recovery fields
        injuryBodyPart: (goal as any).injuryBodyPart ?? null,
        injuryDate: (goal as any).injuryDate ?? null,
        injurySeverity: (goal as any).injurySeverity ?? null,
        injuryNotes: (goal as any).injuryNotes ?? null,
        injurySide: (goal as any).injurySide ?? null,
        currentProgress: goal.progressPercent ?? 0,
        isActive: goal.status === 'active',
        isCompleted: !!goal.completedAt,
        relatedRunSessionIds: (goal as any).relatedRunSessionIds ?? [],
        createdAt: goal.createdAt?.toISOString(),
        updatedAt: goal.updatedAt?.toISOString(),
        completedAt: goal.completedAt?.toISOString(),
      }));
      
      console.log(`[GET /api/goals/:userId] Returning ${goals.length} formatted goals`);
      res.json(goals);
    } catch (error: any) {
      console.error("[GET /api/goals/:userId] Error:", error);
      // Return empty array instead of error if no goals found
      if (error.message?.includes('not found') || error.message?.includes('No goals')) {
        console.log(`[GET /api/goals/:userId] No goals found, returning empty array`);
        return res.json([]);
      }
      res.status(500).json({ error: "Failed to get goals" });
    }
  });

  app.post("/api/goals", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      // Transform Android app format to backend format
      const goalData = {
        userId: req.user!.userId, // Always use authenticated user, ignore body userId
        type: req.body.type,
        title: req.body.title,
        description: req.body.description || null,
        notes: req.body.notes || null,
        // Month names in the phone's language (see parse-goal-date.ts); an unreadable date is
        // dropped rather than failing the whole goal.
        targetDate: parseGoalDate(req.body.targetDate) ?? null,
        eventName: req.body.eventName || null,
        eventLocation: req.body.eventLocation || null,
        distanceTarget: req.body.distanceTarget || null,
        timeTargetSeconds: req.body.timeTargetSeconds || null,
        healthTarget: req.body.healthTarget || null,
        weeklyRunTarget: req.body.weeklyRunTarget || null,
        targetWeightKg: req.body.targetWeightKg || null,
        startingWeightKg: req.body.startingWeightKg || null,
        // Injury Recovery fields (populated when healthTarget = "Injury Recovery")
        injuryBodyPart: req.body.injuryBodyPart || null,
        injuryDate: req.body.injuryDate || null,
        injurySeverity: req.body.injurySeverity || null,
        injuryNotes: req.body.injuryNotes || null,
        injurySide: req.body.injurySide || null,
        status: 'active',
        progressPercent: 0,
      };
      
      if (req.body.targetDate && goalData.targetDate === null) {
        console.warn(`[POST /api/goals] Unreadable targetDate ${JSON.stringify(req.body.targetDate)}, saving the goal without it`);
      }
      const rawGoal = await storage.createGoal(goalData);
      
      // Transform response to match Android app's expected format
      const goal = {
        id: rawGoal.id,
        userId: rawGoal.userId,
        type: rawGoal.type,
        title: rawGoal.title,
        description: rawGoal.description,
        notes: rawGoal.notes,
        targetDate: rawGoal.targetDate?.toISOString().split('T')[0],
        eventName: rawGoal.eventName,
        eventLocation: rawGoal.eventLocation,
        distanceTarget: rawGoal.distanceTarget,
        timeTargetSeconds: rawGoal.timeTargetSeconds,
        healthTarget: rawGoal.healthTarget,
        weeklyRunTarget: rawGoal.weeklyRunTarget,
        targetWeightKg: (rawGoal as any).targetWeightKg ?? null,
        startingWeightKg: (rawGoal as any).startingWeightKg ?? null,
        // Injury Recovery fields
        injuryBodyPart: (rawGoal as any).injuryBodyPart ?? null,
        injuryDate: (rawGoal as any).injuryDate ?? null,
        injurySeverity: (rawGoal as any).injurySeverity ?? null,
        injuryNotes: (rawGoal as any).injuryNotes ?? null,
        injurySide: (rawGoal as any).injurySide ?? null,
        currentProgress: rawGoal.progressPercent ?? 0,
        isActive: rawGoal.status === 'active',
        isCompleted: !!rawGoal.completedAt,
        relatedRunSessionIds: (rawGoal as any).relatedRunSessionIds ?? [],
        createdAt: rawGoal.createdAt?.toISOString(),
        updatedAt: rawGoal.updatedAt?.toISOString(),
        completedAt: rawGoal.completedAt?.toISOString(),
      };

      res.status(201).json(goal);
    } catch (error: any) {
      console.error("Create goal error:", error);
      res.status(500).json({ error: "Failed to create goal" });
    }
  });

  app.put("/api/goals/:id", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const existingGoal = await storage.getGoal(req.params.id);
      if (!existingGoal) {
        return res.status(404).json({ error: "Goal not found" });
      }
      if (existingGoal.userId !== req.user!.userId) {
        return res.status(403).json({ error: "Forbidden" });
      }

      // Transform Android app format to backend format
      const updateData: Record<string, any> = {
        type: req.body.type,
        title: req.body.title,
        description: req.body.description || null,
        notes: req.body.notes || null,
        targetDate: parseGoalDate(req.body.targetDate),
        eventName: req.body.eventName || null,
        eventLocation: req.body.eventLocation || null,
        distanceTarget: req.body.distanceTarget || null,
        timeTargetSeconds: req.body.timeTargetSeconds || null,
        healthTarget: req.body.healthTarget || null,
        weeklyRunTarget: req.body.weeklyRunTarget || null,
        targetWeightKg: req.body.targetWeightKg || null,
        startingWeightKg: req.body.startingWeightKg || null,
        // Injury Recovery fields
        injuryBodyPart: req.body.injuryBodyPart || null,
        injuryDate: req.body.injuryDate || null,
        injurySeverity: req.body.injurySeverity || null,
        injuryNotes: req.body.injuryNotes || null,
        injurySide: req.body.injurySide || null,
      };

      // An unreadable date keeps the one already saved instead of wiping it or failing the update.
      if (updateData.targetDate === undefined) {
        if (req.body.targetDate) console.warn(`[PUT /api/goals/:id] Unreadable targetDate ${JSON.stringify(req.body.targetDate)}, keeping the saved one`);
        delete updateData.targetDate;
      }

      // Handle completion / status fields sent by the app
      if (req.body.isCompleted === true) {
        updateData.status = 'completed';
        updateData.completedAt = req.body.completedAt ? new Date(req.body.completedAt) : new Date();
      } else if (req.body.isActive === false) {
        updateData.status = 'abandoned';
      } else if (req.body.isActive === true) {
        updateData.status = 'active';
      }

      if (req.body.currentProgress != null) {
        updateData.progressPercent = Math.round(req.body.currentProgress);
      }

      // Persist related run session IDs (linked runs for this goal)
      if (Array.isArray(req.body.relatedRunSessionIds)) {
        updateData.relatedRunSessionIds = req.body.relatedRunSessionIds;
      }

      const rawGoal = await storage.updateGoal(req.params.id, updateData);
      if (!rawGoal) {
        return res.status(404).json({ error: "Goal not found" });
      }
      
      // Transform response to match Android app's expected format
      const goal = {
        id: rawGoal.id,
        userId: rawGoal.userId,
        type: rawGoal.type,
        title: rawGoal.title,
        description: rawGoal.description,
        notes: rawGoal.notes,
        targetDate: rawGoal.targetDate?.toISOString().split('T')[0],
        eventName: rawGoal.eventName,
        eventLocation: rawGoal.eventLocation,
        distanceTarget: rawGoal.distanceTarget,
        timeTargetSeconds: rawGoal.timeTargetSeconds,
        healthTarget: rawGoal.healthTarget,
        weeklyRunTarget: rawGoal.weeklyRunTarget,
        targetWeightKg: (rawGoal as any).targetWeightKg ?? null,
        startingWeightKg: (rawGoal as any).startingWeightKg ?? null,
        currentProgress: rawGoal.progressPercent ?? 0,
        isActive: rawGoal.status === 'active',
        isCompleted: !!rawGoal.completedAt,
        relatedRunSessionIds: (rawGoal as any).relatedRunSessionIds ?? [],
        createdAt: rawGoal.createdAt?.toISOString(),
        updatedAt: rawGoal.updatedAt?.toISOString(),
        completedAt: rawGoal.completedAt?.toISOString(),
      };

      res.json(goal);
    } catch (error: any) {
      console.error("Update goal error:", error);
      res.status(500).json({ error: "Failed to update goal" });
    }
  });

  app.delete("/api/goals/:id", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const existingGoal = await storage.getGoal(req.params.id);
      if (!existingGoal) {
        return res.status(404).json({ error: "Goal not found" });
      }
      if (existingGoal.userId !== req.user!.userId) {
        return res.status(403).json({ error: "Forbidden" });
      }

      await storage.deleteGoal(req.params.id);
      res.status(204).send(); // No Content - standard for DELETE success
    } catch (error: any) {
      console.error("Delete goal error:", error);
      res.status(500).json({ error: "Failed to delete goal" });
    }
  });

  // ==================== EVENTS ENDPOINTS ====================
  
  app.get("/api/events/grouped", async (req: Request, res: Response) => {
    try {
      const events = await storage.getEvents();
      // Group by country
      const grouped: Record<string, any[]> = {};
      events.forEach(event => {
        if (!grouped[event.country]) {
          grouped[event.country] = [];
        }
        grouped[event.country].push(event);
      });
      res.json(grouped);
    } catch (error: any) {
      console.error("Get events error:", error);
      res.status(500).json({ error: "Failed to get events" });
    }
  });

  // ==================== NOTIFICATIONS ENDPOINTS ====================
  
  app.get("/api/notifications", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = String(req.query.userId || req.user?.userId);
      const notifications = await storage.getUserNotifications(userId);
      res.json(notifications);
    } catch (error: any) {
      console.error("Get notifications error:", error);
      res.status(500).json({ error: "Failed to get notifications" });
    }
  });

  app.put("/api/notifications/:id/read", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      await storage.markNotificationRead(req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Mark notification read error:", error);
      res.status(500).json({ error: "Failed to mark as read" });
    }
  });

  app.put("/api/notifications/mark-all-read", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      await storage.markAllNotificationsRead(req.user!.userId);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Mark all notifications read error:", error);
      res.status(500).json({ error: "Failed to mark all as read" });
    }
  });

  app.delete("/api/notifications/:id", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      await storage.deleteNotification(req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Delete notification error:", error);
      res.status(500).json({ error: "Failed to delete notification" });
    }
  });

  // ==================== NOTIFICATION PREFERENCES ====================
  
  app.get("/api/notification-preferences/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const prefs = await storage.getNotificationPreferences(req.params.userId);
      res.json(prefs || {});
    } catch (error: any) {
      console.error("Get notification preferences error:", error);
      res.status(500).json({ error: "Failed to get preferences" });
    }
  });

  app.put("/api/notification-preferences/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const prefs = await storage.updateNotificationPreferences(req.params.userId, req.body);
      res.json(prefs);
    } catch (error: any) {
      console.error("Update notification preferences error:", error);
      res.status(500).json({ error: "Failed to update preferences" });
    }
  });

  // ==================== LIVE SESSIONS ====================

  // POST /api/live-sessions — creates a new live tracking session
  app.post("/api/live-sessions", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const { runnerName } = req.body;
      const { randomBytes } = await import("node:crypto");
      const { generateInviteCode } = await import("./invite-code-generator");
      
      const observeToken = randomBytes(32).toString("hex");
      const inviteCode = generateInviteCode(); // Generate a shareable 8-char code for this session

      const session = await storage.createLiveSession({
        userId,
        runnerName: runnerName || "Runner",
        isActive: true,
        startedAt: new Date(),
        observeToken,
        inviteCode, // Store the invite code on the session for lookup
      });

      // Return session ID + invite code so runner can share it in-app
      // This is the same code that will be in the email invite links
      return res.json({ 
        id: session.id, 
        success: true,
        inviteCode: session.inviteCode, // ← NEW: Include code for in-app sharing
      });
    } catch (err: any) {
      console.error("[live-sessions] create failed:", err);
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  // A live session only ever gets isActive=false from the runner's phone at stop/cancel. If that
  // phone dies mid-run (battery, force-kill) the session stays "live" forever and observers
  // poll frozen numbers indefinitely. Both observer read paths call this: a session that has
  // started but hasn't synced in 10 min, or was created but never started within 2 h, is
  // marked ended on read. Paused runs keep syncing nothing, but the runner sends isPaused=true
  // first, so a paused session is exempt from the 10-min rule until it resumes.
  const STALE_RUNNING_MS = 10 * 60 * 1000;
  const STALE_NEVER_STARTED_MS = 2 * 60 * 60 * 1000;
  async function resolveStaleLiveSession<T extends { id: string; isActive: boolean | null; hasStarted: boolean | null; isPaused?: boolean | null; lastSyncedAt: Date | null }>(session: T): Promise<T> {
    if (!session.isActive || !session.lastSyncedAt) return session;
    const idleMs = Date.now() - new Date(session.lastSyncedAt).getTime();
    const stale = session.hasStarted
      ? (!session.isPaused && idleMs > STALE_RUNNING_MS)
      : idleMs > STALE_NEVER_STARTED_MS;
    if (!stale) return session;
    console.log(`[Live Sessions] Session ${session.id} idle ${Math.round(idleMs / 60000)} min (hasStarted=${session.hasStarted}) — marking ended`);
    const updated = await storage.updateLiveSession(session.id, { isActive: false, isPaused: false });
    // updateLiveSession bumps lastSyncedAt; keep the original so clients can still show
    // "last update X min ago" for the abandoned run.
    return updated ? { ...session, ...updated, lastSyncedAt: session.lastSyncedAt } : { ...session, isActive: false };
  }

  // optionalAuthMiddleware (not authMiddleware): non-registered email/token observers poll this
  // with no token and must still be served. It's needed so that req.user is actually populated
  // for signed-in callers — without it the "user ID for authenticated observers" branch below
  // never fired, everyone was keyed by IP, and the RUNNER's own 10 s observer-count poll
  // counted them as a watcher of their own run.
  app.get("/api/live-sessions/:sessionId", optionalAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { recordObserverActivity, getObserverCount } = await import("./observer-tracking");

      const sessionId = req.params.sessionId;
      const rawSession = await storage.getLiveSession(sessionId);
      if (!rawSession) {
        return res.status(404).json({ error: "Session not found" });
      }
      const session = await resolveStaleLiveSession(rawSession);

      // Track observer activity (passive counting based on polling)
      // Use client IP as unique identifier for non-authenticated observers,
      // or user ID for authenticated observers (if available). The runner polling their
      // own session (for the "N watching" pill) is not an observer.
      const clientId = req.user?.userId || req.ip || "unknown";
      const isRunnerSelfPoll = !!req.user?.userId && req.user.userId === session.userId;
      const observerCount = isRunnerSelfPoll
        ? getObserverCount(sessionId)
        : recordObserverActivity(sessionId, clientId);

      // Enrich response with route polyline if this is a routed run
      let responseSession: any = session;
      if (session.routeId) {
        try {
          const route = await storage.getRoute(session.routeId);
          if (route && (route as any).polyline) {
            // Add polyline to response (snake_case for consistency)
            responseSession = {
              ...session,
              routePolyline: (route as any).polyline,
            };
          }
        } catch (err) {
          console.warn(`[Live Sessions] Failed to fetch route polyline for route ${session.routeId}:`, err);
        }
      }

      // Add current observer count to response
      responseSession.observer_count = observerCount;

      res.json(responseSession);
    } catch (error: any) {
      console.error("Get live session error:", error);
      res.status(500).json({ error: "Failed to get session" });
    }
  });

  app.get("/api/users/:userId/live-session", async (req: Request, res: Response) => {
    try {
      const session = await storage.getUserLiveSession(req.params.userId);
      res.json(session || null);
    } catch (error: any) {
      console.error("Get user live session error:", error);
      res.status(500).json({ error: "Failed to get session" });
    }
  });

  app.put("/api/live-sessions/sync", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { sessionId, currentLat, currentLng, gpsPoint, ...otherData } = req.body;
      
      if (sessionId) {
        // Extract GPS point from request (could be 'gpsPoint' or 'currentLat/currentLng')
        let gpsPointToAppend = null;
        if (gpsPoint) {
          gpsPointToAppend = gpsPoint;
        } else if (currentLat !== undefined && currentLng !== undefined) {
          gpsPointToAppend = {
            lat: currentLat,
            lng: currentLng,
            timestamp: Date.now(),
          };
        }

        // Recent coaching cues for observers — accept only a well-formed, bounded list so a
        // client can't grow the jsonb column without limit.
        if (otherData.recentCoachingNotes !== undefined) {
          const raw = Array.isArray(otherData.recentCoachingNotes) ? otherData.recentCoachingNotes : [];
          otherData.recentCoachingNotes = raw
            .filter((n: any) => n && typeof n.message === 'string' && n.message.trim())
            .slice(-10)
            .map((n: any) => ({
              time: typeof n.time === 'number' && Number.isFinite(n.time) ? Math.max(0, Math.round(n.time)) : 0,
              message: String(n.message).slice(0, 600),
            }));
        }

        // Update session with GPS accumulation
        const session = await storage.updateLiveSessionWithGpsAccumulation(
          sessionId,
          gpsPointToAppend,
          {
            ...otherData,
            currentLat: currentLat ?? undefined,
            currentLng: currentLng ?? undefined,
          }
        );

        if (!session) {
          return res.status(404).json({ error: "Session not found" });
        }

        // Enrich response with route polyline if this is a routed run
        let responseSession = session;
        if (session.routeId) {
          try {
            const route = await storage.getRoute(session.routeId);
            if (route && (route as any).polyline) {
              // Add polyline to response (snake_case for consistency)
              responseSession = {
                ...session,
                routePolyline: (route as any).polyline,
              };
            }
          } catch (err) {
            console.warn(`[Live Sessions] Failed to fetch route polyline for route ${session.routeId}:`, err);
          }
        }

        res.json(responseSession);
      } else {
        const session = await storage.createLiveSession({
          ...otherData,
          userId: req.user!.userId,
        });
        res.json(session);
      }
    } catch (error: any) {
      console.error("Sync live session error:", error);
      res.status(500).json({ error: "Failed to sync session" });
    }
  });

  app.post("/api/live-sessions/end-by-key", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { sessionKey } = req.body;
      await storage.endLiveSession(sessionKey);
      res.json({ success: true });
    } catch (error: any) {
      console.error("End live session error:", error);
      res.status(500).json({ error: "Failed to end session" });
    }
  });

  // Invite observer to watch a live run session
  app.post("/api/live-sessions/:sessionId/invite-observer", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { sessionId } = req.params;
      // runnerId comes from the authenticated session, NOT the request body
      const runnerId = req.user!.userId;
      const { friendId, email } = req.body;

      // Validate session exists and belongs to the authenticated runner
      const session = await storage.getLiveSession(sessionId);
      if (!session) {
        return res.status(404).json({ error: "Session not found" });
      }
      if (session.userId !== runnerId) {
        return res.status(403).json({ error: "Unauthorized: session does not belong to this user" });
      }

      // Get runner info
      const runner = await storage.getUser(runnerId);
      if (!runner) {
        return res.status(500).json({ error: "Runner not found" });
      }

      const notificationService = await import("./notification-service");
      const emailService = await import("./email-service");

      // Every invitation email must carry the 8-char session code (product rule, 2026-09-20).
      // Sessions created by current clients always have one; older/odd rows may not, and the
      // friend-email path used to pass "" silently in that case.
      const ensureSessionInviteCode = async (): Promise<string> => {
        if (session.inviteCode) return session.inviteCode;
        const { generateInviteCode } = await import("./invite-code-generator");
        const code = generateInviteCode();
        await storage.updateLiveSession(sessionId, { inviteCode: code } as any);
        session.inviteCode = code;
        console.log(`[Live Sessions] Session ${sessionId} had no invite code — generated ${code}`);
        return code;
      };

      // FLOW 1: Invite registered friend
      if (friendId) {
        // Validate friendship
        const isFriend = await storage.checkFriendship(runnerId, friendId);
        if (!isFriend) {
          return res.status(403).json({ error: "Users are not friends" });
        }

        // Invite observer
        const updatedSession = await storage.inviteObserver(sessionId, friendId);
        if (!updatedSession) {
          return res.status(500).json({ error: "Failed to invite observer" });
        }

        // Get friend's info for notification and email
        const friend = await storage.getUser(friendId);
        if (!friend) {
          return res.status(500).json({ error: "Friend not found" });
        }

        // Send push notification to friend — data-only so onMessageReceived fires in all states
        const pushSent = await notificationService.sendFirebasePush(
          friendId,
          `${runner.name} invited you to watch their run`,
          "Tap to watch live",
          {
            type: "live_run_invite",
            sessionId,
            runnerId,
            runnerName: runner.name || "A runner",
            routeId: session.routeId || "",
            hasStarted: session.hasStarted ? "true" : "false",
          },
          true
        );

        // Also send email notification to friend if they have an email on file
        let emailSent = false;
        if (friend.email) {
          emailSent = await emailService.sendFriendLiveRunInvitationEmail(
            friend.email,
            friend.name || "Friend",
            runner.name || "A runner",
            sessionId,
            await ensureSessionInviteCode()
          );
        }

        console.log(`[Live Sessions] Invited friend ${friendId} to watch ${runnerId}'s run (session ${sessionId}). Push: ${pushSent}, Email: ${emailSent}`);

        return res.json({ success: true, type: "registered", pushSent, emailSent });
      }

      // FLOW 2: Invite non-registered user via email
      else if (email) {
        const trimmedEmail = email.toLowerCase().trim();

        // Validate email format
        if (!trimmedEmail.includes("@")) {
          return res.status(400).json({ error: "Invalid email address" });
        }

        // Check if email belongs to a registered user who is also a friend
        const existingUser = await storage.getUserByEmail(trimmedEmail);
        if (existingUser) {
          const isFriend = await storage.checkFriendship(runnerId, existingUser.id);
          if (isFriend) {
            // Registered friend — invite via the session observer list and send push + email
            const updatedSession = await storage.inviteObserver(sessionId, existingUser.id);
            if (!updatedSession) {
              return res.status(500).json({ error: "Failed to invite observer" });
            }

            // Send push notification — data-only so onMessageReceived fires in all states
            const pushSent = await notificationService.sendFirebasePush(
              existingUser.id,
              `${runner.name} invited you to watch their run`,
              "Tap to watch live",
              {
                type: "live_run_invite",
                sessionId,
                runnerId,
                runnerName: runner.name || "A runner",
                routeId: session.routeId || "",
                hasStarted: session.hasStarted ? "true" : "false",
              },
              true
            );

            // Also send email to the friend
            const emailSent = await emailService.sendFriendLiveRunInvitationEmail(
              trimmedEmail,
              existingUser.name || "Friend",
              runner.name || "A runner",
              sessionId,
              await ensureSessionInviteCode()
            );

            console.log(`[Live Sessions] Invited registered friend ${existingUser.id} (${trimmedEmail}) via email lookup. Push: ${pushSent}, Email: ${emailSent}`);

            return res.json({ success: true, type: "registered", pushSent, emailSent });
          }
          // Registered but not a friend — fall through and send them an email invitation anyway.
          // This covers cases like a runner inviting their own secondary account or a new user
          // they haven't connected with yet on the platform.
          console.log(`[Live Sessions] ${trimmedEmail} is registered but not a friend of ${runnerId} — sending email invitation instead`);
        }

        // Email is not registered (or is registered but not yet a friend) — create invitation
        const invitation = await storage.createObserverInvitation({
          sessionId,
          runnerId,
          email: trimmedEmail,
        });

        // Send invitation email
        const emailSent = await emailService.sendObserverInvitationEmail(
          trimmedEmail,
          runner.name || "A runner",
          sessionId,
          invitation.token,
          invitation.inviteCode // Include short code
        );

        console.log(`[Live Sessions] Sent email invitation to ${trimmedEmail} for session ${sessionId} (code: ${invitation.inviteCode}). Email sent: ${emailSent}, registered: ${!!existingUser}`);

        return res.json({
          success: true,
          type: "email",
          emailSent,
          invitationToken: invitation.token,
          inviteCode: invitation.inviteCode, // Return short code to client
        });
      } else {
        return res.status(400).json({ error: "friendId or email is required" });
      }
    } catch (error: any) {
      console.error("Invite observer error:", error);
      res.status(500).json({ error: "Failed to invite observer" });
    }
  });

  // Validate observer invitation token and get session status
  // Used by non-registered observers to check if they can watch a live run.
  // Accepts the same identifiers as GET /api/observe/:code below (Android calls this one, iOS
  // calls that one): the 8-character invite code the emails tell the recipient to type — which
  // may be session-level (registered-friend emails use session.inviteCode) or invitation-level
  // (non-registered emails use invitation.inviteCode) — or the legacy 64-char token. Previously
  // this only matched the 64-char token column, so every emailed 8-char code, and the
  // airuncoach://observe/{code} deep link carrying it, failed on Android with "Invalid
  // invitation token".
  app.post("/api/observer-invitations/validate", async (req: Request, res: Response) => {
    try {
      const { token } = req.body;

      if (!token || typeof token !== "string") {
        return res.status(400).json({ error: "Token is required" });
      }

      const { isValidInviteCodeFormat, normalizeInviteCode } = await import("./invite-code-generator");
      const { checkRateLimit } = await import("./rate-limit");

      let session: Awaited<ReturnType<typeof storage.getLiveSession>> = undefined;
      let invitation: Awaited<ReturnType<typeof storage.getObserverInvitation>> = undefined;

      if (isValidInviteCodeFormat(token)) {
        const normalized = normalizeInviteCode(token);
        const clientIp = req.ip || req.connection.remoteAddress || "unknown";
        if (checkRateLimit(clientIp, normalized)) {
          return res.status(429).json({ error: "Too many attempts. Please try again later." });
        }
        session = await storage.getLiveSessionByInviteCode(normalized);
        if (!session) {
          invitation = await storage.getObserverInvitationByCode(normalized);
        }
      } else {
        invitation = await storage.getObserverInvitation(token);
      }

      if (!session && !invitation) {
        return res.status(404).json({ error: "Invalid invitation token" });
      }

      // Check if token has expired (invitation-based codes only)
      if (invitation?.expiresAt && new Date(invitation.expiresAt) < new Date()) {
        return res.status(410).json({ error: "Invitation token has expired" });
      }

      // Get the live session
      if (!session && invitation) {
        session = await storage.getLiveSession(invitation.sessionId);
      }
      if (!session) {
        return res.status(404).json({ error: "Session not found" });
      }
      session = await resolveStaleLiveSession(session);

      // Check session status
      // isActive = false means the run has finished
      if (!session.isActive) {
        return res.status(410).json({
          error: "Sorry, this live run session has ended",
          status: "ended",
          sessionId: session.id,
        });
      }

      // Get runner info for display
      const runner = await storage.getUser(session.userId);

      // Mark invitation as viewed if not already (session-level codes have no invitation row)
      if (invitation && !invitation.viewedAt) {
        await storage.updateObserverInvitation(invitation.id, {
          viewedAt: new Date(),
        });
      }

      // Return session info for the observer
      return res.json({
        success: true,
        sessionId: session.id,
        runnerId: session.userId,
        runnerName: runner?.name || "A runner",
        hasStarted: session.hasStarted,
        status: session.hasStarted ? "running" : "waiting",
      });
    } catch (error: any) {
      console.error("Validate observer invitation error:", error);
      res.status(500).json({ error: "Failed to validate invitation" });
    }
  });

  // Invite a registered friend to join a group run session (sends push notification)
  app.post("/api/live-sessions/:sessionId/invite-participant", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { sessionId } = req.params;
      const runnerId = req.user!.userId;
      const { participantId } = req.body;

      if (!participantId) {
        return res.status(400).json({ error: "participantId is required" });
      }

      // Validate session exists and belongs to the authenticated runner
      const session = await storage.getLiveSession(sessionId);
      if (!session) {
        return res.status(404).json({ error: "Session not found" });
      }
      if (session.userId !== runnerId) {
        return res.status(403).json({ error: "Unauthorized: session does not belong to this user" });
      }

      // Validate friendship
      const isFriend = await storage.checkFriendship(runnerId, participantId);
      if (!isFriend) {
        return res.status(403).json({ error: "Users are not friends" });
      }

      // Get runner info for notification
      const runner = await storage.getUser(runnerId);
      if (!runner) {
        return res.status(500).json({ error: "Runner not found" });
      }

      const notificationService = await import("./notification-service");

      // Send push notification to participant
      const pushSent = await notificationService.sendFirebasePush(
        participantId,
        `${runner.name || "A runner"} invited you to join their group run`,
        "Tap to join their live run",
        {
          type: "group_run_invite",
          sessionId,
          runnerId,
          runnerName: runner.name || "A runner",
          routeId: session.routeId || "",
          hasStarted: session.hasStarted ? "true" : "false",
        }
      );

      console.log(`[Group Run] Invited participant ${participantId} to join ${runnerId}'s run (session ${sessionId}). Push sent: ${pushSent}`);

      return res.json({ success: true, pushSent });
    } catch (error: any) {
      console.error("Invite participant error:", error);
      res.status(500).json({ error: "Failed to invite participant" });
    }
  });

  // Public endpoint for non-registered observers to access live sessions
  // Accepts either a 64-char token (legacy) or 8-char short code (new)
  // Human-facing landing page behind the https link in every observer invitation email
  // (https://airuncoach.live/observe/{code}). Mail clients such as Gmail ignore custom-scheme
  // hrefs, so the email button can't be airuncoach://observe/{code} directly; this page shows
  // the runner + the 8-char code prominently, offers an "Open in app" button that DOES use
  // the custom scheme (user-initiated taps from a web page are honoured), and store links.
  // Never leaks anything beyond what the invitation email already contains.
  app.get("/observe/:code", async (req: Request, res: Response) => {
    const { code } = req.params;
    const { isValidInviteCodeFormat, normalizeInviteCode } = await import("./invite-code-generator");
    const esc = (v: string) => v.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] as string));
    let runnerName = "A runner";
    let status: "waiting" | "running" | "ended" | "invalid" = "invalid";
    let displayCode = code;
    try {
      let session: Awaited<ReturnType<typeof storage.getLiveSession>> = undefined;
      if (isValidInviteCodeFormat(code)) {
        const normalized = normalizeInviteCode(code);
        displayCode = normalized;
        session = await storage.getLiveSessionByInviteCode(normalized);
        if (!session) {
          const invitation = await storage.getObserverInvitationByCode(normalized);
          if (invitation) session = await storage.getLiveSession(invitation.sessionId);
        }
      } else {
        const invitation = await storage.getObserverInvitation(code);
        if (invitation) session = await storage.getLiveSession(invitation.sessionId);
      }
      if (session) {
        session = await resolveStaleLiveSession(session);
        const runner = await storage.getUser(session.userId);
        runnerName = runner?.name || runnerName;
        status = !session.isActive ? "ended" : session.hasStarted ? "running" : "waiting";
      }
    } catch (error: any) {
      console.error("Observe landing page error:", error);
    }
    const appLink = `airuncoach://observe/${encodeURIComponent(displayCode)}`;
    const statusLine = status === "running" ? `${esc(runnerName)} is running right now.`
      : status === "waiting" ? `${esc(runnerName)} hasn't started yet — you're set to watch as soon as they do.`
      : status === "ended" ? `This live run has finished.`
      : `We couldn't find a live run for this code.`;

    // Normally this URL opens the web live viewer (client/src/pages/ObserveLive.tsx), so a
    // friend can watch in the browser without installing anything. It's the SPA's index.html
    // with this run's title/description swapped into the link-preview tags, so a link pasted
    // into WhatsApp/iMessage still reads "Watch Daniel's live run". The static page below is
    // the fallback when no web build is present (local dev without `vite build`).
    const webIndexPath = path.resolve(process.cwd(), "dist", "public", "index.html");
    if (fs.existsSync(webIndexPath)) {
      try {
        const title = esc(`Watch ${runnerName}'s live run — Ai Run Coach`);
        const description = esc(status === "invalid"
          ? "Follow a runner live on Ai Run Coach — no app needed."
          : `${statusLine.replace(/&#39;/g, "'").replace(/&amp;/g, "&")} Follow along live in your browser — no app needed.`);
        const html = (await fs.promises.readFile(webIndexPath, "utf-8"))
          .replace(/<title>[^<]*<\/title>/, "")
          .replace(/(<meta (?:property|name)="(?:og|twitter):title" content=")[^"]*(")/g, `$1${title}$2`)
          .replace(/(<meta (?:property|name)="(?:og|twitter):description" content=")[^"]*(")/g, `$1${description}$2`)
          .replace("</head>", `<title>${title}</title><meta name="robots" content="noindex"></head>`);
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        return res.send(html);
      } catch (error: any) {
        console.error("Observe landing page: failed to serve web viewer, using fallback:", error);
      }
    }

    res.setHeader("Content-Type", "text/html");
    res.send(`<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Watch ${esc(runnerName)}'s live run — Ai Run Coach</title>
<style>body{margin:0;background:#0A0A1A;color:#fff;font-family:-apple-system,Segoe UI,Arial,sans-serif}
.wrap{max-width:560px;margin:0 auto;padding:32px 20px}.hero{background:linear-gradient(135deg,#00D4FF,#0099CC);color:#0A0A1A;border-radius:12px;padding:28px;text-align:center;font-weight:800;letter-spacing:2px;text-transform:uppercase}
.code{background:#1a1a2e;border-radius:10px;padding:18px;text-align:center;font-family:monospace;font-size:30px;font-weight:700;letter-spacing:6px;color:#00D4FF;margin:20px 0}
.btn{display:block;text-align:center;background:#00D4FF;color:#0A0A1A;font-weight:700;padding:14px 20px;border-radius:999px;text-decoration:none;margin:12px 0;text-transform:uppercase;letter-spacing:1px}
.btn.alt{background:#1a1a2e;color:#fff}p,li{color:#94a3b8;line-height:1.6}ol{padding-left:20px}</style></head>
<body><div class="wrap"><div class="hero">🏃 Live Run Invite</div>
<h2 style="margin:24px 0 8px">Watch ${esc(runnerName)}'s run live</h2><p>${statusLine}</p>
${status === "invalid" ? "" : `<p><strong>Your 8-character invite code</strong></p><div class="code">${esc(displayCode)}</div>
<a class="btn" href="${appLink}">Open in Ai Run Coach</a>
<p>If nothing happens, the app isn't installed yet — grab it, then enter the code above:</p>
<a class="btn alt" href="https://apps.apple.com/nz/app/ai-run-coach/id6762181649">App Store (iPhone)</a>
<a class="btn alt" href="https://play.google.com/store/apps/details?id=live.airuncoach.airuncoach">Google Play (Android)</a>
<ol><li>Open Ai Run Coach</li><li>On the login screen (or Live Share), tap “Observe Live Run”</li><li>Enter the code <strong>${esc(displayCode)}</strong></li></ol>`}
<p style="font-size:12px;color:#64748b;margin-top:32px">Ai Run Coach — Your personal running coach</p></div></body></html>`);
  });

  app.get("/api/observe/:code", async (req: Request, res: Response) => {
    try {
      const { code } = req.params;
      const { checkRateLimit } = await import("./rate-limit");
      const { isValidInviteCodeFormat, normalizeInviteCode } = await import("./invite-code-generator");

      let session = undefined;
      let invitation = undefined;

      // Check if it's a short invite code (8 chars, no ambiguous chars) or a legacy token
      if (isValidInviteCodeFormat(code)) {
        // It's a short invite code — look it up with rate limiting
        const normalized = normalizeInviteCode(code);
        
        // Get client IP for rate limiting
        const clientIp = req.ip || req.connection.remoteAddress || "unknown";
        
        // Check rate limit
        if (checkRateLimit(clientIp, normalized)) {
          return res.status(429).json({
            error: "Too many attempts",
            message: "You've made too many attempts. Please try again later.",
            retryAfter: 60,
          });
        }

        // Try to find code at session level first (runner shared directly)
        session = await storage.getLiveSessionByInviteCode(normalized);
        
        // Fall back to invitation level (for email invites)
        if (!session) {
          invitation = await storage.getObserverInvitationByCode(normalized);
        }
      } else if (code.length === 64) {
        // It's a 64-character token (legacy format)
        invitation = await storage.getObserverInvitation(code);
      } else {
        return res.status(400).json({ error: "Invalid invite code or token format" });
      }

      // Resolve session from either direct code or invitation
      if (!session && invitation) {
        session = await storage.getLiveSession(invitation.sessionId);
      }

      if (!session) {
        return res.status(404).json({ error: "Invalid or expired link" });
      }
      session = await resolveStaleLiveSession(session);

      // Check if token/invitation is expired (only for invitation-based codes)
      if (invitation && invitation.expiresAt && invitation.expiresAt < new Date()) {
        return res.status(410).json({
          error: "Link expired",
          isExpired: true,
          message: "This invite link has expired. Please ask the runner to send a new invite.",
        });
      }

      // live_run_sessions.runner_name isn't always set by the runner's phone; fall back to the
      // account name, as the /observe/:code landing page does.
      const runnerName = session.runnerName || (await storage.getUser(session.userId))?.name || null;

      // Check if session is still active. sessionId/runnerName/hasStarted let the web viewer
      // (reloaded after the finish) still show the runner's final numbers.
      if (!session.isActive) {
        return res.status(410).json({
          error: "Run session has ended",
          isExpired: true,
          message: "Sorry, this live run session has ended.",
          sessionId: session.id,
          runnerName,
          hasStarted: session.hasStarted,
        });
      }

      // Mark invitation as viewed (if invitation-based)
      if (invitation) {
        await storage.updateObserverInvitation(invitation.id, { viewedAt: new Date() });
      }

      // Track observer activity (passive counting)
      const { recordObserverActivity } = await import("./observer-tracking");
      const clientId = req.ip || req.connection.remoteAddress || "unknown";
      const observerCount = recordObserverActivity(session.id, clientId);

      // Return session data for observer
      res.json({
        sessionData: {
          ...session,
          runnerName,
          observer_count: observerCount, // Include live observer count
        },
        isExpired: false,
        inviteCode: (invitation?.inviteCode) || (session as any).inviteCode, // Include the code for reference
      });
    } catch (error: any) {
      console.error("Get observe session error:", error);
      res.status(500).json({ error: "Failed to load session" });
    }
  });

  // ==================== GROUP RUNS ====================
  
  app.get("/api/group-runs", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;

      // Get all group runs the user is involved with (hosted or participating)
      const participantRunIds = await db
        .select({ groupRunId: groupRunParticipants.groupRunId })
        .from(groupRunParticipants)
        .where(eq(groupRunParticipants.userId, userId));
      const participantRunIdSet = new Set(participantRunIds.map(r => r.groupRunId));

      const allGroupRuns = await db.select().from(groupRuns);
      const relevantRuns = allGroupRuns
        .filter(run => run.hostUserId === userId || participantRunIdSet.has(run.id))
        .sort((a, b) => {
          const aTime = a.plannedStartAt ? new Date(a.plannedStartAt).getTime() : Infinity;
          const bTime = b.plannedStartAt ? new Date(b.plannedStartAt).getTime() : Infinity;
          return aTime - bTime;
        });

      // Build properly formatted response for each run
      const formatted = await Promise.all(relevantRuns.map(run => buildGroupRunResponse(run.id, userId)));
      const validRuns = formatted.filter(Boolean);

      res.json({
        groupRuns: validRuns,
        count: validRuns.length,
        total: validRuns.length,
      });
    } catch (error: any) {
      console.error("Get group runs error:", error);
      res.status(500).json({ error: "Failed to get group runs" });
    }
  });

  app.get("/api/group-runs/:id", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const gr = await storage.getGroupRun(req.params.id);
      if (!gr) return res.status(404).json({ error: "Group run not found" });
      res.json(await buildGroupRunResponse(gr.id, req.user!.userId));
    } catch (error: any) {
      console.error("Get group run error:", error);
      res.status(500).json({ error: "Failed to get group run" });
    }
  });

  // This is the single POST /api/group-runs handler — two other duplicate registrations of
  // this and most other group-run routes existed further down the file (from earlier
  // development passes that never removed the prior implementation) and were shadowed by
  // this one the whole time, since Express resolves duplicate route registrations by
  // first-registered match with no warning. Cleaned up: see git history around 2026-08-13
  // for the removed duplicates and what they diverged on (some legitimate fixes had ended up
  // stranded in the dead copies — e.g. the group-run-start notification and the completedAt
  // field on /complete, both restored here/nearby — so if this route ever needs a matching
  // duplicate check again, grep first).
  app.post("/api/group-runs", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const {
        name, description, meetingPoint, meetingLat, meetingLng,
        distance, dateTime, maxParticipants = 10, isPublic = true
      } = req.body;
      const creatorId = req.user!.userId;
      if (!name || !distance || !dateTime) {
        return res.status(400).json({ error: 'Missing required fields: name, distance, dateTime' });
      }
      if (new Date(dateTime) <= new Date()) {
        return res.status(400).json({ error: 'Date/time must be in the future' });
      }
      if (distance <= 0 || distance > 100) {
        return res.status(400).json({ error: 'Distance must be between 0 and 100 km' });
      }
      const inviteToken = `GR${Date.now().toString(36).toUpperCase()}`;
      const groupRun = await storage.createGroupRun({
        hostUserId: creatorId,
        title: name,
        // Column is NOT NULL DEFAULT '' — an explicit null (blank description, which the
        // create screens allow) made every such create fail with a 500.
        description: typeof description === "string" ? description : "",
        meetingPoint: meetingPoint || null,
        meetingLat: meetingLat ? parseFloat(meetingLat) : null,
        meetingLng: meetingLng ? parseFloat(meetingLng) : null,
        targetDistance: parseFloat(distance),
        plannedStartAt: new Date(dateTime),
        maxParticipants: maxParticipants ? parseInt(maxParticipants) : 10,
        isPublic: isPublic !== false,
        inviteToken,
        // 'upcoming' is the column default and the value iOS filters its Upcoming tab / edit
        // gate on; this used to insert 'pending', which hid every new run from iOS. Android
        // only compares run status against 'active'/'completed', so it's unaffected.
        // State machine: upcoming → active (POST /start) → completed (all participants linked).
        status: 'upcoming',
        mode: 'route'
      });
      // Auto-join creator as organiser
      await db.insert(groupRunParticipants).values({
        groupRunId: groupRun.id,
        userId: creatorId,
        role: 'organiser',
        invitationStatus: 'accepted',
        joinedAt: new Date(),
      });
      res.status(201).json(await buildGroupRunResponse(groupRun.id, creatorId));
    } catch (error: any) {
      console.error("Create group run error:", error);
      res.status(500).json({ error: "Failed to create group run" });
    }
  });

  app.post("/api/group-runs/:id/join", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const groupRunId = req.params.id;
      const userId = req.user!.userId;
      const gr = await storage.getGroupRun(groupRunId);
      if (!gr) return res.status(404).json({ error: 'Group run not found' });

      const existing = await db.select().from(groupRunParticipants)
        .where(and(eq(groupRunParticipants.groupRunId, groupRunId), eq(groupRunParticipants.userId, userId)));

      if (existing.length > 0) {
        const participant = existing[0];
        if (participant.invitationStatus === 'accepted') {
          return res.status(409).json({ error: 'Already joined' });
        }
        if (participant.invitationStatus === 'declined') {
          return res.status(403).json({ error: 'You must be invited to join this group run' });
        }
        // Pending invitation — this call is the accept path.
        await db.update(groupRunParticipants)
          .set({ invitationStatus: 'accepted', joinedAt: new Date() })
          .where(and(eq(groupRunParticipants.groupRunId, groupRunId), eq(groupRunParticipants.userId, userId)));
        return res.json(await buildGroupRunResponse(gr.id, userId));
      }

      // No invitation record at all — group runs are invite-only, uninvited users cannot join
      // directly regardless of the run's isPublic flag (public runs are not independently
      // discoverable/joinable; the list endpoint already only returns runs a user hosts or has
      // been invited to, so reaching this state means the run ID was obtained out-of-band).
      return res.status(403).json({ error: 'You must be invited to join this group run' });
    } catch (error: any) {
      console.error("Join group run error:", error);
      res.status(500).json({ error: "Failed to join group run" });
    }
  });

  app.post("/api/group-runs/:id/invite", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const groupRunId = req.params.id;
      const { userIds } = req.body as { userIds: string[] };
      const requesterId = req.user!.userId;

      const gr = await storage.getGroupRun(groupRunId);
      if (!gr) return res.status(404).json({ error: 'Group run not found' });
      if (gr.hostUserId !== requesterId) return res.status(403).json({ error: 'Only the organiser can invite friends' });
      if (!Array.isArray(userIds) || userIds.length === 0) {
        return res.status(400).json({ error: 'userIds must be a non-empty array' });
      }

      const host = await storage.getUser(requesterId);
      const hostName = host?.name || 'Someone';
      const runName = gr.title || 'a group run';
      const plannedDate = gr.plannedStartAt
        ? new Date(gr.plannedStartAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
        : 'soon';

      const results: string[] = [];
      for (const uid of userIds) {
        const existing = await db.select().from(groupRunParticipants)
          .where(and(eq(groupRunParticipants.groupRunId, groupRunId), eq(groupRunParticipants.userId, uid)));
        if (existing.length > 0) continue;

        await db.insert(groupRunParticipants).values({
          groupRunId,
          userId: uid,
          role: 'participant',
          invitationStatus: 'pending',
          joinedAt: new Date(),
        });
        results.push(uid);

        // Push AND in-app notification (it used to be push only, so a missed banner left no trace).
        await notifyGroupRunInvite(uid, groupRunId, hostName, `${hostName} invited you to "${runName}" on ${plannedDate}`, runName);
      }

      res.json({ invited: results, groupRunId });
    } catch (error: any) {
      console.error("Invite to group run error:", error);
      res.status(500).json({ error: "Failed to invite users" });
    }
  });

  // Accept or decline a group run invitation - also supports /respond-invite legacy path
  app.post("/api/group-runs/:id/respond", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const groupRunId = req.params.id;
      const { response } = req.body as { response: 'accepted' | 'declined' };
      const userId = req.user!.userId;
      if (!['accepted', 'declined'].includes(response)) {
        return res.status(400).json({ error: "response must be 'accepted' or 'declined'" });
      }
      const existing = await db.select().from(groupRunParticipants)
        .where(and(eq(groupRunParticipants.groupRunId, groupRunId), eq(groupRunParticipants.userId, userId)));
      if (existing.length === 0) return res.status(404).json({ error: 'No invitation found for this user' });
      await db.update(groupRunParticipants)
        .set({ invitationStatus: response, ...(response === 'accepted' ? { joinedAt: new Date() } : {}) })
        .where(and(eq(groupRunParticipants.groupRunId, groupRunId), eq(groupRunParticipants.userId, userId)));
      const gr = await storage.getGroupRun(groupRunId);
      res.json(await buildGroupRunResponse(gr!.id, userId));
    } catch (error: any) {
      console.error("Respond to invitation error:", error);
      res.status(500).json({ error: "Failed to respond to invitation" });
    }
  });

  // ==================== AI ENDPOINTS (Direct OpenAI) ====================
  
  app.post("/api/ai/coach", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      const { message, context } = req.body;
      const aiService = await import("./ai-service");
      const response = await aiService.getCoachingResponse(message, context || {});
      res.json({ message: response });
    } catch (error: any) {
      console.error("AI coach error:", error);
      res.status(500).json({ error: "Failed to get AI coaching" });
    }
  });

  app.post("/api/ai/tts", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      const { text, voice, coachAccent, coachGender, coachTone } = req.body;
      const aiService = await import("./ai-service");
      const audioBuffer = await aiService.generateTTS(text, voice || "alloy", undefined, coachAccent, coachGender, coachTone);
      res.set("Content-Type", "audio/mpeg");
      res.send(audioBuffer);
    } catch (error: any) {
      console.error("AI TTS error:", error);
      res.status(500).json({ error: "Failed to generate TTS" });
    }
  });

  app.post("/api/ai/coaching", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      const { message, context } = req.body;
      const aiService = await import("./ai-service");
      const response = await aiService.getCoachingResponse(message, context || {});
      res.json({ message: response });
    } catch (error: any) {
      console.error("AI coaching error:", error);
      res.status(500).json({ error: "Failed to get coaching response" });
    }
  });

  app.post("/api/ai/run-summary", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      const { lat, lng, distance, elevationGain, elevationLoss, difficulty, activityType, targetTime, firstTurnInstruction } = req.body;
      
      // Fetch real weather from Open-Meteo
      let weatherData = null;
      try {
        const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&timezone=auto`;
        const weatherRes = await fetch(weatherUrl);
        if (weatherRes.ok) {
          const data = await weatherRes.json();
          const current = data.current;
          
          
          weatherData = {
            temp: current.temperature_2m,
            feelsLike: current.apparent_temperature,
            humidity: current.relative_humidity_2m,
            windSpeed: Math.round(current.wind_speed_10m),
            condition: weatherCodeToCondition(current.weather_code),
          };
        }
      } catch (e) {
        console.log("Weather fetch failed, continuing without weather");
      }
      
      // Build terrain analysis based on facts
      const distanceKm = distance?.toFixed(1) || '?';
      const elevGain = Math.round(elevationGain || 0);
      const elevLoss = Math.round(elevationLoss || elevationGain || 0);
      
      let terrainType = "flat";
      if (elevGain > 100) terrainType = "hilly";
      else if (elevGain > 50) terrainType = "undulating";
      
      const terrainAnalysis = `${distanceKm}km ${terrainType} circuit with ${elevGain}m climb and ${elevLoss}m descent.`;
      
      // Calculate target pace if target time provided
      let targetPace = null;
      if (targetTime && distance) {
        const totalMinutes = (targetTime.hours || 0) * 60 + (targetTime.minutes || 0) + (targetTime.seconds || 0) / 60;
        if (totalMinutes > 0) {
          const paceMinPerKm = totalMinutes / distance;
          const paceMins = Math.floor(paceMinPerKm);
          const paceSecs = Math.round((paceMinPerKm - paceMins) * 60);
          targetPace = `${paceMins}:${paceSecs.toString().padStart(2, '0')} min/km`;
        }
      }
      
      // Simple motivational statement based on difficulty
      const motivationalStatements = [
        "You've got this. One step at a time.",
        "Trust your training and enjoy the run.",
        "Every kilometre is progress. Let's go!",
        "Today is your day. Make it count.",
        "Focus, breathe, and run your best.",
      ];
      const coachAdvice = motivationalStatements[Math.floor(Math.random() * motivationalStatements.length)];
      
      res.json({
        weatherSummary: weatherData ? null : "Weather unavailable",
        terrainAnalysis,
        coachAdvice,
        targetPace,
        firstTurnInstruction: firstTurnInstruction || "Follow the highlighted route",
        warnings: [],
        temperature: weatherData?.temp,
        conditions: weatherData?.condition,
        humidity: weatherData?.humidity,
        windSpeed: weatherData?.windSpeed,
        feelsLike: weatherData?.feelsLike,
      });
    } catch (error: any) {
      console.error("AI run summary error:", error);
      res.status(500).json({ error: "Failed to get run summary" });
    }
  });

  app.post("/api/ai/pre-run-summary", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      const { route, weather } = req.body;
      const aiService = await import("./ai-service");
      const summary = await aiService.generatePreRunSummary(route, weather);
      res.json(summary);
    } catch (error: any) {
      console.error("AI pre-run summary error:", error);
      res.status(500).json({ error: "Failed to get pre-run summary" });
    }
  });

  app.post("/api/ai/elevation-coaching", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      const aiService = await import("./ai-service");
      
      // Check if run has been completed — if so, send final summary and stop coaching
      if (aiService.isRunCompleted({
        distance: req.body.distance,
        targetDistance: req.body.targetDistance,
        elapsedTime: req.body.elapsedTime,
        targetTime: req.body.targetTime
      })) {
        const finalMessage = await aiService.generateCompletionSummary(req.body);
        return res.json({ message: finalMessage, isCompletion: true });
      }
      
      const tip = await aiService.getElevationCoaching(req.body);
      res.json({ message: tip, isCompletion: false });
    } catch (error: any) {
      console.error("AI elevation coaching error:", error);
      res.status(500).json({ error: "Failed to get elevation coaching" });
    }
  });

  app.post("/api/ai/pace-update", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      const aiService = await import("./ai-service");
      
      // Check if run has been completed — if so, send final summary and stop coaching
      if (aiService.isRunCompleted({
        distance: req.body.distance,
        targetDistance: req.body.targetDistance,
        elapsedTime: req.body.elapsedTime,
        targetTime: req.body.targetTime
      })) {
        const finalMessage = await aiService.generateCompletionSummary(req.body);
        return res.json({ message: finalMessage, isCompletion: true });
      }
      
      await dropMismatchedRouteContext(req.body);
      const message = await aiService.generatePaceUpdate(req.body);
      res.json({ message, isCompletion: false });
    } catch (error: any) {
      console.error("AI pace update error:", error);
      res.status(500).json({ error: "Failed to get pace update" });
    }
  });

  app.post("/api/ai/phase-coaching", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      const aiService = await import("./ai-service");
      
      // Check if run has been completed — if so, send final summary and stop coaching
      if (aiService.isRunCompleted({
        distance: req.body.distance,
        targetDistance: req.body.targetDistance,
        elapsedTime: req.body.elapsedTime,
        targetTime: req.body.targetTime
      })) {
        const finalMessage = await aiService.generateCompletionSummary(req.body);
        return res.json({ message: finalMessage, isCompletion: true });
      }
      
      const message = await aiService.generatePhaseCoaching(req.body);
      res.json({ message, isCompletion: false });
    } catch (error: any) {
      console.error("AI phase coaching error:", error);
      res.status(500).json({ error: "Failed to get phase coaching" });
    }
  });

  app.post("/api/ai/struggle-coaching", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      const aiService = await import("./ai-service");
      
      // Check if run has been completed — if so, send final summary and stop coaching
      if (aiService.isRunCompleted({
        distance: req.body.distance,
        targetDistance: req.body.targetDistance,
        elapsedTime: req.body.elapsedTime,
        targetTime: req.body.targetTime
      })) {
        const finalMessage = await aiService.generateCompletionSummary(req.body);
        return res.json({ message: finalMessage, isCompletion: true });
      }
      
      const message = await aiService.generateStruggleCoaching(req.body);
      res.json({ message, isCompletion: false });
    } catch (error: any) {
      console.error("AI struggle coaching error:", error);
      res.status(500).json({ error: "Failed to get struggle coaching" });
    }
  });

  app.post("/api/runs/:id/ai-insights", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      // Was unauthenticated, spends OpenAI credits AND writes aiInsights back onto the run —
      // so an unauthenticated caller could both bill us and overwrite a stranger's insights.
      // Owner-only, like every other write to a run.
      const run = await getRunForOwner(req.params.id, req.user!.userId);
      if (!run) {
        return res.status(404).json({ error: "Run not found" });
      }
      // Same monthly post-run-analysis allowance as comprehensive-analysis — this endpoint
      // spends OpenAI on a summary too and was the one generator left uncounted.
      const insightsUser = await storage.getUser(req.user!.userId);
      const insightsAllowed = await checkAndEnforceLimit(res, req.user!.userId, insightsUser?.subscriptionTier, "postRunAnalyses", 1, insightsUser?.trialExpiresAt ?? null, insightsUser?.createdAt ?? null, insightsUser?.aiPlansEnabled ?? true);
      if (!insightsAllowed) return;
      const aiService = await import("./ai-service");
      const insights = await aiService.generateRunSummary({
        ...run,
        ...req.body,
        sessionType: (run as any).sessionType === "walk" ? "walk" : "run",
      }, null, run.userId);
      await storage.updateRun(req.params.id, { aiInsights: JSON.stringify(insights) });
      recordUsage(req.user!.userId, "postRunAnalyses");
      res.json(insights);
    } catch (error: any) {
      console.error("AI insights error:", error);
      res.status(500).json({ error: "Failed to get AI insights" });
    }
  });

  // ==================== WEATHER ENDPOINTS (Open-Meteo API) ====================
  
  app.get("/api/weather/current", async (req: Request, res: Response) => {
    try {
      const { lat, lng } = req.query;
      if (!lat || !lng) {
        return res.status(400).json({ error: "lat and lng are required" });
      }
      
      // Use Open-Meteo API (free, no API key required)
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m&timezone=auto`;
      
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Open-Meteo API error: ${response.status}`);
      }
      
      const data = await response.json();
      const current = data.current;
      
      
      res.json({
        temp: current.temperature_2m,
        feelsLike: current.apparent_temperature,
        humidity: current.relative_humidity_2m,
        windSpeed: Math.round(current.wind_speed_10m),
        windDirection: current.wind_direction_10m,
        condition: weatherCodeToCondition(current.weather_code),
        weatherCode: current.weather_code,
      });
    } catch (error: any) {
      console.error("Weather error:", error);
      res.status(500).json({ error: "Failed to get weather" });
    }
  });

  app.get("/api/weather/full", async (req: Request, res: Response) => {
    try {
      const { lat, lng } = req.query;
      if (!lat || !lng) {
        return res.status(400).json({ error: "lat and lng are required" });
      }
      
      // Use Open-Meteo API for full forecast
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&hourly=temperature_2m,precipitation_probability,weather_code&forecast_days=1&timezone=auto`;
      
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Open-Meteo API error: ${response.status}`);
      }
      
      const data = await response.json();
      res.json(data);
    } catch (error: any) {
      console.error("Weather error:", error);
      res.status(500).json({ error: "Failed to get weather" });
    }
  });

  // Alias for iOS app compatibility: GET /api/weather redirects to /api/weather/current
  // Supports optional lat/lng parameters; if missing, returns gracefully instead of error
  app.get("/api/weather", async (req: Request, res: Response) => {
    try {
      const { lat, lng } = req.query;
      
      // If location not provided, return null weather data (don't fail with 400)
      // iOS app should pass coordinates but can gracefully handle missing weather
      if (!lat || !lng) {
        console.warn(`[GET /api/weather] Called without location parameters (lat: ${lat}, lng: ${lng})`);
        return res.json({
          temp: null,
          feelsLike: null,
          humidity: null,
          windSpeed: null,
          windDirection: null,
          condition: null,
          weatherCode: null,
        });
      }
      
      // Fetch weather data from Open-Meteo API
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m&timezone=auto`;
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Open-Meteo API error: ${response.status}`);
      }
      
      const data = await response.json();
      const current = data.current;
      
      
      res.json({
        temp: current.temperature_2m,
        feelsLike: current.apparent_temperature,
        humidity: current.relative_humidity_2m,
        windSpeed: Math.round(current.wind_speed_10m),
        windDirection: current.wind_direction_10m,
        condition: weatherCodeToCondition(current.weather_code),
        weatherCode: current.weather_code,
      });
    } catch (error: any) {
      console.error("Weather error:", error);
      // Return null weather data on error instead of 500
      res.json({
        temp: null,
        feelsLike: null,
        humidity: null,
        windSpeed: null,
        windDirection: null,
        condition: null,
        weatherCode: null,
      });
    }
  });

  // ==================== GEOCODING (Proxy) ====================
  
  app.get("/api/geocode/reverse", async (req: Request, res: Response) => {
    try {
      const { lat, lng } = req.query;
      const response = await fetch(`https://airuncoach.live/api/geocode/reverse?lat=${lat}&lng=${lng}`);
      const data = await response.json();
      res.json(data);
    } catch (error: any) {
      console.error("Geocode error:", error);
      res.status(500).json({ error: "Failed to geocode" });
    }
  });

  // ==================== SUBSCRIPTIONS ====================

  /**
   * POST /api/subscriptions/verify-purchase
   *
   * Called by the Android app after a Google Play purchase is acknowledged, and again on
   * every app start for each active subscription (BillingManager.queryAndSyncPurchases),
   * which keeps the DB in sync after automatic renewals.
   *
   * Verification lives in google-play-billing.ts: with GOOGLE_PLAY_SERVICE_ACCOUNT_JSON
   * configured the token is checked against the Play Developer API and the *real*
   * state/expiry is applied (a cancelled-and-lapsed token no longer re-grants the tier);
   * without it we fall back to trusting the client productId with a guessed expiry, but the
   * token is still recorded so the hourly reconcile can verify it once the key is in place.
   *
   * Product ID convention:
   *   lite_monthly, lite_annual, standard_monthly, standard_annual (+ *_noaiplan_* variants)
   */
  app.post("/api/subscriptions/verify-purchase", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const { purchaseToken, productId, packageName } = req.body;

      if (!purchaseToken || !productId) {
        return res.status(400).json({ error: "purchaseToken and productId are required" });
      }

      const {
        verifyAndApplyPurchase,
        mapPlayProductIdToTier,
        PurchaseNotFoundError,
        GOOGLE_PLAY_PACKAGE_NAME,
      } = await import("./google-play-billing");

      if (!mapPlayProductIdToTier(productId)) {
        console.warn(`[Subscription] Unknown productId: ${productId} for user ${userId}`);
        return res.status(400).json({ error: `Unknown product ID: ${productId}` });
      }

      let applied;
      try {
        applied = await verifyAndApplyPurchase(userId, purchaseToken, productId, packageName || GOOGLE_PLAY_PACKAGE_NAME);
      } catch (err: any) {
        if (err instanceof PurchaseNotFoundError) {
          console.warn(`[Subscription] ${err.message} (user ${userId}, product ${productId})`);
          return res.status(400).json({ error: "Purchase could not be verified with Google Play" });
        }
        throw err;
      }

      const updatedUser = await storage.getUser(userId);
      if (!updatedUser) {
        return res.status(404).json({ error: "User not found" });
      }

      if (applied.entitled) {
        console.log(
          `[Subscription] ✅ User ${userId} (${updatedUser.email}) on ${applied.tier} ` +
          `(${applied.billingPeriod}, AI Plans ${applied.aiPlansEnabled ? "enabled" : "disabled"}) via Google Play. Token: ${purchaseToken.substring(0, 20)}...`
        );
      } else {
        console.log(
          `[Subscription] ⚠️ User ${userId} presented a ${applied.subscriptionState} Google Play token for ${productId} — not granted`
        );
      }

      // Shape is what BillingManager.kt's VerifyPurchaseResponse expects. For a non-entitled
      // token, `tier` reflects what the DB now says (may be "free") rather than the product.
      res.json({
        success: true,
        entitled: applied.entitled,
        tier: applied.entitled ? applied.tier : (updatedUser.subscriptionTier || "free"),
        billingPeriod: applied.billingPeriod ?? (productId.endsWith("annual") ? "annual" : "monthly"),
        aiPlansEnabled: applied.entitled ? applied.aiPlansEnabled : (updatedUser.aiPlansEnabled ?? true),
        subscriptionStatus: applied.entitled ? "active" : (updatedUser.subscriptionStatus || applied.subscriptionStatus),
        subscriptionState: applied.subscriptionState,
        expiresAt: applied.expiresAt ? applied.expiresAt.toISOString() : null,
        user: updatedUser,
      });
    } catch (error: any) {
      console.error("[Subscription] POST /api/subscriptions/verify-purchase error:", error);
      res.status(500).json({ error: "Failed to verify purchase" });
    }
  });

  app.get("/api/subscriptions/status", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const user = await storage.getUser(req.user!.userId);
      // Compute trial expiry — fall back to created_at + FREE_TRIAL_DAYS if column not set yet
      let trialExpiresAt = user?.trialExpiresAt ?? null;
      if (!trialExpiresAt && user?.createdAt) {
        trialExpiresAt = new Date(user.createdAt);
        (trialExpiresAt as Date).setDate((trialExpiresAt as Date).getDate() + FREE_TRIAL_DAYS);
      }
      const { isTrialExpired: checkExpired } = await import("./usage-service");
      const trialExpired = checkExpired(user?.subscriptionTier, trialExpiresAt, user?.createdAt ?? null);
      res.json({
        tier: user?.subscriptionTier || "free",
        status: trialExpired ? "trial_expired" : (user?.subscriptionStatus || "inactive"),
        entitlementType: user?.entitlementType,
        expiresAt: user?.entitlementExpiresAt,
        trialExpiresAt: trialExpiresAt?.toISOString().split("T")[0] ?? null,
        trialExpired,
        aiPlansEnabled: user?.aiPlansEnabled ?? true,
      });
    } catch (error: any) {
      console.error("Get subscription status error:", error);
      res.status(500).json({ error: "Failed to get subscription status" });
    }
  });

  // ========== APPLE APP STORE SERVER NOTIFICATIONS V2 ==========
  // Webhook endpoint for App Store purchase notifications
  // Apple POSTs to this endpoint when subscriptions are purchased, renewed, or expire
  // No authentication required — Apple doesn't send Bearer tokens
  // All validation is done via JWS signature verification

  app.post("/api/apple/server-notifications", async (req: Request, res: Response) => {
    try {
      const { signedPayload } = req.body;

      if (!signedPayload) {
        return res.status(400).json({ error: "signedPayload is required" });
      }

      // Import and call the handler (it will update the DB asynchronously)
      const { handleAppleServerNotification } = await import("./apple-server-notifications");
      
      // Process the notification asynchronously — respond 200 immediately
      // so Apple doesn't retry while we're doing DB work
      handleAppleServerNotification(signedPayload).catch((error: any) => {
        console.error("[Apple Notifications] Async handler error:", error.message);
      });

      // Always respond 200 so Apple knows we received it
      res.json({ success: true });
    } catch (error: any) {
      console.error("[Apple Notifications] POST /api/apple/server-notifications error:", error);
      // Still respond 200 so Apple doesn't retry
      res.json({ success: true });
    }
  });

  // ── Current month usage + tier limits ────────────────────────────────��────
  // Returns how much of each capped feature the user has consumed this month,
  // what their tier limits are, and how much remains.
  app.get("/api/usage/current", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const user = await storage.getUser(req.user!.userId);
      const usageData = await getUsageWithLimits(
        req.user!.userId,
        user?.subscriptionTier,
        user?.trialExpiresAt ?? null,
        user?.createdAt ?? null,
        user?.aiPlansEnabled ?? true
      );
      res.json(usageData);
    } catch (error: any) {
      console.error("[Usage] GET /api/usage/current error:", error);
      res.status(500).json({ error: "Failed to fetch usage data" });
    }
  });

  // ── Feature Availability Check ──────────────────────────────────────────
  // Used by mobile app to determine if user can access a feature before showing setup screens
  
  app.get("/api/features/:featureName/available", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { featureName } = req.params;
      const userId = req.user!.userId;
      const user = await storage.getUser(userId);
      
      // Validate feature name
      const validFeatures = ["trainingPlansGenerated", "singleSessionsGenerated", "routesGenerated", "postRunAnalyses", "aiCoachingKm"];
      if (!validFeatures.includes(featureName)) {
        return res.status(400).json({ 
          error: "Invalid feature name",
          isAvailable: true // Default to allowing if invalid
        });
      }
      
      // ── Check for active promo codes FIRST (highest priority) ──
      const { hasUnlimitedGrant } = await import("./coupon-service");
      const hasPromoUnlimited = await hasUnlimitedGrant(userId, featureName);
      if (hasPromoUnlimited) {
        const renewalDate = new Date();
        renewalDate.setMonth(renewalDate.getMonth() + 1);
        return res.json({
          isAvailable: true,
          remaining: null,
          limit: null,
          used: 0,
          renewalDate: renewalDate.toISOString(),
          isUnlimited: true,
          message: `🎁 You have unlimited ${featureName} from your promo code`,
          grantedBy: "promo_code"
        });
      }
      
      // Get current usage (if not already unlimited via promo)
      const usageData = await getUsageWithLimits(userId, user?.subscriptionTier, user?.trialExpiresAt ?? null, user?.createdAt ?? null, user?.aiPlansEnabled ?? true);
      
      // Extract relevant data for this feature
      const used = usageData.usage[featureName as keyof typeof usageData.usage] || 0;
      const limit = usageData.limits[featureName as keyof typeof usageData.limits];
      const remaining = usageData.remaining[featureName as keyof typeof usageData.remaining];
      
      // Determine if available
      const isUnlimited = limit === null;
      const isAvailable = isUnlimited || (remaining !== null && remaining > 0);

      // Zero allowance = the feature isn't part of this plan at all (free trial, or a
      // paid SKU without AI Plans) — not a monthly cap. Clients use `notIncluded` to show
      // the "upgrade to unlock" screen without a usage bar / reset date.
      const gated = featureName as keyof typeof FEATURE_LABELS;
      const label = FEATURE_LABELS[gated] ?? featureName;
      const notIncluded = !isUnlimited && limit === 0;
      let notIncludedInfo: { reason: string; message: string } | null = null;
      if (notIncluded) {
        const aiPlansExcluded = (gated === "trainingPlansGenerated" || gated === "singleSessionsGenerated") && user?.aiPlansEnabled === false;
        const resolvedTier = resolveEffectiveTier(user?.subscriptionTier, user?.trialExpiresAt ?? null, user?.createdAt ?? null);
        const body = featureNotIncludedResponse(gated, resolvedTier);
        notIncludedInfo = {
          reason: aiPlansExcluded ? "ai_plans_excluded" : body.reason,
          message: aiPlansExcluded && gated === "trainingPlansGenerated"
            ? "AI Training Plans aren't included in your current plan. Switch to a Lite or Standard plan with AI Plans to generate one."
            : body.message,
        };
      }
      
      // On the trial, plans / routes / one-off sessions are one allowance for the whole
      // trial (WHOLE_TRIAL_FEATURES), so don't call it monthly.
      const wholeTrial = usageData.tier === "free" && (WHOLE_TRIAL_FEATURES as readonly string[]).includes(featureName);
      const periodText = wholeTrial ? "during your free trial" : "this month";

      // Get renewal date (start of next month)
      const [year, month] = usageData.yearMonth.split("-");
      const nextMonth = parseInt(month) === 12 ? 1 : parseInt(month) + 1;
      const nextYear = parseInt(month) === 12 ? parseInt(year) + 1 : parseInt(year);
      const renewalDate = new Date(nextYear, nextMonth - 1, 1).toISOString();
      
      res.json({
        isAvailable,
        remaining: remaining === null ? null : Math.max(0, remaining),
        limit: limit === null ? null : limit,
        used,
        renewalDate,
        isUnlimited,
        notIncluded,
        period: wholeTrial ? "trial" : "month",
        reason: notIncludedInfo?.reason ?? null,
        message: isUnlimited 
          ? `You have unlimited ${label}`
          : notIncludedInfo
          ? notIncludedInfo.message
          : isAvailable
          ? `You have ${remaining} of ${limit}${gated === "aiCoachingKm" ? " km of" : ""} ${label} remaining ${periodText}`
          : `You've reached your limit of ${limit}${gated === "aiCoachingKm" ? " km of" : ""} ${label} ${periodText}`
      });
    } catch (error: any) {
      console.error("[Features] GET /api/features/:featureName/available error:", error);
      // On error, default to allowing access (don't block users)
      res.json({
        isAvailable: true,
        remaining: null,
        limit: null,
        used: 0,
        isUnlimited: true,
        message: "Unable to verify limits, access granted"
      });
    }
  });

  // ==================== PROMO CODES ====================

  app.post("/api/promo-codes/redeem", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { code } = req.body;
      if (!code || typeof code !== "string") {
        return res.status(400).json({ error: "Promo code is required" });
      }

      const { redeemPromoCode } = await import("./coupon-service");
      const result = await redeemPromoCode(req.user!.userId, code);
      
      if (result.success) {
        res.json(result);
      } else {
        res.status(400).json(result);
      }
    } catch (error: any) {
      console.error("[PromoCode] POST /api/promo-codes/redeem error:", error);
      res.status(500).json({ error: "Failed to redeem promo code" });
    }
  });

  app.get("/api/promo-codes/active-grants", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { getUserActiveGrants } = await import("./coupon-service");
      const grants = await getUserActiveGrants(req.user!.userId);
      res.json({ grants });
    } catch (error: any) {
      console.error("[PromoCode] GET /api/promo-codes/active-grants error:", error);
      res.status(500).json({ error: "Failed to fetch active grants" });
    }
  });

  // ==================== PUSH SUBSCRIPTIONS ====================
  
  app.post("/api/push-subscriptions", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      // Implementation would store push subscription
      res.json({ success: true });
    } catch (error: any) {
      console.error("Push subscription error:", error);
      res.status(500).json({ error: "Failed to save push subscription" });
    }
  });

  // ==================== COACHING LOGS ====================
  
  app.post("/api/coaching-logs/:sessionKey", async (req: Request, res: Response) => {
    try {
      // Implementation would store coaching logs
      res.json({ success: true });
    } catch (error: any) {
      console.error("Coaching log error:", error);
      res.status(500).json({ error: "Failed to save coaching log" });
    }
  });

  // ==================== CONNECTED DEVICES ENDPOINTS ====================
  
  app.get("/api/connected-devices", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const devices = await storage.getConnectedDevices(req.user!.userId);
      res.json(devices);
    } catch (error: any) {
      console.error("Get connected devices error:", error);
      res.status(500).json({ error: "Failed to get connected devices" });
    }
  });

  app.post("/api/connected-devices", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { deviceType, deviceName, deviceId } = req.body;
      
      if (!deviceType) {
        return res.status(400).json({ error: "deviceType is required" });
      }
      
      // Check if device already connected
      const existing = await storage.getConnectedDevices(req.user!.userId);
      const existingDevice = existing.find(d => d.deviceType === deviceType && d.isActive);
      
      if (existingDevice) {
        return res.status(400).json({ error: "Device already connected" });
      }
      
      const device = await storage.createConnectedDevice({
        userId: req.user!.userId,
        deviceType,
        deviceName: deviceName || `${deviceType.charAt(0).toUpperCase() + deviceType.slice(1)} Device`,
        deviceId,
      });
      
      res.status(201).json(device);
    } catch (error: any) {
      console.error("Connect device error:", error);
      res.status(500).json({ error: "Failed to connect device" });
    }
  });

  app.delete("/api/connected-devices/:deviceId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const deviceId = req.params.deviceId;
      
      if (!deviceId || deviceId.trim() === "") {
        return res.status(400).json({ error: "Invalid device ID" });
      }

      console.log(`🔌 Disconnect request for device: ${deviceId}, user: ${req.user!.userId}`);
      
      // First try direct DB lookup by ID
      let device = await storage.getConnectedDevice(deviceId);
      
      // If not found, try finding by matching user's devices (handles type mismatches)
      if (!device) {
        const devices = await storage.getConnectedDevices(req.user!.userId);
        // Use loose equality (==) to handle numeric ID "5" vs 5 type mismatches
        device = devices.find(d => String(d.id) === String(deviceId)) || undefined;
        console.log(`🔍 Fallback search found: ${device ? device.id : 'nothing'}, checked ${devices.length} devices: [${devices.map(d => `${d.id}(${typeof d.id})`).join(', ')}]`);
      }
      
      if (!device) {
        return res.status(404).json({ error: "Device not found" });
      }
      
      // Verify device belongs to user
      if (device.userId !== req.user!.userId) {
        return res.status(403).json({ error: "Not authorized" });
      }
      
      // Delete (deactivate) the device
      await storage.deleteConnectedDevice(String(device.id));

      // If it's a Garmin device, deactivate ALL garmin records for this user (handles
      // stale duplicate records where the app may have picked the wrong device ID)
      if (device.deviceType === 'garmin') {
        const { disconnectDevice } = await import('./garmin-permissions-service');
        await disconnectDevice(req.user!.userId);
      }
      
      console.log(`✅ Device ${device.id} (${device.deviceType}) disconnected for user ${req.user!.userId}`);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Disconnect device error:", error);
      res.status(500).json({ error: "Failed to disconnect device" });
    }
  });

  // Sync device data (for post-run sync from watches)
  app.post("/api/device-data/sync", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { runId, deviceType, heartRateZones, vo2Max, trainingEffect, recoveryTime, stressLevel, bodyBattery, caloriesBurned, rawData } = req.body;
      
      const deviceData = await storage.createDeviceData({
        userId: req.user!.userId,
        runId,
        deviceType,
        heartRateZones,
        vo2Max,
        trainingEffect,
        recoveryTime,
        stressLevel,
        bodyBattery,
        caloriesBurned,
        rawData,
      });
      
      // Update connected device lastSyncAt
      const devices = await storage.getConnectedDevices(req.user!.userId);
      const device = devices.find(d => d.deviceType === deviceType && d.isActive);
      if (device) {
        await storage.updateConnectedDevice(device.id, { lastSyncAt: new Date() });
      }
      
      res.json(deviceData);
    } catch (error: any) {
      console.error("Sync device data error:", error);
      res.status(500).json({ error: "Failed to sync device data" });
    }
  });

  // Get device data for a run
  app.get("/api/runs/:id/device-data", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      // Was unauthenticated — a run ID was enough to read its device/heart-rate stream.
      const access = await getRunForReader(req.params.id, req.user!.userId);
      if (!access) return res.status(404).json({ error: "Run not found" });
      const deviceData = await storage.getDeviceDataByRun(req.params.id);
      res.json(deviceData);
    } catch (error: any) {
      console.error("Get device data error:", error);
      res.status(500).json({ error: "Failed to get device data" });
    }
  });

  // ==================== GARMIN OAUTH ENDPOINTS ====================
  
  // Garmin success page
  app.get("/garmin-success", (req: Request, res: Response) => {
    res.send(`
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Garmin Connected - Ai Run Coach</title>
        <style>
          * { margin: 0; padding: 0; box-sizing: border-box; }
          body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            color: white;
          }
          .container { text-align: center; padding: 40px; max-width: 400px; }
          .success-icon {
            width: 80px; height: 80px;
            background: linear-gradient(135deg, #00D4FF, #00a8cc);
            border-radius: 50%;
            display: flex; align-items: center; justify-content: center;
            margin: 0 auto 24px;
            font-size: 40px;
          }
          h1 { font-size: 24px; margin-bottom: 16px; color: #00D4FF; }
          p { color: #a0a0a0; line-height: 1.6; margin-bottom: 24px; }
          .instruction {
            background: rgba(0, 212, 255, 0.1);
            border: 1px solid rgba(0, 212, 255, 0.3);
            border-radius: 12px;
            padding: 16px;
            margin-top: 20px;
          }
          .instruction p { color: #00D4FF; margin: 0; font-size: 14px; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="success-icon">&#10003;</div>
          <h1>Garmin Connected!</h1>
          <p>Your Garmin account has been successfully connected to Ai Run Coach.</p>
          <div class="instruction">
            <p>You can now close this window and return to the app to sync your wellness data.</p>
          </div>
        </div>
      </body>
      </html>
    `);
  });

  // Initiate Garmin OAuth flow
  app.get("/api/auth/garmin", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const garminService = await import("./garmin-service");
      // Get app_redirect and history_days from query params (sent by mobile app)
      const appRedirect = req.query.app_redirect as string || 'airuncoach://connected-devices';
      const historyDays = parseInt(req.query.history_days as string || '30', 10);
      
      // Generate a secure random state (UUID-like) for server-side storage
      const state = `${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 15)}_${Math.random().toString(36).substring(2, 15)}`;
      // Generate a simple nonce for PKCE verifier lookup (avoids URL encoding issues)
      const nonce = Date.now().toString() + Math.random().toString(36).substring(2, 10);
      
      // Build a consistent redirect URI using SITE_URL env var (set on Replit to https://airuncoach.live)
      // This MUST match exactly what's registered in the Garmin Developer Portal
      const siteUrl = (process.env.SITE_URL || 'https://airuncoach.live').replace(/\/$/, '');
      const redirectUri = `${siteUrl}/api/auth/garmin/callback`;
      
      // Store state server-side with 10-minute expiration
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
      await storage.createOauthState({
        state,
        userId: req.user!.userId,
        provider: 'garmin',
        appRedirect,
        historyDays,
        nonce,
        expiresAt,
      });
      
      console.log("[Garmin OAuth] Redirect URI:", redirectUri);
      console.log("[Garmin OAuth] App redirect:", appRedirect);

      const authUrl = await garminService.getGarminAuthUrl(redirectUri, state, nonce);
      console.log("Full auth URL:", authUrl);
      console.log("=========================");

      res.json({ authUrl, state });
    } catch (error: any) {
      console.error("Garmin auth initiation error:", error);
      res.status(500).json({ error: "Failed to initiate Garmin authorization" });
    }
  });

  // Garmin OAuth callback
  app.get("/api/auth/garmin/callback", async (req: Request, res: Response) => {
    console.log("=== GARMIN CALLBACK RECEIVED ===");
    console.log("Query params:", req.query);
    console.log("Full URL:", req.originalUrl);
    console.log("================================");
    try {
      const { code, state } = req.query;
      const errorParam = req.query.error;
      
      let appRedirectUrl = 'airuncoach://connected-devices';
      let userId = '';
      let historyDays = 30;
      let nonce = '';
      let oauthStateRecord = null;
      
      // Validate state parameter — atomically claim it so concurrent duplicate callbacks
      // (a known Garmin behaviour where two requests arrive for the same callback) cannot
      // both proceed to the token exchange, which would fail the second one with an
      // "invalid code" error from Garmin since each code is single-use.
      if (state) {
        try {
          // claimOauthState does DELETE ... RETURNING — only ONE concurrent request wins
          oauthStateRecord = await storage.claimOauthState(state as string);
          
          if (!oauthStateRecord) {
            console.warn("[SECURITY] Garmin callback - state not found, expired, or already claimed by a concurrent request:", state);
            // The other concurrent callback already claimed and will complete the flow — silently ignore this one
            return res.send(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Connecting...</title><script>window.location.href='${appRedirectUrl}?garmin=success';</script></head><body>Garmin connected. Redirecting...</body></html>`);
          }
          
          // Check if state has expired
          if (new Date() > new Date(oauthStateRecord.expiresAt)) {
            console.error("[SECURITY] Garmin callback - state expired:", { state, expiredAt: oauthStateRecord.expiresAt });
            // State already deleted by claimOauthState
            const errorUrl = appRedirectUrl.includes('?') 
              ? `${appRedirectUrl}&garmin=error&message=state_expired`
              : `${appRedirectUrl}?garmin=error&message=state_expired`;
            return res.redirect(errorUrl);
          }
          
          // Verify this is a Garmin OAuth state
          if (oauthStateRecord.provider !== 'garmin') {
            console.error("[SECURITY] Garmin callback - provider mismatch:", { state, provider: oauthStateRecord.provider });
            // State already deleted by claimOauthState
            const errorUrl = appRedirectUrl.includes('?') 
              ? `${appRedirectUrl}&garmin=error&message=invalid_provider`
              : `${appRedirectUrl}?garmin=error&message=invalid_provider`;
            return res.redirect(errorUrl);
          }
          
          // Extract data from server-side state
          userId = oauthStateRecord.userId;
          appRedirectUrl = oauthStateRecord.appRedirect || appRedirectUrl;
          historyDays = oauthStateRecord.historyDays || 30;
          nonce = oauthStateRecord.nonce || '';
          
          console.log("[SECURITY] Garmin callback - state claimed and validated:", { 
            userId, 
            provider: oauthStateRecord.provider,
            appRedirect: appRedirectUrl, 
            historyDays, 
            nonce,
            stateCreatedAt: oauthStateRecord.createdAt 
          });
        } catch (stateError) {
          console.error("[SECURITY] Garmin callback - error validating state:", stateError);
          const errorUrl = appRedirectUrl.includes('?') 
            ? `${appRedirectUrl}&garmin=error&message=state_validation_error`
            : `${appRedirectUrl}?garmin=error&message=state_validation_error`;
          return res.redirect(errorUrl);
        }
      } else {
        console.error("[SECURITY] Garmin callback - missing state parameter");
        const errorUrl = appRedirectUrl.includes('?') 
          ? `${appRedirectUrl}&garmin=error&message=missing_state`
          : `${appRedirectUrl}?garmin=error&message=missing_state`;
        return res.redirect(errorUrl);
      }
      
      if (errorParam) {
        console.error("Garmin OAuth error:", errorParam);
        await storage.deleteOauthState(state as string);
        const errorUrl = appRedirectUrl.includes('?') 
          ? `${appRedirectUrl}&garmin=error&message=${encodeURIComponent(errorParam as string)}`
          : `${appRedirectUrl}?garmin=error&message=${encodeURIComponent(errorParam as string)}`;
        return res.redirect(errorUrl);
      }
      
      // Garmin OAuth 2.0 callback: Garmin sends authorization code
      if (!code || !nonce) {
        console.error("Garmin callback - missing OAuth 2.0 params:", {
          code: !!code,
          nonce: !!nonce,
        });
        const errorUrl = appRedirectUrl.includes('?')
          ? `${appRedirectUrl}&garmin=error&message=missing_params`
          : `${appRedirectUrl}?garmin=error&message=missing_params`;
        return res.redirect(errorUrl);
      }

      const garminService = await import("./garmin-service");

      // Exchange authorization code for tokens (OAuth 2.0 PKCE flow)
      // CRITICAL: redirect_uri must match EXACTLY what was sent in the authorization request
      const siteUrl = (process.env.SITE_URL || 'https://airuncoach.live').replace(/\/$/, '');
      const redirectUri = `${siteUrl}/api/auth/garmin/callback`;
      const tokens = await garminService.exchangeGarminCode(
        code as string,
        redirectUri,
        nonce
      );
      
      // Resolve the Garmin numeric user ID — needed to match wellness webhook pushes.
      // The token exchange often includes it as `user_id`; if not, fetch it from the
      // Garmin user-profile endpoint so we always store a valid deviceId.
      let garminUserId: string | undefined = tokens.athleteId ? String(tokens.athleteId) : undefined;
      if (!garminUserId) {
        try {
          // OAuth 2.0: just pass the access token, no signature needed
          const profile = await garminService.getGarminUserProfile(tokens.accessToken);
          garminUserId = profile?.userId ? String(profile.userId) : undefined;
          if (garminUserId) {
            console.log(`[Garmin OAuth] Resolved Garmin userId from profile API: ${garminUserId}`);
          } else {
            console.warn('[Garmin OAuth] Could not resolve Garmin userId from token or profile — webhook matching will use single-device fallback');
          }
        } catch (profileErr: any) {
          console.warn('[Garmin OAuth] Profile API call failed, proceeding without Garmin userId:', profileErr.message);
        }
      }

      // Check if device already connected
      const existingDevices = await storage.getConnectedDevices(userId);
      const existingGarmin = existingDevices.find(d => d.deviceType === 'garmin' && d.isActive);
      
      // All scopes the app is approved for — mark all as granted after OAuth
      const { GARMIN_PERMISSIONS_LIST } = await import('./garmin-permissions-service');
      const allGrantedScopes = GARMIN_PERMISSIONS_LIST.map(p => p.scope).join(',');

      if (existingGarmin) {
        // Update existing device with new tokens
        await storage.updateConnectedDevice(existingGarmin.id, {
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          tokenExpiresAt: new Date(Date.now() + tokens.expiresIn * 1000),
          deviceId: garminUserId ?? existingGarmin.deviceId,
          deviceName: 'Garmin Connect',
          isActive: true,
          grantedScopes: allGrantedScopes,
          lastSyncAt: new Date(),
        });
      } else {
        // Create new connected device
        await storage.createConnectedDevice({
          userId,
          deviceType: 'garmin',
          deviceName: 'Garmin Connect',
          deviceId: garminUserId,
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          tokenExpiresAt: new Date(Date.now() + tokens.expiresIn * 1000),
          isActive: true,
          grantedScopes: allGrantedScopes,
          lastSyncAt: new Date(),
        });
      }
      
      // Sync historical activities if historyDays > 0
      if (historyDays > 0) {
        try {
          console.log(`📅 Syncing historical Garmin activities for the last ${historyDays} days...`);
          const startDate = new Date();
          startDate.setDate(startDate.getDate() - historyDays);
          const endDate = new Date();
          
          // Request a Garmin backfill — Garmin will push historical activities to our
          // /api/garmin/webhooks/activities endpoint within a few minutes.
          await garminService.syncGarminActivities(
            userId,
            tokens.accessToken,
            startDate.toISOString(),
            endDate.toISOString()
          );
          console.log(`✅ Garmin backfill requested — historical activities will arrive via webhook shortly`);
        } catch (error: any) {
          console.error("Error in Garmin OAuth flow:", error);
          // Don't fail the connection on other errors
        }
      } else {
        console.log("⏭️ Skipping historical activity sync (historyDays = 0)");
      }
      
      // Note: OAuth state is already deleted by claimOauthState() above — no cleanup needed here

      // Redirect back to mobile app with success using HTML page
      const successUrl = appRedirectUrl.includes('?') 
        ? `${appRedirectUrl}&garmin=success` 
        : `${appRedirectUrl}?garmin=success`;
      console.log("Garmin OAuth successful, redirecting to:", successUrl);
      
      // Return HTML page that triggers deep link (browsers handle this better than direct redirects)
      res.send(`
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Garmin Connected</title>
          <style>
            body {
              font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
              min-height: 100vh;
              margin: 0;
              background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
              color: white;
              text-align: center;
              padding: 20px;
            }
            .container {
              max-width: 400px;
            }
            .icon {
              font-size: 64px;
              margin-bottom: 20px;
            }
            h1 {
              font-size: 24px;
              margin-bottom: 10px;
            }
            p {
              opacity: 0.9;
              margin-bottom: 20px;
            }
            .button {
              background: white;
              color: #667eea;
              border: none;
              padding: 12px 24px;
              border-radius: 8px;
              font-size: 16px;
              font-weight: 600;
              cursor: pointer;
              text-decoration: none;
              display: inline-block;
            }
          </style>
        </head>
        <body>
          <div class="container">
            <div class="icon">✓</div>
            <h1>Garmin Connected!</h1>
            <p>Your Garmin account has been successfully connected. Returning to Ai Run Coach...</p>
            <a href="${successUrl}" class="button">Open App</a>
          </div>
          <script>
            // Attempt automatic redirect to app
            setTimeout(function() {
              window.location.href = "${successUrl}";
            }, 1000);
            
            // Fallback: If app doesn't open after 3 seconds, user can tap button
            setTimeout(function() {
              document.querySelector('.button').style.display = 'inline-block';
            }, 3000);
          </script>
        </body>
        </html>
      `);
    } catch (error: any) {
      console.error("Garmin callback error:", error);
      // Fallback redirect - lookup state server-side if possible to get appRedirect
      let fallbackRedirect = 'airuncoach://connected-devices';
      try {
        const { state } = req.query;
        if (state) {
          const stateRecord = await storage.getOauthState(state as string);
          if (stateRecord) {
            fallbackRedirect = stateRecord.appRedirect || fallbackRedirect;
            // Clean up the failed state
            await storage.deleteOauthState(state as string);
          }
        }
      } catch (e) { /* ignore */ }
      const errorUrl = fallbackRedirect.includes('?') 
        ? `${fallbackRedirect}&garmin=error&message=${encodeURIComponent(error.message)}`
        : `${fallbackRedirect}?garmin=error&message=${encodeURIComponent(error.message)}`;
      res.redirect(errorUrl);
    }
  });

  // Sync activities from Garmin
  app.post("/api/garmin/sync", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const devices = await storage.getConnectedDevices(req.user!.userId);
      const garminDevice = devices.find(d => d.deviceType === 'garmin' && d.isActive);
      
      if (!garminDevice || !garminDevice.accessToken) {
        return res.status(400).json({ error: "Garmin not connected" });
      }
      
      const garminService = await import("./garmin-service");
      
      // Refresh token if needed
      let accessToken = garminDevice.accessToken;
      if (garminDevice.tokenExpiresAt && new Date(garminDevice.tokenExpiresAt) < new Date()) {
        const newTokens = await garminService.refreshGarminToken(garminDevice.refreshToken!);
        accessToken = newTokens.accessToken;
        
        await storage.updateConnectedDevice(garminDevice.id, {
          accessToken: newTokens.accessToken,
          refreshToken: newTokens.refreshToken,
          tokenExpiresAt: new Date(Date.now() + newTokens.expiresIn * 1000),
        });
      }
      
      // Fetch recent activities (last 30 days)
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      const now = new Date();
      
      const activities = await garminService.getGarminActivities(accessToken, thirtyDaysAgo, now);
      
      // Update last sync time
      await storage.updateConnectedDevice(garminDevice.id, { lastSyncAt: new Date() });
      
      res.json({ 
        success: true, 
        activitiesFound: activities.length,
        activities: activities.map(garminService.parseGarminActivity)
      });
    } catch (error: any) {
      console.error("Garmin sync error:", error);
      res.status(500).json({ error: "Failed to sync Garmin data" });
    }
  });

  // Get Garmin health summary for coaching context
  // Check Garmin connection status (for iOS app compatibility)
  app.get("/api/garmin/status", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const devices = await storage.getConnectedDevices(req.user!.userId);
      const garminDevice = devices.find(d => d.deviceType === 'garmin' && d.isActive);
      
      res.json({
        connected: !!garminDevice,
        hasAccessToken: !!garminDevice?.accessToken,
        lastSyncAt: garminDevice?.lastSyncAt || null,
        deviceInfo: garminDevice ? {
          id: garminDevice.id,
          displayName: garminDevice.displayName,
        } : null,
      });
    } catch (error: any) {
      console.error("Garmin status check error:", error);
      res.status(500).json({ error: "Failed to check Garmin status" });
    }
  });

  app.get("/api/garmin/health-summary", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const devices = await storage.getConnectedDevices(req.user!.userId);
      const garminDevice = devices.find(d => d.deviceType === 'garmin' && d.isActive);
      
      if (!garminDevice || !garminDevice.accessToken) {
        return res.status(400).json({ error: "Garmin not connected" });
      }
      
      const garminService = await import("./garmin-service");
      
      // Refresh token if needed
      let accessToken = garminDevice.accessToken;
      if (garminDevice.tokenExpiresAt && new Date(garminDevice.tokenExpiresAt) < new Date()) {
        const newTokens = await garminService.refreshGarminToken(garminDevice.refreshToken!);
        accessToken = newTokens.accessToken;
        
        await storage.updateConnectedDevice(garminDevice.id, {
          accessToken: newTokens.accessToken,
          refreshToken: newTokens.refreshToken,
          tokenExpiresAt: new Date(Date.now() + newTokens.expiresIn * 1000),
        });
      }
      
      const today = new Date();
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      
      // Fetch various health metrics in parallel
      const [dailySummary, heartRateData, stressData] = await Promise.all([
        garminService.getGarminDailySummary(accessToken, today).catch(() => null),
        garminService.getGarminHeartRateData(accessToken, today).catch(() => null),
        garminService.getGarminStressData(accessToken, today).catch(() => null),
      ]);
      
      res.json({
        dailySummary,
        heartRateData,
        stressData,
        lastSyncAt: garminDevice.lastSyncAt,
      });
    } catch (error: any) {
      console.error("Garmin health summary error:", error);
      res.status(500).json({ error: "Failed to get Garmin health summary" });
    }
  });

  // Import a specific Garmin activity as a run
  app.post("/api/garmin/import-activity", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { activityId } = req.body;
      
      if (!activityId) {
        return res.status(400).json({ error: "activityId is required" });
      }
      
      const devices = await storage.getConnectedDevices(req.user!.userId);
      const garminDevice = devices.find(d => d.deviceType === 'garmin' && d.isActive);
      
      if (!garminDevice || !garminDevice.accessToken) {
        return res.status(400).json({ error: "Garmin not connected" });
      }
      
      const garminService = await import("./garmin-service");
      
      // Get detailed activity
      const activityDetail = await garminService.getGarminActivityDetail(garminDevice.accessToken, activityId);
      const parsed = garminService.parseGarminActivity(activityDetail);
      
      // Create a run record from the Garmin activity
      const run = await storage.createRun({
        userId: req.user!.userId,
        distance: parsed.distance,
        duration: parsed.duration,
        avgPace: parsed.averagePace ? `${Math.floor(parsed.averagePace)}:${Math.round((parsed.averagePace % 1) * 60).toString().padStart(2, '0')}` : undefined,
        elevationGain: parsed.elevationGain,
        calories: parsed.calories,
        difficulty: 'moderate',
        gpsTrack: activityDetail.polyline ? { polyline: activityDetail.polyline } : undefined,
      });
      
      // Store device data with the run
      await storage.createDeviceData({
        userId: req.user!.userId,
        runId: run.id,
        deviceType: 'garmin',
        activityId: parsed.activityId,
        vo2Max: parsed.vo2Max,
        trainingEffect: parsed.trainingEffect,
        recoveryTime: parsed.recoveryTime ? parsed.recoveryTime * 60 : undefined, // Convert to hours
        caloriesBurned: parsed.calories,
        paceData: detailedMetricsFromEnrich.paceData,
        heartRateData: detailedMetricsFromEnrich.heartRateData,
        kmSplits: detailedMetricsFromEnrich.kmSplits,
        gpsTrack: detailedMetricsFromEnrich.gpsTrack,
        elevationProfile: detailedMetricsFromEnrich.elevationProfile,
        
        rawData: activityDetail,
      });

      res.json({ success: true, run, activity: parsed });
    } catch (error: any) {
      console.error("Garmin import activity error:", error);
      res.status(500).json({ error: "Failed to import Garmin activity" });
    }
  });

        // Enrich an existing Ai Run Coach run record with Garmin data
  app.post("/api/runs/:runId/enrich-with-garmin-data", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { runId } = req.params;

      // 1. Validate that Garmin is connected
      const devices = await storage.getConnectedDevices(req.user!.userId);
      const garminDevice = devices.find(d => d.deviceType === 'garmin' && d.isActive);

      if (!garminDevice || !garminDevice.accessToken) {
        return res.status(400).json({ error: "Garmin not connected" });
      }

      // 2. Get the run from the database
      const run = await storage.getRun(runId);
      if (!run) {
        return res.status(404).json({ error: "Run not found" });
      }

      // Verify the run belongs to the authenticated user
      if (run.userId !== req.user!.userId) {
        return res.status(403).json({ error: "Not authorized to modify this run" });
      }

      // Check if already enriched with Garmin data
      if (run.hasGarminData) {
        return res.status(400).json({ error: "Run already enriched with Garmin data" });
      }

      // 3. Refresh Garmin token if needed before calling API
      const garminService = await import("./garmin-service");
      
      let accessToken = garminDevice.accessToken;
      let refreshToken = garminDevice.refreshToken;
      
      // Check if token needs refresh (try refresh preemptively to avoid 401 errors)
      if (refreshToken) {
        try {
          console.log("🔄 Refreshing Garmin access token before enrichment...");
          const refreshedTokens = await garminService.refreshGarminToken(refreshToken);
          accessToken = refreshedTokens.accessToken;
          refreshToken = refreshedTokens.refreshToken;
          
          // Update the device with new tokens
          await storage.updateConnectedDevice(garminDevice.id, {
            accessToken: refreshedTokens.accessToken,
            refreshToken: refreshedTokens.refreshToken,
          });
          console.log("✅ Garmin token refreshed successfully");
        } catch (refreshError: any) {
          // Check if refresh token itself is invalid — user must reconnect Garmin
          const isInvalidGrant = refreshError.message?.includes('invalid_grant') ||
                                  refreshError.message?.includes('Invalid refresh token') ||
                                  refreshError.message?.includes('400');
          if (isInvalidGrant) {
            console.error("❌ Garmin refresh token is invalid — marking device as inactive, user must reconnect");
            await storage.updateConnectedDevice(garminDevice.id, { isActive: false });
            return res.status(401).json({
              error: "garmin_reconnect_required",
              message: "Your Garmin connection has expired. Please reconnect Garmin in Settings to sync your data."
            });
          }
          console.warn("⚠️ Failed to refresh Garmin token, attempting with current token:", refreshError.message);
          // Continue with current token — may still work if it hasn't expired yet
        }
      }

      // ── Match strategy ─────────────────────────────────────────────────────
      // Match Garmin activity to Ai Run Coach run by comparing START TIMES.
      // The watch's startTimeInSeconds is much more reliable than the webhook
      // arrival time (which can be hours later).
      // 
      // Search window: ±30 minutes from the AI run's creation time
      // This handles normal timezone differences and clock skew while being
      // specific enough to avoid false matches.
      // ───────────────────────────────────────────────────────────────────────
      const THIRTY_MINS_S = 30 * 60;
      const runStartTimeMs = run.createdAt?.getTime() || Date.now();
      const runStartTimeSec = Math.floor(runStartTimeMs / 1000);

      const searchStartSec = runStartTimeSec - THIRTY_MINS_S;
      const searchEndSec   = runStartTimeSec + THIRTY_MINS_S;

      console.log(`[Garmin Enrich] 🔍 Matching Garmin activity by START TIME (±30 mins)`);
      console.log(`[Garmin Enrich]    AI run start time: ${new Date(runStartTimeMs).toISOString()}`);
      console.log(`[Garmin Enrich]    Search window: ${new Date(searchStartSec * 1000).toISOString()} to ${new Date(searchEndSec * 1000).toISOString()}`);

      // 4a. Look in our local DB first (activities pushed by Garmin webhook)
      let localActivity = await db.query.garminActivities.findFirst({
        where: (a, { and, eq, gte, lte }) => and(
          eq(a.userId, req.user!.userId),
          gte(a.startTimeInSeconds, searchStartSec),
          lte(a.startTimeInSeconds, searchEndSec)
        ),
      });

      let matchingActivity: any = null;
      let matchingActivityId: string | null = null;
      let activityDetail: any = null;

      if (localActivity) {
        console.log(`[Garmin Enrich] ✅ Found matching activity in local DB!`);
        console.log(`[Garmin Enrich]    Activity ID: ${localActivity.garminActivityId}`);
        console.log(`[Garmin Enrich]    Started at: ${new Date(localActivity.startTimeInSeconds * 1000).toISOString()}`);
        console.log(`[Garmin Enrich]    Distance: ${localActivity.distanceInMeters}m, Duration: ${localActivity.durationInSeconds}s`);
        matchingActivityId = localActivity.garminActivityId;
        matchingActivity = localActivity;
        // Use stored data directly as the "detail" — map field names
        activityDetail = {
          activityId: localActivity.garminActivityId,
          activityName: localActivity.activityName,
          startTimeInSeconds: localActivity.startTimeInSeconds,
          durationInSeconds: localActivity.durationInSeconds,
          distanceInMeters: localActivity.distanceInMeters,
          averageHeartRateInBeatsPerMinute: localActivity.averageHeartRateInBeatsPerMinute,
          maxHeartRateInBeatsPerMinute: localActivity.maxHeartRateInBeatsPerMinute,
          averageSpeedInMetersPerSecond: localActivity.averageSpeedInMetersPerSecond,
          maxSpeedInMetersPerSecond: localActivity.maxSpeedInMetersPerSecond,
          averageRunCadenceInStepsPerMinute: localActivity.averageRunCadenceInStepsPerMinute,
          maxRunCadenceInStepsPerMinute: localActivity.maxRunCadenceInStepsPerMinute,
          averageStrideLength: localActivity.averageStrideLength,
          totalElevationGainInMeters: localActivity.totalElevationGainInMeters,
          totalElevationLossInMeters: localActivity.totalElevationLossInMeters,
          minElevationInMeters: localActivity.minElevationInMeters,
          maxElevationInMeters: localActivity.maxElevationInMeters,
          activeKilocalories: localActivity.activeKilocalories,
          aerobicTrainingEffect: localActivity.aerobicTrainingEffect,
          anaerobicTrainingEffect: localActivity.anaerobicTrainingEffect,
          trainingEffectLabel: localActivity.trainingEffectLabel,
          vo2Max: localActivity.vo2Max,
          recoveryTimeInMinutes: localActivity.recoveryTimeInMinutes,
          heartRateZones: localActivity.heartRateZones,
          laps: localActivity.laps,
          splits: localActivity.splits,
          samples: localActivity.samples,
          groundContactTime: localActivity.groundContactTime,
          groundContactBalance: localActivity.groundContactBalance,
          verticalOscillation: localActivity.verticalOscillation,
          verticalRatio: localActivity.verticalRatio,
          averagePowerInWatts: localActivity.averagePowerInWatts,
          maxPowerInWatts: localActivity.maxPowerInWatts,
        };
      } else {
        // 4b. No local activity found — Garmin does not support direct pull.
        // The activity will arrive via the /api/garmin/webhooks/activities webhook
        // once the user syncs the Garmin Connect app. Return 202 to prompt polling.
        console.log(`[Garmin Enrich] No local activity found — waiting for Garmin webhook push`);
      }

      if (!matchingActivity || !matchingActivityId || !activityDetail) {
        // Data not yet received from Garmin — return 202 Accepted so the
        // client knows to poll again rather than treating this as an error.
        return res.status(202).json({
          status: "pending",
          message: "Waiting for Garmin to sync. Your watch data usually arrives within 1–2 minutes of syncing the Garmin Connect app."
        });
      }

      // 5. Parse the activity
      const parsed = garminService.parseGarminActivity(activityDetail);

      // Extended metrics from raw data
      const raw = activityDetail;

      // 7. Update the run record with the enriched data
      const updateData = {
        // Core metrics
        distance: parsed.distance,
        duration: parsed.duration,
        avgPace: parsed.averagePace ? `${Math.floor(parsed.averagePace)}:${Math.round((parsed.averagePace % 1) * 60).toString().padStart(2, '0')}` : run.avgPace,
        avgHeartRate: parsed.averageHeartRate,
        maxHeartRate: parsed.maxHeartRate,
        calories: parsed.calories,
        cadence: parsed.averageCadence,
        elevationGain: parsed.elevationGain,

        // Extended metrics from raw Garmin data (if available)
        avgSpeed: raw.averageSpeedInMetersPerSecond,
        maxSpeed: raw.maxSpeedInMetersPerSecond,
        movingTime: raw.movingDurationInSeconds,
        elapsedTime: raw.durationInSeconds,
        maxCadence: raw.maxRunCadenceInStepsPerMinute,
        avgStrideLength: parsed.runningDynamics?.strideLength,
        minElevation: raw.minElevationInMeters,
        maxElevation: raw.maxElevationInMeters,

        // GPS track — always preserve the existing phone-recorded GPS array.
        // Garmin's encoded polyline is stored in a separate field on activityDetail
        // and cannot be directly used by Android (it expects a lat/lng array).
        // Overwriting a good array with { polyline: "..." } was the root cause of
        // GPS data appearing to vanish after linking Garmin Connect.
        gpsTrack: run.gpsTrack,

        // Garmin tracking fields
        hasGarminData: true,
        garminActivityId: matchingActivityId,
        // Keep the app-originated record's external identity immutable. Garmin is
        // linked through garminActivityId, so this run remains an Android run.

        // Update timestamp
        updatedAt: new Date(),
      };

      const updatedRun = await storage.updateRun(runId, updateData);

      // Store device data with the run
      await storage.createDeviceData({
        userId: req.user!.userId,
        runId: runId,
        deviceType: 'garmin',
        activityId: matchingActivityId,
        vo2Max: parsed.vo2Max,
        trainingEffect: parsed.trainingEffect,
        recoveryTime: parsed.recoveryTime ? parsed.recoveryTime * 60 : undefined,
        caloriesBurned: parsed.calories,
        rawData: activityDetail,
      });

      // 8. Return success status and the enriched run
      res.json({
        success: true,
        message: "Run enriched with Garmin data successfully",
        run: updatedRun,
        garminActivity: {
          activityId: matchingActivityId,
          activityName: matchingActivity.activityName || activityDetail.activityName,
          startTime: matchingActivity.startTime || (matchingActivity.startTimeInSeconds
            ? new Date(matchingActivity.startTimeInSeconds * 1000).toISOString()
            : null),
        }
      });

      // Re-assess training plans only if no coaching insight exists yet.
      // Garmin enrichment adds meaningful HR + training-effect data that wasn't
      // available at run-save time, so a fresh assessment makes sense — but only
      // once, not on every enrichment retry.
      const enrichedRun = updatedRun as any;
      if (!enrichedRun?.coachingInsight) {
        setImmediate(() => {
          (async () => {
            try {
              console.log(`[Run] Triggering plan reassessment for run ${runId} (post Garmin enrich)`);
              await reassessTrainingPlansWithRunData(req.user!.userId, runId);
            } catch (err) {
              console.error("[Run] Plan reassessment failed:", err);
            }
          })();
        });
      } else {
        console.log(`[Run] Skipping plan reassessment for run ${runId} — insight already exists`);
      }
    } catch (error: any) {
      console.error("Garmin enrich run error:", error);
      // Detect expired/invalid token — tell client to reconnect rather than generic 500
      if (error.message?.includes('401') || error.message?.includes('Token is not active')) {
        return res.status(401).json({
          error: "garmin_reconnect_required",
          message: "Your Garmin connection has expired. Please reconnect Garmin in Settings to sync your data."
        });
      }
      res.status(500).json({ error: "Failed to enrich run with Garmin data" });
    }
  });

  // Garmin Wellness Data - Sync comprehensive wellness metrics
  app.post("/api/garmin/wellness/sync", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { date } = req.body;
      const targetDate = date ? new Date(date) : new Date();
      
      const devices = await storage.getConnectedDevices(req.user!.userId);
      const garminDevice = devices.find(d => d.deviceType === 'garmin' && d.isActive);
      
      if (!garminDevice || !garminDevice.accessToken) {
        return res.status(400).json({ error: "Garmin not connected" });
      }
      
      const garminService = await import("./garmin-service");
      
      // Get comprehensive wellness data
      const wellness = await garminService.getGarminComprehensiveWellness(garminDevice.accessToken, targetDate);
      
      console.log("[Wellness Sync] Received wellness data:", JSON.stringify(wellness, null, 2));
      
      // Store in database
      const dateStr = wellness.date;
      
      // Check if we already have data for this date
      const existing = await db.query.garminWellnessMetrics.findFirst({
        where: (metrics, { and, eq }) => and(
          eq(metrics.userId, req.user!.userId),
          eq(metrics.date, dateStr)
        )
      });
      
      const wellnessRecord = {
        userId: req.user!.userId,
        date: dateStr,
        
        // Sleep
        totalSleepSeconds: wellness.sleep?.totalSleepSeconds,
        deepSleepSeconds: wellness.sleep?.deepSleepSeconds,
        lightSleepSeconds: wellness.sleep?.lightSleepSeconds,
        remSleepSeconds: wellness.sleep?.remSleepSeconds,
        awakeSleepSeconds: wellness.sleep?.awakeSleepSeconds,
        sleepScore: wellness.sleep?.sleepScore,
        sleepQuality: wellness.sleep?.sleepQuality,
        
        // Stress
        averageStressLevel: wellness.stress?.averageStressLevel,
        maxStressLevel: wellness.stress?.maxStressLevel,
        stressDuration: wellness.stress?.stressDuration,
        restDuration: wellness.stress?.restDuration,
        stressQualifier: wellness.stress?.stressQualifier,
        
        // Body Battery
        bodyBatteryHigh: wellness.bodyBattery?.highestValue,
        bodyBatteryLow: wellness.bodyBattery?.lowestValue,
        bodyBatteryCurrent: wellness.bodyBattery?.currentValue,
        bodyBatteryCharged: wellness.bodyBattery?.chargedValue,
        bodyBatteryDrained: wellness.bodyBattery?.drainedValue,
        
        // HRV
        hrvWeeklyAvg: wellness.hrv?.weeklyAvg,
        hrvLastNightAvg: wellness.hrv?.lastNightAvg,
        hrvLastNight5MinHigh: wellness.hrv?.lastNight5MinHigh,
        hrvStatus: wellness.hrv?.hrvStatus,
        hrvFeedback: wellness.hrv?.feedbackPhrase,
        
        // Heart Rate
        restingHeartRate: wellness.heartRate?.restingHeartRate,
        minHeartRate: wellness.heartRate?.minHeartRate,
        maxHeartRate: wellness.heartRate?.maxHeartRate,
        averageHeartRate: wellness.heartRate?.averageHeartRate,
        
        // Readiness
        readinessScore: wellness.readiness?.score,
        readinessRecommendation: wellness.readiness?.recommendation,
        
        rawData: wellness,
      };
      
      console.log("[Wellness Sync] Record to insert/update:", JSON.stringify(wellnessRecord, null, 2));
      console.log("[Wellness Sync] Existing record:", existing ? existing.id : "none");
      
      try {
        if (existing) {
          // Update existing record
          await db.update(garminWellnessMetrics)
            .set({ ...wellnessRecord, syncedAt: new Date() })
            .where(eq(garminWellnessMetrics.id, existing.id));
          console.log("[Wellness Sync] Updated existing record:", existing.id);
        } else {
          // Insert new record
          await db.insert(garminWellnessMetrics).values(wellnessRecord);
          console.log("[Wellness Sync] Inserted new record");
        }
      } catch (dbError: any) {
        console.error("[Wellness Sync] Database error:", dbError.message);
        // If update failed (record doesn't exist), try insert
        if (existing) {
          console.log("[Wellness Sync] Update failed, trying insert...");
          await db.insert(garminWellnessMetrics).values(wellnessRecord);
          console.log("[Wellness Sync] Insert after failed update succeeded");
        } else {
          throw dbError;
        }
      }
      
      res.json({ success: true, wellness });
    } catch (error: any) {
      console.error("Garmin wellness sync error:", error);
      res.status(500).json({ error: "Failed to sync Garmin wellness data" });
    }
  });

  // Garmin Wellness Data - Get latest wellness data for a user
  app.get("/api/garmin/wellness", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { date, days } = req.query;
      const numDays = days ? parseInt(days as string) : 7;
      
      // Get wellness data from database
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - numDays);
      const startDateStr = startDate.toISOString().split('T')[0];
      
      const metrics = await db.query.garminWellnessMetrics.findMany({
        where: (m, { and, eq, gte }) => and(
          eq(m.userId, req.user!.userId),
          gte(m.date, startDateStr)
        ),
        orderBy: (m, { desc }) => [desc(m.date)],
      });
      
      // Get the most recent for current readiness
      const latest = metrics[0];
      
      res.json({
        metrics,
        latest,
        currentReadiness: latest ? {
          score: latest.readinessScore,
          recommendation: latest.readinessRecommendation,
          bodyBattery: latest.bodyBatteryCurrent,
          sleepQuality: latest.sleepQuality,
          stressLevel: latest.stressQualifier,
          hrvStatus: latest.hrvStatus,
        } : null,
      });
    } catch (error: any) {
      console.error("Garmin wellness fetch error:", error);
      res.status(500).json({ error: "Failed to fetch Garmin wellness data" });
    }
  });

  // Garmin Wellness Data - Get readiness for pre-run briefing
  app.get("/api/garmin/readiness", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      // First, try to sync today's data
      const devices = await storage.getConnectedDevices(req.user!.userId);
      const garminDevice = devices.find(d => d.deviceType === 'garmin' && d.isActive);
      
      const today = new Date().toISOString().split('T')[0];
      let todayWellness = await db.query.garminWellnessMetrics.findFirst({
        where: (m, { and, eq }) => and(
          eq(m.userId, req.user!.userId),
          eq(m.date, today)
        ),
      });
      
      // If Garmin is connected and no data for today, try to sync
      if (garminDevice?.accessToken && !todayWellness) {
        try {
          const garminService = await import("./garmin-service");
          const wellness = await garminService.getGarminComprehensiveWellness(garminDevice.accessToken, new Date());
          
          // Store in database
          await db.insert(garminWellnessMetrics).values({
            userId: req.user!.userId,
            date: today,
            totalSleepSeconds: wellness.sleep?.totalSleepSeconds,
            deepSleepSeconds: wellness.sleep?.deepSleepSeconds,
            lightSleepSeconds: wellness.sleep?.lightSleepSeconds,
            remSleepSeconds: wellness.sleep?.remSleepSeconds,
            awakeSleepSeconds: wellness.sleep?.awakeSleepSeconds,
            sleepScore: wellness.sleep?.sleepScore,
            sleepQuality: wellness.sleep?.sleepQuality,
            averageStressLevel: wellness.stress?.averageStressLevel,
            maxStressLevel: wellness.stress?.maxStressLevel,
            stressDuration: wellness.stress?.stressDuration,
            restDuration: wellness.stress?.restDuration,
            stressQualifier: wellness.stress?.stressQualifier,
            bodyBatteryHigh: wellness.bodyBattery?.highestValue,
            bodyBatteryLow: wellness.bodyBattery?.lowestValue,
            bodyBatteryCurrent: wellness.bodyBattery?.currentValue,
            bodyBatteryCharged: wellness.bodyBattery?.chargedValue,
            bodyBatteryDrained: wellness.bodyBattery?.drainedValue,
            hrvWeeklyAvg: wellness.hrv?.weeklyAvg,
            hrvLastNightAvg: wellness.hrv?.lastNightAvg,
            hrvLastNight5MinHigh: wellness.hrv?.lastNight5MinHigh,
            hrvStatus: wellness.hrv?.hrvStatus,
            hrvFeedback: wellness.hrv?.feedbackPhrase,
            restingHeartRate: wellness.heartRate?.restingHeartRate,
            minHeartRate: wellness.heartRate?.minHeartRate,
            maxHeartRate: wellness.heartRate?.maxHeartRate,
            averageHeartRate: wellness.heartRate?.averageHeartRate,
            readinessScore: wellness.readiness?.score,
            readinessRecommendation: wellness.readiness?.recommendation,
            rawData: wellness,
          });
          
          todayWellness = await db.query.garminWellnessMetrics.findFirst({
            where: (m, { and, eq }) => and(
              eq(m.userId, req.user!.userId),
              eq(m.date, today)
            ),
          });
        } catch (syncError) {
          console.error("Failed to sync Garmin data for readiness:", syncError);
        }
      }
      
      // Get last 7 days for context
      const weekAgo = new Date();
      weekAgo.setDate(weekAgo.getDate() - 7);
      const weekAgoStr = weekAgo.toISOString().split('T')[0];
      
      const recentMetrics = await db.query.garminWellnessMetrics.findMany({
        where: (m, { and, eq, gte }) => and(
          eq(m.userId, req.user!.userId),
          gte(m.date, weekAgoStr)
        ),
        orderBy: (m, { desc }) => [desc(m.date)],
      });
      
      // Calculate averages for context
      const avgSleepHours = recentMetrics.length > 0
        ? recentMetrics.reduce((sum, m) => sum + (m.totalSleepSeconds || 0), 0) / recentMetrics.length / 3600
        : null;
      
      const avgBodyBattery = recentMetrics.length > 0
        ? recentMetrics.reduce((sum, m) => sum + (m.bodyBatteryCurrent || 0), 0) / recentMetrics.length
        : null;
      
      res.json({
        garminConnected: !!garminDevice?.accessToken,
        today: todayWellness ? {
          readinessScore: todayWellness.readinessScore,
          recommendation: todayWellness.readinessRecommendation,
          sleepHours: todayWellness.totalSleepSeconds ? todayWellness.totalSleepSeconds / 3600 : null,
          sleepQuality: todayWellness.sleepQuality,
          sleepScore: todayWellness.sleepScore,
          bodyBattery: todayWellness.bodyBatteryCurrent,
          stressLevel: todayWellness.averageStressLevel,
          stressQualifier: todayWellness.stressQualifier,
          hrvStatus: todayWellness.hrvStatus,
          hrvFeedback: todayWellness.hrvFeedback,
          restingHeartRate: todayWellness.restingHeartRate,
        } : null,
        weeklyContext: {
          avgSleepHours: avgSleepHours?.toFixed(1),
          avgBodyBattery: avgBodyBattery?.toFixed(0),
          daysWithData: recentMetrics.length,
        },
      });
    } catch (error: any) {
      console.error("Garmin readiness error:", error);
      res.status(500).json({ error: "Failed to fetch readiness data" });
    }
  });

  // ==================== GARMIN PERMISSIONS MANAGEMENT ====================

  /**
   * GET /api/garmin/permissions
   * Get current Garmin permissions for the authenticated user
   */
  app.get("/api/garmin/permissions", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { getCurrentPermissions } = await import('./garmin-permissions-service');
      const permissions = await getCurrentPermissions(req.user!.userId);
      res.json(permissions);
    } catch (error: any) {
      console.error('Get permissions error:', error);
      res.status(500).json({ error: 'Failed to get permissions' });
    }
  });

  /**
   * POST /api/garmin/reauthorize
   * Get Garmin OAuth URL for re-authorization with updated scopes
   */
  app.post("/api/garmin/reauthorize", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { getReauthorizationUrl } = await import('./garmin-permissions-service');
      const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
      const authUrl = await getReauthorizationUrl(req.user!.userId, baseUrl);
      res.json({ authUrl });
    } catch (error: any) {
      console.error('Reauthorize error:', error);
      res.status(500).json({ error: error.message });
    }
  });

  /**
   * POST /api/garmin/disconnect
   * Disconnect Garmin device and stop receiving data
   */
  app.post("/api/garmin/disconnect", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { disconnectDevice } = await import('./garmin-permissions-service');
      await disconnectDevice(req.user!.userId);
      res.json({ success: true, message: 'Device disconnected' });
    } catch (error: any) {
      console.error('Disconnect error:', error);
      res.status(500).json({ error: error.message });
    }
  });

  // ==========================================
  // GARMIN PRODUCTION API ENDPOINTS
  // Required for Garmin Production App Approval
  // ==========================================

  /**
   * PING Endpoint - Garmin uses this to test if your server is alive
   * REQUIRED for production approval
   * Must respond within 30 seconds
   */
  app.post("/api/garmin/ping", (req: Request, res: Response) => {
    console.log("📡 Garmin PING received");
    res.status(200).json({ 
      status: "ok",
      timestamp: new Date().toISOString(),
      service: "Ai Run Coach API"
    });
  });

  /**
   * User Permissions GET Endpoint
   * REQUIRED for production approval
   * Allows Garmin to query what permissions a user has granted
   */
  app.get("/api/garmin/user-permissions/:garminUserId", async (req: Request, res: Response) => {
    try {
      const { garminUserId } = req.params;
      console.log(`🔍 Garmin requesting permissions for user: ${garminUserId}`);

      // Find user by Garmin user ID (stored as deviceId in our system)
      const device = await db.query.connectedDevices.findFirst({
        where: (d, { and, eq }) => and(
          eq(d.deviceType, 'garmin'),
          eq(d.deviceId, garminUserId),
          eq(d.isActive, true)
        ),
      });

      if (!device) {
        console.log(`⚠️ No active Garmin device found for Garmin user ${garminUserId}`);
        return res.status(404).json({ 
          error: "User not found or no active Garmin connection" 
        });
      }

      // Return permissions the user has granted
      res.status(200).json({
        userId: garminUserId,
        permissions: [
          "WELLNESS_READ",
          "ACTIVITY_READ",
          "SLEEP_READ",
          "HEARTRATE_READ",
          "STRESS_READ",
          "BODY_COMPOSITION_READ",
          "RESPIRATION_READ",
          "PULSE_OX_READ",
          "HRV_READ"
        ],
        status: "active",
        connectedAt: device.createdAt,
        lastSync: device.lastSyncAt
      });

      console.log(`✅ Returned permissions for Garmin user ${garminUserId}`);
    } catch (error: any) {
      console.error("Error fetching user permissions:", error);
      res.status(500).json({ error: "Failed to fetch user permissions" });
    }
  });

  /**
   * ACTIVITY UPLOAD Endpoint - Upload Ai Run Coach runs to Garmin Connect
   * Allows two-way sync: READ from Garmin + WRITE to Garmin
   * Requires Training/Courses API permissions
   */
  app.post("/api/garmin/upload-run", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { runId } = req.body;

      if (!runId) {
        return res.status(400).json({ error: "runId is required" });
      }

      console.log(`📤 Upload to Garmin requested for run: ${runId}`);

      // Get run data from database
      const run = await db.query.runs.findFirst({
        where: (r, { eq }) => eq(r.id, runId),
      });

      if (!run) {
        return res.status(404).json({ error: "Run not found" });
      }

      // Check if user owns this run
      if (run.userId !== req.user!.userId) {
        return res.status(403).json({ error: "Unauthorized - run belongs to different user" });
      }

      // Check if already uploaded
      if (run.uploadedToGarmin) {
        return res.status(200).json({
          success: true,
          message: "Run already uploaded to Garmin",
          garminActivityId: run.garminActivityId,
          alreadyUploaded: true,
        });
      }

      // Check if this run came FROM Garmin (don't upload back)
      if (run.externalSource === 'garmin') {
        return res.status(400).json({
          error: "Cannot upload Garmin-sourced runs back to Garmin",
        });
      }

      // Get Garmin connection
      const devices = await storage.getConnectedDevices(req.user!.userId);
      const garminDevice = devices.find(d => d.deviceType === 'garmin' && d.isActive);

      if (!garminDevice || !garminDevice.accessToken) {
        return res.status(400).json({
          error: "Garmin not connected. Please connect Garmin first.",
        });
      }

      // Import garmin service
      const garminService = await import("./garmin-service");

      // Upload to Garmin
      const result = await garminService.uploadRunToGarmin(
        req.user!.userId,
        run,
        garminDevice.accessToken,
        garminDevice.refreshToken!,
        garminDevice.tokenExpiresAt!
      );

      if (result.success) {
        console.log(`✅ Run ${runId} uploaded to Garmin successfully`);
        if (result.garminActivityId) {
          console.log(`   Garmin Activity ID: ${result.garminActivityId}`);
        }

        res.json({
          success: true,
          message: "Run uploaded to Garmin Connect successfully",
          garminActivityId: result.garminActivityId,
        });
      } else {
        console.error(`❌ Failed to upload run ${runId}:`, result.error);
        res.status(500).json({
          success: false,
          error: result.error || "Failed to upload to Garmin",
        });
      }
    } catch (error: any) {
      console.error("Garmin upload error:", error);
      res.status(500).json({ error: "Failed to upload run to Garmin" });
    }
  });

  // ==========================================
  // GARMIN PUSH WEBHOOK ENDPOINTS
  // These endpoints receive real-time data from Garmin's servers
  // No auth required - Garmin validates with their own mechanism
  //
  // IMPORTANT: Routes are mounted at BOTH /api/garmin/webhook/* (singular)
  // AND /api/garmin/webhooks/* (plural) because the Garmin developer portal
  // was configured with "webhooks" (plural) for some endpoints.
  // ==========================================

  // Helper to register a handler on both singular and plural webhook paths
  const garminWebhook = (path: string, handler: (req: Request, res: Response) => Promise<any>) => {
    app.post(`/api/garmin/webhook/${path}`, handler);
    app.post(`/api/garmin/webhooks/${path}`, handler);
  };

  // Helper to find user by Garmin user access token
  // The userAccessToken in Garmin webhooks is the same as the OAuth access token we store
  const findUserByGarminToken = async (userAccessToken: string) => {
    const device = await db.query.connectedDevices.findFirst({
      where: (d, { and, eq }) => and(
        eq(d.deviceType, 'garmin'),
        eq(d.accessToken, userAccessToken)
      ),
    });
    return device;
  };

  /**
   * Resolve which app user a Garmin wellness webhook belongs to.
   *
   * Priority order:
   *  1. payload.userId  → numeric Garmin user ID stored in connected_devices.device_id
   *  2. Single-device fallback — if only one Garmin account is connected it must be theirs
   *
   * The old date+run matching is intentionally removed: it silently fails on rest
   * days (the most common case that triggered the "Cannot map to user" warning).
   */


  // ACTIVITY - Activities (when user completes a run/walk)
  // Enhanced with comprehensive logging, notifications, and webhook event tracking
  garminWebhook("activities", async (req: Request, res: Response) => {
    const eventIds: string[] = [];
    
    try {
      console.log('[Garmin Webhook] Received activities push:', JSON.stringify(req.body).slice(0, 1000));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process activities asynchronously (non-blocking)
      const activities = req.body.activities || [];
      
      if (activities.length === 0) {
        console.log('[Garmin Webhook] No activities in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${activities.length} activities`);
      
      for (const activity of activities) {
        let webhookEventId: string | null = null;
        
        try {
          // Determine user - handle both access token and direct user ID lookup
          const userAccessToken = activity.userAccessToken;
          let device;
          
          if (userAccessToken) {
            device = await findUserByGarminToken(userAccessToken);
          } else if (activity.userId) {
            // Fallback: lookup by Garmin user ID if access token not provided
            device = await db.query.connectedDevices.findFirst({
              where: (d, { and, eq }) => and(
                eq(d.deviceType, 'garmin'),
                eq(d.deviceId, activity.userId)
              ),
            });
          }
          
          // Create initial webhook event log entry
          const activityType = (activity.activityType || 'RUNNING').toUpperCase();
          // Garmin's own activity classification (RUNNING/WALKING/TRAIL_WALK/FITNESS_WALKING/etc.)
          // must map to our sessionType so walk activities synced via the Health API webhook
          // don't silently default to "run" (the runs table's schema default) and get run-worded
          // AI coaching/summaries for what was actually a walk.
          const sessionType = activityType.includes('WALK') ? 'walk' : 'run';
          const isRunOrWalk = [
            'RUNNING', 'WALKING', 'TRAIL_RUNNING', 'TREADMILL_RUNNING', 
            'INDOOR_WALKING', 'WHEELCHAIR_PUSH_WALK', 'WHEELCHAIR_PUSH_RUN',
            'INDOOR_RUNNING', 'TRAIL_WALK', 'OUTDOOR_WALK'
          ].includes(activityType);
          
          const webhookEvent = await storage.createGarminWebhookEvent({
            webhookType: 'activities',
            activityId: String(activity.activityId),
            userId: device?.userId,
            deviceId: activity.userId,
            status: 'received',
            activityType: activityType,
            distanceInMeters: activity.distanceInMeters,
            durationInSeconds: activity.durationInSeconds,
            rawPayload: activity,
            isProcessed: false,
          });
          webhookEventId = webhookEvent.id;
          eventIds.push(webhookEventId);
          
          if (!device) {
            console.warn(`⚠️ [Garmin Webhook] Could not map activity ${activity.activityId} to user (userId: ${activity.userId}, hasToken: ${!!userAccessToken})`);
            
            // Update webhook event with failure
            await storage.updateGarminWebhookEvent(webhookEventId, {
              status: 'failed',
              errorMessage: 'User not found for activity',
              isProcessed: true,
              processedAt: new Date(),
            });
            
            // Queue for retry if user not found
            await db.insert(webhookFailureQueue).values({
              webhookType: 'activities',
              payload: activity,
              error: 'User not found for activity',
              nextRetryAt: new Date(Date.now() + 5 * 60 * 1000), // Retry in 5 minutes
            });
            continue;
          }
          
          console.log(`[Garmin Webhook] Processing activity for user ${device.userId}: ${activity.activityName || activityType} (type: ${activityType})`);
          
          // Update webhook event with user info
          await storage.updateGarminWebhookEvent(webhookEventId, {
            userId: device.userId,
          });
          
          // Store full activity in garmin_activities table with all available fields
          const [garminActivity] = await db.insert(garminActivities).values({
            userId: device.userId,
            garminActivityId: String(activity.activityId),
            summaryId: activity.summaryId,
            activityName: activity.activityName,
            activityDescription: activity.activityDescription,
            activityType: activityType,
            eventType: activity.eventType,
            startTimeInSeconds: activity.startTimeInSeconds,
            startTimeOffsetInSeconds: activity.startTimeOffsetInSeconds,
            durationInSeconds: activity.durationInSeconds,
            distanceInMeters: activity.distanceInMeters,
            averageHeartRateInBeatsPerMinute: activity.averageHeartRateInBeatsPerMinute,
            maxHeartRateInBeatsPerMinute: activity.maxHeartRateInBeatsPerMinute,
            averageSpeedInMetersPerSecond: activity.averageSpeedInMetersPerSecond,
            maxSpeedInMetersPerSecond: activity.maxSpeedInMetersPerSecond,
            averagePaceInMinutesPerKilometer: activity.averagePaceInMinutesPerKilometer,
            averagePowerInWatts: activity.averagePowerInWatts,
            maxPowerInWatts: activity.maxPowerInWatts,
            normalizedPowerInWatts: activity.normalizedPowerInWatts,
            averageRunCadenceInStepsPerMinute: activity.averageRunCadenceInStepsPerMinute,
            maxRunCadenceInStepsPerMinute: activity.maxRunCadenceInStepsPerMinute,
            averagePushCadenceInPushesPerMinute: activity.averagePushCadenceInPushesPerMinute,
            maxPushCadenceInPushesPerMinute: activity.maxPushCadenceInPushesPerMinute,
            pushes: activity.pushes,
            startLatitude: activity.startingLatitudeInDegree,
            startLongitude: activity.startingLongitudeInDegree,
            totalElevationGainInMeters: activity.totalElevationGainInMeters,
            totalElevationLossInMeters: activity.totalElevationLossInMeters,
            activeKilocalories: activity.activeKilocalories,
            bmrKilocalories: activity.bmrKilocalories,
            aerobicTrainingEffect: activity.aerobicTrainingEffect,
            anaerobicTrainingEffect: activity.anaerobicTrainingEffect,
            trainingEffectLabel: activity.trainingEffectLabel,
            vo2Max: activity.vO2Max,
            deviceName: activity.deviceName,
            userAccessToken: userAccessToken,
            rawData: activity,
          }).returning();
          
          // If it's a run/walk, process for merging or create new run record
          if (isRunOrWalk && activity.distanceInMeters > 0) {
            const startTime = new Date((activity.startTimeInSeconds || 0) * 1000);
            const durationSeconds = activity.durationInSeconds || 0;
            const distanceKm = (activity.distanceInMeters || 0) / 1000;
            
            // Calculate average pace in min/km format
            let avgPace = '';
            if (distanceKm > 0 && durationSeconds > 0) {
              const paceSeconds = durationSeconds / distanceKm;
              const mins = Math.floor(paceSeconds / 60);
              const secs = Math.floor(paceSeconds % 60);
              avgPace = `${mins}:${secs.toString().padStart(2, '0')}`;
            }

            // Extract detailed metrics from Garmin activity
            // This includes pace data, HR data, GPS track, and km splits
            const detailedMetrics = buildDetailedMetricsFromGarminActivity(activity);

            // FUZZY MATCH: Try to find existing AiRunCoach run to merge with
            const mergeCandidate = await fuzzyMatchGarminToAiRunCoachRun(
              {
                id: garminActivity.id,
                userId: device.userId,
                activityType: activityType,
                startTimeInSeconds: activity.startTimeInSeconds,
                durationInSeconds: durationSeconds,
                distanceInMeters: activity.distanceInMeters,
                averageHeartRateInBeatsPerMinute: activity.averageHeartRateInBeatsPerMinute,
                maxHeartRateInBeatsPerMinute: activity.maxHeartRateInBeatsPerMinute,
                averageSpeedInMetersPerSecond: activity.averageSpeedInMetersPerSecond,
                maxSpeedInMetersPerSecond: activity.maxSpeedInMetersPerSecond,
                averagePaceInMinutesPerKilometer: activity.averagePaceInMinutesPerKilometer,
                totalElevationGainInMeters: activity.totalElevationGainInMeters,
                totalElevationLossInMeters: activity.totalElevationLossInMeters,
                activeKilocalories: activity.activeKilocalories,
                deviceName: activity.deviceName,
                summaryId: activity.summaryId,
              } as any,
              device.userId
            );

            let runId: string;
            let notificationType: 'new_activity' | 'run_enriched' | null = null;
            let matchScore: number | undefined;

            if (mergeCandidate && mergeCandidate.matchScore > 50) {
              // MERGE: Enhance existing run with Garmin data
              console.log(`[Garmin Webhook] 🔗 Fuzzy matched to existing run ${mergeCandidate.aiRunCoachRunId}`);
              console.log(`   Match confidence: ${mergeCandidate.matchScore}% - ${mergeCandidate.matchReasons.join(", ")}`);
              
              // Merge Garmin data into existing run
              await mergeGarminActivityWithAiRunCoachRun(
                mergeCandidate.aiRunCoachRunId,
                {
                  id: garminActivity.id,
                  userId: device.userId,
                  activityType: activityType,
                  startTimeInSeconds: activity.startTimeInSeconds,
                  durationInSeconds: durationSeconds,
                  distanceInMeters: activity.distanceInMeters,
                  averageHeartRateInBeatsPerMinute: activity.averageHeartRateInBeatsPerMinute,
                  maxHeartRateInBeatsPerMinute: activity.maxHeartRateInBeatsPerMinute,
                  averageSpeedInMetersPerSecond: activity.averageSpeedInMetersPerSecond,
                  maxSpeedInMetersPerSecond: activity.maxSpeedInMetersPerSecond,
                  averagePaceInMinutesPerKilometer: activity.averagePaceInMinutesPerKilometer,
                  totalElevationGainInMeters: activity.totalElevationGainInMeters,
                  totalElevationLossInMeters: activity.totalElevationLossInMeters,
                  activeKilocalories: activity.activeKilocalories,
                  deviceName: activity.deviceName,
                  summaryId: activity.summaryId,
                } as any,
                mergeCandidate,
                device.userId
              );

              runId = mergeCandidate.aiRunCoachRunId;
              matchScore = mergeCandidate.matchScore;
              notificationType = 'run_enriched';
              
              // Update webhook event
              await storage.updateGarminWebhookEvent(webhookEventId, {
                status: 'merged_run',
                matchScore: mergeCandidate.matchScore,
                matchedRunId: mergeCandidate.aiRunCoachRunId,
                newRunId: null,
                isProcessed: true,
                processedAt: new Date(),
              });
              
              console.log(`✅ [Garmin Webhook] Merged Garmin activity with existing run`);

            } else {
              // CREATE: No match found, create new run record
              console.log(`[Garmin Webhook] ➕ No matching run found, creating new record`);
              
              const [newRun] = await db.insert(runs).values({
                userId: device.userId,
                distance: distanceKm,
                duration: durationSeconds,
                avgPace,
                avgHeartRate: activity.averageHeartRateInBeatsPerMinute,
                maxHeartRate: activity.maxHeartRateInBeatsPerMinute,
                calories: activity.activeKilocalories,
                cadence: activity.averageRunCadenceInStepsPerMinute ? Math.round(activity.averageRunCadenceInStepsPerMinute) : null,
                elevation: activity.totalElevationGainInMeters,
                elevationGain: activity.totalElevationGainInMeters,
                elevationLoss: activity.totalElevationLossInMeters,
                difficulty: activityType === 'TRAIL_RUNNING' || activityType === 'TRAIL_WALK' ? 'hard' : 'moderate',
                sessionType,
                startLat: activity.startingLatitudeInDegree,
                startLng: activity.startingLongitudeInDegree,
                name: activity.activityName || `${activityType.replace(/_/g, ' ')} from Garmin`,
                startedAt: startTime,
                ...(await runLocalStart(device.userId, startTime)),
                completedAt: startTime,
                externalId: String(activity.activityId),
                externalSource: 'garmin',
                terrainType: determineTerrain(activityType),
                isPublic: false,
                hasGarminData: true,
                garminActivityId: String(activity.activityId),
                garminSummaryId: activity.summaryId,
                
                // Detailed metrics from Garmin
                paceData: detailedMetrics.paceData,
                heartRateData: detailedMetrics.heartRateData,
                kmSplits: detailedMetrics.kmSplits,
                gpsTrack: detailedMetrics.gpsTrack,
                elevationProfile: detailedMetrics.elevationProfile,
              }).returning();
              void ensureRunWeather(newRun.id);
              afterWatchRunSaved(newRun.id); // workout_type default + route memory

              runId = newRun.id;
              notificationType = 'new_activity';
              
              // Update webhook event
              await storage.updateGarminWebhookEvent(webhookEventId, {
                status: 'created_run',
                matchScore: mergeCandidate?.matchScore || 0,
                newRunId: newRun.id,
                isProcessed: true,
                processedAt: new Date(),
              });
              
              console.log(`[Garmin Webhook] Created new run record ${newRun.id} from Garmin activity ${activity.activityId}`);
            }
            
            // Link the Garmin activity to the run
            await db.update(garminActivities)
              .set({ runId, isProcessed: true })
              .where(eq(garminActivities.id, garminActivity.id));
            
            // Update user stats cache (personal bests, all-time stats)
            // This triggers a full recompute of PBs including any new splits from Garmin data
            try {
              const runForCache = await db.query.runs.findFirst({
                where: (r, { eq }) => eq(r.id, runId),
              });
              if (runForCache) {
                onRunSaved(device.userId, runForCache).catch(err =>
                  console.error('[Garmin Webhook] onRunSaved failed:', err)
                );
              }
            } catch (cacheErr) {
              console.error('[Garmin Webhook] Error updating stats cache:', cacheErr);
            }
            
            // Send notification to user
            if (notificationType) {
              try {
                const notificationResult = await sendActivityNotification(
                  device.userId,
                  activity,
                  notificationType,
                  runId,
                  matchScore
                );
                
                // Update webhook event with notification status
                await storage.updateGarminWebhookEvent(webhookEventId, {
                  notificationSent: notificationResult.inAppSent || notificationResult.pushSent,
                  notificationType: notificationType,
                });
                
                console.log(`[Garmin Webhook] Notification sent: ${notificationType} (inApp: ${notificationResult.inAppSent}, push: ${notificationResult.pushSent})`);
              } catch (notifyError) {
                console.error(`[Garmin Webhook] Failed to send notification:`, notifyError);
              }
            }
            
            // ── Auto-complete linked coaching plan session ────────────────────
            // Two-tier matching strategy:
            //
            // Tier 1 — Companion session (explicit link):
            //   If the iOS/web app stored a plannedWorkoutId on the companion session
            //   (by passing it in the session/start payload), use that to mark the
            //   exact workout as Done.  This is the most precise match.
            //
            // Tier 2 — Date-based matching (implicit link):
            //   For watch-only runs (e.g., Garmin-started without the phone app
            //   storing a workoutId), match against any single un-completed, non-rest
            //   planned workout for the user's active plans that is scheduled for the
            //   same calendar date as the run.  This covers the common case where the
            //   user runs their scheduled session entirely on the watch.
            setImmediate(() => {
              (async () => {
                try {
                  const activityStartMs = (activity.startTimeInSeconds || 0) * 1000;
                  const activityStartDate = new Date(activityStartMs);

                  // ── Tier 1: companion session lookup ──────────────────────────
                  const windowMs = 10 * 60 * 1000; // ±10 min tolerance
                  const windowStart = new Date(activityStartMs - windowMs);
                  const windowEnd   = new Date(activityStartMs + windowMs);

                  const [matchedSession] = await db
                    .select()
                    .from(garminCompanionSessions)
                    .where(
                      and(
                        eq(garminCompanionSessions.userId, device.userId),
                        isNotNull(garminCompanionSessions.plannedWorkoutId),
                        gte(garminCompanionSessions.startedAt, windowStart),
                        lte(garminCompanionSessions.startedAt, windowEnd)
                      )
                    )
                    .orderBy(sql`ABS(EXTRACT(EPOCH FROM (started_at - ${activityStartDate.toISOString()}::timestamptz)))`)
                    .limit(1);

                  if (matchedSession?.plannedWorkoutId) {
                    const [workout] = await db
                      .select()
                      .from(plannedWorkouts)
                      .where(eq(plannedWorkouts.id, matchedSession.plannedWorkoutId))
                      .limit(1);

                    if (workout && !workout.isCompleted) {
                      await db.update(plannedWorkouts)
                        .set({ isCompleted: true, completedRunId: runId })
                        .where(eq(plannedWorkouts.id, matchedSession.plannedWorkoutId));
                      // Mirror the link on the run
                      await db.update(runs)
                        .set({
                          linkedWorkoutId: matchedSession.plannedWorkoutId,
                          linkedPlanId: workout.trainingPlanId ?? null,
                          workoutType: workout.workoutType ?? null,
                          workoutIntensity: workout.intensity ?? null,
                          workoutDescription: workout.description ?? null,
                        })
                        .where(eq(runs.id, runId));
                      console.log(`✅ [Garmin Webhook] Tier-1: auto-completed planned workout ${matchedSession.plannedWorkoutId} via companion session for run ${runId}`);
                      return; // Done — no need for Tier-2 lookup
                    } else if (workout?.isCompleted) {
                      console.log(`[Garmin Webhook] Planned workout ${matchedSession.plannedWorkoutId} already completed — skipping`);
                      return;
                    }
                  }

                  // ── Tier 2: date-based matching ───────────────────────────────
                  // Build a YYYY-MM-DD string in the local time offset sent by the watch.
                  // Garmin provides startTimeOffsetInSeconds (UTC offset at activity location).
                  const tzOffsetMs = (activity.startTimeOffsetInSeconds || 0) * 1000;
                  const localMs = activityStartMs + tzOffsetMs;
                  const localDate = new Date(localMs);
                  const runDateStr = localDate.toISOString().split('T')[0]; // YYYY-MM-DD

                  // Find the user's active training plans
                  const activePlans = await db
                    .select({ id: trainingPlans.id })
                    .from(trainingPlans)
                    .where(
                      and(
                        eq(trainingPlans.userId, device.userId),
                        eq(trainingPlans.status, 'active')
                      )
                    );

                  if (activePlans.length === 0) {
                    console.log(`[Garmin Webhook] No active plans — skipping date-based workout match`);
                    return;
                  }

                  const planIds = activePlans.map(p => p.id);

                  // Look for non-rest, non-completed workouts scheduled for today
                  const candidates = await db
                    .select()
                    .from(plannedWorkouts)
                    .where(
                      and(
                        // Must belong to one of the user's active plans
                        sql`${plannedWorkouts.trainingPlanId} = ANY(ARRAY[${sql.join(planIds.map(id => sql`${id}`), sql`, `)}]::text[])`,
                        eq(plannedWorkouts.scheduledDate, runDateStr),
                        eq(plannedWorkouts.isCompleted, false),
                        // Exclude rest days — they shouldn't be auto-completed by a run
                        sql`LOWER(COALESCE(${plannedWorkouts.workoutType}, '')) NOT IN ('rest', 'off', 'cross_training')`
                      )
                    );

                  if (candidates.length === 1) {
                    // Unambiguous single match — safe to auto-complete
                    const [workout] = candidates;
                    await db.update(plannedWorkouts)
                      .set({ isCompleted: true, completedRunId: runId })
                      .where(eq(plannedWorkouts.id, workout.id));
                    // Mirror the link on the run
                    await db.update(runs)
                      .set({
                        linkedWorkoutId: workout.id,
                        linkedPlanId: workout.trainingPlanId ?? null,
                        workoutType: workout.workoutType ?? null,
                        workoutIntensity: workout.intensity ?? null,
                        workoutDescription: workout.description ?? null,
                      })
                      .where(eq(runs.id, runId));
                    console.log(`✅ [Garmin Webhook] Tier-2: auto-completed planned workout ${workout.id} (scheduled ${runDateStr}) for run ${runId}`);
                  } else if (candidates.length > 1) {
                    console.log(`[Garmin Webhook] Tier-2: ${candidates.length} planned workouts on ${runDateStr} — ambiguous, skipping auto-complete`);
                  } else {
                    console.log(`[Garmin Webhook] Tier-2: no planned workout found for ${runDateStr}`);
                  }
                } catch (err) {
                  console.error("[Garmin Webhook] Failed to auto-complete planned workout:", err);
                }
              })();
            });

            // Trigger plan reassessment asynchronously.
            // For MERGED runs (run_enriched): the phone run already had reassessment
            // fired from POST /api/runs — skip to avoid duplicate GPT-4o calls and
            // redundant plan adaptations. Garmin adds HR/training-effect data, but
            // those were already present at assessment time (Garmin data often syncs
            // before the webhook arrives).
            // For NEW runs created solely from Garmin webhook (new_activity): always
            // run — this is the first and only assessment for that run.
            if (notificationType === 'new_activity') {
              setImmediate(() => {
                (async () => {
                  try {
                    console.log(`[Garmin Webhook] Triggering plan reassessment for new run ${runId}`);
                    await reassessTrainingPlansWithRunData(device.userId, runId);
                  } catch (err) {
                    console.error("[Garmin Webhook] Plan reassessment failed:", err);
                  }
                })();
              });
            } else {
              console.log(`[Garmin Webhook] Skipping plan reassessment for merged run ${runId} — already assessed at run save`);
            }
            
          } else if (!isRunOrWalk) {
            console.log(`⏭️ [Garmin Webhook] Skipping non-running activity: ${activityType}`);
            
            await storage.updateGarminWebhookEvent(webhookEventId, {
              status: 'skipped',
              errorMessage: `Non-running activity type: ${activityType}`,
              isProcessed: true,
              processedAt: new Date(),
            });
            
          } else if (activity.distanceInMeters <= 0) {
            console.log(`⏭️ [Garmin Webhook] Skipping activity with no distance: ${activity.activityId}`);
            
            await storage.updateGarminWebhookEvent(webhookEventId, {
              status: 'skipped',
              errorMessage: 'Activity has no distance',
              isProcessed: true,
              processedAt: new Date(),
            });
          }
          
        } catch (activityError: any) {
          console.error(`❌ [Garmin Webhook] Error processing activity ${activity.activityId}:`, activityError.message);
          
          // Update webhook event with failure
          if (webhookEventId) {
            await storage.updateGarminWebhookEvent(webhookEventId, {
              status: 'failed',
              errorMessage: activityError.message,
              isProcessed: true,
              processedAt: new Date(),
            }).catch(() => {}); // Ignore update errors
          }
          
          // Queue failed activity for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'activities',
            userId: activity.userId,
            payload: activity,
            error: activityError.message,
            nextRetryAt: new Date(Date.now() + 10 * 60 * 1000), // Retry in 10 minutes
          }).catch(queueError => {
            console.error(`❌ Failed to queue activity for retry:`, queueError);
          });
          // Continue processing other activities
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${activities.length} activities`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] Activities handler error:', error);
      // Note: HTTP 200 already sent to Garmin, so we can't change response here
    }
  });

  // Helper function to determine terrain type from activity type
  function determineTerrain(activityType: string): string {
    const type = activityType.toUpperCase();
    if (type.includes('TRAIL')) return 'trail';
    if (type.includes('TREADMILL') || type.includes('INDOOR')) return 'treadmill';
    if (type.includes('TRACK')) return 'track';
    return 'road';
  }

  // ACTIVITY - Activity Details (detailed activity metrics with GPS/pace samples)
  // Enhanced to handle detailed activity data including time series samples
  garminWebhook("activity-details", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received activity details push:', JSON.stringify(req.body).slice(0, 1000));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process details asynchronously (non-blocking)
      const details = req.body || [];
      
      if (!Array.isArray(details) || details.length === 0) {
        console.log('[Garmin Webhook] No activity details in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${details.length} activity detail records`);
      
      for (const detail of details) {
        try {
          // Extract nested summary
          const summary = detail.summary || detail;
          const activityId = summary.activityId || detail.activityId;
          const samples = detail.samples || [];
          
          if (!activityId) {
            console.warn('[Garmin Webhook] Activity details missing activityId');
            continue;
          }
          
          // Find user via Garmin access token (if provided)
          const userAccessToken = summary.userAccessToken || detail.userAccessToken;
          let device;
          
          if (userAccessToken) {
            device = await findUserByGarminToken(userAccessToken);
          }
          
          if (!device) {
            console.warn(`⚠️ [Garmin Webhook] Could not map activity details ${activityId} to user`);
            continue;
          }
          
          console.log(`[Garmin Webhook] Processing detailed activity ${activityId} for user ${device.userId}`);
          
          // Find existing garmin activity record
          const existingActivity = await db.query.garminActivities.findFirst({
            where: eq(garminActivities.garminActivityId, String(activityId)),
          });
          
          if (existingActivity) {
            // Update with detailed information and samples
            const processedSamples = processSamples(samples);
            
            await db
              .update(garminActivities)
              .set({
                samples: samples.length > 0 ? processedSamples : null, // Store time series
                laps: detail.laps || null,
                splits: detail.splits || null,
                isProcessed: true,
                aiAnalysisGenerated: false,
              })
              .where(eq(garminActivities.id, existingActivity.id));
            
            console.log(`[Garmin Webhook] Updated activity ${activityId} with ${samples.length} samples`);
            
            // Update runs record with additional detail data if it exists
            if (existingActivity.runId) {
              const paceData = extractPaceData(samples);

              // ── Km splits ─────────────────────────────────────────────────────
              // Only write Garmin splits if the phone hasn't already stored its own
              // per-km splits.  The phone computes splits precisely at each km boundary
              // from wall-clock time; the Garmin webhook splits are "auto-lap" records
              // that often lack a `pace` field or use a decimal format ("5.38"), which
              // causes every split to display as "0:00 /km".  If the DB already has
              // phone-sourced splits we keep them; otherwise we normalise Garmin's
              // split data into the M:SS format the app expects.
              const [existingRunRow] = await db.select({ kmSplits: runs.kmSplits, paceData: runs.paceData }).from(runs).where(eq(runs.id, existingActivity.runId)).limit(1);
              const existingKmSplits = Array.isArray((existingRunRow as any)?.kmSplits) ? (existingRunRow as any).kmSplits : null;
              const hasPhoneSplits = existingKmSplits != null && existingKmSplits.length > 0;

              let normalizedSplits: any[] | null = null;
              if (!hasPhoneSplits) {
                // ── Priority 1: compute splits from per-second samples (most accurate) ──
                // Garmin's per-second data has cumulative distance + timestamps, so we can
                // find exact km-boundary crossings and compute a precise duration per km.
                const computedFromSamples = computeKmSplitsFromSamples(
                  Array.isArray(samples) ? samples : [],
                );
                if (computedFromSamples.length > 0) {
                  normalizedSplits = computedFromSamples;
                  console.log(`[Garmin Webhook] Computed ${computedFromSamples.length} km splits from per-second samples (paces: ${computedFromSamples.map((s: any) => s.pace).join(', ')})`);
                } else if (Array.isArray(detail.splits) && detail.splits.length > 0) {
                  // ── Priority 2: fall back to Garmin auto-lap records ──────────────────
                  // These sometimes have equal paces (averaged over the whole run) but are
                  // better than nothing when no sample data is available.
                  normalizedSplits = extractKmSplits(detail.splits);
                  console.log(`[Garmin Webhook] Fell back to ${normalizedSplits.length} Garmin auto-lap splits (samples unavailable)`);
                }
              }

              const hasCanonicalPace = Array.isArray((existingRunRow as any)?.paceData) &&
                (existingRunRow as any).paceData.length > 0;
              const updateSet: Record<string, any> = {};
              // Never null or replace a phone pace series from a webhook.
              if (!hasCanonicalPace && paceData.length > 0) {
                updateSet.paceData = { samples: paceData };
              }
              if (!hasPhoneSplits) {
                // Only set kmSplits when there's nothing to preserve from the phone
                updateSet.kmSplits = normalizedSplits && normalizedSplits.length > 0 ? normalizedSplits : null;
              }

              if (Object.keys(updateSet).length > 0) {
                await db
                  .update(runs)
                  .set(updateSet)
                  .where(eq(runs.id, existingActivity.runId));
              }
              
              console.log(`[Garmin Webhook] Updated runs record ${existingActivity.runId} with detailed metrics${hasPhoneSplits ? ' (preserved phone kmSplits)' : normalizedSplits ? ` (${normalizedSplits.length} Garmin splits normalised)` : ' (no splits)'}`);
            }
          } else {
            console.warn(`[Garmin Webhook] No existing garmin_activity found for ${activityId}, skipping detail update`);
          }
          
        } catch (detailError: any) {
          console.error(`❌ [Garmin Webhook] Error processing activity detail:`, detailError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'activity-details',
            userId: device?.userId,
            payload: detail,
            error: detailError.message,
            nextRetryAt: new Date(Date.now() + 10 * 60 * 1000),
          }).catch(queueError => {
            console.error(`❌ Failed to queue activity details for retry:`, queueError);
          });
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${details.length} activity detail records`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] Activity details handler error:', error);
      // HTTP 200 already sent to Garmin
    }
  });

  // Helper: Process time series samples into structured data
  function processSamples(samples: any[]): any[] {
    if (!samples || samples.length === 0) return [];
    
    return samples.map(sample => ({
      timestamp: (sample.startTimeInSeconds || 0) * 1000, // Convert to ms
      speed: sample.speedMetersPerSecond,
      distance: sample.totalDistanceInMeters,
      timerDuration: sample.timerDurationInSeconds,
      clockDuration: sample.clockDurationInSeconds,
      movingDuration: sample.movingDurationInSeconds,
    }));
  }

  // Helper: Extract pace data from samples for runs table
  function extractPaceData(samples: any[]): any[] {
    if (!samples || samples.length === 0) return [];
    
    return samples
      .filter(s => s.speedMetersPerSecond !== undefined && s.speedMetersPerSecond > 0)
      .map(sample => ({
        timestamp: (sample.startTimeInSeconds || 0) * 1000,
        speed: sample.speedMetersPerSecond,
        pace: sample.speedMetersPerSecond > 0 ? 1000 / sample.speedMetersPerSecond / 60 : null, // min/km
        distance: sample.totalDistanceInMeters,
      }));
  }

  // HEALTH - Sleeps (sleep data push)
  // HEALTH - Sleeps (detailed sleep analysis with stages, naps, SpO2)
  // Enhanced to handle complete sleep payload with naps array
  garminWebhook("sleeps", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received sleeps push:', JSON.stringify(req.body).slice(0, 1000));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process sleep data asynchronously (non-blocking)
      const sleeps = Array.isArray(req.body) ? req.body : (req.body.sleeps || []);
      
      if (sleeps.length === 0) {
        console.log('[Garmin Webhook] No sleep data in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${sleeps.length} sleep records`);
      
      // Find users
      const devices = await db.query.connectedDevices.findMany({
        where: eq(connectedDevices.deviceType, 'garmin'),
      });
      
      if (devices.length === 0) {
        console.warn('[Garmin Webhook] No active Garmin devices found for sleep');
        return;
      }
      
      for (const sleep of sleeps) {
        try {
          const date = sleep.calendarDate || new Date((sleep.startTimeInSeconds || 0) * 1000).toISOString().split('T')[0];
          
          // Use unified Garmin user resolver (handles token → userId → single-device fallback)
          const resolution = await resolveGarminUser(sleep);
          if (!resolution) {
            console.warn(`⚠️ [Garmin Webhook] Could not map sleep to user for date ${date} (garminUserId=${sleep.userId ?? 'none'}, hasToken: ${!!sleep.userAccessToken})`);
            continue;
          }
          const userId = resolution.userId;
          
          console.log(`[Garmin Webhook] Processing sleep for user ${userId}, date: ${date}`);
          
          // Calculate sleep stage percentages
          const totalSleep = sleep.durationInSeconds || 1;
          const deepPercent = ((sleep.deepSleepDurationInSeconds || 0) / totalSleep) * 100;
          const lightPercent = ((sleep.lightSleepDurationInSeconds || 0) / totalSleep) * 100;
          const remPercent = ((sleep.remSleepInSeconds || 0) / totalSleep) * 100;
          
          // Calculate sleep quality score (0-100)
          // Based on: deep%, REM%, restlessness, awake count
          const deepScore = Math.min(deepPercent * 1.5, 30); // Target 20%
          const remScore = Math.min(remPercent * 1.2, 25); // Target 20-25%
          const restlessnessScore = (sleep.sleepScores?.restlessness?.qualifierKey === 'EXCELLENT') ? 20 : 
                                   (sleep.sleepScores?.restlessness?.qualifierKey === 'GOOD') ? 15 : 10;
          const awakeScore = (sleep.sleepScores?.awakeCount?.qualifierKey === 'EXCELLENT') ? 15 : 
                            (sleep.sleepScores?.awakeCount?.qualifierKey === 'GOOD') ? 10 : 5;
          
          // Store all sleep fields
          const sleepData = {
            userId,
            date,
            totalSleepSeconds: sleep.durationInSeconds,
            deepSleepSeconds: sleep.deepSleepDurationInSeconds,
            lightSleepSeconds: sleep.lightSleepDurationInSeconds,
            remSleepSeconds: sleep.remSleepInSeconds,
            awakeSleepSeconds: sleep.awakeDurationInSeconds,
            unmeasurableSleepSeconds: sleep.unmeasurableSleepInSeconds,
            totalNapDurationSeconds: sleep.totalNapDurationInSeconds,
            napCount: (sleep.naps || []).length,
            deepSleepPercent: deepPercent,
            lightSleepPercent: lightPercent,
            remSleepPercent: remPercent,
            sleepScore: sleep.overallSleepScore?.value || 0,
            sleepQuality: sleep.overallSleepScore?.qualifierKey || 'UNKNOWN',
            validationType: sleep.validation, // AUTO_FINAL, MANUAL, etc.
            deepPercentageRating: sleep.sleepScores?.deepPercentage?.qualifierKey,
            lightPercentageRating: sleep.sleepScores?.lightPercentage?.qualifierKey,
            remPercentageRating: sleep.sleepScores?.remPercentage?.qualifierKey,
            restlessnessRating: sleep.sleepScores?.restlessness?.qualifierKey,
            awakeCountRating: sleep.sleepScores?.awakeCount?.qualifierKey,
            stressRating: sleep.sleepScores?.stress?.qualifierKey,
            totalDurationRating: sleep.sleepScores?.totalDuration?.qualifierKey,
            sleepSpO2Readings: sleep.timeOffsetSleepSpo2 || {},
            napsData: sleep.naps || [],
            summaryId: sleep.summaryId,
            startTimeInSeconds: sleep.startTimeInSeconds,
            startTimeOffsetInSeconds: sleep.startTimeOffsetInSeconds,
            rawData: sleep,
            syncedAt: new Date(),
          };
          
          // Try upsert - if conflict, update existing
          const existing = await db.query.garminWellnessMetrics.findFirst({
            where: and(
              eq(garminWellnessMetrics.userId, userId),
              eq(garminWellnessMetrics.date, date)
            )
          });
          
          if (existing) {
            await db.update(garminWellnessMetrics)
              .set(sleepData)
              .where(eq(garminWellnessMetrics.id, existing.id));
            console.log(`[Garmin Webhook] Updated sleep for ${date}: score=${sleep.overallSleepScore?.value}, quality=${sleep.overallSleepScore?.qualifierKey}, deep=${deepPercent.toFixed(0)}%, REM=${remPercent.toFixed(0)}%, naps=${(sleep.naps || []).length}`);
          } else {
            await db.insert(garminWellnessMetrics).values(sleepData);
            console.log(`[Garmin Webhook] Created sleep for ${date}: score=${sleep.overallSleepScore?.value}, quality=${sleep.overallSleepScore?.qualifierKey}, deep=${deepPercent.toFixed(0)}%, REM=${remPercent.toFixed(0)}%, naps=${(sleep.naps || []).length}`);
          }
          
        } catch (sleepError: any) {
          console.error(`❌ [Garmin Webhook] Error processing sleep:`, sleepError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'sleeps',
            payload: sleep,
            error: sleepError.message,
            nextRetryAt: new Date(Date.now() + 30 * 60 * 1000),
          }).catch(queueError => {
            console.error(`❌ Failed to queue sleep for retry:`, queueError);
          });
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${sleeps.length} sleep records`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] Sleep handler error:', error);
      // HTTP 200 already sent to Garmin
    }
  });

  // HEALTH - Stress (daily stress & body battery with activity breakdown)
  // Enhanced to handle time-series stress, body battery, and activity events
  garminWebhook("stress", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received stress push:', JSON.stringify(req.body).slice(0, 1000));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process stress data asynchronously (non-blocking)
      const stressData = Array.isArray(req.body) ? req.body : (req.body.stressData || []);
      
      if (stressData.length === 0) {
        console.log('[Garmin Webhook] No stress data in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${stressData.length} stress records`);
      
      // Find users
      const devices = await db.query.connectedDevices.findMany({
        where: eq(connectedDevices.deviceType, 'garmin'),
      });
      
      if (devices.length === 0) {
        console.warn('[Garmin Webhook] No active Garmin devices found for stress');
        return;
      }
      
      for (const stress of stressData) {
        try {
          const date = stress.calendarDate || new Date((stress.startTimeInSeconds || 0) * 1000).toISOString().split('T')[0];
          
          // Use unified Garmin user resolver (handles token → userId → single-device fallback)
          const resolution = await resolveGarminUser(stress);
          if (!resolution) {
            console.warn(`⚠️ [Garmin Webhook] Could not map stress to user for date ${date} (garminUserId=${stress.userId ?? 'none'}, hasToken: ${!!stress.userAccessToken})`);
            continue;
          }
          const userId = resolution.userId;
          
          console.log(`[Garmin Webhook] Processing stress for user ${userId}, date: ${date}`);
          
          // Calculate average stress from time-series data
          const stressValues = Object.values(stress.timeOffsetStressLevelValues || {}) as number[];
          const bodyBatteryValues = Object.values(stress.timeOffsetBodyBatteryValues || {}) as number[];
          
          let avgStress = 0;
          let maxStress = 0;
          let minStress = 100;
          
          if (stressValues.length > 0) {
            avgStress = stressValues.reduce((a, b) => a + b, 0) / stressValues.length;
            maxStress = Math.max(...stressValues);
            minStress = Math.min(...stressValues);
          }
          
          let avgBodyBattery = 0;
          let maxBodyBattery = 0;
          let minBodyBattery = 100;
          
          if (bodyBatteryValues.length > 0) {
            avgBodyBattery = bodyBatteryValues.reduce((a, b) => a + b, 0) / bodyBatteryValues.length;
            maxBodyBattery = Math.max(...bodyBatteryValues);
            minBodyBattery = Math.min(...bodyBatteryValues);
          }
          
          // Calculate activity event impacts
          const activityEvents = stress.bodyBatteryActivityEvents || [];
          const sleepImpact = activityEvents
            .filter((e: any) => e.eventType === 'SLEEP')
            .reduce((sum: number, e: any) => sum + (e.bodyBatteryImpact || 0), 0);
          
          const napImpact = activityEvents
            .filter((e: any) => e.eventType === 'NAP')
            .reduce((sum: number, e: any) => sum + (e.bodyBatteryImpact || 0), 0);
          
          const activityImpact = activityEvents
            .filter((e: any) => e.eventType === 'ACTIVITY')
            .reduce((sum: number, e: any) => sum + (e.bodyBatteryImpact || 0), 0);
          
          const recoveryImpact = activityEvents
            .filter((e: any) => e.eventType === 'RECOVERY')
            .reduce((sum: number, e: any) => sum + (e.bodyBatteryImpact || 0), 0);
          
          // Map stress level to qualifier
          let stressQualifier = 'MODERATE';
          if (avgStress < 20) stressQualifier = 'LOW';
          else if (avgStress < 40) stressQualifier = 'MODERATE';
          else if (avgStress < 60) stressQualifier = 'HIGH';
          else stressQualifier = 'VERY_HIGH';
          
          // Store stress & body battery data
          const stressFields = {
            userId,
            date,
            averageStressLevel: Math.round(avgStress),
            maxStressLevel: maxStress,
            minStressLevel: minStress,
            stressQualifier,
            stressReadings: stress.timeOffsetStressLevelValues || {},
            averageBodyBattery: Math.round(avgBodyBattery),
            maxBodyBattery,
            minBodyBattery,
            currentBodyBatteryLevel: stress.bodyBatteryDynamicFeedbackEvent?.bodyBatteryLevel || 'UNKNOWN',
            bodyBatteryReadings: stress.timeOffsetBodyBatteryValues || {},
            sleepBodyBatteryImpact: sleepImpact,
            napBodyBatteryImpact: napImpact,
            activityBodyBatteryImpact: activityImpact,
            recoveryBodyBatteryImpact: recoveryImpact,
            bodyBatteryActivityEvents: activityEvents,
            summaryId: stress.summaryId,
            startTimeInSeconds: stress.startTimeInSeconds,
            startTimeOffsetInSeconds: stress.startTimeOffsetInSeconds,
            durationInSeconds: stress.durationInSeconds,
            rawData: stress,
            syncedAt: new Date(),
          };
          
          // Try upsert - if conflict, update existing
          const existing = await db.query.garminWellnessMetrics.findFirst({
            where: and(
              eq(garminWellnessMetrics.userId, userId),
              eq(garminWellnessMetrics.date, date)
            )
          });
          
          if (existing) {
            await db.update(garminWellnessMetrics)
              .set(stressFields)
              .where(eq(garminWellnessMetrics.id, existing.id));
            console.log(`[Garmin Webhook] Updated stress for ${date}: avg=${avgStress.toFixed(0)}/100, battery=${avgBodyBattery.toFixed(0)}/100 (${stress.bodyBatteryDynamicFeedbackEvent?.bodyBatteryLevel}), events=${activityEvents.length}`);
          } else {
            await db.insert(garminWellnessMetrics).values(stressFields);
            console.log(`[Garmin Webhook] Created stress for ${date}: avg=${avgStress.toFixed(0)}/100, battery=${avgBodyBattery.toFixed(0)}/100 (${stress.bodyBatteryDynamicFeedbackEvent?.bodyBatteryLevel}), events=${activityEvents.length}`);
          }
          
        } catch (stressError: any) {
          console.error(`❌ [Garmin Webhook] Error processing stress:`, stressError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'stress',
            payload: stress,
            error: stressError.message,
            nextRetryAt: new Date(Date.now() + 30 * 60 * 1000),
          }).catch(queueError => {
            console.error(`❌ Failed to queue stress for retry:`, queueError);
          });
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${stressData.length} stress records`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] Stress handler error:', error);
      // HTTP 200 already sent to Garmin
    }
  });

  // HEALTH - HRV Summary (heart rate variability)
  // HEALTH - HRV (Heart Rate Variability - sleep quality indicator)
  // Enhanced to handle complete HRV data with time-series readings
  garminWebhook("hrv", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received HRV push:', JSON.stringify(req.body).slice(0, 1000));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process HRV data asynchronously (non-blocking)
      const hrvData = req.body.hrvSummaries || req.body || [];
      const hrvArray = Array.isArray(hrvData) ? hrvData : [hrvData];
      
      if (hrvArray.length === 0) {
        console.log('[Garmin Webhook] No HRV data in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${hrvArray.length} HRV records`);
      
      for (const hrv of hrvArray) {
        try {
          const userAccessToken = hrv.userAccessToken;
          const device = await findUserByGarminToken(userAccessToken);
          
          if (!device) {
            console.warn(`⚠️ [Garmin Webhook] Could not map HRV to user`);
            continue;
          }
          
          const date = hrv.calendarDate || new Date((hrv.startTimeInSeconds || 0) * 1000).toISOString().split('T')[0];
          console.log(`[Garmin Webhook] Processing HRV for user ${device.userId}, date: ${date}`);
          
          // Calculate HRV metrics from time series data
          let weeklyAvg = hrv.weeklyAvg;
          let statusQualifier = hrv.hrvStatus;
          
          if (hrv.hrvValues && Object.keys(hrv.hrvValues).length > 0) {
            const hrvReadingValues = Object.values(hrv.hrvValues) as number[];
            const avgReading = hrvReadingValues.reduce((a, b) => a + b, 0) / hrvReadingValues.length;
            
            // Determine status based on readings
            if (!statusQualifier) {
              if (avgReading >= 100) statusQualifier = 'BALANCED';
              else if (avgReading >= 70) statusQualifier = 'BALANCED';
              else if (avgReading >= 50) statusQualifier = 'UNBALANCED';
              else statusQualifier = 'LOW';
            }
          }
          
          // Map all available fields
          const hrvFields = {
            // Core HRV metrics
            hrvWeeklyAvg: hrv.weeklyAvg || weeklyAvg,
            hrvLastNightAvg: hrv.lastNightAvg,
            hrvLastNight5MinHigh: hrv.lastNight5MinHigh,
            hrvStatus: statusQualifier || hrv.hrvStatus,
            hrvFeedback: hrv.feedbackPhrase || hrv.feedback,
            
            // Baseline values (if provided)
            hrvBaselineLowUpper: hrv.baseline?.lowUpper,
            hrvBaselineBalancedLower: hrv.baseline?.balancedLow || hrv.baseline?.balancedLower,
            hrvBaselineBalancedUpper: hrv.baseline?.balancedUpper,
            
            // Time range
            hrvStartTimeGMT: hrv.startTimeGMT || new Date((hrv.startTimeInSeconds || 0) * 1000).toISOString(),
            hrvEndTimeGMT: hrv.endTimeGMT || new Date(((hrv.startTimeInSeconds || 0) + (hrv.durationInSeconds || 0)) * 1000).toISOString(),
            
            // Time series readings (for detailed analysis)
            hrvReadings: hrv.hrvValues,
            
            // Metadata
            syncedAt: new Date(),
          };
          
          // Upsert (create or update)
          const existing = await db.query.garminWellnessMetrics.findFirst({
            where: and(
              eq(garminWellnessMetrics.userId, device.userId),
              eq(garminWellnessMetrics.date, date)
            )
          });
          
          if (existing) {
            await db.update(garminWellnessMetrics)
              .set(hrvFields)
              .where(eq(garminWellnessMetrics.id, existing.id));
            console.log(`[Garmin Webhook] Updated HRV for ${date}: avg=${hrv.lastNightAvg}, status=${statusQualifier}`);
          } else {
            await db.insert(garminWellnessMetrics).values({
              userId: device.userId,
              date,
              ...hrvFields,
            });
            console.log(`[Garmin Webhook] Created HRV for ${date}: avg=${hrv.lastNightAvg}, status=${statusQualifier}`);
          }
          
        } catch (hrvError: any) {
          console.error(`❌ [Garmin Webhook] Error processing HRV:`, hrvError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'hrv',
            payload: hrv,
            error: hrvError.message,
            nextRetryAt: new Date(Date.now() + 30 * 60 * 1000),
          }).catch(queueError => {
            console.error(`❌ Failed to queue HRV for retry:`, queueError);
          });
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${hrvArray.length} HRV records`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] HRV handler error:', error);
      // HTTP 200 already sent to Garmin
    }
  });

  // HEALTH - Dailies (daily activity summary with Body Battery, steps, etc.)
  // HEALTH - Dailies (daily wellness summary data)
  // Enhanced to handle complete daily wellness data including goals and stress breakdown
  garminWebhook("dailies", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received dailies push:', JSON.stringify(req.body).slice(0, 1000));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process dailies asynchronously (non-blocking)
      const dailies = req.body.dailies || [];
      
      if (!Array.isArray(dailies) || dailies.length === 0) {
        console.log('[Garmin Webhook] No dailies data in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${dailies.length} daily records`);
      
      for (const daily of dailies) {
        try {
          // Resolve user: try access token first, then fall back to Garmin userId → deviceId lookup.
          // The token-first path can fail when the token has been refreshed since OAuth, so we
          // always cascade to the userId-based lookup rather than stopping after a token miss.
          let device;
          const userAccessToken = daily.userAccessToken;

          if (userAccessToken) {
            device = await findUserByGarminToken(userAccessToken);
          }

          if (!device) {
            // Use unified Garmin user resolver (handles token → userId → single-device fallback)
            const resolution = await resolveGarminUser(daily);
            if (resolution) {
              device = resolution.device ?? await db.query.connectedDevices.findFirst({
                where: (d, { eq }) => eq(d.userId, resolution.userId),
              });
            }
          }

          if (!device) {
            console.warn(`⚠️ [Garmin Webhook] Could not map dailies to user (userId: ${daily.userId || 'unknown'}, hasToken: ${!!userAccessToken})`);
            continue;
          }
          
          const date = daily.calendarDate || new Date((daily.startTimeInSeconds || 0) * 1000).toISOString().split('T')[0];
          console.log(`[Garmin Webhook] Processing daily for user ${device.userId}, date: ${date}`);
          
          // Comprehensive daily fields from your sample payload
          const dailyFields = {
            // Metadata
            summaryId: daily.summaryId,
            activityType: daily.activityType,
            startTimeInSeconds: daily.startTimeInSeconds,
            startTimeOffsetInSeconds: daily.startTimeOffsetInSeconds,
            
            // Heart rate data
            restingHeartRate: daily.restingHeartRateInBeatsPerMinute,
            minHeartRate: daily.minHeartRateInBeatsPerMinute,
            maxHeartRate: daily.maxHeartRateInBeatsPerMinute,
            averageHeartRate: daily.averageHeartRateInBeatsPerMinute,
            heartRateTimeOffsetValues: daily.timeOffsetHeartRateSamples, // Time series HR
            
            // Activity metrics
            steps: daily.steps,
            pushes: daily.pushes, // Wheelchair metric
            distanceMeters: daily.distanceInMeters,
            pushDistanceInMeters: daily.pushDistanceInMeters, // Wheelchair metric
            activeKilocalories: daily.activeKilocalories,
            bmrKilocalories: daily.bmrKilocalories,
            floorsClimbed: daily.floorsClimbed,
            floorsDescended: daily.floorsDescended,
            
            // Duration breakdown
            durationInSeconds: daily.durationInSeconds, // Total time awake
            activeTimeInSeconds: daily.activeTimeInSeconds, // Time in activity
            moderateIntensityDuration: daily.moderateIntensityDurationInSeconds,
            vigorousIntensityDuration: daily.vigorousIntensityDurationInSeconds,
            intensityDuration: daily.intensityDurationGoalInSeconds,
            sedentaryDuration: daily.sedentaryDurationInSeconds,
            sleepingDuration: daily.sleepingDurationInSeconds,
            activeDuration: daily.activeDurationInSeconds,
            
            // Daily goals
            stepsGoal: daily.stepsGoal,
            pushesGoal: daily.pushesGoal,
            floorsClimbedGoal: daily.floorsClimbedGoal,
            intensityGoal: daily.intensityDurationGoalInSeconds,
            
            // Body Battery
            bodyBatteryHigh: daily.bodyBatteryHighValue || daily.bodyBatteryHighestValue,
            bodyBatteryLow: daily.bodyBatteryLowestValue,
            bodyBatteryCurrent: daily.bodyBatteryMostRecentValue,
            bodyBatteryCharged: daily.bodyBatteryChargedValue,
            bodyBatteryDrained: daily.bodyBatteryDrainedValue,
            bodyBatteryVersion: daily.bodyBatteryVersion,
            
            // Stress data (comprehensive breakdown)
            averageStressLevel: daily.averageStressLevel,
            maxStressLevel: daily.maxStressLevel,
            stressDurationInSeconds: daily.stressDurationInSeconds, // Total stress time
            restStressDurationInSeconds: daily.restStressDurationInSeconds, // Rest stress
            activityStressDurationInSeconds: daily.activityStressDurationInSeconds, // Activity stress
            lowStressDurationInSeconds: daily.lowStressDurationInSeconds,
            mediumStressDurationInSeconds: daily.mediumStressDurationInSeconds,
            highStressDurationInSeconds: daily.highStressDurationInSeconds,
            
            // Raw payload
            rawData: daily,
            syncedAt: new Date(),
          };
          
          const existing = await db.query.garminWellnessMetrics.findFirst({
            where: and(
              eq(garminWellnessMetrics.userId, device.userId),
              eq(garminWellnessMetrics.date, date)
            )
          });
          
          if (existing) {
            await db.update(garminWellnessMetrics)
              .set(dailyFields)
              .where(eq(garminWellnessMetrics.id, existing.id));
            console.log(`[Garmin Webhook] Updated daily summary for ${date}`);
          } else {
            await db.insert(garminWellnessMetrics).values({
              userId: device.userId,
              date,
              ...dailyFields,
            });
            console.log(`[Garmin Webhook] Created daily summary for ${date}`);
          }
          
        } catch (dailyError: any) {
          console.error(`❌ [Garmin Webhook] Error processing daily:`, dailyError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'daily',
            userId: device?.userId,
            payload: daily,
            error: dailyError.message,
            nextRetryAt: new Date(Date.now() + 30 * 60 * 1000),
          }).catch(queueError => {
            console.error(`❌ Failed to queue daily for retry:`, queueError);
          });
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${dailies.length} daily records`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] Dailies handler error:', error);
      res.status(200).json({ success: true });
    }
  });

  // HEALTH - Body Compositions
  garminWebhook("body-compositions", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received body compositions push:', JSON.stringify(req.body).slice(0, 1000));
      
      const compositions = req.body.bodyCompositions || [];
      for (const comp of compositions) {
        const userAccessToken = comp.userAccessToken;
        const device = await findUserByGarminToken(userAccessToken);
        
        if (device) {
          const date = new Date((comp.measurementTimeInSeconds || 0) * 1000).toISOString().split('T')[0];
          console.log(`[Garmin Webhook] Processing body composition for user ${device.userId}, date: ${date}`);
          
          // Store in garminBodyComposition table
          await db.insert(garminBodyComposition).values({
            userId: device.userId,
            measurementTimeInSeconds: comp.measurementTimeInSeconds,
            measurementDate: date,
            weightInGrams: comp.weightInGrams,
            bmi: comp.bmi,
            bodyFatPercentage: comp.bodyFatPercentage,
            bodyWaterPercentage: comp.bodyWaterPercentage,
            boneMassInGrams: comp.boneMassInGrams,
            muscleMassInGrams: comp.muscleMassInGrams,
            physiqueRating: comp.physiqueRating,
            visceralFatRating: comp.visceralFatRating,
            metabolicAge: comp.metabolicAge,
            rawData: comp,
          });
        }
      }
      
      res.status(200).json({ success: true });
    } catch (error) {
      console.error('[Garmin Webhook] Body compositions error:', error);
      res.status(200).json({ success: true });
    }
  });

  // HEALTH - Pulse Ox
  // HEALTH - Pulse Ox (SpO2 - Oxygen Saturation measurements)
  // Enhanced to handle both on-demand and sleep SpO2 readings with time-series data
  garminWebhook("pulse-ox", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received pulse ox push:', JSON.stringify(req.body).slice(0, 1000));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process pulse ox data asynchronously (non-blocking)
      const pulseOxData = Array.isArray(req.body) ? req.body : (req.body.pulseOx || []);
      
      if (pulseOxData.length === 0) {
        console.log('[Garmin Webhook] No pulse ox data in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${pulseOxData.length} pulse ox records`);
      
      // Find users
      const devices = await db.query.connectedDevices.findMany({
        where: eq(connectedDevices.deviceType, 'garmin'),
      });
      
      if (devices.length === 0) {
        console.warn('[Garmin Webhook] No active Garmin devices found for pulse ox');
        return;
      }
      
      for (const pox of pulseOxData) {
        try {
          const date = pox.calendarDate || new Date((pox.startTimeInSeconds || 0) * 1000).toISOString().split('T')[0];
          
          // Use unified Garmin user resolver (handles token → userId → single-device fallback)
          const resolution = await resolveGarminUser(pox);
          if (!resolution) {
            console.warn(`⚠️ [Garmin Webhook] Could not map pulse ox to user for date ${date} (garminUserId=${pox.userId ?? 'none'}, hasToken: ${!!pox.userAccessToken})`);
            continue;
          }
          const userId = resolution.userId;
          
          console.log(`[Garmin Webhook] Processing pulse ox for user ${userId}, date: ${date}`);
          
          // Calculate metrics from time-series data
          const spo2Values = Object.values(pox.timeOffsetSpo2Values || {}) as number[];
          
          let minSpO2 = 100;
          let maxSpO2 = 0;
          let avgSpO2 = 0;
          
          if (spo2Values.length > 0) {
            minSpO2 = Math.min(...spo2Values);
            maxSpO2 = Math.max(...spo2Values);
            avgSpO2 = spo2Values.reduce((a, b) => a + b, 0) / spo2Values.length;
          }
          
          // Map to wellness metrics
          const poxFields = {
            avgSpO2: avgSpO2,
            minSpO2: minSpO2,
            onDemandReadings: pox.onDemand ? pox.timeOffsetSpo2Values : null,
            sleepSpO2Readings: !pox.onDemand ? pox.timeOffsetSpo2Values : null,
            syncedAt: new Date(),
          };
          
          const existing = await db.query.garminWellnessMetrics.findFirst({
            where: and(
              eq(garminWellnessMetrics.userId, userId),
              eq(garminWellnessMetrics.date, date)
            )
          });
          
          if (existing) {
            await db.update(garminWellnessMetrics)
              .set(poxFields)
              .where(eq(garminWellnessMetrics.id, existing.id));
            console.log(`[Garmin Webhook] Updated pulse ox for ${date}: avg=${avgSpO2.toFixed(1)}%, min=${minSpO2}%, type=${pox.onDemand ? 'on-demand' : 'sleep'}`);
          } else {
            await db.insert(garminWellnessMetrics).values({
              userId,
              date,
              ...poxFields,
            });
            console.log(`[Garmin Webhook] Created pulse ox for ${date}: avg=${avgSpO2.toFixed(1)}%, min=${minSpO2}%, type=${pox.onDemand ? 'on-demand' : 'sleep'}`);
          }
          
        } catch (poxError: any) {
          console.error(`❌ [Garmin Webhook] Error processing pulse ox:`, poxError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'pulse-ox',
            payload: pox,
            error: poxError.message,
            nextRetryAt: new Date(Date.now() + 30 * 60 * 1000),
          }).catch(queueError => {
            console.error(`❌ Failed to queue pulse ox for retry:`, queueError);
          });
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${pulseOxData.length} pulse ox records`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] Pulse ox handler error:', error);
      // HTTP 200 already sent to Garmin
    }
  });

  // HEALTH - Respiration (breathing rate monitoring)
  // Enhanced to handle time-series respiration data without userAccessToken
  garminWebhook("respiration", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received respiration push:', JSON.stringify(req.body).slice(0, 1000));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process respiration data asynchronously (non-blocking)
      const respirations = Array.isArray(req.body) ? req.body : (req.body.allDayRespiration || []);
      
      if (respirations.length === 0) {
        console.log('[Garmin Webhook] No respiration data in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${respirations.length} respiration records`);
      
      // Find users
      const devices = await db.query.connectedDevices.findMany({
        where: eq(connectedDevices.deviceType, 'garmin'),
      });
      
      if (devices.length === 0) {
        console.warn('[Garmin Webhook] No active Garmin devices found for respiration');
        return;
      }
      
      for (const resp of respirations) {
        try {
          const date = resp.calendarDate || new Date((resp.startTimeInSeconds || 0) * 1000).toISOString().split('T')[0];
          
          // Find user: try access token → Garmin userId → single-device fallback.
          // Date+run matching is skipped on rest days so it's not reliable.
          let userId: string | undefined;

          // Use unified Garmin user resolver (handles token → userId → single-device fallback)
          const resolution = await resolveGarminUser(resp);
          if (resolution) {
            userId = resolution.userId;
          }

          if (!userId) {
            console.warn(`⚠️ [Garmin Webhook] Could not map respiration to user for date ${date} (userId: ${resp.userId || 'unknown'}, hasToken: ${!!resp.userAccessToken})`);
            continue;
          }
          
          console.log(`[Garmin Webhook] Processing respiration for user ${userId}, date: ${date}`);
          
          // Calculate metrics from time-series data
          // Note: Garmin sends timeOffsetEpochToBreaths (breaths per minute at each epoch)
          const respirationValues = Object.values(resp.timeOffsetEpochToBreaths || {}) as number[];
          
          let minResp = 50;
          let maxResp = 0;
          let avgResp = 0;
          
          if (respirationValues.length > 0) {
            minResp = Math.min(...respirationValues);
            maxResp = Math.max(...respirationValues);
            avgResp = respirationValues.reduce((a, b) => a + b, 0) / respirationValues.length;
          }
          
          // Determine if this is sleep or waking respiration
          // Sleep respiration is typically lower (12-16 bpm) vs waking (12-20 bpm)
          const isDuringSleep = avgResp < 13; // Conservative estimate
          
          // Map to wellness metrics
          const respFields = {
            avgWakingRespirationValue: !isDuringSleep ? avgResp : undefined,
            avgSleepRespirationValue: isDuringSleep ? avgResp : undefined,
            highestRespirationValue: maxResp,
            lowestRespirationValue: minResp,
            syncedAt: new Date(),
          };
          
          const existing = await db.query.garminWellnessMetrics.findFirst({
            where: and(
              eq(garminWellnessMetrics.userId, userId),
              eq(garminWellnessMetrics.date, date)
            )
          });
          
          if (existing) {
            await db.update(garminWellnessMetrics)
              .set(respFields)
              .where(eq(garminWellnessMetrics.id, existing.id));
            console.log(`[Garmin Webhook] Updated respiration for ${date}: avg=${avgResp.toFixed(1)} bpm, range=${minResp}-${maxResp}`);
          } else {
            await db.insert(garminWellnessMetrics).values({
              userId,
              date,
              ...respFields,
            });
            console.log(`[Garmin Webhook] Created respiration for ${date}: avg=${avgResp.toFixed(1)} bpm, range=${minResp}-${maxResp}`);
          }
          
        } catch (respError: any) {
          console.error(`❌ [Garmin Webhook] Error processing respiration:`, respError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'respiration',
            payload: resp,
            error: respError.message,
            nextRetryAt: new Date(Date.now() + 30 * 60 * 1000),
          }).catch(queueError => {
            console.error(`❌ Failed to queue respiration for retry:`, queueError);
          });
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${respirations.length} respiration records`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] Respiration handler error:', error);
      // HTTP 200 already sent to Garmin
    }
  });

  // USER_DEREG ping — Garmin sends a GET to verify the endpoint is alive
  app.get("/api/garmin/webhook/deregistrations", (_req: Request, res: Response) => {
    res.status(200).json({ success: true });
  });
  app.get("/api/garmin/webhooks/deregistrations", (_req: Request, res: Response) => {
    res.status(200).json({ success: true });
  });

  // COMMON - Deregistrations (user disconnects Garmin) — POST for actual payloads
  garminWebhook("deregistrations", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received deregistration:', JSON.stringify(req.body).slice(0, 500));
      
      // IMPORTANT: Return 200 immediately to Garmin
      res.status(200).json({ success: true });
      
      const deregistrations = req.body.deregistrations || [];
      
      for (const dereg of deregistrations) {
        try {
          const userAccessToken = dereg.userAccessToken;
          const device = await findUserByGarminToken(userAccessToken);
          
          if (!device) {
            console.warn('[Garmin Webhook] Could not find device for deregistration token');
            continue;
          }
          
          const userId = device.userId;
          const deviceName = device.deviceName || 'Garmin Device';
          
          console.log(`[Garmin Webhook] Processing deregistration for user ${userId}, device: ${deviceName}`);
          
          // 1. Delete all Garmin data for this user
          console.log(`[Garmin] Deleting Garmin data for user ${userId}...`);
          
          await db.delete(garminActivities).where(eq(garminActivities.userId, userId));
          await db.delete(garminEpochsRaw).where(eq(garminEpochsRaw.userId, userId));
          await db.delete(garminEpochsAggregate).where(eq(garminEpochsAggregate.userId, userId));
          await db.delete(garminHealthSnapshots).where(eq(garminHealthSnapshots.userId, userId));
          await db.delete(garminWellnessMetrics).where(eq(garminWellnessMetrics.userId, userId));
          
          console.log(`[Garmin] Deleted all Garmin data for user ${userId}`);
          
          // 2. Mark device as inactive and clear tokens
          await db.update(connectedDevices)
            .set({ 
              isActive: false, 
              accessToken: null, 
              refreshToken: null,
              tokenExpiresAt: null,
              grantedScopes: null,
              updatedAt: new Date()
            })
            .where(eq(connectedDevices.id, device.id));
          
          console.log(`[Garmin Webhook] Marked device as inactive for user ${userId}`);
          
          // 3. Send push notification to user
          const { sendNotification } = await import('./notification-service');
          try {
            await sendNotification({
              userId,
              title: '🔌 Garmin Connection Removed',
              body: `Your connection to ${deviceName} has been removed. You can reconnect anytime in Settings.`,
              data: {
                action: 'garmin_deregistered',
                deviceName: deviceName,
              }
            });
            console.log(`[Garmin] Sent deregistration notification to user ${userId}`);
          } catch (notificationError: any) {
            console.warn(`[Garmin] Failed to send deregistration notification: ${notificationError.message}`);
            // Don't fail the whole deregistration if notification fails
          }
          
          console.log(`[Garmin Webhook] ✅ Deregistration complete for user ${userId}`);
        } catch (deregError: any) {
          console.error(`[Garmin Webhook] Error processing single deregistration:`, deregError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'deregistrations',
            userId: dereg.userAccessToken ? 'unknown' : undefined,
            payload: dereg,
            error: deregError.message,
            nextRetryAt: new Date(Date.now() + 30 * 60 * 1000),
          }).catch(queueError => {
            console.error(`[Garmin] Failed to queue deregistration for retry:`, queueError);
          });
        }
      }
    } catch (error: any) {
      console.error('[Garmin Webhook] Deregistrations error:', error);
      // Still return 200 since we already did
    }
  });

  // ==========================================
  // WEBHOOK FAILURE QUEUE MANAGEMENT ENDPOINTS
  // These endpoints allow monitoring and managing failed webhook processing
  // ==========================================

  /**
   * Get webhook failure queue statistics
   * Admin endpoint to monitor webhook processing health
   */
  app.get("/api/garmin/webhooks/queue/stats", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      // Check if user is admin
      const user = await db.query.users.findFirst({
        where: eq(users.id, req.user!.userId),
      });

      if (!user?.isAdmin) {
        return res.status(403).json({ error: "Admin access required" });
      }

      const { getWebhookQueueStats } = await import("./webhook-processor");
      const stats = await getWebhookQueueStats();

      res.json({
        success: true,
        data: stats,
        timestamp: new Date().toISOString(),
      });
    } catch (error: any) {
      console.error("Error getting webhook queue stats:", error);
      res.status(500).json({ error: "Failed to get queue stats" });
    }
  });

  /**
   * Get webhook failure queue items
   * Admin endpoint to view failed webhooks
   */
  app.get("/api/garmin/webhooks/queue/items", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      // Check if user is admin
      const user = await db.query.users.findFirst({
        where: eq(users.id, req.user!.userId),
      });

      if (!user?.isAdmin) {
        return res.status(403).json({ error: "Admin access required" });
      }

      const { webhookFailureQueue } = await import("@shared/schema");
      const items = await db.query.webhookFailureQueue.findMany({
        limit: 100,
        orderBy: (t, { desc }) => [desc(t.createdAt)],
      });

      res.json({
        success: true,
        data: items,
        count: items.length,
      });
    } catch (error: any) {
      console.error("Error getting webhook queue items:", error);
      res.status(500).json({ error: "Failed to get queue items" });
    }
  });

  /**
   * Retry a specific webhook
   * Admin endpoint to manually retry a failed webhook
   */
  app.post("/api/garmin/webhooks/queue/retry/:webhookId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      // Check if user is admin
      const user = await db.query.users.findFirst({
        where: eq(users.id, req.user!.userId),
      });

      if (!user?.isAdmin) {
        return res.status(403).json({ error: "Admin access required" });
      }

      const { webhookId } = req.params;
      const { retryWebhook } = await import("./webhook-processor");
      const success = await retryWebhook(webhookId);

      if (!success) {
        return res.status(404).json({ error: "Webhook not found" });
      }

      res.json({
        success: true,
        message: `Webhook ${webhookId} queued for retry`,
      });
    } catch (error: any) {
      console.error("Error retrying webhook:", error);
      res.status(500).json({ error: "Failed to retry webhook" });
    }
  });

  /**
   * Process webhook failure queue now
   * Admin endpoint to trigger immediate queue processing
   */
  app.post("/api/garmin/webhooks/queue/process", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      // Check if user is admin
      const user = await db.query.users.findFirst({
        where: eq(users.id, req.user!.userId),
      });

      if (!user?.isAdmin) {
        return res.status(403).json({ error: "Admin access required" });
      }

      const { processWebhookFailureQueue } = await import("./webhook-processor");
      const result = await processWebhookFailureQueue();

      res.json({
        success: true,
        data: result,
        message: `Processed webhook queue: ${result.retried} retried, ${result.failed} failed`,
      });
    } catch (error: any) {
      console.error("Error processing webhook queue:", error);
      res.status(500).json({ error: "Failed to process queue" });
    }
  });

  // Webhook Testing Endpoint - Simulate incoming Garmin activities webhook
  app.post("/api/garmin/webhook-test", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { activities } = req.body;
      
      if (!activities || !Array.isArray(activities) || activities.length === 0) {
        return res.status(400).json({ error: "activities array required" });
      }
      
      console.log(`[Webhook Test] Simulating ${activities.length} activities for user ${req.user!.userId}`);
      
      // Add user info to each activity for testing
      const testActivities = activities.map((activity: any, index: number) => ({
        ...activity,
        userAccessToken: `test_token_${req.user!.userId}_${index}`,
        activityId: activity.activityId || `test_${Date.now()}_${index}`,
      }));
      
      // Import the activities handler
      const { garminWebhook } = await import("./garmin-webhook-handler");
      
      // Create a mock request
      const mockReq = {
        body: { activities: testActivities },
        headers: {},
        query: {},
        params: {},
      } as any;
      
      const mockRes = {
        status: (code: number) => ({ json: () => {} }),
        json: () => {},
      } as any;
      
      // Process the activities
      await garminWebhook("activities", mockReq, mockRes);
      
      // Return the event IDs for tracking
      const eventIds = await Promise.all(
        testActivities.map(async (activity: any) => {
          const events = await storage.getRecentGarminWebhookEvents(req.user!.userId, 1);
          return events[0]?.id;
        })
      );
      
      res.json({
        success: true,
        message: `Processed ${activities.length} test activities`,
        eventIds,
      });
    } catch (error: any) {
      console.error("[Webhook Test] Error:", error);
      res.status(500).json({ error: "Failed to process test activities" });
    }
  });

  // Webhook Stats Endpoint - Get comprehensive webhook statistics
  app.get("/api/garmin/webhook-stats", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const days = parseInt(req.query.days as string || '7', 10);
      const limit = Math.min(parseInt(req.query.limit as string || '10', 10), 50);
      
      // Get stats for different time periods
      const stats24h = await storage.getGarminWebhookStats(req.user!.userId, 1);
      const stats7d = await storage.getGarminWebhookStats(req.user!.userId, 7);
      const stats30d = await storage.getGarminWebhookStats(req.user!.userId, 30);
      
      // Get recent events
      const recentEvents = await storage.getRecentGarminWebhookEvents(req.user!.userId, limit);
      
      // Calculate match rate
      const matchRate7d = stats7d.totalReceived > 0 
        ? ((stats7d.totalMerged / stats7d.totalReceived) * 100).toFixed(1)
        : '0.0';
      
      res.json({
        success: true,
        stats: {
          last24h: stats24h,
          last7d: stats7d,
          last30d: stats30d,
          matchRate: `${matchRate7d}%`,
        },
        recentEvents: recentEvents.map(event => ({
          id: event.id,
          activityId: event.activityId,
          status: event.status,
          matchScore: event.matchScore,
          matchedRunId: event.matchedRunId,
          newRunId: event.newRunId,
          activityType: event.activityType,
          distanceInMeters: event.distanceInMeters,
          durationInSeconds: event.durationInSeconds,
          notificationSent: event.notificationSent,
          notificationType: event.notificationType,
          errorMessage: event.errorMessage,
          createdAt: event.createdAt,
          processedAt: event.processedAt,
        })),
      });
    } catch (error: any) {
      console.error("[Webhook Stats] Error:", error);
      res.status(500).json({ error: "Failed to get webhook stats" });
    }
  });

  // New Activities Polling Endpoint - For mobile apps to pull recent Garmin activities
  app.get("/api/garmin/new-activities", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const since = req.query.since as string;
      const limit = Math.min(parseInt(req.query.limit as string || '20', 10), 50);
      
      // Get recent webhook events for this user
      const events = await storage.getRecentGarminWebhookEvents(req.user!.userId, limit * 2);
      
      // Filter to only created/merged activities since the given timestamp
      let filteredEvents = events.filter(e => 
        e.status === 'created_run' || e.status === 'merged_run'
      );
      
      if (since) {
        const sinceDate = new Date(since);
        filteredEvents = filteredEvents.filter(e => 
          e.createdAt && new Date(e.createdAt) > sinceDate
        );
      }
      
      // Get the full run details for each event
      const activitiesWithRuns = await Promise.all(
        filteredEvents.slice(0, limit).map(async (event) => {
          const runId = event.newRunId || event.matchedRunId;
          if (!runId) return null;
          
          const run = await storage.getRun(runId);
          if (!run) return null;
          
          return {
            webhookEvent: {
              id: event.id,
              activityId: event.activityId,
              status: event.status,
              matchScore: event.matchScore,
              createdAt: event.createdAt,
            },
            run: {
              id: run.id,
              distance: run.distance,
              duration: run.duration,
              avgPace: run.avgPace,
              avgHeartRate: run.avgHeartRate,
              completedAt: run.completedAt,
              hasGarminData: run.hasGarminData,
              garminActivityId: run.garminActivityId,
            },
          };
        })
      );
      
      // Filter out nulls
      const validActivities = activitiesWithRuns.filter(a => a !== null);
      
      res.json({
        success: true,
        activities: validActivities,
        count: validActivities.length,
        hasMore: filteredEvents.length > limit,
      });
    } catch (error: any) {
      console.error("[New Activities] Error:", error);
      res.status(500).json({ error: "Failed to get new activities" });
    }
  });

  // COMMON - User Permissions Change
  garminWebhook("permissions", async (req: Request, res: Response) => {
    try {
      const { handlePermissionChange } = await import('./garmin-permissions-service');
      
      const payload = req.body;
      console.log('[Garmin Webhook] Permissions change received:', {
        timestamp: new Date().toISOString(),
        userAccessToken: payload.userAccessToken ? payload.userAccessToken.slice(0, 20) + '...' : 'missing',
        userId: payload.userId || 'missing',
        granted: payload.permissionsGranted?.length || 0,
        revoked: payload.permissionsRevoked?.length || 0,
      });

      // If token provided but not userId, look up userId from the token
      let userId = payload.userId;
      if (!userId && payload.userAccessToken) {
        const device = await db.query.connectedDevices.findFirst({
          where: eq(connectedDevices.accessToken, payload.userAccessToken),
        });
        userId = device?.deviceId; // Use Garmin numeric ID for matching
      }

      // Process permission changes
      await handlePermissionChange({
        userAccessToken: payload.userAccessToken,
        userId: userId,
        permissionsGranted: payload.permissionsGranted || [],
        permissionsRevoked: payload.permissionsRevoked || [],
      });

      // Always return 200 to Garmin
      res.status(200).json({ success: true });
    } catch (error: any) {
      console.error('[Garmin Webhook] Permissions error:', error);
      // Still return 200 so Garmin doesn't retry
      res.status(200).json({ success: true });
    }
  });

  // Other health endpoints (accept and log only for now)
  const garminAckHandler = async (_req: Request, res: Response) => {
    res.status(200).json({ success: true });
  };

  // MOVEIQ - Activity Classification (AI-powered activity type detection)
  // Enhanced to handle detailed MoveIQ activity classifications
  garminWebhook("moveiq", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received MoveIQ push:', JSON.stringify(req.body).slice(0, 1000));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process MoveIQ data asynchronously (non-blocking)
      const moveiqData = req.body || [];
      
      if (!Array.isArray(moveiqData) || moveiqData.length === 0) {
        console.log('[Garmin Webhook] No MoveIQ data in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${moveiqData.length} MoveIQ records`);
      
      for (const moveiq of moveiqData) {
        try {
          const summaryId = moveiq.summaryId;
          const activityType = moveiq.activityType || 'Unknown';
          const activitySubType = moveiq.activitySubType || 'Unknown';
          
          if (!summaryId) {
            console.warn('[Garmin Webhook] MoveIQ data missing summaryId');
            continue;
          }
          
          console.log(`[Garmin Webhook] Processing MoveIQ classification: ${activityType} - ${activitySubType}`);
          
          // Extract user info - MoveIQ doesn't always have user token, so lookup by date/time
          // Try to find matching activity
          const startTime = new Date((moveiq.startTimeInSeconds || 0) * 1000);
          const calendarDate = moveiq.calendarDate || startTime.toISOString().split('T')[0];
          
          // Find all active Garmin users (would need access token in real implementation)
          const devices = await db.query.connectedDevices.findMany({
            where: eq(connectedDevices.deviceType, 'garmin'),
          });
          
          if (devices.length === 0) {
            console.warn('[Garmin Webhook] No active Garmin devices found for MoveIQ');
            continue;
          }
          
          // For each device, check if there's a matching activity on that date
          for (const device of devices) {
            const matchingActivity = await db.query.garminActivities.findFirst({
              where: and(
                eq(garminActivities.userId, device.userId),
                eq(sql`DATE(to_timestamp(${garminActivities.startTimeInSeconds}))`, sql`${calendarDate}::date`)
              ),
            });
            
            if (!matchingActivity) continue;
            
            // Found matching activity - store MoveIQ classification
            const existingMoveiq = await db.query.garminMoveIQ.findFirst({
              where: eq(garminMoveIQ.summaryId, summaryId),
            });
            
            if (existingMoveiq) {
              // Update existing
              await db
                .update(garminMoveIQ)
                .set({
                  activityType,
                  activitySubType,
                  detectedAt: new Date(),
                  rawData: moveiq,
                })
                .where(eq(garminMoveIQ.id, existingMoveiq.id));
              
              console.log(`[Garmin Webhook] Updated MoveIQ classification: ${activityType} - ${activitySubType}`);
            } else {
              // Create new
              await db.insert(garminMoveIQ).values({
                userId: device.userId,
                runId: matchingActivity.runId || undefined,
                garminActivityId: matchingActivity.garminActivityId,
                summaryId,
                activityType,
                activitySubType,
                calendarDate,
                startTimeInSeconds: moveiq.startTimeInSeconds,
                durationInSeconds: moveiq.durationInSeconds,
                offsetInSeconds: moveiq.offsetInSeconds,
                rawData: moveiq,
              });
              
              console.log(`[Garmin Webhook] Created MoveIQ classification: ${activityType} - ${activitySubType}`);
            }
            
            // Update the garmin_activities record with sub-type
            await db
              .update(garminActivities)
              .set({
                activitySubType,
              })
              .where(eq(garminActivities.id, matchingActivity.id));
            
            // If there's a linked runs record, optionally update it
            if (matchingActivity.runId) {
              // Could add a runs.activitySubType field if desired
              console.log(`[Garmin Webhook] Linked MoveIQ to run ${matchingActivity.runId}`);
            }
            
            // Only process once per date
            break;
          }
          
        } catch (moveiqError: any) {
          console.error(`❌ [Garmin Webhook] Error processing MoveIQ:`, moveiqError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'moveiq',
            payload: moveiq,
            error: moveiqError.message,
            nextRetryAt: new Date(Date.now() + 10 * 60 * 1000),
          }).catch(queueError => {
            console.error(`❌ Failed to queue MoveIQ for retry:`, queueError);
          });
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${moveiqData.length} MoveIQ records`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] MoveIQ handler error:', error);
      // HTTP 200 already sent to Garmin
    }
  });

  // HEALTH - Blood Pressure measurements
  // Enhanced to handle blood pressure readings with classification
  garminWebhook("blood-pressure", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received blood pressure push:', JSON.stringify(req.body).slice(0, 1000));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process blood pressure data asynchronously (non-blocking)
      const bloodPressures = req.body || [];
      
      if (!Array.isArray(bloodPressures) || bloodPressures.length === 0) {
        console.log('[Garmin Webhook] No blood pressure data in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${bloodPressures.length} blood pressure readings`);
      
      for (const bp of bloodPressures) {
        try {
          const summaryId = bp.summaryId;
          
          if (!summaryId) {
            console.warn('[Garmin Webhook] Blood pressure missing summaryId');
            continue;
          }
          
          // Try to find user by measurement time (similar to MoveIQ approach)
          const measurementTime = new Date((bp.measurementTimeInSeconds || 0) * 1000);
          
          // For blood pressure, we need to match to a user somehow
          // Option 1: If Garmin eventually sends userAccessToken, use that
          // Option 2: Find all users with activities around this time
          const devices = await db.query.connectedDevices.findMany({
            where: eq(connectedDevices.deviceType, 'garmin'),
          });
          
          let userId: string | undefined;
          
          // Try to match by finding recent activity for this user on this date
          for (const device of devices) {
            const recentActivity = await db.query.runs.findFirst({
              where: and(
                eq(runs.userId, device.userId),
                gte(runs.completedAt, new Date(measurementTime.getTime() - 24 * 60 * 60 * 1000)), // Within 24 hours
                lte(runs.completedAt, new Date(measurementTime.getTime() + 24 * 60 * 60 * 1000))
              ),
              orderBy: desc(runs.completedAt),
              limit: 1,
            });
            
            if (recentActivity) {
              userId = device.userId;
              break;
            }
          }
          
          if (!userId) {
            console.warn(`⚠️ [Garmin Webhook] Could not map blood pressure to user, queueing for retry`);
            // Queue for retry - user might connect later
            await db.insert(webhookFailureQueue).values({
              webhookType: 'blood-pressure',
              payload: bp,
              error: 'User not found - no recent activities',
              nextRetryAt: new Date(Date.now() + 30 * 60 * 1000), // Retry in 30 min
            });
            continue;
          }
          
          // Classify blood pressure reading
          const classification = classifyBloodPressure(bp.systolic, bp.diastolic);
          
          console.log(`[Garmin Webhook] Processing blood pressure for user ${userId}: ${bp.systolic}/${bp.diastolic} (${classification})`);
          
          // Check if already exists
          const existing = await db.query.garminBloodPressure.findFirst({
            where: eq(garminBloodPressure.summaryId, summaryId),
          });
          
          if (existing) {
            // Update existing
            await db
              .update(garminBloodPressure)
              .set({
                systolic: bp.systolic,
                diastolic: bp.diastolic,
                pulse: bp.pulse,
                classification,
                rawData: bp,
              })
              .where(eq(garminBloodPressure.id, existing.id));
            
            console.log(`[Garmin Webhook] Updated blood pressure reading: ${bp.systolic}/${bp.diastolic}`);
          } else {
            // Create new
            await db.insert(garminBloodPressure).values({
              userId,
              systolic: bp.systolic,
              diastolic: bp.diastolic,
              pulse: bp.pulse,
              summaryId,
              sourceType: bp.sourceType || 'MANUAL',
              measurementTimeInSeconds: bp.measurementTimeInSeconds,
              measurementTimeOffsetInSeconds: bp.measurementTimeOffsetInSeconds,
              classification,
              rawData: bp,
            });
            
            console.log(`[Garmin Webhook] Created blood pressure reading: ${bp.systolic}/${bp.diastolic} (${classification})`);
          }
          
        } catch (bpError: any) {
          console.error(`❌ [Garmin Webhook] Error processing blood pressure:`, bpError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'blood-pressure',
            payload: bp,
            error: bpError.message,
            nextRetryAt: new Date(Date.now() + 30 * 60 * 1000),
          }).catch(queueError => {
            console.error(`❌ Failed to queue blood pressure for retry:`, queueError);
          });
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${bloodPressures.length} blood pressure readings`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] Blood pressure handler error:', error);
      // HTTP 200 already sent to Garmin
    }
  });

  // Helper: Classify blood pressure reading based on AHA guidelines
  function classifyBloodPressure(systolic: number, diastolic: number): string {
    // AHA/ACC Blood Pressure Classification
    if (systolic < 120 && diastolic < 80) return 'OPTIMAL';
    if (systolic >= 120 && systolic <= 129 && diastolic < 80) return 'ELEVATED';
    if (systolic >= 130 && systolic <= 139 || (diastolic >= 80 && diastolic <= 89)) return 'STAGE_1_HYPERTENSION';
    if (systolic >= 140 || diastolic >= 90) return 'STAGE_2_HYPERTENSION';
    if (systolic > 180 || diastolic > 120) return 'CRISIS';
    return 'NORMAL';
  }

  // HEALTH - Epochs (minute-by-minute activity classification)
  // Hybrid approach: Keep raw data for 7 days, compress daily aggregates for long-term storage
  garminWebhook("epochs", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received epochs push:', JSON.stringify(req.body).slice(0, 500));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process epochs asynchronously (non-blocking)
      const epochs = req.body.epochs || [];
      
      if (!Array.isArray(epochs) || epochs.length === 0) {
        console.log('[Garmin Webhook] No epochs data in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${epochs.length} epochs`);
      
      // Find user by matching recent activity
      const devices = await db.query.connectedDevices.findMany({
        where: eq(connectedDevices.deviceType, 'garmin'),
      });
      
      if (devices.length === 0) {
        console.warn('[Garmin Webhook] No active Garmin devices found for epochs');
        return;
      }
      
      // Get date from first epoch (or use today if no valid timestamp)
      const epochTimestamp = epochs[0]?.startTimeInSeconds;
      const epochDate = epochTimestamp
        ? new Date(epochTimestamp * 1000).toISOString().split('T')[0]
        : new Date().toISOString().split('T')[0]; // Fallback to today
      
      // Process each device
      for (const device of devices) {
        try {
          // Check if we already have epochs for this date
          const existingAggregate = await db.query.garminEpochsAggregate.findFirst({
            where: and(
              eq(garminEpochsAggregate.userId, device.userId),
              eq(garminEpochsAggregate.epochDate, epochDate)
            ),
          });
          
          if (existingAggregate?.compressedAt) {
            console.log(`[Garmin Webhook] Epochs already compressed for ${device.userId} on ${epochDate}, skipping`);
            continue;
          }
          
          // Calculate aggregates
          let sedentarySeconds = 0;
          let activeSeconds = 0;
          let highlyActiveSeconds = 0;
          
          let walkingSeconds = 0;
          let runningSeconds = 0;
          let wheelchairSeconds = 0;
          
          let totalMet = 0;
          let peakMet = 0;
          let totalMotionIntensity = 0;
          
          let totalCalories = 0;
          let totalSteps = 0;
          let totalPushes = 0;
          let totalDistance = 0;
          let totalPushDistance = 0;
          
          // Insert raw epochs (keep for 7 days)
          // CRITICAL: Convert any decimal values to integers for integer fields
          const epochsToInsert = epochs.map(epoch => ({
            userId: device.userId,
            date: epochDate,
            startTimeInSeconds: Math.floor(Number(epoch.startTimeInSeconds) || 0),
            activityType: epoch.activityType,
            intensity: epoch.intensity,
            met: Math.round(Number(epoch.met) || 0),
            meanMotionIntensity: Math.round(Number(epoch.meanMotionIntensity) || 0),
            maxMotionIntensity: Math.round(Number(epoch.maxMotionIntensity) || 0),
            activeKilocalories: Math.round(Number(epoch.activeKilocalories) || 0),
            durationInSeconds: Math.floor(Number(epoch.durationInSeconds) || 0),
            activeTimeInSeconds: Math.floor(Number(epoch.activeTimeInSeconds) || 0),
            steps: Math.floor(Number(epoch.steps) || 0),
            pushes: Math.floor(Number(epoch.pushes) || 0),
            distanceInMeters: Math.round(Number(epoch.distanceInMeters) || 0),
            pushDistanceInMeters: Math.round(Number(epoch.pushDistanceInMeters) || 0),
            summaryId: epoch.summaryId,
            startTimeOffsetInSeconds: Math.floor(Number(epoch.startTimeOffsetInSeconds) || 0),
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // Delete after 7 days
          }));
          
          // Batch insert raw epochs
          if (epochsToInsert.length > 0) {
            await db.insert(garminEpochsRaw).values(epochsToInsert);
          }
          
          // Calculate aggregates from converted epochs (using values that will be stored)
          for (const converted of epochsToInsert) {
            // Intensity breakdown
            if (converted.intensity === 'SEDENTARY') sedentarySeconds += converted.activeTimeInSeconds;
            if (converted.intensity === 'ACTIVE') activeSeconds += converted.activeTimeInSeconds;
            if (converted.intensity === 'HIGHLY_ACTIVE') highlyActiveSeconds += converted.activeTimeInSeconds;
            
            // Activity type breakdown
            if (converted.activityType === 'WALKING') walkingSeconds += converted.durationInSeconds;
            if (converted.activityType === 'RUNNING') runningSeconds += converted.durationInSeconds;
            if (converted.activityType === 'WHEELCHAIR_PUSHING') wheelchairSeconds += converted.durationInSeconds;
            
            // Metrics
            totalMet += converted.met;
            peakMet = Math.max(peakMet, converted.met);
            totalMotionIntensity += converted.meanMotionIntensity;
            
            // Totals
            totalCalories += converted.activeKilocalories;
            totalSteps += converted.steps;
            totalPushes += converted.pushes;
            totalDistance += converted.distanceInMeters;
            totalPushDistance += converted.pushDistanceInMeters;
          }
          
          const averageMet = epochsToInsert.length > 0 ? totalMet / epochsToInsert.length : 0;
          const maxMotionIntensity = Math.max(...epochsToInsert.map(e => e.maxMotionIntensity));
          const averageMotionIntensity = epochs.length > 0 ? totalMotionIntensity / epochs.length : 0;
          
          // Create or update aggregate
          if (existingAggregate) {
            await db
              .update(garminEpochsAggregate)
              .set({
                sedentaryDurationSeconds: sedentarySeconds,
                activeDurationSeconds: activeSeconds,
                highlyActiveDurationSeconds: highlyActiveSeconds,
                walkingSeconds,
                runningSeconds,
                wheelchairPushingSeconds: wheelchairSeconds,
                totalMet,
                averageMet,
                peakMet,
                averageMotionIntensity,
                maxMotionIntensity,
                totalActiveKilocalories: totalCalories,
                totalSteps,
                totalPushes,
                totalDistance,
                totalPushDistance,
                totalEpochs: epochs.length,
              })
              .where(eq(garminEpochsAggregate.id, existingAggregate.id));
            
            console.log(`[Garmin Webhook] Updated epochs aggregate for ${device.userId}, date: ${epochDate}`);
          } else {
            await db.insert(garminEpochsAggregate).values({
              userId: device.userId,
              epochDate: epochDate,
              sedentaryDurationSeconds: sedentarySeconds,
              activeDurationSeconds: activeSeconds,
              highlyActiveDurationSeconds: highlyActiveSeconds,
              walkingSeconds,
              runningSeconds,
              wheelchairPushingSeconds: wheelchairSeconds,
              totalMet,
              averageMet,
              peakMet,
              averageMotionIntensity,
              maxMotionIntensity,
              totalActiveKilocalories: totalCalories,
              totalSteps,
              totalPushes,
              totalDistance,
              totalPushDistance,
              totalEpochs: epochs.length,
            });
            
            console.log(`[Garmin Webhook] Created epochs aggregate for ${device.userId}, date: ${epochDate} (${epochs.length} epochs)`);
          }
          
        } catch (epochError: any) {
          console.error(`❌ [Garmin Webhook] Error processing epochs:`, epochError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'epochs',
            userId: device.userId,
            payload: { epochs },
            error: epochError.message,
            nextRetryAt: new Date(Date.now() + 30 * 60 * 1000),
          }).catch(queueError => {
            console.error(`❌ Failed to queue epochs for retry:`, queueError);
          });
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${epochs.length} epochs`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] Epochs handler error:', error);
      // HTTP 200 already sent to Garmin
    }
  });
  // HEALTH - Health Snapshots (real-time multi-metric health data)
  // 5-second interval snapshots of HR, stress, SpO2, respiration during activities
  garminWebhook("health-snapshot", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received health-snapshot push:', JSON.stringify(req.body).slice(0, 500));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process health snapshots asynchronously (non-blocking)
      const snapshots = Array.isArray(req.body) ? req.body : [req.body];
      
      if (snapshots.length === 0 || !Array.isArray(snapshots)) {
        console.log('[Garmin Webhook] No health snapshot data in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${snapshots.length} health snapshots`);
      
      // Find user by recent activity
      const devices = await db.query.connectedDevices.findMany({
        where: eq(connectedDevices.deviceType, 'garmin'),
      });
      
      if (devices.length === 0) {
        console.warn('[Garmin Webhook] No active Garmin devices found for health snapshots');
        return;
      }
      
      // Process each snapshot
      for (const snapshot of snapshots) {
        try {
          // Get date from snapshot
          const snapshotDate = snapshot.calendarDate || 
            new Date((snapshot.startTimeInSeconds || 0) * 1000).toISOString().split('T')[0];
          
          // Find user (match to device)
          let userId: string | undefined;
          for (const device of devices) {
            const recentRun = await db.query.runs.findFirst({
              where: and(
                eq(runs.userId, device.userId),
                gte(runs.completedAt, new Date((snapshot.startTimeInSeconds || 0) * 1000 - 24 * 60 * 60 * 1000)),
                lte(runs.completedAt, new Date((snapshot.startTimeInSeconds || 0) * 1000 + 24 * 60 * 60 * 1000))
              ),
              limit: 1,
            });
            
            if (recentRun) {
              userId = device.userId;
              break;
            }
          }
          
          if (!userId) {
            console.warn(`⚠️ [Garmin Webhook] Could not map health snapshot to user`);
            continue;
          }
          
          console.log(`[Garmin Webhook] Processing health snapshot for user ${userId}, date: ${snapshotDate}`);
          
          // Extract metrics from summaries
          let hrData = { min: 0, max: 0, avg: 0, epochs: {} };
          let stressData = { min: 0, max: 0, avg: 0, epochs: {} };
          let spo2Data = { min: 0, max: 0, avg: 0, epochs: {} };
          let respData = { min: 0, max: 0, avg: 0, epochs: {} };
          
          if (snapshot.summaries && Array.isArray(snapshot.summaries)) {
            for (const summary of snapshot.summaries) {
              switch (summary.summaryType?.toLowerCase()) {
                case 'heart_rate':
                  hrData = {
                    min: summary.minValue || 0,
                    max: summary.maxValue || 0,
                    avg: summary.avgValue || 0,
                    epochs: summary.epochSummaries || {},
                  };
                  break;
                case 'stress':
                  stressData = {
                    min: summary.minValue || 0,
                    max: summary.maxValue || 0,
                    avg: summary.avgValue || 0,
                    epochs: summary.epochSummaries || {},
                  };
                  break;
                case 'spo2':
                  spo2Data = {
                    min: summary.minValue || 0,
                    max: summary.maxValue || 0,
                    avg: summary.avgValue || 0,
                    epochs: summary.epochSummaries || {},
                  };
                  break;
                case 'respiration':
                  respData = {
                    min: summary.minValue || 0,
                    max: summary.maxValue || 0,
                    avg: summary.avgValue || 0,
                    epochs: summary.epochSummaries || {},
                  };
                  break;
              }
            }
          }
          
          // Insert or update health snapshot
          const existing = await db.query.garminHealthSnapshots.findFirst({
            where: eq(garminHealthSnapshots.summaryId, snapshot.summaryId),
          });
          
          if (existing) {
            await db
              .update(garminHealthSnapshots)
              .set({
                hrMinValue: hrData.min,
                hrMaxValue: hrData.max,
                hrAvgValue: hrData.avg,
                hrEpochs: hrData.epochs,
                stressMinValue: stressData.min,
                stressMaxValue: stressData.max,
                stressAvgValue: stressData.avg,
                stressEpochs: stressData.epochs,
                spo2MinValue: spo2Data.min,
                spo2MaxValue: spo2Data.max,
                spo2AvgValue: spo2Data.avg,
                spo2Epochs: spo2Data.epochs,
                respMinValue: respData.min,
                respMaxValue: respData.max,
                respAvgValue: respData.avg,
                respEpochs: respData.epochs,
                rawData: snapshot,
              })
              .where(eq(garminHealthSnapshots.id, existing.id));
            
            console.log(`[Garmin Webhook] Updated health snapshot ${snapshot.summaryId}`);
          } else {
            await db.insert(garminHealthSnapshots).values({
              userId,
              summaryId: snapshot.summaryId,
              snapshotDate,
              startTimeInSeconds: snapshot.startTimeInSeconds,
              durationInSeconds: snapshot.durationInSeconds,
              startTimeOffsetInSeconds: snapshot.startTimeOffsetInSeconds,
              
              hrMinValue: hrData.min,
              hrMaxValue: hrData.max,
              hrAvgValue: hrData.avg,
              hrEpochs: hrData.epochs,
              
              stressMinValue: stressData.min,
              stressMaxValue: stressData.max,
              stressAvgValue: stressData.avg,
              stressEpochs: stressData.epochs,
              
              spo2MinValue: spo2Data.min,
              spo2MaxValue: spo2Data.max,
              spo2AvgValue: spo2Data.avg,
              spo2Epochs: spo2Data.epochs,
              
              respMinValue: respData.min,
              respMaxValue: respData.max,
              respAvgValue: respData.avg,
              respEpochs: respData.epochs,
              
              rawData: snapshot,
              expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // Keep 30 days
            });
            
            console.log(`[Garmin Webhook] Created health snapshot ${snapshot.summaryId} (HR: ${hrData.avg.toFixed(1)}, SpO2: ${spo2Data.avg.toFixed(1)}%)`);
          }
          
        } catch (snapshotError: any) {
          console.error(`❌ [Garmin Webhook] Error processing health snapshot:`, snapshotError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'health-snapshot',
            payload: snapshot,
            error: snapshotError.message,
            nextRetryAt: new Date(Date.now() + 30 * 60 * 1000),
          }).catch(queueError => {
            console.error(`❌ Failed to queue health snapshot for retry:`, queueError);
          });
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${snapshots.length} health snapshots`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] Health snapshot handler error:', error);
      // HTTP 200 already sent to Garmin
    }
  });
  // HEALTH - User Metrics (VO2 Max, Fitness Age)
  // Key fitness indicators tracked by Garmin's algorithms
  garminWebhook("user-metrics", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received user-metrics push:', JSON.stringify(req.body).slice(0, 1000));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process user metrics data asynchronously (non-blocking)
      const metricsData = Array.isArray(req.body) ? req.body : (req.body.userMetrics || []);
      
      if (metricsData.length === 0) {
        console.log('[Garmin Webhook] No user metrics data in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${metricsData.length} user metrics records`);
      
      // Find users
      const devices = await db.query.connectedDevices.findMany({
        where: eq(connectedDevices.deviceType, 'garmin'),
      });
      
      if (devices.length === 0) {
        console.warn('[Garmin Webhook] No active Garmin devices found for user metrics');
        return;
      }
      
      for (const metrics of metricsData) {
        try {
          const date = metrics.calendarDate || new Date().toISOString().split('T')[0];
          
          // Find user by recent activity matching date
          let userId: string | undefined;
          for (const device of devices) {
            const recentRun = await db.query.runs.findFirst({
              where: and(
                eq(runs.userId, device.userId),
                gte(runs.completedAt, new Date(`${date}T00:00:00`)),
                lte(runs.completedAt, new Date(`${date}T23:59:59`))
              ),
              limit: 1,
            });
            
            if (recentRun) {
              userId = device.userId;
              break;
            }
          }
          
          if (!userId) {
            console.warn(`⚠️ [Garmin Webhook] Could not map user metrics to user for date ${date}`);
            continue;
          }
          
          console.log(`[Garmin Webhook] Processing user metrics for user ${userId}, date: ${date}`);
          
          // Determine VO2 Max category
          let vo2MaxCategory = 'AVERAGE';
          const vo2 = metrics.vo2Max || 0;
          
          // Categories based on age/gender (using general adult categories)
          // Excellent: > 40, Good: 30-40, Average: 20-30, Below Average: < 20
          if (vo2 > 40) {
            vo2MaxCategory = 'EXCELLENT';
          } else if (vo2 > 30) {
            vo2MaxCategory = 'GOOD';
          } else if (vo2 > 20) {
            vo2MaxCategory = 'AVERAGE';
          } else {
            vo2MaxCategory = 'BELOW_AVERAGE';
          }
          
          // Determine fitness age category
          let fitnessAgeCategory = 'NORMAL';
          const fitnessAge = metrics.fitnessAge || 0;
          const chronologicalAge = 30; // Default assumption if not available
          const ageDifference = fitnessAge - chronologicalAge;
          
          if (ageDifference < -10) {
            fitnessAgeCategory = 'EXCELLENT'; // 10+ years younger
          } else if (ageDifference < -5) {
            fitnessAgeCategory = 'GOOD'; // 5-10 years younger
          } else if (ageDifference <= 5) {
            fitnessAgeCategory = 'NORMAL'; // ±5 years
          } else {
            fitnessAgeCategory = 'BELOW_AVERAGE'; // 5+ years older
          }
          
          // Store user metrics
          const metricsFields = {
            userId,
            date,
            vo2Max: metrics.vo2Max,
            vo2MaxCategory,
            fitnessAge: metrics.fitnessAge,
            fitnessAgeCategory,
            isEnhanced: metrics.enhanced || false,
            summaryId: metrics.summaryId,
            rawData: metrics,
            syncedAt: new Date(),
          };
          
          // Try upsert - if conflict, update existing
          const existing = await db.query.garminWellnessMetrics.findFirst({
            where: and(
              eq(garminWellnessMetrics.userId, userId),
              eq(garminWellnessMetrics.date, date)
            )
          });
          
          if (existing) {
            await db.update(garminWellnessMetrics)
              .set(metricsFields)
              .where(eq(garminWellnessMetrics.id, existing.id));
            console.log(`[Garmin Webhook] Updated user metrics for ${date}: VO2Max=${metrics.vo2Max} (${vo2MaxCategory}), FitnessAge=${metrics.fitnessAge} (${fitnessAgeCategory})`);
          } else {
            await db.insert(garminWellnessMetrics).values(metricsFields);
            console.log(`[Garmin Webhook] Created user metrics for ${date}: VO2Max=${metrics.vo2Max} (${vo2MaxCategory}), FitnessAge=${metrics.fitnessAge} (${fitnessAgeCategory})`);
          }
          
        } catch (metricsError: any) {
          console.error(`❌ [Garmin Webhook] Error processing user metrics:`, metricsError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'user-metrics',
            payload: metrics,
            error: metricsError.message,
            nextRetryAt: new Date(Date.now() + 30 * 60 * 1000),
          }).catch(queueError => {
            console.error(`❌ Failed to queue user metrics for retry:`, queueError);
          });
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${metricsData.length} user metrics records`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] User metrics handler error:', error);
      // HTTP 200 already sent to Garmin
    }
  });
  // HEALTH - Skin Temperature (body temperature monitoring)
  // 5-minute interval readings throughout the day
  garminWebhook("skin-temperature", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received skin temperature push:', JSON.stringify(req.body).slice(0, 1000));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process skin temperature data asynchronously (non-blocking)
      const temperatureData = Array.isArray(req.body) ? req.body : (req.body.skinTemperature || []);
      
      if (temperatureData.length === 0) {
        console.log('[Garmin Webhook] No skin temperature data in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${temperatureData.length} skin temperature records`);
      
      // Find users
      const devices = await db.query.connectedDevices.findMany({
        where: eq(connectedDevices.deviceType, 'garmin'),
      });
      
      if (devices.length === 0) {
        console.warn('[Garmin Webhook] No active Garmin devices found for skin temperature');
        return;
      }
      
      for (const temp of temperatureData) {
        try {
          const date = temp.calendarDate || new Date((temp.startTimeInSeconds || 0) * 1000).toISOString().split('T')[0];
          
          // Find user by recent activity matching date
          let userId: string | undefined;
          for (const device of devices) {
            const recentRun = await db.query.runs.findFirst({
              where: and(
                eq(runs.userId, device.userId),
                gte(runs.completedAt, new Date(`${date}T00:00:00`)),
                lte(runs.completedAt, new Date(`${date}T23:59:59`))
              ),
              limit: 1,
            });
            
            if (recentRun) {
              userId = device.userId;
              break;
            }
          }
          
          if (!userId) {
            console.warn(`⚠️ [Garmin Webhook] Could not map skin temperature to user for date ${date}`);
            continue;
          }
          
          console.log(`[Garmin Webhook] Processing skin temperature for user ${userId}, date: ${date}`);
          
          // Garmin sends avgDeviationCelsius (deviation from baseline)
          // Baseline human skin temp is ~33-34°C
          const baselineTemp = 33.5;
          const deviationValue = temp.avgDeviationCelsius || 0;
          const calculatedTemp = baselineTemp + deviationValue;
          
          // Determine trend: deviation shows if trending warmer or cooler
          let trendType = 'STABLE';
          if (deviationValue > 0.3) {
            trendType = 'WARMING'; // Skin warming up
          } else if (deviationValue < -0.3) {
            trendType = 'COOLING'; // Skin cooling down
          }
          
          // Insert skin temperature record
          const existing = await db.query.garminSkinTemperature.findFirst({
            where: and(
              eq(garminSkinTemperature.userId, userId),
              eq(garminSkinTemperature.date, date)
            )
          });
          
          const tempFields = {
            userId,
            date,
            avgTemperature: calculatedTemp,
            minTemperature: Math.min(calculatedTemp, baselineTemp - 1),
            maxTemperature: Math.max(calculatedTemp, baselineTemp + 1),
            temperatureTrendType: trendType,
            temperatureReadings: { avgDeviation: deviationValue, baselineTemp },
            summaryId: temp.summaryId,
            startTimeInSeconds: temp.startTimeInSeconds,
            startTimeOffsetInSeconds: temp.startTimeOffsetInSeconds,
            rawData: temp,
            syncedAt: new Date(),
          };
          
          if (existing) {
            await db.update(garminSkinTemperature)
              .set(tempFields)
              .where(eq(garminSkinTemperature.id, existing.id));
            console.log(`[Garmin Webhook] Updated skin temperature for ${date}: deviation=${deviationValue.toFixed(2)}°C (calculated=${calculatedTemp.toFixed(1)}°C), trend=${trendType}`);
          } else {
            await db.insert(garminSkinTemperature).values(tempFields);
            console.log(`[Garmin Webhook] Created skin temperature for ${date}: deviation=${deviationValue.toFixed(2)}°C (calculated=${calculatedTemp.toFixed(1)}°C), trend=${trendType}`);
          }
          
        } catch (tempError: any) {
          console.error(`❌ [Garmin Webhook] Error processing skin temperature:`, tempError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'skin-temperature',
            payload: temp,
            error: tempError.message,
            nextRetryAt: new Date(Date.now() + 30 * 60 * 1000),
          }).catch(queueError => {
            console.error(`❌ Failed to queue skin temperature for retry:`, queueError);
          });
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${temperatureData.length} skin temperature records`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] Skin temperature handler error:', error);
      // HTTP 200 already sent to Garmin
    }
  });
  garminWebhook("moveiq", garminAckHandler);
  garminWebhook("manually-updated-activities", garminAckHandler);
  garminWebhook("activity-files", garminAckHandler);
  // HEALTH - Menstrual Cycle & Pregnancy Tracking
  // Sensitive women's health data: menstrual cycle phases and pregnancy tracking
  garminWebhook("menstrual-cycle", async (req: Request, res: Response) => {
    try {
      console.log('[Garmin Webhook] Received menstrual-cycle push:', JSON.stringify(req.body).slice(0, 500));
      
      // IMPORTANT: Return 200 immediately to Garmin before processing
      res.status(200).json({ success: true });
      
      // Process cycle data asynchronously (non-blocking)
      const cycleData = Array.isArray(req.body) ? req.body : (req.body.menstrualCycles || []);
      
      if (cycleData.length === 0) {
        console.log('[Garmin Webhook] No menstrual cycle data in payload');
        return;
      }
      
      console.log(`[Garmin Webhook] Processing ${cycleData.length} menstrual cycle records`);
      
      // Find users
      const devices = await db.query.connectedDevices.findMany({
        where: eq(connectedDevices.deviceType, 'garmin'),
      });
      
      if (devices.length === 0) {
        console.warn('[Garmin Webhook] No active Garmin devices found for menstrual cycle');
        return;
      }
      
      for (const cycle of cycleData) {
        try {
          const date = cycle.periodStartDate || new Date().toISOString().split('T')[0];
          
          // Find user by recent activity matching period start date
          let userId: string | undefined;
          for (const device of devices) {
            const recentRun = await db.query.runs.findFirst({
              where: and(
                eq(runs.userId, device.userId),
                gte(runs.completedAt, new Date(`${date}T00:00:00`)),
                lte(runs.completedAt, new Date(new Date(`${date}T00:00:00`).getTime() + 30 * 24 * 60 * 60 * 1000)) // 30 days after
              ),
              limit: 1,
            });
            
            if (recentRun) {
              userId = device.userId;
              break;
            }
          }
          
          if (!userId) {
            console.warn(`⚠️ [Garmin Webhook] Could not map menstrual cycle to user for date ${date}`);
            continue;
          }
          
          console.log(`[Garmin Webhook] Processing menstrual cycle for user ${userId}, period start: ${date}`);
          
          // Map phase type to human-readable name
          const phaseTypeMap: { [key: string]: string } = {
            'FIRST_TRIMESTER': 'First Trimester',
            'SECOND_TRIMESTER': 'Second Trimester',
            'THIRD_TRIMESTER': 'Third Trimester',
            'MENSTRUATION': 'Menstruation',
            'FOLLICULAR': 'Follicular Phase',
            'OVULATION': 'Ovulation',
            'LUTEAL': 'Luteal Phase',
            'POSTPARTUM': 'Postpartum Recovery',
          };
          
          const phaseTypeName = phaseTypeMap[cycle.currentPhaseType] || cycle.currentPhaseType;
          
          // Determine cycle status
          let cycleStatus = 'ACTIVE';
          if (cycle.pregnancySnapshot) {
            if (cycle.pregnancySnapshot.stopTracking) {
              cycleStatus = 'STOPPED';
            } else if (cycle.currentPhaseType?.includes('TRIMESTER')) {
              cycleStatus = 'PREGNANT';
            } else if (cycle.currentPhaseType === 'POSTPARTUM') {
              cycleStatus = 'POSTPARTUM';
            }
          }
          
          // Store menstrual cycle data
          const cycleFields = {
            userId,
            cycleStartDate: cycle.periodStartDate,
            dayInCycle: cycle.dayInCycle,
            periodLength: cycle.periodLength,
            currentPhase: cycle.currentPhase,
            currentPhaseType: phaseTypeName,
            lengthOfCurrentPhase: cycle.lengthOfCurrentPhase,
            daysUntilNextPhase: cycle.daysUntilNextPhase,
            predictedCycleLength: cycle.predictedCycleLength,
            cycleLength: cycle.cycleLength,
            isPredictedCycle: cycle.isPredictedCycle,
            cycleStatus,
            summaryId: cycle.summaryId,
            lastUpdatedAt: new Date(Math.min(cycle.lastUpdatedTimeInSeconds * 1000, Date.now())),
            rawData: cycle,
            syncedAt: new Date(),
          };
          
          // If pregnancy data exists, add pregnancy-specific fields
          if (cycle.pregnancySnapshot) {
            const pregnancy = cycle.pregnancySnapshot;
            
            // Calculate current weeks of pregnancy
            const pregnancyStartDate = new Date(cycle.pregnancySnapshot.pregnancyCycleStartDate);
            const now = new Date();
            const weeksOfPregnancy = Math.floor((now.getTime() - pregnancyStartDate.getTime()) / (7 * 24 * 60 * 60 * 1000));
            
            Object.assign(cycleFields, {
              pregnancyStatus: 'ACTIVE',
              pregnancyTitle: pregnancy.title,
              originalDueDate: pregnancy.originalDueDate,
              pregnancyDueDate: pregnancy.dueDate,
              pregnancyStartDate: pregnancy.pregnancyCycleStartDate,
              weeksOfPregnancy,
              expectedDeliveryDate: pregnancy.dueDate,
              deliveryDate: pregnancy.deliveryDate,
              numberOfBabies: pregnancy.numOfBabies, // SINGLE, TWIN, etc.
              hasExperiencedLoss: pregnancy.hasExperiencedLoss,
              heightInCentimeters: pregnancy.weightGoalUserInput?.heightInCentimeters,
              weightInGrams: pregnancy.weightGoalUserInput?.weightInGrams,
              bloodGlucoseReadings: pregnancy.bloodGlucoseList || [],
            });
          }
          
          // Use a upsert pattern - update if exists for same cycle, create if new
          // Key: user + cycle start date
          const existingCycle = await db.query.garminWellnessMetrics.findFirst({
            where: and(
              eq(garminWellnessMetrics.userId, userId)
            ),
            orderBy: (table) => desc(table.createdAt),
            limit: 1,
          });
          
          if (existingCycle && existingCycle.cycleStartDate === cycle.periodStartDate) {
            // Update existing cycle
            await db.update(garminWellnessMetrics)
              .set(cycleFields)
              .where(eq(garminWellnessMetrics.id, existingCycle.id));
            
            if (cycle.pregnancySnapshot) {
              console.log(`[Garmin Webhook] Updated pregnancy for user ${userId}: ${pregnancy.title}, ${weeksOfPregnancy} weeks, due ${pregnancy.dueDate}`);
            } else {
              console.log(`[Garmin Webhook] Updated cycle for user ${userId}: day ${cycle.dayInCycle} of ${cycle.cycleLength}, phase: ${phaseTypeName}`);
            }
          } else {
            // Create new cycle record
            await db.insert(garminWellnessMetrics).values(cycleFields);
            
            if (cycle.pregnancySnapshot) {
              const pregnancy = cycle.pregnancySnapshot;
              const weeksOfPregnancy = Math.floor((Date.now() - new Date(pregnancy.pregnancyCycleStartDate).getTime()) / (7 * 24 * 60 * 60 * 1000));
              console.log(`[Garmin Webhook] Created pregnancy tracking for user ${userId}: ${pregnancy.title}, ${weeksOfPregnancy} weeks, due ${pregnancy.dueDate}`);
            } else {
              console.log(`[Garmin Webhook] Created cycle for user ${userId}: day ${cycle.dayInCycle} of ${cycle.cycleLength}, phase: ${phaseTypeName}`);
            }
          }
          
        } catch (cycleError: any) {
          console.error(`❌ [Garmin Webhook] Error processing menstrual cycle:`, cycleError.message);
          // Queue for retry
          await db.insert(webhookFailureQueue).values({
            webhookType: 'menstrual-cycle',
            payload: cycle,
            error: cycleError.message,
            nextRetryAt: new Date(Date.now() + 30 * 60 * 1000),
          }).catch(queueError => {
            console.error(`❌ Failed to queue menstrual cycle for retry:`, queueError);
          });
        }
      }
      
      console.log(`[Garmin Webhook] Finished processing ${cycleData.length} menstrual cycle records`);
      
    } catch (error: any) {
      console.error('[Garmin Webhook] Menstrual cycle handler error:', error);
      // HTTP 200 already sent to Garmin
    }
  });

  // ==========================================
  // END GARMIN WEBHOOK ENDPOINTS
  // ==========================================

  // Helper function to calculate weather impact from runs
  async function calculateWeatherImpact(userId: string, runs: any[]) {
    if (runs.length < 2) {
      return { hasEnoughData: false, runsAnalyzed: runs.length, overallAvgPace: null };
    }

    // Parse pace strings to seconds
    const parsePace = (paceStr: string | null): number | null => {
      if (!paceStr) return null;
      const match = paceStr.match(/(\d+):(\d+)/);
      if (match) {
        return parseInt(match[1]) * 60 + parseInt(match[2]);
      }
      return null;
    };

    // Calculate overall average pace
    const paces = runs.map(r => parsePace(r.avgPace)).filter((p): p is number => p !== null);
    if (paces.length === 0) {
      return { hasEnoughData: false, runsAnalyzed: runs.length, overallAvgPace: null };
    }
    const avgPaceSeconds = Math.round(paces.reduce((a, b) => a + b, 0) / paces.length);

    // Group runs by time of day
    const timeOfDayBuckets: Record<string, { totalPace: number; count: number }> = {
      'Morning': { totalPace: 0, count: 0 },
      'Late Morning': { totalPace: 0, count: 0 },
      'Afternoon': { totalPace: 0, count: 0 },
      'Evening': { totalPace: 0, count: 0 },
      'Night': { totalPace: 0, count: 0 },
    };

    // Group runs by weather condition (from weatherData)
    const conditionBuckets: Record<string, { totalPace: number; count: number }> = {};

    // Group runs by temperature range
    const tempBuckets: Record<string, { totalPace: number; count: number }> = {};
    
    // Group runs by humidity range
    const humidityBuckets: Record<string, { totalPace: number; count: number }> = {};

    runs.forEach(run => {
      const pace = parsePace(run.avgPace);
      if (!pace) return;

      // Time of day from completedAt (in user's local time)
      if (run.completedAt) {
        const date = new Date(run.completedAt);
        // Use the Intl API to get the hour in the user's timezone (or use user.timezone if stored in DB)
        // For now, we use the default system behavior - the backend should get userTimezoneId from the request
        const timeStr = new Intl.DateTimeFormat('en-US', {
          timeZone: run.userTimezoneId || 'UTC',
          hour: '2-digit',
          hour12: false
        }).format(date);
        const hour = parseInt(timeStr, 10);
        
        let timeLabel = '';
        if (hour >= 5 && hour < 9) timeLabel = 'Morning';
        else if (hour >= 9 && hour < 12) timeLabel = 'Late Morning';
        else if (hour >= 12 && hour < 17) timeLabel = 'Afternoon';
        else if (hour >= 17 && hour < 20) timeLabel = 'Evening';
        else timeLabel = 'Night';
        
        if (timeOfDayBuckets[timeLabel]) {
          timeOfDayBuckets[timeLabel].totalPace += pace;
          timeOfDayBuckets[timeLabel].count++;
        }
      }

      // Weather condition from weatherData
      // Only bucket condition/temperature/humidity if we actually have weather data
      const condition = run.weatherData?.condition || run.weatherData?.description;
      if (condition) {
        if (!conditionBuckets[condition]) {
          conditionBuckets[condition] = { totalPace: 0, count: 0 };
        }
        conditionBuckets[condition].totalPace += pace;
        conditionBuckets[condition].count++;
      }

      // Temperature from weatherData
      const temp = run.weatherData?.temperature;
      if (temp !== undefined && temp !== null) {
        let tempLabel = '';
        if (temp < 5) tempLabel = 'Cold (<5°C)';
        else if (temp < 10) tempLabel = 'Cool (5-10°C)';
        else if (temp < 15) tempLabel = 'Mild (10-15°C)';
        else if (temp < 20) tempLabel = 'Warm (15-20°C)';
        else tempLabel = 'Hot (>20°C)';
        
        if (!tempBuckets[tempLabel]) {
          tempBuckets[tempLabel] = { totalPace: 0, count: 0 };
        }
        tempBuckets[tempLabel].totalPace += pace;
        tempBuckets[tempLabel].count++;
      }
      
      // Humidity from weatherData
      const humidity = run.weatherData?.humidity;
      if (humidity !== undefined && humidity !== null) {
        let humidityLabel = '';
        if (humidity < 30) humidityLabel = 'Dry (<30%)';
        else if (humidity < 50) humidityLabel = 'Low (30-50%)';
        else if (humidity < 70) humidityLabel = 'Moderate (50-70%)';
        else humidityLabel = 'High (>70%)';
        
        if (!humidityBuckets[humidityLabel]) {
          humidityBuckets[humidityLabel] = { totalPace: 0, count: 0 };
        }
        humidityBuckets[humidityLabel].totalPace += pace;
        humidityBuckets[humidityLabel].count++;
      }
    });

    // Calculate pace vs average for each bucket.
    // Sign convention: NEGATIVE = faster than the runner's overall average, POSITIVE = slower.
    // Every consumer (best/worst picker below, the pre-run briefing, post-run analysis, and
    // the Android/web My Data charts) relies on this — the formula was previously inverted,
    // which made the briefing praise the runner's slowest conditions as "-300% faster".
    const calculatePaceVsAvg = (bucket: { totalPace: number; count: number }): number | null => {
      if (bucket.count < 1) return null;
      const bucketAvg = bucket.totalPace / bucket.count;
      return ((bucketAvg - avgPaceSeconds) / avgPaceSeconds) * 100;
    };

    // Build time of day analysis
    const timeOfDayAnalysis = Object.entries(timeOfDayBuckets)
      .filter(([_, b]) => b.count > 0)
      .map(([label, bucket]) => ({
        range: label,
        label,
        avgPace: Math.round(bucket.totalPace / bucket.count),
        runCount: bucket.count,
        paceVsAvg: calculatePaceVsAvg(bucket),
      }))
      .sort((a, b) => (a.paceVsAvg || 0) - (b.paceVsAvg || 0)); // fastest first

    // Build condition analysis
    const conditionAnalysis = Object.entries(conditionBuckets)
      .filter(([_, b]) => b.count > 0)
      .map(([condition, bucket]) => ({
        condition,
        avgPace: Math.round(bucket.totalPace / bucket.count),
        runCount: bucket.count,
        paceVsAvg: calculatePaceVsAvg(bucket) || 0,
      }))
      .sort((a, b) => a.paceVsAvg - b.paceVsAvg);

    // Build temperature analysis
    const temperatureAnalysis = Object.entries(tempBuckets)
      .filter(([_, b]) => b.count > 0)
      .map(([label, bucket]) => ({
        range: label,
        label,
        avgPace: Math.round(bucket.totalPace / bucket.count),
        runCount: bucket.count,
        paceVsAvg: calculatePaceVsAvg(bucket),
      }))
      .sort((a, b) => (a.paceVsAvg || 0) - (b.paceVsAvg || 0)); // fastest first
    
    // Build humidity analysis
    const humidityAnalysis = Object.entries(humidityBuckets)
      .filter(([_, b]) => b.count > 0)
      .map(([label, bucket]) => ({
        range: label,
        label,
        avgPace: Math.round(bucket.totalPace / bucket.count),
        runCount: bucket.count,
        paceVsAvg: calculatePaceVsAvg(bucket),
      }))
      .sort((a, b) => (a.paceVsAvg || 0) - (b.paceVsAvg || 0)); // fastest first

    // Find best and worst conditions
    const validTimeAnalysis = timeOfDayAnalysis.filter(t => t.paceVsAvg !== null);
    const validConditionAnalysis = conditionAnalysis.filter(c => c.paceVsAvg !== null);
    const validTemperatureAnalysis = temperatureAnalysis.filter(t => t.paceVsAvg !== null);
    const validHumidityAnalysis = humidityAnalysis.filter(h => h.paceVsAvg !== null);
    
    // Find best (negative paceVsAvg = faster) and worst (positive paceVsAvg = slower).
    // Lists are sorted fastest-first, so the fastest bucket is the first negative entry
    // and the slowest is the last positive one.
    const fastest = <T extends { paceVsAvg: number | null }>(list: T[]) =>
      list.length > 0 && list[0].paceVsAvg! < 0 ? list[0] : undefined;
    const slowest = <T extends { paceVsAvg: number | null }>(list: T[]) =>
      list.length > 0 && list[list.length - 1].paceVsAvg! > 0 ? list[list.length - 1] : undefined;
    const bestTime = fastest(validTimeAnalysis);
    const worstTime = slowest(validTimeAnalysis);
    const bestCondition = fastest(validConditionAnalysis);
    const worstCondition = slowest(validConditionAnalysis);
    const bestTemperature = fastest(validTemperatureAnalysis);
    const worstTemperature = slowest(validTemperatureAnalysis);
    const bestHumidity = fastest(validHumidityAnalysis);
    const worstHumidity = slowest(validHumidityAnalysis);

    // Build strengths array (showing where the runner performs BEST)
    const strengths = [];
    if (bestTime) {
      strengths.push({
        label: bestTime.label,
        type: 'time_of_day',
        improvement: Math.abs(bestTime.paceVsAvg).toFixed(1),
      });
    }
    if (bestCondition) {
      strengths.push({
        label: bestCondition.condition,
        type: 'condition',
        improvement: Math.abs(bestCondition.paceVsAvg).toFixed(0),
      });
    }
    if (bestTemperature) {
      strengths.push({
        label: bestTemperature.label,
        type: 'temperature',
        improvement: Math.abs(bestTemperature.paceVsAvg).toFixed(1),
      });
    }
    if (bestHumidity) {
      strengths.push({
        label: bestHumidity.label,
        type: 'humidity',
        improvement: Math.abs(bestHumidity.paceVsAvg).toFixed(1),
      });
    }

    return {
      hasEnoughData: true,
      runsAnalyzed: runs.length,
      overallAvgPace: avgPaceSeconds,
      temperatureAnalysis,
      conditionAnalysis,
      humidityAnalysis,
      timeOfDayAnalysis,
      insights: {
        strengths: strengths.length > 0 ? strengths : undefined,
        bestTime: bestTime ? {
          label: bestTime.label,
          type: 'time_of_day',
          improvement: Math.abs(bestTime.paceVsAvg).toFixed(1),
        } : undefined,
        worstTime: worstTime ? {
          label: worstTime.label,
          type: 'time_of_day',
          slowdown: Math.abs(worstTime.paceVsAvg).toFixed(1),
        } : undefined,
        bestCondition: bestCondition ? {
          label: bestCondition.condition,
          type: 'condition',
          improvement: Math.abs(bestCondition.paceVsAvg).toFixed(0),
        } : undefined,
        worstCondition: worstCondition ? {
          label: worstCondition.condition,
          type: 'condition',
          slowdown: Math.abs(worstCondition.paceVsAvg).toFixed(0),
        } : undefined,
        bestTemperature: bestTemperature ? {
          label: bestTemperature.label,
          type: 'temperature',
          improvement: Math.abs(bestTemperature.paceVsAvg).toFixed(1),
        } : undefined,
        worstTemperature: worstTemperature ? {
          label: worstTemperature.label,
          type: 'temperature',
          slowdown: Math.abs(worstTemperature.paceVsAvg).toFixed(1),
        } : undefined,
        bestHumidity: bestHumidity ? {
          label: bestHumidity.label,
          type: 'humidity',
          improvement: Math.abs(bestHumidity.paceVsAvg).toFixed(1),
        } : undefined,
        worstHumidity: worstHumidity ? {
          label: worstHumidity.label,
          type: 'humidity',
          slowdown: Math.abs(worstHumidity.paceVsAvg).toFixed(1),
        } : undefined,
      },
    };
  }

  // ── Coaching response times ───────────────────────────────────────────────────────
  // The phones wait 7 s for a live cue, then drop it or use their own fallback, so every
  // coaching endpoint logs how long it took: `[CueTiming] /session-trigger-live 200 2840ms
  // (ready 35, text 2190, voice 610)`. Handlers add stages with markCue(res, "text").
  app.use("/api/coaching", (req: Request, res: Response, next: NextFunction) => {
    const started = performance.now();
    res.locals.cueStarted = started;
    res.locals.cueMarks = [] as string[];
    res.on("finish", () => {
      const total = Math.round(performance.now() - started);
      const marks = (res.locals.cueMarks as string[]).join(", ");
      console.log(`[CueTiming] ${req.path} ${res.statusCode} ${total}ms${marks ? ` (${marks})` : ""}`);
    });
    next();
  });
  const markCue = (res: Response, stage: string) => {
    const marks = res.locals.cueMarks as string[] | undefined;
    if (!marks) return;
    const now = performance.now();
    marks.push(`${stage} ${Math.round(now - (res.locals.cueLast ?? res.locals.cueStarted))}`);
    res.locals.cueLast = now;
  };

  // Wellness-aware pre-run briefing with Garmin data
  app.post("/api/coaching/pre-run-briefing", authMiddleware, requireCoachingQuota, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { distance, elevationGain, elevationLoss, maxGradientDegrees, difficulty, hasRoute, activityType, targetTime, targetPace, weather, trainingPlanId, planGoalType, planWeekNumber, planTotalWeeks, workoutType, workoutIntensity, workoutDescription } = req.body;
      
      // Extract timezone from weather payload if available
      const userTimezoneId = weather?.userTimezoneId;

      console.log(`[Pre-run briefing] Request data - distance: ${distance}, targetTime: ${targetTime}, targetPace: ${targetPace}, hasRoute: ${hasRoute}, timezone: ${userTimezoneId}, weather: ${JSON.stringify(weather)}`);

      // Get user's coach settings
      const user = await storage.getUser(req.user!.userId);
      const coachName = user?.coachName || 'Coach';
      const coachTone = user?.coachTone || 'encouraging';
      const coachGender = user?.coachGender || 'female';
      const coachAccent = user?.coachAccent || 'british';

      // Get today's wellness data
      const today = new Date().toISOString().split('T')[0];
      let wellness: any = {};

      const todayWellness = await db.query.garminWellnessMetrics.findFirst({
        where: (m, { and, eq }) => and(
          eq(m.userId, req.user!.userId),
          eq(m.date, today)
        ),
      });

      if (todayWellness) {
        wellness = {
          sleepHours: todayWellness.totalSleepSeconds ? todayWellness.totalSleepSeconds / 3600 : undefined,
          sleepQuality: todayWellness.sleepQuality,
          sleepScore: todayWellness.sleepScore,
          bodyBattery: todayWellness.bodyBatteryCurrent,
          stressLevel: todayWellness.averageStressLevel,
          stressQualifier: todayWellness.stressQualifier,
          hrvStatus: todayWellness.hrvStatus,
          hrvFeedback: todayWellness.hrvFeedback,
          restingHeartRate: todayWellness.restingHeartRate,
          readinessScore: todayWellness.readinessScore,
          readinessRecommendation: todayWellness.readinessRecommendation,
        };
      }

      // Get weather impact data for positive condition matching
      let weatherImpactData = null;
      try {
        // Try to get cached weather impact or calculate fresh
        const runs = await db.query.runs.findMany({
          where: eq(runs.userId, req.user!.userId),
          orderBy: desc(runs.completedAt),
          limit: 30,
        });
        
        // Calculate weather impact from recent runs if we have enough data
        if (runs.length >= 3) {
          weatherImpactData = await calculateWeatherImpact(req.user!.userId, runs);
        }
      } catch (err) {
        console.error("Error getting weather impact data:", err);
        // Continue without weather impact - not critical
      }

      // Generate wellness-aware briefing - only include route info when explicitly set to true
      // IMPORTANT: Free runs should NOT mention terrain/elevation
      const aiService = await import("./ai-service");
      const briefing = await aiService.generateWellnessAwarePreRunBriefing({
        // No distance = a session without one (intervals, fartlek…): never invent 5 km.
        distance: Number(distance) > 0 ? Number(distance) : null,
        elevationGain: elevationGain || 0,
        elevationLoss: elevationLoss || 0,
        maxGradientDegrees: maxGradientDegrees || 0,
        difficulty: difficulty || 'moderate',
        activityType: activityType || 'run',
        weather,
        coachName,
        coachTone,
        coachAccent,
        wellness,
        hasRoute: hasRoute === true, // Only true if explicitly true - all other values become false
        targetTime: targetTime,
        targetPace: targetPace,
        weatherImpact: weatherImpactData,
        userTimezoneId: userTimezoneId,
        runnerName: firstNameOf(req.body.runnerName || user?.name),
        fitnessLevel: user?.fitnessLevel || undefined,
        runnerProfile: (await getRunnerProfile(req.user!.userId).catch(() => null))?.profile ?? null,
        // Training plan context for personalized coaching
        trainingPlanId: trainingPlanId,
        planGoalType: planGoalType,
        planWeekNumber: planWeekNumber,
        planTotalWeeks: planTotalWeeks,
        workoutType: workoutType,
        workoutIntensity: workoutIntensity,
        workoutDescription: workoutDescription,
      });

      // Map the briefing text to 'text' field for client compatibility
      // Also generate TTS audio if we have text
      const briefingText = briefing.briefing;
      
      // Generate TTS audio for the briefing
      const briefingVoice = mapCoachVoice(coachGender, coachAccent, coachTone);
      const briefingTTSInstructions = await getCoachTTSInstructions(coachAccent, coachTone, coachGender, coachName);
      const audioBuffer = briefingText ? await aiService.generateTTS(briefingText, briefingVoice, briefingTTSInstructions, coachAccent, coachGender) : null;
      
      res.json({
        audio: audioBuffer ? audioBuffer.toString('base64') : null,
        format: audioBuffer ? 'mp3' : null,
        voice: mapCoachVoice(coachGender, coachAccent, coachTone),
        text: briefingText,
        wellness,
        garminConnected: Object.keys(wellness).length > 0,
      });
    } catch (error: any) {
      console.error("Pre-run briefing error:", error);
      res.status(500).json({ error: "Failed to generate pre-run briefing" });
    }
  });

  // OpenAI TTS endpoint - generates high-quality AI voice audio
  app.post("/api/tts/generate", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { text, voice } = req.body;
      
      if (!text || text.trim().length === 0) {
        return res.status(400).json({ error: "Text is required" });
      }
      
      // Get user's voice preference
      const user = await storage.getUser(req.user!.userId);
      const coachTone = user?.coachTone || "energetic";
      const userVoice = voice || mapCoachVoice(user?.coachGender, user?.coachAccent, coachTone);
      
      const aiService = await import("./ai-service");
      const talkTTSInstructions = await getCoachTTSInstructions(user?.coachAccent, coachTone, user?.coachGender, user?.coachName);
      const audioBuffer = await aiService.generateTTS(text, userVoice, talkTTSInstructions, user?.coachAccent, user?.coachGender, user?.coachTone ?? undefined);
      
      // Return as base64 for mobile playback
      const base64Audio = audioBuffer.toString('base64');
      
      res.json({
        audio: base64Audio,
        format: 'mp3',
        voice: userVoice,
      });
    } catch (error: any) {
      console.error("TTS generation error:", error);
      res.status(500).json({ error: "Failed to generate audio" });
    }
  });

  // Start Run Audio endpoint
  // Generates Polly TTS audio for motivational start run announcements
  app.post("/api/coaching/start-run-audio", authMiddleware, requireCoachingQuota, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { motivationalText } = req.body;
      
      if (!motivationalText || motivationalText.trim().length === 0) {
        return res.status(400).json({ error: "Missing motivationalText" });
      }

      // Get user's coach settings
      const user = await storage.getUser(req.user!.userId);
      const coachGender = user?.coachGender || 'female';
      const coachTone = user?.coachTone || 'energetic';
      const coachAccent = user?.coachAccent || 'british';
      const coachName = user?.coachName || 'Coach';

      // Generate Polly TTS instructions for the start run announcement
      const ttsInstructions = await getCoachTTSInstructions(coachAccent, coachTone, coachGender, coachName);

      // Generate TTS audio
      const aiService = await import("./ai-service");
      const audioBuffer = await aiService.generateTTS(
        motivationalText,
        "default",  // voice (not used for Polly, but kept for API compatibility)
        ttsInstructions,
        coachAccent,
        coachGender,
        coachTone
      );

      // Return as base64 for mobile playback
      const base64Audio = audioBuffer.toString('base64');

      console.log(`[Start Run Audio] Generated TTS for: "${motivationalText.substring(0, 50)}..." (accent: ${coachAccent}, tone: ${coachTone})`);

      res.json({
        audio: base64Audio,
        format: 'mp3',
        text: motivationalText
      });
    } catch (error: any) {
      console.error("[Start Run Audio] TTS generation error:", error);
      res.status(500).json({ error: "Failed to generate start run audio" });
    }
  });

  // ── Start Walk Audio Endpoint (activity-type-specific version) ──
  app.post("/api/coaching/start-walk-audio", authMiddleware, requireCoachingQuota, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { motivationalText } = req.body;
      
      if (!motivationalText || motivationalText.trim().length === 0) {
        return res.status(400).json({ error: "Missing motivationalText" });
      }

      // Get user's coach settings
      const user = await storage.getUser(req.user!.userId);
      const coachGender = user?.coachGender || 'female';
      const coachTone = user?.coachTone || 'energetic';
      const coachAccent = user?.coachAccent || 'british';
      const coachName = user?.coachName || 'Coach';

      // Generate Polly TTS instructions for the start walk announcement
      const ttsInstructions = await getCoachTTSInstructions(coachAccent, coachTone, coachGender, coachName);

      // Generate TTS audio
      const aiService = await import("./ai-service");
      const audioBuffer = await aiService.generateTTS(
        motivationalText,
        "default",  // voice (not used for Polly, but kept for API compatibility)
        ttsInstructions,
        coachAccent,
        coachGender,
        coachTone
      );

      // Return as base64 for mobile playback
      const base64Audio = audioBuffer.toString('base64');

      console.log(`[Start Walk Audio] Generated TTS for: "${motivationalText.substring(0, 50)}..." (accent: ${coachAccent}, tone: ${coachTone})`);

      res.json({
        audio: base64Audio,
        format: 'mp3',
        text: motivationalText
      });
    } catch (error: any) {
      console.error("[Start Walk Audio] TTS generation error:", error);
      res.status(500).json({ error: "Failed to generate start walk audio" });
    }
  });

  // ── Batch TTS pre-generation ────────────────────────────────────────────────
  // Pre-generates Polly audio for ALL coaching trigger messages at "Prepare Run" time
  // so that every in-run coaching cue plays instantly with the Polly voice (no Android TTS
  // fallback, no network latency mid-run). Called by the Android app after the coaching
  // plan is fetched and before the user taps Start.
  //
  // Request body: { texts: string[], accent?: string, gender?: string }
  // Response:     { audios: Array<{ text, audio: string (base64 mp3) | null, format }> }
  app.post("/api/coaching/batch-tts", authMiddleware, requireCoachingQuota, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { texts, accent: clientAccent, gender: clientGender, tone: clientTone } = req.body;

      if (!Array.isArray(texts) || texts.length === 0) {
        return res.status(400).json({ error: "texts must be a non-empty array" });
      }
      if (texts.length > 150) {
        return res.status(400).json({ error: "max 150 texts per batch" });
      }

      // Use user's stored voice settings as the source of truth
      const user = await storage.getUser(req.user!.userId);
      const accent = clientAccent || user?.coachAccent || "british";
      const gender = clientGender || user?.coachGender || "female";

      console.log(`[Batch TTS] Generating Polly audio for ${texts.length} coaching messages (${accent}/${gender})`);

      const { synthesizeSpeech } = await import("./polly-service");

      // Generate all audios in parallel — Polly handles concurrency well
      const settled = await Promise.allSettled(
        texts.map(async (text: string) => {
          if (!text || text.trim().length === 0) return { text, audio: null, format: "mp3" };
          const buffer = await synthesizeSpeech(text.trim(), accent, gender, undefined, clientTone || user?.coachTone || undefined);
          return { text: text.trim(), audio: buffer.toString("base64"), format: "mp3" };
        })
      );

      const audios = settled.map((result, i) => {
        if (result.status === "fulfilled") return result.value;
        console.warn(`[Batch TTS] Failed for text[${i}]: "${texts[i]?.substring(0, 60)}" — ${(result as PromiseRejectedResult).reason?.message}`);
        return { text: texts[i], audio: null, format: "mp3" };
      });

      const successCount = audios.filter(a => a.audio !== null).length;
      console.log(`[Batch TTS] Done: ${successCount}/${texts.length} succeeded`);

      res.json({ audios });
    } catch (error: any) {
      console.error("[Batch TTS] Error:", error);
      res.status(500).json({ error: "Failed to generate batch TTS audio" });
    }
  });

  // Enhanced pre-run briefing with TTS audio
  // Uses AI-powered generateWellnessAwarePreRunBriefing() for intelligent, personalized content,
  // then generates OpenAI TTS audio from the AI response. Best of both worlds.
  app.post("/api/coaching/pre-run-briefing-audio", authMiddleware, requireCoachingQuota, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { distance, elevationGain, elevationLoss, maxGradientDegrees, difficulty, hasRoute, activityType, 
              weather: clientWeather, targetPace, targetTime, wellness: clientWellness, 
              turnInstructions, startLocation,
              // Training plan / coached-workout context
              trainingPlanId, planGoalType, planWeekNumber, planTotalWeeks,
              workoutType, workoutIntensity, workoutDescription } = req.body;
      
      // Get user's coach settings
      const user = await storage.getUser(req.user!.userId);
      const coachGender = user?.coachGender || 'female';
      const coachTone = user?.coachTone || 'energetic';
      const coachAccent = user?.coachAccent || 'british';
      const coachName = user?.coachName || 'Coach';
      const voice = mapCoachVoice(coachGender, coachAccent, coachTone);
      const audioBriefingTTSInstructions = await getCoachTTSInstructions(coachAccent, coachTone, coachGender, coachName);
      
      // Fetch weather if not provided
      let weather = clientWeather;
      const userTimezoneId = clientWeather?.userTimezoneId;  // Extract timezone from client
      if (!weather && startLocation?.lat && startLocation?.lng) {
        try {
          const weatherRes = await fetch(
            `https://api.open-meteo.com/v1/forecast?latitude=${startLocation.lat}&longitude=${startLocation.lng}&current_weather=true`
          );
          if (weatherRes.ok) {
            const data = await weatherRes.json();
            weather = {
              temp: Math.round(data.current_weather?.temperature || 20),
              condition: data.current_weather?.weathercode <= 3 ? 'clear' : 'cloudy',
              windSpeed: Math.round(data.current_weather?.windspeed || 0),
              userTimezoneId: userTimezoneId,  // Preserve timezone even when fetching weather
            };
          }
        } catch (e) {
          console.log('Weather fetch for audio briefing failed');
        }
      }
      
      // Fetch wellness data if not provided
      let wellnessData: any = clientWellness || {};
      if (!clientWellness) {
        try {
          const today = new Date().toISOString().split('T')[0];
          const todayWellness = await db.query.garminWellnessMetrics.findFirst({
            where: (m, { and, eq }) => and(
              eq(m.userId, req.user!.userId),
              eq(m.date, today)
            ),
          });
          if (todayWellness) {
            wellnessData = {
              bodyBattery: todayWellness.bodyBatteryCurrent,
              sleepHours: todayWellness.totalSleepSeconds ? Math.round(todayWellness.totalSleepSeconds / 3600) : undefined,
              stressQualifier: todayWellness.stressQualifier,
              readinessScore: todayWellness.readinessScore,
            };
          }
        } catch (e) {
          console.log('Wellness fetch for audio briefing failed');
        }
      }
      
      // Fetch weather impact data — analyze user's historical runs to personalise briefing
      let weatherImpact: any;
      try {
        const ninetyDaysAgo = new Date();
        ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);
        const allRecentRuns = await storage.getUserRuns(req.user!.userId, { limit: 500, offset: 0 });
        const runsWithWeather = allRecentRuns.filter((r: any) =>
          r.completedAt &&
          new Date(r.completedAt) >= ninetyDaysAgo &&
          (r.distance ?? 0) > 0.5 &&
          !!r.weatherData &&
          (!r.externalSource || r.externalSource === 'airuncoach') &&
          r.sessionType !== 'walk' // walk paces would dwarf any real weather effect on runs
        );
        weatherImpact = await calculateWeatherImpact(req.user!.userId, runsWithWeather);
      } catch (e: any) {
        console.warn('[Pre-run briefing] Weather impact analysis failed (non-fatal):', e?.message || e);
        // Continue without weather impact - briefing still works without it
      }
      
      const aiService = await import("./ai-service");
      
      // Use the AI-powered briefing function for intelligent, personalized content
      const aiBriefing = await aiService.generateWellnessAwarePreRunBriefing({
        // No distance = a session without one (intervals, fartlek…): never invent 5 km.
        distance: Number(distance) > 0 ? Number(distance) : null,
        elevationGain: elevationGain || 0,
        elevationLoss: elevationLoss || 0,
        maxGradientDegrees: maxGradientDegrees || 0,
        difficulty: difficulty || 'unknown',
        activityType: activityType || 'run',
        weather,
        coachName,
        coachTone,
        coachAccent,
        wellness: wellnessData,
        hasRoute: hasRoute || false,
        targetTime: targetTime || null,
        targetPace: targetPace || null,
        weatherImpact,
        userTimezoneId: userTimezoneId,
        runnerName: firstNameOf(req.body.runnerName || user?.name),
        fitnessLevel: user?.fitnessLevel || undefined,
        runnerProfile: (await getRunnerProfile(req.user!.userId).catch(() => null))?.profile ?? null,
        // Training plan context — enables workout-specific coaching briefings
        trainingPlanId,
        planGoalType,
        planWeekNumber,
        planTotalWeeks,
        workoutType,
        workoutIntensity,
        workoutDescription,
      });
      
      // Build natural speech text from ALL AI response fields
      const speechParts: string[] = [];
      if (aiBriefing.briefing) speechParts.push(aiBriefing.briefing);
      // For route runs: include route terrain insight; for free runs: include readiness insight
      if (aiBriefing.routeInsight) speechParts.push(aiBriefing.routeInsight);
      else if (aiBriefing.readinessInsight) speechParts.push(aiBriefing.readinessInsight);
      if (aiBriefing.intensityAdvice) speechParts.push(aiBriefing.intensityAdvice);
      if (aiBriefing.weatherAdvantage) speechParts.push(aiBriefing.weatherAdvantage);
      // Include warnings if any
      if (aiBriefing.warnings && aiBriefing.warnings.length > 0) {
        speechParts.push(aiBriefing.warnings.join('. '));
      }
      const speechText = speechParts.join(' ');
      
      // Generate TTS audio from AI-generated text (Polly Neural or OpenAI fallback)
      let base64Audio: string | null = null;
      try {
        const audioBuffer = await aiService.generateTTS(speechText, voice, audioBriefingTTSInstructions, coachAccent, coachGender, coachTone);
        base64Audio = audioBuffer.toString('base64');
      } catch (ttsError) {
        console.warn("Pre-run briefing TTS failed, returning text only:", ttsError);
      }
      
      // Return both structured AI fields AND audio
      res.json({
        // AI-generated structured fields (for on-screen display)
        briefing: aiBriefing.briefing,
        intensityAdvice: aiBriefing.intensityAdvice,
        warnings: aiBriefing.warnings,
        readinessInsight: aiBriefing.routeInsight || aiBriefing.readinessInsight,
        weatherAdvantage: aiBriefing.weatherAdvantage,
        // OpenAI TTS audio
        audio: base64Audio,
        format: 'mp3',
        voice,
        // Combined text for fallback
        text: speechText,
      });
    } catch (error: any) {
      console.error("Pre-run briefing audio error:", error);
      res.status(500).json({ error: "Failed to generate briefing audio" });
    }
  });

  // ── Walk Briefing Endpoint (activity-type-specific version) ──
  app.post("/api/coaching/pre-walk-briefing-audio", authMiddleware, requireCoachingQuota, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { distance, elevationGain, elevationLoss, maxGradientDegrees, difficulty, hasRoute, activityType, 
              weather: clientWeather, targetPace, targetTime, wellness: clientWellness, 
              turnInstructions, startLocation,
              // Training plan / coached-workout context
              trainingPlanId, planGoalType, planWeekNumber, planTotalWeeks,
              workoutType, workoutIntensity, workoutDescription } = req.body;
      
      // Get user's coach settings
      const user = await storage.getUser(req.user!.userId);
      const coachGender = user?.coachGender || 'female';
      const coachTone = user?.coachTone || 'energetic';
      const coachAccent = user?.coachAccent || 'british';
      const coachName = user?.coachName || 'Coach';
      const voice = mapCoachVoice(coachGender, coachAccent, coachTone);
      const audioBriefingTTSInstructions = await getCoachTTSInstructions(coachAccent, coachTone, coachGender, coachName);
      
      // Fetch weather if not provided
      let weather = clientWeather;
      const userTimezoneId = clientWeather?.userTimezoneId;  // Extract timezone from client
      if (!weather && startLocation?.lat && startLocation?.lng) {
        try {
          const weatherRes = await fetch(
            `https://api.open-meteo.com/v1/forecast?latitude=${startLocation.lat}&longitude=${startLocation.lng}&current_weather=true`
          );
          if (weatherRes.ok) {
            const data = await weatherRes.json();
            weather = {
              temp: Math.round(data.current_weather?.temperature || 20),
              condition: data.current_weather?.weathercode <= 3 ? 'clear' : 'cloudy',
              windSpeed: Math.round(data.current_weather?.windspeed || 0),
              userTimezoneId: userTimezoneId,  // Preserve timezone even when fetching weather
            };
          }
        } catch (e) {
          console.log('Weather fetch for audio briefing failed');
        }
      }
      
      // Fetch wellness data if not provided
      let wellnessData: any = clientWellness || {};
      if (!clientWellness) {
        try {
          const today = new Date().toISOString().split('T')[0];
          const todayWellness = await db.query.garminWellnessMetrics.findFirst({
            where: (m, { and, eq }) => and(
              eq(m.userId, req.user!.userId),
              eq(m.date, today)
            ),
          });
          if (todayWellness) {
            wellnessData = {
              bodyBattery: todayWellness.bodyBatteryCurrent,
              sleepHours: todayWellness.totalSleepSeconds ? Math.round(todayWellness.totalSleepSeconds / 3600) : undefined,
              stressQualifier: todayWellness.stressQualifier,
              readinessScore: todayWellness.readinessScore,
            };
          }
        } catch (e) {
          console.log('Wellness fetch for audio briefing failed');
        }
      }
      
      // Fetch weather impact data — analyze user's historical walks to personalise briefing
      let weatherImpact: any;
      try {
        const ninetyDaysAgo = new Date();
        ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);
        const allRecentRuns = await storage.getUserRuns(req.user!.userId, { limit: 500, offset: 0 });
        const runsWithWeather = allRecentRuns.filter((r: any) =>
          r.completedAt &&
          new Date(r.completedAt) >= ninetyDaysAgo &&
          (r.distance ?? 0) > 0.5 &&
          !!r.weatherData &&
          (!r.externalSource || r.externalSource === 'airuncoach') &&
          r.sessionType === 'walk' // compare walks against walks only
        );
        weatherImpact = await calculateWeatherImpact(req.user!.userId, runsWithWeather);
      } catch (e: any) {
        console.warn('[Pre-walk briefing] Weather impact analysis failed (non-fatal):', e?.message || e);
        // Continue without weather impact - briefing still works without it
      }
      
      const aiService = await import("./ai-service");
      
      // Use the AI-powered briefing function for intelligent, personalized content
      // Force activityType to 'walk' for walk-specific briefing
      const aiBriefing = await aiService.generateWellnessAwarePreRunBriefing({
        // No distance = a session without one (intervals, fartlek…): never invent 5 km.
        distance: Number(distance) > 0 ? Number(distance) : null,
        elevationGain: elevationGain || 0,
        elevationLoss: elevationLoss || 0,
        maxGradientDegrees: maxGradientDegrees || 0,
        difficulty: difficulty || 'unknown',
        activityType: 'walk',  // Force walk for this endpoint
        weather,
        coachName,
        coachTone,
        coachAccent,
        wellness: wellnessData,
        hasRoute: hasRoute || false,
        targetTime: targetTime || null,
        targetPace: targetPace || null,
        weatherImpact,
        userTimezoneId: userTimezoneId,
        runnerName: firstNameOf(req.body.runnerName || user?.name),
        fitnessLevel: user?.fitnessLevel || undefined,
        runnerProfile: (await getRunnerProfile(req.user!.userId).catch(() => null))?.profile ?? null,
        // Training plan context — enables workout-specific coaching briefings
        trainingPlanId,
        planGoalType,
        planWeekNumber,
        planTotalWeeks,
        workoutType,
        workoutIntensity,
        workoutDescription,
      });
      
      // Build natural speech text from ALL AI response fields
      const speechParts: string[] = [];
      if (aiBriefing.briefing) speechParts.push(aiBriefing.briefing);
      // For route walks: include route terrain insight; for free walks: include readiness insight
      if (aiBriefing.routeInsight) speechParts.push(aiBriefing.routeInsight);
      else if (aiBriefing.readinessInsight) speechParts.push(aiBriefing.readinessInsight);
      if (aiBriefing.intensityAdvice) speechParts.push(aiBriefing.intensityAdvice);
      if (aiBriefing.weatherAdvantage) speechParts.push(aiBriefing.weatherAdvantage);
      // Include warnings if any
      if (aiBriefing.warnings && aiBriefing.warnings.length > 0) {
        speechParts.push(aiBriefing.warnings.join('. '));
      }
      const speechText = speechParts.join(' ');
      
      // Generate TTS audio from AI-generated text (Polly Neural or OpenAI fallback)
      let base64Audio: string | null = null;
      try {
        const audioBuffer = await aiService.generateTTS(speechText, voice, audioBriefingTTSInstructions, coachAccent, coachGender, coachTone);
        base64Audio = audioBuffer.toString('base64');
      } catch (ttsError) {
        console.warn("Pre-walk briefing TTS failed, returning text only:", ttsError);
      }
      
      // Return both structured AI fields AND audio
      res.json({
        // AI-generated structured fields (for on-screen display)
        briefing: aiBriefing.briefing,
        intensityAdvice: aiBriefing.intensityAdvice,
        warnings: aiBriefing.warnings,
        readinessInsight: aiBriefing.routeInsight || aiBriefing.readinessInsight,
        weatherAdvantage: aiBriefing.weatherAdvantage,
        // OpenAI TTS audio
        audio: base64Audio,
        format: 'mp3',
        voice,
        // Combined text for fallback
        text: speechText,
      });
    } catch (error: any) {
      console.error("Pre-walk briefing audio error:", error);
      res.status(500).json({ error: "Failed to generate briefing audio" });
    }
  });

  const normalizeCoachTone = (tone?: string): string => {
    if (!tone) return "energetic";
    return tone.trim().toLowerCase();
  };

  const normalizeCoachAccent = (accent?: string): string => {
    if (!accent) return "";
    return accent.trim().toLowerCase();
  };

  // Phase-based tone shifting
  const getPhaseTone = (
    baseTone: string | undefined,
    distance?: number,
    targetDistance?: number,
    phase?: string
  ): string => {
    // Always respect the user's chosen coaching tone — it is their personal preference
    // and defines the entire personality of their coach. Overriding it based on run
    // progress breaks personalisation for every runner who isn't using "energetic".
    //
    // The toneDirective() in ai-service.ts already handles all tone-appropriate
    // behaviour (how direct, warm, analytical, etc. the AI is). The runner profile
    // block and factual context supply the calibration signal for intensity.
    //
    // The only case where we gently shift is: if NO tone is set at all, default to
    // "encouraging" (never "energetic" — that was an arbitrary pushy default).
    return normalizeCoachTone(baseTone) || 'encouraging';
  };

  // Helper function to map user coach settings to OpenAI base voice
  // With gpt-4o-mini-tts, the base voice is just the vocal character —
  // accent and tone are controlled via the `instructions` parameter.
  const mapCoachVoice = (coachGender?: string, coachAccent?: string, coachTone?: string): string => {
    const tone = normalizeCoachTone(coachTone);
    
    if (coachGender === 'male') {
      // Male voices: echo (energetic/punchy), alloy (warm/motivational), onyx (deep/calm)
      if (tone === "energetic" || tone === "abrupt" || tone === "tough love" || tone === "toughlove") return 'echo';
      if (tone === "motivational" || tone === "inspirational" || tone === "playful" || tone === "humorous") return 'alloy';
      if (tone === "calm" || tone === "supportive" || tone === "encouraging" || tone === "zen" || tone === "mindful") return 'onyx';
      if (tone === "instructive" || tone === "factual" || tone === "analytical") return 'alloy';
      if (tone === "friendly") return 'alloy';
      return 'alloy'; // good default male voice
    } else {
      // Female voices: shimmer (bright/energetic), nova (warm/inspiring), fable (calm/storytelling)
      if (tone === "energetic" || tone === "abrupt" || tone === "tough love" || tone === "toughlove") return 'shimmer';
      if (tone === "motivational" || tone === "inspirational" || tone === "playful" || tone === "humorous") return 'nova';
      if (tone === "calm" || tone === "supportive" || tone === "encouraging" || tone === "zen" || tone === "mindful") return 'fable';
      if (tone === "instructive" || tone === "factual" || tone === "analytical") return 'nova';
      if (tone === "friendly") return 'nova';
      return 'nova'; // good default female voice
    }
  };

  // Build TTS instructions for gpt-4o-mini-tts (accent, tone, style)
  const getCoachTTSInstructions = async (coachAccent?: string, coachTone?: string, coachGender?: string, coachName?: string): Promise<string> => {
    const ai = await import("./ai-service");
    return ai.buildTTSInstructions(coachAccent, coachTone, coachGender, coachName);
  };

  // Helper: optionally fetch runner profile if userId is provided in the coaching request body.
  // Silently returns null if not available so in-run coaching degrades gracefully.
  // NOTE: getRunnerProfile returns { profile, updatedAt } — we extract just the profile string.
  const getCoachingProfile = async (body: any): Promise<string | null> => {
    const uid = body.userId ?? body.user_id;
    if (!uid) return null;
    try {
      const result = await getRunnerProfile(String(uid));
      return result.profile ?? null;
    } catch {
      return null;
    }
  };

  // Helper: fill in runner biometrics the client didn't send, from the profile. The cadence
  // model in generatePhaseCoaching() is height-driven (step length = ratio × height) and falls
  // back to 170cm when runnerHeight is absent — iOS's PhaseCoachingRequest has no height field
  // at all, so a 187cm runner was getting cadence targets computed for a 170cm one (~+15 spm).
  const backfillRunnerBiometrics = async (body: any): Promise<void> => {
    const uid = body.userId ?? body.user_id;
    if (!uid) return;
    const needsHeight = !(Number(body.runnerHeight) > 0);
    const needsWeight = !(Number(body.runnerWeight) > 0);
    const needsAge = !(Number(body.runnerAge) > 0);
    const sentWeight = Number(body.runnerWeight) > 0;
    if (!needsHeight && !needsWeight && !needsAge && !sentWeight) return;
    try {
      const user = userLoadedForRequest(body, String(uid)) ?? await storage.getUser(String(uid));
      if (!user) return;
      // The apps send weight from their cached profile, which may be pounds typed into the old
      // kg-only field — normalise it (unless the runner confirmed the unit) before the BMI note.
      const normaliseWeight = () => {
        if (Number(body.runnerWeight) > 0) {
          body.runnerWeight = parseWeightKg(body.runnerWeight, body.runnerHeight ?? user.height, user.weightUnitConfirmed) ?? undefined;
        }
      };
      if (needsHeight && Number(user.height) > 0) body.runnerHeight = Number(user.height);
      if (needsWeight) { const kg = parseWeightKg(user.weight, user.height, user.weightUnitConfirmed); if (kg) body.runnerWeight = kg; }
      if (needsAge && user.dob) {
        const age = ageFromDob(user.dob);
        if (age != null) body.runnerAge = age;
      }
      normaliseWeight();
    } catch { /* non-fatal — the model's defaults still apply */ }
  };

  // Helper: resolve all coach voice/persona settings from the DB.
  // This overrides whatever the Android sends, ensuring the correct user preferences are
  // always applied even if the Android caches stale values between sessions.
  //
  // Resolved fields:
  //   coachGender  — affects Polly voice selection (male/female)
  //   coachAccent  — affects Polly voice selection (british/irish/australian/…)
  //   coachTone    — affects Polly voice selection AND AI text generation personality
  //   coachName    — used in TTS instructions and AI prompt personality
  //
  // Falls back gracefully to req.body values if the DB lookup fails or userId is absent.
  const resolveVoiceSettings = async (body: any): Promise<{
    coachGender: string;
    coachAccent: string;
    coachTone: string;
    coachName: string;
  }> => {
    const uid = body.userId ?? body.user_id;
    let coachGender: string = body.coachGender || 'female';
    let coachAccent: string = body.coachAccent || 'british';
    let coachTone: string   = body.coachTone   || 'energetic';
    let coachName: string   = body.coachName   || 'AI Coach';
    if (uid) {
      try {
        const user = userLoadedForRequest(body, String(uid)) ?? await storage.getUser(String(uid));
        if (user) {
          if (user.coachGender) coachGender = user.coachGender;
          if (user.coachAccent) coachAccent = user.coachAccent;
          if (user.coachTone)   coachTone   = user.coachTone;
          if (user.coachName)   coachName   = user.coachName;
        }
      } catch { /* non-fatal — fall back to req.body values */ }
    }
    return { coachGender, coachAccent, coachTone, coachName };
  };

  // How often the coach says the runner's name (coach-name-use.ts): set the prompt line for
  // this cue before generating, and note the cue once it's going to be spoken.
  const coachNameFor = (body: any) => {
    const uid = body.userId ?? body.user_id ?? null;
    const name = userLoadedForRequest(body, uid ? String(uid) : null)?.name
      ?? body.runnerName ?? body.runner_name ?? body.user_name ?? null;
    return { uid: uid ? String(uid) : null, name };
  };
  const applyNameUse = (body: any) => {
    const { uid, name } = coachNameFor(body);
    body.nameUseRule = nameUseRule(uid, name, body.recentCoachingMessages ?? body.recent_coaching_messages);
  };
  const noteNameUse = (body: any, text: string | null | undefined) => {
    const { uid, name } = coachNameFor(body);
    noteCueSpoken(uid, name, text);
  };

  // Normalizes the field-naming mismatch found across every in-run coaching endpoint (pace-update,
  // elite-coaching, phase-coaching, struggle-coaching): iOS's request structs consistently use
  // `distanceKm`/`distance_km` and `elapsedMinutes`/`elapsed_minutes`, while every generate*Coaching()
  // function in ai-service.ts reads `distance` (km) and `elapsedTime` (seconds). This is NOT a casing
  // difference the existing per-route snake_case alias blocks catch — the key names themselves differ,
  // so `distance` and `elapsedTime` were arriving as `undefined` on every iOS coaching call regardless
  // of casing, silently breaking progress%, pace-verdict, and ETA logic that depends on them.
  // UPDATE: iOS now sends raw elapsed seconds directly as `elapsed_time` (added across all four
  // request structs specifically to fix the precision loss noted below) — preferred whenever
  // present. `elapsedMinutes`/`elapsed_minutes` (computed client-side as elapsedSeconds/60,
  // losing sub-minute precision) remains as a fallback for any caller still on the old shape.
  const normalizeCoachingRequestBody = (body: any): void => {
    if (body.distance === undefined) {
      body.distance = body.distanceKm ?? body.distance_km;
    }
    if (body.elapsedTime === undefined) {
      if (body.elapsed_time !== undefined) {
        body.elapsedTime = body.elapsed_time;
      } else {
        const mins = body.elapsedMinutes ?? body.elapsed_minutes;
        if (mins !== undefined) body.elapsedTime = mins * 60;
      }
    }
    if (body.targetDistance === undefined) {
      body.targetDistance = body.totalDistanceKm ?? body.total_distance_km;
    }
    if (body.targetTime === undefined) {
      body.targetTime = body.targetTimeSeconds ?? body.target_time_seconds;
    }
  };

  // ── Watch running-dynamics enrichment (shared across all live-coaching routes) ─────────
  // garminCompanionSessionId is only present when a Garmin or Wear OS watch is actually
  // paired and streaming (see PaceUpdate.garminCompanionSessionId / RunTrackingService on
  // Android) — absent for phone-only runs, in which case this is a no-op and every prompt
  // is unchanged from before this existed. Pulls the most recent garminRealtimeData row for
  // that session and, only if it's genuinely fresh (not a stale row from a watch that's
  // since gone quiet), merges its running-dynamics fields into req.body for whichever
  // ai-service generate*() function the caller invokes next to reference.
  async function enrichReqBodyWithWatchDynamics(reqBody: Record<string, any>): Promise<void> {
    const watchCompanionSessionId = (reqBody.garminCompanionSessionId ?? reqBody.garmin_companion_session_id) as string | undefined;
    if (!watchCompanionSessionId) return;
    try {
      const [latestDynamics] = await db.select({
        groundContactTime: garminRealtimeData.groundContactTime,
        groundContactBalance: garminRealtimeData.groundContactBalance,
        verticalOscillation: garminRealtimeData.verticalOscillation,
        verticalRatio: garminRealtimeData.verticalRatio,
        strideLength: garminRealtimeData.strideLength,
        power: garminRealtimeData.power,
        respirationRate: garminRealtimeData.respirationRate,
        aerobicTrainingEffect: garminRealtimeData.aerobicTrainingEffect,
        anaerobicTrainingEffect: garminRealtimeData.anaerobicTrainingEffect,
        timestamp: garminRealtimeData.timestamp,
      })
        .from(garminRealtimeData)
        .where(eq(garminRealtimeData.sessionId, watchCompanionSessionId))
        .orderBy(sql`timestamp DESC`)
        .limit(1);
      const isFresh = latestDynamics?.timestamp
        && (Date.now() - new Date(latestDynamics.timestamp).getTime()) < 10_000;
      if (isFresh) {
        if (latestDynamics.groundContactTime)        reqBody.groundContactTimeMs        = latestDynamics.groundContactTime;
        if (latestDynamics.groundContactBalance)     reqBody.groundContactBalancePercent = latestDynamics.groundContactBalance;
        if (latestDynamics.verticalOscillation)      reqBody.verticalOscillationMm      = latestDynamics.verticalOscillation;
        if (latestDynamics.verticalRatio)            reqBody.verticalRatioPercent        = latestDynamics.verticalRatio;
        if (latestDynamics.strideLength)             reqBody.strideLengthM               = latestDynamics.strideLength;
        if (latestDynamics.power)                    reqBody.runningPowerWatts           = latestDynamics.power;
        if (latestDynamics.respirationRate)          reqBody.respirationRateBpm          = latestDynamics.respirationRate;
        if (latestDynamics.aerobicTrainingEffect)    reqBody.aerobicTrainingEffect       = latestDynamics.aerobicTrainingEffect;
        if (latestDynamics.anaerobicTrainingEffect)  reqBody.anaerobicTrainingEffect     = latestDynamics.anaerobicTrainingEffect;
      }
    } catch (enrichError: any) {
      // Non-fatal — coaching must still fire even if enrichment lookup fails.
      console.warn("[watch-dynamics-enrichment] lookup failed (non-fatal):", enrichError?.message);
    }
  }

  // True when a run session's runner is walking right now (struggle/cadence cues are skipped).
  async function isWalkingInRun(reqBody: Record<string, any>): Promise<boolean> {
    const { assessWalkingInRun } = await import("./ai-service");
    const { resolveActivityType } = await import("./coaching-activity");
    return assessWalkingInRun({
      activityType: resolveActivityType(reqBody as any),
      cadence: Number(reqBody.cadence ?? reqBody.cadence_spm) || undefined,
      currentPace: reqBody.currentPace ?? reqBody.current_pace,
      workoutType: reqBody.workoutType ?? reqBody.workout_type,
      workoutDescription: reqBody.workoutDescription ?? reqBody.workout_description,
    }).walking;
  }

  // Pace Update Coaching with TTS
  app.post("/api/coaching/pace-update", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      normalizeCoachingRequestBody(req.body);
      const coachingUserId = req.body.userId ?? req.body.user_id ?? null;
      const cooldown = await checkCooldown('pace-update', req.body, coachingUserId);
      if (!cooldown.allowed) return res.json(buildSkipResponse(cooldown));

      // Resolve voice settings from DB — overrides stale Android values
      const { coachGender, coachAccent, coachTone: dbCoachTone, coachName: dbCoachName } = await resolveVoiceSettings(req.body);
      req.body.coachGender = coachGender;
      req.body.coachAccent = coachAccent;
      req.body.coachTone   = dbCoachTone;   // DB-authoritative tone (base; may be overridden by getPhaseTone below)
      req.body.coachName   = dbCoachName;   // DB-authoritative coach name
      const baseTone = req.body.coachTone;
      // Use effectiveTone for AI personality only; voice selection stays on baseTone
      const effectiveTone = getPhaseTone(
        baseTone,
        req.body.distance,
        req.body.targetDistance,
        req.body.phase
      );
      req.body.coachTone = effectiveTone;

      // Accept snake_case aliases for iOS clients — see iOS_API_CASING_CONTRACT_BRIEF.md.
      // Fill the camelCase field only when it's actually missing so Android's existing
      // camelCase payloads are untouched.
      const snakeCaseAliases: Record<string, string> = {
        currentPace: 'current_pace',
        splitPace: 'split_pace',
        targetPace: 'target_pace',
        averagePace: 'average_pace_so_far',
        cadence: 'cadence_spm',
        terrainContext: 'terrain_context',
        hrTrend: 'hr_trend_direction',
        paceTrendDirection: 'pace_trend_direction',
        recentCoachingTopics: 'recent_coaching_topics',
        garminCompanionSessionId: 'garmin_companion_session_id',
        // iOS sends its split history as km_splits ({km, durationSeconds, pace}); the split
        // prompt's kmSplits consumers (pace trend, settled-target-pace rule) never saw it.
        kmSplits: 'km_splits',
        elevationRangeM: 'elevation_range_m',
      };
      for (const [camel, snake] of Object.entries(snakeCaseAliases)) {
        if (req.body[camel] === undefined && req.body[snake] !== undefined) {
          req.body[camel] = req.body[snake];
        }
      }

      // Sanitize numeric fields to prevent type errors in AI service
      // Ensure currentGrade is a number or undefined, not null or string
      if (req.body.currentGrade !== undefined && typeof req.body.currentGrade !== 'number') {
        const parsed = parseFloat(req.body.currentGrade);
        req.body.currentGrade = isNaN(parsed) ? undefined : parsed;
      }

      await enrichReqBodyWithWatchDynamics(req.body);

      const aiService = await import("./ai-service");
      const runnerProfile = await getCoachingProfile(req.body);
      await dropMismatchedRouteContext(req.body);
      req.body.easyPaceNote = await (await import("./easy-pace-guard")).easyPaceGuardNote({
        userId: coachingUserId,
        workoutType: req.body.workoutType ?? req.body.workout_type,
        activityType: req.body.activityType ?? req.body.activity_type,
        pace: req.body.splitPace || req.body.currentPace,
        ...(req.body.splitPace ? {} : { confirmPace: req.body.averagePace ?? null }),
      });
      applyNameUse(req.body);
      const message = await aiService.generatePaceUpdate({ ...req.body, runnerProfile });
      // Generation failed or came back empty (ai-service no longer returns canned fallback
      // lines — a recited "Keep it up!" is worse than a moment of silence). Return the same
      // skip shape the cooldown path uses, which both clients already treat as "nothing to
      // say". Placed BEFORE recordFired() so a failed generation doesn't burn the cooldown.
      if (!message || !message.trim()) {
        console.warn(`[coaching] ${req.path} produced no message — skipping (no fallback line)`);
        return res.json({ skipped: true, reason: 'generation_failed' });
      }
      
      // Generate TTS audio - use BASE tone for voice consistency (same voice throughout run)
      let base64Audio: string | null = null;
      try {
        const voice = mapCoachVoice(coachGender, coachAccent, baseTone);
        const ttsInstructions = await getCoachTTSInstructions(coachAccent, baseTone, coachGender, req.body.coachName);
        const audioBuffer = await aiService.generateTTS(message, voice, ttsInstructions, coachAccent, coachGender, baseTone);
        base64Audio = audioBuffer.toString('base64');
      } catch (ttsError) {
        console.warn("Pace update TTS failed, returning text only:", ttsError);
      }

      noteNameUse(req.body, message);
      recordFired(coachingUserId, cooldown.isMilestone);
      res.json({
        message,
        nextPace: req.body.currentPace, // Fallback
        audio: base64Audio,
        format: base64Audio ? 'mp3' : null
      });
    } catch (error: any) {
      console.error("Pace update coaching error:", error);
      res.status(500).json({ error: "Failed to get pace update" });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Target Reached — one-time congratulatory message fired the moment a standalone
  // run/walk crosses its target distance or target time (e.g. "You crushed that 5K!").
  // generateCompletionSummary()/isRunCompleted() in ai-service.ts already existed for this
  // purpose but were previously wired only into the legacy /api/ai/* route family, which no
  // current client calls — this is the first time it's exposed on the live /api/coaching/*
  // surface that RunTrackingService.kt actually uses. The client fires this exactly once,
  // at the moment it detects the crossing, so no isRunCompleted() re-check is done here.
  // ─────────────────────────────────────────────────────────────────────────
  app.post("/api/coaching/target-reached", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      const coachingUserId = req.body.userId ?? req.body.user_id ?? null;

      // Resolve voice settings from DB — overrides stale client values
      const { coachGender, coachAccent, coachTone, coachName } = await resolveVoiceSettings(req.body);
      req.body.coachGender = coachGender;
      req.body.coachAccent = coachAccent;
      req.body.coachTone = coachTone;
      req.body.coachName = coachName;

      // Accept snake_case aliases for iOS clients — see iOS_API_CASING_CONTRACT_BRIEF.md.
      const targetReachedAliases: Record<string, string> = {
        currentPace: 'current_pace',
        targetDistance: 'target_distance',
        targetTime: 'target_time',
        elapsedTime: 'elapsed_time',
        activityType: 'activity_type',
        runnerName: 'runner_name',
        workoutType: 'workout_type',
      };
      for (const [camel, snake] of Object.entries(targetReachedAliases)) {
        if (req.body[camel] === undefined && req.body[snake] !== undefined) {
          req.body[camel] = req.body[snake];
        }
      }

      const aiService = await import("./ai-service");
      const message = await aiService.generateCompletionSummary(req.body);

      let base64Audio: string | null = null;
      try {
        const voice = mapCoachVoice(coachGender, coachAccent, coachTone);
        const ttsInstructions = await getCoachTTSInstructions(coachAccent, coachTone, coachGender, coachName);
        const audioBuffer = await aiService.generateTTS(message, voice, ttsInstructions, coachAccent, coachGender, coachTone);
        base64Audio = audioBuffer.toString('base64');
      } catch (ttsError) {
        console.warn("Target-reached TTS failed, returning text only:", ttsError);
      }

      recordFired(coachingUserId, true);
      res.json({
        message,
        audio: base64Audio,
        format: base64Audio ? 'mp3' : null
      });
    } catch (error: any) {
      console.error("Target reached coaching error:", error);
      res.status(500).json({ error: "Failed to get target-reached coaching" });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Session Trigger Live Message — real-time AI coaching when a plan trigger fires
  // Called from Android when a coaching plan session trigger condition becomes true.
  // Unlike the pre-run plan (templates), this generates a bespoke message from live data.
  // ─────────────────────────────────────────────────────────────────────────
  app.post("/api/coaching/session-trigger-live", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      const coachingUserId = req.body.userId ?? req.body.user_id ?? null;

      // Lightweight rate limit — max 1 live trigger message per 60 seconds per user
      const cooldown = await checkCooldown('session-trigger-live', req.body, coachingUserId);
      if (!cooldown.allowed) return res.json(buildSkipResponse(cooldown));

      // Coach voice, watch running dynamics and runner profile are independent lookups:
      // run them together so the AI can start sooner (the phone waits only 7 s for a cue).
      const [voiceSettings, , runnerProfile, aiService] = await Promise.all([
        resolveVoiceSettings(req.body),
        enrichReqBodyWithWatchDynamics(req.body),
        getCoachingProfile(req.body),
        import("./ai-service"),
      ]);
      const { coachGender, coachAccent, coachTone: dbCoachTone, coachName: dbCoachName } = voiceSettings;
      req.body.coachGender = coachGender;
      req.body.coachAccent = coachAccent;
      req.body.coachTone   = dbCoachTone;
      req.body.coachName   = dbCoachName;
      markCue(res, "ready");

      applyNameUse(req.body);
      const message = await aiService.generateSessionTriggerMessage({
        ...req.body,
        runnerProfile,
      });
      markCue(res, "text");

      // Generate TTS audio
      let base64Audio: string | null = null;
      try {
        const voice = mapCoachVoice(coachGender, coachAccent, dbCoachTone);
        const ttsInstructions = await getCoachTTSInstructions(coachAccent, dbCoachTone, coachGender, dbCoachName);
        const audioBuffer = await aiService.generateTTS(message, voice, ttsInstructions, coachAccent, coachGender, dbCoachTone);
        base64Audio = audioBuffer.toString('base64');
      } catch (ttsError) {
        console.warn("Session trigger TTS failed, returning text only:", ttsError);
      }
      markCue(res, "voice");

      noteNameUse(req.body, message);
      recordFired(coachingUserId, cooldown.isMilestone);
      res.json({
        message,
        audio: base64Audio,
        format: base64Audio ? 'mp3' : null,
      });
    } catch (error: any) {
      console.error("Session trigger live coaching error:", error);
      res.status(500).json({ error: "Failed to generate session trigger message" });
    }
  });

  // Struggle Coaching with TTS
  app.post("/api/coaching/struggle-coaching", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      normalizeCoachingRequestBody(req.body);
      // Accept snake_case aliases for iOS clients — this route had no alias handling at all
      // until iOS started calling it directly with a dedicated request struct.
      const struggleSnakeCaseAliases: Record<string, string> = {
        currentPace: 'current_pace',
        baselinePace: 'baseline_pace',
        paceDropPercent: 'pace_drop_percent',
        targetPace: 'target_pace',
        totalElevationGain: 'total_elevation_gain',
        currentGrade: 'current_grade',
        cadence: 'cadence_spm',
        activityType: 'activity_type',
        runnerName: 'user_name',
        runnerAge: 'user_age',
        fitnessLevel: 'user_fitness_level',
        targetHeartRateZone: 'target_heart_rate_zone',
      };
      for (const [camel, snake] of Object.entries(struggleSnakeCaseAliases)) {
        if (req.body[camel] === undefined && req.body[snake] !== undefined) {
          req.body[camel] = req.body[snake];
        }
      }

      // A pace drop because the runner is walking isn't a struggle — see assessWalkingInRun().
      if (await isWalkingInRun(req.body)) return res.json({ skipped: true, reason: 'walking' });

      const coachingUserId = req.body.userId ?? req.body.user_id ?? null;
      const cooldown = await checkCooldown('struggle-coaching', req.body, coachingUserId);
      if (!cooldown.allowed) return res.json(buildSkipResponse(cooldown));

      // Resolve voice settings from DB — overrides stale Android values
      const { coachGender, coachAccent, coachTone: dbCoachTone, coachName: dbCoachName } = await resolveVoiceSettings(req.body);
      req.body.coachGender = coachGender;
      req.body.coachAccent = coachAccent;
      req.body.coachTone   = dbCoachTone;   // DB-authoritative tone (base; may be overridden by getPhaseTone below)
      req.body.coachName   = dbCoachName;   // DB-authoritative coach name
      const baseTone = req.body.coachTone;
      // Use effectiveTone for AI personality only; voice selection stays on baseTone
      const effectiveTone = getPhaseTone(
        baseTone,
        req.body.distance,
        req.body.targetDistance,
        req.body.phase
      );
      req.body.coachTone = effectiveTone;

      await enrichReqBodyWithWatchDynamics(req.body);

      const aiService = await import("./ai-service");
      const runnerProfile = await getCoachingProfile(req.body);
      applyNameUse(req.body);
      const message = await aiService.generateStruggleCoaching({ ...req.body, runnerProfile });
      // Generation failed or came back empty (ai-service no longer returns canned fallback
      // lines — a recited "Keep it up!" is worse than a moment of silence). Return the same
      // skip shape the cooldown path uses, which both clients already treat as "nothing to
      // say". Placed BEFORE recordFired() so a failed generation doesn't burn the cooldown.
      if (!message || !message.trim()) {
        console.warn(`[coaching] ${req.path} produced no message — skipping (no fallback line)`);
        return res.json({ skipped: true, reason: 'generation_failed' });
      }
      
      // Generate TTS audio - use BASE tone for voice consistency (same voice throughout run)
      let base64Audio: string | null = null;
      try {
        const voice = mapCoachVoice(coachGender, coachAccent, baseTone);
        const ttsInstructions = await getCoachTTSInstructions(coachAccent, baseTone, coachGender, req.body.coachName);
        const audioBuffer = await aiService.generateTTS(message, voice, ttsInstructions, coachAccent, coachGender, baseTone);
        base64Audio = audioBuffer.toString('base64');
      } catch (ttsError) {
        console.warn("Struggle coaching TTS failed, returning text only:", ttsError);
      }

      noteNameUse(req.body, message);
      recordFired(coachingUserId, cooldown.isMilestone);
      res.json({ 
        message,
        audio: base64Audio,
        format: base64Audio ? 'mp3' : null
      });
    } catch (error: any) {
      console.error("Struggle coaching error:", error);
      res.status(500).json({ error: "Failed to get struggle coaching" });
    }
  });

  // Cadence/Stride Coaching with TTS - analyzes overstriding/understriding
  app.post("/api/coaching/cadence-coaching", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      // Walking cadence is not a running cadence to fix — see assessWalkingInRun().
      if (await isWalkingInRun(req.body)) return res.json({ skipped: true, reason: 'walking' });

      const coachingUserId = req.body.userId ?? req.body.user_id ?? null;
      const cooldown = await checkCooldown('cadence-coaching', req.body, coachingUserId);
      if (!cooldown.allowed) return res.json(buildSkipResponse(cooldown));

      // Resolve voice settings from DB — overrides stale Android values
      const { coachGender, coachAccent, coachTone: dbCoachTone, coachName: dbCoachName } = await resolveVoiceSettings(req.body);
      req.body.coachGender = coachGender;
      req.body.coachAccent = coachAccent;
      req.body.coachTone   = dbCoachTone;   // DB-authoritative tone (base; may be overridden by getPhaseTone below)
      req.body.coachName   = dbCoachName;   // DB-authoritative coach name
      const aiService = await import("./ai-service");
      const runnerProfile = await getCoachingProfile(req.body);
      applyNameUse(req.body);
      const message = await aiService.generateCadenceCoaching({ ...req.body, runnerProfile });
      // Generation failed or came back empty (ai-service no longer returns canned fallback
      // lines — a recited "Keep it up!" is worse than a moment of silence). Return the same
      // skip shape the cooldown path uses, which both clients already treat as "nothing to
      // say". Placed BEFORE recordFired() so a failed generation doesn't burn the cooldown.
      if (!message || !message.trim()) {
        console.warn(`[coaching] ${req.path} produced no message — skipping (no fallback line)`);
        return res.json({ skipped: true, reason: 'generation_failed' });
      }
      
      // Generate TTS audio with user's voice settings (resilient - falls back to text-only)
      let base64Audio: string | null = null;
      try {
        const { coachTone } = req.body;
        const voice = mapCoachVoice(coachGender, coachAccent, coachTone);
        const ttsInstructions = await getCoachTTSInstructions(coachAccent, coachTone, coachGender, req.body.coachName);
        const audioBuffer = await aiService.generateTTS(message, voice, ttsInstructions, coachAccent, coachGender, coachTone);
        base64Audio = audioBuffer.toString('base64');
      } catch (ttsError) {
        console.warn("Cadence coaching TTS failed, returning text only:", ttsError);
      }

      noteNameUse(req.body, message);
      recordFired(coachingUserId, cooldown.isMilestone);
      res.json({ 
        message,
        audio: base64Audio,
        format: 'mp3'
      });
    } catch (error: any) {
      console.error("Cadence coaching error:", error);
      res.status(500).json({ error: "Failed to get cadence coaching" });
    }
  });

  // Elevation Coaching with TTS
  app.post("/api/coaching/elevation-coaching", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      const coachingUserId = req.body.userId ?? req.body.user_id ?? null;
      const cooldown = await checkCooldown('elevation-coaching', req.body, coachingUserId);
      if (!cooldown.allowed) return res.json(buildSkipResponse(cooldown));

      // Resolve voice settings from DB — overrides stale Android values
      const { coachGender, coachAccent, coachTone: dbCoachTone, coachName: dbCoachName } = await resolveVoiceSettings(req.body);
      req.body.coachGender = coachGender;
      req.body.coachAccent = coachAccent;
      req.body.coachTone   = dbCoachTone;   // DB-authoritative tone (base; may be overridden by getPhaseTone below)
      req.body.coachName   = dbCoachName;   // DB-authoritative coach name
      const aiService = await import("./ai-service");
      const runnerProfile = await getCoachingProfile(req.body);
      applyNameUse(req.body);
      const message = await aiService.getElevationCoaching({ ...req.body, runnerProfile });
      // Generation failed or came back empty (ai-service no longer returns canned fallback
      // lines — a recited "Keep it up!" is worse than a moment of silence). Return the same
      // skip shape the cooldown path uses, which both clients already treat as "nothing to
      // say". Placed BEFORE recordFired() so a failed generation doesn't burn the cooldown.
      if (!message || !message.trim()) {
        console.warn(`[coaching] ${req.path} produced no message — skipping (no fallback line)`);
        return res.json({ skipped: true, reason: 'generation_failed' });
      }
      
      // Generate TTS audio with user's voice settings
      let base64Audio: string | null = null;
      try {
        const { coachTone } = req.body;
        const voice = mapCoachVoice(coachGender, coachAccent, coachTone);
        const ttsInstructions = await getCoachTTSInstructions(coachAccent, coachTone, coachGender, req.body.coachName);
        const audioBuffer = await aiService.generateTTS(message, voice, ttsInstructions, coachAccent, coachGender, coachTone);
        base64Audio = audioBuffer.toString('base64');
      } catch (ttsError) {
        console.warn("Elevation coaching TTS failed, returning text only:", ttsError);
      }

      noteNameUse(req.body, message);
      recordFired(coachingUserId, cooldown.isMilestone);
      res.json({ 
        message,
        audio: base64Audio,
        format: 'mp3'
      });
    } catch (error: any) {
      console.error("Elevation coaching error:", error);
      res.status(500).json({ error: "Failed to get elevation coaching" });
    }
  });

  // Elite Coaching with TTS — technique, milestones, positive reinforcement, target ETA, pace trends, elevation insights
  app.post("/api/coaching/elite-coaching", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      normalizeCoachingRequestBody(req.body);
      const coachingUserId = req.body.userId ?? req.body.user_id ?? null;
      const cooldown = await checkCooldown('elite-coaching', req.body, coachingUserId);
      if (!cooldown.allowed) return res.json(buildSkipResponse(cooldown));

      // Resolve voice settings from DB — overrides stale Android values
      const { coachGender, coachAccent, coachTone: dbCoachTone, coachName: dbCoachName } = await resolveVoiceSettings(req.body);
      req.body.coachGender = coachGender;
      req.body.coachAccent = coachAccent;
      req.body.coachTone   = dbCoachTone;   // DB-authoritative tone (base; may be overridden by getPhaseTone below)
      req.body.coachName   = dbCoachName;   // DB-authoritative coach name

      // Accept snake_case aliases for iOS clients — see iOS_API_CASING_CONTRACT_BRIEF.md,
      // which already flagged this route as "same unguarded pattern, not yet observed to
      // crash" for currentPace/targetPace. Fill the camelCase field only when missing.
      const eliteSnakeCaseAliases: Record<string, string> = {
        coachingType: 'coaching_type',
        currentPace: 'current_pace',
        averagePace: 'average_pace_so_far',
        targetPace: 'target_pace',
        cadence: 'cadence_spm',
        activityType: 'activity_type',
        milestonePercent: 'milestone_percent',
        paceTrendDirection: 'pace_trend_direction',
        paceTrendDeltaPerKm: 'pace_trend_delta_per_km',
        consecutiveConsistentSplits: 'consecutive_consistent_splits',
        isNegativeSplitting: 'is_negative_splitting',
        fastestSplitKm: 'fastest_split_km',
        fastestSplitPace: 'fastest_split_pace',
        targetTimeCategory: 'target_time_category',
        // technique_form category-selection context (iOS technique-category port)
        techniqueCategory: 'technique_category',
        techniqueHint: 'technique_hint',
        runPhase: 'run_phase',
        isOnHill: 'is_on_hill',
        isUphill: 'is_uphill',
        fatigueLevel: 'fatigue_level',
        recentTechniqueCategories: 'used_technique_categories',
        // iOS sends its split history as km_splits — needed by the elite status block's
        // splits list and the settled-target-pace rule.
        kmSplits: 'km_splits',
        elevationRangeM: 'elevation_range_m',
        workoutType: 'workout_type',
      };
      for (const [camel, snake] of Object.entries(eliteSnakeCaseAliases)) {
        if (req.body[camel] === undefined && req.body[snake] !== undefined) {
          req.body[camel] = req.body[snake];
        }
      }

      // Runner profile, watch running dynamics (GCT / vertical oscillation / stride / power /
      // respiration: elite/technique coaching is the one trigger explicitly about form) and the
      // easy-at-tempo check are independent lookups: run them together so the AI starts sooner.
      const easyPaceGuard = await import("./easy-pace-guard");
      const [aiService, runnerProfile, , easyPaceNote] = await Promise.all([
        import("./ai-service"),
        getCoachingProfile(req.body),
        enrichReqBodyWithWatchDynamics(req.body),
        easyPaceGuard.easyPaceGuardNote({
          userId: coachingUserId,
          workoutType: req.body.workoutType ?? req.body.workout_type,
          activityType: req.body.activityType ?? req.body.activity_type,
          // Current pace, confirmed by the average so far being quicker than easy too.
          pace: req.body.currentPace,
          confirmPace: req.body.averagePace ?? null,
        }),
      ]);
      req.body.easyPaceNote = easyPaceNote;
      markCue(res, "ready");
      applyNameUse(req.body);
      const message = await aiService.generateEliteCoaching({ ...req.body, runnerProfile });
      markCue(res, "text");

      // Skip TTS if AI returned empty (e.g. no terrain coaching for route-less runs)
      if (!message || !message.trim()) {
        console.warn(`[coaching] ${req.path} produced no message — skipping (no fallback line)`);
        return res.json({ skipped: true, reason: 'generation_failed', message: "", audio: null, format: "mp3" });
      }

      // Generate TTS audio with user's voice settings
      let base64Audio: string | null = null;
      try {
        const { coachTone } = req.body;
        const voice = mapCoachVoice(coachGender, coachAccent, coachTone);
        const ttsInstructions = await getCoachTTSInstructions(coachAccent, coachTone, coachGender, req.body.coachName);
        const audioBuffer = await aiService.generateTTS(message, voice, ttsInstructions, coachAccent, coachGender, coachTone);
        base64Audio = audioBuffer.toString('base64');
      } catch (ttsError) {
        console.warn("Elite coaching TTS failed, returning text only:", ttsError);
      }
      markCue(res, "voice");

      noteNameUse(req.body, message);
      recordFired(coachingUserId, cooldown.isMilestone);
      res.json({
        message,
        audio: base64Audio,
        format: 'mp3'
      });
    } catch (error: any) {
      console.error("Elite coaching error:", error);
      res.status(500).json({ error: "Failed to get elite coaching" });
    }
  });

  // Phase Coaching with TTS
  app.post("/api/coaching/phase-coaching", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      normalizeCoachingRequestBody(req.body);
      // Accept snake_case aliases for iOS clients — this route had no alias handling at all
      // until iOS started calling it directly with a dedicated request struct. triggerType is
      // the critical one: without it every branch in generatePhaseCoaching() keyed off
      // triggerType (500m_checkin, pace_coaching, pace_abandon, phase_change, navigation_turn)
      // silently falls through to the generic default path.
      const phaseSnakeCaseAliases: Record<string, string> = {
        triggerType: 'trigger_type',
        currentPace: 'current_pace',
        targetPace: 'target_pace',
        totalElevationGain: 'total_elevation_gain',
        currentGrade: 'current_grade',
        cadence: 'cadence_spm',
        activityType: 'activity_type',
        runnerName: 'user_name',
        runnerAge: 'user_age',
        runnerWeight: 'user_weight',
        runnerHeight: 'user_height',
        fitnessLevel: 'user_fitness_level',
        navigationInstruction: 'navigation_instruction',
        navigationDistance: 'navigation_distance',
        hasRoute: 'has_route',
        // pace_coaching/pace_abandon zone-engine context (iOS pace-zone engine port)
        consecutiveBehindCues: 'consecutive_behind_cues',
        paceDeviationPercent: 'pace_deviation_percent',
        rollingPaceDeviationPercent: 'rolling_pace_deviation_percent',
        projectedFinishSeconds: 'projected_finish_seconds',
        currentAvgPaceSecondsPerKm: 'current_avg_pace_seconds_per_km',
        rollingPaceSecondsPerKm: 'rolling_pace_seconds_per_km',
        progressPercent: 'progress_percent',
      };
      for (const [camel, snake] of Object.entries(phaseSnakeCaseAliases)) {
        if (req.body[camel] === undefined && req.body[snake] !== undefined) {
          req.body[camel] = req.body[snake];
        }
      }

      const coachingUserId = req.body.userId ?? req.body.user_id ?? null;
      const cooldown = await checkCooldown('phase-coaching', req.body, coachingUserId);
      if (!cooldown.allowed) return res.json(buildSkipResponse(cooldown));

      // Resolve voice settings from DB — overrides stale Android values (fixes wrong accent/voice)
      const { coachGender, coachAccent, coachTone: dbCoachTone, coachName: dbCoachName } = await resolveVoiceSettings(req.body);
      req.body.coachGender = coachGender;
      req.body.coachAccent = coachAccent;
      req.body.coachTone   = dbCoachTone;   // DB-authoritative tone (base; may be overridden by getPhaseTone below)
      req.body.coachName   = dbCoachName;   // DB-authoritative coach name
      const baseTone = req.body.coachTone;
      // Use effectiveTone for AI personality only; voice selection stays on baseTone for consistency
      const effectiveTone = getPhaseTone(
        baseTone,
        req.body.distance,
        req.body.targetDistance,
        req.body.phase
      );
      req.body.coachTone = effectiveTone;

      await enrichReqBodyWithWatchDynamics(req.body);
      await backfillRunnerBiometrics(req.body);

      const aiService = await import("./ai-service");
      const runnerProfile = await getCoachingProfile(req.body);
      applyNameUse(req.body);
      const message = await aiService.generatePhaseCoaching({ ...req.body, runnerProfile });
      // Generation failed or came back empty (ai-service no longer returns canned fallback
      // lines — a recited "Keep it up!" is worse than a moment of silence). Return the same
      // skip shape the cooldown path uses, which both clients already treat as "nothing to
      // say". Placed BEFORE recordFired() so a failed generation doesn't burn the cooldown.
      if (!message || !message.trim()) {
        console.warn(`[coaching] ${req.path} produced no message — skipping (no fallback line)`);
        return res.json({ skipped: true, reason: 'generation_failed' });
      }
      
      // Generate TTS audio - use BASE tone for voice consistency (same voice throughout run)
      let base64Audio: string | null = null;
      try {
        const voice = mapCoachVoice(coachGender, coachAccent, baseTone);
        const phaseTTSInstructions = await getCoachTTSInstructions(coachAccent, baseTone, coachGender, req.body.coachName);
        const audioBuffer = await aiService.generateTTS(message, voice, phaseTTSInstructions, coachAccent, coachGender, baseTone);
        base64Audio = audioBuffer.toString('base64');
      } catch (ttsError) {
        console.warn("Phase coaching TTS failed, returning text only:", ttsError);
      }

      noteNameUse(req.body, message);
      recordFired(coachingUserId, cooldown.isMilestone);
      res.json({ 
        message,
        nextPhase: null,
        audio: base64Audio,
        format: base64Audio ? 'mp3' : null
      });
    } catch (error: any) {
      console.error("Phase coaching error:", error);
      res.status(500).json({ error: "Failed to get phase coaching" });
    }
  });

  // Interval-specific coaching (work and recovery phases)
  // Note: interval-coaching is always treated as a milestone — every interval transition matters.
  app.post("/api/coaching/interval-coaching", requireEntitledUser, requireCoachingQuota, async (req: Request, res: Response) => {
    try {
      const coachingUserId = req.body.userId ?? req.body.user_id ?? null;
      // interval-coaching is milestone by design — checkCooldown returns allowed:true immediately
      const cooldown = await checkCooldown('interval-coaching', req.body, coachingUserId);

      // Resolve voice settings from DB — overrides stale Android values
      const { coachGender, coachAccent, coachTone: dbCoachTone, coachName: dbCoachName } = await resolveVoiceSettings(req.body);
      req.body.coachGender = coachGender;
      req.body.coachAccent = coachAccent;
      req.body.coachTone   = dbCoachTone;   // DB-authoritative tone (base; may be overridden by getPhaseTone below)
      req.body.coachName   = dbCoachName;   // DB-authoritative coach name
      const baseTone = req.body.coachTone;
      
      const aiService = await import("./ai-service");
      const runnerProfile = await getCoachingProfile(req.body);
      applyNameUse(req.body);
      const message = await aiService.generateIntervalCoaching({ ...req.body, runnerProfile });
      // Generation failed or came back empty (ai-service no longer returns canned fallback
      // lines — a recited "Keep it up!" is worse than a moment of silence). Return the same
      // skip shape the cooldown path uses, which both clients already treat as "nothing to
      // say". Placed BEFORE recordFired() so a failed generation doesn't burn the cooldown.
      if (!message || !message.trim()) {
        console.warn(`[coaching] ${req.path} produced no message — skipping (no fallback line)`);
        return res.json({ skipped: true, reason: 'generation_failed' });
      }
      
      // Generate TTS audio
      let base64Audio: string | null = null;
      try {
        const voice = mapCoachVoice(coachGender, coachAccent, baseTone);
        const intervalTTSInstructions = await getCoachTTSInstructions(coachAccent, baseTone, coachGender, req.body.coachName);
        const audioBuffer = await aiService.generateTTS(message, voice, intervalTTSInstructions, coachAccent, coachGender, baseTone);
        base64Audio = audioBuffer.toString('base64');
      } catch (ttsError) {
        console.warn("Interval coaching TTS failed, returning text only:", ttsError);
      }

      noteNameUse(req.body, message);
      recordFired(coachingUserId, cooldown.isMilestone);
      res.json({
        message,
        audio: base64Audio,
        format: base64Audio ? 'mp3' : null
      });
    } catch (error: any) {
      console.error("Interval coaching error:", error);
      res.status(500).json({ error: "Failed to get interval coaching" });
    }
  });

  // Wellness-aware coaching response during run (Talk to Coach) - Updated with TTS
  app.post("/api/coaching/talk-to-coach", authMiddleware, requireCoachingQuota, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { message, context } = req.body;
      
      // Get user's coach settings
      const user = await storage.getUser(req.user!.userId);
      const coachName = user?.coachName || 'Coach';
      const baseTone = user?.coachTone || 'encouraging';
      
      // Get today's wellness data if not provided in context
      if (!context.wellness) {
        const today = new Date().toISOString().split('T')[0];
        const todayWellness = await db.query.garminWellnessMetrics.findFirst({
          where: (m, { and, eq }) => and(
            eq(m.userId, req.user!.userId),
            eq(m.date, today)
          ),
        });
        
        if (todayWellness) {
          context.wellness = {
            bodyBattery: todayWellness.bodyBatteryCurrent,
            sleepQuality: todayWellness.sleepQuality,
            stressQualifier: todayWellness.stressQualifier,
            hrvStatus: todayWellness.hrvStatus,
            readinessScore: todayWellness.readinessScore,
          };
        }
      }
      
      // If no target pace provided in context, try to infer from training plan or race goal
      if (!context.targetPace && (context.distance !== undefined && context.totalDistance !== undefined)) {
        try {
          // Look for active training plan with session pace
          const activePlan = await db.query.trainingPlans.findFirst({
            where: (p, { eq, and }) => and(
              eq(p.userId, req.user!.userId),
              eq(p.isActive, true)
            ),
          });
          
          if (activePlan && activePlan.mainEffortPaceMin && activePlan.mainEffortPaceMax) {
            // Use average of pace range
            const avgSeconds = (activePlan.mainEffortPaceMin + activePlan.mainEffortPaceMax) / 2;
            const minPart = Math.floor(avgSeconds / 60);
            const secPart = Math.round(avgSeconds % 60);
            context.targetPace = `${minPart}:${secPart.toString().padStart(2, '0')}`;
          } else if (user?.raceGoalPace) {
            // Fallback to race goal pace if available
            context.targetPace = user.raceGoalPace;
          }
        } catch (paceError) {
          // Silently fail — proceed without target pace
          console.debug("Could not determine target pace:", paceError);
        }
      }
      
      const effectiveTone = getPhaseTone(
        baseTone,
        context.distance,
        context.totalDistance,
        context.phase
      );

      // Add coach settings to context - effectiveTone drives AI personality
      context.coachTone = effectiveTone;
      context.coachName = coachName;
      context.coachAccent = user?.coachAccent || req.body.coachAccent || undefined;
      
      const aiService = await import("./ai-service");
      const response = await aiService.getWellnessAwareCoachingResponse(message, context);
      
      // Generate TTS audio - use BASE tone for voice consistency (same voice throughout run)
      let base64Audio: string | null = null;
      try {
        const coachGender = user?.coachGender || 'female';
        const coachAccent = user?.coachAccent || 'british';
        const voice = mapCoachVoice(coachGender, coachAccent, baseTone);
        const eliteTTSInstructions = await getCoachTTSInstructions(coachAccent, baseTone, coachGender, user?.coachName);
        const audioBuffer = await aiService.generateTTS(response, voice, eliteTTSInstructions, coachAccent, coachGender, baseTone);
        base64Audio = audioBuffer.toString('base64');
      } catch (ttsError) {
        console.warn("Talk to coach TTS failed, returning text only:", ttsError);
      }
      
      res.json({ 
        message: response,
        audio: base64Audio,
        format: base64Audio ? 'mp3' : null
      });
    } catch (error: any) {
      console.error("Talk to coach error:", error);
      res.status(500).json({ error: "Failed to get coaching response" });
    }
  });

  // Heart rate zone coaching
  app.post("/api/coaching/hr-coaching", authMiddleware, requireCoachingQuota, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const coachingUserId = req.user?.userId ?? req.body.userId ?? req.body.user_id ?? null;
      const cooldown = await checkCooldown('hr-coaching', req.body, coachingUserId);
      if (!cooldown.allowed) return res.json(buildSkipResponse(cooldown));

      const { currentHR, avgHR, maxHR, targetZone, elapsedMinutes, activityType } = req.body;

      // Get user's coach settings
      const user = await storage.getUser(req.user!.userId);
      const coachName = user?.coachName || 'Coach';
      const baseTone = user?.coachTone || 'encouraging';

      // Get today's wellness for context
      const today = new Date().toISOString().split('T')[0];
      let wellness: any = undefined;
      
      const todayWellness = await db.query.garminWellnessMetrics.findFirst({
        where: (m, { and, eq }) => and(
          eq(m.userId, req.user!.userId),
          eq(m.date, today)
        ),
      });
      
      if (todayWellness) {
        wellness = {
          bodyBattery: todayWellness.bodyBatteryCurrent,
          sleepQuality: todayWellness.sleepQuality,
          hrvStatus: todayWellness.hrvStatus,
        };
      }
      
      const effectiveTone = getPhaseTone(
        baseTone,
        req.body.distance,
        req.body.targetDistance,
        req.body.phase
      );

      await enrichReqBodyWithWatchDynamics(req.body);

      const aiService = await import("./ai-service");
      // Prefer age sent from the device (req.body.runnerAge), fall back to profile
      const runnerAge = req.body.runnerAge ?? (user as any)?.age ?? undefined;
      applyNameUse(req.body);
      const response = await aiService.generateHeartRateCoaching({
        nameUseRule: req.body.nameUseRule,
        currentHR,
        avgHR,
        maxHR: maxHR || 190,
        targetZone,
        elapsedMinutes: elapsedMinutes || 0,
        // Pace context — lets the HR coach distinguish "ahead of target, could settle" from
        // "behind target, absolutely do not tell them to slow down" (see ai-service).
        currentPace: req.body.currentPace,
        avgPace: req.body.avgPace,
        targetPace: req.body.targetPace,
        paceVsTargetPercent: typeof req.body.paceVsTargetPercent === 'number' ? req.body.paceVsTargetPercent : undefined,
        // Session memory / physiological response / terrain — the client has sent these for
        // a long time but they were never forwarded here, so the HR coach couldn't see its own
        // last three messages (hence the same "save some energy" line five times in one run).
        topicsDiscussed: req.body.topicsDiscussed,
        topicsNotCovered: req.body.topicsNotCovered,
        sessionCueCount: req.body.sessionCueCount,
        lastCueTriggerType: req.body.lastCueTriggerType,
        minutesSinceLastCue: req.body.minutesSinceLastCue,
        recentCoachingMessages: req.body.recentCoachingMessages,
        hrConfidence: req.body.hrConfidence,
        gpsConfidence: req.body.gpsConfidence,
        lastCueHrDelta: req.body.lastCueHrDelta,
        lastCuePaceDelta: req.body.lastCuePaceDelta,
        athleteRespondedToLastCue: req.body.athleteRespondedToLastCue,
        terrain_context: req.body.terrain_context ?? req.body.terrainContext,
        // Live context for the settled-target-pace rule, wind and course shape (2026-09-20).
        // Android sends distance/targetDistance in km and targetTime in seconds.
        kmSplits: Array.isArray(req.body.kmSplits) ? req.body.kmSplits : undefined,
        distanceKm: typeof req.body.distance === 'number' ? req.body.distance : undefined,
        targetDistanceKm: typeof req.body.targetDistance === 'number' ? req.body.targetDistance : undefined,
        targetTimeSec: typeof req.body.targetTime === 'number' ? req.body.targetTime : undefined,
        wind: req.body.wind ?? undefined,
        elevationRangeM: typeof req.body.elevationRangeM === 'number' ? req.body.elevationRangeM : undefined,
        coachName,
        coachTone: effectiveTone,
        coachAccent: user?.coachAccent || 'british',
        coachGender: user?.coachGender,
        wellness,
        runnerAge,
        fitnessLevel: req.body.fitnessLevel ?? (user as any)?.fitnessLevel ?? undefined,
        runnerName: firstNameOf(req.body.runnerName ?? user?.name),
        runnerProfile: (await getRunnerProfile(req.user!.userId).catch(() => null))?.profile ?? null,
        activityType,
        groundContactTimeMs: req.body.groundContactTimeMs,
        groundContactBalancePercent: req.body.groundContactBalancePercent,
        verticalOscillationMm: req.body.verticalOscillationMm,
        verticalRatioPercent: req.body.verticalRatioPercent,
        strideLengthM: req.body.strideLengthM,
        runningPowerWatts: req.body.runningPowerWatts,
        respirationRateBpm: req.body.respirationRateBpm,
        aerobicTrainingEffect: req.body.aerobicTrainingEffect,
        anaerobicTrainingEffect: req.body.anaerobicTrainingEffect,
      });
      // Generation failed or came back empty (ai-service no longer returns canned fallback
      // lines — a recited "Keep it up!" is worse than a moment of silence). Return the same
      // skip shape the cooldown path uses, which both clients already treat as "nothing to
      // say". Placed BEFORE recordFired() so a failed generation doesn't burn the cooldown.
      if (!response || !response.trim()) {
        console.warn(`[coaching] ${req.path} produced no message — skipping (no fallback line)`);
        return res.json({ skipped: true, reason: 'generation_failed' });
      }

      // Generate TTS audio - use BASE tone for voice consistency (same voice throughout run)
      let base64Audio: string | null = null;
      try {
        const coachGender = user?.coachGender || 'female';
        const coachAccent = user?.coachAccent || 'british';
        const voice = mapCoachVoice(coachGender, coachAccent, baseTone);
        const eliteTTSInstructions = await getCoachTTSInstructions(coachAccent, baseTone, coachGender, user?.coachName);
        const audioBuffer = await aiService.generateTTS(response, voice, eliteTTSInstructions, coachAccent, coachGender, baseTone);
        base64Audio = audioBuffer.toString('base64');
      } catch (ttsError) {
        console.warn("HR coaching TTS failed, returning text only:", ttsError);
      }

      noteNameUse(req.body, response);
      recordFired(coachingUserId, cooldown.isMilestone);
      res.json({ 
        message: response,
        audio: base64Audio,
        format: base64Audio ? 'mp3' : null
      });
    } catch (error: any) {
      console.error("HR coaching error:", error);
      res.status(500).json({ error: "Failed to get HR coaching" });
    }
  });

  // ============================================
  // GARMIN COMPANION APP API ENDPOINTS
  // ============================================
  // These endpoints are for the Android companion app to publish
  // real-time data from Garmin SDK to this backend.
  //
  // NOTE: despite the "garmin" naming (kept for backward compatibility — renaming would be
  // a large, purely-cosmetic migration), these endpoints are brand-agnostic and are shared
  // by both the Garmin Connect IQ watch app and the Wear OS (Samsung Galaxy Watch) companion
  // app. The only brand-specific behavior is the externalSource value and device name below,
  // both keyed off the freeform `deviceModel` string sent at session/start.

  // Classifies a companion session's freeform deviceModel string into a display label and
  // externalSource discriminator. Defaults to Garmin naming when deviceModel is absent —
  // preserves exact existing behavior for pre-existing Garmin sessions/clients.
  /**
   * The device model this run was recorded on, for runs.garmin_device_name.
   *
   * A phone-less run often has no garmin_companion_sessions row at all (its session/start goes
   * over the watch's own HTTP and can simply not land), so this run's own session carries no
   * model. Rather than give up, fall back to the user's other recent sessions — but ONLY when
   * they unanimously report one model, so a user with two watches is never mislabelled with
   * the wrong one.
   */
  async function resolveRunDeviceName(
    userId: string,
    sessionDeviceModel: string | null | undefined,
  ): Promise<string | null> {
    const direct = resolveWatchModel(sessionDeviceModel);
    if (direct) return direct;
    try {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const recent = await db
        .selectDistinct({ deviceModel: garminCompanionSessions.deviceModel })
        .from(garminCompanionSessions)
        .where(and(
          eq(garminCompanionSessions.userId, userId),
          isNotNull(garminCompanionSessions.deviceModel),
          gte(garminCompanionSessions.startedAt, thirtyDaysAgo),
        ))
        .limit(3);
      const models = recent.map(r => resolveWatchModel(r.deviceModel)).filter(Boolean);
      const unique = [...new Set(models)];
      if (unique.length === 1) {
        console.log(`[Companion] Device model for this run inferred from the user's other recent sessions: ${unique[0]}`);
        return unique[0] as string;
      }
    } catch (err: any) {
      console.warn('[Companion] device-model fallback lookup failed (non-fatal):', err?.message);
    }
    return null;
  }
  /**
   * Calories for a watch-recorded run. Deliberately the SAME crude 70 kcal/km the phone uses
   * (RunTrackingService.calculateCalories) rather than something more sophisticated: a
   * watch-only run and a phone-tracked run of the same route must not report different
   * calorie burns. Until now neither watch path computed calories at all, so a phone-less run
   * — the most likely first run a new Garmin user has — saved with the field null and showed
   * nothing at all on the summary.
   */
  function estimateWatchCalories(distanceKm: number | null | undefined): number | null {
    if (typeof distanceKm !== 'number' || !(distanceKm > 0)) return null;
    return Math.round(70 * distanceKm);
  }

  /**
   * Steps from average cadence × duration, mirroring the fallback the phone upload already
   * applies when its own step counter produced nothing. Only used when the watch didn't
   * report a real step count of its own.
   */
  function estimateWatchSteps(cadenceSpm: number | null | undefined, durationSec: number | null | undefined): number | null {
    // 50 spm floor, matching RunTrackingService.MIN_VALID_CADENCE_SPM. Below any real walking
    // cadence (~90 slow walk), so a stationary or aborted session whose average cadence is a
    // handful of drift steps yields null rather than a confidently wrong figure like "27 steps".
    if (typeof cadenceSpm !== 'number' || !(cadenceSpm >= 50)) return null;
    if (typeof durationSec !== 'number' || !(durationSec > 0)) return null;
    return Math.round(cadenceSpm * (durationSec / 60));
  }

  function watchExternalSource(deviceModel: string | null | undefined): string {
    const m = (deviceModel || '').toLowerCase();
    if (m.includes('galaxy') || m.includes('wear os') || m.includes('samsung')) return 'wearos_companion';
    return 'garmin_companion';
  }

  // Companion app authentication - validates user and returns session token
  app.post("/api/garmin-companion/auth", async (req: Request, res: Response) => {
    try {
      const { email, password, deviceId, deviceModel } = req.body;
      
      if (!email || !password) {
        return res.status(400).json({ error: "Email and password required" });
      }
      
      const user = await storage.getUserByEmail(email);
      if (!user) {
        return res.status(401).json({ error: "Invalid credentials" });
      }
      
      // Verify password
      const bcrypt = await import("bcryptjs");
      const isValid = await bcrypt.compare(password, user.password);
      if (!isValid) {
        return res.status(401).json({ error: "Invalid credentials" });
      }
      
      // Generate a companion session token (JWT).
      // Watch tokens are long-lived (1 year) because the watch cannot refresh tokens
      // independently — it only receives new tokens when the user opens the phone app.
      // A 30-day expiry caused IQ error crashes on watch cold-opens after a month of use.
      const jwt = await import("jsonwebtoken");
      const token = jwt.default.sign(
        { userId: user.id, type: "companion", deviceId },
        process.env.SESSION_SECRET || "fallback-secret",
        { expiresIn: "365d" }
      );
      
      console.log(`[Companion] User ${user.email} authenticated from device ${deviceModel || deviceId}`);

      // First genuine watch use → welcome email (no-op after the first time). Before the update
      // below, which would otherwise flip has_garmin_watch_app first.
      await onWatchCompanionSeen(user.id, deviceModel);

      // Mark this user as a Garmin watch app user (for update broadcast targeting)
      const now = new Date();
      const watchAppUpdate: Record<string, any> = {
        hasGarminWatchApp: true,
        garminWatchAppLastSeenAt: now,
      };
      if (!user.hasGarminWatchApp) {
        watchAppUpdate.garminWatchAppFirstSeenAt = now;
      }
      await db.update(users).set(watchAppUpdate).where(eq(users.id, user.id));

      res.json({
        success: true,
        token,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          coachName: user.coachName,
          coachTone: user.coachTone,
        },
      });
    } catch (error: any) {
      console.error("Companion auth error:", error);
      res.status(500).json({ error: "Authentication failed" });
    }
  });
  
  // ── Watch token refresh — called by phone app when watch connects ───────���────
  // The phone calls this (with its own auth JWT) to generate a fresh 365-day
  // companion token, then forwards it to the watch over Bluetooth.  This means
  // every time the user opens the phone app with their watch nearby, the token
  // on the watch is silently renewed — in practice the 1-year expiry is never hit.
  app.post("/api/garmin-companion/refresh-watch-token", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const { deviceId, deviceModel } = req.body;

      const jwt = await import("jsonwebtoken");
      const freshToken = jwt.default.sign(
        { userId, type: "companion", deviceId: deviceId || "phone-issued" },
        process.env.SESSION_SECRET || "fallback-secret",
        { expiresIn: "365d" }
      );

      // Update last-seen timestamp so we know the watch is still in active use
      await db
        .update(users)
        .set({ garminWatchAppLastSeenAt: new Date() })
        .where(eq(users.id, userId));

      console.log(`[Companion] Token refreshed for user ${userId} (device: ${deviceModel || deviceId || "unknown"})`);
      res.json({ token: freshToken, expiresIn: 365 * 24 * 60 * 60 });
    } catch (error: any) {
      console.error("Watch token refresh error:", error);
      res.status(500).json({ error: "Token refresh failed" });
    }
  });

  // ── Garmin ConnectIQ pairing diagnostics — called by the iOS app to report what
  // happened during "Pair Garmin Device" (which SDK callback fired, canOpenURL results,
  // deep-link open results). The ConnectIQ SDK's own device-selection hand-off to Garmin
  // Connect Mobile fails silently on-device with no error surfaced to us, so this is the
  // only visibility we have into where pairing broke down for a given user. Persisted to
  // garmin_pairing_diagnostics (in addition to console.log) so it can be queried/aggregated
  // once this ships to many users instead of relying on grepping ephemeral console logs.
  //
  // Also used internally by the pairing-code flow below (logPairingDiagnostic helper) to
  // log every step of that flow too — including pre-auth watch requests, which carry
  // pairingCode instead of userId since the watch has no user session yet at that point.
  async function logPairingDiagnostic(opts: {
    userId?: string | null;
    pairingCode?: string | null;
    event: string;
    details?: Record<string, any>;
    appVersion?: string | null;
    iosVersion?: string | null;
    deviceModel?: string | null;
    watchModel?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }) {
    console.log(`[Garmin Pairing] user=${opts.userId ?? "-"} code=${opts.pairingCode ?? "-"} event=${opts.event} details=${JSON.stringify(opts.details ?? {})}`);
    try {
      await db.insert(garminPairingDiagnostics).values({
        userId: opts.userId ?? null,
        pairingCode: opts.pairingCode ?? null,
        event: opts.event,
        details: opts.details ?? {},
        appVersion: opts.appVersion ?? null,
        iosVersion: opts.iosVersion ?? null,
        deviceModel: opts.deviceModel ?? null,
        watchModel: opts.watchModel ?? null,
        ipAddress: opts.ipAddress ?? null,
        userAgent: opts.userAgent ?? null,
      });
    } catch (error: any) {
      // Never let diagnostic logging itself break the pairing flow it's observing.
      console.error("Garmin pairing diagnostic persist error:", error);
    }
  }

  app.post("/api/garmin-companion/pairing-diagnostic", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const { event, details, appVersion, iosVersion, deviceModel, watchModel } = req.body;
      await logPairingDiagnostic({
        userId, event, details, appVersion, iosVersion, deviceModel, watchModel,
        ipAddress: req.ip || req.socket.remoteAddress,
        userAgent: req.headers["user-agent"] as string | undefined,
      });
      res.json({ success: true });
    } catch (error: any) {
      console.error("Garmin pairing diagnostic log error:", error);
      res.status(500).json({ error: "Failed to log diagnostic" });
    }
  });

  // ── Garmin pairing-code fallback ──────────────────────────────────────────────
  // Self-configured pairing that does not depend on Garmin's ConnectIQ device-selection
  // UI at all (confirmed unreliable — see pairing-diagnostic above). The watch requests a
  // short-lived numeric code and displays it; the user types it into the already-logged-in
  // iOS app; the backend links the code to that user; the watch picks up its companion
  // token on its next status poll. Every step is logged via logPairingDiagnostic so a
  // stuck pairing attempt is fully traceable server-side without needing device console access.
  const PAIRING_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
  const PAIRING_CODE_MAX_ATTEMPTS = 8; // failed /confirm attempts before a code is invalidated

  function normalizeWatchModel(raw: any): string | null {
    return raw ? String(raw) : null;
  }

  async function generateUniquePairingCode(): Promise<string> {
    const crypto = await import("crypto");
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = String(crypto.randomInt(100000, 1000000)); // 6 digits, 100000-999999
      const [existingActive] = await db
        .select({ id: garminPairingCodes.id })
        .from(garminPairingCodes)
        .where(and(
          eq(garminPairingCodes.code, code),
          eq(garminPairingCodes.status, "pending"),
          gt(garminPairingCodes.expiresAt, new Date())
        ))
        .limit(1);
      if (!existingActive) { return code; }
    }
    // Astronomically unlikely with a 900k code space and single-digit concurrent pairings,
    // but never let this hang — caller treats a thrown error as a 500 with full logging.
    throw new Error("Could not generate a unique pairing code after 5 attempts");
  }

  // Watch requests a code — unauthenticated, the watch has no user session at this point.
  app.post("/api/garmin-companion/pairing/start", async (req: Request, res: Response) => {
    const { deviceId, deviceModel, watchAppVersion } = req.body;
    try {
      if (!deviceId) {
        await logPairingDiagnostic({ event: "pairingCode.start.missingDeviceId", details: { body: req.body } });
        return res.status(400).json({ error: "deviceId is required" });
      }

      // At most one active code per watch — supersede any still-pending code for this device
      // so a watch that requests again (e.g. after backgrounding) doesn't leave stale codes active.
      await db.update(garminPairingCodes)
        .set({ status: "invalidated" })
        .where(and(eq(garminPairingCodes.watchDeviceId, String(deviceId)), eq(garminPairingCodes.status, "pending")));

      const code = await generateUniquePairingCode();
      const expiresAt = new Date(Date.now() + PAIRING_CODE_TTL_MS);
      await db.insert(garminPairingCodes).values({
        code,
        watchDeviceId: String(deviceId),
        watchModel: normalizeWatchModel(deviceModel),
        watchAppVersion: watchAppVersion || null,
        status: "pending",
        expiresAt,
      });

      await logPairingDiagnostic({
        pairingCode: code, event: "pairingCode.start", watchModel: normalizeWatchModel(deviceModel),
        details: { deviceId, watchAppVersion },
        ipAddress: req.ip || req.socket.remoteAddress, userAgent: req.headers["user-agent"] as string | undefined,
      });
      res.json({ code, expiresInSeconds: PAIRING_CODE_TTL_MS / 1000 });
    } catch (error: any) {
      console.error("pairing/start error:", error);
      await logPairingDiagnostic({ event: "pairingCode.start.error", details: { error: error.message, deviceId } });
      res.status(500).json({ error: "Failed to generate pairing code" });
    }
  });

  // Watch polls this until the user has entered the code on the phone.
  app.get("/api/garmin-companion/pairing/status", async (req: Request, res: Response) => {
    const code = String(req.query.code || "");
    try {
      if (!code) {
        return res.status(400).json({ error: "code query param is required" });
      }
      const [row] = await db.select().from(garminPairingCodes).where(eq(garminPairingCodes.code, code)).orderBy(desc(garminPairingCodes.createdAt)).limit(1);

      if (!row) {
        await logPairingDiagnostic({ pairingCode: code, event: "pairingCode.status.notFound" });
        return res.status(404).json({ status: "not_found" });
      }
      if (row.status === "pending" && row.expiresAt.getTime() < Date.now()) {
        await db.update(garminPairingCodes).set({ status: "expired" }).where(eq(garminPairingCodes.id, row.id));
        await logPairingDiagnostic({ pairingCode: code, event: "pairingCode.status.expired" });
        return res.json({ status: "expired" });
      }
      if (row.status === "confirmed") {
        await logPairingDiagnostic({ pairingCode: code, userId: row.userId, event: "pairingCode.status.confirmedDelivered" });
        return res.json({ status: "confirmed", token: row.companionToken });
      }
      if (row.status === "invalidated" || row.status === "expired") {
        return res.json({ status: row.status });
      }
      // status === "pending" and not yet expired — normal poll, logged at debug volume
      // (up to ~150 rows per attempt over the 10-minute TTL) for full step-by-step visibility.
      await logPairingDiagnostic({ pairingCode: code, event: "pairingCode.status.pending" });
      res.json({ status: "pending" });
    } catch (error: any) {
      console.error("pairing/status error:", error);
      await logPairingDiagnostic({ pairingCode: code, event: "pairingCode.status.error", details: { error: error.message } });
      res.status(500).json({ error: "Failed to check pairing status" });
    }
  });

  // Phone confirms the code the user typed in — authenticated as the logged-in Ai Run Coach user.
  app.post("/api/garmin-companion/pairing/confirm", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user!.userId;
    const code = String(req.body.code || "");
    try {
      if (!/^\d{6}$/.test(code)) {
        await logPairingDiagnostic({ userId, pairingCode: code, event: "pairingCode.confirm.malformedCode" });
        return res.status(400).json({ error: "Invalid code format" });
      }

      // Per-IP guess-rate limit (independent of the per-code attemptCount below) — a 6-digit
      // code space is only brute-forceable if an attacker can try many different codes fast,
      // which this blocks regardless of which code they're guessing. Reuses the existing
      // invite-code rate limiter with a constant key so it becomes a plain per-IP limit.
      const { checkRateLimit } = await import("./rate-limit");
      const clientIp = req.ip || req.socket.remoteAddress || "unknown";
      if (checkRateLimit(clientIp, "garmin-pairing-confirm")) {
        await logPairingDiagnostic({ userId, pairingCode: code, event: "pairingCode.confirm.rateLimited", ipAddress: clientIp });
        return res.status(429).json({ error: "Too many attempts — please wait a minute and try again" });
      }

      const [row] = await db.select().from(garminPairingCodes)
        .where(and(eq(garminPairingCodes.code, code), eq(garminPairingCodes.status, "pending")))
        .orderBy(desc(garminPairingCodes.createdAt)).limit(1);

      if (!row) {
        await logPairingDiagnostic({ userId, pairingCode: code, event: "pairingCode.confirm.notFound" });
        return res.status(404).json({ error: "Invalid code" });
      }
      if (row.expiresAt.getTime() < Date.now()) {
        await db.update(garminPairingCodes).set({ status: "expired" }).where(eq(garminPairingCodes.id, row.id));
        await logPairingDiagnostic({ userId, pairingCode: code, event: "pairingCode.confirm.expired" });
        return res.status(410).json({ error: "Code expired — generate a new one on your watch" });
      }
      if ((row.attemptCount ?? 0) >= PAIRING_CODE_MAX_ATTEMPTS) {
        await db.update(garminPairingCodes).set({ status: "invalidated" }).where(eq(garminPairingCodes.id, row.id));
        await logPairingDiagnostic({ userId, pairingCode: code, event: "pairingCode.confirm.tooManyAttempts" });
        return res.status(429).json({ error: "Too many attempts — generate a new code on your watch" });
      }

      const jwt = await import("jsonwebtoken");
      const companionToken = jwt.default.sign(
        { userId, type: "companion", deviceId: row.watchDeviceId },
        process.env.SESSION_SECRET || "fallback-secret",
        { expiresIn: "365d" }
      );

      await db.update(garminPairingCodes)
        .set({ status: "confirmed", userId, companionToken, confirmedAt: new Date() })
        .where(eq(garminPairingCodes.id, row.id));

      // Mirror the legacy /api/garmin-companion/auth bookkeeping so hasGarminWatchApp-based
      // targeting (notification-service.ts) and firstSeenAt stay accurate for this new flow too.
      // First genuine watch use → welcome email (no-op after the first time).
      await onWatchCompanionSeen(userId, row.watchModel);
      const [user] = await db.select({ hasGarminWatchApp: users.hasGarminWatchApp }).from(users).where(eq(users.id, userId)).limit(1);
      const watchAppUpdate: Record<string, any> = { hasGarminWatchApp: true, garminWatchAppLastSeenAt: new Date() };
      if (user && !user.hasGarminWatchApp) { watchAppUpdate.garminWatchAppFirstSeenAt = new Date(); }
      await db.update(users).set(watchAppUpdate).where(eq(users.id, userId));

      await logPairingDiagnostic({
        userId, pairingCode: code, event: "pairingCode.confirm.success",
        watchModel: row.watchModel, details: { watchDeviceId: row.watchDeviceId },
        ipAddress: req.ip || req.socket.remoteAddress, userAgent: req.headers["user-agent"] as string | undefined,
      });
      res.json({ success: true, watchModel: row.watchModel, watchDeviceId: row.watchDeviceId });
    } catch (error: any) {
      console.error("pairing/confirm error:", error);
      // Best-effort attempt-count bump so a confirm error doesn't give unlimited free retries
      // against the same code; failure to bump is non-fatal (caught separately, swallowed).
      try {
        await db.update(garminPairingCodes)
          .set({ attemptCount: sql`${garminPairingCodes.attemptCount} + 1` })
          .where(and(eq(garminPairingCodes.code, code), eq(garminPairingCodes.status, "pending")));
      } catch {}
      await logPairingDiagnostic({ userId, pairingCode: code, event: "pairingCode.confirm.error", details: { error: error.message } });
      res.status(500).json({ error: "Failed to confirm pairing code" });
    }
  });

  // Middleware for companion app authentication
  const companionAuthMiddleware = async (req: Request, res: Response, next: Function) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader?.startsWith("Bearer ")) {
        return res.status(401).json({ error: "No token provided" });
      }
      
      const token = authHeader.slice(7);
      const jwt = await import("jsonwebtoken");
      const decoded = jwt.default.verify(token, process.env.SESSION_SECRET || "fallback-secret") as any;
      
      // Accept both dedicated companion tokens (type: "companion") and regular app tokens.
      // The watch receives the phone's login JWT via Bluetooth and uses it directly for
      // HTTP requests, so we must not reject tokens that lack the "companion" type claim.
      if (!decoded.userId) {
        return res.status(401).json({ error: "Invalid token" });
      }
      
      (req as any).companionUser = decoded;
      next();
    } catch (error) {
      return res.status(401).json({ error: "Invalid token" });
    }
  };
  
  // Start a new companion session (when activity starts on watch)
  app.post("/api/garmin-companion/session/start", companionAuthMiddleware, async (req: Request, res: Response) => {
    try {
      const { userId } = (req as any).companionUser;
      // plannedWorkoutId is optional — only present when the user started this run
      // from a coaching plan session in the iOS/web app.  It is stored so that when
      // the Garmin activity webhook arrives after the run, we can automatically mark
      // the planned session as Done even for watch-only runs.
      const { sessionId, deviceId, deviceModel, activityType, plannedWorkoutId } = req.body;
      
      if (!sessionId) {
        return res.status(400).json({ error: "Session ID required" });
      }
      
      // Check if session already exists
      const existing = await db.select().from(garminCompanionSessions).where(eq(garminCompanionSessions.sessionId, sessionId)).limit(1);
      if (existing.length > 0) {
        // sessionId is client-generated with no server-enforced uniqueness — a guessed/reused/
        // colliding ID from a different user must never hand back that user's session data here.
        if (existing[0].userId !== userId) {
          return res.status(409).json({ error: "Session ID already in use" });
        }
        return res.json({ success: true, session: existing[0], message: "Session already exists" });
      }
      
      // Defense-in-depth for back-to-back sessions: a prior session for this user may have
      // been left at status "active"/"paused" if it was never cleanly closed (e.g. a dropped
      // "stop" BLE message, or a client bug that skipped calling /session/end — see the
      // watch-side _phoneControlled reset fix, 2026-09). This endpoint has no way to tell
      // whether a leftover row like that and the session starting now are the same real-world
      // session or two different ones, so mark it "abandoned" rather than leaving it "active"
      // forever. /session/active and /session/recoverable already order by started_at DESC and
      // would correctly prefer the new row regardless — this is purely to keep session state
      // honest and prevent any future code path from mistaking a stale row for a live one.
      await db.update(garminCompanionSessions)
        .set({ status: "abandoned" })
        .where(and(
          eq(garminCompanionSessions.userId, userId),
          or(
            eq(garminCompanionSessions.status, "active"),
            eq(garminCompanionSessions.status, "paused")
          )
        ));

      // Create new session
      const [session] = await db.insert(garminCompanionSessions).values({
        userId,
        sessionId,
        deviceId,
        deviceModel,
        activityType: activityType || "running",
        plannedWorkoutId: plannedWorkoutId || null,
        status: "active",
        startedAt: new Date(),
      }).returning();
      
      console.log(`[Companion] Session ${sessionId} started for user ${userId} (${activityType || "running"})`);

      // First genuine watch use → mark the user as a watch-app user and send the one-off
      // "how your watch and phone work together" email (no-op after the first time).
      void onWatchCompanionSeen(userId, deviceModel);

      // ── Phase 2 FCM fallback: wake phone even if BT "start" was dropped ──────
      // ConnectIQ Comm.transmit() is fire-and-forget. On constrained devices like
      // the FR55, or when the phone screen is locked with Android Doze active, the
      // "start" BT command may be silently lost and RunTrackingService never starts.
      // The watch's DataStreamer ALWAYS posts to this endpoint via Garmin Connect's
      // HTTP relay — a system-level channel that survives Doze and app backgrounding.
      // We piggyback a high-priority FCM data message so the phone is woken up and
      // RunTrackingService is guaranteed to start, even if the BT path failed.
      // Sent after the 200 response so it never delays the watch.
      setImmediate(async () => {
        try {
          const { sendWatchSessionStartedPush } = await import("./notification-service");
          await sendWatchSessionStartedPush(userId, sessionId);
        } catch (fcmErr) {
          // Non-blocking — BT + retry path already covers the common case
          console.warn(`[Companion] FCM watchSessionStarted push failed (non-critical):`, fcmErr);
        }
      });

      res.json({
        success: true,
        session,
        message: "Session started",
      });
    } catch (error: any) {
      console.error("Companion session start error:", error);
      res.status(500).json({ error: "Failed to start session" });
    }
  });
  
  // Link companion session to a run (when phone app creates a run)
  app.post("/api/garmin-companion/session/link", companionAuthMiddleware, async (req: Request, res: Response) => {
    try {
      const { userId } = (req as any).companionUser;
      const { sessionId, runId } = req.body;
      
      if (!sessionId || !runId) {
        return res.status(400).json({ error: "Session ID and Run ID required" });
      }
      
      // Update session with run ID
      const [updated] = await db.update(garminCompanionSessions)
        .set({ runId })
        .where(and(
          eq(garminCompanionSessions.sessionId, sessionId),
          eq(garminCompanionSessions.userId, userId)
        ))
        .returning();
      
      // Also update all existing data points with the run ID
      await db.update(garminRealtimeData)
        .set({ runId })
        .where(eq(garminRealtimeData.sessionId, sessionId));
      
      console.log(`[Companion] Session ${sessionId} linked to run ${runId}`);
      
      res.json({ success: true, session: updated });
    } catch (error: any) {
      console.error("Companion session link error:", error);
      res.status(500).json({ error: "Failed to link session" });
    }
  });
  
  // Publish real-time data (single data point)
  // ── In-memory coaching cue queue (sessionId → pending cue) ─────────────────
  // iOS posts a cue here; the next watch data POST response delivers it and clears it.
  const pendingCues = new Map<string, { text: string; postedAt: number }>();

  app.post("/api/garmin-companion/data", companionAuthMiddleware, async (req: Request, res: Response) => {
    try {
      const { userId } = (req as any).companionUser;
      const data = req.body;
      
      if (!data.sessionId) {
        return res.status(400).json({ error: "Session ID required" });
      }
      
      // Get session to find linked runId
      const sessions = await db.select().from(garminCompanionSessions)
        .where(eq(garminCompanionSessions.sessionId, data.sessionId))
        .limit(1);
      
      const session = sessions[0];
      const runId = session?.runId || null;
      
      // Insert data point
      const [inserted] = await db.insert(garminRealtimeData).values({
        userId,
        runId,
        sessionId: data.sessionId,
        timestamp: data.timestamp ? new Date(data.timestamp) : new Date(),
        heartRate: data.heartRate,
        heartRateZone: data.heartRateZone,
        latitude: data.latitude,
        longitude: data.longitude,
        altitude: data.altitude,
        speed: data.speed,
        pace: data.pace,
        cadence: data.cadence,
        strideLength: data.strideLength,
        groundContactTime: data.groundContactTime,
        groundContactBalance: data.groundContactBalance,
        verticalOscillation: data.verticalOscillation,
        verticalRatio: data.verticalRatio,
        power: data.power,
        // Watch sends these as "respirationRate"/"aerobicTE"/"anaerobicTE" (RunView.mc) —
        // accept both that naming and the schema's own field names in case a client (iOS,
        // Wear OS) ever sends the long form instead.
        respirationRate: data.respirationRate,
        aerobicTrainingEffect: data.aerobicTE ?? data.aerobicTrainingEffect,
        anaerobicTrainingEffect: data.anaerobicTE ?? data.anaerobicTrainingEffect,
        temperature: data.temperature,
        activityType: data.activityType,
        isMoving: data.isMoving ?? true,
        isPaused: data.isPaused ?? false,
        cumulativeDistance: data.cumulativeDistance,
        cumulativeAscent: data.cumulativeAscent,
        cumulativeDescent: data.cumulativeDescent,
        elapsedTime: data.elapsedTime,
      }).returning();
      
      // Update session last data time and count
      await db.update(garminCompanionSessions)
        .set({
          lastDataAt: new Date(),
          dataPointCount: sql`data_point_count + 1`,
        })
        .where(eq(garminCompanionSessions.sessionId, data.sessionId));
      
      // Deliver any pending coaching cue and clear it
      const pendingCue = pendingCues.get(data.sessionId);
      if (pendingCue) {
        pendingCues.delete(data.sessionId);
        return res.json({ success: true, id: inserted.id, coaching: pendingCue.text });
      }

      res.json({ success: true, id: inserted.id });
    } catch (error: any) {
      console.error("Companion data error:", error);
      res.status(500).json({ error: "Failed to save data" });
    }
  });

  // ── iOS → POST coaching cue for watch ────────────────────────────────────
  // iOS app POSTs here after AI generates a cue; next watch data push will deliver it.
  app.post("/api/live-session/cue", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { sessionId, cue } = req.body as { sessionId: string; cue: string };
      if (!sessionId || !cue) {
        return res.status(400).json({ error: "sessionId and cue required" });
      }
      pendingCues.set(sessionId, { text: cue, postedAt: Date.now() });
      console.log(`[LiveSession] Coaching cue queued for ${sessionId}: "${cue}"`);
      res.json({ success: true, queued: true });
    } catch (error: any) {
      console.error("Queue cue error:", error);
      res.status(500).json({ error: "Failed to queue cue" });
    }
  });

  // ── Watch → GET pending coaching cue (alternative to cue-in-response) ────
  // Galaxy Watch / future watches can poll this directly if preferred.
  app.get("/api/live-session/cue", async (req: Request, res: Response) => {
    try {
      const sessionId = req.query.sessionId as string;
      if (!sessionId) return res.status(400).json({ error: "sessionId required" });
      const cue = pendingCues.get(sessionId);
      if (cue) {
        pendingCues.delete(sessionId);
        return res.json({ cue: cue.text, delivered: true });
      }
      res.json({ cue: null, delivered: false });
    } catch (error: any) {
      res.status(500).json({ error: "Failed to get cue" });
    }
  });

  // ── iOS → GET latest metrics from active Garmin session ──────────────────
  // GarminLiveSessionManager.swift polls this every 3 seconds during a run.
  // Accepts ?sessionId=xxx  OR  ?userId=xxx (resolves active session automatically).
  app.get("/api/live-session/metrics", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      let { sessionId } = req.query as { sessionId?: string };

      // If no sessionId supplied, find the user's active session
      if (!sessionId) {
        const [active] = await db.select().from(garminCompanionSessions)
          .where(and(
            eq(garminCompanionSessions.userId, userId),
            eq(garminCompanionSessions.status, "active")
          ))
          .orderBy(sql`started_at DESC`)
          .limit(1);
        sessionId = active?.sessionId;
      }

      if (!sessionId) {
        return res.json({ active: false, metrics: null, session: null });
      }

      const [latest] = await db.select().from(garminRealtimeData)
        .where(eq(garminRealtimeData.sessionId, sessionId))
        .orderBy(sql`timestamp DESC`)
        .limit(1);

      const [session] = await db.select().from(garminCompanionSessions)
        .where(eq(garminCompanionSessions.sessionId, sessionId))
        .limit(1);

      res.json({
        active: !!session,
        sessionId,
        session,
        metrics: latest ?? null,
        // Also surface any pending cue so iOS UI can show it
        pendingCue: pendingCues.get(sessionId)?.text ?? null,
      });
    } catch (error: any) {
      console.error("Live session metrics error:", error);
      res.status(500).json({ error: "Failed to get metrics" });
    }
  });

  // Publish batch data (multiple data points for efficiency)
  app.post("/api/garmin-companion/data/batch", companionAuthMiddleware, async (req: Request, res: Response) => {
    try {
      const { userId } = (req as any).companionUser;
      const { sessionId, dataPoints } = req.body;
      
      if (!sessionId || !Array.isArray(dataPoints) || dataPoints.length === 0) {
        return res.status(400).json({ error: "Session ID and data points array required" });
      }
      
      // Get session to find linked runId
      const sessions = await db.select().from(garminCompanionSessions)
        .where(eq(garminCompanionSessions.sessionId, sessionId))
        .limit(1);
      
      const session = sessions[0];
      const runId = session?.runId || null;
      
      // Insert all data points
      const values = dataPoints.map((data: any) => ({
        userId,
        runId,
        sessionId,
        timestamp: data.timestamp ? new Date(data.timestamp) : new Date(),
        heartRate: data.heartRate,
        heartRateZone: data.heartRateZone,
        latitude: data.latitude,
        longitude: data.longitude,
        altitude: data.altitude,
        speed: data.speed,
        pace: data.pace,
        cadence: data.cadence,
        strideLength: data.strideLength,
        groundContactTime: data.groundContactTime,
        groundContactBalance: data.groundContactBalance,
        verticalOscillation: data.verticalOscillation,
        verticalRatio: data.verticalRatio,
        power: data.power,
        // Watch sends these as "respirationRate"/"aerobicTE"/"anaerobicTE" (RunView.mc) —
        // accept both that naming and the schema's own field names in case a client (iOS,
        // Wear OS) ever sends the long form instead.
        respirationRate: data.respirationRate,
        aerobicTrainingEffect: data.aerobicTE ?? data.aerobicTrainingEffect,
        anaerobicTrainingEffect: data.anaerobicTE ?? data.anaerobicTrainingEffect,
        temperature: data.temperature,
        activityType: data.activityType,
        isMoving: data.isMoving ?? true,
        isPaused: data.isPaused ?? false,
        cumulativeDistance: data.cumulativeDistance,
        cumulativeAscent: data.cumulativeAscent,
        cumulativeDescent: data.cumulativeDescent,
        elapsedTime: data.elapsedTime,
      }));
      
      await db.insert(garminRealtimeData).values(values);
      
      // Update session
      await db.update(garminCompanionSessions)
        .set({
          lastDataAt: new Date(),
          dataPointCount: sql`data_point_count + ${dataPoints.length}`,
        })
        .where(eq(garminCompanionSessions.sessionId, sessionId));
      
      console.log(`[Companion] Batch insert ${dataPoints.length} points for session ${sessionId}`);
      
      res.json({ success: true, count: dataPoints.length });
    } catch (error: any) {
      console.error("Companion batch data error:", error);
      res.status(500).json({ error: "Failed to save batch data" });
    }
  });
  
  // Pause/resume session
  app.post("/api/garmin-companion/session/status", companionAuthMiddleware, async (req: Request, res: Response) => {
    try {
      const { userId } = (req as any).companionUser;
      const { sessionId, status } = req.body; // status: 'active' | 'paused'
      
      if (!sessionId || !status) {
        return res.status(400).json({ error: "Session ID and status required" });
      }
      
      const [updated] = await db.update(garminCompanionSessions)
        .set({ status })
        .where(and(
          eq(garminCompanionSessions.sessionId, sessionId),
          eq(garminCompanionSessions.userId, userId)
        ))
        .returning();
      
      console.log(`[Companion] Session ${sessionId} status changed to ${status}`);
      
      res.json({ success: true, session: updated });
    } catch (error: any) {
      console.error("Companion session status error:", error);
      res.status(500).json({ error: "Failed to update session status" });
    }
  });
  
  // End session (calculates summary stats)
  app.post("/api/garmin-companion/session/end", companionAuthMiddleware, async (req: Request, res: Response) => {
    try {
      const { userId } = (req as any).companionUser;
      const { sessionId, summary, kmSplits, sessionType: rawSessionType } = req.body;
      // Normalise the session type — watch sends "walk" | "run", fallback to "run"
      const sessionType = String(rawSessionType ?? "").toLowerCase().trim() === "walk" ? "walk" : "run";
      
      if (!sessionId) {
        return res.status(400).json({ error: "Session ID required" });
      }
      
      // Calculate summary stats from data points if not provided
      let stats = summary || {};
      
      if (!summary) {
        const dataPoints = await db.select().from(garminRealtimeData)
          .where(eq(garminRealtimeData.sessionId, sessionId))
          .orderBy(garminRealtimeData.timestamp);
        
        if (dataPoints.length > 0) {
          const heartRates = dataPoints.filter(d => d.heartRate).map(d => d.heartRate!);
          const cadences = dataPoints.filter(d => d.cadence).map(d => d.cadence!);
          const paces = dataPoints.filter(d => d.pace && d.pace > 0).map(d => d.pace!);
          const lastPoint = dataPoints[dataPoints.length - 1];
          
          stats = {
            totalDistance: lastPoint.cumulativeDistance,
            totalDuration: lastPoint.elapsedTime,
            avgHeartRate: heartRates.length > 0 ? Math.round(heartRates.reduce((a, b) => a + b, 0) / heartRates.length) : null,
            maxHeartRate: heartRates.length > 0 ? Math.max(...heartRates) : null,
            avgCadence: cadences.length > 0 ? Math.round(cadences.reduce((a, b) => a + b, 0) / cadences.length) : null,
            avgPace: paces.length > 0 ? paces.reduce((a, b) => a + b, 0) / paces.length : null,
            totalAscent: lastPoint.cumulativeAscent,
            totalDescent: lastPoint.cumulativeDescent,
          };
        }
      }

      // Reject an impossible watch ascent/descent (a fēnix 7X Pro reported 32,947 m for a
      // flat 3.4 km run) and recount it from the streamed altitude series instead.
      if (stats.totalAscent != null || stats.totalDescent != null) {
        const altRows = await db.select({ altitude: garminRealtimeData.altitude })
          .from(garminRealtimeData)
          .where(eq(garminRealtimeData.sessionId, sessionId))
          .orderBy(garminRealtimeData.timestamp);
        const sane = saneWatchElevation({
          ascent: stats.totalAscent,
          descent: stats.totalDescent,
          distanceM: stats.totalDistance,
          altitudes: altRows.length > 1 ? altRows.map(r => r.altitude) : undefined,
        });
        if (sane.corrected) {
          console.warn(`[Companion] session/end — session ${sessionId}: rejected watch elevation +${stats.totalAscent}/-${stats.totalDescent} m over ${Math.round(stats.totalDistance ?? 0)} m; using +${sane.ascent}/-${sane.descent} m from the altitude series`);
          stats = { ...stats, totalAscent: sane.ascent, totalDescent: sane.descent };
        }
      }

      // Update session with end time and stats
      const [updated] = await db.update(garminCompanionSessions)
        .set({
          status: "completed",
          endedAt: new Date(),
          totalDistance: stats.totalDistance,
          totalDuration: stats.totalDuration,
          avgHeartRate: stats.avgHeartRate,
          maxHeartRate: stats.maxHeartRate,
          avgCadence: stats.avgCadence,
          avgPace: stats.avgPace,
          totalAscent: stats.totalAscent,
          totalDescent: stats.totalDescent,
        })
        .where(and(
          eq(garminCompanionSessions.sessionId, sessionId),
          eq(garminCompanionSessions.userId, userId)
        ))
        .returning();
      
      console.log(`[Companion] Session ${sessionId} ended - ${stats.totalDistance?.toFixed(0) || 0}m in ${stats.totalDuration || 0}s`);

      // ── Create a permanent run record in the runs table ────────────────────
      let newRunId: string | null = null;
      try {
        const distanceKm = stats.totalDistance ? stats.totalDistance / 1000 : 0;
        const durationSecs = stats.totalDuration || 0;

        // Save EVERY completed session — no minimum distance or duration.
        // The old gate (>=100 m AND >=30 s) silently dropped any short or
        // stationary session: the watch's session/end returned success with
        // runId=null, so the phone's FCM watchSessionEnded fallback carried no
        // run to fall back to and the phone's own upload had nothing to link to.
        // Garmin itself saves a 0.00 km activity if you start and stop one, and a
        // session the user deliberately started and finished is theirs to keep —
        // including the stationary tests used to debug this very path.
        // Bare block (no condition) so the body below keeps its indentation/scoping.
        {
          // ── Dedup guard ─────────────────────────────────────────────────────
          // The phone may have also tracked this run (it received the watch's
          // "start" command early via BT) and already uploaded a record via
          // POST /api/runs.  Check for a phone-uploaded run within the last
          // 2 hours with a similar distance (±10%) — if found, link the session
          // to it and skip creating a second record.
          // Deterministic link takes priority over fuzzy matching: if the phone
          // already linked this session to a run (either it sent
          // garminCompanionSessionId on its POST /api/runs upload, or called
          // /session/link explicitly), `updated.runId` is already set from the
          // db.update(garminCompanionSessions) above — use that exact run rather
          // than guessing from distance, which fails whenever one side's track
          // is corrupted/incomplete (e.g. a paused/frozen phone track).
          let phoneMatchedRun: { id: string; distance: number | null; totalSteps?: number | null } | undefined;
          if (updated?.runId) {
            const [linkedRun] = await db
              .select({ id: runs.id, distance: runs.distance })
              .from(runs)
              .where(eq(runs.id, updated.runId))
              .limit(1);
            phoneMatchedRun = linkedRun;
            if (phoneMatchedRun) {
              console.log(`[Companion] session/end — session ${sessionId} already deterministically linked to run ${phoneMatchedRun.id}, skipping fuzzy match`);
            }
          }
          if (!phoneMatchedRun) {
            // Fallback only — used when no deterministic session↔run link exists
            // yet (e.g. an older client build that doesn't send the companion
            // session ID on its run upload).
            const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
            const existingPhoneRuns = await db
              .select({ id: runs.id, distance: runs.distance })
              .from(runs)
              .where(and(
                eq(runs.userId, userId),
                gte(runs.createdAt, twoHoursAgo),
                isNull(runs.externalId),          // phone uploads have no externalId
              ))
              .limit(10);
            // 15% tolerance: phone GPS and watch GPS often disagree by 5–12%
            // (different satellite lock, algorithm differences, BLE dropout gaps).
            // Using 15% instead of 10% prevents creating a duplicate companion run
            // when the distances are close but not identical.
            phoneMatchedRun = existingPhoneRuns.find(r =>
              Math.abs((r.distance ?? 0) - distanceKm) / Math.max(distanceKm, 0.1) < 0.15
            );
          }
          // Format avg pace as mm:ss string
          let avgPaceStr: string | null = null;
          if (stats.avgPace && stats.avgPace > 0) {
            const totalSecs = Math.round(stats.avgPace);
            const mins = Math.floor(totalSecs / 60);
            const secs = totalSecs % 60;
            avgPaceStr = `${mins}:${secs.toString().padStart(2, '0')}`;
          }

          const now = new Date();
          // ── Build HR time-series from garminRealtimeData (standalone watch runs) ─
          // The garminRealtimeData table contains full per-second HR data sent via HTTP
          // during standalone runs (BT streaming is disabled when phone is connected, so
          // this table is populated ONLY for standalone runs).  Use it to build a proper
          // heartRateData flat number[] array — far better than the one-per-km kmSplits.
          let heartRateData: any[] | null = null;
          let paceData: any[] | null = null;
          let altitudeData: any[] | null = null;
          let cadenceData: number[] | null = null;
          let maxCadence: number | null = null;
          let minCadence: number | null = null;
          let storedKmSplits: any[] | null = null;

          const allDataPoints = await db.select()
            .from(garminRealtimeData)
            .where(eq(garminRealtimeData.sessionId, sessionId))
            .orderBy(garminRealtimeData.timestamp);

          let gpsTrackFromData: any[] | null = null;
          // Total steps integrated from the watch's cadence stream (steps/min × elapsed
          // minutes between consecutive samples). Connect IQ exposes in-activity cadence but
          // not an in-activity step count, so watch-recorded runs previously landed with
          // total_steps = null even though the data to derive it was already here.
          let derivedTotalSteps: number | null = null;

          if (allDataPoints.length >= 10) {
            let stepAccumulator = 0;
            for (let i = 1; i < allDataPoints.length; i++) {
              const prev = allDataPoints[i - 1];
              const cur = allDataPoints[i];
              const cadence = cur.cadence ?? prev.cadence;
              if (cadence == null || cadence <= 0) continue;
              const dtSec = (cur.elapsedTime != null && prev.elapsedTime != null)
                ? cur.elapsedTime - prev.elapsedTime
                : (cur.timestamp && prev.timestamp
                    ? (new Date(cur.timestamp).getTime() - new Date(prev.timestamp).getTime()) / 1000
                    : 0);
              // Ignore pauses / BT gaps — a 5-minute gap at 160 spm is not 800 steps.
              if (dtSec <= 0 || dtSec > 30) continue;
              stepAccumulator += cadence * (dtSec / 60);
            }
            if (stepAccumulator > 0) derivedTotalSteps = Math.round(stepAccumulator);

            // Build a flat number[] heartRateData from per-second rows (already ordered)
            const hrSamples = allDataPoints
              .filter(d => d.heartRate != null && d.heartRate > 20)
              .map(d => d.heartRate as number);
            if (hrSamples.length >= 5) heartRateData = hrSamples;

            // Cadence series + max/min, same shape as HR. The per-point cadence already went
            // into gpsTrack, but cadence_data / max_cadence / min_cadence were never written,
            // so every watch-only run stored no cadence chart and no max (Carsell, 26 Nov).
            const cadSamples = allDataPoints
              .filter(d => d.cadence != null && d.cadence > 0 && d.cadence < 260)
              .map(d => d.cadence as number);
            if (cadSamples.length >= 5) {
              cadenceData = cadSamples;
              maxCadence = Math.round(Math.max(...cadSamples));
              minCadence = Math.round(Math.min(...cadSamples));
            }

            // Build pace array from stored pace values (sec/km)
            const paceSamples = allDataPoints
              .filter(d => d.pace != null && d.pace > 0)
              .map(d => d.pace as number);
            if (paceSamples.length >= 5) paceData = paceSamples;

            // Build GPS track — same format as phone uploads:
            // array of {latitude, longitude, timestamp, heartRate?, cadence?, altitude?, speed?}
            // CRITICAL: timestamp MUST be included as epoch milliseconds — the Android app's
            // buildPaceSegments() and map pace-coloring both compute pace from consecutive
            // timestamp deltas.  Without it every point gets timestamp=0, dtSec=0, and pace
            // calculation divides by zero → flat-line pace chart + monochrome map.
            const gpsSamples = allDataPoints.filter(d => d.latitude != null && d.longitude != null);
            if (gpsSamples.length >= 3) {
              gpsTrackFromData = gpsSamples.map(d => ({
                latitude:  d.latitude,
                longitude: d.longitude,
                timestamp: d.timestamp ? new Date(d.timestamp).getTime() : 0,
                altitude:  d.altitude   ?? null,
                speed:     d.speed      ?? null,
                heartRate: d.heartRate  ?? null,
                cadence:   d.cadence    ?? null,
              }));
            }

            // ── Compute accurate per-km splits from garminRealtimeData ────────────
            // Delegate to the shared computeKmSplitsFromSamples utility, which
            // handles both companion-app format (elapsedTime / cumulativeDistance)
            // and Garmin-webhook format (startTimeInSeconds / totalDistanceInMeters).
            // This replaces the old inline algorithm with a single tested code path.
            const computedFromRealtime = computeKmSplitsFromSamples(allDataPoints);
            if (computedFromRealtime.length > 0) {
              storedKmSplits = computedFromRealtime;
              console.log(`[Companion] Computed ${computedFromRealtime.length} km splits from garminRealtimeData (paces: ${computedFromRealtime.map(s => s.pace).join(', ')})`);
            }
          }

          // Fall back to watch-provided km splits if we couldn't compute better ones
          if (!storedKmSplits && kmSplits && Array.isArray(kmSplits) && kmSplits.length > 0) {
            storedKmSplits = kmSplits;
          }

          // Build time-series from splits if garminRealtimeData didn't provide them.
          // split.pace is now always "M:SS"; convert it to seconds-per-km for the numeric series.
          if (storedKmSplits && storedKmSplits.length > 0) {
            let elapsed = 0;
            const kmHr: any[]   = [];
            const kmPace: any[] = [];
            const kmAlt: any[]  = [];
            for (const split of storedKmSplits) {
              const durSec   = split.duration || Math.round((split.time || 0) / 1000) || 0;
              const midpoint = elapsed + Math.round(durSec / 2);
              if (split.hr != null)   kmHr.push({ time: midpoint, value: split.hr });
              // Convert "M:SS" pace string → numeric seconds-per-km for the chart series
              const paceRaw = split.pace;
              let paceSec: number | null = null;
              if (typeof paceRaw === 'number' && paceRaw > 0) {
                paceSec = paceRaw;
              } else if (typeof paceRaw === 'string' && paceRaw.includes(':')) {
                const parts = paceRaw.split(':');
                const p = parseInt(parts[0], 10) * 60 + parseInt(parts[1] ?? '0', 10);
                if (p > 0) paceSec = p;
              }
              if (paceSec != null) kmPace.push({ time: midpoint, value: paceSec });
              elapsed += durSec;
            }
            let cumAscent = 0;
            for (const split of storedKmSplits) {
              cumAscent += (split.elevGain || 0);
              kmAlt.push({ km: split.km, value: cumAscent });
            }
            // Prefer garminRealtimeData series; fall back to kmSplits series
            if (!heartRateData && kmHr.length > 0)    heartRateData = kmHr;
            if (!paceData     && kmPace.length > 0)   paceData      = kmPace;
            if (kmAlt.length > 0)                     altitudeData  = kmAlt;
          }

          const applyWatchDataToPhoneRun = async (phoneMatchedRun: { id: string; distance: number | null; totalSteps?: number | null }) => {
            // The phone saved first, but the watch's numbers are the master: they replace the
            // phone's whenever the watch reports a session. The row stays because the phone is
            // already showing this run ID. The phone's own numbers only stand if the watch never
            // gets here (it died mid-run). A phone time 16 s out stood on Daniel's 10-31 parkrun.
            const mergeFields: Record<string, any> = {};
            if (distanceKm > 0 && durationSecs > 0) {
              mergeFields.distance = distanceKm;
              mergeFields.duration = durationSecs;
              mergeFields.movingTime = durationSecs;
              mergeFields.elapsedTime = durationSecs;
              mergeFields.avgSpeed = (distanceKm * 1000) / durationSecs;
              if (avgPaceStr) mergeFields.avgPace = avgPaceStr;
              if (stats.avgHeartRate != null) mergeFields.avgHeartRate = stats.avgHeartRate;
              if (stats.maxHeartRate != null) mergeFields.maxHeartRate = stats.maxHeartRate;
              if (stats.avgCadence != null) mergeFields.cadence = stats.avgCadence;
              if (stats.totalAscent != null) mergeFields.elevationGain = stats.totalAscent;
              if (stats.totalDescent != null) mergeFields.elevationLoss = stats.totalDescent;
              console.log(`[Companion] session/end — phone run ${phoneMatchedRun.id} takes the watch's ${distanceKm.toFixed(2)}km in ${durationSecs}s`);
            }
            // Additive gap-fills regardless of the distance check — only written
            // when the watch actually has data, so there's no risk of clobbering
            // a legitimately different phone-side value with an empty one.
            if (heartRateData && heartRateData.length > 0) mergeFields.heartRateData = heartRateData;
            if (paceData && paceData.length > 0) mergeFields.paceData = paceData;
            if (altitudeData && altitudeData.length > 0) mergeFields.altitudeData = altitudeData;
            if (cadenceData && cadenceData.length > 0) mergeFields.cadenceData = cadenceData;
            if (maxCadence != null) mergeFields.maxCadence = maxCadence;
            if (minCadence != null) mergeFields.minCadence = minCadence;
            if (storedKmSplits && storedKmSplits.length > 0) mergeFields.kmSplits = storedKmSplits;
            if (gpsTrackFromData && gpsTrackFromData.length > 0) mergeFields.gpsTrack = gpsTrackFromData;
            if (derivedTotalSteps != null && (phoneMatchedRun as any).totalSteps == null) mergeFields.totalSteps = derivedTotalSteps;

            if (Object.keys(mergeFields).length > 0) {
              await db.update(runs).set(mergeFields).where(eq(runs.id, phoneMatchedRun.id));
              console.log(`[Companion] session/end — merged [${Object.keys(mergeFields).join(', ')}] from watch data into run ${phoneMatchedRun.id}`);
            } else {
              console.log(`[Companion] session/end — phone run ${phoneMatchedRun.id} already exists for this session, linking (no gaps to fill)`);
            }
            await db.update(garminCompanionSessions)
              .set({ runId: phoneMatchedRun.id })
              .where(eq(garminCompanionSessions.sessionId, sessionId));
            newRunId = phoneMatchedRun.id;
            void onRunDeleted(userId); // full stats recompute: this run's numbers just changed
          };

          if (phoneMatchedRun) {
            await applyWatchDataToPhoneRun(phoneMatchedRun);
          } else {

          const watchLocalStart = await runLocalStart(userId, new Date(now.getTime() - durationSecs * 1000));
          const [newRun] = await db.insert(runs).values({
            userId,
            distance: distanceKm,
            duration: durationSecs,
            avgPace: avgPaceStr,
            avgHeartRate: stats.avgHeartRate ?? null,
            maxHeartRate: stats.maxHeartRate ?? null,
            cadence: stats.avgCadence ?? null,
            maxCadence,
            minCadence,
            elevationGain: stats.totalAscent ?? null,
            elevationLoss: stats.totalDescent ?? null,
            elevation: stats.totalAscent ?? null,
            // Same default as every other run (run-derivation.ts); the watch model is on
            // garmin_device_name and the Run Summary's attribution header.
            name: defaultRunName({ sessionType, runTime: watchLocalStart.runTime }),
            sessionType,
            startedAt: new Date(now.getTime() - durationSecs * 1000),
            ...watchLocalStart,
            completedAt: now,
            externalId: sessionId,
            externalSource: watchExternalSource(updated?.deviceModel),
            hasGarminData: true,
            difficulty: 'moderate',
            isPublic: false,
            totalSteps: derivedTotalSteps ?? estimateWatchSteps(stats.avgCadence, durationSecs),
            calories: estimateWatchCalories(distanceKm),
            garminDeviceName: await resolveRunDeviceName(userId, updated?.deviceModel),
            // Running dynamics
            avgStrideLength: stats.avgStrideLength ?? null,
            // Advanced Garmin metrics (stored in existing columns)
            avgGroundContactTime: stats.avgGroundContactTime ?? null,
            avgVerticalOscillation: stats.avgVerticalOscillation ?? null,
            avgVerticalRatio: stats.avgVerticalRatio ?? null,
            avgGroundContactBalance: stats.avgGroundContactBalance ?? null,
            avgRunningPower: stats.avgRunningPower ?? null,
            avgRespirationRate: stats.avgRespirationRate ?? null,
            aerobicTrainingEffect: stats.aerobicTrainingEffect ?? null,
            anaerobicTrainingEffect: stats.anaerobicTrainingEffect ?? null,
            // Per-km split data — powers charts for phone-less runs
            kmSplits: storedKmSplits,
            heartRateData: heartRateData,
            paceData: paceData,
            altitudeData: altitudeData,
            cadenceData: cadenceData,
            // GPS track built from garminRealtimeData per-second points (standalone runs)
            gpsTrack: gpsTrackFromData,
          }).returning();
          newRunId = newRun.id;

          // Link the companion session to the run. If the phone linked its own run while this
          // one was inserting, keep that row (the phone is showing its ID) with the watch's numbers.
          const sessionRunId = await claimCompanionSessionRun(sessionId, userId, newRun.id);
          if (sessionRunId !== newRun.id) {
            await db.delete(runs).where(eq(runs.id, newRun.id));
            const [phoneRun] = await db.select({ id: runs.id, distance: runs.distance })
              .from(runs)
              .where(eq(runs.id, sessionRunId))
              .limit(1);
            newRunId = sessionRunId;
            if (phoneRun) await applyWatchDataToPhoneRun(phoneRun);
            console.log(`[Companion] Phone saved run ${sessionRunId} at the same moment — gave it the watch's data instead of keeping a second run`);
          } else {
            void ensureRunWeather(newRun.id); // companion runs carry no weather of their own
            afterWatchRunSaved(newRun.id); // workout_type default + route memory
            console.log(`[Companion] Created run record ${newRunId} from standalone Garmin session ${sessionId} (${distanceKm.toFixed(2)}km)`);
          }
          } // end else (no phone run found)
        }
      } catch (runCreateError: any) {
        // Don't fail the whole request if run creation fails — session is still marked complete
        console.error(`[Companion] Failed to create run from session ${sessionId}:`, runCreateError?.message);
      }

      res.json({ success: true, session: updated, summary: stats, runId: newRunId });

      // ── Phase 2 FCM fallback: guaranteed phone-side stop, mirrors session/start above ──
      // If the watch's "stop" BT command was dropped, RunTrackingService on the phone never
      // learns the run ended — it (and the run-session screen) is stuck thinking the run is
      // still active indefinitely, even though the watch's own companion session/end call
      // (this request) already succeeded and created the run record. Sent after the response
      // so it never delays the watch.
      setImmediate(async () => {
        try {
          const { sendWatchSessionEndedPush } = await import("./notification-service");
          await sendWatchSessionEndedPush(userId, sessionId, newRunId);
        } catch (fcmErr) {
          // Non-blocking — BT path already covers the common case
          console.warn(`[Companion] FCM watchSessionEnded push failed (non-critical):`, fcmErr);
        }
      });
    } catch (error: any) {
      console.error("Companion session end error:", error);
      res.status(500).json({ error: "Failed to end session" });
    }
  });

  // ── Offline batch upload ──────────────────────────────────────────────────
  // Receives the 15-second buffered data points from a watch-only run and
  // patches the existing run record (created by session/end) with full chart
  // data: GPS track, HR series, pace series, altitude series, cadence series.
  //
  // Point format (compact Array from watch):
  //   [elapsed_s, lat_e5, lng_e5, alt_dm, hr, cadence, pace_ds]
  //   lat_e5  = lat  × 100000  (integer)
  //   lng_e5  = lng  × 100000  (integer)
  //   alt_dm  = alt  × 10      (integer, decimetres)
  //   pace_ds = pace × 10      (integer, deciseconds/km)
  app.post("/api/garmin-companion/session/:sessionId/upload-batch", companionAuthMiddleware, async (req: Request, res: Response) => {
    try {
      const { userId } = (req as any).companionUser;
      const { sessionId } = req.params;
      const {
        points, distanceM, durationSec, totalAscent, sessionType: batchRawSessionType,
        // Added 2026-09-14 (companion app). Older watch builds omit all three.
        startedAtEpoch,      // wall-clock session start, epoch seconds
        phoneConnected,      // was the phone app BLE-connected at upload time
        deviceModel: batchDeviceModel, // the watch's own part number
        // Added 2026-09-15 (companion app 3.4.7). The watch app's own manifest version, so we
        // can tell which watch build a run came from. Older watch builds omit it.
        watchAppVersion: batchWatchAppVersion,
      } = req.body;
      const watchAppVersion: string | null =
        typeof batchWatchAppVersion === "string" && batchWatchAppVersion.trim() ? batchWatchAppVersion.trim().slice(0, 32) : null;
      if (phoneConnected !== undefined) {
        // A run reaching this path can be genuinely standalone OR have had the phone present
        // but the session never prepared, and nothing recorded which. Logged rather than
        // stored: persisting it wants a column, which is a schema change worth making
        // deliberately.
        console.log(`[Offline Batch] Session ${req.params.sessionId}: phone ${phoneConnected ? 'WAS' : 'was NOT'} connected at upload`);
      }
      // sessionType may be provided by the watch (if watch app sends it), or we fall back
      // to the companion session's activityType ("walking"|"running") stored at session/start.
      let batchSessionType: string | null = null;
      if (batchRawSessionType) {
        batchSessionType = String(batchRawSessionType).toLowerCase().trim() === "walk" ? "walk" : "run";
      }

      if (!points || !Array.isArray(points) || points.length === 0) {
        return res.status(400).json({ error: "No points provided" });
      }

      // Reject an impossible watch-accumulated ascent (see utils/watch-elevation.ts) in
      // favour of a recount from the batch's own altitude column (alt_dm).
      const batchElevation = saneWatchElevation({
        ascent: totalAscent,
        descent: null,
        distanceM,
        altitudes: points.map((p: any) => (Array.isArray(p) && typeof p[3] === "number" ? p[3] / 10 : null)),
      });
      if (batchElevation.corrected) {
        console.warn(`[Offline Batch] Session ${sessionId}: rejected watch ascent ${totalAscent} m over ${Math.round(Number(distanceM) || 0)} m; using ${batchElevation.ascent} m from the altitude series`);
      }
      const saneTotalAscent: number | null = batchElevation.ascent;

      // Find the existing run record created by session/end.
      // For truly phone-less runs session/end never reaches the server, so
      // no record will exist — create one now from the batch summary data.
      let [existingRun] = await db
        .select()
        .from(runs)
        .where(and(eq(runs.userId, userId), eq(runs.externalId, sessionId)));

      // The phone's save (or an earlier batch) already linked this session to a run. The
      // watch can hold its batch for days before uploading — far outside the 2-hour
      // phone-run window below — and without this check that created a second copy of
      // the run dated on the upload day (Damion: 8 Oct run duplicated on 10 Oct).
      if (!existingRun) {
        const [linkedSession] = await db
          .select({ runId: garminCompanionSessions.runId })
          .from(garminCompanionSessions)
          .where(and(eq(garminCompanionSessions.sessionId, sessionId), eq(garminCompanionSessions.userId, userId)));
        if (linkedSession?.runId) {
          const [linkedRun] = await db.select().from(runs).where(and(eq(runs.id, linkedSession.runId), eq(runs.userId, userId)));
          if (linkedRun) {
            console.log(`[Offline Batch] Session ${sessionId} already linked to run ${linkedRun.id} — enriching it, not creating a duplicate`);
            existingRun = linkedRun as any;
          }
        }
      }

      if (!existingRun) {
        // ── Dedup against phone-uploaded runs ─────────────────────────────────
        // The watch now ALWAYS fills an offline buffer for non-phone-controlled runs,
        // even when _isConnected = true (Scenario 2). If the phone ALSO tracked the
        // run successfully, a run record already exists (externalId = null, no match
        // above). Check for it here and link the batch as GPS enrichment instead of
        // creating a duplicate.
        // Run the dedup unconditionally. It used to be skipped below 100 m, which — now
        // that short sessions actually get saved — would let a zero-distance batch create
        // a duplicate run alongside the phone's own upload of the same session.
        const distKmCheck = distanceM ? distanceM / 1000 : 0;
        {
          const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
          const phoneRuns = await db
            .select({ id: runs.id, distance: runs.distance, externalId: runs.externalId })
            .from(runs)
            .where(and(
              eq(runs.userId, userId),
              gte(runs.createdAt, twoHoursAgo)
            ))
            .limit(10);
          
          // Try to find a matching phone run (externalId=null, similar distance).
          // 15% tolerance: phone GPS and watch GPS commonly disagree by 5–12% due to
          // different satellite acquisition, algorithms, and BLE dropout gaps.
          const phoneMatch = phoneRuns.find((r: any) =>
            r.externalId === null &&
            Math.abs((r.distance ?? 0) - distKmCheck) / Math.max(distKmCheck, 0.1) < 0.15
          );
          
          if (phoneMatch) {
            console.log(`[Offline Batch] Phone run ${phoneMatch.id} matches batch (${distKmCheck.toFixed(2)} km) — linking to phone run, will NOT overwrite existing rich data`);
            try {
              // Link through garmin_companion_sessions. Do not mutate the canonical
              // Android row's external identity or ID.
              await db.update(runs).set({
                hasGarminData:  true,
              }).where(eq(runs.id, phoneMatch.id));
              await db.update(garminCompanionSessions)
                .set({ runId: phoneMatch.id })
                .where(eq(garminCompanionSessions.sessionId, sessionId));
            } catch (updateError: any) {
              throw updateError;
            }

            const [fullPhoneRun] = await db.select().from(runs).where(eq(runs.id, phoneMatch.id));
            existingRun = fullPhoneRun as any;
          }
        }
      }

      if (!existingRun) {
        console.log(`[Offline Batch] No run found for session ${sessionId} — creating run from batch (phone-less or service-failed run)`);

        // Fetch the companion session once for both sessionType fallback and device labeling.
        const [batchSession] = await db.select({
          activityType: garminCompanionSessions.activityType,
          deviceModel:  garminCompanionSessions.deviceModel,
        })
          .from(garminCompanionSessions)
          .where(and(eq(garminCompanionSessions.sessionId, sessionId), eq(garminCompanionSessions.userId, userId)))
          .limit(1);

        // Resolve sessionType for this batch — prefer explicit body field, fall back to the
        // companion session's activityType stored at session/start ("walking"|"running").
        let resolvedBatchSessionType = batchSessionType;
        if (!resolvedBatchSessionType) {
          if (batchSession) {
            const at = String(batchSession.activityType ?? "").toLowerCase().trim();
            resolvedBatchSessionType = (at === "walk" || at === "walking") ? "walk" : "run";
          } else {
            resolvedBatchSessionType = "run";
          }
        }

        // Derive basic summary from batch data if not provided in body
        const distKm   = distanceM  ? distanceM  / 1000 : 0;
        const durSec   = durationSec || 0;

        // No minimum distance/duration — same rule as session/end above. This used to
        // 400 on anything under 100 m / 30 s, which threw away the watch's own buffered
        // record of a short or stationary session after session/end had already declined
        // to create one, leaving the session with no run at all on either path.

        // Average pace, HR, cadence from raw points
        const hrPts  = (points as number[][]).filter((p: number[]) => p[4] > 0);
        const cadPts = (points as number[][]).filter((p: number[]) => p[5] > 0);
        const pacePts = (points as number[][]).filter((p: number[]) => p[6] > 0 && p[6] / 10 < 1200);

        const avgHR  = hrPts.length  > 0 ? Math.round(hrPts.reduce((s: number, p: number[])  => s + p[4], 0) / hrPts.length)  : null;
        const maxHR  = hrPts.length  > 0 ? Math.max(...hrPts.map((p: number[])  => p[4]))  : null;
        const avgCad = cadPts.length > 0 ? Math.round(cadPts.reduce((s: number, p: number[]) => s + p[5], 0) / cadPts.length) : null;
        const avgPaceRaw = pacePts.length > 0 ? pacePts.reduce((s: number, p: number[]) => s + p[6] / 10, 0) / pacePts.length : null;
        let avgPaceStr: string | null = null;
        if (avgPaceRaw && avgPaceRaw > 0) {
          const mins = Math.floor(avgPaceRaw / 60);
          const secs = Math.round(avgPaceRaw % 60);
          avgPaceStr = `${mins}:${secs.toString().padStart(2, '0')}`;
        }

        // The GPS points carry ELAPSED seconds only, so before the watch started reporting
        // startedAtEpoch this insert had nothing but `now` — which dates a phone-less run to
        // when it SYNCED, not when it was run. A morning run uploaded that evening was filed
        // under the evening: wrong calendar day, wrong slot in every trend. Prefer the watch's
        // own start time plus the session duration, and fall back to the old behaviour only
        // for watch builds that don't send it.
        const uploadedAt = new Date();
        const startedAt = typeof startedAtEpoch === 'number' && startedAtEpoch > 1_500_000_000
          ? new Date(startedAtEpoch * 1000)
          : null;
        const now = startedAt
          ? new Date(startedAt.getTime() + (durSec > 0 ? durSec * 1000 : 0))
          : uploadedAt;
        if (startedAt) {
          console.log(`[Offline Batch] Dating run from the watch's own clock: started ${startedAt.toISOString()}, finished ${now.toISOString()} (uploaded ${uploadedAt.toISOString()})`);
        }
        try {
          const batchLocalStart = await runLocalStart(userId, startedAt ?? new Date(now.getTime() - durSec * 1000));
          const [created] = await db.insert(runs).values({
            userId,
            startedAt,
            distance:       distKm,
            duration:       durSec,
            avgPace:        avgPaceStr,
            avgHeartRate:   avgHR,
            maxHeartRate:   maxHR,
            cadence:        avgCad,
            elevationGain:  saneTotalAscent ?? null,
            elevation:      saneTotalAscent ?? null,
            name:           defaultRunName({ sessionType: resolvedBatchSessionType, runTime: batchLocalStart.runTime }),
            sessionType:    resolvedBatchSessionType,
            ...batchLocalStart,
            completedAt:    now,
            externalId:     sessionId,
            externalSource: watchExternalSource(batchDeviceModel ?? batchSession?.deviceModel),
            hasGarminData:  true,
            difficulty:     'moderate',
            isPublic:       false,
            totalSteps:     estimateWatchSteps(avgCad, durSec),
            calories:       estimateWatchCalories(distKm),
            garminDeviceName: await resolveRunDeviceName(userId, batchDeviceModel ?? batchSession?.deviceModel),
            watchAppVersion,
          }).returning();
          void ensureRunWeather(created.id); // no phone → no weather from a client
          afterWatchRunSaved(created.id); // workout_type default + route memory
          existingRun = created;
          console.log(`[Offline Batch] Created new run record ${existingRun.id} for phone-less session ${sessionId} (${distKm.toFixed(2)}km)`);
        } catch (insertError: any) {
          // A concurrent request for the same session (watch retry, or a near-simultaneous
          // second upload-batch call) can lose this exact race: both see "no existing run"
          // above, both attempt to insert, and idx_runs_user_external_id_unique (user_id,
          // external_id) rejects the loser. Rather than 500 and drop this request's batch
          // data entirely, fall back to the row the winner just created and continue on to
          // the enrichment path below — same outcome as if this request's SELECT had simply
          // run a few ms later.
          if (insertError?.code === "23505" && insertError?.constraint === "idx_runs_user_external_id_unique") {
            const [winner] = await db.select().from(runs)
              .where(and(eq(runs.userId, userId), eq(runs.externalId, sessionId)));
            if (!winner) throw insertError;
            existingRun = winner;
            console.log(`[Offline Batch] Insert raced with a concurrent request for session ${sessionId} — using run ${existingRun.id} created by the other request`);
          } else {
            throw insertError;
          }
        }
      }

      // ── Decode compact points into chart series ──────────────────────────
      // Point format: [elapsed_s, lat_e5, lng_e5, alt_dm, hr, cadence, pace_ds]
      // We embed hr, cadence and speed INTO each GPS track point so the app can
      // render the coloured-pace map exactly as it does for phone-tracked runs.
      const gpsTrack:       any[] = [];
      const heartRateData:  { time: number; value: number }[] = [];
      const paceData:       { time: number; value: number }[] = [];
      const altitudeData:   { time: number; value: number }[] = [];
      const cadenceData:    { time: number; value: number }[] = [];

      // First pass: collect alt values so we can compute inclineDegrees
      // (requires consecutive-point altitude difference + distance estimate)
      const rawAltDm: number[] = points.map((p: number[]) => p[3]);

      for (let i = 0; i < points.length; i++) {
        const pt = points[i] as number[];
        const [elapsed_s, lat_e5, lng_e5, alt_dm, hr, cadence, pace_ds] = pt;
        const lat  = lat_e5  / 100000.0;
        const lng  = lng_e5  / 100000.0;
        const altM = alt_dm  / 10.0;
        const pace = pace_ds / 10.0;   // sec/km

        if (lat_e5 !== 0 && lng_e5 !== 0) {
          const gpsPt: any = { lat, lng, timestamp: elapsed_s };
          if (alt_dm !== 0)                    gpsPt.altitude  = altM;
          if (hr > 0)                          gpsPt.heartRate = hr;
          if (cadence > 0)                     gpsPt.cadence   = cadence;
          // Convert pace (sec/km) → speed (m/s) so the map can colour segments
          if (pace > 0 && pace < 1200)         gpsPt.speed     = 1000 / pace;

          // Estimate inclineDegrees from consecutive altitude difference
          // Using a 15-sec interval ≈ ~40m horizontal at easy pace → atan(Δalt/40)
          if (i > 0 && alt_dm !== 0 && rawAltDm[i - 1] !== 0) {
            const deltaAltM    = altM - (rawAltDm[i - 1] / 10.0);
            const prevPace     = (points[i - 1] as number[])[6] / 10.0; // sec/km
            const estSpeedMps  = (prevPace > 0 && prevPace < 1200) ? 1000 / prevPace : 2.5;
            const intervalSec  = elapsed_s - (points[i - 1] as number[])[0];
            const horizDistM   = Math.max(estSpeedMps * intervalSec, 1);
            gpsPt.inclineDegrees = Math.atan2(deltaAltM, horizDistM) * (180 / Math.PI);
          }

          gpsTrack.push(gpsPt);
        }
        if (hr > 0)                  heartRateData.push({ time: elapsed_s, value: hr });
        if (pace > 0 && pace < 1200) paceData.push({ time: elapsed_s, value: pace });
        if (alt_dm !== 0)            altitudeData.push({ time: elapsed_s, value: altM });
        if (cadence > 0)             cadenceData.push({ time: elapsed_s, value: cadence });
      }

      // Our splits are always calculated from the companion's own recorded
      // GPS/timeline. Never use Garmin Connect auto-laps or a total-time/total-
      // distance interpolation, both of which can produce identical bad splits.
      const kmSplits = computeKmSplitsFromGpsTrack(gpsTrack);

      // ── Recompute elevation gain from the altitude series ────────────────
      let computedAscent: number | null = null;
      if (altitudeData.length > 1) {
        // Anchor quantiser, same as both watch apps: the anchor only moves once a change
        // clears 5 m (GPS altitude noise is several metres), so a slow real climb builds up
        // against it while noise just oscillates around it. The old per-sample 0.3 m floor
        // banked noise as climb — worse the denser the track (Wear OS now samples every 5 s).
        const GPS_ALT_THRESHOLD_M = 5;
        let asc = 0;
        let anchor = altitudeData[0].value;
        for (let i = 1; i < altitudeData.length; i++) {
          const delta = altitudeData[i].value - anchor;
          if (delta > GPS_ALT_THRESHOLD_M) { asc += delta; anchor = altitudeData[i].value; }
          else if (delta < -GPS_ALT_THRESHOLD_M) { anchor = altitudeData[i].value; }
        }
        if (asc > 0) computedAscent = Math.round(asc * 10) / 10;
      }
      // Fall back to the watch-accumulated totalAscent which is computed
      // at full 250ms resolution and is therefore more accurate.
      const finalAscent = saneTotalAscent && saneTotalAscent > 0 ? saneTotalAscent : computedAscent;

      // ── Patch the run record ─────────────────────────────────────────────
      // The app record is canonical. Offline Garmin data fills genuine gaps but
      // never replaces existing phone GPS, pace, cadence, or km split series.
      //
      // GPS track: phone has richer data (per-point speed, HR, cadence, inclineDegrees from live
      //            GPS) EXCEPT when the phone GPS track has NO speed values — in that case the batch
      //            GPS (speed computed from 1000/pace) is better for map coloring.
      const _existingGpsRaw = (existingRun as any).gpsTrack;
      const hasExistingGps  = Array.isArray(_existingGpsRaw) && _existingGpsRaw.length > 0;
      // Does the existing GPS track have at least some points with speed? (needed for map coloring)
      const existingGpsHasSpeed = hasExistingGps &&
        (_existingGpsRaw as any[]).some((pt: any) => (pt.speed ?? pt.pace ?? null) != null && (pt.speed ?? pt.pace ?? 0) > 0);
      const shouldUpdateGps = !hasExistingGps && gpsTrack.length > 0;

      const _existingHrRaw      = (existingRun as any).heartRateData;
      const _existingPaceRaw    = (existingRun as any).paceData;
      const _existingCadRaw     = (existingRun as any).cadenceData;
      const _existingAltRaw     = (existingRun as any).altitudeData;

      // HR: prefer flat number[] (phone live data, 1 sample/sec) over object arrays.
      const hasExistingHr       = Array.isArray(_existingHrRaw)   && _existingHrRaw.length   > 0 && typeof _existingHrRaw[0]   !== 'object';

      const hasExistingPace = Array.isArray(_existingPaceRaw) && _existingPaceRaw.length > 0;
      const shouldUpdatePace = !hasExistingPace && paceData.length > 0;

      const hasExistingCadence = Array.isArray(_existingCadRaw) && _existingCadRaw.length > 0;
      const shouldUpdateCadence = !hasExistingCadence && cadenceData.length > 0;

      // Altitude: treat ANY object array ({time,value} or {km,value}) as absent so
      // the batch's GPS-based {time,value} series always replaces the kmSplits stub.
      const hasExistingAlt      = Array.isArray(_existingAltRaw)  && _existingAltRaw.length  > 0 && typeof _existingAltRaw[0]  !== 'object';
      const hasExistingKmSplits = Array.isArray((existingRun as any).kmSplits)      && (existingRun as any).kmSplits.length      > 0;

      const updatePayload: any = {
        gpsTrack:      shouldUpdateGps                              ? gpsTrack      : undefined,
        heartRateData: (!hasExistingHr       && heartRateData.length > 0) ? heartRateData : undefined,
        paceData:      shouldUpdatePace                             ? paceData      : undefined,
        altitudeData:  (!hasExistingAlt      && altitudeData.length  > 0) ? altitudeData  : undefined,
        cadenceData:   shouldUpdateCadence                          ? cadenceData   : undefined,
        kmSplits:      (!hasExistingKmSplits && kmSplits.length      > 0) ? kmSplits      : undefined,
      };

      // Log what was skipped / updated so it's easy to diagnose
      if (!shouldUpdateGps && hasExistingGps) {
        console.log(`[Offline Batch] Preserved existing GPS track (${_existingGpsRaw.length} pts, hasSpeed=${existingGpsHasSpeed}) — watch batch skipped`);
      } else if (shouldUpdateGps) {
        console.log(`[Offline Batch] Updating GPS track with batch data (${gpsTrack.length} pts) — existing had no speed values`);
      }
      if (hasExistingHr)          console.log(`[Offline Batch] Preserved existing HR data — watch batch skipped`);
      if (!shouldUpdatePace && _existingPaceRaw)  console.log(`[Offline Batch] Preserved canonical pace data (${(_existingPaceRaw as any[]).length} entries) — watch batch skipped`);
      if (!shouldUpdatePace && !_existingPaceRaw) { /* no existing, batch will write */ }
      if (shouldUpdatePace)       console.log(`[Offline Batch] Filling missing paceData with batch series (${paceData.length} pts)`);
      if (hasExistingAlt)         console.log(`[Offline Batch] Preserved existing altitude data — watch batch skipped`);
      if (!shouldUpdateCadence && _existingCadRaw) console.log(`[Offline Batch] Preserved canonical cadence data — watch batch skipped`);
      if (hasExistingKmSplits) console.log(`[Offline Batch] Preserved existing km splits — watch batch skipped`);

      // Max/min cadence were never written for watch runs. Fill them from the batch when the
      // run has none, whichever path created it.
      const batchCadValues = cadenceData.map(c => c.value).filter(v => v > 0 && v < 260);
      if (batchCadValues.length >= 5) {
        if ((existingRun as any).maxCadence == null) updatePayload.maxCadence = Math.round(Math.max(...batchCadValues));
        if ((existingRun as any).minCadence == null) updatePayload.minCadence = Math.round(Math.min(...batchCadValues));
        if ((existingRun as any).cadence == null) {
          updatePayload.cadence = Math.round(batchCadValues.reduce((s, v) => s + v, 0) / batchCadValues.length);
        }
      }

      if (finalAscent != null) {
        updatePayload.elevationGain = finalAscent;
        updatePayload.elevation     = finalAscent;
      }

      // The run row may predate this batch (created by session/end, or by the phone), in which
      // case nothing has recorded the watch build yet.
      if (watchAppVersion && !existingRun.watchAppVersion) {
        updatePayload.watchAppVersion = watchAppVersion;
      }

      // Filter out undefined values so we only update fields where batch data should be used
      const cleanedPayload = Object.fromEntries(
        Object.entries(updatePayload).filter(([_, v]) => v !== undefined)
      );

      if (Object.keys(cleanedPayload).length > 0) {
        await db.update(runs).set(cleanedPayload).where(eq(runs.id, existingRun.id));
      }

      console.log(`[Offline Batch] Session ${sessionId}: ${points.length} pts → GPS:${gpsTrack.length} HR:${heartRateData.length} pace:${paceData.length} alt:${altitudeData.length} splits:${kmSplits.length}`);
      // Include runId so the watch can forward it to the phone app for the sync notification deep link
      res.json({ success: true, runId: existingRun.id, points: points.length, gpsPoints: gpsTrack.length, splits: kmSplits.length });

    } catch (error: any) {
      console.error("[Offline Batch] Error:", error);
      res.status(500).json({ error: "Failed to process offline batch" });
    }
  });

  // Get active session data (for phone app to read real-time data)
  app.get("/api/garmin-companion/session/:sessionId/data", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { sessionId } = req.params;
      const { since } = req.query; // Timestamp to get data since (for incremental updates)
      
      let query = db.select().from(garminRealtimeData)
        .where(eq(garminRealtimeData.sessionId, sessionId))
        .orderBy(garminRealtimeData.timestamp);
      
      if (since) {
        const sinceDate = new Date(since as string);
        query = db.select().from(garminRealtimeData)
          .where(and(
            eq(garminRealtimeData.sessionId, sessionId),
            sql`timestamp > ${sinceDate}`
          ))
          .orderBy(garminRealtimeData.timestamp);
      }
      
      const dataPoints = await query.limit(1000);
      
      res.json({ dataPoints, count: dataPoints.length });
    } catch (error: any) {
      console.error("Get companion data error:", error);
      res.status(500).json({ error: "Failed to get session data" });
    }
  });
  
  // Get latest data point for a session (for real-time display)
  app.get("/api/garmin-companion/session/:sessionId/latest", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { sessionId } = req.params;
      
      const [latest] = await db.select().from(garminRealtimeData)
        .where(eq(garminRealtimeData.sessionId, sessionId))
        .orderBy(sql`timestamp DESC`)
        .limit(1);
      
      const [session] = await db.select().from(garminCompanionSessions)
        .where(eq(garminCompanionSessions.sessionId, sessionId))
        .limit(1);
      
      res.json({ latest, session });
    } catch (error: any) {
      console.error("Get latest companion data error:", error);
      res.status(500).json({ error: "Failed to get latest data" });
    }
  });
  
  // Get the user's single most-recent active companion session (used by the phone apps to
  // deterministically link an in-progress watch session to the run being tracked/uploaded —
  // Android's ApiService.getGarminCompanionSession() and iOS's APIService.getGarminCompanionSession()
  // both call this exact path/shape).
  app.get("/api/garmin-companion/session/active", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;

      // Only a session started in the last 12 h counts as live. A session the watch never
      // ended stays "active" indefinitely (one from a 2026-09-20 race was still active on
      // 10-01); handing that back meant the next phone upload carried its ID and POST /api/runs
      // Case 2 merged the new run's data into the old session's run.
      const twelveHoursAgo = new Date(Date.now() - 12 * 60 * 60 * 1000);
      const [session] = await db.select().from(garminCompanionSessions)
        .where(and(
          eq(garminCompanionSessions.userId, userId),
          eq(garminCompanionSessions.status, "active"),
          gte(garminCompanionSessions.startedAt, twelveHoursAgo)
        ))
        .orderBy(sql`started_at DESC`)
        .limit(1);

      res.json({ session: session ?? null, has_active_session: !!session });
    } catch (error: any) {
      console.error("Get active companion session error:", error);
      res.status(500).json({ error: "Failed to get active session" });
    }
  });

  // Get the user's single most-recent companion session regardless of status, for phone-side
  // OS-kill recovery: after ColorOS (or any OEM) kills and respawns RunTrackingService mid-run,
  // the phone has lost all in-memory run state, but the watch tracks independently via the
  // Garmin Connect relay and may still be actively running, may be paused, or may have already
  // finished and saved its own run. This lets the phone recover real state and either reattach
  // to a live session or hand off to an already-saved run, instead of finalizing a truncated
  // partial run and creating a duplicate/fragmented history entry (see
  // RunTrackingService.handleNullIntentRespawn on Android).
  //
  // Deliberately a separate endpoint from /session/active (which only ever returns 'active' rows
  // and is used by the normal "Prepare for Watch" companion-session-ID caching flow) — widening
  // that endpoint's status filter would risk it picking up a stale abandoned/completed session
  // during normal operation.
  app.get("/api/garmin-companion/session/recoverable", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const sixHoursAgo = new Date(Date.now() - 6 * 60 * 60 * 1000);

      const [session] = await db.select().from(garminCompanionSessions)
        .where(and(
          eq(garminCompanionSessions.userId, userId),
          gte(garminCompanionSessions.startedAt, sixHoursAgo),
        ))
        .orderBy(sql`started_at DESC`)
        .limit(1);

      if (!session) {
        return res.json({ session: null, latest: null });
      }

      // Only bother fetching a live data point for a session the phone might actually reattach
      // to — a completed/abandoned session's summary stats already live on the session row itself.
      let latest: typeof garminRealtimeData.$inferSelect | null = null;
      if (session.status === "active" || session.status === "paused") {
        const [latestPoint] = await db.select().from(garminRealtimeData)
          .where(eq(garminRealtimeData.sessionId, session.sessionId))
          .orderBy(sql`timestamp DESC`)
          .limit(1);
        latest = latestPoint ?? null;
      }

      res.json({ session, latest });
    } catch (error: any) {
      console.error("Get recoverable companion session error:", error);
      res.status(500).json({ error: "Failed to get recoverable session" });
    }
  });

  // Get user's active companion sessions
  app.get("/api/garmin-companion/sessions/active", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      
      const sessions = await db.select().from(garminCompanionSessions)
        .where(and(
          eq(garminCompanionSessions.userId, userId),
          eq(garminCompanionSessions.status, "active")
        ))
        .orderBy(sql`started_at DESC`);
      
      res.json({ sessions });
    } catch (error: any) {
      console.error("Get active sessions error:", error);
      res.status(500).json({ error: "Failed to get active sessions" });
    }
  });
  
  // ==================== ADMIN ENDPOINTS ====================

  /**
   * POST /api/admin/garmin-watch-app/broadcast-update
   *
   * Sends a push notification + in-app message to every user who has the
   * Garmin Connect IQ watch companion app installed, directing them to update.
   *
   * Security: requires the ADMIN_API_KEY environment variable to be set and
   * passed via the X-Admin-Key header (or admin_key query param).
   *
   * Body:
   *   version      (required) e.g. "2.4.0"
   *   releaseNote  (optional) short description of what's new
   *   storeUrl     (optional) defaults to the Connect IQ listing URL
   *   dryRun       (optional, boolean) if true, returns the target list without sending
   */
  app.post("/api/admin/garmin-watch-app/broadcast-update", async (req: Request, res: Response) => {
    try {
      // ── Admin authentication ─────────────────────────────────────────────────
      const adminKey = process.env.ADMIN_API_KEY;
      if (!adminKey) {
        return res.status(503).json({ error: "Admin API not configured on this server" });
      }

      const providedKey =
        req.headers["x-admin-key"] ||
        req.query["admin_key"] ||
        req.body?.adminKey;

      if (providedKey !== adminKey) {
        console.warn("[Admin] Unauthorized broadcast-update attempt from", req.ip);
        return res.status(401).json({ error: "Unauthorized — invalid admin key" });
      }

      // ── Payload ──────────────────────────────────────────────────────────────
      const {
        version,
        releaseNote,
        dryRun = false,
        // Default Connect IQ store URL for Ai Run Coach
        storeUrl = "https://apps.garmin.com/en-NZ/apps/91452a05-d077-4707-a9a3-0e98277f6017",
      } = req.body;

      if (!version) {
        return res.status(400).json({ error: "version is required (e.g. '2.4.0')" });
      }

      // ── Dry-run: just return who would be targeted ───────────────────────────
      if (dryRun) {
        const targets = await db
          .select({ id: users.id, email: users.email, hasFcm: users.fcmToken })
          .from(users)
          .where(eq(users.hasGarminWatchApp as any, true));

        return res.json({
          dryRun: true,
          version,
          storeUrl,
          targeted: targets.length,
          withFcmToken: targets.filter((u) => !!u.hasFcm).length,
          withoutFcmToken: targets.filter((u) => !u.hasFcm).length,
          users: targets.map((u) => ({ id: u.id, email: u.email, hasFcm: !!u.hasFcm })),
        });
      }

      // ── Live broadcast ────────────────────────────────────────────────────────
      const { broadcastGarminWatchAppUpdate } = await import("./notification-service");
      const results = await broadcastGarminWatchAppUpdate(version, releaseNote || "", storeUrl);

      console.log(
        `[Admin] Garmin watch app broadcast v${version} complete — ` +
        `targeted: ${results.targeted}, push sent: ${results.pushSent}, in-app: ${results.inAppSent}`
      );

      res.json({
        success: true,
        version,
        storeUrl,
        targeted: results.targeted,
        pushSent: results.pushSent,
        pushFailed: results.pushFailed,
        inAppSent: results.inAppSent,
        message: `Broadcast sent to ${results.targeted} Garmin watch app users (${results.pushSent} push, ${results.inAppSent} in-app)`,
      });
    } catch (error: any) {
      console.error("[Admin] Garmin broadcast-update error:", error);
      res.status(500).json({ error: "Broadcast failed", details: error?.message });
    }
  });

  /**
   * POST /api/admin/android-app/broadcast-update
   *
   * Sends a push notification + in-app message to all Android app users,
   * directing them to update from the Google Play Store.
   *
   * Security: requires ADMIN_API_KEY via X-Admin-Key header.
   *
   * Body:
   *   version      (required) e.g. "1.4.3"
   *   releaseNote  (optional) what's new in this version
   *   dryRun       (optional, boolean) if true, returns the target list without sending
   */
  app.post("/api/admin/android-app/broadcast-update", async (req: Request, res: Response) => {
    try {
      // ── Admin authentication ─────────────────────────────────────────────────
      const adminKey = process.env.ADMIN_API_KEY;
      if (!adminKey) {
        return res.status(503).json({ error: "Admin API not configured on this server" });
      }

      const providedKey =
        req.headers["x-admin-key"] ||
        req.query["admin_key"] ||
        req.body?.adminKey;

      if (providedKey !== adminKey) {
        console.warn("[Admin] Unauthorized android-app broadcast-update attempt from", req.ip);
        return res.status(401).json({ error: "Unauthorized — invalid admin key" });
      }

      // ── Payload ──────────────────────────────────────────────────────────────
      const {
        version,
        title = `🚀 Ai Run Coach v${version} Available`,
        releaseNote,
        dryRun = false,
      } = req.body;

      if (!version) {
        return res.status(400).json({ error: "version is required (e.g. '1.4.3')" });
      }

      // ── Dry-run: just return who would be targeted ───────────────────────────
      if (dryRun) {
        const targets = await db
          .select({ id: users.id, email: users.email, hasFcm: users.fcmToken })
          .from(users)
          .where(users.fcmToken);

        return res.json({
          dryRun: true,
          version,
          targeted: targets.length,
          withFcmToken: targets.filter((u) => !!u.hasFcm).length,
          users: targets.map((u) => ({ id: u.id, email: u.email, hasFcm: !!u.hasFcm })),
        });
      }

      // ── Live broadcast ────────────────────────────────────────────────────────
      const { broadcastAndroidAppUpdate } = await import("./notification-service");
      const results = await broadcastAndroidAppUpdate(version, title, releaseNote || "");

      console.log(
        `[Admin] Android app broadcast v${version} complete — ` +
        `targeted: ${results.targeted}, push sent: ${results.pushSent}, in-app: ${results.inAppSent}`
      );

      res.json({
        success: true,
        version,
        title,
        targeted: results.targeted,
        pushSent: results.pushSent,
        pushFailed: results.pushFailed,
        inAppSent: results.inAppSent,
        message: `Broadcast sent to ${results.targeted} Android app users (${results.pushSent} push, ${results.inAppSent} in-app)`,
      });
    } catch (error: any) {
      console.error("[Admin] Android app broadcast-update error:", error);
      res.status(500).json({ error: "Broadcast failed", details: error?.message });
    }
  });

  /**
   * POST /api/admin/garmin-watch-app/send-to-device
   *
   * Sends a Garmin watch app update notification to a single device (by FCM token).
   * Useful for testing before broadcasting to all users.
   *
   * Security: requires ADMIN_API_KEY via X-Admin-Key header.
   *
   * Body:
   *   fcmToken     (required) the FCM token of the device
   *   version      (required) e.g. "2.4.1"
   *   releaseNote  (optional) what's new in this version
   *   storeUrl     (optional) defaults to the Connect IQ listing URL
   */
  app.post("/api/admin/garmin-watch-app/send-to-device", async (req: Request, res: Response) => {
    try {
      // ── Admin authentication ─────────────────────────────────────────────────
      const adminKey = process.env.ADMIN_API_KEY;
      if (!adminKey) {
        return res.status(503).json({ error: "Admin API not configured on this server" });
      }

      const providedKey =
        req.headers["x-admin-key"] ||
        req.query["admin_key"] ||
        req.body?.adminKey;

      if (providedKey !== adminKey) {
        console.warn("[Admin] Unauthorized send-to-device attempt from", req.ip);
        return res.status(401).json({ error: "Unauthorized — invalid admin key" });
      }

      // ── Payload ──────────────────────────────────────────────────────────────
      const {
        fcmToken,
        version,
        releaseNote,
        storeUrl = "https://apps.garmin.com/en-NZ/apps/91452a05-d077-4707-a9a3-0e98277f6017",
      } = req.body;

      if (!fcmToken || !fcmToken.trim()) {
        return res.status(400).json({ error: "fcmToken is required" });
      }

      if (!version || !version.trim()) {
        return res.status(400).json({ error: "version is required (e.g. '2.4.1')" });
      }

      // ── Send via Firebase ────────────────────────────────────────────────────
      const { sendFirebasePushToToken } = await import("./notification-service");

      const title = `⌚ Garmin Watch App v${version} Available`;
      const body = releaseNote || `A new version of the Ai Run Coach watch app is ready. Tap to update on your Garmin.`;

      try {
        const messageId = await sendFirebasePushToToken(fcmToken, title, body, {
          type: "garmin_watch_update",
          version,
          releaseNote: body,
          storeUrl,
          action: "open_connect_iq_store",
          timestamp: new Date().toISOString(),
        });

        console.log(`[Admin] Garmin watch app v${version} sent to device: ${messageId}`);

        res.json({
          success: true,
          version,
          storeUrl,
          messageId,
          message: `Notification sent to device (v${version})`,
        });
      } catch (firebaseErr: any) {
        console.error("[Admin] Firebase send error:", firebaseErr);
        res.status(400).json({
          error: "Failed to send notification",
          details: firebaseErr?.message || "Firebase error",
        });
      }
    } catch (error: any) {
      console.error("[Admin] Send-to-device error:", error);
      res.status(500).json({ error: "Request failed", details: error?.message });
    }
  });

  /**
   * GET /api/admin/garmin-watch-app/users
   * Returns all users who have the Garmin watch app installed.
   */
  app.get("/api/admin/garmin-watch-app/users", async (req: Request, res: Response) => {
    try {
      const adminKey = process.env.ADMIN_API_KEY;
      if (!adminKey) return res.status(503).json({ error: "Admin API not configured" });

      const providedKey = req.headers["x-admin-key"] || req.query["admin_key"];
      if (providedKey !== adminKey) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const watchUsers = await db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          hasFcmToken: users.fcmToken,
          firstSeen: users.garminWatchAppFirstSeenAt,
          lastSeen: users.garminWatchAppLastSeenAt,
          appVersion: users.garminWatchAppVersion,
        })
        .from(users)
        .where(eq(users.hasGarminWatchApp as any, true))
        .orderBy(desc(users.garminWatchAppLastSeenAt as any));

      res.json({
        total: watchUsers.length,
        withFcmToken: watchUsers.filter((u) => !!u.hasFcmToken).length,
        users: watchUsers.map((u) => ({
          ...u,
          hasFcmToken: !!u.hasFcmToken,
        })),
      });
    } catch (error: any) {
      console.error("[Admin] Get Garmin watch users error:", error);
      res.status(500).json({ error: "Failed to fetch users" });
    }
  });

  /**
   * POST /api/admin/app-update/broadcast
   *
   * Sends an app update notification to all Android users.
   * Uses Firebase Cloud Messaging to deliver push notifications + in-app messages.
   *
   * Security: requires ADMIN_API_KEY (via X-Admin-Key header or admin_key param)
   *
   * Body:
   *   version      (required) e.g. "1.4.3"
   *   title        (required) e.g. "Critical Update"
   *   releaseNote  (required) e.g. "Please update to fix login issues"
   *   dryRun       (optional, boolean) if true, just returns target count
   */
  app.post("/api/admin/app-update/broadcast", async (req: Request, res: Response) => {
    try {
      // ── Admin authentication ─────────────────────────────────��───────────────
      const adminKey = process.env.ADMIN_API_KEY;
      if (!adminKey) {
        return res.status(503).json({ error: "Admin API not configured on this server" });
      }

      const providedKey =
        req.headers["x-admin-key"] ||
        req.query["admin_key"] ||
        req.body?.adminKey;

      if (providedKey !== adminKey) {
        console.warn("[Admin] Unauthorized app-update broadcast attempt from", req.ip);
        return res.status(401).json({ error: "Unauthorized — invalid admin key" });
      }

      // ── Payload ──────────────────────────────────────────────────────────────
      const {
        version,
        title,
        releaseNote,
        dryRun = false,
      } = req.body;

      if (!version) {
        return res.status(400).json({ error: "version is required (e.g. '1.4.3')" });
      }
      if (!title) {
        return res.status(400).json({ error: "title is required (e.g. 'Critical Update')" });
      }
      if (!releaseNote) {
        return res.status(400).json({ error: "releaseNote is required (e.g. 'Please update to fix login issues')" });
      }

      // ── Dry-run: just return who would be targeted ───────────────────────────
      if (dryRun) {
        const allUsers = await db
          .select({ id: users.id, email: users.email, hasFcm: users.fcmToken })
          .from(users);

        return res.json({
          dryRun: true,
          version,
          title,
          releaseNote,
          targeted: allUsers.length,
          withFcmToken: allUsers.filter((u) => !!u.hasFcm).length,
          withoutFcmToken: allUsers.filter((u) => !u.hasFcm).length,
        });
      }

      // ── Live broadcast ──────────────���─────────────────────────────────────────
      const { broadcastAndroidAppUpdate } = await import("./notification-service");
      const results = await broadcastAndroidAppUpdate(version, title, releaseNote);

      console.log(
        `[Admin] Android app update broadcast v${version} complete — ` +
        `targeted: ${results.targeted}, push sent: ${results.pushSent}, in-app: ${results.inAppSent}`
      );

      res.json({
        success: true,
        version,
        title,
        releaseNote,
        targeted: results.targeted,
        pushSent: results.pushSent,
        pushFailed: results.pushFailed,
        inAppSent: results.inAppSent,
        message: `Broadcast sent to ${results.targeted} Android users (${results.pushSent} push, ${results.inAppSent} in-app)`,
      });
    } catch (error: any) {
      console.error("[Admin] App update broadcast error:", error);
      res.status(500).json({ error: "Broadcast failed", details: error?.message });
    }
  });

  // ==================== ANDROID V2 ENDPOINTS ====================

  // Update coach settings
  app.put("/api/users/:id/coach-settings", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      const { 
        coachName, coachGender, coachAccent, coachTone,
        // In-Run AI Coaching feature preferences
        coachPaceEnabled, coachNavigationEnabled, coachElevationEnabled,
        coachHeartRateEnabled, coachCadenceStrideEnabled, coachKmSplitsEnabled,
        coachStruggleEnabled, coachMotivationalEnabled, coachHalfKmCheckInEnabled,
        coachKmSplitIntervalKm
      } = req.body;
      
      // Verify user is updating their own settings
      if (req.user?.userId !== id) {
        return res.status(403).json({ error: "Forbidden" });
      }
      
      // Validate inputs — must match all options the Android/iOS apps offer
      const validGenders = ['male', 'female'];
      // The nine accents both apps offer (server/polly-service.ts VOICES), plus older values
      // still saved on some accounts. Indian, South African and Singaporean were added to the
      // apps on 2026-12-01 but not here, so choosing one failed with a 400 (Ravi, 2026-12-15).
      const validAccents = [
        'British', 'American', 'Australian', 'Irish', 'Scottish', 'New Zealand',
        'Indian', 'South African', 'Singaporean',
        'Canadian', 'Welsh', 'Caribbean', 'Scandinavian'
      ];
      const validTones = [
        'Energetic', 'Motivational', 'Friendly', 'Instructive', 'Tough Love',
        'Analytical', 'Zen', 'Playful', 'Factual', 'Abrupt'
      ];
      
      if (coachGender && !validGenders.includes(coachGender.toLowerCase())) {
        return res.status(400).json({ error: 'Invalid coach gender' });
      }
      
      // "south_african", "South African" and "south african" are the same accent.
      const accentKey = (v: string) => v.trim().toLowerCase().replace(/[\s_-]+/g, " ");
      if (coachAccent && !validAccents.some(a => accentKey(a) === accentKey(String(coachAccent)))) {
        return res.status(400).json({ error: `Invalid coach accent: ${coachAccent}. Valid options: ${validAccents.join(', ')}` });
      }
      
      const normalizedTone = coachTone?.toLowerCase();
      if (coachTone && !validTones.some(t => t.toLowerCase() === normalizedTone)) {
        return res.status(400).json({ error: `Invalid coach tone: ${coachTone}. Valid options: ${validTones.join(', ')}` });
      }
      
      if (coachKmSplitIntervalKm !== undefined) {
        const validIntervals = [1, 2, 3, 5, 10];
        if (!validIntervals.includes(coachKmSplitIntervalKm)) {
          return res.status(400).json({ error: `Invalid km split interval: ${coachKmSplitIntervalKm}. Valid options: ${validIntervals.join(', ')}` });
        }
      }
      
      // Build update object — only include fields that were actually sent
      const updateData: any = {};
      if (coachName !== undefined) updateData.coachName = coachName;
      if (coachGender !== undefined) updateData.coachGender = coachGender;
      if (coachAccent !== undefined) updateData.coachAccent = coachAccent;
      if (coachTone !== undefined) updateData.coachTone = coachTone;
      // Coaching feature toggles
      if (coachPaceEnabled !== undefined) updateData.coachPaceEnabled = coachPaceEnabled;
      if (coachNavigationEnabled !== undefined) updateData.coachNavigationEnabled = coachNavigationEnabled;
      if (coachElevationEnabled !== undefined) updateData.coachElevationEnabled = coachElevationEnabled;
      if (coachHeartRateEnabled !== undefined) updateData.coachHeartRateEnabled = coachHeartRateEnabled;
      if (coachCadenceStrideEnabled !== undefined) updateData.coachCadenceStrideEnabled = coachCadenceStrideEnabled;
      if (coachKmSplitsEnabled !== undefined) updateData.coachKmSplitsEnabled = coachKmSplitsEnabled;
      if (coachStruggleEnabled !== undefined) updateData.coachStruggleEnabled = coachStruggleEnabled;
      if (coachMotivationalEnabled !== undefined) updateData.coachMotivationalEnabled = coachMotivationalEnabled;
      if (coachHalfKmCheckInEnabled !== undefined) updateData.coachHalfKmCheckInEnabled = coachHalfKmCheckInEnabled;
      if (coachKmSplitIntervalKm !== undefined) updateData.coachKmSplitIntervalKm = coachKmSplitIntervalKm;
      
      // Update user
      const updatedUser = await storage.updateUser(id, updateData);
      
      if (!updatedUser) {
        return res.status(404).json({ error: 'User not found' });
      }
      
      const userWithoutPassword = toClientUser(updatedUser);
      res.json(userWithoutPassword);
    } catch (error: any) {
      console.error("Update coach settings error:", error);
      res.status(500).json({ error: "Failed to update coach settings" });
    }
  });

  // Get friends list (Android format)
  app.get("/api/friends/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userId } = req.params;
      const { status } = req.query;
      
      // Verify user is requesting their own friends
      if (req.user?.userId !== userId) {
        return res.status(403).json({ error: "Forbidden" });
      }
      
      const friendUsers = await storage.getFriends(userId);
      
      const friends = friendUsers.map(f => ({
        id: f.id,
        name: f.name,
        email: f.email,
        profilePic: f.profilePic,
        fitnessLevel: f.fitnessLevel,
        distanceScale: f.distanceScale
      }));
      
      res.json(friends);
    } catch (error: any) {
      console.error("Get friends error:", error);
      res.status(500).json({ error: "Failed to get friends" });
    }
  });

  // Add a friend
  app.post("/api/friends/:userId/add", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userId } = req.params;
      const { friendId } = req.body;
      
      // Verify user is adding to their own friends list
      if (req.user?.userId !== userId) {
        return res.status(403).json({ error: "Forbidden" });
      }
      
      // Can't add self
      if (userId === friendId) {
        return res.status(400).json({ error: "Cannot add yourself as a friend" });
      }
      
      // Check if friend user exists
      const friendUser = await storage.getUser(friendId);
      if (!friendUser) {
        return res.status(404).json({ error: "User not found" });
      }
      
      // Check if friendship already exists
      const existingFriends = await storage.getFriends(userId);
      if (existingFriends.some(f => f.id === friendId)) {
        return res.status(409).json({ error: "Friendship already exists" });
      }
      
      // Add friend (bidirectional)
      await storage.addFriend(userId, friendId);
      await storage.addFriend(friendId, userId); // Mutual friendship
      
      // Return friend details
      const { password: _, ...friendWithoutPassword } = friendUser;
      res.status(201).json({
        id: friendUser.id,
        name: friendUser.name,
        email: friendUser.email,
        profilePicUrl: friendUser.profilePic,
        subscriptionTier: friendUser.subscriptionTier || 'free',
        friendshipStatus: 'accepted',
        friendsSince: new Date().toISOString()
      });
    } catch (error: any) {
      console.error("Add friend error:", error);
      res.status(500).json({ error: "Failed to add friend" });
    }
  });

  // Remove a friend
  // Mark ready to start
  app.post("/api/group-runs/:groupRunId/ready", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { groupRunId } = req.params;
      const userId = req.user!.userId;

      await db.update(groupRunParticipants)
        .set({ readyToStart: true })
        .where(and(eq(groupRunParticipants.groupRunId, groupRunId), eq(groupRunParticipants.userId, userId)));

      const gr = await storage.getGroupRun(groupRunId);
      res.json(await buildGroupRunResponse(gr!.id, userId));
    } catch (error: any) {
      console.error("Ready to start error:", error);
      res.status(500).json({ error: "Failed to mark ready" });
    }
  });

  // Organiser starts the group run
  app.post("/api/group-runs/:groupRunId/start", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { groupRunId } = req.params;
      const userId = req.user!.userId;

      const gr = await storage.getGroupRun(groupRunId);
      if (!gr) return res.status(404).json({ error: 'Group run not found' });
      if (gr.hostUserId !== userId) return res.status(403).json({ error: 'Only the organiser can start the run' });

      await db.update(groupRuns).set({ status: 'active', startedAt: new Date() })
        .where(eq(groupRuns.id, groupRunId));

      // Notify all participants who haven't declined that the organiser has prepared the run.
      // This previously lived only in a duplicate /start registration further down the file
      // (added by 6a4e3b5, "Add push notifications when organiser starts a group run") that a
      // later, earlier-registered duplicate silently shadowed — Express resolves duplicate
      // route registrations by first-match, with no warning, so this regressed with no error
      // anywhere. Restored here in the handler that's actually live, using this file's schema
      // field names (gr.title, not the dead duplicate's gr.runName).
      try {
        const organiser = await storage.getUser(userId);
        const organiserName = organiser?.name || "The organiser";
        const runName = gr.title || "a group run";

        const participants = await db
          .select({ userId: groupRunParticipants.userId, invitationStatus: groupRunParticipants.invitationStatus })
          .from(groupRunParticipants)
          .where(and(
            eq(groupRunParticipants.groupRunId, groupRunId),
            inArray(groupRunParticipants.invitationStatus, ["accepted", "pending"])
          ));

        const notificationService = await import("./notification-service");
        for (const participant of participants) {
          if (participant.userId === userId) continue; // don't notify the organiser themselves
          await notificationService.sendFirebasePush(
            participant.userId,
            `${organiserName} is ready to run! 🏃`,
            `The group run "${runName}" is ready to start. Tap to join!`,
            { type: "group_run_started", groupRunId, runName, organiserName }
          );
        }
        console.log(`[Group Run Start] Sent notifications to ${participants.length} participants for group run ${groupRunId}`);
      } catch (notifError: any) {
        console.warn(`[Group Run Start] Failed to send notifications for group run ${groupRunId}:`, notifError.message);
        // Don't fail the request if notifications fail — the run start is still valid.
      }

      const updated = await storage.getGroupRun(groupRunId);
      res.json(await buildGroupRunResponse(updated!.id, userId));
    } catch (error: any) {
      console.error("Start group run error:", error);
      res.status(500).json({ error: "Failed to start group run" });
    }
  });

  // Link individual run session to group run after completion
  /**
   * Links a finished run to its group-run participant row and, if that was the last accepted
   * participant, marks the group run completed. Called from POST /api/runs whenever an upload
   * carries groupRunId (every dedupe outcome + fresh insert) and from POST /complete below.
   *
   * Server-side because client-driven linking was the single biggest reason participants
   * vanished from results: Android only called /complete from the Run Summary screen (never
   * opened → never linked), iOS sent the wrong key (`run_id`) so its /complete linked nothing,
   * and watch/companion-created runs never went through either client path. Any of those left
   * `participants.runId` null → "Still running…" forever and the group never completing.
   *
   * Idempotent: a participant already linked to this run is left alone; a participant linked
   * to a different run (a re-upload/dup) is not overwritten.
   */
  async function linkRunToGroupRun(groupRunId: string, userId: string, runId: string): Promise<void> {
    try {
      const [participant] = await db.select().from(groupRunParticipants)
        .where(and(eq(groupRunParticipants.groupRunId, groupRunId), eq(groupRunParticipants.userId, userId)))
        .limit(1);
      if (!participant) {
        console.warn(`[GroupRun] ${userId} uploaded run ${runId} with groupRunId=${groupRunId} but isn't a participant — not linking`);
        return;
      }
      if (participant.runId && participant.runId !== runId) {
        console.log(`[GroupRun] participant ${userId} already linked to run ${participant.runId} — keeping it`);
        return;
      }

      // completedAt is what every client uses to distinguish a finished participant from one
      // still running (confirmed: Android's GroupRunDetailScreenEnhanced.kt checks it).
      if (!participant.runId) {
        await db.update(groupRunParticipants)
          .set({ runId, completedAt: new Date() })
          .where(and(eq(groupRunParticipants.groupRunId, groupRunId), eq(groupRunParticipants.userId, userId)));
      }
      // Stamp the run so GET /api/group-runs/by-run/:runId can find it.
      await db.update(runs).set({ groupRunId }).where(eq(runs.id, runId));

      const allAccepted = await db.select().from(groupRunParticipants)
        .where(and(eq(groupRunParticipants.groupRunId, groupRunId), eq(groupRunParticipants.invitationStatus, 'accepted')));
      if (allAccepted.length > 0 && allAccepted.every(p => !!p.runId)) {
        await db.update(groupRuns).set({ status: 'completed', completedAt: new Date() })
          .where(eq(groupRuns.id, groupRunId));
        console.log(`[GroupRun] ${groupRunId} — all ${allAccepted.length} accepted participants finished; marked completed`);
      }
    } catch (err) {
      console.error(`[GroupRun] Failed to link run ${runId} to group ${groupRunId} (non-fatal):`, err);
    }
  }

  // A participant's app started recording this group run. Called by both apps when the
  // session actually begins (phone start or watch start), so the in-run panel and the
  // group detail can show who is genuinely recording — "ready" only meant someone tapped
  // a button on the detail screen. First start wins (a resumed/restarted session keeps it).
  app.post("/api/group-runs/:groupRunId/started", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { groupRunId } = req.params;
      const userId = req.user!.userId;
      const gr = await storage.getGroupRun(groupRunId);
      if (!gr) return res.status(404).json({ error: 'Group run not found' });

      const updated = await db.update(groupRunParticipants)
        .set({ startedAt: sql`COALESCE(${groupRunParticipants.startedAt}, NOW())`, readyToStart: true })
        .where(and(
          eq(groupRunParticipants.groupRunId, groupRunId),
          eq(groupRunParticipants.userId, userId),
          eq(groupRunParticipants.invitationStatus, 'accepted'),
        ))
        .returning({ id: groupRunParticipants.id });
      if (updated.length === 0) return res.status(403).json({ error: 'Not an accepted participant in this group run' });

      res.json(await buildGroupRunResponse(groupRunId, userId));
    } catch (error: any) {
      console.error("Group run started error:", error);
      res.status(500).json({ error: "Failed to record group run start" });
    }
  });

  app.post("/api/group-runs/:groupRunId/complete", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { groupRunId } = req.params;
      // Accept both spellings — iOS historically posted `run_id`, which silently linked nothing.
      const body = req.body as { runId?: string; run_id?: string };
      const runId = body.runId ?? body.run_id;
      const userId = req.user!.userId;

      if (runId) {
        await linkRunToGroupRun(groupRunId, userId, runId);
      } else {
        // No run to link (e.g. a manual "mark done") — still record completion so the
        // participant stops showing as running.
        await db.update(groupRunParticipants)
          .set({ completedAt: new Date() })
          .where(and(eq(groupRunParticipants.groupRunId, groupRunId), eq(groupRunParticipants.userId, userId)));
      }

      const gr = await storage.getGroupRun(groupRunId);
      res.json(await buildGroupRunResponse(gr!.id, userId));
    } catch (error: any) {
      console.error("Complete group run error:", error);
      res.status(500).json({ error: "Failed to complete group run" });
    }
  });

  // Get group run comparison results (for post-run summary)
  app.get("/api/group-runs/:groupRunId/results", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { groupRunId } = req.params;
      const userId = req.user!.userId;

      const gr = await storage.getGroupRun(groupRunId);
      if (!gr) return res.status(404).json({ error: 'Group run not found' });

      const everyone = await db.select().from(groupRunParticipants)
        .where(eq(groupRunParticipants.groupRunId, groupRunId));
      // Results carry every runner's full run record — only people in the group see them.
      if (gr.hostUserId !== userId && !everyone.some(p => p.userId === userId)) {
        return res.status(403).json({ error: 'Not a participant in this group run' });
      }
      const allParticipants = everyone.filter(p => p.invitationStatus === 'accepted');

      const loaded = await Promise.all(
        allParticipants.map(async (p) => {
          const u = await storage.getUser(p.userId);
          let runData: any = null;
          if (p.runId) {
            try { runData = await storage.getRun(p.runId); } catch {}
          }
          return { p, u, runData };
        })
      );
      const byUser = new Map(loaded.map(l => [l.p.userId, l]));

      // One ordering for the table and the AI debrief — see group-run-results.ts.
      const ranked = rankGroupResults(
        loaded.map(({ p, runData }) => ({
          userId: p.userId,
          rawDistance: runData ? (runData.distance ?? 0) : null,
          rawDuration: runData ? (runData.duration ?? 0) : null,
          startedAt: p.startedAt ?? null,
          completedAt: p.completedAt ?? null,
        })),
        gr.targetDistance,
      );

      const responseResults = ranked.map((r) => {
        const { p, u, runData } = byUser.get(r.userId)!;
        // Full run record, shaped via the same transformRunForAndroid() used by
        // GET /api/runs/:id — Android's GroupRunParticipantResult.runSession deserializes
        // with Gson field-name matching, so it needs that endpoint's field names/units
        // (meters, milliseconds), not the raw DB row. averagePace is replaced with the
        // pace recomputed from distance/duration so every row is computed the same way
        // whichever device recorded it.
        const runSession = runData ? transformRunForAndroid(runData) : null;
        if (runSession && r.pace) runSession.averagePace = r.pace;
        return {
          userId: p.userId,
          userName: u?.name || 'Unknown',
          profilePic: u?.profilePic || null,
          runId: p.runId || null,
          completedAt: p.completedAt?.toISOString() || null,
          startedAt: p.startedAt?.toISOString() || null,
          isCurrentUser: p.userId === userId,
          status: r.status,
          rank: r.rank,
          distanceKm: r.distanceKm,
          durationSeconds: r.durationSeconds,
          paceSecondsPerKm: r.paceSecondsPerKm != null ? Math.round(r.paceSecondsPerKm) : null,
          coveredTargetDistance: r.coveredTargetDistance,
          runSession,
          // Curated subset — iOS's GroupRunParticipantResult.stats still decodes this
          // shape as a fallback, so it's kept populated (normalised units: km, seconds).
          stats: runData ? {
            distance: r.distanceKm ?? 0,
            duration: r.durationSeconds ?? 0,
            avg_pace: r.pace ?? runData.avgPace ?? null,
            avg_heart_rate: runData.avgHeartRate || null,
            calories: runData.calories || null,
            avg_cadence: runData.cadence || null,
            total_elevation_gain: runData.elevationGain || null,
          } : null,
        };
      });

      res.json({
        groupRunId,
        groupRunName: gr.title,
        targetDistanceKm: gr.targetDistance ?? null,
        finishedCount: ranked.filter(r => r.status === 'finished').length,
        totalCount: ranked.length,
        results: responseResults,
      });
    } catch (error: any) {
      console.error("Group run results error:", error);
      res.status(500).json({ error: "Failed to get group run results" });
    }
  });

  // Cancel/delete a group run (organiser only)
  app.delete("/api/group-runs/:groupRunId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { groupRunId } = req.params;
      const userId = req.user!.userId;

      const gr = await storage.getGroupRun(groupRunId);
      if (!gr) return res.status(404).json({ error: 'Group run not found' });
      if (gr.hostUserId !== userId) return res.status(403).json({ error: 'Only the organiser can cancel this run' });

      // Delete all participants first, then the run
      await db.delete(groupRunParticipants).where(eq(groupRunParticipants.groupRunId, groupRunId));
      await db.delete(groupRuns).where(eq(groupRuns.id, groupRunId));

      res.status(204).send();
    } catch (error: any) {
      console.error("Cancel group run error:", error);
      res.status(500).json({ error: "Failed to cancel group run" });
    }
  });

  // Leave a group run
  app.delete("/api/group-runs/:groupRunId/leave", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { groupRunId } = req.params;
      const userId = req.user!.userId;
      
      // Check if user is the creator
      const groupRun = await storage.getGroupRun(groupRunId);
      if (groupRun?.hostUserId === userId) {
        return res.status(400).json({ error: 'Creators cannot leave their own group run. Delete it instead.' });
      }
      
      // Remove participant
      await db.delete(groupRunParticipants)
        .where(and(
          eq(groupRunParticipants.groupRunId, groupRunId),
          eq(groupRunParticipants.userId, userId)
        ));
      
      res.status(204).send();
    } catch (error: any) {
      console.error("Leave group run error:", error);
      res.status(500).json({ error: "Failed to leave group run" });
    }
  });

  // ==================== FITNESS & FRESHNESS ENDPOINTS ====================
  
  // Get current fitness status
  app.get("/api/fitness/current/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userId } = req.params;
      
      const currentFitness = await getCurrentFitness(userId);
      
      if (!currentFitness) {
        return res.json({
          ctl: 0,
          atl: 0,
          tsb: 0,
          status: "no_data",
          message: "No fitness data available yet. Complete some runs to see your fitness metrics!"
        });
      }
      
      const recommendations = getFitnessRecommendations(
        currentFitness.ctl,
        currentFitness.atl,
        currentFitness.tsb,
        currentFitness.status,
        currentFitness.injuryRisk || "low"
      );
      
      res.json({
        ...currentFitness,
        recommendations
      });
    } catch (error: any) {
      console.error("Get current fitness error:", error);
      res.status(500).json({ error: "Failed to get fitness status" });
    }
  });
  
  // Get fitness trend for date range
  app.get("/api/fitness/trend/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userId } = req.params;
      const { startDate, endDate } = req.query;
      
      // Default to last 90 days if not specified
      const end = endDate ? String(endDate) : new Date().toISOString().split('T')[0];
      const start = startDate ? String(startDate) : (() => {
        const date = new Date();
        date.setDate(date.getDate() - 90);
        return date.toISOString().split('T')[0];
      })();
      
      const trend = await getFitnessTrend(userId, start, end);
      
      res.json({
        startDate: start,
        endDate: end,
        dataPoints: trend.length,
        trend: trend.map(point => ({
          date: point.date,
          fitness: point.ctl,
          fatigue: point.atl,
          form: point.tsb,
          trainingLoad: point.trainingLoad,
          status: point.status,
          rampRate: point.rampRate,
          injuryRisk: point.injuryRisk
        }))
      });
    } catch (error: any) {
      console.error("Get fitness trend error:", error);
      res.status(500).json({ error: "Failed to get fitness trend" });
    }
  });
  
  // Recalculate all historical fitness data
  app.post("/api/fitness/recalculate/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userId } = req.params;
      
      // Verify user is requesting their own data
      if (req.user!.userId !== userId) {
        return res.status(403).json({ error: "Not authorized" });
      }
      
      await recalculateHistoricalFitness(userId);
      
      res.json({ 
        success: true,
        message: "Historical fitness data recalculated successfully"
      });
    } catch (error: any) {
      console.error("Recalculate fitness error:", error);
      res.status(500).json({ error: "Failed to recalculate fitness data" });
    }
  });
  
  // ==================== RUN ANALYSIS ENDPOINT ====================
  
  // ==================== STRAVA INTEGRATION ====================

  /**
   * POST /api/runs/:runId/publish-strava
   * DISABLED: Awaiting write approval from Strava before enabling publishing.
   * Currently only polling reads are disabled (no longer reading Strava data).
   * Writing/publishing will be enabled once approval is obtained.
   */
  app.post("/api/runs/:runId/publish-strava", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    // Temporarily disabled until Strava approves write permissions
    return res.status(403).json({
      error: "Strava integration temporarily disabled",
      message: "We are awaiting Strava approval for write permissions. This feature will be available soon.",
      status: "pending_approval"
    });
  });

  /*
  // Legacy implementation — commented out pending Strava write approval
  app.post("/api/runs/:runId/publish-strava-legacy", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { runId } = req.params;
      const userId = req.user!.userId;

      // Fetch run
      const run = await storage.getRun(runId);
      if (!run) {
        return res.status(404).json({ error: "Run not found" });
      }

      if (run.userId !== userId) {
        return res.status(403).json({ error: "Not authorized" });
      }

      // Check if already published to Strava
      if (run.externalSource === "strava" && run.externalId) {
        return res.status(400).json({
          error: "Run already published to Strava",
          activityId: run.externalId,
        });
      }

      // Fetch Strava device
      const stravaDevices = await storage.getConnectedDevices(userId);
      const stravaDevice = stravaDevices.find(
        (d) => d.deviceType === "strava" && d.isActive
      );

      if (!stravaDevice) {
        return res.status(400).json({ error: "Strava not connected" });
      }

      let accessToken = stravaDevice.accessToken;

      // Check if token is expired and refresh if needed
      if (
        stravaDevice.tokenExpiresAt &&
        stravaDevice.tokenExpiresAt < new Date()
      ) {
        if (!stravaDevice.refreshToken) {
          return res.status(401).json({
            error: "Token expired, please reconnect Strava",
          });
        }

        try {
          const {
            accessToken: newToken,
            refreshToken: newRefresh,
            expiresAt,
          } = await refreshStravaToken(stravaDevice.refreshToken);

          await storage.updateConnectedDevice(stravaDevice.id, {
            accessToken: newToken,
            refreshToken: newRefresh,
            tokenExpiresAt: expiresAt,
            updatedAt: new Date(),
          });

          accessToken = newToken;
        } catch (error) {
          return res.status(401).json({
            error: "Strava token refresh failed, please reconnect",
          });
        }
      }

      // Generate FIT file from run data
      const fitFile = await generateFitFile(run);

      // Upload to Strava
      const { uploadId } = await uploadRunToStrava(
        fitFile,
        accessToken,
        run.name || "Ai Run Coach Run",
        run.userComments || `Distance: ${run.distance}km | Duration: ${run.duration}s`,
        `airuncoach-${runId}`
      );

      console.log(`[Strava] Starting async poll for upload ${uploadId}`);

      // Start async polling in background
      pollUploadAndSaveActivity(uploadId, accessToken, runId, userId).catch(
        (error) => {
          console.error(
            `[Strava] Background polling failed for run ${runId}:`,
            error
          );
        }
      );

      // Return immediately with upload ID
      res.json({
        success: true,
        uploadId,
        message: "Run submitted to Strava. Publishing in background...",
      });
    } catch (error: any) {
      console.error("[Strava Publish] Error:", error.message);
      res.status(500).json({
        error: `Failed to publish run: ${error.message}`,
      });
    }
  });

  // Helper: Poll upload status and save activity ID
  // Run this asynchronously in background
  async function pollUploadAndSaveActivity(
    uploadId: number,
    accessToken: string,
    runId: string,
    userId: string
  ): Promise<void> {
    try {
      // Poll with 30 attempts, 2s between each
      const activityId = await pollUploadStatus(uploadId, accessToken, 30, 2000);

      // Update run with Strava activity ID
      await storage.updateRun(runId, {
        externalId: activityId.toString(),
        externalSource: "strava",
      });

      console.log(
        `✅ [Strava] Run published successfully: activity ${activityId}`
      );
    } catch (error: any) {
      console.error(
        `[Strava] Failed to publish run ${runId}:`,
        error.message
      );
    }
  }
  */

  // GET /api/strava/connection-status — DISABLED: awaiting write approval
  // Auto-refreshes token if expired (Strava tokens last 6 hours)
  // so users stay connected without manual reconnection
  app.get(
    "/api/strava/connection-status",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response) => {
      // Prevent OkHttp / any HTTP cache from storing this response.
      // The connected/disconnected state must always be fetched fresh from the DB
      // so that disconnect → app restart correctly reflects the new state.
      res.set("Cache-Control", "no-store, no-cache, must-revalidate");
      res.set("Pragma", "no-cache");

      try {
        const userId = req.user!.userId;

        const devices = await storage.getConnectedDevices(userId);
        const device = devices.find((d) => d.deviceType === "strava");

        if (!device) {
          return res.json({ connected: false });
        }

        const isExpired =
          device.tokenExpiresAt && device.tokenExpiresAt < new Date();

        // Auto-refresh token if expired and we have a refresh token
        let refreshedDevice = device;
        if (isExpired && device.refreshToken) {
          try {
            console.log(`[Strava] Token expired for user ${userId}, auto-refreshing...`);
            const refreshed = await refreshStravaToken(device.refreshToken);
            
            // Update device with new tokens
            await db.update(connectedDevices)
              .set({
                accessToken: refreshed.accessToken,
                refreshToken: refreshed.refreshToken,
                tokenExpiresAt: refreshed.expiresAt,
                updatedAt: new Date(),
              })
              .where(eq(connectedDevices.id, device.id));
            
            console.log(`[Strava] Token auto-refreshed successfully for user ${userId}`);
            
            // Use the refreshed data for response
            refreshedDevice = {
              ...device,
              accessToken: refreshed.accessToken,
              refreshToken: refreshed.refreshToken,
              tokenExpiresAt: refreshed.expiresAt,
            };
          } catch (refreshError: any) {
            console.error(`[Strava] Auto-refresh failed for user ${userId}:`, refreshError.message);
            // Token refresh failed - device is truly disconnected now
            return res.json({
              connected: false,
              athleteName: device.deviceName,
              athleteId: device.deviceId,
              lastSync: device.lastSyncAt,
              tokenExpired: true,
              tokenRefreshError: "Token refresh failed - please reconnect Strava",
            });
          }
        }

        res.json({
          connected: refreshedDevice.isActive && !(refreshedDevice.tokenExpiresAt && refreshedDevice.tokenExpiresAt < new Date()),
          athleteName: refreshedDevice.deviceName || "Strava Athlete",
          athleteId: refreshedDevice.deviceId,
          lastSync: refreshedDevice.lastSyncAt,
          tokenExpired: false,
        });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    }
  );

  /**
   * GET /api/strava/activities
   * Fetch list of runs synced to Strava for current user
   */
  app.get(
    "/api/strava/activities",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const userId = req.user!.userId;

        // Get all runs that were published to Strava
        const stravaRuns = await db
          .select()
          .from(runs)
          .where(
            and(
              eq(runs.userId, userId),
              eq(runs.externalSource, "strava")
            )
          )
          .orderBy(desc(runs.completedAt));

        res.json({
          count: stravaRuns.length,
          activities: stravaRuns.map((run) => ({
            id: run.id,
            name: run.name,
            distance: run.distance,
            duration: run.duration,
            completedAt: run.completedAt,
            stravaUrl: `https://www.strava.com/activities/${run.externalId}`,
            stravaId: run.externalId,
          })),
        });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    }
  );

  // ==================== END STRAVA INTEGRATION ====================
  
  // Delete a run
  app.delete("/api/runs/:id", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      const userId = req.user!.userId;
      
      // Get run to verify ownership
      const run = await storage.getRun(id);
      if (!run) {
        return res.status(404).json({ error: "Run not found" });
      }
      
      if (run.userId !== userId) {
        return res.status(403).json({ error: "Not authorized to delete this run" });
      }
      
      // Delete run using storage abstraction
      await storage.deleteRun(id);

      // ⚡ Recompute user stats cache after deletion (deletions are rare, correctness first)
      onRunDeleted(userId).catch(err =>
        console.error('[UserStatsCache] onRunDeleted failed:', err)
      );

      // Recalculate fitness after deletion
      if (run.completedAt && run.tss) {
        recalculateHistoricalFitness(userId).catch(err => {
          console.error("Failed to recalculate fitness after run deletion:", err);
        });
      }
      
      res.json({ success: true, message: "Run deleted successfully" });
    } catch (error: any) {
      // Log the Postgres specifics too — a bare "Failed to delete run" made a real
      // client-side report impossible to diagnose from the Replit logs.
      console.error(
        `Delete run error (run=${req.params.id} user=${req.user?.userId}):`,
        error?.message,
        error?.code ? `[pg ${error.code}] ${error.detail ?? ""} ${error.table ?? ""} ${error.constraint ?? ""}` : "",
        error,
      );
      res.status(500).json({
        error: "Failed to delete run",
        detail: error?.message ?? String(error),
        code: error?.code,
      });
    }
  });
  

  // Get comprehensive run analysis (Android-compatible)
  // Accepts the Android `RunAnalysisRequest` payload and returns an Android `RunAnalysisResponse` shape.
  // ── iOS: Fetch coaching events for a completed run ───────────────────────────
  // Called by RunSummaryScreen to populate the coaching timeline tab.
  app.get("/api/coaching/session-events/:runId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { runId } = req.params;
      const events = await db
        .select()
        .from(coachingSessionEvents)
        .where(eq(coachingSessionEvents.runId, runId))
        .orderBy(coachingSessionEvents.triggeredAt);
      res.json({ events });
    } catch (error: any) {
      console.error("[GET /api/coaching/session-events/:runId]", error);
      res.status(500).json({ error: "Failed to fetch coaching events" });
    }
  });

  app.post("/api/coaching/run-analysis", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = req.body || {};
      const runId = String(body.runId || "");
      if (!runId) {
        return res.status(400).json({ error: "runId is required" });
      }

      const run = await storage.getRun(runId);
      if (!run) {
        return res.status(404).json({ error: "Run not found" });
      }

      // Ownership check
      if (req.user?.userId && run.userId && req.user.userId !== run.userId) {
        return res.status(403).json({ error: "Not authorized" });
      }

      // Monthly post-run-analysis allowance — this legacy generator was uncounted.
      const analysisOwner = await storage.getUser(run.userId);
      const legacyAnalysisAllowed = await checkAndEnforceLimit(res, run.userId, analysisOwner?.subscriptionTier, "postRunAnalyses", 1, analysisOwner?.trialExpiresAt ?? null, analysisOwner?.createdAt ?? null, analysisOwner?.aiPlansEnabled ?? true);
      if (!legacyAnalysisAllowed) return;

      // Persist self-assessment + struggle points (best effort)
      try {
        const userPostRunComments = typeof body.userPostRunComments === "string" ? body.userPostRunComments : undefined;
        const strugglePoints = Array.isArray(body.relevantStrugglePoints) ? body.relevantStrugglePoints : undefined;
        if (userPostRunComments !== undefined || strugglePoints !== undefined) {
          await storage.updateRun(runId, {
            userComments: userPostRunComments ?? run.userComments ?? null,
            strugglePoints: strugglePoints ?? run.strugglePoints ?? null,
          } as any);
        }
      } catch (e) {
        console.warn("Failed to persist post-run comments/struggle points:", e);
      }

      const user = await storage.getUser(run.userId);

      // Filter by same session type — walk sessions compare to walk history, runs to run history
      const thisSessionType = (run as any).sessionType === "walk" ? "walk" : "run";
      const previousRuns = await db
        .select()
        .from(runs)
        .where(and(eq(runs.userId, run.userId), eq(runs.sessionType, thisSessionType)))
        .orderBy(desc(runs.completedAt))
        .limit(10);

      const coachName = body.coachName || user?.coachName || "AI Coach";
      const coachTone = body.coachTone || user?.coachTone || "energetic";
      
      // Calculate weather impact if weather data is available
      let weatherImpactAnalysis: string | null = null;
      if (body.weather) {
        try {
          const recentRuns = await db.query.runs.findMany({
            where: and(
              eq(runs.userId, run.userId),
              eq(runs.sessionType, thisSessionType)
            ),
            orderBy: desc(runs.completedAt),
            limit: 30,
          });
          
          if (recentRuns.length >= 3) {
            const weatherImpactData = await calculateWeatherImpact(run.userId, recentRuns);
            if (weatherImpactData && weatherImpactData.insights) {
              const temp = body.weather.temp || body.weather.temperature;
              const humidity = body.weather.humidity;
              const condition = body.weather.condition || 'clear';
              const wind = body.weather.windSpeed || 0;
              
              let impact = '';
              
              // Analyze temperature impact
              if (weatherImpactData.temperatureAnalysis) {
                for (const bucket of weatherImpactData.temperatureAnalysis) {
                  if (temp && bucket.label) {
                    if (bucket.label.includes('Cold') && temp < 5) {
                      const improvement = bucket.paceVsAvg || 0;
                      if (improvement < 0) {
                        impact += `Cold temperature (${Math.abs(improvement).toFixed(1)}% faster for you). `;
                      } else if (improvement > 0) {
                        impact += `Cold temperature (${improvement.toFixed(1)}% slower for you). `;
                      }
                      break;
                    } else if (bucket.label.includes('Cool') && temp >= 5 && temp < 10) {
                      const improvement = bucket.paceVsAvg || 0;
                      if (improvement < 0) {
                        impact += `Cool temperature (${Math.abs(improvement).toFixed(1)}% faster for you). `;
                      } else if (improvement > 0) {
                        impact += `Cool temperature (${improvement.toFixed(1)}% slower for you). `;
                      }
                      break;
                    } else if (bucket.label.includes('Mild') && temp >= 10 && temp < 15) {
                      const improvement = bucket.paceVsAvg || 0;
                      if (improvement < 0) {
                        impact += `Mild temperature (${Math.abs(improvement).toFixed(1)}% faster for you). `;
                      } else if (improvement > 0) {
                        impact += `Mild temperature (${improvement.toFixed(1)}% slower for you). `;
                      }
                      break;
                    } else if (bucket.label.includes('Warm') && temp >= 15 && temp < 20) {
                      const improvement = bucket.paceVsAvg || 0;
                      if (improvement < 0) {
                        impact += `Warm temperature (${Math.abs(improvement).toFixed(1)}% faster for you). `;
                      } else if (improvement > 0) {
                        impact += `Warm temperature (${improvement.toFixed(1)}% slower for you). `;
                      }
                      break;
                    } else if (bucket.label.includes('Hot') && temp >= 20) {
                      const improvement = bucket.paceVsAvg || 0;
                      if (improvement < 0) {
                        impact += `Hot temperature (${Math.abs(improvement).toFixed(1)}% faster for you). `;
                      } else if (improvement > 0) {
                        impact += `Hot temperature (${improvement.toFixed(1)}% slower for you). `;
                      }
                      break;
                    }
                  }
                }
              }
              
              // Analyze humidity impact
              if (humidity !== undefined && weatherImpactData.humidityAnalysis) {
                for (const bucket of weatherImpactData.humidityAnalysis) {
                  let isMatch = false;
                  if (bucket.label.includes('Dry') && humidity < 30) isMatch = true;
                  else if (bucket.label.includes('Low') && humidity >= 30 && humidity < 50) isMatch = true;
                  else if (bucket.label.includes('Moderate') && humidity >= 50 && humidity < 70) isMatch = true;
                  else if (bucket.label.includes('High') && humidity >= 70) isMatch = true;
                  
                  if (isMatch) {
                    const improvement = bucket.paceVsAvg || 0;
                    if (improvement < 0) {
                      impact += `${bucket.label} humidity (${Math.abs(improvement).toFixed(1)}% faster for you). `;
                    } else if (improvement > 0) {
                      impact += `${bucket.label} humidity (${improvement.toFixed(1)}% slower for you). `;
                    }
                    break;
                  }
                }
              }
              
              // Analyze weather condition impact
              if (weatherImpactData.conditionAnalysis) {
                for (const cond of weatherImpactData.conditionAnalysis) {
                  if (cond.condition.toLowerCase().includes(condition.toLowerCase())) {
                    const improvement = cond.paceVsAvg || 0;
                    if (improvement < 0) {
                      impact += `${condition} conditions (${Math.abs(improvement).toFixed(1)}% faster). `;
                    } else if (improvement > 0) {
                      impact += `${condition} conditions (${improvement.toFixed(1)}% slower). `;
                    }
                    break;
                  }
                }
              }
              
              if (impact) {
                weatherImpactAnalysis = impact.trim();
              } else if (weatherImpactData.insights?.bestHumidity) {
                weatherImpactAnalysis = `Your best humidity is ${weatherImpactData.insights.bestHumidity.label.toLowerCase()}. Today's conditions were slightly different, but you still performed well.`;
              } else if (weatherImpactData.insights?.bestCondition) {
                weatherImpactAnalysis = `Your best running conditions are: ${weatherImpactData.insights.bestCondition.label}. Today's weather was different, but you still performed well.`;
              }
            }
          }
        } catch (err) {
          console.error("Error calculating weather impact analysis:", err);
          // Continue without weather impact - not critical
        }
      }

      // Build runData for the AI service (merge DB + request so we capture everything Android provides)
      // All struggle points from DB (includes isRelevant + userComment on each)
      const allStrugglePoints: any[] = Array.isArray(run.strugglePoints) ? run.strugglePoints : [];

      // Only pass NON-dismissed struggle points to the AI.
      // Dismissed ones (isRelevant === false) were excluded by the user (e.g. traffic light stop)
      // and should not influence the analysis.
      const relevantStrugglePoints = allStrugglePoints.filter(
        (sp: any) => sp.isRelevant !== false
      );

      const runDataForAi = {
        ...run,
        ...body,
        // Normalize fields used by AI service
        avgPace: body.averagePace || run.avgPace,
        elevationGain: body.elevationGain ?? run.elevationGain,
        elevationLoss: body.elevationLoss ?? run.elevationLoss,
        terrainType: body.terrainType || run.terrainType,
        kmSplits: body.kmSplits || run.kmSplits,
        // Only relevant (non-dismissed) struggle points reach the AI
        strugglePoints: relevantStrugglePoints,
        // Overall post-run comment from the user
        userComments: body.userPostRunComments || run.userComments,
        // Keep the persisted user-selected activity authoritative over any
        // Garmin/device classification included in the request body.
        sessionType: (run as any).sessionType === "walk" ? "walk" : "run",
      };

      let ai: any = null;
      try {
        const aiService = await import("./ai-service");
        ai = await aiService.generateComprehensiveRunAnalysis({
          runData: runDataForAi,
          sessionType: runDataForAi.sessionType,
          previousRuns: previousRuns.filter(r => r.id !== runId).slice(0, 10),
          accountCreatedAt: user?.createdAt ?? null,
          weatherImpactAnalysis: weatherImpactAnalysis || undefined,
          userProfile: (() => {
            const base = body.userProfile || (user ? {
              fitnessLevel: user.fitnessLevel || undefined,
              age: ageFromDob(user.dob) ?? undefined,
              weight: user.weight ? parseFloat(user.weight as any) : undefined,
            } : undefined);
            // Injuries always come from the DB record, whatever the client sent.
            return base && user ? { ...base, injuries: aiService.activeInjuriesForPrompt(user.injuryHistory) } : base;
          })(),
          coachName,
          coachTone,
          coachAccent: user?.coachAccent || body.coachAccent || undefined,
        });
        recordUsage(run.userId, "postRunAnalyses");
      } catch (e: any) {
        console.error("AI analysis generation failed, falling back to lightweight response:", e);
        ai = {
          summary: `Great run! You covered ${(((body.distance ?? run.distance) || 0) / 1000).toFixed(2)}km in ${Math.round((((body.duration ?? run.duration) || 0) / 1000) / 60)} minutes.`,
          performanceScore: 78,
          highlights: ["Strong effort", "Solid completion"],
          struggles: [],
          personalBests: [],
          improvementTips: ["Add an easy recovery run", "Include one interval session this week"],
          trainingLoadAssessment: "Moderate training stimulus.",
          recoveryAdvice: "Hydrate, refuel, and prioritize sleep tonight.",
          nextRunSuggestion: "Easy 20–30 min recovery run.",
          wellnessImpact: "Wellness data not available.",
          technicalAnalysis: {
            paceAnalysis: "Your pacing was generally consistent.",
            heartRateAnalysis: "Heart-rate data not available.",
            cadenceAnalysis: "Cadence data not available.",
            runningDynamics: "Running dynamics not available.",
            elevationPerformance: "Elevation performance not available.",
          },
        };
      }

      // Map to Android RunAnalysisResponse schema
      const score10 = (v: any) => {
        const n = Number(v);
        if (!isFinite(n)) return 0;
        const out = n > 10 ? (n / 10) : n; // accept 0-10 or 0-100
        return Math.max(0, Math.min(10, Math.round(out * 10) / 10));
      };

      const strengths = Array.isArray(ai.highlights) ? ai.highlights : [];
      const areasForImprovement = Array.isArray(ai.improvementTips)
        ? ai.improvementTips
        : (Array.isArray(ai.struggles) ? ai.struggles : []);

      // Categorize training recommendations from the AI's improvement tips
      const trainingRecommendations = (Array.isArray(ai.improvementTips) ? ai.improvementTips : []).slice(0, 6).map((t: string) => {
        // Auto-categorize based on content
        const lower = t.toLowerCase();
        const category = lower.includes('cadence') || lower.includes('stride') || lower.includes('form') || lower.includes('lean') || lower.includes('foot') || lower.includes('arm')
          ? 'technique'
          : lower.includes('interval') || lower.includes('tempo') || lower.includes('speed') || lower.includes('threshold')
          ? 'speed'
          : lower.includes('strength') || lower.includes('hill') || lower.includes('core') || lower.includes('drill')
          ? 'strength'
          : 'endurance';
        const priority = lower.includes('critical') || lower.includes('important') || lower.includes('must') ? 'high' : 'medium';
        // Extract workout suggestion if present
        const workoutMatch = t.match(/try[:\s]+([^.]+)/i) || t.match(/drill[:\s]+([^.]+)/i) || t.match(/workout[:\s]+([^.]+)/i);
        return {
          category,
          recommendation: t,
          priority,
          specificWorkout: workoutMatch ? workoutMatch[1].trim() : null,
        };
      });

      const response = {
        executiveSummary: String(ai.summary || ""),
        strengths,
        areasForImprovement,
        overallPerformanceScore: score10(ai.performanceScore ?? 0),
        paceConsistencyScore: score10(ai.paceConsistencyScore ?? 7.5),
        effortScore: score10(ai.effortScore ?? 8.0),
        mentalToughnessScore: null,
        comparisonToPreviousRuns: null,
        demographicComparison: null,
        personalBestAnalysis: Array.isArray(ai.personalBests) && ai.personalBests.length ? ai.personalBests.join("\n") : null,
        trainingRecommendations,
        recoveryAdvice: String(ai.recoveryAdvice || ""),
        nextRunSuggestion: String(ai.nextRunSuggestion || ""),
        goalsProgress: [],
        targetAchievementAnalysis: null,
        weatherImpactAnalysis,
        terrainAnalysis: String(ai.technicalAnalysis?.elevationPerformance || ai.technicalAnalysis?.paceAnalysis || ""),
        strugglePointsInsight: String(ai.strugglePointsInsight || (
          Array.isArray(body.relevantStrugglePoints) && body.relevantStrugglePoints.length
            ? `We detected ${body.relevantStrugglePoints.length} struggle point(s). Your notes help us interpret them accurately.`
            : ""
        )) || null,
        coachMotivationalMessage: String(ai.coachMotivationalMessage || ai.summary || "Great work — keep building!"),
      };

      res.json(response);
    } catch (error: any) {
      console.error("Run analysis error:", error);
      res.status(500).json({ error: error?.message || "Failed to generate run analysis" });
    }
  });


  // ==================== SEGMENT ENDPOINTS ====================
  
  // Get segments near a location
  app.get("/api/segments/nearby", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { lat, lng, radius = 5 } = req.query; // radius in km
      
      if (!lat || !lng) {
        return res.status(400).json({ error: "Latitude and longitude required" });
      }
      
      const latitude = parseFloat(String(lat));
      const longitude = parseFloat(String(lng));
      const radiusKm = parseFloat(String(radius));
      
      // Simple bounding box query (0.01 degrees ≈ 1km)
      const latDelta = radiusKm * 0.01;
      const lngDelta = radiusKm * 0.01;
      
      const nearbySegments = await db
        .select()
        .from(segments)
        .where(
          sql`${segments.startLat} BETWEEN ${latitude - latDelta} AND ${latitude + latDelta}
          AND ${segments.startLng} BETWEEN ${longitude - lngDelta} AND ${longitude + lngDelta}`
        )
        .limit(20);
      
      res.json(nearbySegments);
    } catch (error: any) {
      console.error("Get nearby segments error:", error);
      res.status(500).json({ error: "Failed to get nearby segments" });
    }
  });
  
  // Get segment leaderboard
  app.get("/api/segments/:id/leaderboard", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      const { timeframe = 'all' } = req.query; // all, yearly, monthly
      
      let efforts = await db
        .select({
          effort: segmentEfforts,
          user: users
        })
        .from(segmentEfforts)
        .leftJoin(users, eq(segmentEfforts.userId, users.id))
        .where(eq(segmentEfforts.segmentId, id as any))
        .orderBy(segmentEfforts.elapsedTime)
        .limit(100);
      
      // Filter by timeframe if needed
      if (timeframe === 'yearly') {
        const yearAgo = new Date();
        yearAgo.setFullYear(yearAgo.getFullYear() - 1);
        efforts = efforts.filter(e => 
          e.effort.createdAt && e.effort.createdAt >= yearAgo
        );
      } else if (timeframe === 'monthly') {
        const monthAgo = new Date();
        monthAgo.setMonth(monthAgo.getMonth() - 1);
        efforts = efforts.filter(e => 
          e.effort.createdAt && e.effort.createdAt >= monthAgo
        );
      }
      
      res.json({
        segmentId: id,
        timeframe,
        leaderboard: efforts.map((e, index) => ({
          rank: index + 1,
          userId: e.user?.id,
          userName: e.user?.name,
          userProfilePic: e.user?.profilePic,
          elapsedTime: e.effort.elapsedTime,
          avgHeartRate: e.effort.avgHeartRate,
          avgPower: e.effort.avgPower,
          achievementType: e.effort.achievementType,
          createdAt: e.effort.createdAt
        }))
      });
    } catch (error: any) {
      console.error("Get segment leaderboard error:", error);
      res.status(500).json({ error: "Failed to get segment leaderboard" });
    }
  });
  
  // Star/unstar a segment
  app.post("/api/segments/:id/star", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      const userId = req.user!.userId;
      
      // Check if already starred
      const existing = await db
        .select()
        .from(segmentStars)
        .where(
          and(
            eq(segmentStars.segmentId, id as any),
            eq(segmentStars.userId, userId)
          )
        )
        .limit(1);
      
      if (existing.length > 0) {
        // Unstar
        await db.delete(segmentStars).where(eq(segmentStars.id, existing[0].id));
        return res.json({ starred: false });
      } else {
        // Star
        await db.insert(segmentStars).values({
          segmentId: id as any,
          userId
        });
        return res.json({ starred: true });
      }
    } catch (error: any) {
      console.error("Star segment error:", error);
      res.status(500).json({ error: "Failed to star/unstar segment" });
    }
  });
  
  // Create a segment from a run
  app.post("/api/segments/create", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { runId, startIndex, endIndex, name, description } = req.body;
      const userId = req.user!.userId;
      
      if (!runId || startIndex === undefined || endIndex === undefined || !name) {
        return res.status(400).json({ error: "runId, startIndex, endIndex, and name are required" });
      }
      
      const segmentId = await createSegmentFromRun(
        runId,
        userId,
        startIndex,
        endIndex,
        name,
        description
      );
      
      res.status(201).json({ segmentId, message: "Segment created successfully" });
    } catch (error: any) {
      console.error("Create segment error:", error);
      res.status(500).json({ error: error.message || "Failed to create segment" });
    }
  });
  
  // Reprocess a run to find segment matches
  app.post("/api/segments/reprocess/:runId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { runId } = req.params;
      
      await reprocessRunForSegments(runId);
      
      res.json({ success: true, message: "Run reprocessed for segment matching" });
    } catch (error: any) {
      console.error("Reprocess run error:", error);
      res.status(500).json({ error: error.message || "Failed to reprocess run" });
    }
  });
  
  // Get user's segment efforts
  app.get("/api/segments/efforts/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userId } = req.params;
      
      const efforts = await db
        .select({
          effort: segmentEfforts,
          segment: segments
        })
        .from(segmentEfforts)
        .leftJoin(segments, eq(segmentEfforts.segmentId, segments.id as any))
        .where(eq(segmentEfforts.userId, userId))
        .orderBy(desc(segmentEfforts.createdAt))
        .limit(50);
      
      res.json(efforts.map(e => ({
        id: e.effort.id,
        segmentId: e.segment?.id,
        segmentName: e.segment?.name,
        elapsedTime: e.effort.elapsedTime,
        isPersonalRecord: e.effort.isPersonalRecord,
        leaderboardRank: e.effort.leaderboardRank,
        achievementType: e.effort.achievementType,
        createdAt: e.effort.createdAt
      })));
    } catch (error: any) {
      console.error("Get segment efforts error:", error);
      res.status(500).json({ error: "Failed to get segment efforts" });
    }
  });
  
  // ==================== HEATMAP ENDPOINT ====================
  
  // Get user's running heatmap
  app.get("/api/heatmap/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userId } = req.params;
      
      // Get all runs with GPS tracks
      const userRuns = await db
        .select({
          gpsTrack: runs.gpsTrack,
          distance: runs.distance,
          completedAt: runs.completedAt
        })
        .from(runs)
        .where(eq(runs.userId, userId))
        .orderBy(desc(runs.completedAt));
      
      // Aggregate GPS points
      const allPoints: Array<{ lat: number; lng: number; intensity: number }> = [];
      
      for (const run of userRuns) {
        if (run.gpsTrack && Array.isArray(run.gpsTrack)) {
          const points = run.gpsTrack as Array<{ latitude: number; longitude: number }>;
          
          // Sample every nth point to reduce data size
          const sampleRate = Math.max(1, Math.floor(points.length / 100));
          
          for (let i = 0; i < points.length; i += sampleRate) {
            const point = points[i];
            if (point.latitude && point.longitude) {
              allPoints.push({
                lat: point.latitude,
                lng: point.longitude,
                intensity: 1
              });
            }
          }
        }
      }
      
      // Cluster nearby points (simple grid-based clustering)
      const gridSize = 0.001; // ~100m
      const grid = new Map<string, { lat: number; lng: number; count: number }>();
      
      for (const point of allPoints) {
        const gridLat = Math.floor(point.lat / gridSize) * gridSize;
        const gridLng = Math.floor(point.lng / gridSize) * gridSize;
        const key = `${gridLat},${gridLng}`;
        
        if (grid.has(key)) {
          const cell = grid.get(key)!;
          cell.count++;
        } else {
          grid.set(key, { lat: gridLat, lng: gridLng, count: 1 });
        }
      }
      
      // Convert to array and normalize intensity
      const maxCount = Math.max(...Array.from(grid.values()).map(c => c.count));
      const heatmapData = Array.from(grid.values()).map(cell => ({
        lat: cell.lat,
        lng: cell.lng,
        intensity: cell.count / maxCount
      }));
      
      res.json({
        totalRuns: userRuns.length,
        totalPoints: allPoints.length,
        clusteredPoints: heatmapData.length,
        heatmap: heatmapData
      });
    } catch (error: any) {
      console.error("Get heatmap error:", error);
      res.status(500).json({ error: "Failed to generate heatmap" });
    }
  });

  // ==================== TRAINING PLAN ENDPOINTS ====================
  
  // Generate AI training plan
  // In-memory lock to prevent duplicate plan generation when a user taps the
  // button multiple times or the app retries while the AI is still running.
  // Key = userId, cleared once the request completes or fails.
  const planGenerationInProgress = new Set<string>();

  // Which goal a new plan would be built for, and how long it would run (server/plan-goal-match.ts).
  // The plan screens call it so they show "Ends on race day" with the same answer the server uses.
  // GET /api/plan-goal-match?goalType=half_marathon[&goalId=…][&firstSessionStart=tomorrow][&tz=Europe/London]
  app.get("/api/plan-goal-match", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const goalType = String(req.query.goalType ?? "");
      const goalId = req.query.goalId ? String(req.query.goalId) : null;
      const tz = req.query.tz ? String(req.query.tz) : null;
      const firstSessionStart = req.query.firstSessionStart ? String(req.query.firstSessionStart) : "tomorrow";
      const match = await findGoalForPlan(req.user!.userId, goalType, goalId, tz, firstSessionStart);
      // A target date picked on the plan screen (no saved goal yet): the weeks it gives, counted
      // the way the plan lays weeks out. Null when it isn't after the first session day.
      const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(req.query.targetDate ?? ""));
      const targetDateWeeks = dateMatch
        ? weeksToRace(new Date(Date.UTC(+dateMatch[1], +dateMatch[2] - 1, +dateMatch[3])), tz, firstSessionStart)
        : null;
      res.json({
        targetDateWeeks,
        goal: match ? {
          id: match.goal.id,
          title: match.goal.title,
          eventName: match.goal.eventName ?? null,
          eventLocation: match.goal.eventLocation ?? null,
          distanceTarget: match.goal.distanceTarget ?? null,
          timeTargetSeconds: match.goal.timeTargetSeconds ?? null,
          targetDate: match.raceDate ? match.raceDate.toISOString().slice(0, 10) : null,
          type: match.goal.type ?? null,
          healthTarget: match.goal.healthTarget ?? null,
        } : null,
        raceWeeks: match?.raceWeeks ?? null,
        raceTooFar: match?.raceTooFar ?? false,
        weeksToRace: match?.weeksToRace ?? null,
        maxRaceWeeks: MAX_RACE_PLAN_WEEKS,
      });
    } catch (error: any) {
      console.error("[PlanGoalMatch] Failed:", error?.message ?? error);
      res.status(500).json({ error: "Could not check goals" });
    }
  });

  app.post("/api/training-plans/generate", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    let keepLock = false; // a background job releases the lock itself when it finishes
    // A goal saved for this plan (health / consistency plans) is removed if no plan comes of it.
    let createdGoalId: string | null = null;
    let planBuilt = false;
    const dropCreatedGoal = async () => {
      if (!createdGoalId || planBuilt) return;
      const id = createdGoalId;
      createdGoalId = null;
      await db.delete(goals).where(eq(goals.id, id))
        .catch((e: any) => console.warn(`[Training Plan] Could not remove goal ${id}:`, e?.message ?? e));
    };
    try {
      const userId = req.user!.userId;
      let {
        goalType,
        targetDistance,
        targetDate,
        durationWeeks,  // user-selected duration (a race date from the goal overrides it)
        experienceLevel,
        daysPerWeek,
        firstSessionStart = "flexible", // "today" | "tomorrow" | "flexible"
        regularSessions = [],  // recurring runs the user already does each week
        injuries = [],  // [{ bodyPart, status, notes }]
        userTimezone = null,  // IANA timezone name, e.g. "Pacific/Auckland"
        // User demographics — used as override if DB profile is incomplete
        age = null,
        gender = null,
        height = null,
        weight = null,
      } = req.body;
      // iOS sends targetTimeSeconds / linkedGoalId / is_pre_event_plan; these were silently
      // dropped, so iPhone plans lost the target time, the goal link and pre-race mode.
      let targetTime = req.body.targetTime ?? req.body.targetTimeSeconds;
      const requestedGoalId = req.body.goalId ?? req.body.linkedGoalId ?? null;
      const isPreEventPlan = req.body.isPreEventPlan ?? req.body.is_pre_event_plan ?? false;

      // ── Tier limit check ─────────────────────────────────────────────────
      const planUser = await storage.getUser(userId);
      // Free trial: a plan is capped to its first sessions (plan-trial-cap.ts). Only apps that
      // show the locked weeks send supportsTrialCap; older ones keep the "not in the free
      // trial" answer rather than showing sessions they'd then be refused.
      if (
        planUser &&
        req.body.supportsTrialCap !== true &&
        resolveEffectiveTier(planUser.subscriptionTier, planUser.trialExpiresAt, planUser.createdAt) === "free" &&
        (await capForNewPlan(userId)) != null
      ) {
        return res.status(403).json(featureNotIncludedResponse("trainingPlansGenerated", "free"));
      }
      const planAllowed = await checkAndEnforceLimit(res, userId, planUser?.subscriptionTier, "trainingPlansGenerated", 1, planUser?.trialExpiresAt ?? null, planUser?.createdAt ?? null, planUser?.aiPlansEnabled ?? true);
      if (!planAllowed) return;

      // ── Deduplication guard ───────────────────────────────────────────────
      // 1. In-memory lock: reject if this user's plan is already being generated
      //    (handles rapid repeated taps within the same server process).
      //    A background job on any instance counts too — hand back its id so the app polls it.
      const runningJob = await getGeneratingPlanJob(userId);
      if (runningJob) {
        return res.status(429).json({
          error: "Your training plan is already being built. It will be ready in a moment.",
          code: "PLAN_GENERATION_IN_PROGRESS",
          jobId: runningJob.id,
        });
      }
      if (planGenerationInProgress.has(userId)) {
        console.warn(`[Training Plan] Duplicate request rejected for user ${userId} — already generating`);
        return res.status(429).json({
          error: "A training plan is already being generated for your account. Please wait a moment.",
          code: "PLAN_GENERATION_IN_PROGRESS",
        });
      }

      // 2. DB check: reject if the user already has an active plan with the same goalType.
      //    This catches duplicates that slipped through during a previous server restart.
      const existingActivePlan = await db
        .select({ id: trainingPlans.id })
        .from(trainingPlans)
        .where(
          and(
            eq(trainingPlans.userId, userId),
            or(eq(trainingPlans.status, "active"), eq(trainingPlans.status, "paused")),
            eq(trainingPlans.goalType, goalType),
          )
        )
        .limit(1);

      if (existingActivePlan.length > 0) {
        console.warn(`[Training Plan] Duplicate rejected — user ${userId} already has active ${goalType} plan ${existingActivePlan[0].id}`);
        return res.status(409).json({
          error: "You already have an active training plan for this goal. Please complete or delete it before creating a new one.",
          code: "PLAN_ALREADY_EXISTS",
          existingPlanId: existingActivePlan[0].id,
        });
      }

      planGenerationInProgress.add(userId);

      // Health & wellbeing / consistency plans have no distance or target time (plan-wellbeing.ts).
      const wellbeingPlan = isWellbeingPlanType(goalType);
      if (wellbeingPlan) {
        targetDistance = null;
        targetTime = undefined;
      } else {
        // The standard types fix the distance: Android sent 5 km for every 10K plan made by
        // tapping the 10K tile (GeneratePlanViewModel never updated it, fixed 2026-11-30).
        const standardKm = standardDistanceKm(String(goalType));
        if (standardKm != null && Number(targetDistance) !== standardKm) {
          console.log(`[Training Plan] ${goalType} plan sent targetDistance=${targetDistance}: using ${standardKm} km`);
          targetDistance = standardKm;
        }
      }

      if (!goalType || (!wellbeingPlan && !targetDistance)) {
        return res.status(400).json({ error: "goalType and targetDistance are required" });
      }

      // ── The goal this plan is for (server/plan-goal-match.ts) ───────────────
      // The app's goalId when it sent one, else the runner's active goal of the same distance.
      // A goal with a race date sets the plan length so it ends on race day; its target time
      // fills in when the app sent none. The goal's event name and notes reach the prompt via goalId.
      let goalMatch = await findGoalForPlan(userId, goalType, requestedGoalId, userTimezone, firstSessionStart)
        .catch((err: any) => { console.warn(`[Training Plan] Goal match failed:`, err?.message ?? err); return null; });
      // A plan made without a goal saves the goal the plan screen asked about (the same choices
      // as Create Goal, but no title: it's named from the target), so the Goals screen tracks it
      // and later blocks can read it. Removed again if the plan isn't built. Only when the
      // runner has no matching goal already (that one is used instead).
      const planGoal = req.body.planGoal;
      if (!goalMatch && !requestedGoalId && planGoal && typeof planGoal === "object") {
        const text = (v: any, n: number) => (String(v ?? "").trim().slice(0, n) || null);
        const kg = (v: any) => { const n = Number(v); return n >= 20 && n <= 350 ? n : null; };
        const goalDate = (() => {
          const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(planGoal.targetDate ?? ""));
          return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
        })();
        let values: typeof goals.$inferInsert;
        if (wellbeingPlan) {
          const isConsistency = goalType === "consistency";
          const healthTarget = isConsistency ? null : text(planGoal.healthTarget, 120);
          const weeklyRunTarget = Number(planGoal.weeklyRunTarget) > 0 ? Math.min(14, Math.round(Number(planGoal.weeklyRunTarget))) : null;
          const injuryRecovery = !isConsistency && planTypeForHealthTarget(healthTarget) === "injury_comeback";
          values = {
            userId,
            type: isConsistency ? "CONSISTENCY" : "HEALTH_WELLBEING",
            title: wellbeingGoalTitle(goalType, healthTarget, weeklyRunTarget),
            healthTarget,
            weeklyRunTarget,
            targetWeightKg: goalType === "lose_weight" ? kg(planGoal.targetWeightKg) : null,
            startingWeightKg: goalType === "lose_weight" ? kg(planGoal.startingWeightKg) : null,
            injuryBodyPart: injuryRecovery ? text(planGoal.injuryBodyPart, 40) : null,
            injuryDate: injuryRecovery ? text(planGoal.injuryDate, 20) : null,
            injurySeverity: injuryRecovery ? text(planGoal.injurySeverity, 20) : null,
            injuryNotes: injuryRecovery ? text(planGoal.injuryNotes, 1000) : null,
          };
        } else {
          const distanceLabel: Record<string, string> = { "5k": "5K", "10k": "10K", half_marathon: "Half Marathon", marathon: "Marathon", ultra: "Ultra Marathon" };
          const km = Number(targetDistance);
          const distanceTarget = distanceLabel[String(goalType)] ?? (km > 0 ? `${Math.round(km * 10) / 10} km` : null);
          const eventName = text(planGoal.eventName, 120);
          const secs = Number(targetTime) > 0 ? Math.round(Number(targetTime)) : null;
          const fmt = (t: number) => `${Math.floor(t / 3600) ? `${Math.floor(t / 3600)}:` : ""}${String(Math.floor((t % 3600) / 60)).padStart(Math.floor(t / 3600) ? 2 : 1, "0")}:${String(t % 60).padStart(2, "0")}`;
          values = {
            userId,
            type: String(planGoal.type).toUpperCase() === "EVENT" ? "EVENT" : "DISTANCE_TIME",
            title: eventName ?? `${distanceTarget ?? "Distance"}${secs ? ` in ${fmt(secs)}` : ""}`,
            distanceTarget,
            timeTargetSeconds: secs,
            eventName,
            eventLocation: text(planGoal.eventLocation, 120),
          };
        }
        const [created] = await db.insert(goals).values({
          ...values,
          status: "active",
          targetDate: goalDate,
          notes: text(planGoal.notes, 1000),
        }).returning();
        createdGoalId = created.id;
        console.log(`[Training Plan] Created ${created.type} goal ${created.id} ("${created.title}") for a ${goalType} plan`);
        goalMatch = await findGoalForPlan(userId, goalType, created.id, userTimezone, firstSessionStart).catch(() => null);
      }
      const goalId = goalMatch?.goal.id ?? createdGoalId ?? requestedGoalId;
      if (goalMatch && !requestedGoalId) {
        console.log(`[Training Plan] Matched ${goalType} plan to goal ${goalMatch.goal.id} ("${goalMatch.goal.title}")`);
      }
      if (goalMatch?.raceDate && goalMatch.raceWeeks && !(wellbeingPlan && goalMatch.raceWeeks < 2)) {
        if (Number(durationWeeks) !== goalMatch.raceWeeks) {
          console.log(`[Training Plan] Race ${goalMatch.raceDate.toISOString().slice(0, 10)}: ${goalMatch.raceWeeks} weeks (app asked for ${durationWeeks ?? "none"})`);
        }
        targetDate = goalMatch.raceDate.toISOString();
        durationWeeks = undefined;
      } else if (goalMatch?.raceTooFar) {
        console.log(`[Training Plan] Race ${goalMatch.goal.targetDate} is ${goalMatch.weeksToRace} weeks away: long-term goal, plan keeps ${durationWeeks} weeks`);
      }
      // The goal's target time only when the plan runs to that race (or the goal has no date):
      // a time for a race months beyond this plan would set paces it isn't building to.
      if (!wellbeingPlan && !(Number(targetTime) > 0) && goalMatch?.goal.timeTargetSeconds && !goalMatch.raceTooFar) {
        targetTime = goalMatch.goal.timeTargetSeconds;
      }

      // An app saying a heart-rate watch is paired: remembered, so zones are used (server/hr-source.ts).
      if (req.body.hasHeartRateDevice === true) await recordHeartRateDeviceReported(userId);
      
      // Validate duration inputs
      if (!durationWeeks && !targetDate) {
        return res.status(400).json({ 
          error: "Either durationWeeks or targetDate must be provided" 
        });
      }
      
      // Validate durationWeeks if provided
      if (durationWeeks && (!Number.isInteger(durationWeeks) || durationWeeks <= 0)) {
        return res.status(400).json({ 
          error: "durationWeeks must be a positive integer" 
        });
      }
      
      // Validate and parse targetDate
      let parsedTargetDate: Date | undefined;
      if (targetDate) {
        parsedTargetDate = new Date(targetDate);
        if (isNaN(parsedTargetDate.getTime())) {
          return res.status(400).json({ 
            error: "targetDate must be a valid date (ISO 8601 format)" 
          });
        }
        // Ensure target date is in the future
        if (parsedTargetDate.getTime() <= Date.now()) {
          return res.status(400).json({ 
            error: "targetDate must be in the future" 
          });
        }
      }

      // Sanitise all numeric inputs before passing to the plan generator.
      // iOS / Android may send floats, strings, or omit optional fields entirely.
      // Postgres integer columns reject NaN and non-integer floats with code 22P02.
      const safeTargetTime = (() => {
        const v = Number(targetTime);
        return (!isNaN(v) && v > 0) ? Math.round(v) : undefined;
      })();
      // The runner's own days (plan-training-days.ts): their count is the sessions per week.
      const trainingDayPrefs = parseTrainingDays(req.body);
      const safeDaysPerWeek = trainingDayPrefs ? trainingDayPrefs.days.length : (() => {
        const v = Number(daysPerWeek);
        return (!isNaN(v) && v >= 1 && v <= 7) ? Math.round(v) : 4;
      })();
      const safeTargetDistance = (() => {
        const v = Number(targetDistance);
        return (!isNaN(v) && v > 0) ? v : undefined;
      })();
      const safeAge    = (() => { const v = Number(age);    return (!isNaN(v) && v > 0 && v < 120) ? Math.round(v) : null; })();
      const safeHeight = (() => { const v = Number(height); return (!isNaN(v) && v > 0) ? v : null; })();
      const safeWeight = (() => { const v = Number(weight); return (!isNaN(v) && v > 0) ? v : null; })();

      // ── Auto-inject injury data from linked Injury Recovery goal ────────────
      // If this plan is linked to an Injury Recovery goal and the request didn't
      // already include an explicit injuries array, pull the injury data from the goal.
      let effectiveInjuries = Array.isArray(injuries) ? injuries : [];
      if (goalId && effectiveInjuries.length === 0) {
        try {
          const [linkedGoal] = await db.select().from(goals).where(eq(goals.id, goalId)).limit(1);
          if (linkedGoal && (linkedGoal as any).healthTarget === 'Injury Recovery' && (linkedGoal as any).injuryBodyPart) {
            effectiveInjuries = [{
              bodyPart: (linkedGoal as any).injuryBodyPart,
              status: (linkedGoal as any).injurySeverity || 'recovering',
              notes: (linkedGoal as any).injuryNotes || null,
              injuryDate: (linkedGoal as any).injuryDate || null,
            }];
            console.log(`[Training Plan] Auto-injected injury from Injury Recovery goal ${goalId}: ${(linkedGoal as any).injuryBodyPart}`);
          }
        } catch (goalErr) {
          console.warn(`[Training Plan] Could not fetch goal ${goalId} for injury auto-injection:`, goalErr);
        }
      }

      // Everything after validation: generate, link the goal, count it, email the team.
      const buildPlan = async (): Promise<string> => {
        const planId = await generateTrainingPlan(
          userId,
          goalType,
          safeTargetDistance ?? (wellbeingPlan ? 0 : targetDistance),
          safeTargetTime,
          parsedTargetDate,
          experienceLevel || "intermediate",
          safeDaysPerWeek,
          regularSessions,
          firstSessionStart,
          durationWeeks,
          effectiveInjuries,
          userTimezone || null,
          goalId || null,
          // Pass demographics as overrides — used when user's DB profile is missing values
          safeAge,
          gender || null,
          safeHeight,
          safeWeight,
          // Plan intent: pre-event sharpening vs building up
          isPreEventPlan === true,
          // Free trial: only the first sessions are generated and unlocked (plan-trial-cap.ts)
          await capForNewPlan(userId),
          trainingDayPrefs,
        );
        planBuilt = true;

        // Link plan to goal if goalId was provided
        if (goalId) {
          try {
            await db
              .update(goals)
              .set({ linkedTrainingPlanId: planId })
              .where(eq(goals.id, goalId));
          } catch (linkErr) {
            console.warn(`[Training Plan] Could not link plan ${planId} to goal ${goalId}:`, linkErr);
            // Don't fail the entire request if linking fails
          }
        }

        // ── Record successful plan generation against monthly quota ──────────
        recordUsage(userId, "trainingPlansGenerated");

        // Review copy to the team — background, never affects the response.
        setImmediate(() => {
          sendNewPlanReviewEmail(planId).catch(err => console.error(`[PlanReview] Failed for plan ${planId}:`, err?.message ?? err));
        });
        return planId;
      };

      // Apps that can wait in the background (async: true) get a job id now and poll
      // GET /api/training-plans/jobs/:jobId — a Claude-written plan takes longer than the
      // apps wait on one request. Older apps keep the waiting path below.
      if (req.body?.async === true) {
        const jobId = await createPlanJob(userId);
        keepLock = true;
        res.status(202).json({ jobId, status: "generating" });
        setImmediate(async () => {
          try {
            const planId = await buildPlan();
            await finishPlanJob(jobId, planId);
            console.log(`[Training Plan] Job ${jobId} ready: plan ${planId}`);
            logUserActivity({ userId, email: req.user?.email, action: "Generated AI plan", outcome: "success",
              platform: clientPlatform(req), details: { jobId, planId, background: true } });
          } catch (err: any) {
            console.error(`[Training Plan] Job ${jobId} failed:`, err);
            logUserActivity({ userId, email: req.user?.email, action: "Generated AI plan", outcome: "error",
              errorMessage: err?.message ?? String(err), platform: clientPlatform(req), details: { jobId, background: true } });
            await failPlanJob(jobId, "We couldn't build your plan this time. Please try again.", "PLAN_GENERATION_FAILED")
              .catch(e => console.error(`[Training Plan] Could not mark job ${jobId} failed:`, e));
            await dropCreatedGoal();
          } finally {
            planGenerationInProgress.delete(userId);
          }
        });
        return;
      }

      const planId = await whileRunnerWaits(buildPlan);
      res.status(201).json({
        planId,
        message: "Training plan generated successfully"
      });
    } catch (error: any) {
      console.error("Generate training plan error:", error);
      res.status(500).json({ error: error.message || "Failed to generate training plan" });
    } finally {
      // Always release the lock so the user can try again if something fails
      if (!keepLock) {
        planGenerationInProgress.delete(req.user!.userId);
        await dropCreatedGoal();
      }
    }
  });
  
  // Background plan generation status (plan-jobs.ts): generating → ready (planId) | failed (error).
  app.get("/api/training-plans/jobs/:jobId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const job = await getPlanJob(req.params.jobId, req.user!.userId);
      if (!job) return res.status(404).json({ error: "Plan job not found" });
      res.json({ jobId: job.id, status: job.status, planId: job.planId, error: job.error, code: job.errorCode });
    } catch (error: any) {
      console.error("Plan job status error:", error);
      res.status(500).json({ error: "Failed to check plan status" });
    }
  });

  // Get user's training plans
  app.get("/api/training-plans/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userId } = req.params;
      const { status = 'active' } = req.query;
      
      // Normalise cancelled/abandoned: "cancelled" is the UI-facing status,
      // but older plans may still be stored as "abandoned".
      const statusFilter = String(status);
      // A paused plan is still the runner's current plan: it's listed under Active, with its
      // status ("paused") for the badge (plan-pause.ts).
      const statusWhere = statusFilter === 'cancelled'
        ? or(eq(trainingPlans.status, 'cancelled'), eq(trainingPlans.status, 'abandoned'))
        : statusFilter === 'active'
          ? or(eq(trainingPlans.status, 'active'), eq(trainingPlans.status, 'paused'))
          : eq(trainingPlans.status, statusFilter);

      const plans = await db
        .select()
        .from(trainingPlans)
        .where(
          and(
            eq(trainingPlans.userId, userId),
            statusWhere
          )
        )
        .orderBy(desc(trainingPlans.createdAt));
      
      // For each plan, count total workouts and completed workouts
      const plansWithCounts = await Promise.all(plans.map(async (plan) => {
        // Current week from the session dates (plan-current-week.ts).
        if (plan.status === "active") plan.currentWeek = (await syncCurrentWeek(plan.id)) ?? plan.currentWeek;
        const totalWorkouts = await db
          .select({ count: count() })
          .from(plannedWorkouts)
          .where(eq(plannedWorkouts.trainingPlanId, plan.id));

        const completedWorkouts = await db
          .select({ count: count() })
          .from(plannedWorkouts)
          .where(
            and(
              eq(plannedWorkouts.trainingPlanId, plan.id),
              eq(plannedWorkouts.isCompleted, true)
            )
          );

        const trialSessionCap = await activePlanCap(plan);
        return {
          ...plan,
          trialSessionCap,
          totalWorkouts: totalWorkouts[0]?.count || 0,
          completedWorkouts: completedWorkouts[0]?.count || 0
        };
      }));
      
      res.json(plansWithCounts);
    } catch (error: any) {
      console.error("Get training plans error:", error);
      res.status(500).json({ error: "Failed to get training plans" });
    }
  });
  
  // Get training plan details with all weeks and workouts
  app.get("/api/training-plans/details/:planId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { planId } = req.params;
      const userId = req.user!.userId;
      
      // Get plan
      const plan = await db
        .select()
        .from(trainingPlans)
        .where(eq(trainingPlans.id, planId))
        .limit(1);
      
      if (!plan[0]) {
        return res.status(404).json({ error: "Training plan not found" });
      }
      if (plan[0].status === "active") plan[0].currentWeek = (await syncCurrentWeek(plan[0].id)) ?? plan[0].currentWeek;
      
      // Free-trial cap: lifted here if the runner has AI Plans now (and the rest generated).
      const trialSessionCap = await activePlanCap(plan[0]);
      const lockedIds = trialSessionCap == null
        ? new Set<string>()
        : await lockedWorkoutIdsForPlan({ ...plan[0], trialSessionCap });
      // The rest of the plan is being built: just now, by lifting the trial cap above (that
      // generation starts in the background, so it may not have claimed the plan yet), or by a
      // next block already running. The apps say so and reload until it's done.
      const capJustLifted = plan[0].trialSessionCap != null && trialSessionCap == null;
      const generatingNextBlock = capJustLifted || (await isNextBlockGenerating(plan[0].id));

      // Get weeks
      const weeks = await db
        .select()
        .from(weeklyPlans)
        .where(eq(weeklyPlans.trainingPlanId, planId))
        .orderBy(weeklyPlans.weekNumber);
      
      // Get workouts for each week
      const weeksWithWorkouts = await Promise.all(
        weeks.map(async (week) => {
          const workouts = await db
            .select()
            .from(plannedWorkouts)
            .where(eq(plannedWorkouts.weeklyPlanId, week.id))
            .orderBy(plannedWorkouts.dayOfWeek);
          
          return {
            ...week,
            workouts: workouts.map((w) => ({ ...w, locked: lockedIds.has(w.id) })),
          };
        })
      );

      // What the apps need to show the cap: free sessions, how many are done, locked count.
      const allWorkouts: Array<{ locked: boolean; isCompleted: boolean | null; workoutType: string | null }> =
        weeksWithWorkouts.flatMap((w) => w.workouts as any[]);
      const trialCap = trialSessionCap == null ? null : {
        freeSessions: trialSessionCap,
        freeSessionsCompleted: allWorkouts.filter((w) => !w.locked && w.isCompleted && (w.workoutType ?? "").toLowerCase() !== "rest").length,
        lockedSessions: lockedIds.size,
        lockedWeeks: Math.max(0, plan[0].totalWeeks - (plan[0].generatedThroughWeek ?? plan[0].totalWeeks)),
        message: `Your free trial includes the first ${trialSessionCap} sessions of this plan. Upgrade to a plan with AI Plans to unlock all ${plan[0].totalWeeks} weeks.`,
      };
      
      // ── Baseline performance data ──────────────────────────────────────────
      // Fetch native Ai Run Coach runs only (Garmin data excluded — legal constraint)
      // Window priority: 90 days → 180 days → no data message
      const now90  = new Date(Date.now() - 90  * 24 * 60 * 60 * 1000);
      const now180 = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000);

      const allNativeRuns = await db
        .select()
        .from(runs)
        .where(
          and(
            eq(runs.userId, userId),
            gte(runs.completedAt, now180)
          )
        )
        .orderBy(desc(runs.completedAt))
        .limit(50);

      // Exclude Garmin-synced activities (legal constraint)
      const nativeOnly = allNativeRuns.filter(r => !r.externalSource || r.externalSource === 'airuncoach');

      // Determine which window to use and label it
      const runs90  = nativeOnly.filter(r => r.completedAt && new Date(r.completedAt) >= now90);
      const runs180 = nativeOnly; // already filtered to 180 days above

      let baselineRuns: typeof nativeOnly;
      let baselineWindowLabel: string;
      let baselineWindowDays: number;

      if (runs90.length > 0) {
        baselineRuns = runs90;
        baselineWindowLabel = "last 90 days";
        baselineWindowDays = 90;
      } else if (runs180.length > 0) {
        baselineRuns = runs180;
        baselineWindowLabel = "last 180 days";
        baselineWindowDays = 180;
      } else {
        baselineRuns = [];
        baselineWindowLabel = "none";
        baselineWindowDays = 0;
      }

      // Fetch all-time longestRunKm from userStats cache (same source as My Data)
      const [cachedStats] = await db
        .select({ longestRunKm: userStats.longestRunKm })
        .from(userStats)
        .where(eq(userStats.userId, userId));
      const allTimeLongestRun = cachedStats?.longestRunKm ?? null;

      // Calculate baseline metrics
      let performanceBaseline: any = null;
      if (baselineRuns.length === 0) {
        performanceBaseline = {
          hasHistory: false,
          message: "No Ai Run Coach runs found in the last 180 days. Complete a run in the app to generate your baseline data.",
          allTimeLongestRun: allTimeLongestRun != null ? Number(allTimeLongestRun).toFixed(1) : null,
        };
      } else {
        // runs.distance is in km
        const totalDistance = baselineRuns.reduce((sum, r) => sum + (Number(r.distance) || 0), 0);
        const avgDistance = totalDistance / baselineRuns.length;

        // Longest run within the baseline window
        const windowLongestRun = Math.max(...baselineRuns.map(r => Number(r.distance) || 0));

        // Runs per week across the window span
        const oldestRunDate = new Date(baselineRuns[baselineRuns.length - 1].completedAt || Date.now());
        const newestRunDate  = new Date(baselineRuns[0].completedAt || Date.now());
        const spanDays = Math.max(1, Math.round((newestRunDate.getTime() - oldestRunDate.getTime()) / (24 * 60 * 60 * 1000)));
        const spanWeeks = Math.max(1, spanDays / 7);
        const runsPerWeek = baselineRuns.length / spanWeeks;

        // Date range label e.g. "12 Apr – 10 May 2026"
        const fmt = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
        const dateRangeLabel = baselineRuns.length >= 2
          ? `${fmt(oldestRunDate)} – ${fmt(newestRunDate)}`
          : fmt(newestRunDate);

        // Average pace
        const paceValues = baselineRuns
          .map(r => {
            if (!r.avgPace) return null;
            const parts = String(r.avgPace).split(':');
            if (parts.length === 2) return parseInt(parts[0]) * 60 + parseInt(parts[1]);
            return null;
          })
          .filter((v): v is number => v !== null);
        const avgPaceSecs = paceValues.length > 0
          ? paceValues.reduce((a, b) => a + b, 0) / paceValues.length
          : null;

        performanceBaseline = {
          hasHistory: true,
          runsRecorded: baselineRuns.length,
          baselineWindow: baselineWindowLabel,
          dateRange: dateRangeLabel,
          runsPerWeek: runsPerWeek.toFixed(1),
          avgDistance: avgDistance.toFixed(2),
          // Longest run uses all-time figure from My Data cache for consistency; falls back to window max
          longestRun: allTimeLongestRun != null
            ? Number(allTimeLongestRun).toFixed(1)
            : windowLongestRun.toFixed(1),
          longestRunSource: allTimeLongestRun != null ? 'all_time' : 'window',
          avgPace: avgPaceSecs ? `${Math.floor(avgPaceSecs / 60)}:${String(Math.round(avgPaceSecs % 60)).padStart(2, '0')}` : null,
        };
      }
      
      res.json({
        plan: { ...plan[0], trialSessionCap, createdAt: planWeekOneAnchor(plan[0].createdAt, weeksWithWorkouts, plan[0].scheduleShiftDays ?? 0) },
        weeks: weeksWithWorkouts,
        trialCap,
        generatingNextBlock,
        performanceBaseline
      });
    } catch (error: any) {
      console.error("Get training plan details error:", error);
      res.status(500).json({ error: "Failed to get training plan details" });
    }
  });
  
  // Regenerate remaining workouts in a training plan (e.g. after injury update)
  app.put("/api/training-plans/:planId/regenerate", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { planId } = req.params;
      const userId = req.user!.userId;
      const { injuries = [] } = req.body;

      const plan = await db
        .select()
        .from(trainingPlans)
        .where(and(eq(trainingPlans.id, planId), eq(trainingPlans.userId, userId)))
        .limit(1);

      if (!plan[0]) {
        return res.status(404).json({ error: "Plan not found or not authorized" });
      }

      const allWeeks = await db
        .select()
        .from(weeklyPlans)
        .where(eq(weeklyPlans.trainingPlanId, planId))
        .orderBy(weeklyPlans.weekNumber);

      const completedWorkoutsList = await db
        .select()
        .from(plannedWorkouts)
        .where(and(eq(plannedWorkouts.trainingPlanId, planId), eq(plannedWorkouts.isCompleted, true)));

      const completedWorkoutIds = new Set(completedWorkoutsList.map(w => w.id));

      // Anchor dates to plan creation week
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const planCreatedAt = plan[0].createdAt ? new Date(plan[0].createdAt) : today;
      planCreatedAt.setHours(0, 0, 0, 0);
      const planDaysSinceMonday = planCreatedAt.getDay() === 0 ? 6 : planCreatedAt.getDay() - 1;
      const planWeekStart = new Date(planCreatedAt);
      planWeekStart.setDate(planCreatedAt.getDate() - planDaysSinceMonday);

      const weeksSincePlanStart = Math.floor((today.getTime() - planWeekStart.getTime()) / (7 * 24 * 60 * 60 * 1000));
      const currentWeekNum = Math.max(1, weeksSincePlanStart + 1);
      const totalWeeks = plan[0].totalWeeks || allWeeks.length;
      const remainingWeekCount = Math.max(1, totalWeeks - currentWeekNum + 1);

      const validInjuries = (Array.isArray(injuries) ? injuries : []).filter(
        (i: any) => i && typeof i.bodyPart === 'string' && typeof i.status === 'string'
      );

      const injuryContext = validInjuries.length > 0 ? `
⚕️ HEALTH CONDITIONS — YOU ARE NOW ACTING AS BOTH RUNNING COACH AND SPORTS PHYSIOTHERAPIST

Active/Updated Injuries (athlete updated mid-plan — regenerate remaining weeks to reflect current status):
${validInjuries.map((i: any) => {
  const statusLabel = i.status === 'recovering' || i.status === 'RECOVERING' ? 'Recovering' :
                     i.status === 'healed'     || i.status === 'HEALED'     ? 'Healed (recent)' :
                     i.status === 'chronic'    || i.status === 'CHRONIC'    ? 'Chronic/ongoing' :
                     i.status === 'active'     || i.status === 'ACTIVE'     ? 'Active (acute)' : i.status;
  let weeksSince = '';
  if (i.injuryDate) {
    const msElapsed = Date.now() - new Date(i.injuryDate).getTime();
    const weeks = Math.floor(msElapsed / (7 * 24 * 60 * 60 * 1000));
    const days  = Math.floor((msElapsed % (7 * 24 * 60 * 60 * 1000)) / (24 * 60 * 60 * 1000));
    weeksSince = weeks > 0
      ? ` — injured ${weeks} week${weeks > 1 ? 's' : ''} ago (${new Date(i.injuryDate).toDateString()})`
      : ` — injured ${days} day${days !== 1 ? 's' : ''} ago`;
  }
  return `- ${i.bodyPart}: ${statusLabel}${weeksSince}${i.notes ? `\n  Notes: "${i.notes}"` : ''}`;
}).join('\n')}

Apply your full sports physiotherapy and coaching knowledge to redesign the remaining weeks appropriately:
1. TISSUE HEALING TIMELINE — Where is this athlete in the biological recovery process for this injury? What is physiologically appropriate at this stage?
2. LOADING PROTOCOL — What return-to-running or modified loading does sports physiotherapy evidence prescribe for this injury right now?
3. CONTRAINDICATED MOVEMENTS — What session types, intensities, or movement patterns are contraindicated?
4. PROGRESSION CRITERIA — What must the athlete demonstrate before advancing each week?
5. Every session's "instructions" field MUST include a symptom-monitoring note (acceptable pain level, stop-now criteria, expected next-day response).
A conservative plan that protects the injury is always better than one that risks re-injury or setback.
` : '';

      const fitness = await getCurrentFitness(userId);
      const OpenAI = (await import("openai")).default;
      const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

      const prompt = `You are an expert running coach. Regenerate the remaining ${remainingWeekCount} weeks of a training plan.

Original Plan: ${plan[0].goalType?.toUpperCase()} (${plan[0].targetDistance}km)
Experience Level: ${plan[0].experienceLevel}
Days Per Week: ${plan[0].daysPerWeek}
Total Weeks: ${totalWeeks} | Current Week: ${currentWeekNum}
Completed Workouts: ${completedWorkoutsList.length}
CTL: ${fitness?.ctl || 'N/A'} | Status: ${fitness?.status || 'N/A'}
${plan[0].targetDate ? `Race Date: ${new Date(plan[0].targetDate).toDateString()}` : ''}
${injuryContext}

Generate weeks ${currentWeekNum} to ${totalWeeks}. Return JSON:
{"weeks":[{"weekNumber":${currentWeekNum},"weekDescription":"...","totalDistance":25,"focusArea":"endurance","intensityLevel":"easy","workouts":[{"dayOfWeek":1,"workoutType":"easy","distance":6,"targetPace":"6:00/km","intensity":"z2","description":"...","instructions":"..."}]}]}

Include ${plan[0].daysPerWeek} workouts per week.`;

      const response = await openai.chat.completions.create({
        model: "gpt-4-turbo-preview",
        messages: [
          { role: "system", content: "You are an expert running coach. Always respond with valid JSON only." },
          { role: "user", content: prompt }
        ],
        response_format: { type: "json_object" },
        temperature: 0.7,
        max_tokens: 4000,
      });

      const regeneratedData = JSON.parse(response.choices[0].message.content || "{}");

      if (!regeneratedData.weeks || !Array.isArray(regeneratedData.weeks) || regeneratedData.weeks.length === 0) {
        return res.status(500).json({ error: "AI failed to generate valid workout data" });
      }

      // Delete incomplete future workouts AFTER successful AI generation
      const allWorkouts = await db.select().from(plannedWorkouts).where(eq(plannedWorkouts.trainingPlanId, planId));
      for (const w of allWorkouts) {
        if (!completedWorkoutIds.has(w.id) && (!w.scheduledDate || new Date(w.scheduledDate) >= today)) {
          await db.delete(plannedWorkouts).where(eq(plannedWorkouts.id, w.id));
        }
      }

      let newWorkoutCount = 0;
      for (const week of regeneratedData.weeks) {
        if (!week.workouts || !Array.isArray(week.workouts)) continue;
        let weeklyPlan = allWeeks.find(w => w.weekNumber === week.weekNumber);
        if (!weeklyPlan) {
          const inserted = await db.insert(weeklyPlans).values({
            trainingPlanId: planId, weekNumber: week.weekNumber,
            weekDescription: week.weekDescription || '', totalDistance: week.totalDistance,
            focusArea: week.focusArea, intensityLevel: week.intensityLevel,
          }).returning();
          weeklyPlan = inserted[0];
        } else {
          await db.update(weeklyPlans).set({
            weekDescription: week.weekDescription || '', totalDistance: week.totalDistance,
            focusArea: week.focusArea, intensityLevel: week.intensityLevel,
          }).where(eq(weeklyPlans.id, weeklyPlan.id));
        }
        for (const workout of week.workouts) {
          if (!workout.workoutType) continue;
          const dayOffsetFromMonday = ((workout.dayOfWeek || 1) + 6) % 7;
          const scheduledDate = new Date(planWeekStart);
          scheduledDate.setDate(planWeekStart.getDate() + ((week.weekNumber - 1) * 7) + dayOffsetFromMonday);
          if (scheduledDate < today) continue;
          await db.insert(plannedWorkouts).values({
            weeklyPlanId: weeklyPlan.id, trainingPlanId: planId,
            dayOfWeek: workout.dayOfWeek || 1, scheduledDate,
            workoutType: workout.workoutType, distance: workout.distance,
            targetPace: workout.targetPace, intensity: workout.intensity,
            description: workout.description, instructions: workout.instructions,
            isCompleted: false,
          });
          newWorkoutCount++;
        }
      }

      await db.insert(planAdaptations).values({
        trainingPlanId: planId, reason: "injury",
        changes: { injuries: validInjuries, regeneratedWeeks: remainingWeekCount, newWorkouts: newWorkoutCount },
        aiSuggestion: `Regenerated ${newWorkoutCount} workouts across ${remainingWeekCount} weeks due to injury update`,
        userAccepted: true,
      });

      res.json({
        success: true,
        message: `Regenerated ${newWorkoutCount} workouts across ${remainingWeekCount} remaining weeks`,
        workoutsRegenerated: newWorkoutCount,
        weeksAffected: remainingWeekCount,
        completedWorkoutsPreserved: completedWorkoutsList.length
      });
    } catch (error: any) {
      console.error("Regenerate training plan error:", error);
      res.status(500).json({ error: error.message || "Failed to regenerate training plan" });
    }
  });

  // ─── Rolling block: generate next training block ──────────────────────────
  // Called explicitly by the app when the user taps "Generate next block",
  // and also fires automatically from checkAndGeneratePendingBlocks() on run completion.
  app.post("/api/training-plans/:planId/next-block", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { planId } = req.params;
      const userId = req.user!.userId;

      // Verify plan belongs to this user
      const [plan] = await db.select().from(trainingPlans).where(
        and(eq(trainingPlans.id, planId), eq(trainingPlans.userId, userId))
      );
      if (!plan) {
        return res.status(404).json({ error: "Plan not found" });
      }
      if (plan.generatedThroughWeek == null) {
        return res.status(400).json({ error: "This is a legacy plan — all weeks are already generated" });
      }
      if ((plan.generatedThroughWeek ?? 0) >= plan.totalWeeks) {
        return res.status(400).json({ error: "Plan is already fully generated", fullyGenerated: true });
      }

      // Return immediately, generate in background
      res.json({ message: "Generating next training block — check back in ~30 seconds", status: "generating" });

      setImmediate(() => {
        generateNextBlock(planId, userId).catch(err =>
          console.error(`[NextBlock] Manual trigger failed for plan ${planId}:`, err)
        );
      });
    } catch (err: any) {
      console.error("Error triggering next block:", err);
      res.status(500).json({ error: err.message });
    }
  });

  // ─── Rolling block: check plan generation status ──────────────────────────
  app.get("/api/training-plans/:planId/block-status", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { planId } = req.params;
      const userId = req.user!.userId;

      const [plan] = await db.select().from(trainingPlans).where(
        and(eq(trainingPlans.id, planId), eq(trainingPlans.userId, userId))
      );
      if (!plan) return res.status(404).json({ error: "Plan not found" });

      const isRolling = plan.generatedThroughWeek != null;
      const generatedThroughWeek = plan.generatedThroughWeek ?? plan.totalWeeks;
      const isFullyGenerated = generatedThroughWeek >= plan.totalWeeks;
      const nextBlockAt = plan.nextBlockAt;
      // A block being built right now: the stored nextBlockAt is the old date, so don't quote it.
      const generating = !isFullyGenerated && (await isNextBlockGenerating(plan.id));

      // Human-readable next block message
      let nextBlockMessage: string | null = null;
      if (generating) {
        nextBlockMessage = "The rest of your plan is being built now. It will appear here in a minute or two.";
      } else if (!isFullyGenerated && nextBlockAt) {
        const dateStr = nextBlockAt.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
        nextBlockMessage = `Your next training block will be generated on ${dateStr}. This ensures your plan evolves with your progress and adapts to your actual fitness.`;
      }

      res.json({
        planId,
        totalWeeks: plan.totalWeeks,
        generatedThroughWeek,
        isRolling,
        isFullyGenerated,
        nextBlockAt: nextBlockAt ?? null,
        nextBlockMessage,
        generating,
        nextBlockReady: !generating && !isFullyGenerated && nextBlockAt != null && new Date(nextBlockAt) <= new Date(),
      });
    } catch (err: any) {
      console.error("Error getting block status:", err);
      res.status(500).json({ error: err.message });
    }
  });

  // Adapt training plan
  /**
   * POST /api/training-plans/:planId/reassess — { runId, injuries? }
   * iOS has called this after every plan-linked run (RunSessionViewModel.uploadRun and the
   * Apple Watch sync path) since launch, but the route never existed — every call 404'd into
   * a `try?`. Run-triggered reassessment already happens inside POST /api/runs, so this
   * re-runs the same reassessment on demand and, when injuries are supplied, adapts the plan
   * around them (the injury flow on the plan screens). Response shape matches the client's
   * PlanReassessmentResponse.
   */
  app.post("/api/training-plans/:planId/reassess", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { planId } = req.params;
      const userId = req.user!.userId;
      const { runId, injuries } = req.body ?? {};

      const [plan] = await db.select().from(trainingPlans).where(eq(trainingPlans.id, planId)).limit(1);
      if (!plan) return res.status(404).json({ success: false, message: "Training plan not found" });
      if (plan.userId !== userId) return res.status(403).json({ success: false, message: "Not your plan" });

      const adjustmentsMade: string[] = [];
      if (typeof runId === "string" && runId) {
        const [run] = await db.select({ id: runs.id, userId: runs.userId }).from(runs).where(eq(runs.id, runId)).limit(1);
        if (run && run.userId === userId) {
          await reassessTrainingPlansWithRunData(userId, runId);
          adjustmentsMade.push("Reassessed against your latest run");
        }
      }
      if (Array.isArray(injuries) && injuries.length > 0) {
        const summary = injuries
          .map((i: any) => [i?.bodyPart, i?.status, i?.notes].filter(Boolean).join(" — "))
          .filter(Boolean)
          .join("; ");
        await adaptTrainingPlan(planId, `Runner reported injury: ${summary || "unspecified"}. Adjust upcoming sessions to train around it safely.`, userId);
        adjustmentsMade.push("Upcoming sessions adjusted around your reported injury");
      }

      res.json({
        success: true,
        message: adjustmentsMade.length ? adjustmentsMade.join(". ") : "Nothing to reassess yet",
        adjustmentsMade,
      });
    } catch (error: any) {
      console.error("[POST /api/training-plans/:planId/reassess] error:", error);
      res.status(500).json({ success: false, message: error.message || "Failed to reassess training plan" });
    }
  });

  app.post("/api/training-plans/:planId/adapt", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { planId } = req.params;
      const { reason } = req.body;
      const userId = req.user!.userId;
      
      if (!reason) {
        return res.status(400).json({ error: "Reason is required" });
      }
      
      await adaptTrainingPlan(planId, reason, userId);
      
      res.json({ success: true, message: "Training plan adapted" });
    } catch (error: any) {
      console.error("Adapt training plan error:", error);
      res.status(500).json({ error: error.message || "Failed to adapt training plan" });
    }
  });
  
  // Mark workout as completed
  app.post("/api/training-plans/complete-workout", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { workoutId, runId } = req.body;
      
      if (!workoutId || !runId) {
        return res.status(400).json({ error: "workoutId and runId are required" });
      }
      
      await completeWorkout(workoutId, runId);
      
      res.json({ success: true, message: "Workout marked as completed" });
    } catch (error: any) {
      console.error("Complete workout error:", error);
      res.status(500).json({ error: "Failed to mark workout as completed" });
    }
  });
  
  // ==================== SOCIAL FEED ENDPOINTS ====================
  
  // Get activity feed
  app.get("/api/feed", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const { limit = 50, offset = 0 } = req.query;
      
      // Get user's friends
      const friendsList = await storage.getFriends(userId);
      const friendIds = friendsList.map(f => f.id);
      friendIds.push(userId); // Include own activities
      
      // Get activities from friends
      const activities = await db
        .select({
          activity: feedActivities,
          user: users,
        })
        .from(feedActivities)
        .leftJoin(users, eq(feedActivities.userId, users.id))
        .where(
          and(
            sql`${feedActivities.userId} = ANY(${friendIds})`,
            sql`${feedActivities.visibility} IN ('public', 'friends')`
          )
        )
        .orderBy(desc(feedActivities.createdAt))
        .limit(Number(limit))
        .offset(Number(offset));
      
      res.json(activities.map(a => ({
        id: a.activity.id,
        userId: a.user?.id,
        userName: a.user?.name,
        userProfilePic: a.user?.profilePic,
        activityType: a.activity.activityType,
        content: a.activity.content,
        runId: a.activity.runId,
        goalId: a.activity.goalId,
        achievementId: a.activity.achievementId,
        reactionCount: a.activity.reactionCount,
        commentCount: a.activity.commentCount,
        createdAt: a.activity.createdAt
      })));
    } catch (error: any) {
      console.error("Get activity feed error:", error);
      res.status(500).json({ error: "Failed to get activity feed" });
    }
  });
  
  // Add reaction to activity
  app.post("/api/feed/:activityId/react", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { activityId } = req.params;
      const { reactionType } = req.body; // kudos, fire, strong, clap, heart
      const userId = req.user!.userId;
      
      // Check if already reacted
      const existing = await db
        .select()
        .from(reactions)
        .where(
          and(
            eq(reactions.activityId, activityId),
            eq(reactions.userId, userId)
          )
        )
        .limit(1);
      
      if (existing.length > 0) {
        // Update reaction type
        await db
          .update(reactions)
          .set({ reactionType })
          .where(eq(reactions.id, existing[0].id));
      } else {
        // Add new reaction
        await db.insert(reactions).values({
          activityId,
          userId,
          reactionType
        });
        
        // Increment reaction count
        await db
          .update(feedActivities)
          .set({
            reactionCount: sql`${feedActivities.reactionCount} + 1`
          })
          .where(eq(feedActivities.id, activityId));
      }
      
      res.json({ success: true });
    } catch (error: any) {
      console.error("Add reaction error:", error);
      res.status(500).json({ error: "Failed to add reaction" });
    }
  });
  
  // Add comment to activity
  app.post("/api/feed/:activityId/comment", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { activityId } = req.params;
      const { comment } = req.body;
      const userId = req.user!.userId;
      
      if (!comment || comment.trim().length === 0) {
        return res.status(400).json({ error: "Comment cannot be empty" });
      }
      
      // Add comment
      const newComment = await db
        .insert(activityComments)
        .values({
          activityId,
          userId,
          comment: comment.trim()
        })
        .returning();
      
      // Increment comment count
      await db
        .update(feedActivities)
        .set({
          commentCount: sql`${feedActivities.commentCount} + 1`
        })
        .where(eq(feedActivities.id, activityId));
      
      res.status(201).json(newComment[0]);
    } catch (error: any) {
      console.error("Add comment error:", error);
      res.status(500).json({ error: "Failed to add comment" });
    }
  });
  
  // Get comments for activity
  app.get("/api/feed/:activityId/comments", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { activityId } = req.params;
      
      const comments = await db
        .select({
          comment: activityComments,
          user: users
        })
        .from(activityComments)
        .leftJoin(users, eq(activityComments.userId, users.id))
        .where(eq(activityComments.activityId, activityId))
        .orderBy(activityComments.createdAt);
      
      res.json(comments.map(c => ({
        id: c.comment.id,
        userId: c.user?.id,
        userName: c.user?.name,
        userProfilePic: c.user?.profilePic,
        comment: c.comment.comment,
        likeCount: c.comment.likeCount,
        createdAt: c.comment.createdAt
      })));
    } catch (error: any) {
      console.error("Get comments error:", error);
      res.status(500).json({ error: "Failed to get comments" });
    }
  });
  
  // Get today's workout for a plan
  app.get("/api/training-plans/:planId/today", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { planId } = req.params;
      const { timezone } = req.query as { timezone?: string };

      // Use user's local timezone so "today" matches their calendar day, not server UTC
      const today = timezone
        ? new Date(new Date().toLocaleDateString('en-CA', { timeZone: timezone }) + 'T00:00:00')
        : (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; })();

      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);

      // Free-trial plan: sessions past its free ones are locked (plan-trial-cap.ts). A locked
      // session is only offered when no free one is left open: a runner who missed a free
      // session gets that one back (as overdue) instead of a "you've used your free sessions"
      // card while they still have some.
      const [capPlan] = await db.select().from(trainingPlans).where(eq(trainingPlans.id, planId)).limit(1);
      // Paused plan: no session today (older apps show "No session today"; newer ones the paused card).
      if (capPlan?.status === 'paused') {
        return res.json({ workout: null, isToday: false, isOverdue: false, paused: true });
      }
      const lockedIds = capPlan ? await lockedWorkoutIdsForPlan(capPlan) : new Set<string>();
      const withLock = (w: typeof plannedWorkouts.$inferSelect) => ({ ...w, locked: lockedIds.has(w.id) });

      // 1. Look for an incomplete workout scheduled EXACTLY today
      const todaysWorkouts = await db.select().from(plannedWorkouts)
        .where(and(
          eq(plannedWorkouts.trainingPlanId, planId),
          gte(plannedWorkouts.scheduledDate, today),
          lt(plannedWorkouts.scheduledDate, tomorrow),
          eq(plannedWorkouts.isCompleted, false)
        ))
        .orderBy(plannedWorkouts.scheduledDate);

      // 2. The most recent overdue (incomplete, scheduled before today)
      const overdueWorkouts = await db.select().from(plannedWorkouts)
        .where(and(
          eq(plannedWorkouts.trainingPlanId, planId),
          lt(plannedWorkouts.scheduledDate, today),
          eq(plannedWorkouts.isCompleted, false)
        ))
        .orderBy(desc(plannedWorkouts.scheduledDate));

      const todayUnlocked = todaysWorkouts.find((w) => !lockedIds.has(w.id));
      if (todayUnlocked) {
        return res.json({ workout: withLock(todayUnlocked), isToday: true, isOverdue: false });
      }
      const overdueUnlocked = overdueWorkouts.find((w) => !lockedIds.has(w.id) && (w.workoutType ?? "").toLowerCase() !== "rest");
      if (overdueUnlocked && lockedIds.size > 0) {
        return res.json({ workout: withLock(overdueUnlocked), isToday: false, isOverdue: true });
      }
      if (todaysWorkouts.length > 0) {
        return res.json({ workout: withLock(todaysWorkouts[0]), isToday: true, isOverdue: false });
      }
      if (overdueWorkouts.length > 0) {
        return res.json({ workout: withLock(overdueWorkouts[0]), isToday: false, isOverdue: true });
      }

      // 3. Rest day — no workout today and nothing overdue
      res.json({ workout: null, isToday: false, isOverdue: false });
    } catch (error: any) {
      console.error("Get today workout error:", error);
      res.status(500).json({ error: "Failed to get today's workout" });
    }
  });

  // Get training plan progress stats
  app.get("/api/training-plans/:planId/progress", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { planId } = req.params;

      const [plan] = await db.select().from(trainingPlans).where(eq(trainingPlans.id, planId));
      if (!plan) return res.status(404).json({ error: "Plan not found" });

      const allWorkouts = await db.select().from(plannedWorkouts).where(eq(plannedWorkouts.trainingPlanId, planId));
      const completedCount = allWorkouts.filter(w => w.isCompleted).length;
      const totalCount = allWorkouts.length;

      // Weekly breakdown
      const allWeeks = await db.select().from(weeklyPlans).where(eq(weeklyPlans.trainingPlanId, planId)).orderBy(weeklyPlans.weekNumber);
      const weekStats = await Promise.all(allWeeks.map(async (week) => {
        const weekWorkouts = allWorkouts.filter(w => w.weeklyPlanId === week.id);
        const completed = weekWorkouts.filter(w => w.isCompleted).length;
        return {
          weekNumber: week.weekNumber,
          weekDescription: week.weekDescription,
          totalDistance: week.totalDistance,
          focusArea: week.focusArea,
          intensityLevel: week.intensityLevel,
          totalWorkouts: weekWorkouts.length,
          completedWorkouts: completed,
          completionRate: weekWorkouts.length > 0 ? completed / weekWorkouts.length : 0,
        };
      }));

      res.json({
        planId,
        currentWeek: plan.currentWeek,
        totalWeeks: plan.totalWeeks,
        goalType: plan.goalType,
        targetDistance: plan.targetDistance,
        targetTime: plan.targetTime,
        status: plan.status,
        completedWorkouts: completedCount,
        totalWorkouts: totalCount,
        overallCompletion: totalCount > 0 ? completedCount / totalCount : 0,
        weeks: weekStats,
      });
    } catch (error: any) {
      console.error("Get plan progress error:", error);
      res.status(500).json({ error: "Failed to get plan progress" });
    }
  });

  // Get pending/completed adaptations for a training plan (for iOS app compatibility)
  app.get("/api/training-plans/:planId/adaptations", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { planId } = req.params;

      // Verify plan exists and belongs to user
      const [plan] = await db.select().from(trainingPlans).where(eq(trainingPlans.id, planId));
      if (!plan) return res.status(404).json({ error: "Plan not found" });
      if (plan.userId !== req.user!.userId) {
        return res.status(403).json({ error: "Unauthorized" });
      }

      // Fetch all adaptations for this plan
      const adaptations = await db.select().from(planAdaptations).where(
        eq(planAdaptations.trainingPlanId, planId)
      ).orderBy(desc(planAdaptations.createdAt));

      res.json({
        planId,
        count: adaptations.length,
        adaptations: adaptations.map(a => ({
          id: a.id,
          trainingPlanId: a.trainingPlanId,
          adaptationDate: a.createdAt,
          reason: a.reason,
          changes: a.changes,
          aiSuggestion: a.aiSuggestion,
          userAccepted: a.userAccepted,
          status: a.status,
        })),
      });
    } catch (error: any) {
      console.error("Get plan adaptations error:", error);
      res.status(500).json({ error: "Failed to get plan adaptations" });
    }
  });

  // Complete/skip used to accept any workout id from any signed-in user.
  async function ownsPlan(planId: string | null | undefined, userId: string): Promise<boolean> {
    if (!planId) return false;
    const [plan] = await db.select({ id: trainingPlans.id }).from(trainingPlans)
      .where(and(eq(trainingPlans.id, planId), eq(trainingPlans.userId, userId))).limit(1);
    return !!plan;
  }

  // Complete a workout (link to a run session)
  app.put("/api/training-plans/workouts/:workoutId/complete", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { workoutId } = req.params;
      const { runId } = req.body;

      console.log(`✅ Completing workout ${workoutId}...`);

      // Fetch the workout first so we can copy plan context onto the run
      const [workoutBefore] = await db.select().from(plannedWorkouts).where(eq(plannedWorkouts.id, workoutId));
      if (!workoutBefore || !(await ownsPlan(workoutBefore.trainingPlanId, req.user!.userId))) {
        return res.status(404).json({ error: "Workout not found" });
      }

      // Update the workout
      await db.update(plannedWorkouts)
        .set({ isCompleted: true, completedRunId: runId || null })
        .where(eq(plannedWorkouts.id, workoutId));

      console.log(`✅ Workout updated: ${workoutId}`);

      if (workoutBefore?.workoutType === "orientation" && !workoutBefore.isCompleted && workoutBefore.trainingPlanId) {
        enrichWeeksAfterOrientation(workoutBefore.trainingPlanId, req.user!.userId, "completeWorkout");
      }

      // Mirror the link on the run so plan-adherence queries work correctly
      if (runId && workoutBefore) {
        await db.update(runs)
          .set({
            linkedWorkoutId: workoutId,
            linkedPlanId: workoutBefore.trainingPlanId ?? null,
            workoutType: workoutBefore.workoutType ?? null,
            workoutIntensity: workoutBefore.intensity ?? null,
            workoutDescription: workoutBefore.description ?? null,
          })
          .where(eq(runs.id, runId));
        console.log(`✅ Run ${runId} linked to workout ${workoutId}`);
      }

      // Fetch the UPDATED workout to confirm
      const [workout] = await db.select().from(plannedWorkouts).where(eq(plannedWorkouts.id, workoutId));
      
      if (!workout) {
        console.error(`❌ Workout not found after update: ${workoutId}`);
        return res.status(404).json({ error: "Workout not found after update" });
      }

      console.log(`✅ Confirmed: workout ${workoutId} isCompleted=${workout.isCompleted}`);
      
      if (workout.weeklyPlanId && workout.trainingPlanId) {
        // The current week follows the calendar, not "every session done" (plan-current-week.ts).
        await syncCurrentWeek(workout.trainingPlanId);
        
        // Fetch and return updated plan progress
        const [plan] = await db.select().from(trainingPlans).where(eq(trainingPlans.id, workout.trainingPlanId));
        if (plan) {
          const allWorkouts = await db.select().from(plannedWorkouts).where(eq(plannedWorkouts.trainingPlanId, plan.id));
          const completedCount = allWorkouts.filter(w => w.isCompleted).length;
          const totalCount = allWorkouts.length;
          
          console.log(`✅ Plan ${plan.id}: ${completedCount}/${totalCount} completed (${((completedCount/totalCount)*100).toFixed(0)}%)`);
          
          res.json({ 
            success: true, 
            workoutId,
            isCompleted: workout.isCompleted,
            planProgress: {
              completedWorkouts: completedCount,
              totalWorkouts: totalCount,
              overallCompletion: totalCount > 0 ? completedCount / totalCount : 0,
            }
          });
        } else {
          res.json({ success: true, workoutId, isCompleted: workout.isCompleted });
        }
      } else {
        res.json({ success: true, workoutId, isCompleted: workout.isCompleted });
      }
    } catch (error: any) {
      console.error("❌ Complete workout error:", error);
      res.status(500).json({ error: "Failed to complete workout" });
    }
  });

  // Skip a workout (mark rest day / missed)
  app.put("/api/training-plans/workouts/:workoutId/skip", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { workoutId } = req.params;
      const [before] = await db.select().from(plannedWorkouts).where(eq(plannedWorkouts.id, workoutId));
      if (!before || !(await ownsPlan(before.trainingPlanId, req.user!.userId))) {
        return res.status(404).json({ error: "Workout not found" });
      }
      await db.update(plannedWorkouts).set({ isCompleted: true }).where(eq(plannedWorkouts.id, workoutId));
      // A skipped orientation has no run data, but weeks 1-2 must still leave placeholder
      // targets — enrichment falls back to DOB/fitness-level zones.
      if (before?.workoutType === "orientation" && !before.isCompleted && before.trainingPlanId) {
        enrichWeeksAfterOrientation(before.trainingPlanId, req.user!.userId, "skipWorkout");
      }
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: "Failed to skip workout" });
    }
  });

  // PUT /api/training-plans/:planId/reschedule-sessions — reschedule workouts in a week
  app.put("/api/training-plans/:planId/reschedule-sessions", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { planId } = req.params;
      const { weekNumber, updates } = req.body as { weekNumber: number; updates: Array<{ workoutId: string; dayOfWeek: number; scheduledDate: string }> };
      const userId = req.user?.userId;

      if (!userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      // Verify plan ownership
      const plan = await db
        .select()
        .from(trainingPlans)
        .where(and(eq(trainingPlans.id, planId), eq(trainingPlans.userId, userId)))
        .limit(1);

      if (plan.length === 0) {
        return res.status(404).json({ error: "Plan not found or not authorized" });
      }

      // The new date is worked out here from the session's own plan week (Monday–Sunday, as
      // plans are generated) and the chosen day, not taken from the app. Ravi (iOS 1.8.32,
      // 2026-12-01) got "Invalid date format": iOS couldn't read the timestamp it was sent, so
      // it sent the session's old timestamp straight back. Both apps also counted weeks from
      // Sunday, so a move to Sunday landed in the previous week. Apps send Sunday as 0 (older)
      // or 7 (newer, Monday-first picker); stored dayOfWeek stays as plan generation saves it,
      // 0 = Sunday … 6 = Saturday (JS getDay), which both apps display via day % 7.
      const parseDay = (v: unknown): Date | null => {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ""));
        if (!m) return null;
        const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
        return isNaN(d.getTime()) ? null : d;
      };
      const isoWeekday = (d: Date) => ((d.getUTCDay() + 6) % 7) + 1; // 1 = Mon … 7 = Sun
      const resolved: Array<{ workoutId: string; dayOfWeek: number; scheduledDate: Date }> = [];
      for (const update of updates ?? []) {
        const [existing] = await db.select({ scheduledDate: plannedWorkouts.scheduledDate })
          .from(plannedWorkouts)
          .where(and(eq(plannedWorkouts.id, update.workoutId), eq(plannedWorkouts.trainingPlanId, planId)))
          .limit(1);
        if (!existing) {
          return res.status(404).json({ success: false, error: "Session not found in this plan", message: "Session not found in this plan" });
        }
        const targetDay = update.dayOfWeek === 0 ? 7 : update.dayOfWeek; // 1 = Mon … 7 = Sun
        let scheduledDate: Date | null = null;
        const current = existing.scheduledDate ? new Date(existing.scheduledDate) : null;
        if (current && targetDay >= 1 && targetDay <= 7) {
          const base = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), current.getUTCDate()));
          const monday = new Date(base.getTime() - (isoWeekday(base) - 1) * 86_400_000);
          scheduledDate = new Date(monday.getTime() + (targetDay - 1) * 86_400_000);
        } else {
          scheduledDate = parseDay(update.scheduledDate);
        }
        if (!scheduledDate) {
          const msg = "Couldn't work out the new date for that session. Please try again.";
          return res.status(400).json({ success: false, error: msg, message: msg });
        }
        resolved.push({ workoutId: update.workoutId, dayOfWeek: scheduledDate.getUTCDay(), scheduledDate });
      }

      for (const r of resolved) {
        await db.update(plannedWorkouts)
          .set({ dayOfWeek: r.dayOfWeek, scheduledDate: r.scheduledDate })
          .where(and(eq(plannedWorkouts.id, r.workoutId), eq(plannedWorkouts.trainingPlanId, planId)));
      }

      res.json({ success: true, message: "Workouts rescheduled successfully" });
    } catch (error: any) {
      console.error("Reschedule sessions error:", error.message || error);
      res.status(500).json({ error: error.message || "Failed to reschedule sessions" });
    }
  });

  // Pause or cancel a plan
  // iOS uses PATCH, Android uses PUT — both are supported
  app.patch("/api/training-plans/:planId/status", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { planId } = req.params;
      const { status } = req.body as { status: 'active' | 'paused' | 'completed' | 'cancelled' | 'abandoned' };
      const normalisedStatus = status === 'abandoned' ? 'cancelled' : status;
      const userId = req.user?.userId;

      if (!userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const plan = await db
        .select()
        .from(trainingPlans)
        .where(and(eq(trainingPlans.id, planId), eq(trainingPlans.userId, userId)))
        .limit(1);

      if (plan.length === 0) {
        return res.status(404).json({ error: "Plan not found or not authorized" });
      }

      const validStatuses = ['active', 'paused', 'completed', 'cancelled', 'abandoned'];
      if (!validStatuses.includes(status)) {
        return res.status(400).json({ error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` });
      }

      // Pausing and resuming move the schedule (plan-pause.ts), so they never just flip the status.
      if (normalisedStatus === 'paused' || (normalisedStatus === 'active' && plan[0].status === 'paused')) {
        try {
          if (normalisedStatus === 'paused') await pausePlan(planId, userId, req.body?.reason ?? null);
          else await resumePlan(planId, userId);
        } catch (e) {
          if (e instanceof PlanPauseError) return res.status(e.status).json({ error: e.message, code: e.code });
          throw e;
        }
      } else {
        await db.update(trainingPlans).set({ status: normalisedStatus, ...(normalisedStatus !== 'active' ? { pausedAt: null, pauseReason: null } : {}) } as any).where(eq(trainingPlans.id, planId));
      }
      res.status(200).json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: "Failed to update plan status" });
    }
  });

  app.put("/api/training-plans/:planId/status", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { planId } = req.params;
      const { status } = req.body as { status: 'active' | 'paused' | 'completed' | 'cancelled' | 'abandoned' };
      const normalisedStatus = status === 'abandoned' ? 'cancelled' : status;
      const userId = req.user?.userId;

      if (!userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      // Verify the plan belongs to the user
      const plan = await db
        .select()
        .from(trainingPlans)
        .where(and(eq(trainingPlans.id, planId), eq(trainingPlans.userId, userId)))
        .limit(1);

      if (plan.length === 0) {
        return res.status(404).json({ error: "Plan not found or not authorized" });
      }

      // Validate status value
      const validStatuses = ['active', 'paused', 'completed', 'cancelled', 'abandoned'];
      if (!validStatuses.includes(status)) {
        return res.status(400).json({ error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` });
      }

      // Pausing and resuming move the schedule (plan-pause.ts), so they never just flip the status.
      if (normalisedStatus === 'paused' || (normalisedStatus === 'active' && plan[0].status === 'paused')) {
        try {
          if (normalisedStatus === 'paused') await pausePlan(planId, userId, req.body?.reason ?? null);
          else await resumePlan(planId, userId);
        } catch (e) {
          if (e instanceof PlanPauseError) return res.status(e.status).json({ error: e.message, code: e.code });
          throw e;
        }
      } else {
        await db.update(trainingPlans).set({ status: normalisedStatus, ...(normalisedStatus !== 'active' ? { pausedAt: null, pauseReason: null } : {}) } as any).where(eq(trainingPlans.id, planId));
      }
      // Return empty response since client expects Response<Unit>
      res.setHeader("Content-Type", "application/json");
      res.status(200).send();
    } catch (error: any) {
      res.status(500).json({ error: "Failed to update plan status" });
    }
  });

  // Delete a training plan and all associated data
  app.delete("/api/training-plans/:planId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { planId } = req.params;
      const userId = req.user?.userId;

      if (!userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      // Verify the plan belongs to the user
      const plan = await db
        .select()
        .from(trainingPlans)
        .where(and(eq(trainingPlans.id, planId), eq(trainingPlans.userId, userId)))
        .limit(1);

      if (plan.length === 0) {
        return res.status(404).json({ error: "Plan not found or not authorized" });
      }

      // Delete all planned workouts for this training plan's weekly plans
      const planWeeks = await db
        .select({ id: weeklyPlans.id })
        .from(weeklyPlans)
        .where(eq(weeklyPlans.trainingPlanId, planId));

      for (const week of planWeeks) {
        await db.delete(plannedWorkouts).where(eq(plannedWorkouts.weeklyPlanId, week.id));
      }

      // Delete all weekly plans
      await db.delete(weeklyPlans).where(eq(weeklyPlans.trainingPlanId, planId));

      // Delete all plan adaptations (must be before deleting the training plan due to FK constraint)
      await db.delete(planAdaptations).where(eq(planAdaptations.trainingPlanId, planId));

      // Finally delete the training plan itself
      await db.delete(trainingPlans).where(eq(trainingPlans.id, planId));

      res.json({ success: true, planId, message: "Training plan deleted permanently" });
    } catch (error: any) {
      console.error("Delete training plan error:", error);
      res.status(500).json({ error: "Failed to delete training plan" });
    }
  });

  // ==================== CLUBS ENDPOINTS ====================
  
  // Get clubs
  app.get("/api/clubs", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { search, city } = req.query;
      
      let query = db.select().from(clubs).where(eq(clubs.isPublic, true));
      
      if (city) {
        query = query.where(eq(clubs.city, String(city)));
      }
      
      const clubsList = await query.orderBy(desc(clubs.memberCount)).limit(50);
      
      res.json(clubsList);
    } catch (error: any) {
      console.error("Get clubs error:", error);
      res.status(500).json({ error: "Failed to get clubs" });
    }
  });
  
  // Join club
  app.post("/api/clubs/:clubId/join", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { clubId } = req.params;
      const userId = req.user!.userId;
      
      // Check if already member
      const existing = await db
        .select()
        .from(clubMemberships)
        .where(
          and(
            eq(clubMemberships.clubId, clubId),
            eq(clubMemberships.userId, userId)
          )
        )
        .limit(1);
      
      if (existing.length > 0) {
        return res.status(409).json({ error: "Already a member" });
      }
      
      // Add membership
      await db.insert(clubMemberships).values({
        clubId,
        userId,
        role: "member"
      });
      
      // Increment member count
      await db
        .update(clubs)
        .set({
          memberCount: sql`${clubs.memberCount} + 1`
        })
        .where(eq(clubs.id, clubId));
      
      res.json({ success: true, message: "Joined club successfully" });
    } catch (error: any) {
      console.error("Join club error:", error);
      res.status(500).json({ error: "Failed to join club" });
    }
  });
  
  // ==================== CHALLENGES ENDPOINTS ====================
  
  // Get active challenges
  app.get("/api/challenges", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const now = new Date();
      
      const activeChallenges = await db
        .select()
        .from(challenges)
        .where(
          and(
            eq(challenges.isPublic, true),
            gte(challenges.endDate, now)
          )
        )
        .orderBy(challenges.startDate)
        .limit(50);
      
      res.json(activeChallenges);
    } catch (error: any) {
      console.error("Get challenges error:", error);
      res.status(500).json({ error: "Failed to get challenges" });
    }
  });
  
  // Join challenge
  app.post("/api/challenges/:challengeId/join", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { challengeId } = req.params;
      const userId = req.user!.userId;
      
      // Check if already participating
      const existing = await db
        .select()
        .from(challengeParticipants)
        .where(
          and(
            eq(challengeParticipants.challengeId, challengeId),
            eq(challengeParticipants.userId, userId)
          )
        )
        .limit(1);
      
      if (existing.length > 0) {
        return res.status(409).json({ error: "Already participating in this challenge" });
      }
      
      // Add participation
      await db.insert(challengeParticipants).values({
        challengeId,
        userId,
        currentProgress: 0,
        progressPercent: 0,
        isCompleted: false
      });
      
      // Increment participant count
      await db
        .update(challenges)
        .set({
          participantCount: sql`${challenges.participantCount} + 1`
        })
        .where(eq(challenges.id, challengeId));
      
      res.json({ success: true, message: "Joined challenge successfully" });
    } catch (error: any) {
      console.error("Join challenge error:", error);
      res.status(500).json({ error: "Failed to join challenge" });
    }
  });

  // ==================== ACHIEVEMENTS ENDPOINTS ====================
  
  // Initialize default achievements (run once)
  app.post("/api/achievements/initialize", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      await initializeAchievements();
      res.json({ success: true, message: "Achievements initialized" });
    } catch (error: any) {
      console.error("Initialize achievements error:", error);
      res.status(500).json({ error: "Failed to initialize achievements" });
    }
  });
  
  // Get user's achievements
  app.get("/api/achievements/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { userId } = req.params;
      const achievementsData = await getUserAchievements(userId);
      res.json(achievementsData);
    } catch (error: any) {
      console.error("Get achievements error:", error);
      res.status(500).json({ error: "Failed to get achievements" });
    }
  });
  
  // Get all available achievements
  app.get("/api/achievements", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const allAchievements = await db.select().from(achievements).orderBy(achievements.category, achievements.points);
      res.json(allAchievements);
    } catch (error: any) {
      console.error("Get all achievements error:", error);
      res.status(500).json({ error: "Failed to get achievements" });
    }
  });

  // ==================== SHARE RUN LINK ENDPOINTS ====================

  // Generate a shareable link for a run
  app.post("/api/runs/:id/share-link", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const runId = req.params.id;
      const run = await storage.getRun(runId);
      if (!run) return res.status(404).json({ error: "Run not found" });
      if (run.userId !== req.user!.userId) return res.status(403).json({ error: "You can only share your own runs" });

      const user = await storage.getUser(req.user!.userId);

      // Check if a share link already exists for this run
      const existing = await db.select().from(sharedRuns).where(eq(sharedRuns.runId, runId)).limit(1);
      
      if (existing.length > 0) {
        const share = existing[0];
        const shareUrl = `https://airuncoach.live/share/${share.shareToken}`;
        return res.json({
          shareToken: share.shareToken,
          shareUrl,
          deepLink: `airuncoach://run/${runId}?ref=${share.shareToken}`,
        });
      }

      // Generate a short unique token (8 chars, URL-safe)
      const { randomBytes } = await import("node:crypto");
      const shareToken = randomBytes(6).toString("base64url").slice(0, 8);

      const distanceKm = normalizeDistanceMeters(run) / 1000;
      const durationSec = normalizeDurationSeconds(run);

      await db.insert(sharedRuns).values({
        shareToken,
        runId,
        sharerId: req.user!.userId,
        sharerName: user?.name || "A runner",
        distanceKm,
        durationSeconds: durationSec,
        avgPace: run.avgPace || null,
        completedAt: run.completedAt || new Date(),
      });

      const shareUrl = `https://airuncoach.live/share/${shareToken}`;
      res.json({
        shareToken,
        shareUrl,
        deepLink: `airuncoach://run/${runId}?ref=${shareToken}`,
      });
    } catch (error: any) {
      console.error("Create share link error:", error);
      res.status(500).json({ error: "Failed to create share link" });
    }
  });

  // Public landing page for shared run links (no auth required)
  app.get("/share/:token", async (req: Request, res: Response) => {
    try {
      const results = await db.select().from(sharedRuns).where(eq(sharedRuns.shareToken, req.params.token)).limit(1);
      
      if (results.length === 0) {
        return res.status(404).send(buildShareNotFoundPage());
      }

      const share = results[0];

      // Increment view count
      await db.update(sharedRuns)
        .set({ viewCount: (share.viewCount || 0) + 1 })
        .where(eq(sharedRuns.id, share.id));

      // Build a beautiful HTML landing page
      const html = buildShareLandingPage(share);
      res.setHeader("Content-Type", "text/html");
      res.send(html);
    } catch (error: any) {
      console.error("Share landing page error:", error);
      res.status(500).send("Something went wrong");
    }
  });

  // API endpoint for the app to fetch shared run data (after deep link opens)
  app.get("/api/shared-run/:token", async (req: Request, res: Response) => {
    try {
      const results = await db.select().from(sharedRuns).where(eq(sharedRuns.shareToken, req.params.token)).limit(1);
      
      if (results.length === 0) {
        return res.status(404).json({ error: "Shared run not found" });
      }

      const share = results[0];
      res.json({
        runId: share.runId,
        sharerId: share.sharerId,
        sharerName: share.sharerName,
        distanceKm: share.distanceKm,
        durationSeconds: share.durationSeconds,
        avgPace: share.avgPace,
        completedAt: share.completedAt,
      });
    } catch (error: any) {
      console.error("Get shared run error:", error);
      res.status(500).json({ error: "Failed to get shared run" });
    }
  });

  // ==================== SHARE IMAGE CMS ENDPOINTS ====================

  // Build normalized run data for share image generation
  function buildShareRunData(run: any, timezone?: string) {
    const distanceKm = normalizeDistanceMeters(run) / 1000;
    const durationSec = normalizeDurationSeconds(run);
    
    // Normalize GPS track: DB may store {latitude, longitude} or {lat, lng}
    const rawGpsSource = run.gpsTrack ?? run.gps_track;
    const rawGps = Array.isArray(rawGpsSource) ? rawGpsSource as any[] : [];
    const gpsTrack = rawGps.length > 1 ? rawGps.map((p: any) => ({
      lat: p.lat ?? p.latitude ?? 0,
      lng: p.lng ?? p.longitude ?? 0,
      ...(p.elevation != null ? { elevation: p.elevation } : {}),
      ...(p.alt != null ? { alt: p.alt } : {}),
      ...(p.altitude != null ? { altitude: p.altitude } : {}),
      // Per-point speed (m/s) + timestamp power the pace-coloured route,
      // exactly like the app's run summary map
      ...(typeof p.speed === 'number' && p.speed > 0 ? { speed: p.speed } : {}),
      // Garmin GPS tracks commonly store pace directly in min/km instead of
      // speed. Preserve it so the share map can use the identical fine-grained
      // colour variation shown on the Android run summary.
      ...(typeof p.pace === 'number' && p.pace > 0 ? { pace: p.pace } : {}),
      ...(typeof p.timestamp === 'number' ? { timestamp: p.timestamp } : {}),
    })).filter((p: any) => p.lat !== 0 && p.lng !== 0) : undefined;
    
    // Build paceData in km-split format ({km, pace, paceSeconds}) for the share image.
    // Raw pace samples ({time, value}) must NOT be used as km splits (they would draw
    // hundreds of km-marker circles) — instead they are passed separately as paceSamples
    // for fine-grained route colouring.
    const kmSplitsSource = run.kmSplits ?? run.km_splits;
    const rawKmSplits = Array.isArray(kmSplitsSource) ? kmSplitsSource as any[] : [];
    let paceDataRaw = (run.paceData ?? run.pace_data) as any;

    // Detect raw sample format vs km-split format
    let paceData: any = null;
    let paceSamples: Array<{ time: number; value: number }> | undefined = undefined;
    if (Array.isArray(paceDataRaw) && paceDataRaw.length > 0) {
      const first = paceDataRaw[0];
      if (first != null && typeof first === 'object' && (typeof first.paceSeconds === 'number' || typeof first.pace === 'string')) {
        // Already km-split format — use as-is
        paceData = paceDataRaw;
      } else if (first != null && typeof first === 'object' && typeof first.time === 'number' && typeof first.value === 'number') {
        // Raw {time, value} samples (sec/km) — fine-grained pace series
        paceSamples = paceDataRaw;
      } else if (typeof first === 'number') {
        // Flat number[] series (1 sample/sec, sec/km) — convert to {time, value}
        paceSamples = (paceDataRaw as number[]).map((v: number, i: number) => ({ time: i, value: v }));
      }
    } else if (paceDataRaw && Array.isArray(paceDataRaw.samples) && paceDataRaw.samples.length > 0) {
      // Garmin activities store fine-grained pace as
      // { avg, samples: [{ timestamp, pace }] }, where pace is min/km.
      // Some older records instead contain { time, value } samples in sec/km.
      paceSamples = paceDataRaw.samples
        .map((sample: any, index: number) => {
          const rawPace = typeof sample.value === 'number' ? sample.value : sample.pace;
          if (typeof rawPace !== 'number' || !Number.isFinite(rawPace) || rawPace <= 0) return null;

          // Values below 30 are min/km; larger values are already sec/km.
          const value = rawPace < 30 ? rawPace * 60 : rawPace;
          const time = typeof sample.time === 'number'
            ? sample.time
            : (typeof sample.timestamp === 'number' ? sample.timestamp : index);
          return { time, value };
        })
        .filter((sample: any): sample is { time: number; value: number } => sample != null);

      if (paceSamples.length < 2) paceSamples = undefined;
    }

    // Fall back to kmSplits if no valid km-split paceData
    if (!paceData && rawKmSplits.length > 0) {
      paceData = rawKmSplits.map((s: any) => {
        // s.pace may be a string "6:27" or a number (seconds per km)
        let paceSec: number;
        if (typeof s.pace === 'number') {
          paceSec = s.pace;
        } else if (typeof s.pace === 'string' && s.pace.includes(':')) {
          const parts = s.pace.split(':');
          paceSec = (parseInt(parts[0]) || 0) * 60 + (parseInt(parts[1]) || 0);
        } else if (s.paceSeconds != null) {
          paceSec = s.paceSeconds;
        } else {
          paceSec = 0;
        }
        const paceStr = typeof s.pace === 'string' ? s.pace :
          `${Math.floor(paceSec / 60)}:${String(paceSec % 60).padStart(2, '0')}`;
        return { km: s.km, pace: paceStr, paceSeconds: paceSec };
      });
    }

    // Normalize every historical heart-rate shape to the format expected by
    // share-image charts: [{ timestamp, value }].
    // Phone/watch runs commonly store a flat number[] at one sample per second;
    // Garmin records may use { samples: [{ timestamp, hr }] }.
    const heartRateRaw = (run.heartRateData ?? run.heart_rate_data) as any;
    const heartRateSource = Array.isArray(heartRateRaw)
      ? heartRateRaw
      : (heartRateRaw && Array.isArray(heartRateRaw.samples) ? heartRateRaw.samples : []);
    const heartRateData = heartRateSource
      .map((sample: any, index: number) => {
        if (typeof sample === 'number') {
          return Number.isFinite(sample) && sample > 0
            ? { timestamp: index, value: sample }
            : null;
        }
        if (!sample || typeof sample !== 'object') return null;
        const value = typeof sample.value === 'number'
          ? sample.value
          : (typeof sample.hr === 'number' ? sample.hr : sample.heartRate);
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
        const timestamp = typeof sample.timestamp === 'number'
          ? sample.timestamp
          : (typeof sample.time === 'number' ? sample.time : index);
        return { timestamp, value };
      })
      .filter((sample: any): sample is { timestamp: number; value: number } => sample != null);

    const completedAtRaw = run.completedAt ?? run.completed_at;
    const completedAt = completedAtRaw instanceof Date
      ? completedAtRaw.toISOString()
      : (typeof completedAtRaw === 'string'
          ? new Date(completedAtRaw.replace(' ', 'T') + (completedAtRaw.includes('Z') ? '' : 'Z')).toISOString()
          : undefined);

    return {
      distance: distanceKm,
      duration: durationSec,
      avgPace: run.avgPace ?? run.avg_pace ?? undefined,
      avgHeartRate: run.avgHeartRate ?? run.avg_heart_rate ?? undefined,
      maxHeartRate: run.maxHeartRate ?? run.max_heart_rate ?? undefined,
      calories: run.calories || undefined,
      cadence: run.cadence || undefined,
      totalSteps: run.totalSteps ?? run.total_steps ?? undefined,
      elevation: run.elevation || undefined,
      elevationGain: run.elevationGain ?? run.elevation_gain ?? undefined,
      elevationLoss: run.elevationLoss ?? run.elevation_loss ?? undefined,
      // Altitude extremes — the share image's "Elevation" figure is max − min, not the
      // accumulated gain (see elevationRangeFor() in share-image-service).
      minElevation: run.minElevation ?? run.min_elevation ?? undefined,
      maxElevation: run.maxElevation ?? run.max_elevation ?? undefined,
      steepestIncline: run.steepestIncline ?? run.steepest_incline ?? undefined,
      steepestDecline: run.steepestDecline ?? run.steepest_decline ?? undefined,
      difficulty: run.difficulty || undefined,
      gpsTrack,
      heartRateData: heartRateData.length > 0 ? heartRateData : undefined,
      cadenceData: (run.cadenceData ?? run.cadence_data) || undefined,
      paceData,
      paceSamples,
      completedAt,
      name: run.name || undefined,
      weatherData: (run.weatherData ?? run.weather_data) || undefined,
      timezone: timezone || undefined,
      sessionPhases: Array.isArray(run.sessionPhases ?? run.session_phases) ? (run.sessionPhases ?? run.session_phases) : undefined,
      workoutType: run.workoutType ?? run.workout_type ?? undefined,
    };
  }

  /** Badges & Awards template and the Badges sticker need the runner's badges; nothing else does. */
  async function shareBadgesIfUsed(userId: string, runId: string, templateId: string, stickers: any): Promise<any> {
    const used = templateId === "achievement"
      || (Array.isArray(stickers) && stickers.some((s: any) => s?.widgetId === "badges-earned"));
    if (!used) return undefined;
    const { loadShareBadges } = await import("./routes-badges");
    return loadShareBadges(userId, runId);
  }

  /** Year in Review templates need the runner's year (server/year-in-review.ts); nothing else does. */
  async function shareYearIfUsed(userId: string, templateId: string, run: any, timezone: string): Promise<any> {
    const { isYearTemplate } = await import("./share-image-service");
    if (!isYearTemplate(templateId)) return undefined;
    const { loadYearInReview, yearInReviewYear } = await import("./year-in-review");
    // The year of the cards, else the year of the run being shared.
    const year = yearInReviewYear(new Date(), timezone)
      ?? Number(String(run?.runDate ?? run?.run_date ?? run?.completedAt ?? new Date().toISOString()).slice(0, 4));
    return loadYearInReview(userId, year, timezone);
  }

  /**
   * A year card with no run (My Data → Your year): { templateId: year template, year, no runId }.
   * Returns the rendered image, or null when this isn't a year-only request.
   */
  async function yearOnlyShareRequest(req: AuthenticatedRequest, opts: { preview: boolean }): Promise<Buffer | null | "bad-year"> {
    const { templateId, runId, year: rawYear, badges, aspectRatio, customBackground, backgroundColor, backgroundOpacity, backgroundBlur, customStickers } = req.body ?? {};
    if (runId) return null;
    const { isYearTemplate, isBadgeShowcaseTemplate, generateShareImage } = await import("./share-image-service");
    // From the trophy cabinet: a badge showcase card, no run.
    if (badges && templateId && isBadgeShowcaseTemplate(templateId)) {
      const { loadBadgeShowcase } = await import("./routes-badges");
      const userId = req.user!.userId;
      const user = await storage.getUser(userId);
      return generateShareImage({
        templateId, aspectRatio: aspectRatio || "9:16", stickers: [],
        runData: { distance: 0, duration: 0, badgeShowcase: await loadBadgeShowcase(userId, user?.timezone || undefined) } as any,
        userName: user?.name || undefined,
        customBackground: customBackground || undefined,
        backgroundColor: backgroundColor || undefined,
        backgroundOpacity: backgroundOpacity ?? undefined,
        backgroundBlur: backgroundBlur ?? undefined,
        customStickers: customStickers || undefined,
      }, { preview: opts.preview });
    }
    if (rawYear == null) return null;
    if (!templateId || !isYearTemplate(templateId)) return null;
    const { yearReviewTimezone, parseReviewYear } = await import("./routes-year-in-review");
    const userId = req.user!.userId;
    const timezone = await yearReviewTimezone(userId);
    const year = parseReviewYear(rawYear, timezone);
    if (year == null) return "bad-year";
    const { loadYearInReview } = await import("./year-in-review");
    const user = await storage.getUser(userId);
    return generateShareImage({
      templateId,
      aspectRatio: aspectRatio || "9:16",
      stickers: [],
      runData: { distance: 0, duration: 0, timezone, year: await loadYearInReview(userId, year, timezone) } as any,
      userName: user?.name || undefined,
      customBackground: customBackground || undefined,
      backgroundColor: backgroundColor || undefined,
      backgroundOpacity: backgroundOpacity ?? undefined,
      backgroundBlur: backgroundBlur ?? undefined,
      customStickers: customStickers || undefined,
    }, { preview: opts.preview });
  }

  app.get("/api/share/templates", optionalAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { listShareTemplates, shareTemplatesForRun, yearTemplates, badgeShowcaseTemplates, STICKER_WIDGETS } = await import("./share-image-service");
      // ?badges=1 : the share editor opened from the trophy cabinet, with no run.
      if (req.query.badges === "1" || req.query.badges === "true") {
        return res.json({ templates: badgeShowcaseTemplates(), stickers: [] });
      }
      // ?year= : the share editor opened from My Data → Your year, with no run (routes-year-in-review.ts).
      const year = Number(req.query.year);
      if (Number.isInteger(year) && year >= 2005 && year <= new Date().getUTCFullYear() + 1) {
        return res.json({ templates: yearTemplates(year), stickers: [] });
      }
      // ?runId= (signed in, own run): templates for that run, e.g. Session Ring first for a run with reps.
      const runId = typeof req.query.runId === "string" ? req.query.runId : null;
      if (runId && req.user) {
        const run = await storage.getRun(runId).catch(() => null);
        if (run && run.userId === req.user.userId) {
          return res.json({ templates: shareTemplatesForRun(buildShareRunData(run)), stickers: STICKER_WIDGETS });
        }
      }
      res.json({ templates: listShareTemplates(), stickers: STICKER_WIDGETS });
    } catch (error: any) {
      console.error("Get templates error:", error);
      res.status(500).json({ error: "Failed to get templates" });
    }
  });

  // Share videos (server/share-video.ts): the "Video" choice for animated templates. POST takes the
  // same body as /api/share/generate (a run, or a year from My Data) and answers
  // {status: ready | rendering | failed, videoId}, waiting up to 20 s; the apps repeat it every few
  // seconds until ready, then GET /api/share/video/:videoId. Finished videos are kept, so a second
  // share is instant.
  async function shareVideoInput(req: AuthenticatedRequest) {
    const b = req.body || {};
    const { VIDEO_TEMPLATE_IDS, isYearTemplate, isBadgeShowcaseTemplate, hasSessionReps } = await import("./share-image-service");
    const templateId = String(b.templateId || "");
    if (!VIDEO_TEMPLATE_IDS.has(templateId)) return { error: 400, message: "This design has no video" } as const;
    const aspectRatio = (["9:16", "4:5", "1:1"].includes(b.aspectRatio) ? b.aspectRatio : "9:16") as "9:16" | "4:5" | "1:1";
    const userId = req.user!.userId;
    const extras = {
      backgroundColor: typeof b.backgroundColor === "string" ? b.backgroundColor : undefined,
      customBackground: typeof b.customBackground === "string" && b.customBackground ? b.customBackground : undefined,
      backgroundOpacity: typeof b.backgroundOpacity === "number" ? b.backgroundOpacity : undefined,
      backgroundBlur: typeof b.backgroundBlur === "number" ? b.backgroundBlur : undefined,
      ringLayout: templateId === "stats-grid" && b.ringLayout && typeof b.ringLayout === "object" ? b.ringLayout : undefined,
    };
    const user = await storage.getUser(userId);
    if (!b.runId && b.badges && isBadgeShowcaseTemplate(templateId)) {
      const { loadBadgeShowcase } = await import("./routes-badges");
      return { input: { ownerId: userId, label: "badges", request: {
        templateId, aspectRatio, stickers: [], userName: user?.name || undefined, ...extras,
        runData: { distance: 0, duration: 0, badgeShowcase: await loadBadgeShowcase(userId, user?.timezone || undefined) } as any,
      } } };
    }
    if (!b.runId) {
      // My Data → Your year: a year card with no run.
      if (!isYearTemplate(templateId) || b.year == null) return { error: 400, message: "runId or year is required" } as const;
      const { yearReviewTimezone, parseReviewYear } = await import("./routes-year-in-review");
      const timezone = await yearReviewTimezone(userId);
      const year = parseReviewYear(b.year, timezone);
      if (year == null) return { error: 400, message: "Invalid year" } as const;
      const { loadYearInReview } = await import("./year-in-review");
      return { input: { ownerId: userId, label: `year-${year}`, request: {
        templateId, aspectRatio, stickers: [], userName: user?.name || undefined, ...extras,
        runData: { distance: 0, duration: 0, timezone, year: await loadYearInReview(userId, year, timezone) } as any,
      } } };
    }
    const runId = String(b.runId);
    const run = await storage.getRun(runId);
    if (!run) return { error: 404, message: "Run not found" } as const;
    if (run.userId !== userId) return { error: 403, message: "You can only share your own runs" } as const;
    const notifPrefs = await storage.getNotificationPreferences(userId);
    const timezone = notifPrefs?.coachingPlanReminderTimezone || user?.timezone || "UTC";
    const runData = { ...buildShareRunData(run, timezone), year: await shareYearIfUsed(userId, templateId, run, user?.timezone || timezone) };
    if ((templateId === "session-ring" || templateId === "hill-repeats") && !hasSessionReps(runData)) {
      return { error: 422, message: "This run has no reps to animate" } as const;
    }
    return { input: { ownerId: userId, label: runId, request: { templateId, aspectRatio, stickers: [], userName: user?.name || undefined, ...extras, runData } } };
  }

  app.post("/api/share/video", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const got = await shareVideoInput(req);
      if ("error" in got) return res.status(got.error as number).json({ status: "failed", error: got.message });
      const { startShareVideo, waitForShareVideo } = await import("./share-video");
      const started = startShareVideo(got.input);
      if (started.status === "failed") return res.status(500).json({ status: "failed", error: "Couldn't make the video. Try again." });
      if (started.status === "ready") return res.json({ status: "ready", videoId: started.key });
      const ready = await waitForShareVideo(started.key, 20_000);
      res.json(ready ? { status: "ready", videoId: started.key } : { status: "rendering", videoId: started.key, retryAfterSeconds: 3 });
    } catch (error: any) {
      console.error("Share video error:", error);
      res.status(500).json({ status: "failed", error: "Couldn't make the video. Try again." });
    }
  });

  app.get("/api/share/video/:videoId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { shareVideoFileFor } = await import("./share-video");
      const file = shareVideoFileFor(String(req.params.videoId), req.user!.userId);
      if (!file) return res.status(404).json({ error: "Video not ready", status: "rendering" });
      res.set({
        "Content-Type": "video/mp4",
        "Content-Disposition": `inline; filename="ai-run-coach-${String(req.params.videoId).slice(0, 8)}.mp4"`,
        "Cache-Control": "private, max-age=3600",
      });
      res.sendFile(file);
    } catch (error: any) {
      console.error("Share video download error:", error);
      res.status(500).json({ error: "Failed to send video" });
    }
  });

  app.post("/api/share/generate", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const yearImage = await yearOnlyShareRequest(req, { preview: false });
      if (yearImage === "bad-year") return res.status(400).json({ error: "Invalid year" });
      if (yearImage) {
        res.set({
          "Content-Type": "image/png",
          "Content-Length": yearImage.length.toString(),
          "Content-Disposition": `inline; filename="ai-run-coach-${req.body.badges ? "badges" : `year-${req.body.year}`}.png"`,
          "Cache-Control": "private, max-age=600",
        });
        return res.send(yearImage);
      }
      const { templateId, aspectRatio, stickers, runId, customBackground, backgroundColor, backgroundOpacity, backgroundBlur, customStickers, ringLayout, customCaption } = req.body;
      if (!templateId || !runId) {
        return res.status(400).json({ error: "templateId and runId are required" });
      }

      const run = await storage.getRun(runId);
      if (!run) {
        return res.status(404).json({ error: "Run not found" });
      }

      if (run.userId !== req.user!.userId) {
        return res.status(403).json({ error: "You can only share your own runs" });
      }

      const [user, notifPrefs] = await Promise.all([
        storage.getUser(req.user!.userId),
        storage.getNotificationPreferences(req.user!.userId),
      ]);
      const userTimezone = notifPrefs?.coachingPlanReminderTimezone || "UTC";

      const { generateShareImage } = await import("./share-image-service");
      
      const imageBuffer = await generateShareImage({
        templateId,
        aspectRatio: aspectRatio || "9:16",
        stickers: stickers || [],
        runData: { ...buildShareRunData(run, userTimezone), badges: await shareBadgesIfUsed(req.user!.userId, runId, templateId, stickers), year: await shareYearIfUsed(req.user!.userId, templateId, run, user?.timezone || userTimezone) },
        userName: user?.name || undefined,
        customBackground: customBackground || undefined,
        backgroundColor: backgroundColor || undefined,
        backgroundOpacity: backgroundOpacity ?? undefined,
        backgroundBlur: backgroundBlur ?? undefined,
        customStickers: customStickers || undefined,
        ringLayout: ringLayout || undefined,
        customCaption: customCaption || undefined,
      });

      res.set({
        "Content-Type": "image/png",
        "Content-Length": imageBuffer.length.toString(),
        "Content-Disposition": `inline; filename="ai-run-coach-${runId}.png"`,
        "Cache-Control": "public, max-age=3600",
      });
      res.send(imageBuffer);
    } catch (error: any) {
      console.error("Generate share image error:", error);
      res.status(500).json({ error: "Failed to generate image" });
    }
  });

  app.post("/api/share/preview", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const yearImage = await yearOnlyShareRequest(req, { preview: true });
      if (yearImage === "bad-year") return res.status(400).json({ error: "Invalid year" });
      if (yearImage) return res.json({ image: `data:image/jpeg;base64,${yearImage.toString("base64")}` });
      const { templateId, aspectRatio, stickers, runId, customBackground, backgroundColor, backgroundOpacity, backgroundBlur, customStickers, ringLayout, customCaption } = req.body;
      if (!templateId || !runId) {
        return res.status(400).json({ error: "templateId and runId are required" });
      }

      const run = await storage.getRun(runId);
      if (!run) {
        return res.status(404).json({ error: "Run not found" });
      }

      if (run.userId !== req.user!.userId) {
        return res.status(403).json({ error: "You can only share your own runs" });
      }

      const [user, notifPrefs] = await Promise.all([
        storage.getUser(req.user!.userId),
        storage.getNotificationPreferences(req.user!.userId),
      ]);
      const userTimezone = notifPrefs?.coachingPlanReminderTimezone || "UTC";

      const { generateShareImage } = await import("./share-image-service");

      const imageBuffer = await generateShareImage({
        templateId,
        aspectRatio: aspectRatio || "9:16",
        stickers: stickers || [],
        runData: { ...buildShareRunData(run, userTimezone), badges: await shareBadgesIfUsed(req.user!.userId, runId, templateId, stickers), year: await shareYearIfUsed(req.user!.userId, templateId, run, user?.timezone || userTimezone) },
        userName: user?.name || undefined,
        customBackground: customBackground || undefined,
        backgroundColor: backgroundColor || undefined,
        backgroundOpacity: backgroundOpacity ?? undefined,
        backgroundBlur: backgroundBlur ?? undefined,
        customStickers: customStickers || undefined,
        ringLayout: ringLayout || undefined,
        customCaption: customCaption || undefined,
      }, { preview: true });

      // Half-size JPEG: both apps decode any data-URI image type.
      const base64 = imageBuffer.toString("base64");
      res.json({ image: `data:image/jpeg;base64,${base64}` });
    } catch (error: any) {
      console.error("Generate preview error:", error);
      res.status(500).json({ error: "Failed to generate preview" });
    }
  });

  // ==================== APP VERSION CHECK ====================
  //
  // Called by the Android app at startup (no auth required — runs before login in some paths).
  // Returns the minimum required and latest recommended versions for:
  //   - The Android app (versionCode + versionName)
  //   - The Garmin Connect IQ companion app (semantic version string)
  //
  // Versions are configured via environment variables so they can be updated instantly
  // without a server deploy. Defaults are hardcoded here as the current known-good versions.
  //
  // ENV VARS:
  //   ANDROID_MIN_VERSION_CODE   – minimum versionCode still allowed (older = force update)
  //   ANDROID_LATEST_VERSION_CODE – latest versionCode on Play Store
  //   ANDROID_LATEST_VERSION_NAME – human-readable e.g. "1.6.0"
  //   ANDROID_PLAY_STORE_URL      – Play Store listing URL
  //   ANDROID_RELEASE_NOTE        – one-sentence what's new for the Android app
  //   GARMIN_LATEST_VERSION       – latest Connect IQ companion version e.g. "3.4.13";
  //                                 unset = no watch-update prompt ("" rather than null: Android
  //                                 2.0.74 and older read it as a non-null String)
  //   GARMIN_MIN_VERSION          – optional: minimum required companion version (older = show update prompt)
  //   GARMIN_RELEASE_NOTE         – one-sentence what's new for the Garmin app
  //   GARMIN_CONNECT_IQ_STORE_URL – Connect IQ listing URL
  //   WEAR_LATEST_VERSION         – latest Wear OS (Galaxy Watch) app versionName e.g. "1.0.9";
  //                                 unset = no watch-update prompt (set it once that build is live)
  //   WEAR_RELEASE_NOTE           – one-sentence what's new for the Wear OS app
  //   IOS_LATEST_VERSION          – latest version on App Store e.g. "1.6.0"
  //   IOS_MIN_VERSION             – minimum required iOS version (older = show update prompt)
  //   IOS_APP_STORE_URL           – App Store listing URL
  //   IOS_RELEASE_NOTE            – one-sentence what's new for the iOS app
  app.get("/api/app/version-check", async (req: Request, res: Response) => {
    try {
      res.json({
        android: {
          latestVersionCode: parseInt(process.env.ANDROID_LATEST_VERSION_CODE || "29"),
          latestVersionName: process.env.ANDROID_LATEST_VERSION_NAME || "1.9.0",
          minVersionCode:    parseInt(process.env.ANDROID_MIN_VERSION_CODE    || "29"),
          playStoreUrl:      process.env.ANDROID_PLAY_STORE_URL ||
                             "https://play.google.com/store/apps/details?id=live.airuncoach.airuncoach",
          releaseNote:       process.env.ANDROID_RELEASE_NOTE ||
                             "Major user experience improvements, smoother forms, and improved keyboard handling.",
        },
        garmin: {
          latestVersion:    process.env.GARMIN_LATEST_VERSION     || "",
          minVersion:       process.env.GARMIN_MIN_VERSION        || "1.0.0",
          connectIqStoreUrl: process.env.GARMIN_CONNECT_IQ_STORE_URL ||
                             "https://apps.garmin.com/en-NZ/apps/91452a05-d077-4707-a9a3-0e98277f6017",
          releaseNote:       process.env.GARMIN_RELEASE_NOTE      || "",
        },
        wear: {
          latestVersion: process.env.WEAR_LATEST_VERSION || null,
          releaseNote:   process.env.WEAR_RELEASE_NOTE   || "",
        },
        ios: {
          latestVersion: process.env.IOS_LATEST_VERSION || "1.9.0",
          minVersion:    process.env.IOS_MIN_VERSION    || "1.0.0",
          appStoreUrl:   process.env.IOS_APP_STORE_URL  ||
                         "https://apps.apple.com/nz/app/ai-run-coach/id6762181649",
          releaseNote:   process.env.IOS_RELEASE_NOTE   || "",
        },
      });
    } catch (error: any) {
      console.error("Version check error:", error);
      res.status(500).json({ error: "Failed to get version info" });
    }
  });

  // ==================== HEALTH INSIGHTS ENDPOINTS ====================
  
  // HEALTH - Get today's health snapshot
  app.get("/api/health/today", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { getTodaySnapshot } = await import('./health-insights-service');
      const snapshot = await getTodaySnapshot(req.user.userId);
      res.json(snapshot);
    } catch (error: any) {
      console.error("Get today snapshot error:", error);
      res.status(500).json({ error: "Failed to get health snapshot" });
    }
  });

  // HEALTH - Get sleep details
  app.get("/api/health/sleep", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { getSleepDetails } = await import('./health-insights-service');
      const date = (req.query.date as string) || new Date().toISOString().split('T')[0];
      const details = await getSleepDetails(req.user.userId, date);
      if (!details) {
        return res.status(404).json({ error: "No sleep data for this date" });
      }
      res.json(details);
    } catch (error: any) {
      console.error("Get sleep details error:", error);
      res.status(500).json({ error: "Failed to get sleep details" });
    }
  });

  // HEALTH - Get recovery status
  app.get("/api/health/recovery", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { getRecoveryStatus } = await import('./health-insights-service');
      const status = await getRecoveryStatus(req.user.userId);
      res.json(status);
    } catch (error: any) {
      console.error("Get recovery status error:", error);
      res.status(500).json({ error: "Failed to get recovery status" });
    }
  });

  // HEALTH - Get daily wellness metrics
  app.get("/api/health/daily", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { getDailyWellness } = await import('./health-insights-service');
      const date = (req.query.date as string) || new Date().toISOString().split('T')[0];
      const wellness = await getDailyWellness(req.user.userId, date);
      if (!wellness) {
        return res.status(404).json({ error: "No wellness data for this date" });
      }
      res.json(wellness);
    } catch (error: any) {
      console.error("Get daily wellness error:", error);
      res.status(500).json({ error: "Failed to get daily wellness" });
    }
  });

  // HEALTH - Get health metrics
  app.get("/api/health/metrics", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { getHealthMetrics } = await import('./health-insights-service');
      const metrics = await getHealthMetrics(req.user.userId);
      res.json(metrics);
    } catch (error: any) {
      console.error("Get health metrics error:", error);
      res.status(500).json({ error: "Failed to get health metrics" });
    }
  });

  // HEALTH - Get health insights
  app.get("/api/health/insights", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { getHealthInsights } = await import('./health-insights-service');
      const insights = await getHealthInsights(req.user.userId);
      res.json(insights);
    } catch (error: any) {
      console.error("Get health insights error:", error);
      res.status(500).json({ error: "Failed to get health insights" });
    }
  });

  // HEALTH - Get trend data
  app.get("/api/health/trends", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { getTrendData } = await import('./health-insights-service');
      const days = parseInt((req.query.days as string) || '7', 10);
      const trends = await getTrendData(req.user.userId, days);
      res.json(trends);
    } catch (error: any) {
      console.error("Get trend data error:", error);
      res.status(500).json({ error: "Failed to get trend data" });
    }
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // GROUP RUNS
  // ═══════════════════════════════════════════════════════════════════════════

  /** Helper: build the full GroupRun JSON object with computed per-user fields */
  async function buildGroupRunResponse(groupRunId: string, requestingUserId: string) {
    const [gr] = await db.select({
      id: groupRuns.id,
      hostUserId: groupRuns.hostUserId,
      title: groupRuns.title,
      description: groupRuns.description,
      meetingPoint: groupRuns.meetingPoint,
      meetingLat: groupRuns.meetingLat,
      meetingLng: groupRuns.meetingLng,
      targetDistance: groupRuns.targetDistance,
      plannedStartAt: groupRuns.plannedStartAt,
      maxParticipants: groupRuns.maxParticipants,
      isPublic: groupRuns.isPublic,
      status: groupRuns.status,
      inviteToken: groupRuns.inviteToken,
      createdAt: groupRuns.createdAt,
    }).from(groupRuns).where(eq(groupRuns.id, groupRunId));
    if (!gr) return null;

    const participants = await db
      .select({
        userId: groupRunParticipants.userId,
        role: groupRunParticipants.role,
        invitationStatus: groupRunParticipants.invitationStatus,
        readyToStart: groupRunParticipants.readyToStart,
        runId: groupRunParticipants.runId,
        startedAt: groupRunParticipants.startedAt,
        completedAt: groupRunParticipants.completedAt,
        name: users.name,
        profilePic: users.profilePic,
      })
      .from(groupRunParticipants)
      .innerJoin(users, eq(users.id, groupRunParticipants.userId))
      .where(eq(groupRunParticipants.groupRunId, groupRunId));

    const myParticipant = participants.find(p => p.userId === requestingUserId);
    const host = await db.select({ name: users.name }).from(users).where(eq(users.id, gr.hostUserId)).limit(1);

    return {
      id: gr.id,
      name: gr.title ?? "Group Run",
      title: gr.title ?? "Group Run",
      description: gr.description,
      creatorId: gr.hostUserId,
      hostUserId: gr.hostUserId,
      creatorName: host[0]?.name ?? "Unknown",
      meetingPoint: gr.meetingPoint,
      meetingLat: gr.meetingLat,
      meetingLng: gr.meetingLng,
      distance: gr.targetDistance ?? 5.0,
      dateTime: gr.plannedStartAt?.toISOString() ?? "",
      plannedStartAt: gr.plannedStartAt?.toISOString() ?? null,
      maxParticipants: gr.maxParticipants,
      currentParticipants: participants.filter(p => p.invitationStatus === "accepted").length,
      isPublic: gr.isPublic,
      status: gr.status,
      inviteToken: gr.inviteToken,
      createdAt: gr.createdAt?.toISOString() ?? null,
      isJoined: !!myParticipant && myParticipant.invitationStatus === "accepted",
      isOrganiser: gr.hostUserId === requestingUserId,
      myInvitationStatus: myParticipant?.invitationStatus ?? null,
      participants: participants.map(p => ({
        userId: p.userId,
        userName: p.name,
        profilePic: p.profilePic,
        invitationStatus: p.invitationStatus,
        role: p.role,
        runId: p.runId,
        readyToStart: p.readyToStart,
        startedAt: p.startedAt?.toISOString() ?? null,
        completedAt: p.completedAt?.toISOString() ?? null,
        // Live state for the in-run panel / detail screen: finished (run linked or marked
        // done) > running (app started recording) > not_started.
        runStatus: p.runId || p.completedAt ? "finished" : p.startedAt ? "running" : "not_started",
      })),
    };
  }

  // PUT /api/group-runs/:id — update group run details (organiser only)
  app.put("/api/group-runs/:id", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      const userId = req.user!.userId;
      const { name, description, meetingPoint, meetingLat, meetingLng, distance, dateTime, maxParticipants, isPublic } = req.body;

      // Check that user is organiser
      const [gr] = await db.select({ hostUserId: groupRuns.hostUserId }).from(groupRuns).where(eq(groupRuns.id, id));
      if (!gr) return res.status(404).json({ error: "Group run not found" });
      if (gr.hostUserId !== userId) return res.status(403).json({ error: "Only the organiser can edit this run" });

      // Build update object with only provided fields — mapped to the REAL column names
      // (title / targetDistance / plannedStartAt). This previously wrote `name`/`distance`/
      // `dateTime`, which aren't columns, so edits to those three silently never persisted.
      const updateData: Partial<typeof groupRuns.$inferInsert> = {};
      if (name !== undefined) updateData.title = name;
      if (description !== undefined) updateData.description = description;
      if (meetingPoint !== undefined) updateData.meetingPoint = meetingPoint;
      if (meetingLat !== undefined) updateData.meetingLat = meetingLat;
      if (meetingLng !== undefined) updateData.meetingLng = meetingLng;
      if (distance !== undefined) updateData.targetDistance = Number(distance);
      if (dateTime !== undefined) updateData.plannedStartAt = new Date(dateTime);
      if (maxParticipants !== undefined) updateData.maxParticipants = Number(maxParticipants);
      if (isPublic !== undefined) updateData.isPublic = isPublic;

      if (Object.keys(updateData).length > 0) {
        await db.update(groupRuns).set(updateData).where(eq(groupRuns.id, id));
      }

      const updated = await buildGroupRunResponse(id, userId);
      if (!updated) return res.status(404).json({ error: "Group run not found" });
      res.json(updated);
    } catch (error: any) {
      console.error("[PUT /api/group-runs/:id]", error);
      res.status(500).json({ error: "Failed to update group run" });
    }
  });

  // GET /api/group-runs/by-run/:runId — look up which group run a specific run belongs to
  app.get("/api/group-runs/by-run/:runId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { runId } = req.params;
      // First try the direct stamp on the run row (set by the complete endpoint)
      const [runRow] = await db.select({ groupRunId: runs.groupRunId }).from(runs).where(eq(runs.id, runId));
      const groupRunId = runRow?.groupRunId;
      if (!groupRunId) return res.status(404).json({ error: "Not a group run" });

      const [gr] = await db.select({ id: groupRuns.id, title: groupRuns.title }).from(groupRuns).where(eq(groupRuns.id, groupRunId));
      if (!gr) return res.status(404).json({ error: "Group run not found" });

      res.json({ groupRunId: gr.id, groupRunName: gr.title });
    } catch (error: any) {
      console.error("[GET /api/group-runs/by-run/:runId]", error);
      res.status(500).json({ error: "Failed to look up group run" });
    }
  });

  // POST /api/group-runs/:id/debrief — AI post-run narrative comparing user vs group
  app.post("/api/group-runs/:id/debrief", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      const userId = req.user!.userId;

      // Fetch the group run
      const groupRun = await db.select({ id: groupRuns.id, title: groupRuns.title, hostUserId: groupRuns.hostUserId }).from(groupRuns).where(eq(groupRuns.id, id)).limit(1);
      if (groupRun.length === 0) return res.status(404).json({ error: "Group run not found" });
      const gr = groupRun[0];

      // Fetch all participants with their linked runs
      const participants = await db.select().from(groupRunParticipants)
        .where(eq(groupRunParticipants.groupRunId, id));

      if (participants.length < 2) {
        return res.json({ debrief: "Not enough participants to generate a group comparison." });
      }

      // Fetch run data for each participant who has a linked run. Field names are the
      // Drizzle schema's (cadence / elevationGain) — this previously read avgCadence /
      // totalElevationGain, which don't exist, so the prompt always said "not recorded".
      const participantData = await Promise.all(participants.map(async p => {
        const user = await db.select().from(users).where(eq(users.id, p.userId)).limit(1);
        const name = user[0]?.name || user[0]?.username || "Runner";
        const run: any = p.runId ? await storage.getRun(p.runId) : null;
        return {
          name,
          userId: p.userId,
          role: p.role,
          hasRun: !!run,
          startedAt: p.startedAt ?? null,
          completedAt: p.completedAt ?? null,
          rawDistance: run ? (run.distance ?? 0) : null,
          rawDuration: run ? (run.duration ?? 0) : null,
          avgHeartRate: run?.avgHeartRate || null,
          avgCadence: run?.cadence || null,
          totalElevationGain: run?.elevationGain ?? null,
        };
      }));

      const currentUser = participantData.find(p => p.userId === userId);
      if (!currentUser?.hasRun) {
        return res.json({ debrief: "Complete your run first to generate a personalised group debrief." });
      }

      // Same ranking as the results table (group-run-results.ts).
      const rankedAll = rankGroupResults(participantData, (await storage.getGroupRun(id))?.targetDistance);
      const ranked = rankedAll
        .filter(r => r.rank != null)
        .map(r => ({ ...r, ...participantData.find(p => p.userId === r.userId)!, rank: r.rank }));
      const finishers = ranked;
      const me = ranked.find(p => p.userId === userId);
      if (!me) {
        return res.json({ debrief: "Your run was too short to compare with the group." });
      }

      const userRank = me.rank!;
      const groupAvgPace = ranked.reduce((sum, p) => sum + p.paceSecondsPerKm!, 0) / ranked.length;
      const userPace = me.paceSecondsPerKm!;
      const paceVsGroupSec = groupAvgPace - userPace; // positive = user faster
      const paceVsGroupPct = Math.abs(paceVsGroupSec / groupAvgPace * 100);
      const stillOut = rankedAll.filter(r => r.status !== "finished").length;

      const prompt = `You are an elite running coach giving a personalised post-run debrief after a group run.

GROUP RUN: "${gr.title || 'Group Run'}"
Total participants who finished: ${finishers.length}
Current user "${currentUser.name}" finished rank ${userRank} of ${finishers.length}

CURRENT USER STATS:
- Pace: ${me.pace}/km
- HR: ${currentUser.avgHeartRate ? currentUser.avgHeartRate + ' bpm' : 'not recorded'}
- Cadence: ${currentUser.avgCadence ? currentUser.avgCadence + ' spm' : 'not recorded'}
- Elevation gain: ${currentUser.totalElevationGain ? currentUser.totalElevationGain + 'm' : 'not recorded'}

GROUP COMPARISON:
- User was ${paceVsGroupSec > 0 ? `${paceVsGroupPct.toFixed(1)}% faster` : `${paceVsGroupPct.toFixed(1)}% slower`} than group average pace
- Top finisher: ${ranked[0]?.name} (${ranked[0]?.pace ? ranked[0].pace + '/km' : 'unknown pace'})
${stillOut > 0 ? `- ${stillOut} runner(s) are still out on the course, so this ranking is provisional — say so briefly.` : ''}

Write a 3-4 sentence personalised debrief in a warm, encouraging coaching voice. Include:
1. A specific insight about their performance vs the group (pace, HR efficiency, or cadence)
2. One genuine strength to build on
3. One specific actionable focus for next time
Keep it conversational, not clinical. No bullet points — just natural sentences.`;

      const OpenAI = (await import("openai")).default;
      const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

      const completion = await openai.chat.completions.create({
        model: "gpt-4o",
        messages: [{ role: "user", content: prompt }],
        max_tokens: 300,
        temperature: 0.7,
      });

      const debrief = completion.choices[0]?.message?.content?.trim() || "Great effort today!";
      res.json({ debrief, rank: userRank, totalFinishers: finishers.length });
    } catch (error: any) {
      console.error("[POST /api/group-runs/:id/debrief]", error);
      res.status(500).json({ error: "Failed to generate debrief" });
    }
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // ADMIN COST DASHBOARD ROUTES
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * GET /api/admin/verify
   * Quick admin status check using JWT.
   */
  app.get("/api/admin/verify", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const user = await storage.getUser(req.user!.userId);
      if (!user?.isAdmin) return res.status(403).json({ error: "Forbidden" });
      res.json({ isAdmin: true });
    } catch {
      res.status(500).json({ error: "Failed to verify admin" });
    }
  });

  /**
   * GET /api/admin/costs/overview
   * Company-wide cost summary for the selected month (default: current).
   * Admin-only.
   */
  app.get("/api/admin/costs/overview", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const user = await storage.getUser(req.user!.userId);
      if (!user?.isAdmin) return res.status(403).json({ error: "Forbidden" });

      const yearMonth = (req.query.yearMonth as string) || (() => {
        const now = new Date();
        return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
      })();

      // Company-wide API cost totals from api_cost_logs
      const [startDate] = [new Date(`${yearMonth}-01T00:00:00Z`)];
      const endDate = new Date(startDate);
      endDate.setUTCMonth(endDate.getUTCMonth() + 1);

      const costRows = await db
        .select({
          service: apiCostLogs.service,
          totalCostUsd: sql<number>`COALESCE(SUM(${apiCostLogs.estimatedCostUsd}), 0)`,
          totalInputTokens: sql<number>`COALESCE(SUM(${apiCostLogs.inputTokens}), 0)`,
          totalOutputTokens: sql<number>`COALESCE(SUM(${apiCostLogs.outputTokens}), 0)`,
          totalCharacters: sql<number>`COALESCE(SUM(${apiCostLogs.characters}), 0)`,
          totalRequests: sql<number>`COALESCE(SUM(${apiCostLogs.requests}), 0)`,
          callCount: sql<number>`COUNT(*)`,
        })
        .from(apiCostLogs)
        .where(and(
          gte(apiCostLogs.createdAt, startDate),
          lt(apiCostLogs.createdAt, endDate)
        ))
        .groupBy(apiCostLogs.service);

      // Operation-level breakdown (coaching vs analysis vs TTS etc.)
      const operationRows = await db
        .select({
          service: apiCostLogs.service,
          operation: apiCostLogs.operation,
          totalCostUsd: sql<number>`COALESCE(SUM(${apiCostLogs.estimatedCostUsd}), 0)`,
          totalInputTokens: sql<number>`COALESCE(SUM(${apiCostLogs.inputTokens}), 0)`,
          totalOutputTokens: sql<number>`COALESCE(SUM(${apiCostLogs.outputTokens}), 0)`,
          totalCharacters: sql<number>`COALESCE(SUM(${apiCostLogs.characters}), 0)`,
          totalRequests: sql<number>`COALESCE(SUM(${apiCostLogs.requests}), 0)`,
          callCount: sql<number>`COUNT(*)`,
        })
        .from(apiCostLogs)
        .where(and(
          gte(apiCostLogs.createdAt, startDate),
          lt(apiCostLogs.createdAt, endDate)
        ))
        .groupBy(apiCostLogs.service, apiCostLogs.operation);

      // Infra costs (manually entered)
      const infraRow = await db
        .select()
        .from(infraCosts)
        .where(eq(infraCosts.yearMonth, yearMonth))
        .limit(1);

      // User counts by tier
      const tierCounts = await db
        .select({
          tier: users.subscriptionTier,
          count: sql<number>`COUNT(*)`,
        })
        .from(users)
        .groupBy(users.subscriptionTier);

      // Total active users this month (had runs)
      const activeUsersRow = await db
        .select({ count: sql<number>`COUNT(DISTINCT ${runs.userId})` })
        .from(runs)
        .where(and(
          gte(runs.completedAt, startDate),
          lt(runs.completedAt, endDate)
        ));

      const totalUsers = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(users);

      const apiCosts = Object.fromEntries(costRows.map(r => [r.service, r]));
      const infra = infraRow[0] ?? { replitCostUsd: 0, neonCostUsd: 0, otherCostUsd: 0 };

      const openaiChatCost = Number(apiCosts["openai_chat"]?.totalCostUsd ?? 0);
      const openaiTtsCost = Number(apiCosts["openai_tts"]?.totalCostUsd ?? 0);
      const pollyCost = Number(apiCosts["polly"]?.totalCostUsd ?? 0);
      const graphhopperCost = Number(apiCosts["graphhopper"]?.totalCostUsd ?? 0);
      const replitCost = Number(infra.replitCostUsd ?? 0);
      const neonCost = Number(infra.neonCostUsd ?? 0);
      const otherCost = Number(infra.otherCostUsd ?? 0);

      const totalApiCost = openaiChatCost + openaiTtsCost + pollyCost + graphhopperCost;
      const totalInfraCost = replitCost + neonCost + otherCost;
      const totalCost = totalApiCost + totalInfraCost;

      res.json({
        yearMonth,
        summary: {
          totalCostUsd: totalCost,
          totalApiCostUsd: totalApiCost,
          totalInfraCostUsd: totalInfraCost,
          openaiChatUsd: openaiChatCost,
          openaiTtsUsd: openaiTtsCost,
          pollyUsd: pollyCost,
          graphhopperUsd: graphhopperCost,
          replitUsd: replitCost,
          neonUsd: neonCost,
          otherUsd: otherCost,
        },
        serviceBreakdown: costRows,
        operationBreakdown: operationRows,
        infra: infra,
        users: {
          total: Number(totalUsers[0]?.count ?? 0),
          activeThisMonth: Number(activeUsersRow[0]?.count ?? 0),
          byTier: tierCounts,
        },
        pricing: {
          openaiInputPer1MTokens: 0.15,
          openaiOutputPer1MTokens: 0.60,
          openaiTtsPer1MChars: 15.0,
          pollyNeuralPer1MChars: 16.0,
          graphhopperPerRequest: 0.01,
        },
      });
    } catch (error: any) {
      console.error("[GET /api/admin/costs/overview]", error);
      res.status(500).json({ error: "Failed to load cost overview" });
    }
  });

  /**
   * GET /api/admin/costs/users
   * Per-user cost breakdown using monthly_usage counters + estimated cost multipliers.
   * Admin-only.
   */
  app.get("/api/admin/costs/users", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const user = await storage.getUser(req.user!.userId);
      if (!user?.isAdmin) return res.status(403).json({ error: "Forbidden" });

      const yearMonth = (req.query.yearMonth as string) || (() => {
        const now = new Date();
        return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
      })();

      // Get per-user API cost logs
      const [startDate] = [new Date(`${yearMonth}-01T00:00:00Z`)];
      const endDate = new Date(startDate);
      endDate.setUTCMonth(endDate.getUTCMonth() + 1);

      const userApiCosts = await db
        .select({
          userId: apiCostLogs.userId,
          service: apiCostLogs.service,
          totalCostUsd: sql<number>`COALESCE(SUM(${apiCostLogs.estimatedCostUsd}), 0)`,
          callCount: sql<number>`COUNT(*)`,
        })
        .from(apiCostLogs)
        .where(and(
          gte(apiCostLogs.createdAt, startDate),
          lt(apiCostLogs.createdAt, endDate),
          isNotNull(apiCostLogs.userId)
        ))
        .groupBy(apiCostLogs.userId, apiCostLogs.service);

      // Get monthly usage per user (existing table — used to estimate TTS + route costs from users without direct API logs yet)
      const usageRows = await db
        .select()
        .from(monthlyUsage)
        .where(eq(monthlyUsage.yearMonth, yearMonth));

      // Get all users (basic info)
      const allUsers = await db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          subscriptionTier: users.subscriptionTier,
          subscriptionStatus: users.subscriptionStatus,
          createdAt: users.createdAt,
        })
        .from(users)
        .orderBy(desc(users.createdAt));

      // Build per-user cost map from direct API logs
      const directCostMap: Record<string, { openai_chat: number; openai_tts: number; polly: number; graphhopper: number }> = {};
      for (const row of userApiCosts) {
        if (!row.userId) continue;
        if (!directCostMap[row.userId]) {
          directCostMap[row.userId] = { openai_chat: 0, openai_tts: 0, polly: 0, graphhopper: 0 };
        }
        const s = row.service as keyof typeof directCostMap[string];
        if (s in directCostMap[row.userId]) {
          directCostMap[row.userId][s] = Number(row.totalCostUsd);
        }
      }

      // Build per-user estimated costs from monthly_usage (for users without direct tracking yet)
      // Estimates: 1 TTS call per coaching km (~300 chars avg), 1 GraphHopper call per route
      const estimatedCostMap: Record<string, {
        aiCoachingKm: number;
        routesGenerated: number;
        postRunAnalyses: number;
        trainingPlansGenerated: number;
        estimatedTtsCostUsd: number;
        estimatedRouteCostUsd: number;
        estimatedAnalysisCostUsd: number;
        estimatedPlanCostUsd: number;
      }> = {};
      const AVG_TTS_CHARS_PER_COACHING_KM = 400;
      const AVG_TOKENS_PER_ANALYSIS = 2000;
      const AVG_TOKENS_PER_PLAN = 5000;
      for (const u of usageRows) {
        const ttsCost = (u.aiCoachingKm * AVG_TTS_CHARS_PER_COACHING_KM / 1_000_000) * 16.0;
        const routeCost = u.routesGenerated * 0.01;
        const analysisCost = (u.postRunAnalyses * AVG_TOKENS_PER_ANALYSIS / 1_000_000) * 0.60;
        const planCost = (u.trainingPlansGenerated * AVG_TOKENS_PER_PLAN / 1_000_000) * 0.60;
        estimatedCostMap[u.userId] = {
          aiCoachingKm: u.aiCoachingKm,
          routesGenerated: u.routesGenerated,
          postRunAnalyses: u.postRunAnalyses,
          trainingPlansGenerated: u.trainingPlansGenerated,
          estimatedTtsCostUsd: ttsCost,
          estimatedRouteCostUsd: routeCost,
          estimatedAnalysisCostUsd: analysisCost,
          estimatedPlanCostUsd: planCost,
        };
      }

      const userList = allUsers.map(u => {
        const direct = directCostMap[u.id] ?? { openai_chat: 0, openai_tts: 0, polly: 0, graphhopper: 0 };
        const estimated = estimatedCostMap[u.id] ?? {
          aiCoachingKm: 0, routesGenerated: 0, postRunAnalyses: 0, trainingPlansGenerated: 0,
          estimatedTtsCostUsd: 0, estimatedRouteCostUsd: 0, estimatedAnalysisCostUsd: 0, estimatedPlanCostUsd: 0,
        };
        const directTotal = direct.openai_chat + direct.openai_tts + direct.polly + direct.graphhopper;
        const estimatedTotal = estimated.estimatedTtsCostUsd + estimated.estimatedRouteCostUsd +
          estimated.estimatedAnalysisCostUsd + estimated.estimatedPlanCostUsd;

        return {
          ...u,
          directCosts: direct,
          directTotalUsd: directTotal,
          usage: estimated,
          estimatedTotalUsd: estimatedTotal,
          combinedTotalUsd: Math.max(directTotal, estimatedTotal),
        };
      });

      res.json({
        yearMonth,
        users: userList.sort((a, b) => b.combinedTotalUsd - a.combinedTotalUsd),
      });
    } catch (error: any) {
      console.error("[GET /api/admin/costs/users]", error);
      res.status(500).json({ error: "Failed to load user costs" });
    }
  });

  /**
   * GET /api/admin/costs/timeline
   * Daily cost breakdown for the last 30 days.
   * Admin-only.
   */
  app.get("/api/admin/costs/timeline", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const user = await storage.getUser(req.user!.userId);
      if (!user?.isAdmin) return res.status(403).json({ error: "Forbidden" });

      const days = Math.min(90, parseInt(req.query.days as string) || 30);
      const since = new Date();
      since.setDate(since.getDate() - days);
      since.setHours(0, 0, 0, 0);

      const dailyRows = await db
        .select({
          date: sql<string>`DATE(${apiCostLogs.createdAt})`,
          service: apiCostLogs.service,
          totalCostUsd: sql<number>`COALESCE(SUM(${apiCostLogs.estimatedCostUsd}), 0)`,
          callCount: sql<number>`COUNT(*)`,
        })
        .from(apiCostLogs)
        .where(gte(apiCostLogs.createdAt, since))
        .groupBy(sql`DATE(${apiCostLogs.createdAt})`, apiCostLogs.service)
        .orderBy(sql`DATE(${apiCostLogs.createdAt})`);

      // Pivot into per-date objects
      const dateMap: Record<string, Record<string, number>> = {};
      for (const row of dailyRows) {
        if (!dateMap[row.date]) dateMap[row.date] = { openai_chat: 0, openai_tts: 0, polly: 0, graphhopper: 0, total: 0 };
        dateMap[row.date][row.service] = Number(row.totalCostUsd);
        dateMap[row.date].total += Number(row.totalCostUsd);
      }

      const timeline = Object.entries(dateMap)
        .map(([date, costs]) => ({ date, ...costs }))
        .sort((a, b) => a.date.localeCompare(b.date));

      res.json({ timeline, days });
    } catch (error: any) {
      console.error("[GET /api/admin/costs/timeline]", error);
      res.status(500).json({ error: "Failed to load cost timeline" });
    }
  });

  /**
   * GET /api/admin/costs/infra
   * Get infrastructure costs for a given month.
   */
  app.get("/api/admin/costs/infra", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const user = await storage.getUser(req.user!.userId);
      if (!user?.isAdmin) return res.status(403).json({ error: "Forbidden" });

      const yearMonth = (req.query.yearMonth as string) || (() => {
        const now = new Date();
        return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
      })();

      const row = await db.select().from(infraCosts).where(eq(infraCosts.yearMonth, yearMonth)).limit(1);
      res.json(row[0] ?? { yearMonth, replitCostUsd: 0, neonCostUsd: 0, otherCostUsd: 0, notes: "" });
    } catch (error: any) {
      res.status(500).json({ error: "Failed to load infra costs" });
    }
  });

  /**
   * POST /api/admin/costs/infra
   * Save or update infrastructure costs for a month.
   */
  app.post("/api/admin/costs/infra", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const user = await storage.getUser(req.user!.userId);
      if (!user?.isAdmin) return res.status(403).json({ error: "Forbidden" });

      const { yearMonth, replitCostUsd = 0, neonCostUsd = 0, otherCostUsd = 0, notes = "" } = req.body;
      if (!yearMonth) return res.status(400).json({ error: "yearMonth is required" });

      await db.insert(infraCosts).values({
        yearMonth,
        replitCostUsd,
        neonCostUsd,
        otherCostUsd,
        notes,
      }).onConflictDoUpdate({
        target: infraCosts.yearMonth,
        set: { replitCostUsd, neonCostUsd, otherCostUsd, notes, updatedAt: new Date() },
      });

      res.json({ success: true });
    } catch (error: any) {
      console.error("[POST /api/admin/costs/infra]", error);
      res.status(500).json({ error: "Failed to save infra costs" });
    }
  });

  const httpServer = createServer(app);

  return httpServer;
}

// ==================== SHARE LANDING PAGE HTML BUILDERS ====================

function formatPaceLanding(pace: string | null): string {
  if (!pace) return "--:--/km";
  return pace.includes("/km") ? pace : `${pace}/km`;
}

function formatDurationLanding(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function buildShareLandingPage(share: any): string {
  const distance = share.distanceKm?.toFixed(2) || "0";
  const duration = formatDurationLanding(share.durationSeconds || 0);
  const pace = formatPaceLanding(share.avgPace);
  const sharerName = share.sharerName || "A runner";
  const deepLink = `airuncoach://run/${share.runId}?ref=${share.shareToken}`;
  const playStoreUrl = "https://play.google.com/store/apps/details?id=live.airuncoach.airuncoach";
  const dateStr = share.completedAt ? new Date(share.completedAt).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${sharerName}'s Run — Ai Run Coach</title>
  <meta property="og:title" content="${sharerName} ran ${distance} km!" />
  <meta property="og:description" content="${distance} km in ${duration} | Pace: ${pace} | Tracked with Ai Run Coach" />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="https://airuncoach.live/share/${share.shareToken}" />
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: linear-gradient(135deg, #0A0F1A 0%, #111827 50%, #0D1117 100%);
      color: #fff;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .card {
      background: rgba(31, 41, 55, 0.8);
      border: 1px solid rgba(45, 55, 72, 0.6);
      border-radius: 24px;
      padding: 40px 32px;
      max-width: 420px;
      width: 100%;
      text-align: center;
      backdrop-filter: blur(10px);
    }
    .logo {
      font-size: 28px;
      font-weight: 800;
      color: #00D4FF;
      letter-spacing: 2px;
      margin-bottom: 8px;
    }
    .logo-sub { font-size: 13px; color: #718096; margin-bottom: 32px; }
    .sharer { font-size: 16px; color: #A0AEC0; margin-bottom: 4px; }
    .date { font-size: 13px; color: #718096; margin-bottom: 24px; }
    .distance {
      font-size: 64px;
      font-weight: 800;
      background: linear-gradient(135deg, #00D4FF, #00E676);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      line-height: 1.1;
    }
    .distance-unit { font-size: 20px; color: #00D4FF; font-weight: 600; margin-bottom: 24px; }
    .stats {
      display: flex;
      justify-content: center;
      gap: 32px;
      margin-bottom: 32px;
    }
    .stat-label { font-size: 11px; color: #718096; text-transform: uppercase; letter-spacing: 1px; }
    .stat-value { font-size: 22px; font-weight: 700; color: #fff; margin-top: 4px; }
    .stat-value.pace { color: #FF6B35; }
    .divider {
      width: 60%;
      height: 1px;
      background: linear-gradient(90deg, transparent, #2D3748, transparent);
      margin: 0 auto 24px;
    }
    .cta-primary {
      display: inline-block;
      background: linear-gradient(135deg, #00D4FF, #00B8E6);
      color: #0A0F1A;
      font-weight: 700;
      font-size: 16px;
      padding: 14px 32px;
      border-radius: 14px;
      text-decoration: none;
      width: 100%;
      margin-bottom: 12px;
      transition: transform 0.2s;
    }
    .cta-primary:hover { transform: scale(1.02); }
    .cta-secondary {
      display: inline-block;
      background: transparent;
      color: #00D4FF;
      font-weight: 600;
      font-size: 14px;
      padding: 12px 32px;
      border-radius: 14px;
      border: 1.5px solid #00D4FF;
      text-decoration: none;
      width: 100%;
      transition: background 0.2s;
    }
    .cta-secondary:hover { background: rgba(0, 212, 255, 0.1); }
    .footer { margin-top: 24px; font-size: 12px; color: #4A5568; }
  </style>
</head>
<body>
  <div class="card">
    <div class="logo">Ai Run Coach</div>
    <div class="logo-sub">Elite AI-Powered Running</div>

    <div class="sharer">${sharerName}'s Run</div>
    ${dateStr ? `<div class="date">${dateStr}</div>` : ""}

    <div class="distance">${distance}</div>
    <div class="distance-unit">KILOMETERS</div>

    <div class="stats">
      <div>
        <div class="stat-label">Duration</div>
        <div class="stat-value">${duration}</div>
      </div>
      <div>
        <div class="stat-label">Pace</div>
        <div class="stat-value pace">${pace}</div>
      </div>
    </div>

    <div class="divider"></div>

    <a href="${deepLink}" class="cta-primary" id="openApp">View in Ai Run Coach</a>
    <a href="${playStoreUrl}" class="cta-secondary">Get Ai Run Coach</a>
  </div>

  <div class="footer">Shared via Ai Run Coach</div>

  <script>
    // Try to open the app first, fall back to store after timeout
    document.getElementById('openApp').addEventListener('click', function(e) {
      e.preventDefault();
      var deepLink = this.href;
      var storeUrl = '${playStoreUrl}';
      var start = Date.now();
      
      window.location = deepLink;
      
      setTimeout(function() {
        if (Date.now() - start < 2000) {
          window.location = storeUrl;
        }
      }, 1500);
    });
  </script>
</body>
</html>`;
}

function buildShareNotFoundPage(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Run Not Found — Ai Run Coach</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #0A0F1A; color: #fff;
      display: flex; align-items: center; justify-content: center;
      min-height: 100vh; text-align: center;
    }
    h1 { color: #00D4FF; margin-bottom: 16px; }
    p { color: #A0AEC0; margin-bottom: 24px; }
    a { color: #00D4FF; text-decoration: none; font-weight: 600; }
  </style>
</head>
<body>
  <div>
    <h1>Ai Run Coach</h1>
    <p>This shared run link has expired or doesn't exist.</p>
    <a href="https://play.google.com/store/apps/details?id=live.airuncoach.airuncoach">Get Ai Run Coach</a>
  </div>
</body>
</html>`;
}


/**
 * Both apps count plan weeks from the Monday of `plan.createdAt` (calculateActualCurrentWeek).
 * A plan made on a Sunday with a "tomorrow" start has week 1 on the NEXT Monday
 * (training-plan-service weekShiftDays), so report week 1's Monday (noon UTC, which is that
 * Monday or early Tuesday in every timezone) instead — installed apps then show the right week
 * with no update. For every other plan that is the creation week's Monday, the same week as before.
 */
export function planWeekOneAnchor(createdAt: any, weeks: any[], shiftDays = 0): any {
  const created = createdAt ? new Date(createdAt) : null;
  if (!created || isNaN(created.getTime())) return createdAt;
  // Latest week first: a resumed (or missed-week-shifted) plan has moved its later weeks forward,
  // and the apps must count weeks from where the plan is now. Earlier weeks are the fallback, so
  // shifts made before schedule_shift_days existed keep the old answer.
  for (const w of [...(weeks ?? [])].sort((a: any, b: any) => (b.weekNumber ?? 0) - (a.weekNumber ?? 0))) {
    // The week's latest session: a session done before a pause stays on its old date while the
    // rest of its week moves forward, so the earliest one can be weeks behind.
    const dates = (w.workouts ?? []).map((x: any) => (x?.scheduledDate ? new Date(x.scheduledDate) : null))
      .filter((x: Date | null): x is Date => !!x && !isNaN(x.getTime()));
    if (!dates.length || !w.weekNumber) continue;
    const d = new Date(Math.max(...dates.map((x: Date) => x.getTime())));
    // Workouts are stored at the runner's local midnight as UTC, so the UTC date is their date.
    const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7) - (w.weekNumber - 1) * 7, 12);
    // Sanity window: week 1 starts in the week of creation or the next one. Outside it (odd data),
    // keep the real createdAt. Inside it this is the true week-1 Monday, which also fixes Android
    // parsing createdAt's UTC wall-clock as local time (NZ Monday morning = Sunday UTC → a week off).
    const day = 24 * 3600 * 1000;
    if (monday >= created.getTime() - 8 * day && monday <= created.getTime() + (8 + Math.max(0, shiftDays)) * day) return new Date(monday);
  }
  return createdAt;
}
