// "Group run" on the run setup screen (2026-12-12, Daniel + Wayne). The setup screen's Group Run
// switch used to send one "join my live run" push when the organiser's run STARTED (a live-share
// invite, not a group run): nothing was saved, so the friend had no notification in the app and
// nothing under Group Runs, and the push came too late (Wayne had already started his own run).
// Now the app creates a real group run here when the organiser prepares the run, so each friend
// gets the normal group-run invite (push + in-app notification + Group Runs entry) straight away
// and can accept, set up and start their own run, and the runs are linked for the joint results.
//
//   POST /api/group-runs/now  { participantIds: string[], distanceKm?: number, activityType?: "run"|"walk" }
//     → { id, invited: string[], reused: boolean }
import type { Express, Response } from "express";
import { db } from "./db";
import { groupRuns, groupRunParticipants } from "@shared/schema";
import { and, eq, gt } from "drizzle-orm";
import { authMiddleware, type AuthenticatedRequest } from "./auth";
import { storage } from "./storage";

// A second tap (or Prepare after Back) within this window with the same friends reuses the
// group run instead of inviting everyone twice.
const REUSE_WINDOW_MS = 30 * 60 * 1000;
const MAX_INVITEES = 20;

/** Saves the in-app notification and sends the push for one group-run invite. */
export async function notifyGroupRunInvite(
  userId: string,
  groupRunId: string,
  hostName: string,
  body: string,
  runName: string
): Promise<void> {
  const title = "You're invited to a group run! 🏃";
  const data = { type: "group_run_invite", groupRunId, runName, hostName };
  try {
    await storage.createNotification({ userId, type: "group_run_invite", title, message: body, data, read: false });
  } catch (e: any) {
    console.warn(`[GroupRunInvite] In-app notification for ${userId} failed:`, e.message);
  }
  try {
    const notificationService = await import("./notification-service");
    const sent = await notificationService.sendFirebasePush(userId, title, body, data);
    console.log(`[GroupRunInvite] ${groupRunId} → ${userId}: push ${sent ? "sent" : "not sent"}`);
  } catch (e: any) {
    console.warn(`[GroupRunInvite] Push to ${userId} failed:`, e.message);
  }
}

export function registerGroupRunNowRoutes(app: Express) {
  app.post("/api/group-runs/now", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const hostId = req.user!.userId;
      const raw = Array.isArray(req.body?.participantIds) ? req.body.participantIds : [];
      const wanted = [...new Set(raw.filter((v: unknown): v is string => typeof v === "string" && v.length > 0 && v !== hostId))] as string[];
      if (wanted.length === 0) return res.status(400).json({ error: "Pick at least one friend" });
      if (wanted.length > MAX_INVITEES) return res.status(400).json({ error: `At most ${MAX_INVITEES} friends` });

      const friends: string[] = [];
      for (const uid of wanted) {
        if (await storage.checkFriendship(hostId, uid)) friends.push(uid);
      }
      if (friends.length === 0) return res.status(403).json({ error: "You can only invite friends" });

      const distanceKm = Number(req.body?.distanceKm);
      const isWalk = String(req.body?.activityType ?? "").toLowerCase() === "walk";
      const host = await storage.getUser(hostId);
      const hostName = host?.name?.trim() || "A friend";

      // Same friends, same organiser, made in the last 30 min and not started by anyone else yet:
      // that's this setup being tapped again, not a new group run.
      const recent = await db.select().from(groupRuns).where(and(
        eq(groupRuns.hostUserId, hostId),
        eq(groupRuns.status, "upcoming"),
        gt(groupRuns.createdAt, new Date(Date.now() - REUSE_WINDOW_MS)),
      ));
      for (const gr of recent) {
        const members = await db.select({ userId: groupRunParticipants.userId })
          .from(groupRunParticipants).where(eq(groupRunParticipants.groupRunId, gr.id));
        const others = members.map((m) => m.userId).filter((u) => u !== hostId).sort();
        if (others.length === friends.length && [...friends].sort().every((u, i) => u === others[i])) {
          return res.json({ id: gr.id, invited: [], reused: true });
        }
      }

      const runName = `${hostName}'s group ${isWalk ? "walk" : "run"}`;
      const groupRun = await storage.createGroupRun({
        hostUserId: hostId,
        title: runName,
        description: "",
        targetDistance: Number.isFinite(distanceKm) && distanceKm > 0 && distanceKm <= 100 ? distanceKm : null,
        plannedStartAt: new Date(),
        maxParticipants: Math.max(10, friends.length + 1),
        isPublic: false,
        inviteToken: `GR${Date.now().toString(36).toUpperCase()}`,
        status: "upcoming",
        mode: "route",
      } as any);

      await db.insert(groupRunParticipants).values({
        groupRunId: groupRun.id, userId: hostId, role: "organiser", invitationStatus: "accepted", joinedAt: new Date(),
      });
      const distText = Number.isFinite(distanceKm) && distanceKm > 0 ? ` ${+distanceKm.toFixed(2)} km` : "";
      const body = `${hostName} is about to start a${distText} group ${isWalk ? "walk" : "run"} — tap to join`;
      for (const uid of friends) {
        await db.insert(groupRunParticipants).values({
          groupRunId: groupRun.id, userId: uid, role: "participant", invitationStatus: "pending", joinedAt: new Date(),
        });
        await notifyGroupRunInvite(uid, groupRun.id, hostName, body, runName);
      }
      console.log(`[GroupRunNow] ${hostId} created ${groupRun.id}, invited ${friends.length}`);
      res.status(201).json({ id: groupRun.id, invited: friends, reused: false });
    } catch (error: any) {
      console.error("[GroupRunNow] error:", error);
      res.status(500).json({ error: "Couldn't create the group run" });
    }
  });
}
