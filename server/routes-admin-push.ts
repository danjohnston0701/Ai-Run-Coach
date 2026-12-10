// Admin "Send push" (web /admin/push): a push notification to one runner, e.g. "we've replied
// to your support ticket" when the email may have gone to Gmail's Promotions or Spam
// (Ravi, 2026-12-01). The message is also saved to their in-app notifications, so it's
// still there if they miss the banner.
//
//   GET  /api/admin/push/lookup?q=<email or user id>  → who it is and whether push can reach them
//   POST /api/admin/push  { userId, title, body }     → sends it
import type { Express, Response } from "express";
import { db } from "./db";
import { users } from "@shared/schema";
import { eq, or, sql } from "drizzle-orm";
import { authMiddleware, type AuthenticatedRequest } from "./auth";
import { storage } from "./storage";

const MAX_TITLE = 80;
const MAX_BODY = 240;

async function requireAdmin(req: AuthenticatedRequest, res: Response, next: () => void) {
  const [u] = await db.select({ isAdmin: users.isAdmin }).from(users).where(eq(users.id, req.user!.userId)).limit(1);
  if (!u?.isAdmin) return res.status(403).json({ error: "Admin access required" });
  next();
}

export function registerAdminPushRoutes(app: Express) {
  app.get("/api/admin/push/lookup", authMiddleware, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const q = String(req.query.q ?? "").trim();
    if (!q) return res.status(400).json({ error: "Enter an email or user ID" });
    const [u] = await db
      .select({
        id: users.id, name: users.name, email: users.email, fcmToken: users.fcmToken,
        appVersion: users.deviceAppVersion, lastSeen: users.deviceLastSeenAt,
      })
      .from(users)
      .where(or(sql`lower(${users.email}) = lower(${q})`, eq(users.id, q)))
      .limit(1);
    if (!u) return res.status(404).json({ error: "No user with that email or ID" });
    res.json({
      id: u.id, name: u.name, email: u.email, canPush: !!u.fcmToken,
      appVersion: u.appVersion ?? null, lastSeen: u.lastSeen ?? null,
    });
  });

  app.post("/api/admin/push", authMiddleware, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const userId = String(req.body?.userId ?? "");
    const title = String(req.body?.title ?? "").trim();
    const body = String(req.body?.body ?? "").trim();
    if (!userId || !title || !body) return res.status(400).json({ error: "User, title and message are all needed" });
    if (title.length > MAX_TITLE || body.length > MAX_BODY) {
      return res.status(400).json({ error: `Keep the title under ${MAX_TITLE} characters and the message under ${MAX_BODY}` });
    }
    const [u] = await db.select({ id: users.id, fcmToken: users.fcmToken }).from(users).where(eq(users.id, userId)).limit(1);
    if (!u) return res.status(404).json({ error: "User not found" });

    let savedInApp = false;
    try {
      await storage.createNotification({ userId, title, message: body, type: "admin_message", data: { type: "admin_message" }, read: false });
      savedInApp = true;
    } catch (err: any) {
      console.error("[AdminPush] in-app notification failed:", err?.message);
    }

    let pushSent = false;
    if (u.fcmToken) {
      const { sendFirebasePush } = await import("./notification-service");
      pushSent = await sendFirebasePush(userId, title, body, { type: "admin_message" }).catch(() => false);
    }
    console.log(`[AdminPush] ${req.user!.userId} → ${userId}: push=${pushSent} inApp=${savedInApp} "${title}"`);
    res.json({ success: pushSent, pushSent, savedInApp, hadToken: !!u.fcmToken });
  });
}
