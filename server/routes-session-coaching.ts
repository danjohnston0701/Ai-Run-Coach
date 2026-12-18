/**
 * Session Coaching Routes
 * 
 * Endpoints for dynamic session-specific coaching:
 * - Fetch session instructions for a workout
 * - Generate session instructions for a workout
 * - Log coaching events during a run
 */

import { Express, Response } from "express";
import { db } from "./db";
import { sessionInstructions, plannedWorkouts, coachingSessionEvents } from "../shared/schema";
import { eq } from "drizzle-orm";
import {
  generateSessionInstructions,
  getOrGenerateSessionCoaching,
  loadSessionCoachingPlan,
} from "./session-coaching-service";
import { AuthenticatedRequest } from "./types";
import { authMiddleware } from "./auth";
import { isWorkoutLocked, PLAN_SESSION_LOCKED } from "./plan-trial-cap";

export function registerSessionCoachingRoutes(app: Express) {
  /**
   * GET /api/workouts/:workoutId/session-instructions
   * 
   * Fetch pre-generated session instructions for a planned workout.
   * Called before a run starts to get the coaching plan.
   */
  app.get(
    "/api/workouts/:workoutId/session-instructions",
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const { workoutId } = req.params;

        // Get the workout
        const workout = await db
          .select()
          .from(plannedWorkouts)
          .where(eq(plannedWorkouts.id, workoutId))
          .then((rows) => rows[0]);

        if (!workout) {
          return res.status(404).json({ error: "Workout not found" });
        }

        // Get session instructions if they exist
        const instructions = await db
          .select()
          .from(sessionInstructions)
          .where(eq(sessionInstructions.plannedWorkoutId, workoutId))
          .then((rows) => rows[0]);

        if (!instructions) {
          // Background generation may still be in progress — generate on-demand now
          try {
            const userId = workout.trainingPlanId
              ? await db
                  .select({ userId: (await import("../shared/schema")).trainingPlans.userId })
                  .from((await import("../shared/schema")).trainingPlans)
                  .where(eq((await import("../shared/schema")).trainingPlans.id, workout.trainingPlanId!))
                  .then((r) => r[0]?.userId)
              : null;

            if (!userId) {
              return res.status(404).json({
                error: "Session instructions not found and could not determine user for generation",
              });
            }

            const coaching = await generateSessionInstructions(userId, workoutId, {
              userId,
              plannedWorkoutId: workoutId,
              workoutType: workout.workoutType || "easy",
              intensity: workout.intensity || "z3",
              sessionGoal: workout.sessionGoal ?? undefined,
              sessionIntent: workout.sessionIntent ?? undefined,
              intervalCount: workout.intervalCount ?? undefined,
              distance: workout.distance ?? undefined,
              duration: workout.duration ?? undefined,
            });

            const inserted = await db
              .insert(sessionInstructions)
              .values({
                plannedWorkoutId: workoutId,
                preRunBrief: coaching.preRunBrief,
                sessionStructure: coaching.sessionStructure,
                aiDeterminedTone: coaching.aiDeterminedTone,
                aiDeterminedIntensity: coaching.aiDeterminedIntensity,
                coachingStyle: coaching.coachingStyle,
                insightFilters: coaching.insightFilters,
                toneReasoning: coaching.toneReasoning,
              })
              .returning();

            if (inserted[0]) {
              await db
                .update(plannedWorkouts)
                .set({ sessionInstructionsId: inserted[0].id })
                .where(eq(plannedWorkouts.id, workoutId));
            }

            return res.json({
              workoutId,
              preRunBrief: coaching.preRunBrief,
              sessionStructure: coaching.sessionStructure,
              coachingStyle: coaching.coachingStyle,
              insightFilters: coaching.insightFilters,
              aiDeterminedTone: coaching.aiDeterminedTone,
              aiDeterminedIntensity: coaching.aiDeterminedIntensity,
              toneReasoning: coaching.toneReasoning,
              generatedOnDemand: true,
            });
          } catch (genErr) {
            console.error("On-demand session instruction generation failed:", genErr);
            return res.status(404).json({
              error: "Session instructions not found for this workout",
              note: "Background generation may still be in progress — try again shortly",
            });
          }
        }

        return res.json({
          workoutId,
          preRunBrief: instructions.preRunBrief,
          sessionStructure: instructions.sessionStructure,
          coachingStyle: instructions.coachingStyle,
          insightFilters: instructions.insightFilters,
          aiDeterminedTone: instructions.aiDeterminedTone,
          aiDeterminedIntensity: instructions.aiDeterminedIntensity,
          toneReasoning: instructions.toneReasoning,
        });
      } catch (error) {
        console.error("Error fetching session instructions:", error);
        res.status(500).json({ error: "Failed to fetch session instructions" });
      }
    }
  );

  /**
   * POST /api/workouts/:workoutId/regenerate-session-instructions
   * 
   * Force regeneration of session instructions for a workout.
   * Useful if user profile changes or you want to update coaching.
   */
  app.post(
    "/api/workouts/:workoutId/regenerate-session-instructions",
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const { workoutId } = req.params;
        const userId = req.user?.userId;

        if (!userId) {
          return res.status(401).json({ error: "Unauthorized" });
        }

        // Get the workout with full context
        const workout = await db
          .select()
          .from(plannedWorkouts)
          .where(eq(plannedWorkouts.id, workoutId))
          .then((rows) => rows[0]);

        if (!workout) {
          return res.status(404).json({ error: "Workout not found" });
        }

        // Regenerate session instructions
        const coaching = await generateSessionInstructions(userId, workoutId, {
          userId,
          plannedWorkoutId: workoutId,
          workoutType: workout.workoutType || "easy",
          intensity: workout.intensity || "z3",
          sessionGoal: workout.sessionGoal,
          sessionIntent: workout.sessionIntent,
          intervalCount: workout.intervalCount || undefined,
          distance: workout.distance || undefined,
          duration: workout.duration || undefined,
        });

        // Update or create session instructions
        const existing = await db
          .select()
          .from(sessionInstructions)
          .where(eq(sessionInstructions.plannedWorkoutId, workoutId))
          .then((rows) => rows[0]);

        if (existing) {
          // Update existing
          await db
            .update(sessionInstructions)
            .set({
              preRunBrief: coaching.preRunBrief,
              sessionStructure: coaching.sessionStructure,
              aiDeterminedTone: coaching.aiDeterminedTone,
              aiDeterminedIntensity: coaching.aiDeterminedIntensity,
              coachingStyle: coaching.coachingStyle,
              insightFilters: coaching.insightFilters,
              toneReasoning: coaching.toneReasoning,
              updatedAt: new Date(),
            })
            .where(eq(sessionInstructions.plannedWorkoutId, workoutId));
        } else {
          // Create new
          await db.insert(sessionInstructions).values({
            plannedWorkoutId: workoutId,
            preRunBrief: coaching.preRunBrief,
            sessionStructure: coaching.sessionStructure,
            aiDeterminedTone: coaching.aiDeterminedTone,
            aiDeterminedIntensity: coaching.aiDeterminedIntensity,
            coachingStyle: coaching.coachingStyle,
            insightFilters: coaching.insightFilters,
            toneReasoning: coaching.toneReasoning,
          });
        }

        return res.json({
          success: true,
          message: "Session instructions regenerated",
          coachingStyle: coaching.coachingStyle,
          tone: coaching.aiDeterminedTone,
          reasoning: coaching.toneReasoning,
        });
      } catch (error) {
        console.error("Error regenerating session instructions:", error);
        res.status(500).json({ error: "Failed to regenerate session instructions" });
      }
    }
  );

  /**
   * POST /api/coaching/session-events
   * 
   * Log a coaching event during an active run.
   * Used to track what coaching was delivered and how the user engaged with it.
   */
  app.post(
    "/api/coaching/session-events",
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const {
          runId,
          plannedWorkoutId,
          eventType,
          eventPhase,
          coachingMessage,
          coachingAudioUrl,
          userMetrics,
          toneUsed,
          userEngagement,
        } = req.body;

        if (!runId || !eventType) {
          return res
            .status(400)
            .json({ error: "runId and eventType are required" });
        }

        // Log the coaching event
        try {
          await db.insert(coachingSessionEvents).values({
            runId,
            plannedWorkoutId,
            eventType,
            eventPhase,
            coachingMessage,
            coachingAudioUrl,
            userMetrics,
            toneUsed,
            userEngagement,
          });
        } catch (insertError: any) {
          // If table doesn't exist, log a warning but continue
          if (insertError.message?.includes('does not exist')) {
            console.warn("coaching_session_events table not found - event not logged but continuing");
          } else if (insertError.code === "23503") {
            // Foreign-key violation on run_id: expected during live coaching. The client logs
            // events using a client-generated placeholder run ID (RunTrackingService assigns
            // UUID.randomUUID() at run start) that only becomes a real `runs` row once the run
            // finishes and uploads — every event fired mid-run is sent before that row exists.
            // Non-fatal by design (this is best-effort analytics, not the run record itself) —
            // just skip instead of a noisy 500 on every single coaching cue of every run.
            console.warn(`coaching_session_events: run ${runId} not yet persisted (mid-run event) - event not logged`);
          } else {
            throw insertError;
          }
        }

        return res.json({ success: true, message: "Coaching event logged" });
      } catch (error) {
        console.error("Error logging coaching session event:", error);
        res.status(500).json({ error: "Failed to log coaching event" });
      }
    }
  );

  /**
   * GET /api/coaching/session-events/:runId
   * 
   * Fetch all coaching events for a completed run.
   * Used for post-run analysis and to understand coaching effectiveness.
   */
  app.get(
    "/api/coaching/session-events/:runId",
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const { runId } = req.params;

        const events = await db
          .select()
          .from(coachingSessionEvents)
          .where(eq(coachingSessionEvents.runId, runId));

        return res.json({ runId, events, count: events.length });
      } catch (error) {
        console.error("Error fetching coaching session events:", error);
        res.status(500).json({ error: "Failed to fetch coaching events" });
      }
    }
  );

  // ─────────────────────────────────────────────────────────────────────────
  // NEW: Dynamic Session Coaching (v2.0)
  // These endpoints power the bespoke per-session coaching system.
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * POST /api/workouts/:workoutId/prepare-coaching
   *
   * Called when the user taps "Prepare Run" / "Prepare Run on Watch".
   * Generates (or returns cached) a bespoke SessionCoachingPlan for the workout.
   *
   * The plan includes:
   * - phases (warmup, main effort, cooldown, reps, recovery jogs, etc.)
   * - triggers (conditions that fire live cues during the run)
   * - cueingStrategy (how the run engine should apply the coaching)
   * - preRunBrief (text shown before the run starts)
   * - targetMetrics (pace/HR targets, session classification)
   *
   * Response is cached — subsequent calls return the cached plan instantly.
   * Pass ?force=true to bypass cache and regenerate.
   */
  app.post(
    "/api/workouts/:workoutId/prepare-coaching",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const { workoutId } = req.params;
        const userId = req.user?.userId;
        const forceRegenerate = req.query.force === "true";

        if (!userId) {
          return res.status(401).json({ error: "Unauthorized" });
        }

        // hasWatchConnected — passed by Android when the user has a Garmin watch paired.
        // Overrides the history-based HR-monitor inference so OpenAI knows for certain
        // whether HR data will be available during this specific run.
        // null/undefined → fall back to history inference (recentRuns.some(r => r.avgHR > 0))
        const hasWatchConnected: boolean | undefined =
          req.body?.hasWatchConnected === true ? true
          : req.body?.hasWatchConnected === false ? false
          : undefined;

        // sessionType — passed by Android to indicate if this is a "run" or "walk" session
        // Used to generate walk-specific pre-run briefing and coaching language
        const sessionType: string = req.body?.sessionType ?? "run";

        // A free-trial plan's sessions past its free ones are locked (plan-trial-cap.ts).
        if (await isWorkoutLocked(workoutId)) {
          return res.status(403).json(PLAN_SESSION_LOCKED);
        }

        const plan = await getOrGenerateSessionCoaching({
          userId,
          plannedWorkoutId: workoutId,
          forceRegenerate,
          hasWatchConnected,
          sessionType,
        });

        return res.json({
          workoutId,
          plan,
          cueingStrategy: plan.cueingStrategy,
          coachingTone:   plan.coachingTone,
          preRunBrief:    plan.preRunBrief,
          whyThisSession: plan.whyThisSession,
          phasesCount:    plan.phases.length,
          triggersCount:  plan.triggers.length,
        });
      } catch (error) {
        console.error("Error preparing session coaching:", error);
        res.status(500).json({ error: "Failed to prepare session coaching" });
      }
    }
  );

  /**
   * GET /api/workouts/:workoutId/coaching-plan
   *
   * Fetch the current SessionCoachingPlan for a workout (read-only).
   * Returns null if no plan has been generated yet (user hasn't prepared the run).
   * Used by the run engine to load the coaching plan when a run starts.
   */
  app.get(
    "/api/workouts/:workoutId/coaching-plan",
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const { workoutId } = req.params;
        const userId = req.user?.userId;

        if (!userId) {
          return res.status(401).json({ error: "Unauthorized" });
        }

        const plan = await loadSessionCoachingPlan(workoutId, userId);

        if (!plan) {
          return res.status(404).json({
            error: "No coaching plan found",
            note: "Call POST /prepare-coaching first to generate a plan",
          });
        }

        return res.json({ workoutId, plan });
      } catch (error) {
        console.error("Error fetching coaching plan:", error);
        res.status(500).json({ error: "Failed to fetch coaching plan" });
      }
    }
  );
}
