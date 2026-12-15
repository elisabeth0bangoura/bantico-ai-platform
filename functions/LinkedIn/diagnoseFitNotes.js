"use strict";
/**
 * READ-ONLY: for one campaign, who got the real first message and who got the
 * "doesn't fit" note, and why. Writes nothing.
 *   cd functions && GOOGLE_CLOUD_PROJECT=outsales-65565 node LinkedIn/diagnoseFitNotes.js V7HcUso499QNbuDNz1Pm
 */
const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
if (!getApps().length) initializeApp({ projectId: process.env.GOOGLE_CLOUD_PROJECT || "outsales-65565" });
const db = getFirestore();
const s = (v) => (typeof v === "string" ? v.trim() : "");

async function main() {
  const agentId = process.argv[2] || "V7HcUso499QNbuDNz1Pm";
  for (const org of (await db.collection("Organisation").get()).docs) {
    for (const ws of (await org.ref.collection("WorkSpace").get()).docs) {
      const a = await ws.ref.collection("Agents").doc(agentId).get();
      if (!a.exists) continue;
      const agent = a.data() || {};
      console.log(`Campaign "${s(agent.name)}" [${org.id}/${ws.id}]`);
      console.log(`first message: ${s(agent.followUp?.afterConnectionAccepted).slice(0, 160)}`);
      console.log(`note for people who don't fit: ${s(agent.followUp?.offTarget).slice(0, 160)}`);
      console.log(`check fit: ${agent.followUp?.checkTargeting !== false}`);
      for (const r of agent.qualification?.requirements || []) console.log(`  ${r.kind} ${r.id}: ${r.text}`);
      const leads = (await ws.ref.collection("Leads").where("prospectingAgentId", "==", agentId).get()).docs
        .map((d) => d.data() || {}).filter((l) => s(l.agentFirstMessageStatus) === "sent");
      const counts = {};
      for (const l of leads) counts[s(l.postAcceptFit) || "?"] = (counts[s(l.postAcceptFit) || "?"] || 0) + 1;
      console.log(`\nSent: ${leads.length} ${JSON.stringify(counts)}\n`);
      for (const l of leads) {
        console.log(`${s(l.postAcceptFit).padEnd(10)} ${s(l.displayName || l.name)} | ${s(l.headline).slice(0, 70)}`);
        console.log(`           company: ${s(l.companyName)} | research: ${s(l.companyResearch?.verdict)} ${s(l.companyResearch?.reason).slice(0, 120)}`);
        console.log(`           why: ${s(l.postAcceptFitReason).slice(0, 160)}`);
      }
      return;
    }
  }
  console.log("Campaign not found");
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
