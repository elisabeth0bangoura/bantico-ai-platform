"use strict";
/**
 * READ-ONLY AUDIT: why nobody replies on LinkedIn. Writes nothing to
 * Firestore, sends nothing. Reads Unipile only (account status + chat
 * messages, through the usual LinkedIn guard).
 *
 *   cd functions
 *   UNIPILE_API_KEY=$(firebase functions:secrets:access UNIPILE_API_KEY) \
 *   GOOGLE_CLOUD_PROJECT=outsales-65565 node LinkedIn/auditLinkedInReplies.js
 *
 * Optional: --ws <workspaceId> (one customer), --chats <n> live chats per customer (default 80)
 * Output: a table per customer in the terminal + linkedin-audit.json (full detail).
 */
const fs = require("node:fs");
const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
if (!getApps().length) initializeApp({ projectId: process.env.GOOGLE_CLOUD_PROJECT || "outsales-65565" });
const db = getFirestore();
const { createGuardedFetch } = require("./LinkedInLeadSafety");
const fetch = createGuardedFetch("auditLinkedInReplies");

const DSN = (process.env.UNIPILE_DSN || "https://api59.unipile.com:18900").replace(/\/+$/, "");
const KEY = (process.env.UNIPILE_API_KEY || "").trim();
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : ""; };
const ONLY_WS = arg("--ws");
const LIVE_CHATS = Number(arg("--chats")) || 80;

const s = (v) => (typeof v === "string" ? v.trim() : "");
const ms = (v) => {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v === "number") return v < 1e11 ? v * 1000 : v;
  const n = Date.parse(v); return Number.isFinite(n) ? n : 0;
};
const day = (t) => (t ? new Date(t).toISOString().slice(0, 10) : "-");
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "-");
const bool = (v) => (v === true || v === 1 || ["true", "1"].includes(String(v).toLowerCase()) ? true
  : v === false || v === 0 || ["false", "0"].includes(String(v).toLowerCase()) ? false : null);

async function unipile(path, accountId) {
  const res = await fetch(`${DSN}${path}`, { headers: { accept: "application/json", "X-API-KEY": KEY }, banticoAccountId: accountId });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 300) }; }
  return { ok: res.ok, status: res.status, body };
}

function accountState(acc = {}) {
  const src = (Array.isArray(acc.sources) ? acc.sources : []).map((x) => s(x?.status).toUpperCase()).filter(Boolean);
  return src.find((x) => x !== "OK") || (src.length ? "OK" : s(acc.status) || "UNKNOWN");
}

async function auditWorkspace(orgId, wsDoc) {
  const ws = wsDoc.data() || {};
  const ref = wsDoc.ref;
  const integration = (await ref.collection("integrations").doc("linkedin").get()).data() || null;
  const leadsSnap = await ref.collection("Leads").get();
  const leads = leadsSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((l) =>
    s(l.platform).toLowerCase() === "linkedin" || l.linkedinInviteSentAt || l.linkedinConnectionAccepted);
  if (!integration && !leads.some((l) => l.linkedinInviteSentAt)) return null;

  const caps = integration?.automationCapabilities || {};
  const row = {
    customer: s(ws.companyName || ws.name) || wsDoc.id, orgId, wsId: wsDoc.id,
    accountId: s(integration?.accountId) || null,
    automationEnabled: integration?.automationEnabled === true,
    replyMonitoring: caps.replyMonitoring === true, followUpsCap: caps.followUps === true,
  };

  // --- Leads (Firestore) ---
  const invited = leads.filter((l) => l.linkedinInviteSentAt || l.manualConnectionRequestSentAt);
  const accepted = leads.filter((l) => l.linkedinConnectionAccepted === true);
  const firstSent = leads.filter((l) => s(l.agentFirstMessageStatus) === "sent" || l.linkedinFirstMessageSentAt || l.postAcceptanceMessageSentAt);
  const failedStatuses = {};
  for (const l of leads) {
    const st = s(l.agentFirstMessageStatus);
    if (["blocked", "unknown", "retry_wait", "needs_personalization", "quota_wait", "paused_before_send"].includes(st)) failedStatuses[st] = (failedStatuses[st] || 0) + 1;
  }
  const verified = invited.filter((l) => s(l.companyResearch?.verdict) === "in_target").length;
  const offTargetNote = firstSent.filter((l) => s(l.postAcceptFit) === "off_target").length;
  const firstMsgAt = firstSent.map((l) => ms(l.linkedinFirstMessageSentAt) || ms(l.agentFirstMessageSentAt) || ms(l.postAcceptanceMessageSentAt)).filter(Boolean).sort()[0] || 0;
  Object.assign(row, { leads: leads.length, invited: invited.length, accepted: accepted.length,
    acceptRate: pct(accepted.length, invited.length), firstSent: firstSent.length, offTargetNote,
    failedFirst: failedStatuses, verifiedOfInvited: `${verified}/${invited.length}`, firstMessageDate: day(firstMsgAt) });

  // --- Chats + messages (Firestore) ---
  const chatsSnap = await ref.collection("linkedinChats").get();
  const dbChats = [];
  let dbOut = 0; let dbFollowUps = 0; let dbIn = 0; const dbReplies = [];
  for (const c of chatsSnap.docs) {
    const chat = c.data() || {};
    const msgs = (await c.ref.collection("messages").get()).docs.map((m) => m.data() || {});
    const out = msgs.filter((m) => m.fromMe === true || m.isMine === true || m.direction === "outgoing");
    const inc = msgs.filter((m) => m.isIncoming === true && m.fromMe !== true);
    dbOut += out.length;
    dbFollowUps += out.filter((m) => m.automatedFollowUp === true || /follow/i.test(s(m.messageType))).length;
    dbIn += inc.length;
    if (inc.length) dbReplies.push({ who: s(chat.participantName), text: inc.map((m) => s(m.text || m.message)).join(" / ").slice(0, 400) });
    dbChats.push({ docId: c.id, chatId: s(chat.unipileChatId || chat.chatId), who: s(chat.participantName),
      leadId: s(chat.leadId), agentStatus: s(chat.agentNoReplyStatus || chat.followUpStatus || chat.status),
      dbOut: out.length, dbIn: inc.length, lastAt: ms(chat.lastMessageAt) });
  }
  Object.assign(row, { dbChats: dbChats.length, dbOutgoing: dbOut, dbFollowUps, dbIncoming: dbIn, dbReplies });

  // --- Live Unipile ---
  row.account = null; row.live = null;
  if (row.accountId && KEY) {
    const acc = await unipile(`/api/v1/accounts/${encodeURIComponent(row.accountId)}`, row.accountId).catch((e) => ({ ok: false, status: 0, body: { raw: String(e.message) } }));
    row.account = acc.ok ? accountState(acc.body) : `ERROR ${acc.status} ${JSON.stringify(acc.body).slice(0, 120)}`;
    const checked = dbChats.filter((c) => c.chatId && c.dbOut > 0).sort((a, b) => b.lastAt - a.lastAt).slice(0, LIVE_CHATS);
    const live = { chatsChecked: 0, errors: 0, liveIncoming: 0, liveOutgoing: 0, chatsWithLiveReply: 0,
      repliesMissingInDb: [], undecidedSender: 0, sampleSenderFields: null };
    for (const c of checked) {
      const r = await unipile(`/api/v1/chats/${encodeURIComponent(c.chatId)}/messages?limit=50`, row.accountId).catch(() => ({ ok: false }));
      if (!r.ok) { live.errors += 1; continue; }
      live.chatsChecked += 1;
      const items = Array.isArray(r.body?.items) ? r.body.items : [];
      if (!live.sampleSenderFields && items[0]) {
        live.sampleSenderFields = { is_sender: items[0].is_sender, sender_id: items[0].sender_id, message_type: items[0].message_type };
      }
      let inc = 0;
      for (const m of items) {
        const mine = bool(m.is_sender);
        if (mine === null) live.undecidedSender += 1;
        if (mine === false) inc += 1; else if (mine === true) live.liveOutgoing += 1;
      }
      live.liveIncoming += inc;
      if (inc) live.chatsWithLiveReply += 1;
      if (inc > c.dbIn) {
        live.repliesMissingInDb.push({ who: c.who, liveIncoming: inc, dbIncoming: c.dbIn,
          text: items.filter((m) => bool(m.is_sender) === false).map((m) => s(m.text)).join(" / ").slice(0, 400) });
      }
    }
    row.live = live;
  }

  // --- Messaging sample ---
  const texts = firstSent.map((l) => s(l.postAcceptanceMessageSent || l.outreachMessage)).filter(Boolean);
  const counts = new Map();
  for (const t of texts) { const k = t.replace(/\s+/g, " ").toLowerCase(); counts.set(k, (counts.get(k) || 0) + 1); }
  row.messaging = {
    firstMessages: texts.length, distinct: counts.size,
    avgChars: texts.length ? Math.round(texts.reduce((a, t) => a + t.length, 0) / texts.length) : 0,
    top: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t, n]) => `${n}x ${t.slice(0, 160)}`),
    invitesWithNote: invited.filter((l) => s(l.linkedinConnectionNoteSent)).length,
  };
  return row;
}

async function main() {
  if (!KEY) console.warn("UNIPILE_API_KEY missing: live Unipile checks are skipped.\n");
  const rows = [];
  for (const org of (await db.collection("Organisation").get()).docs) {
    for (const ws of (await org.ref.collection("WorkSpace").get()).docs) {
      if (ONLY_WS && ws.id !== ONLY_WS) continue;
      try {
        const r = await auditWorkspace(org.id, ws);
        if (r && (r.invited || r.dbChats)) { rows.push(r); process.stderr.write(`. ${r.customer}\n`); }
      } catch (e) { console.error(`! ${ws.id}: ${e.message}`); }
    }
  }
  console.log("\n== Per customer (Firestore) ==");
  console.table(rows.map((r) => ({ customer: r.customer.slice(0, 22), invites: r.invited, accepted: r.accepted, acc: r.acceptRate,
    firstMsg: r.firstSent, offTargetNote: r.offTargetNote, followUps: r.dbFollowUps, dbReplies: r.dbIncoming ? r.dbReplies.length : 0,
    replyRate: pct(r.dbReplies.length, r.firstSent), failed: Object.values(r.failedFirst).reduce((a, b) => a + b, 0),
    verified: r.verifiedOfInvited, firstMsgDate: r.firstMessageDate })));
  console.log("\n== Reply sync + accounts (live Unipile vs. database) ==");
  console.table(rows.map((r) => ({ customer: r.customer.slice(0, 22), account: r.account || "-",
    automation: r.automationEnabled, replyMonitoring: r.replyMonitoring,
    liveChats: r.live?.chatsChecked ?? "-", liveReplyChats: r.live?.chatsWithLiveReply ?? "-",
    missingInDb: r.live ? r.live.repliesMissingInDb.length : "-", unipileErrors: r.live?.errors ?? "-",
    senderUnknown: r.live?.undecidedSender ?? "-" })));
  console.log("\n== Messaging ==");
  for (const r of rows) {
    console.log(`\n${r.customer}: ${r.messaging.firstMessages} first messages, ${r.messaging.distinct} distinct, avg ${r.messaging.avgChars} chars, invites with note ${r.messaging.invitesWithNote}/${r.invited}`);
    r.messaging.top.forEach((t) => console.log(`   ${t}`));
    if (Object.keys(r.failedFirst).length) console.log(`   failed/blocked first messages: ${JSON.stringify(r.failedFirst)}`);
    for (const m of (r.live?.repliesMissingInDb || []).slice(0, 5)) console.log(`   REPLY NOT IN BANTICO: ${m.who}: ${m.text.slice(0, 160)}`);
    for (const m of r.dbReplies.slice(0, 5)) console.log(`   reply in Bantico: ${m.who}: ${m.text.slice(0, 160)}`);
  }
  fs.writeFileSync("linkedin-audit.json", JSON.stringify(rows, null, 2));
  console.log("\nFull detail: functions/linkedin-audit.json");
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
