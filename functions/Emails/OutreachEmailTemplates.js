"use strict";

/**
 * Bantico transactional outreach emails.
 * Shared email-client-safe design inspired by the supplied visual reference:
 * pale gray canvas, centered Bantico identity, white outlined 620px card,
 * inset data tables, short paragraphs, black CTA, restrained footer.
 * All data, subjects and workflow decisions are Bantico's own.
 *
 * Drop-in replacement: all existing builder names, arguments, return values
 * and CommonJS exports remain unchanged. No sending/approval logic lives here.
 */

const APP_URL = "https://app.bantico.com";
const DASHBOARD_URL = `${APP_URL}/dashboard`;
const LOGO_URL = `${APP_URL}/Bantico_Logo.svg`;

const clean = (value) => String(value == null ? "" : value).trim();
const escapeHtml = (value) => clean(value)
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&#39;");
const countOf = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};
const prettyCount = (value) => countOf(value).toLocaleString("en-US");
const greeting = (firstName) => clean(firstName) ? `Hey ${clean(firstName)},` : "Hey,";
const companyOf = (company) => clean(company) || "your business";
const approvalUrl = (batchId) => `${DASHBOARD_URL}?approval=${encodeURIComponent(clean(batchId))}`;

const FONT = "'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif";
const C = Object.freeze({
  body: "#F7F7F7", white: "#FFFFFF", border: "#E5E5E5", text: "#333333",
  strong: "#171717", muted: "#777777", subtle: "#A0A0A0", purple: "#8264C8",
  purpleBackground: "#F5F1FF", bar: "#9B83DE", track: "#ECECEC",
});

function p(text, gap = 15) {
  return `<p class="bt-body-text" style="margin:${gap}px 0 0;font-family:${FONT};font-size:15px;line-height:1.65;color:${C.text}">${escapeHtml(text)}</p>`;
}

function heading(title) {
  return `<h1 class="bt-strong" style="margin:0 0 18px;font-family:${FONT};font-weight:600;font-size:24px;line-height:1.25;letter-spacing:-0.02em;color:${C.strong}">${escapeHtml(title)}</h1>`;
}

function button(href, label) {
  return `<table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin:24px 0 0;border-collapse:separate"><tr><td align="center" bgcolor="#171717" style="border-radius:8px;background:#171717">
<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 20px;border-radius:8px;background:#171717;color:#ffffff;font-family:${FONT};font-size:14px;font-weight:600;text-decoration:none;line-height:20px">${escapeHtml(label)} &rarr;</a>
</td></tr></table>`;
}

function footnote(text) {
  return `<p class="bt-muted" style="margin:16px 0 0;font-family:${FONT};font-size:13px;line-height:1.6;color:${C.muted}">${escapeHtml(text)}</p>`;
}

function sectionHeader(name, detail) {
  return `<tr><td colspan="2" style="padding:15px 18px;border-bottom:1px solid ${C.border}">
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"><tr>
<td class="bt-strong" style="font-family:${FONT};font-size:13px;font-weight:600;color:${C.strong}">${escapeHtml(name)}</td>
<td align="right" class="bt-muted" style="font-family:${FONT};font-size:10px;font-weight:600;letter-spacing:0.6px;text-transform:uppercase;color:${C.muted}">${escapeHtml(detail)}</td>
</tr></table></td></tr>`;
}

function inset(innerHtml) {
  return `<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" bgcolor="#FFFFFF" class="bt-inset" style="margin:24px 0 0;width:100%;border:1px solid ${C.border};border-radius:12px;border-collapse:separate;background:#ffffff">
${innerHtml}</table>`;
}

function infoRow(title, value, last = false) {
  return `<tr><td class="bt-muted" style="padding:11px 18px;${last ? "" : `border-bottom:1px solid ${C.border};`}font-family:${FONT};font-size:13px;color:${C.muted}">${escapeHtml(title)}</td>
<td class="bt-strong" align="right" style="padding:11px 18px;${last ? "" : `border-bottom:1px solid ${C.border};`}font-family:${FONT};font-size:13px;font-weight:600;color:${C.strong}">${escapeHtml(value)}</td></tr>`;
}

function sampleRows(samples) {
  if (!Array.isArray(samples) || samples.length === 0) return "";
  const selected = samples.filter((x) => x && clean(x.name)).slice(0, 3);
  if (!selected.length) return "";
  const rows = selected.map((x, i) => {
    const last = i === selected.length - 1;
    const role = clean(x.role);
    return `<tr><td colspan="2" style="padding:${i === 0 ? 15 : 0}px 18px ${last ? 16 : 13}px">
<table role="presentation" border="0" cellspacing="0" cellpadding="0" width="100%"><tr>
<td width="28" valign="top"><span class="bt-avatar" style="display:inline-block;width:22px;height:22px;line-height:22px;text-align:center;background:#F0EDF9;border-radius:6px;color:#7053B3;font-size:11px;font-weight:600">${i + 1}</span></td>
<td valign="top" class="bt-strong" style="font-family:${FONT};font-size:13px;color:${C.strong};line-height:20px">${escapeHtml(x.name)}${role ? `<span class="bt-muted" style="display:block;color:${C.muted};font-size:12px">${escapeHtml(role)}</span>` : ""}</td>
</tr></table></td></tr>`;
  }).join("");
  return inset(sectionHeader("A few prospects", "Preview") + rows);
}

function sampleText(samples) {
  const selected = Array.isArray(samples) ? samples.filter((x) => x && clean(x.name)).slice(0, 3) : [];
  return selected.length ? `\nA few prospects:\n${selected.map((x) => `- ${clean(x.name)}${clean(x.role) ? ` — ${clean(x.role)}` : ""}`).join("\n")}\n` : "";
}

function numberCard(count, typeLabel) {
  return inset(sectionHeader("Prospect list", "Ready for review") +
    `<tr><td colspan="2" style="padding:20px 18px 16px">
<table role="presentation" border="0" cellspacing="0" cellpadding="0" width="100%"><tr>
<td valign="middle" class="bt-strong" style="font-family:${FONT};font-size:34px;font-weight:600;letter-spacing:-1.4px;line-height:1.1;color:${C.strong}">${prettyCount(count)}</td>
<td align="right" valign="middle"><span class="bt-chip" style="display:inline-block;padding:7px 10px;border-radius:999px;background:${C.purpleBackground};color:#7453BD;font-family:${FONT};font-weight:600;font-size:11px">Awaiting approval</span></td>
</tr><tr><td colspan="2" class="bt-muted" style="padding-top:7px;font-family:${FONT};font-size:13px;color:${C.muted}">${escapeHtml(typeLabel)}</td></tr></table>
</td></tr>`);
}

function weeklyMetricCard(metrics) {
  const max = Math.max(1, ...metrics.map((item) => countOf(item[1])));
  const rows = metrics.map(([label, n], i) => {
    const count = countOf(n);
    const width = count ? Math.max(3, Math.round(count / max * 100)) : 0;
    const track = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:7px 0 0;width:100%;border-collapse:separate;background:${C.track};border-radius:999px;height:5px"><tr><td width="${width}%" bgcolor="${C.bar}" class="bt-bar" style="height:5px;line-height:5px;font-size:1px;background:${count ? C.bar : C.track};border-radius:999px">&nbsp;</td>${width < 100 ? `<td width="${100-width}%" style="font-size:1px;line-height:5px;height:5px">&nbsp;</td>` : ""}</tr></table>`;
    return `<tr><td colspan="2" style="padding:${i === 0 ? 16 : 0}px 18px ${i === metrics.length-1 ? 17 : 15}px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="top" class="bt-strong" style="font-family:${FONT};font-size:13px;color:${C.strong};line-height:20px">${escapeHtml(label)}${track}</td>
<td align="right" valign="top" width="55" class="bt-strong" style="font-family:${FONT};font-size:14px;font-weight:600;color:${C.strong};padding-left:12px;white-space:nowrap">${prettyCount(count)}</td>
</tr></table></td></tr>`;
  }).join("");
  return inset(sectionHeader("Outreach activity", "This week") + rows);
}

function emailShell(preheader, content, reason) {
  // Table layouts and inline styles are used for Gmail, Outlook, Apple Mail.
  // The media query enhances Apple Mail/other clients with dark-mode support.
  return `<!doctype html>
<html lang="en" style="margin:0;padding:0"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(preheader)}</title>
<style type="text/css">
@media screen and (max-width:480px){.bt-outer-pad{padding:24px 12px!important}.bt-card-pad{padding:30px 20px!important}.bt-logo-pad{padding-bottom:26px!important}.bt-footer-pad{padding:20px 12px!important}}
@media (prefers-color-scheme:dark){.bt-bg{background:#1C1C1E!important}.bt-card,.bt-inset{background:#2C2C2E!important;border-color:#3A3A3C!important}.bt-strong{color:#F2F2F4!important}.bt-body-text{color:#E5E5E7!important}.bt-muted{color:#9B9BA2!important}.bt-chip{background:#423651!important;color:#DCCCFB!important}.bt-avatar{background:#423651!important;color:#DCCCFB!important}.bt-bar{background:#9D85DF!important}.bt-brand{color:#fff!important}.bt-logo{filter:brightness(0) invert(1)}.bt-footer{color:#9B9BA2!important}}
</style></head>
<body class="bt-bg" bgcolor="#F7F7F7" style="margin:0;padding:0;min-width:100%;width:100%;background:${C.body};font-family:${FONT};-webkit-text-size-adjust:100%">
<div style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;width:0;overflow:hidden;max-height:0;max-width:0">${escapeHtml(preheader)}</div>
<table role="presentation" border="0" cellspacing="0" cellpadding="0" width="100%" bgcolor="#F7F7F7" class="bt-bg" style="background:${C.body};width:100%;border-collapse:collapse"><tr>
<td align="center" class="bt-outer-pad" style="padding:40px 20px 34px">
<!--[if mso]><table role="presentation" width="620"><tr><td><![endif]-->
<table role="presentation" border="0" cellspacing="0" cellpadding="0" width="100%" style="max-width:620px;width:100%;border-collapse:separate">
<tr><td align="center" class="bt-logo-pad" style="padding:0 0 34px">
<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>
<td valign="middle" style="padding-right:9px"><img class="bt-logo" src="${LOGO_URL}" width="27" height="27" alt="" style="display:block;width:27px;height:27px;border:0;outline:0"></td>
<td valign="middle"><span class="bt-brand" style="font-family:${FONT};font-size:23px;font-weight:600;letter-spacing:-0.7px;color:#171717;line-height:30px">Bantico</span></td>
</tr></table></td></tr>
<tr><td bgcolor="#FFFFFF" class="bt-card bt-card-pad" style="padding:40px 44px;background:#FFFFFF;border:1px solid ${C.border};border-radius:12px;text-align:left;font-family:${FONT}">
${content}
</td></tr>
<tr><td class="bt-footer-pad" align="center" style="padding:25px 18px 0;text-align:center">
<p class="bt-footer" style="margin:0;color:#8C8C8C;font-family:${FONT};font-size:11px;line-height:1.7">${escapeHtml(reason)}</p>
<p class="bt-footer" style="margin:8px 0 0;color:#9C9C9C;font-family:${FONT};font-size:11px;line-height:1.7">Bantico · 20 Wenlock Road, London N1 7GU, England</p>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}

function buildFirstListApprovalEmail({ firstName, count, company, target, samples = [], batchId }) {
  const number = countOf(count);
  const url = approvalUrl(batchId);
  const intro = `We found ${number} prospects for ${companyOf(company)}${clean(target) ? ` based on your targeting (${clean(target)})` : " based on your targeting"}.`;
  const instruction = "Please review the list before we contact anyone. You can remove individual prospects you don't want contacted.";
  const next = "Once you've approved the list and messages, Bantico can start sending connection requests and handling your follow-ups.";
  const content = `${heading("Your first prospect list is ready")}${p(greeting(firstName),0)}${p(intro)}
${numberCard(number, "Prospects matching your targeting")}${sampleRows(samples)}
${p(instruction,22)}${button(url,"Review & approve list")}${footnote("Nothing is sent from this batch until you approve it.")}${p(next,20)}${p("Bantico team",22)}`;
  return { subject: `Your first prospect list is ready — ${number} people`,
    html: emailShell("Your first prospect list is ready for review.", content, "You're receiving this because you use Bantico to manage your outreach."),
    text: `${greeting(firstName)}\n\n${intro}${sampleText(samples)}\n${instruction}\n\nReview & approve list: ${url}\n\nNothing is sent from this batch until you approve it.\n\n${next}\n\nBantico team` };
}

function buildNextBatchApprovalEmail({ firstName, count, company, samples = [], batchId }) {
  const number = countOf(count);
  const url = approvalUrl(batchId);
  const intro = `We found ${number} more prospects for ${companyOf(company)} using your saved targeting. They're ready for you to review.`;
  const instruction = "You can review the new people, remove anyone you don't want contacted, and approve the remaining list.";
  const next = "Outreach to this batch starts only after approval. Your already approved outreach can continue separately.";
  const content = `${heading(`We found ${number} more prospects`)}${p(greeting(firstName),0)}${p(intro)}
${numberCard(number, "New prospects matching your saved targeting")}${sampleRows(samples)}
${p(instruction,22)}${button(url,"Review new prospects")}${footnote("This new batch won't be contacted until you approve it.")}${p(next,20)}${p("Bantico team",22)}`;
  return { subject: `${number} new prospects are ready for approval`,
    html: emailShell("New prospects are waiting for your approval.", content, "You're receiving this because you selected approval for each new outreach batch. Update this in Bantico's email settings."),
    text: `${greeting(firstName)}\n\n${intro}${sampleText(samples)}\n${instruction}\n\nReview new prospects: ${url}\n\n${next}\n\nYou can change this preference in your Bantico dashboard.\n\nBantico team` };
}

function buildApprovalReminderEmail({ firstName, count, company, batchId }) {
  const number = countOf(count);
  const intro = `The list of ${number} prospects for ${companyOf(company)} is still waiting for your approval.`;
  const url = approvalUrl(batchId);
  const content = `${heading("Your prospect list is waiting")}${p(greeting(firstName),0)}${p(intro)}
${numberCard(number,"Prospects awaiting your review")}
${p("No outreach is sent to these prospects until you review and approve the list.",22)}${button(url,"Review pending list")}${p("Bantico team",24)}`;
  return { subject: `Reminder: ${number} prospects waiting for approval`,
    html: emailShell("Your prospect list is waiting for review.", content, "You're receiving this because your prospect approval is still pending."),
    text: `${greeting(firstName)}\n\n${intro}\n\nNo outreach is sent to these prospects until you approve.\n\nReview pending list: ${url}\n\nBantico team` };
}

function buildWeeklyProgressEmail({ firstName, company, periodLabel, stats, automationStatus }) {
  const s = stats && typeof stats === "object" ? stats : {};
  const metrics = [
    ["Prospects discovered", s.found],
    ["Connection requests sent", s.requestsSent],
    ["First messages sent", s.messagesSent],
    ["Follow-ups sent", s.followUpsSent],
    ["Replies received", s.replies],
    ["Prospects excluded", s.excluded],
  ];
  const intro = `Here's what happened with your outreach${clean(periodLabel) ? ` during ${clean(periodLabel)}` : " over the past seven days"}.`;
  const automation = clean(automationStatus) || "Not available";
  const pending = countOf(s.pendingApproval);
  const current = countOf(s.inList);
  const summary = inset(sectionHeader("Current status", "Outreach") +
    infoRow("Automation", automation) +
    infoRow("Prospects in your list", prettyCount(current)) +
    infoRow("Waiting for approval", prettyCount(pending), true));
  const content = `${heading("Your weekly outreach update")}${p(greeting(firstName),0)}${p(intro)}
${weeklyMetricCard(metrics)}${summary}
${p("This is a summary of the work completed. You can see individual prospects, messages and replies inside Bantico.",22)}
${button(DASHBOARD_URL,"View outreach activity")}${p("Bantico team",24)}`;
  return { subject: `Your weekly outreach update — ${companyOf(company) === "your business" ? "Bantico" : companyOf(company)}`,
    html: emailShell("Your weekly outreach activity in Bantico.", content, "You're receiving this because you enabled weekly outreach updates. You can turn them off in Bantico's dashboard email settings."),
    text: `${greeting(firstName)}\n\n${intro}\n\n${metrics.map(([label,value]) => `${label}: ${prettyCount(value)}`).join("\n")}\n\nAutomation: ${automation}\nProspects in your list: ${prettyCount(current)}\nWaiting for approval: ${prettyCount(pending)}\n\nSee individual prospects in Bantico: ${DASHBOARD_URL}\n\nBantico team\n\nYou enabled weekly outreach updates. You can disable them in your dashboard.` };
}

module.exports = { buildFirstListApprovalEmail, buildNextBatchApprovalEmail, buildApprovalReminderEmail, buildWeeklyProgressEmail };
