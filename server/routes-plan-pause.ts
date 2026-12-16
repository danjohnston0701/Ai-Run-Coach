// Pause / resume a training plan — see server/plan-pause.ts for how resuming moves the schedule.
import type { Express, Response } from "express";
import { authMiddleware, type AuthenticatedRequest } from "./auth";
import { pausePlan, previewResume, resumePlan, PlanPauseError } from "./plan-pause";

function sendError(res: Response, err: unknown, what: string) {
  if (err instanceof PlanPauseError) return res.status(err.status).json({ error: err.message, code: err.code });
  console.error(`[PlanPause] ${what} failed:`, err);
  return res.status(500).json({ error: `Failed to ${what}` });
}

export function registerPlanPauseRoutes(app: Express) {
  /** POST /api/training-plans/:planId/pause  { reason?: "illness" | "injury" | "travel" | "other" } */
  app.post("/api/training-plans/:planId/pause", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await pausePlan(req.params.planId, req.user!.userId, req.body?.reason ?? null);
      res.json({ success: true, ...result });
    } catch (err) {
      sendError(res, err, "pause plan");
    }
  });

  /** GET /api/training-plans/:planId/resume-preview — what resuming today would do (dialog text). */
  app.get("/api/training-plans/:planId/resume-preview", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json(await previewResume(req.params.planId, req.user!.userId));
    } catch (err) {
      sendError(res, err, "preview resume");
    }
  });

  /** POST /api/training-plans/:planId/resume */
  app.post("/api/training-plans/:planId/resume", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await resumePlan(req.params.planId, req.user!.userId);
      res.json({ success: true, ...result });
    } catch (err) {
      sendError(res, err, "resume plan");
    }
  });
}
