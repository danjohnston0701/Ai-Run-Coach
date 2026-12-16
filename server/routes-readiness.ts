// Daily readiness check-in — see server/readiness.ts.
import type { Express, Response } from "express";
import { authMiddleware, type AuthenticatedRequest } from "./auth";
import { saveCheckin, getToday, swapToEasy, undoSwap, ReadinessError } from "./readiness";

function fail(res: Response, err: unknown, what: string) {
  if (err instanceof ReadinessError) return res.status(err.status).json({ error: err.message });
  console.error(`[Readiness] ${what} failed:`, err);
  return res.status(500).json({ error: `Couldn't ${what}` });
}

export function registerReadinessRoutes(app: Express) {
  /** GET /api/readiness/today?workoutId=… → { checkin: … | null } */
  app.get("/api/readiness/today", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workoutId = typeof req.query.workoutId === "string" ? req.query.workoutId : null;
      res.json({ checkin: await getToday(req.user!.userId, workoutId) });
    } catch (err) { fail(res, err, "load today's check-in"); }
  });

  /** POST /api/readiness/checkin { sleep, legs, energy (1–5), workoutId? } */
  app.post("/api/readiness/checkin", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json({ checkin: await saveCheckin(req.user!.userId, req.body) });
    } catch (err) { fail(res, err, "save your check-in"); }
  });

  /** POST /api/readiness/swap-easy { workoutId } */
  app.post("/api/readiness/swap-easy", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workoutId = typeof req.body?.workoutId === "string" ? req.body.workoutId : "";
      if (!workoutId) return res.status(400).json({ error: "workoutId is required" });
      res.json({ checkin: await swapToEasy(req.user!.userId, workoutId) });
    } catch (err) { fail(res, err, "swap the session"); }
  });

  /** POST /api/readiness/undo-swap */
  app.post("/api/readiness/undo-swap", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json({ checkin: await undoSwap(req.user!.userId) });
    } catch (err) { fail(res, err, "undo the swap"); }
  });
}
