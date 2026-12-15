"use strict";
/**
 * READ-ONLY: why a LinkedIn campaign sends few connection requests.
 * Writes nothing, sends nothing, makes no AI calls.
 *
 *   cd functions && gcloud auth application-default login
 *   GOOGLE_CLOUD_PROJECT=outsales-65565 node LinkedIn/diagnoseCampaignVolume.js du1j6jzH5C6sHDVKjYQe
 *
 * Prints: the campaign's targeting and qualification requirements, buying-signal
 * mode, why people were excluded (counts + examples), research verdicts, who is
 * waiting (and on what), the request queue state, invitations per day and any
 * account pause.
 */
const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");

if (!getApps().length) initializeApp({ projectId: process.env.GOOGLE_CLOUD_PROJECT || "outsales-65565" });
const db = getFirestore();
const { getLinkedInAccountPause } = require("./LinkedInLeadSafety");

const s = (v) => (typeof v === "string" ? v.trim() : "");
const ms = (v) => {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  const n = typeof v === "number" ? v : Date.parse(v);
  return Number.isFinite(n) ? (n < 1e11 ? n * 1000 : n) : 0;
};
const day = (t) => new Date(t).toISOString().slice(0, 10);
const count = (map, key) => map.set(key, (map.get(key) || 0) + 1);
const top = (map, n = 15) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);

async function findAgent(agentId) {
  for (const org of (await db.collection("Organisation").get()).docs) {
    for (const ws of (await org.ref.collection("WorkSpace").get()).docs) {
      const a = await ws.ref.collection("Agents").doc(agentId).get();
      if (a.exists) return { orgId: org.id, wsId: ws.id, wsRef: ws.ref, ws: ws.data() || {}, agent: a.data() || {} };
    }
  }
  return null;
}

async function main() {
  const agentId = process.argv[2] || "du1j6jzH5C6sHDVKjYQe";
  const found = await findAgent(agentId);
  if (!found) throw new Error(`Agent ${agentId} not found`);
  const { orgId, wsId, wsRef, ws, agent } = found;

  console.log(`\n== Campaign "${s(agent.name)}" (${agentId}) in ${s(ws.name)} [${orgId}/${wsId}]`);
  console.log(`status=${s(agent.status)} active=${agent.active} statusDetail="${s(agent.statusDetail)}"`);
  console.log(`titles=${JSON.stringify(agent.titles || [])}`);
  console.log(`locations=${JSON.stringify(agent.locations || [])} industries=${JSON.stringify([agent.industry, ...(agent.targetIndustries || [])].filter(Boolean))}`);
  console.log(`size=${agent.companySizeMin || 0}-${agent.companySizeMax || 0} skipSell=${JSON.stringify(agent.excludeCompaniesThatSell || [])} skipStaff=${JSON.stringify(agent.excludeCompaniesWithStaffTitles || [])}`);
  console.log(`description="${s(agent.description || agent.goal).slice(0, 400)}"`);
  const sig = agent.buyingSignals || {};
  console.log(`buyingSignals: mode=${s(sig.mode) || "prioritise(default)"} types=${JSON.stringify(sig.types || [])}`);
  const q = agent.qualification || {};
  console.log(`\nqualification v${q.version || "?"} hash=${s(q.hash)}${q.pending ? " PENDING" : ""}${q.error ? ` error=${q.error}` : ""}`);
  for (const r of q.requirements || []) console.log(`  ${r.kind.padEnd(7)} ${r.id}: ${r.text}`);
  const hist = Array.isArray(agent.qualificationHistory) ? agent.qualificationHistory : [];
  if (hist.length) console.log(`  (targeting changed ${hist.length}x, last replaced ${day(hist.at(-1).replacedAtMs || 0)})`);

  const leads = (await wsRef.collection("Leads").where("prospectingAgentId", "==", agentId).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const contacted = leads.filter((l) => ms(l.linkedinInviteSentAt) || ms(l.outreachSentAt) || l.linkedinConnectionAccepted === true);
  const excluded = leads.filter((l) => !contacted.includes(l) && (l.excluded === true || l.excludedFromOutreach === true || s(l.approvalStatus).toLowerCase() === "rejected"));
  const waiting = leads.filter((l) => !contacted.includes(l) && !excluded.includes(l));
  console.log(`\n== People: ${leads.length} total | ${contacted.length} contacted | ${excluded.length} excluded | ${waiting.length} not contacted, not excluded`);

  const reasons = new Map();
  const examples = new Map();
  for (const l of excluded) {
    const r = s(l.excludedReason) || s(l.fitReason) || `(approvalStatus=${s(l.approvalStatus)})`;
    const key = r.replace(/:.*$/, "");
    count(reasons, key);
    const ex = examples.get(key) || [];
    if (ex.length < 3) ex.push(`${s(l.displayName || l.name)} @ ${s(l.companyName)}: ${s(l.fitDetail || l.postAcceptFitReason || l.companyResearch?.reason || r).slice(0, 140)}`);
    examples.set(key, ex);
  }
  console.log("\n== Why excluded");
  for (const [k, n] of top(reasons)) {
    console.log(`  ${String(n).padStart(4)}  ${k}`);
    for (const e of examples.get(k) || []) console.log(`          - ${e}`);
  }
  const byDay = new Map();
  for (const l of excluded) { const t = ms(l.excludedAtMs) || ms(l.fitCheckedAtMs); if (t) count(byDay, day(t)); }
  console.log(`  excluded per day: ${top(byDay, 30).sort().map(([d, n]) => `${d.slice(5)}:${n}`).join(" ")}`);

  const verdicts = new Map();
  const unsureWhy = new Map();
  for (const l of leads) {
    const r = l.companyResearch || {};
    count(verdicts, r.verdict ? `${r.verdict}${r.targetingHash && q.hash && r.targetingHash !== q.hash ? " (old targeting)" : ""}` : "not researched");
    if (r.verdict === "unsure") count(unsureWhy, s(r.reason).slice(0, 90));
  }
  console.log("\n== Company research verdicts (all people)");
  for (const [k, n] of top(verdicts)) console.log(`  ${String(n).padStart(4)}  ${k}`);
  if (unsureWhy.size) { console.log("  unsure because:"); for (const [k, n] of top(unsureWhy, 8)) console.log(`    ${n}x ${k}`); }

  const wait = new Map();
  for (const l of waiting) {
    count(wait, l.linkedinRequestQueued === true ? "in request queue"
      : `approvalStatus=${s(l.approvalStatus) || "-"} held=${s(l.heldForApprovalReason) || "-"}`);
  }
  console.log("\n== Not contacted, not excluded");
  for (const [k, n] of top(wait)) console.log(`  ${String(n).padStart(4)}  ${k}`);

  const queue = (await db.collection("LinkedInRequestQueue").doc(`${orgId}_${wsId}`).get()).data() || {};
  console.log(`\n== Request queue: ${(queue.leadIds || []).length} waiting | pausedForLimit=${queue.pausedForLimit === true} ${s(queue.limitReason)} | nextAt=${queue.nextAtMs ? new Date(queue.nextAtMs).toISOString() : "-"} | lastResult=${s(queue.lastResultStatus)} | lastError=${s(queue.lastError).slice(0, 160) || "-"}`);
  const iso = (t) => (Number(t) ? new Date(Number(t)).toISOString() : "-");
  console.log(`   lastAttempt=${iso(queue.lastAttemptAtMs)} lastWorkerCheck=${iso(queue.lastWorkerCheckAtMs)} processingUntil=${iso(queue.processingUntilMs)} lastSuccess=${iso(queue.lastSuccessfulSentAtMs)} lastResultAt=${iso(queue.lastResultAtMs)} workerError=${s(queue.lastWorkerError).slice(0, 160) || "-"} autoRefill=${queue.autoRefill === true} created=${iso(ms(queue.createdAt))} updated=${iso(ms(queue.updatedAt))}`);
  const o = ws.linkedinOutreach || {};
  console.log(`   signup=${s(ws.customerOnboarding?.source) || "-"} billing=${s(ws.billing?.status) || "-"} lastSuccessfulSentAt(ws)=${iso(o.lastSuccessfulSentAtMs)} invitePause=${JSON.stringify(o.invitePause || o.invitationPause || null)}`);
  console.log(`   limits: daily=${o.dailyInviteLimit || "default"} weekly=${o.weeklyInviteLimit || "default"} | today=${o.sentDayCount || 0} (${s(o.sentDay)}) week=${o.sentWeekCount || 0}`);

  const inv = new Map();
  const since = Date.now() - 14 * 86400000;
  for (const l of contacted) { const t = ms(l.linkedinInviteSentAt); if (t > since) count(inv, day(t)); }
  console.log(`\n== Invitations last 14 days: ${[...inv.entries()].sort().map(([d, n]) => `${d.slice(5)}:${n}`).join(" ") || "none"}`);
  const accepted = contacted.filter((l) => l.linkedinConnectionAccepted === true).length;
  const messaged = contacted.filter((l) => ms(l.agentFirstMessageSentAt) || s(l.agentFirstMessageStatus) === "sent").length;
  console.log(`   accepted ${accepted} of ${contacted.length} | first message sent ${messaged}`);

  const disc = (await wsRef.collection("CompanyFirstDiscovery").doc(agentId).get()).data();
  if (disc) console.log(`\n== Discovery: marketExhausted=${disc.marketExhausted === true} searchedTerms=${(disc.searchedKeywords || disc.usedKeywords || []).length}`);

  const integration = (await wsRef.collection("integrations").doc("linkedin").get()).data() || {};
  if (s(integration.accountId)) {
    const pause = await getLinkedInAccountPause(integration.accountId).catch(() => null);
    console.log(`\n== LinkedIn account ${integration.accountId}: connected=${integration.connected} pause=${pause ? JSON.stringify(pause) : "none"}`);
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
