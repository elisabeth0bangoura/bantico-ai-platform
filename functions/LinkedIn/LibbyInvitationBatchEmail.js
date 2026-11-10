"use strict";
/** Notify Bantico's operator when an EXACT manual-approved Libby batch finishes. */
const { getApps, initializeApp } = require("firebase-admin/app");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { logger } = require("firebase-functions");
const { Resend } = require("resend");
if (!getApps().length) initializeApp();
const db = getFirestore();
const RESEND_API_KEY = defineSecret("RESEND_API_KEY");
const RECIPIENT = "elisabeth97bangoura@gmail.com";
const FROM = "Bantico <hello@bantico.com>";
const LIBBY_AGENT = "9TZos679CewPuptJVKwn";
const clean = v => typeof v === "string" ? v.trim() : "";

const notifyLibbyInvitationBatchComplete = onSchedule({
  region: "europe-west3", schedule: "*/5 * * * *", timeZone: "UTC",
  timeoutSeconds: 120, memory: "256MiB", maxInstances: 1,
  secrets: [RESEND_API_KEY],
}, async () => {
  const pending = await db.collection("LibbyInvitationBatchNotifications")
    .where("status", "==", "pending").limit(30).get();
  for (const snap of pending.docs) {
    const batch = snap.data() || {};
    const ids = Array.isArray(batch.leadIds) ? batch.leadIds.filter(x => typeof x === "string") : [];
    if (!ids.length || batch.agentId !== LIBBY_AGENT ||
        !clean(batch.organisationId) || !clean(batch.workspaceId)) continue;
    const ws = db.doc(`Organisation/${batch.organisationId}/WorkSpace/${batch.workspaceId}`);
    const queueRef = db.collection("LinkedInRequestQueue")
      .doc(`${batch.organisationId}_${batch.workspaceId}`);
    const [leadDocs, queueSnap] = await Promise.all([
      db.getAll(...ids.map(id => ws.collection("Leads").doc(id))),
      queueRef.get(),
    ]);
    const queue = queueSnap.data() || {};
    const inQueue = new Set(Array.isArray(queue.leadIds) ? queue.leadIds : []);
    // A completed batch must leave the queue. Do not celebrate a temporarily
    // empty view while a request is still in progress or on provider cooldown.
    if (ids.some(id => inQueue.has(id)) || Number(queue.processingUntilMs || 0) > Date.now()) continue;
    const sent = leadDocs.filter(d => d.exists && Boolean(d.data()?.linkedinInviteSentAt)).length;
    const total = ids.length;
    const missed = total - sent;
    const title = missed === 0
      ? `Libby: all ${total} LinkedIn connection requests sent`
      : `Libby: invitation batch finished — ${sent}/${total} sent`;
    // Claim the email atomically to avoid overlapping scheduled executions.
    const claim = await db.runTransaction(async tx => {
      const cur = await tx.get(snap.ref);
      if (!cur.exists || cur.data()?.status !== "pending") return false;
      if (Number(cur.data()?.leaseUntilMs || 0) > Date.now()) return false;
      tx.update(snap.ref, {
        status: "sending", leaseUntilMs: Date.now() + 5 * 60 * 1000,
        sentCount: sent, missedCount: missed, updatedAt: FieldValue.serverTimestamp(),
      });
      return true;
    });
    if (!claim) continue;
    try {
      const lines = [
        `Libby's approved LinkedIn batch has finished.`,
        `Confirmed connection requests sent: ${sent} of ${total}.`,
        missed ? `${missed} were not confirmed sent. Review them before starting another batch.`
          : `All approved requests are sent. You can research Libby's next batch now.`,
        `No connection-request notes or follow-up messages were sent by this batch.`,
        `Bantico: https://app.bantico.com/agents/${LIBBY_AGENT}`,
      ];
      const response = await new Resend(RESEND_API_KEY.value()).emails.send({
        from: FROM, to: [RECIPIENT], subject: title, text: lines.join("\n\n"),
      });
      if (response.error) throw new Error(response.error.message || "Resend rejected email");
      await snap.ref.update({
        status: "sent", notifiedAt: FieldValue.serverTimestamp(),
        notificationId: clean(response.data?.id), leaseUntilMs: 0,
      });
      logger.info("Libby invitation batch email sent", { batchId: snap.id, sent, total });
    } catch (error) {
      // Retry on next run, but don't lose the record when Resend is unavailable.
      logger.error("Libby invitation notification failed", { batchId: snap.id, error: String(error?.message || error) });
      await snap.ref.update({ status: "pending", leaseUntilMs: Date.now() + 10 * 60 * 1000,
        lastEmailError: String(error?.message || error).slice(0, 300) });
    }
  }
});
module.exports = { notifyLibbyInvitationBatchComplete };
