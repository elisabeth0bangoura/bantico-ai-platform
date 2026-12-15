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

/* ------------------------------------------------------------------------
 * Weekly report (Bantico app style: white, thin borders, mono labels, green for
 * good, lavender only on the button). Signed by the account manager.
 * Old callers that pass only { firstName, company, periodLabel, stats,
 * automationStatus } still work; every extra section is optional.
 * ---------------------------------------------------------------------- */
const W = Object.freeze({
  ink: "#171717", text: "#464646", muted: "#6F6F6F", subtle: "#8F8F8F",
  border: "#ECECEE", row: "#F0F0F2", green: "#1F7A52", greenBar: "#3ECF8E",
  greenBorder: "#A7E3C4", lavender: "#B5A5F2", empty: "#E4E4E7",
});
const MONO = "'Source Code Pro',Menlo,Consolas,monospace";
const wLabel = (t, color = W.ink) =>
  `<div style="font-family:${MONO};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${color}">${escapeHtml(t)}</div>`;
const wCard = (inner, extra = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${W.border};border-radius:10px;border-collapse:separate;${extra}">${inner}</table>`;
const wPara = (t, gap = 0) =>
  `<p style="margin:${gap}px 0 0;font-family:${FONT};font-size:14px;line-height:22px;color:${W.text}">${escapeHtml(t)}</p>`;
const pctOf = (part, whole) => (countOf(whole) ? `${Math.round((countOf(part) / countOf(whole)) * 100)}%` : "");

function weeklyNumbers(s, daily, noRate = false) {
  const cell = (label, value, extra = "", last = false, color = W.ink) =>
    `<td width="25%" valign="top" style="padding:14px 16px;${last ? "" : `border-right:1px solid ${W.border};`}">
${`<div style="font-family:${MONO};font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:${W.muted}">${escapeHtml(label)}</div>`}
<div style="padding-top:4px;font-family:${FONT};font-size:20px;line-height:28px;color:${color}">${prettyCount(value) || "0"}${extra ? ` <span style="font-size:13px;color:${W.subtle}">${escapeHtml(extra)}</span>` : ""}</div></td>`;
  const messages = countOf(s.messagesSent) + countOf(s.followUpsSent);
  let chart = "";
  if (Array.isArray(daily) && daily.length) {
    const max = Math.max(1, ...daily.map((d) => countOf(d.value)));
    const w = (100 / daily.length).toFixed(2);
    const bars = daily.map((d) => {
      const v = countOf(d.value);
      const h = v ? Math.max(6, Math.round((v / max) * 64)) : 2;
      return `<td align="center" valign="bottom" style="width:${w}%;height:72px;vertical-align:bottom"><div title="${v}" style="width:24px;height:${h}px;line-height:${h}px;font-size:1px;background:${v ? W.greenBar : W.empty}">&nbsp;</div></td>`;
    }).join("");
    const labels = daily.map((d) => `<td align="center" style="width:${w}%;padding-top:6px;font-family:${MONO};font-size:10px;color:${W.subtle}">${escapeHtml(d.label)}</td>`).join("");
    chart = `<tr><td colspan="4" style="padding:4px 16px 14px;border-top:1px solid ${W.border}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${bars}</tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${W.border}"><tr>${labels}</tr></table>
</td></tr>`;
  }
  return wCard(`<tr>${cell("Requests", s.requestsSent)}${cell("Accepted", s.accepted, noRate ? "" : pctOf(s.accepted, s.requestsSent))}${cell("Messages", messages)}${cell("Replies", s.replies, "", true, countOf(s.replies) ? W.green : W.ink)}</tr>${chart}`);
}

function weeklyBreakdown(s) {
  const rows = [
    ["New prospects found", s.found],
    ["Verified (company check passed)", s.verified],
    ["People contacted", s.contacted],
    ["Connection requests sent", s.requestsSent],
    ["Connection requests accepted", s.accepted],
    ["LinkedIn messages sent", s.messagesSent],
    ["LinkedIn follow-ups sent", s.followUpsSent],
    ["Emails sent", s.emailsSent],
    ["Email follow-ups sent", s.emailFollowUpsSent],
    ["Replies", s.replies],
    ["Positive replies", s.positiveReplies],
    ["Interested prospects (total)", s.interestedTotal],
  ].filter(([, v]) => v !== undefined);
  return wCard(rows.map(([label, value], i) => `<tr>
<td style="padding:9px 16px;${i < rows.length - 1 ? `border-bottom:1px solid ${W.row};` : ""}font-family:${FONT};font-size:13px;color:${W.text}">${escapeHtml(label)}</td>
<td align="right" style="padding:9px 16px;${i < rows.length - 1 ? `border-bottom:1px solid ${W.row};` : ""}font-family:${FONT};font-size:13px;font-variant-numeric:tabular-nums;color:${W.ink}">${prettyCount(value) || "0"}</td></tr>`).join(""));
}
const weeklyBullets = (items) => wCard(items.map((t, i) =>
  `<tr><td style="padding:11px 16px;${i < items.length - 1 ? `border-bottom:1px solid ${W.row};` : ""}font-family:${FONT};font-size:13px;line-height:20px;color:${W.text}">${escapeHtml(t)}</td></tr>`).join(""));

function weeklyOrders(orders) {
  return orders.map((o) => wCard(`<tr><td style="padding:14px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font-family:${FONT};font-size:14px;font-weight:500;color:${W.ink}">${escapeHtml(o.name)}</td>
<td align="right" style="white-space:nowrap"><span style="display:inline-block;padding:2px 8px;border:1px solid ${/running/i.test(clean(o.status) || "Running") ? W.greenBorder : W.border};border-radius:999px;font-family:${FONT};font-size:11px;font-weight:500;color:${/running/i.test(clean(o.status) || "Running") ? W.green : W.muted}">${escapeHtml(clean(o.status) || "Running")}</span></td>
</tr></table>
${clean(o.detail) ? `<div style="padding-top:4px;font-family:${FONT};font-size:13px;color:${W.muted}">${escapeHtml(o.detail)}</div>` : ""}
</td></tr>`, "margin-top:8px")).join("");
}

function weeklyReplies(replies) {
  const rows = replies.map((r, i) => `<tr><td style="padding:14px 16px;${i < replies.length - 1 ? `border-bottom:1px solid ${W.row};` : ""}">
<div style="font-family:${FONT};font-size:14px;font-weight:500;color:${W.ink}">${escapeHtml(r.name)}${clean(r.role) || clean(r.company) ? ` <span style="font-weight:400;color:${W.subtle}">· ${escapeHtml([clean(r.role), clean(r.company)].filter(Boolean).join(", "))}</span>` : ""}</div>
${clean(r.text) ? `<div style="padding-top:6px;font-family:${FONT};font-size:13px;line-height:20px;color:${W.text}">&ldquo;${escapeHtml(clean(r.text).slice(0, 220))}${clean(r.text).length > 220 ? "…" : ""}&rdquo;</div>` : ""}
</td></tr>`).join("");
  return wCard(rows);
}

function weeklyReached(reached, more) {
  const rows = reached.map((r, i) => {
    const last = i === reached.length - 1;
    const b = last ? "" : `border-bottom:1px solid ${W.row};`;
    const good = /accepted|replied/i.test(clean(r.status));
    return `<tr>
<td style="padding:10px 16px;${b}font-family:${FONT};font-size:13px;color:${W.ink}">${escapeHtml(r.name)}</td>
<td style="padding:10px 16px;${b}font-family:${FONT};font-size:13px;color:${W.muted}">${escapeHtml(r.role)}</td>
<td align="right" style="padding:10px 16px;${b}font-family:${FONT};font-size:13px;color:${good ? W.green : W.muted};white-space:nowrap">${escapeHtml(r.status)}</td></tr>`;
  }).join("");
  return wCard(rows) + (countOf(more)
    ? `<div style="padding-top:8px;font-family:${FONT};font-size:12px;color:${W.subtle}">+ ${prettyCount(more)} more in your conversations</div>` : "");
}

function buildWeeklyProgressEmail({
  firstName, company, periodLabel, stats, automationStatus,
  orders = [], daily = [], replies = [], reached = [], moreReached = 0,
  message = "", signatureName = "Alicia", signatureNote = "", stopUrl = "",
  // Optional (weekly report v2): why volume was low / nothing ran, and what's lined up.
  reasons = null, plan = null, statusTone = "",
}) {
  const s = stats && typeof stats === "object" ? stats : {};
  const name = clean(firstName);
  const req = countOf(s.requestsSent);
  const rep = countOf(s.replies);
  const msgs = countOf(s.messagesSent) + countOf(s.followUpsSent);
  const emails = countOf(s.emailsSent) + countOf(s.emailFollowUpsSent);
  const contacted = countOf(s.contacted);
  const v2 = Array.isArray(reasons) || Array.isArray(plan);
  const reasonList = (Array.isArray(reasons) ? reasons : []).map(clean).filter(Boolean).slice(0, 6);
  const planList = (Array.isArray(plan) ? plan : []).map(clean).filter(Boolean).slice(0, 6);
  const status = clean(automationStatus);
  const summary = v2
    ? (contacted || msgs || emails
      ? `Here's what we did for you this week. We contacted ${prettyCount(contacted)} ${contacted === 1 ? "person" : "people"}${rep ? ` and ${prettyCount(rep)} replied` : " and no one has replied yet"}.`
      : "No outreach went out this week. Below you'll find why and what happens next.")
    : req
      ? `Here's what we did for you this week. We reached ${prettyCount(req)} new ${req === 1 ? "person" : "people"} in your audience${rep ? `, and ${prettyCount(rep)} ${rep === 1 ? "has" : "have"} already replied` : ""}.`
      : msgs
        ? `Here's what we did for you this week. We sent ${prettyCount(msgs)} message${msgs === 1 ? "" : "s"} to people who accepted${rep ? `, and ${prettyCount(rep)} replied` : ""}.`
        : "Here's what happened with your outreach this week.";
  const orderList = (Array.isArray(orders) ? orders : []).filter((o) => o && clean(o.name)).slice(0, 4);
  const replyList = (Array.isArray(replies) ? replies : []).filter((r) => r && clean(r.name)).slice(0, 5);
  const reachedList = (Array.isArray(reached) ? reached : []).filter((r) => r && clean(r.name)).slice(0, 5);
  const msg = clean(message);
  const conversationsUrl = `${APP_URL}/conversations`;
  const section = (title) => `<tr><td style="padding:24px 0 8px">${wLabel(title)}</td></tr>`;
  const block = (inner) => `<tr><td>${inner}</td></tr>`;
  const preheader = req
    ? `${prettyCount(req)} requests sent, ${prettyCount(s.accepted)} accepted, ${prettyCount(rep)} ${rep === 1 ? "reply" : "replies"}. Here's your week.`
    : "Your outreach this week.";

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting"><meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">
<title>${escapeHtml(preheader)}</title></head>
<body style="margin:0;padding:0;background:#ffffff">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff"><tr><td align="center" style="padding:32px 16px">
<!--[if mso]><table role="presentation" width="600"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;font-family:${FONT};color:${W.ink}">
<tr><td style="padding:0 0 28px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle" style="padding-right:8px"><img src="${LOGO_URL}" width="20" height="20" alt="" style="display:block;width:20px;height:20px;border:0"></td>
<td valign="middle" style="font-family:${FONT};font-size:15px;font-weight:600;letter-spacing:-.01em;color:${W.ink}">Bantico</td>
</tr></table></td></tr>
<tr><td style="padding:0 0 6px">${wLabel(`Weekly report${clean(periodLabel) ? ` · ${clean(periodLabel)}` : ""}`, W.subtle)}</td></tr>
<tr><td style="padding:0 0 20px;font-family:${FONT};font-size:22px;line-height:30px;font-weight:500;letter-spacing:-.02em;color:${W.ink}">Your outreach this week</td></tr>
<tr><td style="padding:0 0 8px">${wPara(name ? `Hi ${name},` : "Hi,")}${wPara(summary, 14)}</td></tr>
${v2 && status ? `<tr><td style="padding:4px 0 0;font-family:${FONT};font-size:13px;color:${W.muted}">Campaign status: <span style="color:${statusTone === "good" ? W.green : W.ink};font-weight:500">${escapeHtml(status)}</span></td></tr>` : ""}
${orderList.length ? block(weeklyOrders(orderList)) : ""}
<tr><td style="padding-top:16px">${weeklyNumbers(s, daily, v2)}</td></tr>
${v2 ? section("This week in numbers") + block(weeklyBreakdown(s)) : ""}
${reasonList.length ? section(contacted || msgs || emails ? "Why volume was low" : "Why nothing went out") + block(weeklyBullets(reasonList)) : ""}
${replyList.length ? section("Who replied") + block(weeklyReplies(replyList)) : ""}
${reachedList.length ? section("Some of the people we reached") + block(weeklyReached(reachedList, moreReached)) : ""}
${msg ? section("The message they got") + block(wCard(`<tr><td style="padding:14px 16px;font-family:${FONT};font-size:13px;line-height:20px;color:${W.text}">${escapeHtml(msg).replace(/\n/g, "<br>")}</td></tr>`)) : ""}
${planList.length ? section("Planned for next week") + block(weeklyBullets(planList)) : ""}
<tr><td style="padding:24px 0 0">${wPara(v2 ? "If you'd like to change who we reach or what we say, just reply to this email." : "Next week we keep going with the same audience. If you'd like to change who we reach or what we say, just reply to this email.")}</td></tr>
<tr><td style="padding:20px 0 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${W.lavender}" style="border-radius:6px;background:${W.lavender}">
<a href="${escapeHtml(conversationsUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:9px 16px;border-radius:6px;font-family:${FONT};font-size:14px;font-weight:500;color:${W.ink};text-decoration:none">See your conversations</a>
</td></tr></table></td></tr>
<tr><td style="padding:32px 0 0;font-family:${FONT};font-size:14px;line-height:22px;color:${W.text}">${escapeHtml(clean(signatureName) || "Alicia")}<br><span style="color:${W.subtle}">Account Manager, Bantico</span></td></tr>
${clean(signatureNote) ? `<tr><td style="padding:12px 0 0;font-family:${FONT};font-size:12px;line-height:18px;color:${W.subtle}">${escapeHtml(signatureNote)}</td></tr>` : ""}
<tr><td style="padding:32px 0 0"><div style="border-top:1px solid ${W.border};padding-top:16px;font-family:${FONT};font-size:12px;line-height:18px;color:${W.subtle}">
You get this every Monday${v2 ? "" : " while a campaign is running"}.${clean(stopUrl) ? ` <a href="${escapeHtml(stopUrl)}" style="color:${W.subtle}">Stop weekly reports</a>` : " Reply “stop reports” to turn them off."}<br>
Bantico · 20 Wenlock Road, London N1 7GU, England</div></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;

  const text = [
    name ? `Hi ${name},` : "Hi,",
    summary,
    ...orderList.map((o) => `${clean(o.name)} (${(clean(o.status) || "Running").toLowerCase()})${clean(o.detail) ? `\n${clean(o.detail)}` : ""}`),
    `Requests: ${prettyCount(req) || 0}\nAccepted: ${prettyCount(s.accepted) || 0}${!v2 && pctOf(s.accepted, req) ? ` (${pctOf(s.accepted, req)})` : ""}\nMessages: ${prettyCount(msgs) || 0}\nReplies: ${prettyCount(rep) || 0}`,
    replyList.length ? `Who replied:\n${replyList.map((r) => `- ${clean(r.name)}${clean(r.role) || clean(r.company) ? ` (${[clean(r.role), clean(r.company)].filter(Boolean).join(", ")})` : ""}${clean(r.text) ? `: "${clean(r.text).slice(0, 220)}"` : ""}`).join("\n")}` : "",
    reachedList.length ? `Some of the people we reached:\n${reachedList.map((r) => `- ${clean(r.name)}${clean(r.role) ? `, ${clean(r.role)}` : ""}: ${clean(r.status)}`).join("\n")}${countOf(moreReached) ? `\n+ ${prettyCount(moreReached)} more` : ""}` : "",
    msg ? `The message they got:\n"${msg}"` : "",
    v2 && status ? `Campaign status: ${status}` : "",
    v2 ? `This week in numbers:\n- New prospects found: ${countOf(s.found)}\n- Verified: ${countOf(s.verified)}\n- People contacted: ${contacted}\n- Connection requests sent: ${req}\n- Accepted: ${countOf(s.accepted)}\n- LinkedIn messages: ${countOf(s.messagesSent)}\n- LinkedIn follow-ups: ${countOf(s.followUpsSent)}\n- Emails: ${countOf(s.emailsSent)}\n- Email follow-ups: ${countOf(s.emailFollowUpsSent)}\n- Replies: ${rep}\n- Positive replies: ${countOf(s.positiveReplies)}\n- Interested prospects (total): ${countOf(s.interestedTotal)}` : "",
    reasonList.length ? `${contacted || msgs || emails ? "Why volume was low" : "Why nothing went out"}:\n${reasonList.map((r) => `- ${r}`).join("\n")}` : "",
    planList.length ? `Planned for next week:\n${planList.map((r) => `- ${r}`).join("\n")}` : "",
    v2 ? "If you'd like to change who we reach or what we say, just reply to this email." : "Next week we keep going with the same audience. If you'd like to change who we reach or what we say, just reply to this email.",
    `See your conversations: ${conversationsUrl}`,
    `${clean(signatureName) || "Alicia"}\nAccount Manager, Bantico`,
    clean(signatureNote),
  ].filter(Boolean).join("\n\n");

  return {
    subject: "Your outreach this week",
    html,
    text,
  };
}


/* ------------------------------------------------------------------------
 * Customer approves people one by one, straight from the email (no login).
 * people: [{ name, role, company, why, linkedinUrl, yesUrl, noUrl }]
 * Signed by the account manager in the first person.
 * ---------------------------------------------------------------------- */
function buildPeopleApprovalEmail({ firstName, company, people = [], approveAllUrl = "", signatureName = "Alicia",
  reminder = 0, closesOn = "" }) {
  const list = (Array.isArray(people) ? people : []).filter((x) => x && clean(x.name)).slice(0, 60);
  const n = list.length;
  const name = clean(firstName);
  const them = n === 1 ? "this person" : `these ${n} people`;
  const intro = reminder >= 2
    ? `Last reminder: ${them} for ${companyOf(company)} still ${n === 1 ? "needs" : "need"} your Yes or No. If I don't hear back${clean(closesOn) ? ` by ${clean(closesOn)}` : " in the next 2 days"}, I'll close this list and won't contact anyone on it, so your campaign won't move forward.`
    : reminder === 1
      ? `Quick reminder: ${them} for ${companyOf(company)} ${n === 1 ? "is" : "are"} still waiting for your Yes or No. Your campaign is on hold until you answer, because we only contact people you've approved.`
      : `I found ${n} new ${n === 1 ? "person" : "people"} for ${companyOf(company)}. Please tell me who you'd like me to send a connection request to (without a note).`;
  const how = "Click Yes or No next to each person, or reply with the numbers you want, e.g. \"yes 1, 3, 5\". Nobody is contacted until you say yes. You can click any name to open their LinkedIn profile if you'd like to take a look first.";
  const link = (href, label, strong) => `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:4px 10px;margin-left:6px;border:1px solid ${W.border};border-radius:6px;background:${strong ? W.lavender : "#ffffff"};font-family:${FONT};font-size:12px;font-weight:500;color:${W.ink};text-decoration:none">${label}</a>`;
  const rows = list.map((x, i) => {
    const who = [clean(x.role), clean(x.company)].filter(Boolean).join(" · ");
    const nameHtml = clean(x.linkedinUrl)
      ? `<a href="${escapeHtml(x.linkedinUrl)}" target="_blank" rel="noopener noreferrer" style="color:${W.ink};text-decoration:none">${escapeHtml(x.name)}</a>`
      : escapeHtml(x.name);
    return `<tr><td valign="top" style="padding:12px 0 12px 16px;${i < n - 1 ? `border-bottom:1px solid ${W.row};` : ""}width:28px;font-family:${MONO};font-size:12px;color:${W.subtle}">${i + 1}</td>
<td valign="top" style="padding:12px 8px;${i < n - 1 ? `border-bottom:1px solid ${W.row};` : ""}font-family:${FONT};font-size:14px;color:${W.ink}">${nameHtml}
${who ? `<div style="font-size:13px;color:${W.muted}">${escapeHtml(who)}</div>` : ""}
${clean(x.why) ? `<div style="padding-top:2px;font-size:12px;color:${W.subtle}">${escapeHtml(clean(x.why).slice(0, 160))}</div>` : ""}</td>
<td valign="top" align="right" style="padding:12px 16px 12px 0;${i < n - 1 ? `border-bottom:1px solid ${W.row};` : ""}white-space:nowrap">${link(x.yesUrl, "Yes", true)}${link(x.noUrl, "No", false)}</td></tr>`;
  }).join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>New people for your approval</title></head>
<body style="margin:0;padding:0;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;font-family:${FONT};color:${W.ink}">
<tr><td style="padding:0 0 24px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="padding-right:8px"><img src="${LOGO_URL}" width="20" height="20" alt="" style="display:block;border:0"></td>
<td style="font-family:${FONT};font-size:15px;font-weight:600;color:${W.ink}">Bantico</td></tr></table></td></tr>
<tr><td>${wPara(name ? `Hi ${name},` : "Hi,")}${wPara(intro, 14)}${wPara(how, 14)}</td></tr>
<tr><td style="padding-top:20px">${wCard(rows)}</td></tr>
${approveAllUrl ? `<tr><td style="padding:20px 0 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${W.lavender}" style="border-radius:6px;background:${W.lavender}">
<a href="${escapeHtml(approveAllUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:9px 16px;font-family:${FONT};font-size:14px;font-weight:500;color:${W.ink};text-decoration:none">Yes to everyone</a></td></tr></table></td></tr>` : ""}
<tr><td style="padding:28px 0 0;font-family:${FONT};font-size:14px;line-height:22px;color:${W.text}">${escapeHtml(clean(signatureName) || "Alicia")}<br><span style="color:${W.subtle}">Account Manager, Bantico</span></td></tr>
<tr><td style="padding:28px 0 0"><div style="border-top:1px solid ${W.border};padding-top:14px;font-family:${FONT};font-size:12px;line-height:18px;color:${W.subtle}">Bantico · 20 Wenlock Road, London N1 7GU, England</div></td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    name ? `Hi ${name},` : "Hi,", intro, how,
    list.map((x, i) => `${i + 1}. ${clean(x.name)}${[clean(x.role), clean(x.company)].filter(Boolean).length ? ` (${[clean(x.role), clean(x.company)].filter(Boolean).join(", ")})` : ""}\n   Yes: ${x.yesUrl}\n   No: ${x.noUrl}`).join("\n\n"),
    approveAllUrl ? `Yes to everyone: ${approveAllUrl}` : "",
    `${clean(signatureName) || "Alicia"}\nAccount Manager, Bantico`,
  ].filter(Boolean).join("\n\n");
  const subject = reminder >= 2
    ? `Last reminder: ${n} ${n === 1 ? "person" : "people"} waiting for your Yes or No`
    : reminder === 1
      ? `Reminder: ${n} ${n === 1 ? "person is" : "people are"} waiting for your approval`
      : `${n} new ${n === 1 ? "person" : "people"} for your approval`;
  return { subject, html, text };
}

// Daily note: who accepted a connection request since the last email.
function buildAcceptedDigestEmail({ firstName, company, people = [], signatureName = "Alicia" }) {
  const list = (Array.isArray(people) ? people : []).filter((x) => x && clean(x.name)).slice(0, 50);
  const n = list.length;
  const name = clean(firstName);
  const intro = n === 1
    ? `Good news: 1 person accepted your connection request for ${companyOf(company)}. They're now in your LinkedIn network, so you can message them whenever you like.`
    : `Good news: ${n} people accepted your connection request for ${companyOf(company)}. They're now in your LinkedIn network, so you can message them whenever you like.`;
  const rows = list.map((x, i) => {
    const who = [clean(x.role), clean(x.company)].filter(Boolean).join(" · ");
    const nameHtml = clean(x.linkedinUrl)
      ? `<a href="${escapeHtml(x.linkedinUrl)}" target="_blank" rel="noopener noreferrer" style="color:${W.ink};text-decoration:none">${escapeHtml(x.name)}</a>`
      : escapeHtml(x.name);
    const open = clean(x.linkedinUrl)
      ? `<a href="${escapeHtml(x.linkedinUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:4px 10px;border:1px solid ${W.border};border-radius:6px;background:#ffffff;font-family:${FONT};font-size:12px;font-weight:500;color:${W.ink};text-decoration:none">Open profile</a>`
      : "";
    const line = i < n - 1 ? `border-bottom:1px solid ${W.row};` : "";
    return `<tr><td valign="top" style="padding:12px 0 12px 16px;${line}width:28px;font-family:${MONO};font-size:12px;color:${W.subtle}">${i + 1}</td>
<td valign="top" style="padding:12px 8px;${line}font-family:${FONT};font-size:14px;color:${W.ink}">${nameHtml}
${who ? `<div style="font-size:13px;color:${W.muted}">${escapeHtml(who)}</div>` : ""}</td>
<td valign="top" align="right" style="padding:12px 16px 12px 0;${line}white-space:nowrap">${open}</td></tr>`;
  }).join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>New connections</title></head>
<body style="margin:0;padding:0;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;font-family:${FONT};color:${W.ink}">
<tr><td style="padding:0 0 24px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="padding-right:8px"><img src="${LOGO_URL}" width="20" height="20" alt="" style="display:block;border:0"></td>
<td style="font-family:${FONT};font-size:15px;font-weight:600;color:${W.ink}">Bantico</td></tr></table></td></tr>
<tr><td>${wPara(name ? `Hi ${name},` : "Hi,")}${wPara(intro, 14)}</td></tr>
<tr><td style="padding-top:20px">${wCard(rows)}</td></tr>
<tr><td style="padding:28px 0 0;font-family:${FONT};font-size:14px;line-height:22px;color:${W.text}">${escapeHtml(clean(signatureName) || "Alicia")}<br><span style="color:${W.subtle}">Account Manager, Bantico</span></td></tr>
<tr><td style="padding:28px 0 0"><div style="border-top:1px solid ${W.border};padding-top:14px;font-family:${FONT};font-size:12px;line-height:18px;color:${W.subtle}">Bantico · 20 Wenlock Road, London N1 7GU, England</div></td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    name ? `Hi ${name},` : "Hi,", intro,
    list.map((x, i) => `${i + 1}. ${clean(x.name)}${[clean(x.role), clean(x.company)].filter(Boolean).length ? ` (${[clean(x.role), clean(x.company)].filter(Boolean).join(", ")})` : ""}${clean(x.linkedinUrl) ? `\n   ${clean(x.linkedinUrl)}` : ""}`).join("\n"),
    `${clean(signatureName) || "Alicia"}\nAccount Manager, Bantico`,
  ].filter(Boolean).join("\n\n");
  const subject = n === 1 ? `${clean(list[0].name)} accepted your connection request` : `${n} people accepted your connection request`;
  return { subject, html, text };
}

module.exports = { buildFirstListApprovalEmail, buildNextBatchApprovalEmail, buildApprovalReminderEmail, buildWeeklyProgressEmail, buildPeopleApprovalEmail, buildAcceptedDigestEmail };