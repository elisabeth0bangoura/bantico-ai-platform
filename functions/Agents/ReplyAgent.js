// FILE: functions/Agents/ReplyAgent.js  →  AI replies to prospects who answered on Reddit AND LinkedIn. Draft or auto.
"use strict";

/*
 * Reply agent (part of a Follow-up agent: Agents/{id}.type === "followups").
 *
 *   agent.replyAgent = {
 *     mode: "off" | "draft" | "auto",
 *     goal: "Get them to try the product free",      // optional
 *     link: "voraiq.com",                            // optional, else Knowledge website
 *   }
 *
 * Every 5 minutes, for leads Bantico already messaged (Reddit via Zernio,
 * LinkedIn via Unipile): if the newest message in the conversation is from the
 * prospect and we have not handled it yet, the AI writes ONE reply.
 *
 *   draft → saved on the chat + lead as `aiDraft` (Inbox shows it, you send)
 *   auto  → sent after a 5–25 min human-like delay, max 4 per conversation,
 *           max 30 per workspace per day. Anything tricky becomes a draft.
 *
 * The AI can also decide:
 *   handoff → you should answer (price, call/meeting, "are you a bot", angry,
 *             legal, anything it is unsure about). Saved as a draft + reason.
 *   stop    → they are not interested / asked to stop. Nothing is sent and the
 *             lead is marked do-not-contact.
 *
 * "Stop all outreach" (outreachAutopilot.emergencyStopped) always wins.
 *
 * Playbook + handoff (per customer, WorkSpace.replyPlaybook):
 *   { product, oneLiner, targetCustomers, doNotPitch, approach, demoUrl,
 *     callWhen, never, tone, handoffEmails: [] }
 * The playbook is the customer's own rules for replies and replaces the generic
 * examples. When a prospect is interested (wants a demo/call, asks how to start)
 * or asks something only the customer can answer, the customer gets an email
 * with the conversation so they can take over. Bantico-only issues (bot
 * questions, complaints) go to our team instead. One email per prospect message.
 */

const { createHash } = require("node:crypto");
const { getApps, initializeApp } = require("firebase-admin/app");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { logger } = require("firebase-functions");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onCall, HttpsError } = require("firebase-functions/v2/https");

if (!getApps().length) initializeApp();
const db = getFirestore();

const REGION = "europe-west3";
const ZERNIO_API_KEY = defineSecret("ZERNIO_API_KEY");
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");
const RESEND_API_KEY = defineSecret("RESEND_API_KEY");
const HANDOFF_FROM = "Bantico <hello@bantico.com>";
const DEFAULT_TEAM_EMAIL = "elisabeth97bangoura@gmail.com";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ZERNIO_API_BASE_URL = "https://zernio.com/api/v1";
const UNIPILE_DSN = "https://api59.unipile.com:18900";
const OPENAI_URL = "https://api.openai.com/v1/responses";
const MODEL = "gpt-5-mini";

const MAX_CONVERSATIONS_PER_PLATFORM_RUN = 10; // provider calls per run stay small
const MAX_AUTO_REPLIES_PER_CONVERSATION = 4;
const MAX_AUTO_REPLIES_PER_DAY = 30;
const MIN_DELAY_MS = 5 * 60 * 1000;
const DELAY_SPREAD_MS = 20 * 60 * 1000;
const RECENT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000; // only conversations active in the last 14 days
const MAX_REPLY_CHARS = 600;

const clean = (v) => (typeof v === "string" ? v.trim() : "");
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v.map(clean).filter(Boolean) : []);
const errText = (e) => String(e?.message || e || "unknown error").slice(0, 500);
const hashHex = (...parts) => createHash("sha256").update(parts.map(String).join(":")).digest("hex");

function toMs(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value === "number") return value < 10_000_000_000 ? value * 1000 : value;
  if (typeof value === "string") { const p = Date.parse(value); return Number.isFinite(p) ? p : 0; }
  if (typeof value === "object") {
    const s = Number(value.seconds ?? value._seconds);
    if (Number.isFinite(s)) return s * 1000;
  }
  return 0;
}

function agentIsRunning(data = {}) {
  const status = clean(data.status).toLowerCase();
  return data.active !== false &&
    (data.active === true || ["active", "running", "live"].includes(status)) &&
    !["paused", "stopped", "disabled", "archived"].includes(status);
}

function replyMode(agent = {}) {
  const mode = clean(obj(agent.replyAgent).mode).toLowerCase();
  return ["draft", "auto"].includes(mode) ? mode : "off";
}

/* --------------------------------- AI ---------------------------------- */

/** The customer's reply rules (Playbook page). Empty fields are left out. */
function playbookOf(workspace = {}) {
  const raw = obj(workspace.replyPlaybook);
  const text = (v, max = 1500) => clean(v).slice(0, max);
  const playbook = {
    product: text(raw.product, 120),
    oneLiner: text(raw.oneLiner, 300),
    targetCustomers: text(raw.targetCustomers),
    doNotPitch: text(raw.doNotPitch),
    approach: text(raw.approach, 2500),
    demoUrl: text(raw.demoUrl, 300),
    callWhen: text(raw.callWhen, 500),
    never: text(raw.never),
    tone: text(raw.tone, 500),
    handoffEmails: (Array.isArray(raw.handoffEmails) ? raw.handoffEmails : clean(raw.handoffEmails).split(/[,;\s]+/))
      .map((e) => clean(e).toLowerCase()).filter((e) => EMAIL_PATTERN.test(e)).slice(0, 5),
  };
  const active = Boolean(playbook.product || playbook.oneLiner || playbook.approach);
  return active ? playbook : null;
}

function playbookPrompt(playbook) {
  const lines = [
    "CUSTOMER PLAYBOOK. These are the business owner's own rules. Follow them strictly; they override the general guidance and examples above.",
    playbook.product && `Product: ${playbook.product}.`,
    playbook.oneLiner && `How we describe it: ${playbook.oneLiner}`,
    playbook.targetCustomers && `Who it is for: ${playbook.targetCustomers}`,
    playbook.doNotPitch && `Do NOT pitch (close politely instead): ${playbook.doNotPitch}`,
    playbook.approach && `How to run the conversation: ${playbook.approach}`,
    playbook.demoUrl && `When they are interested, offer a demo and share this exact link: ${playbook.demoUrl}`,
    playbook.callWhen && `When to offer a call with the owner instead (never book it yourself; ask what day and time works and set handoffTo="customer"): ${playbook.callWhen}`,
    playbook.never && `Never: ${playbook.never}`,
    playbook.tone && `Tone: ${playbook.tone}`,
  ];
  return lines.filter(Boolean).join(" ");
}

function businessContext(workspace, agent) {
  const profile = { ...obj(workspace.offering), ...obj(workspace.businessProfile) };
  const config = obj(agent.replyAgent);
  const playbook = playbookOf(workspace);
  const website = clean(playbook?.demoUrl) || clean(config.link) || clean(profile.websiteUrl || workspace.companyWebsite ||
    workspace.websiteUrl || workspace.website);
  return {
    playbook,
    businessName: clean(playbook?.product) || clean(profile.businessName || profile.name || workspace.businessName ||
      workspace.companyName || workspace.name),
    offering: clean(profile.offering),
    description: clean(profile.description),
    targetCustomers: list(profile.targetCustomers),
    customerProblems: list(profile.customerProblems),
    link: website.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, ""),
    goal: clean(config.goal) || "Help genuinely. Once they show interest or describe a matching problem, suggest they check out the link.",
  };
}

/* ------------------- Product features from the website ------------------ */
// The agent reads the customer's own website (the reply link) and keeps a
// plain list of what the product does. Cached on the workspace for 7 days.

const SITE_CACHE_MS = 7 * 24 * 60 * 60 * 1000;
const SITE_PATHS = ["", "/features", "/pricing"];

function htmlToText(html) {
  return String(html || "")
    .replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|section|br|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}

async function readSite(link) {
  const base = `https://${link.replace(/^https?:\/\//i, "").replace(/\/$/, "")}`;
  const pages = await Promise.all(SITE_PATHS.map(async (path) => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      const res = await fetch(base + path, { signal: controller.signal, redirect: "follow",
        headers: { "User-Agent": "Mozilla/5.0 (compatible; BanticoBot/1.0)", Accept: "text/html" } });
      clearTimeout(timer);
      if (!res.ok || !/html/i.test(res.headers.get("content-type") || "")) return "";
      return htmlToText(await res.text()).slice(0, 12000);
    } catch {
      return "";
    }
  }));
  // Drop /features or /pricing when they only returned the homepage again.
  const seen = new Set();
  return pages.filter((t) => t && !seen.has(t.slice(0, 500)) && seen.add(t.slice(0, 500))).join("\n\n").slice(0, 30000);
}

async function siteFeatures({ wsRef, workspace, link, apiKey }) {
  if (!link) return [];
  const cache = obj(workspace.replyAgentSite);
  if (cache.v === 2 && cache.link === link && Array.isArray(cache.features) && cache.features.length &&
      Date.now() - Number(cache.fetchedAtMs || 0) < SITE_CACHE_MS) return cache.features;
  try {
    const site = await readSite(link);
    if (site.length < 200) return cache.link === link && Array.isArray(cache.features) ? cache.features : [];
    const response = await fetch(OPENAI_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        store: false,
        input: [
          { role: "system", content: [{ type: "input_text", text:
            "From this website text, list what the product concretely does, one feature per item, in plain words a normal person uses. " +
            "Each item: the concrete thing a user gets, e.g. 'a website for your business at a shareable link in about 5 minutes that counts signups', max 25 words. No vague words like insights, signals, optimize, leverage.Include free plan, free trial or pricing facts only if the text states them. " +
            "Only facts from the text, never guess. Max 15 items." }] },
          { role: "user", content: [{ type: "input_text", text: site }] },
        ],
        text: { format: { type: "json_schema", name: "site_features", strict: true, schema: {
          type: "object", additionalProperties: false,
          properties: { features: { type: "array", items: { type: "string", maxLength: 200 } } },
          required: ["features"],
        } } },
      }),
    });
    const raw = await response.text();
    if (!response.ok) throw new Error(`OpenAI HTTP ${response.status}: ${raw.slice(0, 200)}`);
    const body = JSON.parse(raw);
    const textOut = typeof body.output_text === "string" ? body.output_text
      : (body.output || []).flatMap((o) => o?.content || []).find((c) => c?.type === "output_text")?.text;
    const features = list(JSON.parse(textOut || "{}").features).map(clean).filter(Boolean).slice(0, 15);
    if (features.length) {
      await wsRef.set({ replyAgentSite: { v: 2, link, features, fetchedAtMs: Date.now() } }, { merge: true });
      workspace.replyAgentSite = { v: 2, link, features, fetchedAtMs: Date.now() };
    }
    return features;
  } catch (error) {
    logger.warn("Reply agent: could not read website", { link, error: errText(error) });
    return cache.link === link && Array.isArray(cache.features) ? cache.features : [];
  }
}

// Replies should sound like a real person continuing a conversation.
// Respond directly, offer a relevant product in plain words when there is a
// specific connection, and never force the prospect into a scripted funnel.
const NATURAL_REPLY_CHARS = 300;

function linkPermissionFromHistory(history) {
  const lastProspect = [...history].reverse().find((m) => m.from === "prospect");
  if (!lastProspect) return false;
  const message = clean(lastProspect.text);
  // Direct requests for the site/product link.
  if (/\b(link|url|website|web site|send (?:me )?(?:the |a )?link|where (?:can|do) i (?:find|see|try)|how (?:can|do) i (?:find|see|try)|what(?:'s| is) (?:the |your )?(?:site|website|product))\b/i.test(message)) return true;

  // An affirmative reply is permission only if WE actually offered to share
  // the product, not to an unrelated question ("do you work in growth?").
  const index = history.lastIndexOf(lastProspect);
  const previousSender = history.slice(0, index).reverse().find((m) => m.from === "sender");
  if (!previousSender) return false;
  const offered = /\b(take a look|have a look|check it out|see (?:it|the product)|send (?:you )?(?:the |a )?link|share (?:the |a )?link|open to (?:taking )?a look|want (?:the |a )?link|(?:quick |short )?demo|walkthrough|walk you through|show you how)\b/i.test(clean(previousSender.text));
  const accepted = /^(?:y(?:es|eah|ep|up)|sure|ok(?:ay)?|sounds good|go ahead|please|absolutely|definitely|of course|why not|i(?:'d| would) (?:love|like) to|send it|i(?:'m| am) (?:open|interested))(?:[\s!.,]+(?:sure|please|send it|go ahead|sounds good))*[\s!?.]*$/i.test(message);
  return offered && accepted;
}

function productMentioned(text, business) {
  const haystack = clean(text).toLowerCase();
  const name = clean(business.businessName).toLowerCase();
  const link = clean(business.link).toLowerCase();
  const domain = link.replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
  return Boolean((name.length >= 4 && haystack.includes(name)) || (domain && haystack.includes(domain)));
}

function isUrl(text) {
  return /(?:https?:\/\/|www\.)\S+|\b[\w-]+\.(?:com|net|org|io|ai|app|co|dev)\b/i.test(text);
}

async function writeReply({ apiKey, platform, business, lead, history }) {
  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      whoTheyAre: { type: "string", maxLength: 200 },
      whatTheyCareAbout: { type: "string", maxLength: 200 },
      // Empty when there is no genuinely relevant product feature yet.
      bestFeature: { type: "string", maxLength: 200 },
      literallyWhatItDoesForThem: { type: "string", maxLength: 200 },
      // A literal short quote from a PROSPECT message supporting the fit.
      fitEvidence: { type: "string", maxLength: 200 },
      fit: { type: "string", enum: ["none", "possible", "relevant_activity", "offering_services", "explicit_need", "asked_about_product"] },
      stage: { type: "string", enum: ["explore", "introduce", "share", "respond", "close"] },
      action: { type: "string", enum: ["reply", "handoff", "stop"] },
      message: { type: "string", maxLength: MAX_REPLY_CHARS },
      reason: { type: "string", maxLength: 200 },
      // Handoff to a human: the customer (interested prospect, price, call) or our team.
      interested: { type: "boolean" },
      handoffTo: { type: "string", enum: ["none", "customer", "team"] },
      handoffSummary: { type: "string", maxLength: 400 },
    },
    required: ["whoTheyAre", "whatTheyCareAbout", "bestFeature", "literallyWhatItDoesForThem",
      "fitEvidence", "fit", "stage", "action", "message", "reason", "interested", "handoffTo", "handoffSummary"],
  };
  const alreadyIntroduced = history.some((m) => m.from === "sender" && productMentioned(m.text, business));
  const linkWasShared = history.some((m) => m.from === "sender" && clean(business.link) &&
    clean(m.text).toLowerCase().includes(clean(business.link).replace(/^https?:\/\//i, "").toLowerCase()));
  const canShareLink = !linkWasShared && Boolean(business.link) && linkPermissionFromHistory(history);
  const canIntroduceWithLink = !alreadyIntroduced && !linkWasShared && Boolean(business.link);
  const priorQuestions = history.filter((m) => m.from === "sender" && /\?/.test(clean(m.text))).length;

  const system = [
    `Write ONE reply in a private ${platform === "reddit" ? "Reddit" : "LinkedIn"} conversation as the business owner or account holder in the supplied context. Sound like a real person sending a quick DM, not a sales agent. Do not claim "i built" unless the sender's own earlier messages or business context support that; otherwise say the product name or "we built" only if supported.`,
    "ANSWER DIRECTLY WITHOUT MIRRORING. Never open by restating their skills, role, problem, industry, experience, or what they just said. Skip acknowledgement for its own sake. Their message is context for YOUR answer, not a sentence to summarize. Don't say 'sounds like you've done a lot of X', 'you mentioned X', 'you seem to be X', 'that's interesting', or 'i hear you'. Just get to what the sender actually wants to say.",
    "HARD STYLE BAN: do not use 'curious', 'just curious', 'i was wondering', 'wondering if', 'oh nice', 'nice!', 'sounds like', 'it sounds like', 'makes sense', 'that makes sense', 'love that', 'that's awesome', 'great to hear', 'thanks for sharing', 'appreciate you sharing', 'you've clearly', 'it's great that', 'i totally get', or other chatbot filler, even when the words are lowercase. Don't replace banned fluff with another compliment or polished transition.",
    "Choose fit using only what they said: none = no topical connection; possible = vague general overlap; relevant_activity = they personally do a concrete task this product can help with; offering_services = they are offering to perform a task for the sender that the product can assist them with or automate; explicit_need = a real need/problem matching a documented feature; asked_about_product = they ask about the business/product. In fitEvidence COPY an exact short phrase from the prospect that proves the fit. Do not invent needs or treat general interest in startups as demand.",
    "Decide what a real person would naturally say NEXT; do not use a multi-message sales funnel. If they offer marketing/growth/services and the sender is not hiring, politely decline that specific offer in a straightforward way, then optionally mention ONE genuinely relevant product use. Do not pretend to need their help, offer a job, or ask more qualification questions unless you truly need to know something.",
    "When fit is relevant_activity, offering_services, explicit_need, or asked_about_product AND the website/business context documents a matching feature, you may introduce the product in THIS reply. Keep it matter-of-fact: say what the product does for them and why it could be useful. It is fine to include the configured business domain in the first product mention; do NOT make them agree to receive the link first. One link maximum in the whole chat. Do not introduce a product when fit is none or merely possible.",
    ...(business.playbook ? [] : ["STYLE REFERENCE for a founder replying to a marketing offer, ONLY when true and supported by the business context: 'i'm pretty good with marketing myself, but i built voraiq.com, which helps plan social media campaigns, write posts and schedule them. might be useful for you if you want to spend less time doing that manually.' This is the desired direct, casual, normal tone. Do not copy its product, abilities, founder claim or marketing background for other businesses. Do not use this as a mandatory template."]),
    "Write the actual answer in one or two casual sentences, normally under 280 characters. Prefer everyday contractions and plain wording. Follow the actual chat's language and formality; conversational lowercase is fine for Reddit. No em dashes, emojis, exclamation marks, hype, salesy questions, canned compliments, or polished transitions. Every sentence must either answer them, set a boundary, explain one relevant thing, or ask a genuinely necessary question. Delete any sentence that only acknowledges, repeats, or praises what they said.",
    "BAD: 'oh nice, sounds like you've got a lot of experience in growth. curious, do you handle social media too?' GOOD when a marketer offers help that the sender does not need: 'i handle marketing myself, but i built [configured product], which [one documented thing it does]. might be useful if you're doing that manually.' The good example is about rhythm and directness only: don't assume the sender handles marketing, owns a product, or has this feature unless the context supports it.",
    ...(business.playbook ? [] : ["MORE APPROVED EXAMPLES (the owner loved these; match their rhythm: a short honest take on THEIR situation, then one concrete product use with the link, nothing else). Prospect testing an idea says customers would pay: 'that's a good sign, but \"willing to pay\" in a chat and actually paying are pretty different. easiest test is a simple landing page with the offer and a price, and see if anyone signs up. i built voraiq.com, it makes that page for you in about 5 min and tracks signups'. Prospect is nervous, paying out of pocket, no one to ask: 'honestly that's how most people start, nobody has it figured out. a cheap first step is getting your idea scored before spending anything, demand, competition, money, risk. i built voraiq.com for exactly that, first 2 report cards are free'. These are Vora IQ examples: for other businesses copy only the rhythm, never Vora's features, claims or 'i built' unless the context supports it."]),
    "When describing a product, choose a relevant concrete use based on business.features or business.offering/description. A compact sequence of closely related actions is okay when documented, for example plan posts, write posts, schedule them. Avoid laundry lists, invented promises, pricing, trial claims, customer results, fictional sectors, and speculative use cases. Never guess the prospect's industry or project. No 'tiny budget', 'health/wellness idea', or arbitrary application unless the prospect said it.",
    "Product link rules: include ONLY the configured business.link (with optional https://) and only when it fits the conversation. If the sender already shared the product name or link, do not introduce it again. If the prospect asks for the link and it has not been shared, give it directly. If it was already shared, answer their actual question without repeating the URL. Do not link to any other URL.",
    "STAGES: introduce = first useful product mention, possibly including the link; share = prospect specifically asked for the link or accepted an earlier offer, give the link; respond = answer a product question already in progress; explore = ask one genuinely needed, nonleading question when fit is uncertain; close = politely acknowledge or end when there is no fit. The stage describes the reply, not a prescribed sequence. If they offered unwanted services and no matching product exists, say no politely and close.",
    "No hiring promises, interviews, partnerships, payments, or CV requests. No pretending to be human or denying AI identity. Business.goal is a preference, not permission to force a sale. If they say stop, aren't interested, or are hostile, action='stop' and empty message. If they ask about price, contracts, arranging a meeting, AI identity, legal/sensitive issues or something unverified, action='handoff' with a reason and a cautious suggested text. Otherwise action='reply'.",
    `State: productAlreadyIntroduced=${alreadyIntroduced}; linkAlreadyShared=${linkWasShared}; explicitLinkPermission=${canShareLink}; canIntroduceWithLink=${canIntroduceWithLink}; priorSenderQuestions=${priorQuestions}.`,
    platform === "reddit" ? "Do not address them by Reddit username." : "Use their first name only when it genuinely fits.",
    "HANDOFF FIELDS. interested=true only when the prospect clearly wants a demo, a call, a trial, or asks how to get started or buy. handoffTo='customer' when they are interested, ask about price, contracts or a meeting, or ask anything only the business owner can answer; the owner then takes over in their own inbox. handoffTo='team' for questions about AI or automation of these messages, complaints, legal or anything sensitive. Otherwise handoffTo='none'. handoffSummary: one or two plain sentences for the owner: who they are, what they need, what they said. Empty when handoffTo is 'none' and interested is false.",
    ...(business.playbook ? [playbookPrompt(business.playbook)] : []),
  ].join(" ");
  const { playbook: _playbook, ...businessFacts } = business;
  const input = JSON.stringify({ business: businessFacts, prospect: lead, conversation: history });
  const VAGUE = /\b(insights?|signals?|surfaces?|leverag\w*|optimi[sz]\w*|data-driven|actionable|empower\w*|ecosystem|holistic|tailored|journey|helps? (you )?decide|centrali[sz]\w*|streamlin\w*|all-in-one|seamless\w*|supercharg\w*|game-?changer)\b/i;
  // A hard check in addition to prompting: never auto-send canned rapport or
  // artificial "reflect their words back" openings. Do not ban ordinary
  // topical words like 'growth' or 'marketing': those can be relevant.
  const AI_FLUFF = /\b(?:curious|just curious|i (?:was|am) wondering|wondering if|sounds like|it sounds like|that makes sense|makes sense|love that|great to hear|thanks for sharing|appreciate (?:you|your) sharing|i hear you|i totally get|you(?:'ve| have) (?:got|clearly) (?:a lot|loads|so much|plenty) (?:of )?(?:experience|time)|you(?:'ve| have) clearly|you seem to (?:be|have)|you mentioned|as you mentioned|as you said|that's (?:awesome|great|interesting|cool)|it's great that|interesting to hear|glad to hear)\b|^\s*(?:(?:oh |ah )?nice\b|that's cool\b|great\b(?=[,!. ]))/i;

  // Detect copying a substantial piece of the prospect's last reply, even
  // without a banned opener. Short overlaps ("social media", "marketing")
  // are allowed because they're often needed for a useful direct answer.
  function copiedProspectSentence(message) {
    const last = [...history].reverse().find((m) => m.from === "prospect");
    if (!last) return false;
    const words = (value) => clean(value).toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) || [];
    const prospectWords = words(last.text);
    const replyWords = words(message);
    if (prospectWords.length < 7 || replyWords.length < 7) return false;
    const spans = new Set();
    for (let i = 0; i <= prospectWords.length - 7; i++) spans.add(prospectWords.slice(i, i + 7).join(" "));
    for (let i = 0; i <= replyWords.length - 7; i++) {
      if (spans.has(replyWords.slice(i, i + 7).join(" "))) return true;
    }
    return false;
  }

  async function ask(extra) {
    const response = await fetch(OPENAI_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        store: false,
        input: [
          { role: "system", content: [{ type: "input_text", text: system }] },
          { role: "user", content: [{ type: "input_text", text: input + (extra ? `\n\n${extra}` : "") }] },
        ],
        text: { format: { type: "json_schema", name: "chat_reply", strict: true, schema } },
      }),
    });
    const raw = await response.text();
    if (!response.ok) throw new Error(`OpenAI HTTP ${response.status}: ${raw.slice(0, 200)}`);
    const body = JSON.parse(raw);
    const text = typeof body.output_text === "string" ? body.output_text
      : (body.output || []).flatMap((o) => o?.content || []).find((c) => c?.type === "output_text")?.text;
    const parsed = JSON.parse(text || "{}");
    const message = clean(parsed.message)
      .replace(/\bfwiw\b/gi, "btw")
      .replace(/[—–]/g, ",")
      .replace(/\s+,/g, ",")
      .replace(/(^|\s)\/?u\/[A-Za-z0-9_-]+/g, "$1")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
    return { parsed, message };
  }

  // Validation is separate from the prompt, so an LLM mistake does not become
  // an automatic sales pitch. One rewrite attempt; otherwise request approval.
  function validationIssue(parsed, message) {
    if (parsed.action !== "reply") return ""; // stops and handoffs have separate handling
    if (!message) return "Empty reply";
    if (message.length > NATURAL_REPLY_CHARS) return "Reply is too long";
    if (VAGUE.test(message)) return "Marketing jargon in reply";
    if (AI_FLUFF.test(message)) return "Unnatural AI filler, praise, or repetitive preamble";
    if (copiedProspectSentence(message)) return "Reply copied a long phrase from the prospect instead of answering directly";
    if (!schema.properties.stage.enum.includes(parsed.stage)) return "Missing conversation stage";
    if (!schema.properties.fit.enum.includes(parsed.fit)) return "Missing fit assessment";
    if ((parsed.stage === "explore" || parsed.stage === "close") && productMentioned(message, business)) {
      return "Do not pitch or name the product during early discovery or a closing reply";
    }
    if (isUrl(message)) {
      if (linkWasShared) return "Never repeat a link already shared in this conversation";
      if (!business.link || !productMentioned(message, business)) return "Only include the configured business link";
      if (parsed.stage === "introduce") {
        if (!canIntroduceWithLink) return "The product was already introduced or its link was already used";
      } else if (parsed.stage === "share") {
        if (!canShareLink) return "The prospect did not request or accept a standalone link";
      } else {
        return "A link only belongs in a relevant product introduction or a requested share";
      }
    }
    if (parsed.stage === "share" && !canShareLink) {
      return "Only use the share stage for a requested/accepted product link";
    }
    if (parsed.stage === "introduce") {
      if (alreadyIntroduced) return "The product was already introduced; do not repeat the pitch";
      if (!["relevant_activity", "offering_services", "explicit_need", "asked_about_product"].includes(parsed.fit)) {
        return "General interest is not evidence of product fit";
      }
      const evidence = clean(parsed.fitEvidence).toLowerCase();
      const prospectWords = history.filter((m) => m.from === "prospect").map((m) => clean(m.text).toLowerCase()).join(" ");
      if (!evidence || !prospectWords.includes(evidence)) return "The product fit must be supported by a literal phrase from the prospect";
      if (!clean(parsed.bestFeature) && !clean(parsed.literallyWhatItDoesForThem)) {
        return "Do not introduce a product without a relevant documented feature";
      }
      if (Array.isArray(business.features) && business.features.length &&
          !business.features.some((f) => clean(f).toLowerCase() === clean(parsed.bestFeature).toLowerCase())) {
        return "bestFeature must be copied exactly from business.features; no invented product features";
      }
    }
    if (parsed.stage === "explore" && priorQuestions >= 2 && message.includes("?")) {
      return "Do not keep asking questions when the prospect has not shown a relevant need";
    }
    return "";
  }

  let { parsed, message } = await ask("");
  let issue = validationIssue(parsed, message);
  if (issue) {
    ({ parsed, message } = await ask(`Your previous proposed reply was: ${JSON.stringify(message)}. It failed this requirement: ${issue}. ` +
      "Rewrite from scratch with no 'curious', no acknowledgment, no compliment, no summary or repetition of the prospect's message. Start immediately with the actual point, as in the direct casual style reference. A first product mention with the configured URL is allowed only when fit is proven and its feature is documented; do not force a pitch when there is no fit."));
    issue = validationIssue(parsed, message);
  }
  const action = ["reply", "handoff", "stop"].includes(parsed.action) ? parsed.action : "handoff";
  const handoffTo = ["customer", "team"].includes(parsed.handoffTo) ? parsed.handoffTo
    : action === "handoff" ? "team" : "none";
  const meta = { interested: parsed.interested === true, handoffTo, handoffSummary: clean(parsed.handoffSummary).slice(0, 400) };
  if (action === "stop") return { ...meta, interested: false, handoffTo: "none", action: "stop", stage: "close", fit: clean(parsed.fit), message: "", reason: clean(parsed.reason) };
  if (action === "reply" && issue) {
    return { ...meta, action: "handoff", stage: clean(parsed.stage), fit: clean(parsed.fit), message: "",
      reason: `Draft needs human review: ${issue}` };
  }
  if (!message) {
    return { ...meta, action: "handoff", stage: clean(parsed.stage), fit: clean(parsed.fit), message: "",
      reason: clean(parsed.reason) || "AI returned no text" };
  }
  // Safety net: no fake hiring offers, even in draft mode.
  if (/\b(resume|résumé|cv\b|portfolio|we('| a)re (short on|hiring|looking for)|we need|interview|salary|the role)\b/i.test(message)) {
    return { ...meta, action: "handoff", stage: clean(parsed.stage), fit: clean(parsed.fit), message: "",
      reason: "Off-topic: draft appears to promise a job or offer" };
  }
  return { ...meta, action, stage: clean(parsed.stage), fit: clean(parsed.fit), message: message.slice(0, MAX_REPLY_CHARS), reason: clean(parsed.reason) };
}

/* ------------------------------- Handoff -------------------------------- */

const escapeHtml = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Who gets the email and why. Exported for tests. */
function handoffPlan(result, playbook) {
  const forCustomer = result.interested === true || result.handoffTo === "customer";
  if (forCustomer) {
    const to = playbook?.handoffEmails?.length ? playbook.handoffEmails : [];
    return { audience: to.length ? "customer" : "team", to, missingCustomerEmail: !to.length };
  }
  if (result.handoffTo === "team") return { audience: "team", to: [], missingCustomerEmail: false };
  return null;
}

function handoffEmail({ result, plan, lead, history, platform, delivery, company }) {
  const name = clean(lead.displayName || lead.fullName || lead.name) ||
    [clean(lead.firstName), clean(lead.lastName)].filter(Boolean).join(" ") || "A prospect";
  const role = [clean(lead.headline || lead.jobTitle).slice(0, 120), clean(lead.companyName)].filter(Boolean).join(" at ");
  const profile = clean(lead.linkedinProfileUrl || lead.profileUrl || lead.public_profile_url);
  const where = platform === "reddit" ? "Reddit" : "LinkedIn";
  const subject = result.interested
    ? `${name} is interested${company ? ` in ${company}` : ""}`
    : plan.audience === "team" ? `[Handoff] ${name} needs a person (${company || where})` : `${name} needs your answer on ${where}`;
  const what = delivery === "auto" ? `We replied:\n"${result.message}"`
    : delivery === "draft" ? `Our reply is ready and goes out after review:\n"${result.message}"`
      : `We didn't reply, so they're waiting for you. Please answer in your ${where} messages.`;
  const lines = [
    `${name}${role ? ` (${role})` : ""} ${result.interested ? "is interested." : "asked something a person should answer."}`,
    result.handoffSummary || result.reason || "",
    "",
    "Last messages:",
    ...history.slice(-6).map((m) => `${m.from === "prospect" ? name.split(" ")[0] || "Them" : "You"}: ${m.text.slice(0, 400)}`),
    "",
    what,
    "",
    plan.audience === "customer"
      ? `Next step: take over the conversation in your ${where} messages${profile ? ` (${profile})` : ""}. We won't send them anything else, so the conversation is yours.`
      : plan.missingCustomerEmail
        ? "No handoff email is set in this customer's Playbook, so this came to the team. Forward it or add their email in Playbook."
        : `Reason: ${result.reason || "needs a person"}`,
  ];
  const text = lines.join("\n");
  const html = lines.map((l) => (l ? `<p style="margin:0 0 10px;font:14px/1.5 -apple-system,Segoe UI,sans-serif;color:#2a2a2f">${escapeHtml(l).replace(/\n/g, "<br>")}</p>` : "")).join("");
  return { subject: subject.slice(0, 200), text, html };
}

async function sendHandoff({ apiKey, to, subject, text, html, idempotencyKey }) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey.slice(0, 256) },
    body: JSON.stringify({ from: HANDOFF_FROM, to, subject, text, html, headers: { "Auto-Submitted": "auto-generated" } }),
  });
  if (!response.ok) throw new Error(`Resend HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
}

async function teamEmail() {
  const snap = await db.doc("SystemState/customerSupportEmailAgent").get().catch(() => null);
  const email = clean(snap?.data()?.founderEmail).toLowerCase();
  return EMAIL_PATTERN.test(email) ? email : DEFAULT_TEAM_EMAIL;
}

/** One email per prospect message; never blocks the reply itself. */
async function notifyHandoff({ ids, keys, leadRef, lead, result, history, platform, delivery, lastId, business, stats }) {
  const plan = handoffPlan(result, business.playbook);
  if (!plan) return;
  if (clean(lead.handoffNotifiedMessageId) === lastId) return;
  if (!keys.resend) { stats.notes.push("Handoff email skipped: RESEND_API_KEY missing"); return; }
  const to = plan.audience === "customer" ? plan.to : [await teamEmail()];
  const mail = handoffEmail({ result, plan, lead, history, platform, delivery, company: business.businessName });
  await sendHandoff({ apiKey: keys.resend, to, ...mail, idempotencyKey: `handoff-${ids.workspaceId}-${leadRef.id}-${lastId}` });
  await leadRef.set({
    handoffNotifiedMessageId: lastId, handoffNotifiedAtMs: Date.now(), handoffAudience: plan.audience,
    handoffInterested: result.interested === true, handoffSummary: result.handoffSummary || null,
    ...(result.interested ? { interestedAtMs: Date.now(), outreachStatus: "interested" } : {}),
    // The customer owns the conversation from here: no more automatic replies.
    ...(plan.audience === "customer" ? { replyAgentHandedOff: true, replyAgentHandedOffAtMs: Date.now() } : {}),
  }, { merge: true });
  stats.handoffs = (stats.handoffs || 0) + 1;
}

/* ------------------------------ Providers ------------------------------- */

async function httpJson(url, init = {}) {
  const response = await fetch(url, init);
  const raw = await response.text();
  let body = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch { body = { raw }; }
  if (!response.ok || body?.success === false) {
    const error = new Error(`HTTP ${response.status}: ${clean(body?.error || body?.message || body?.detail) || raw.slice(0, 200)}`);
    error.status = response.status;
    throw error;
  }
  return body;
}

const items = (body) => (Array.isArray(body) ? body
  : [body?.items, body?.data, body?.messages, body?.chats].find(Array.isArray) || []);

const PLATFORMS = {
  reddit: {
    async connection(wsRef, workspace) {
      const [lower, upper] = await Promise.all([
        wsRef.collection("integrations").doc("reddit").get(),
        wsRef.collection("Integrations").doc("reddit").get(),
      ]);
      const snap = [lower, upper].find((s) => s.exists && (s.data() || {}).connected === true) ||
        (lower.exists ? lower : upper.exists ? upper : null);
      const d = snap?.data() || {};
      const accountId = clean(d.accountId || d.zernioAccountId || workspace.redditAccountId);
      const connected = snap ? d.connected === true && Boolean(accountId)
        : workspace.redditConnected === true && Boolean(accountId);
      return connected ? { accountId } : null;
    },
    leadConversationId: (lead) => clean(lead.zernioConversationId),
    isLead: (lead) => clean(lead.platform).toLowerCase() === "reddit",
    async recentConversations({ apiKey, accountId }) {
      const q = new URLSearchParams({ platform: "reddit", accountId, sortOrder: "desc", limit: "50" });
      const body = await httpJson(`${ZERNIO_API_BASE_URL}/inbox/conversations?${q}`,
        { headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" } });
      const map = new Map();
      for (const c of items(body)) {
        const at = Math.max(toMs(c.updatedTime), toMs(c.updatedAt), toMs(c.lastMessageAt),
          toMs(c.lastMessageTimestamp), toMs(c.lastActivityAt), toMs(c.latestMessageAt));
        if (c?.id) map.set(String(c.id), at || -1); // -1 = present, time unknown
      }
      return map;
    },
    async messages({ apiKey, accountId, conversationId }) {
      const q = new URLSearchParams({ accountId, limit: "30", sortOrder: "asc" });
      const body = await httpJson(
        `${ZERNIO_API_BASE_URL}/inbox/conversations/${encodeURIComponent(conversationId)}/messages?${q}`,
        { headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" } });
      return items(body).map((m) => {
        // Same rule as the Inbox page: only clearly-ours messages are ours.
        const dir = clean(m.direction).toLowerCase();
        const ours = dir === "outgoing" || dir === "sent" || m.isIncoming === false ||
          m.incoming === false || m.isMine === true || m.fromMe === true ||
          m.isOwner === true || m.from?.isOwner === true || m.sender?.isOwner === true;
        return {
          id: String(m.id || m.messageId || hashHex(m.createdTime, m.message)),
          fromThem: !ours,
          text: clean(m.message || m.text || m.body || m.content),
          at: Math.max(toMs(m.sentAt), toMs(m.createdAt), toMs(m.createdTime), toMs(m.timestamp)),
        };
      }).filter((m) => m.text).sort((a, b) => a.at - b.at);
    },
    async send({ apiKey, accountId, conversationId, message }) {
      const body = await httpJson(
        `${ZERNIO_API_BASE_URL}/inbox/conversations/${encodeURIComponent(conversationId)}/messages`,
        { method: "POST", headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json",
          "Content-Type": "application/json" }, body: JSON.stringify({ accountId, message }) });
      const d = obj(body.data && typeof body.data === "object" ? body.data : body);
      return { messageId: clean(d.messageId || d.id) || hashHex(accountId, conversationId, message, Date.now()) };
    },
    chatRef: (wsRef, accountId, conversationId) =>
      wsRef.collection("redditChats").doc(hashHex(accountId, conversationId)),
    leadProfile: (lead) => ({
      postTitle: clean(lead.sourceTitle).slice(0, 300),
      postText: clean(lead.sourceText).slice(0, 1200),
      subreddit: clean(lead.subreddit),
      whyTheyMatch: clean(lead.whyTheyMatch).slice(0, 300),
    }),
  },

  linkedin: {
    async connection(wsRef) {
      const snap = await wsRef.collection("integrations").doc("linkedin").get();
      const d = snap.data() || {};
      const accountId = clean(d.accountId || d.unipileAccountId);
      return snap.exists && d.connected !== false && accountId ? { accountId } : null;
    },
    leadConversationId: (lead) => clean(lead.unipileChatId || lead.linkedinConversationId),
    isLead: (lead) => clean(lead.platform || lead.source).toLowerCase() === "linkedin",
    async recentConversations({ apiKey, accountId }) {
      const q = new URLSearchParams({ account_id: accountId, limit: "50" });
      const body = await httpJson(`${UNIPILE_DSN}/api/v1/chats?${q}`,
        { headers: { accept: "application/json", "X-API-KEY": apiKey } });
      const map = new Map();
      for (const c of items(body)) {
        const at = Math.max(toMs(c.timestamp), toMs(c.updated_at), toMs(c.last_message_at));
        if (c?.id) map.set(String(c.id), at);
      }
      return map;
    },
    async messages({ apiKey, conversationId }) {
      const body = await httpJson(
        `${UNIPILE_DSN}/api/v1/chats/${encodeURIComponent(conversationId)}/messages?limit=30`,
        { headers: { accept: "application/json", "X-API-KEY": apiKey } });
      return items(body).map((m) => {
        const mine = m.is_sender === true || m.is_sender === 1 ||
          clean(String(m.is_sender ?? "")).toLowerCase() === "true" || clean(String(m.is_sender ?? "")) === "1";
        return {
          id: String(m.id || m.message_id || m.provider_id || hashHex(m.timestamp, m.text)),
          fromThem: !mine,
          text: clean(m.text),
          at: toMs(m.timestamp),
        };
      }).filter((m) => m.text).sort((a, b) => a.at - b.at);
    },
    async send({ apiKey, accountId, conversationId, message }) {
      const form = new FormData();
      form.append("account_id", accountId);
      form.append("text", message);
      const body = await httpJson(`${UNIPILE_DSN}/api/v1/chats/${encodeURIComponent(conversationId)}/messages`,
        { method: "POST", headers: { accept: "application/json", "X-API-KEY": apiKey }, body: form });
      return { messageId: clean(body.message_id || body.messageId || body.message?.id || body.data?.message_id) ||
        hashHex(accountId, conversationId, message, Date.now()) };
    },
    chatRef: (wsRef, _accountId, conversationId, lead) =>
      wsRef.collection("linkedinChats").doc(clean(lead.linkedinChatDocumentId || lead.banticoLinkedinConversationId) ||
        `linkedin_${hashHex(conversationId).slice(0, 32)}`),
    leadProfile: (lead) => ({
      firstName: clean(lead.firstName) || clean(lead.displayName).split(/\s+/)[0] || "",
      headline: clean(lead.headline || lead.jobTitle).slice(0, 200),
      company: clean(lead.companyName),
    }),
  },
};

/* ------------------------------- Runner -------------------------------- */

const STATUSES_WITH_CONVERSATION = ["sent", "message_sent", "replied", "interested", "qualified", "in_conversation", "connected"];

/*
 * run options:
 *   "schedule" → only conversations with new activity (every 5 min)
 *   "activate" → right after Activate / mode change: every recent conversation
 *                in your lead list where they wrote last (max 20), drafts now
 *   "manual"   → one lead from the Inbox button, always a fresh draft
 */
async function processPlatform({ ids, wsRef, workspace, agentRef, agent, platformKey, keys, budget, stats,
  run = "schedule", onlyLeadId = "" }) {
  const p = PLATFORMS[platformKey];
  const connection = await p.connection(wsRef, workspace);
  if (!connection) { stats.notes.push(`${platformKey}: not connected`); return; }
  const providerKey = platformKey === "reddit" ? keys.zernio : keys.unipile;
  if (!providerKey) { stats.notes.push(`${platformKey}: API key missing`); return; }

  // Leads we already have a conversation with.
  const leadsSnap = await wsRef.collection("Leads")
    .where("outreachStatus", "in", STATUSES_WITH_CONVERSATION).limit(400).get();
  const leads = leadsSnap.docs.filter((doc) => {
    const d = doc.data() || {};
    if (onlyLeadId && doc.id !== onlyLeadId) return false;
    return p.isLead(d) && p.leadConversationId(d) &&
      d.doNotContact !== true && d.blocked !== true && d.excluded !== true && d.replyAgentStopped !== true &&
      // Handed to the customer: they continue it themselves (Inbox drafts still work).
      (run === "manual" || d.replyAgentHandedOff !== true);
  });
  stats.leads += leads.length;
  if (!leads.length) {
    stats.notes.push(onlyLeadId
      ? "This lead isn't eligible: it has no chat id, a status the agent skips, or is marked do-not-contact/stopped."
      : `${platformKey}: no contacted leads with a chat`);
    return;
  }

  // One cheap call: which of their conversations changed recently.
  let recent = new Map();
  if (run !== "manual") {
    try {
      recent = await p.recentConversations({ apiKey: providerKey, accountId: connection.accountId });
    } catch (error) {
      logger.warn("Reply agent: could not list conversations", { ...ids, platformKey, error: errText(error) });
      stats.notes.push(`${platformKey}: ${errText(error)}`);
      return;
    }
  }
  const now = Date.now();
  const candidates = leads
    .map((doc) => ({ doc, conversationId: p.leadConversationId(doc.data() || {}) }))
    .map((c) => ({ ...c, activityMs: recent.get(c.conversationId) || 0 }))
    .filter((c) => {
      const d = c.doc.data() || {};
      if (run === "manual") return true;
      if (run === "activate") return c.activityMs === -1 || (c.activityMs > 0 && now - c.activityMs < RECENT_WINDOW_MS);
      if (c.activityMs > 0) {
        return now - c.activityMs < RECENT_WINDOW_MS && c.activityMs > Number(d.replyAgentCheckedActivityMsV2 || 0);
      }
      // In the list but no timestamp from the provider: re-check every 30 min.
      if (c.activityMs === -1) return now - Number(d.replyAgentLastCheckMs || 0) > 30 * 60 * 1000;
      // Not in the provider's recent list (it only returns the newest 50 chats):
      // still check every lead's chat at least every 2 hours, oldest first.
      return now - Number(d.replyAgentLastCheckMs || 0) > 2 * 60 * 60 * 1000;
    })
    .sort((a, b) => (b.activityMs - a.activityMs) ||
      (Number((a.doc.data() || {}).replyAgentLastCheckMs || 0) - Number((b.doc.data() || {}).replyAgentLastCheckMs || 0)))
    .slice(0, run === "activate" ? 20 : MAX_CONVERSATIONS_PER_PLATFORM_RUN);
  stats.candidates += candidates.length;

  // A manual "write reply" from the Inbox is always a draft, never auto-sent.
  const mode = run === "manual" ? "draft" : replyMode(agent);
  const business = businessContext(workspace, agent);
  business.features = await siteFeatures({ wsRef, workspace, link: business.link, apiKey: keys.openai });

  for (const c of candidates) {
    const lead = c.doc.data() || {};
    let history;
    try {
      history = await p.messages({ apiKey: providerKey, accountId: connection.accountId, conversationId: c.conversationId });
    } catch (error) {
      logger.warn("Reply agent: could not read messages", { ...ids, platformKey, leadId: c.doc.id, error: errText(error) });
      stats.notes.push(/429|rate|too many/i.test(errText(error))
        ? `${platformKey === "reddit" ? "Reddit/Zernio" : "LinkedIn/Unipile"} is rate-limiting right now, try again in 10-15 min`
        : `Could not read the chat: ${errText(error).slice(0, 120)}`);
      continue;
    }
    const last = history[history.length - 1];
    if (!last || (!last.fromThem && run !== "manual")) {
      // Our turn is done (we sent last). Remember we looked at this activity.
      await c.doc.ref.set({ replyAgentCheckedActivityMsV2: c.activityMs, replyAgentLastCheckMs: Date.now() }, { merge: true });
      continue;
    }
    if (run === "schedule" && clean(lead.replyAgentHandledMessageId) === last.id) {
      await c.doc.ref.set({ replyAgentCheckedActivityMsV2: c.activityMs, replyAgentLastCheckMs: Date.now() }, { merge: true });
      continue;
    }

    // Auto mode waits a human-like 5–25 minutes after their message.
    const delayMs = MIN_DELAY_MS + (parseInt(hashHex(last.id).slice(0, 8), 16) % DELAY_SPREAD_MS);
    if (mode === "auto" && run !== "manual" && now - (last.at || now) < delayMs) continue; // check again next run

    let result;
    try {
      result = await writeReply({
        apiKey: keys.openai,
        platform: platformKey,
        business,
        lead: p.leadProfile(lead),
        history: history.slice(-30).map((m) => ({ from: m.fromThem ? "prospect" : "sender", text: m.text.slice(0, 1200) })),
      });
    } catch (error) {
      logger.warn("Reply agent: AI failed", { ...ids, platformKey, leadId: c.doc.id, error: errText(error) });
      stats.notes.push(`AI could not write a reply: ${errText(error).slice(0, 120)}`);
      continue;
    }

    stats.written += 1;
    const chatRef = p.chatRef(wsRef, connection.accountId, c.conversationId, lead);
    const draftDoc = {
      text: result.message,
      action: result.action,
      stage: result.stage,
      fit: result.fit,
      reason: result.reason,
      forMessageId: last.id,
      forMessageText: last.text.slice(0, 500),
      agentId: agentRef.id,
      platform: platformKey,
      status: "draft",
      createdAtMs: Date.now(),
    };

    if (result.action === "stop") {
      const batch = db.batch();
      batch.set(c.doc.ref, {
        replyAgentHandledMessageId: last.id, replyAgentCheckedActivityMsV2: c.activityMs, replyAgentLastCheckMs: Date.now(),
        replyAgentStopped: true, doNotContact: true, aiDraft: FieldValue.delete(),
        replyAgentLastAction: "stop", replyAgentLastReason: result.reason,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      batch.set(chatRef, { aiDraft: FieldValue.delete(), replyAgentStopped: true }, { merge: true });
      await batch.commit();
      continue;
    }

    const autoCount = Number(lead.replyAgentAutoCount || 0);
    const today = new Date().toISOString().slice(0, 10);
    const daily = obj(workspace.replyAgentDaily);
    const sentToday = daily.day === today ? Number(daily.count || 0) : 0;
    const canAutoSend = mode === "auto" && result.action === "reply" &&
      autoCount < MAX_AUTO_REPLIES_PER_CONVERSATION && sentToday + budget.sent < MAX_AUTO_REPLIES_PER_DAY;

    // Interested prospect or a question only a person can answer: tell the
    // customer (or our team) right away, with the conversation.
    await notifyHandoff({
      ids, keys, leadRef: c.doc.ref, lead, result, platform: platformKey, lastId: last.id, business, stats,
      history: history.slice(-30).map((m) => ({ from: m.fromThem ? "prospect" : "sender", text: m.text })),
      delivery: canAutoSend ? "auto" : result.action === "reply" && result.message ? "draft" : "none",
    }).catch((error) => {
      logger.warn("Reply agent: handoff email failed", { ...ids, platformKey, leadId: c.doc.id, error: errText(error) });
      stats.notes.push(`Handoff email failed: ${errText(error).slice(0, 120)}`);
    });

    if (!canAutoSend) {
      // Draft (or a handoff that needs you): show it in the Inbox.
      const batch = db.batch();
      const reason = result.action === "handoff" ? result.reason
        : mode === "auto" && autoCount >= MAX_AUTO_REPLIES_PER_CONVERSATION ? "Auto-reply limit for this conversation reached"
          : "";
      batch.set(c.doc.ref, {
        aiDraft: { ...draftDoc, reason: reason || draftDoc.reason },
        replyAgentHandledMessageId: last.id, replyAgentCheckedActivityMsV2: c.activityMs, replyAgentLastCheckMs: Date.now(),
        replyAgentLastAction: result.action, needsHumanReply: result.action === "handoff",
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      batch.set(chatRef, { aiDraft: { ...draftDoc, reason: reason || draftDoc.reason },
        needsHumanReply: result.action === "handoff" }, { merge: true });
      await batch.commit();
      continue;
    }

    // Auto send. Claim first so two runs can never send twice.
    const claimed = await db.runTransaction(async (tx) => {
      const fresh = (await tx.get(c.doc.ref)).data() || {};
      if (clean(fresh.replyAgentHandledMessageId) === last.id || fresh.doNotContact === true) return false;
      tx.set(c.doc.ref, { replyAgentHandledMessageId: last.id, replyAgentSending: true }, { merge: true });
      return true;
    });
    if (!claimed) continue;
    try {
      const sent = await p.send({ apiKey: providerKey, accountId: connection.accountId,
        conversationId: c.conversationId, message: result.message });
      const sentAt = new Date().toISOString();
      const batch = db.batch();
      batch.set(c.doc.ref, {
        replyAgentSending: FieldValue.delete(), aiDraft: FieldValue.delete(),
        replyAgentAutoCount: FieldValue.increment(1), replyAgentLastAction: "auto_sent",
        replyAgentCheckedActivityMsV2: Date.now(), replyAgentLastCheckMs: Date.now(), lastOutgoingMessageAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      batch.set(chatRef.collection("messages").doc(hashHex(connection.accountId, c.conversationId, sent.messageId)), {
        id: sent.messageId, message: result.message, text: result.message, body: result.message,
        direction: "outgoing", isIncoming: false, incoming: false, isMine: true, fromMe: true,
        sentAt, createdAt: sentAt, automated: true, messageType: "ai_reply", agentId: agentRef.id,
        platform: platformKey, syncedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      batch.set(chatRef, { aiDraft: FieldValue.delete(), lastMessage: result.message, lastMessageAt: sentAt,
        lastMessageDirection: "outgoing", needsReply: false }, { merge: true });
      batch.set(wsRef, { replyAgentDaily: daily.day === today
        ? { day: today, count: FieldValue.increment(1) } : { day: today, count: 1 } }, { merge: true });
      await batch.commit();
      budget.sent += 1;
    } catch (error) {
      // Outcome unknown: keep it handled (no resend), show it as a draft for you.
      await c.doc.ref.set({
        replyAgentSending: FieldValue.delete(),
        aiDraft: { ...draftDoc, reason: `Auto-send failed, please check and send manually: ${errText(error)}` },
        needsHumanReply: true,
      }, { merge: true });
      logger.warn("Reply agent: auto-send failed", { ...ids, platformKey, leadId: c.doc.id, error: errText(error) });
    }
  }
}

async function runForWorkspace(ids, keys, { run = "schedule", onlyAgentId = "", onlyLeadId = "", onlyPlatform = "" } = {}) {
  const wsRef = db.doc(`Organisation/${ids.organisationId}/WorkSpace/${ids.workspaceId}`);
  const [agentsSnap, wsSnap] = await Promise.all([
    wsRef.collection("Agents").where("type", "==", "followups").limit(40).get(),
    wsRef.get(),
  ]);
  const workspace = wsSnap.data() || {};
  if (obj(workspace.outreachAutopilot).emergencyStopped === true) {
    return run === "manual" ? { written: 0, notes: ["Outreach is stopped (emergency stop). Press Resume outreach first."] } : 0;
  }
  const agents = agentsSnap.docs.filter((d) => (run === "manual" || agentIsRunning(d.data() || {})) &&
    (run === "manual" || replyMode(d.data() || {}) !== "off") && (!onlyAgentId || d.id === onlyAgentId));
  const budget = { sent: 0 };
  let written = 0;
  const allNotes = [];
  for (const platformKey of ["reddit", "linkedin"]) {
    if (onlyPlatform && platformKey !== onlyPlatform) continue;
    const stats = { leads: 0, candidates: 0, written: 0, notes: [] };
    // One reply agent per platform per workspace (oldest wins).
    const agentDoc = agents
      .filter((d) => Array.isArray(d.data().sources) && d.data().sources.includes(platformKey))
      .sort((a, b) => (a.createTime?.toMillis?.() || 0) - (b.createTime?.toMillis?.() || 0))[0];
    if (!agentDoc) {
      if (run === "manual") allNotes.push(`No active Follow-up agent with ${platformKey} as source.`);
      continue;
    }
    try {
      await processPlatform({ ids, wsRef, workspace, agentRef: agentDoc.ref, agent: agentDoc.data() || {},
        platformKey, keys, budget, stats, run, onlyLeadId });
      written += stats.written;
    } catch (error) {
      stats.notes.push(errText(error));
      logger.warn("Reply agent platform run failed", { ...ids, platformKey, error: errText(error) });
    }
    allNotes.push(...stats.notes);
    // Visible on the agent doc: replyAgentStatus.reddit / .linkedin
    await agentDoc.ref.set({ replyAgentStatus: { [platformKey]: {
      lastRunAtMs: Date.now(), leads: stats.leads, checked: stats.candidates,
      repliesWritten: stats.written, notes: stats.notes.slice(0, 5), run,
    } } }, { merge: true }).catch(() => undefined);
  }
  if (run === "manual") return { written, notes: allNotes };
  return written;
}

const keysNow = () => ({ zernio: ZERNIO_API_KEY.value(), unipile: UNIPILE_API_KEY.value(), openai: OPENAI_API_KEY.value(), resend: RESEND_API_KEY.value() });

/** Activate / switch to Draft or Auto → write replies right away (no 5 min wait). */
const onReplyAgentChanged = onDocumentWritten(
  { region: REGION, document: "Organisation/{organisationId}/WorkSpace/{workspaceId}/Agents/{agentId}",
    timeoutSeconds: 300, memory: "512MiB", maxInstances: 3, secrets: [ZERNIO_API_KEY, UNIPILE_API_KEY, OPENAI_API_KEY, RESEND_API_KEY] },
  async (event) => {
    const before = event.data?.before?.exists ? event.data.before.data() || {} : {};
    const after = event.data?.after?.exists ? event.data.after.data() || {} : null;
    if (!after || clean(after.type).toLowerCase() !== "followups") return;
    const isOn = agentIsRunning(after) && replyMode(after) !== "off";
    const wasOn = clean(before.type).toLowerCase() === "followups" && agentIsRunning(before) && replyMode(before) !== "off";
    const modeChanged = replyMode(before) !== replyMode(after);
    if (!isOn || (wasOn && !modeChanged)) return;
    const { organisationId, workspaceId, agentId } = event.params;
    const keys = keysNow();
    if (!keys.openai) return;
    await runForWorkspace({ organisationId, workspaceId }, keys, { run: "activate", onlyAgentId: agentId })
      .catch((error) => logger.warn("Reply agent activation run failed", { organisationId, workspaceId, agentId, error: errText(error) }));
  },
);

const ADMIN_EMAIL = "elisabeth97bangoura@gmail.com";

async function canUseWorkspace(auth, wsRef) {
  if (!auth?.uid) return false;
  if (clean(auth.token?.email).toLowerCase() === ADMIN_EMAIL) return true;
  const [ws, person] = await Promise.all([wsRef.get(), wsRef.collection("People").doc(auth.uid).get()]);
  if (clean((ws.data() || {}).ownerUid) === auth.uid) return true;
  const d = person.data() || {};
  return person.exists && d.active !== false && !["disabled", "inactive", "removed"].includes(clean(d.status).toLowerCase());
}

/** Inbox button: write an AI reply draft for this one chat now. */
const draftReplyNow = onCall(
  { region: REGION, timeoutSeconds: 120, memory: "512MiB", maxInstances: 5,
    secrets: [ZERNIO_API_KEY, UNIPILE_API_KEY, OPENAI_API_KEY, RESEND_API_KEY] },
  async (request) => {
    const data = obj(request.data);
    const organisationId = clean(data.organisationId);
    const workspaceId = clean(data.workspaceId);
    const platform = clean(data.platform).toLowerCase();
    const conversationId = clean(data.conversationId);
    const username = clean(data.username).replace(/^u\//i, "").toLowerCase();
    if (!organisationId || !workspaceId || !["reddit", "linkedin"].includes(platform)) {
      throw new HttpsError("invalid-argument", "Missing workspace or platform.");
    }
    const wsRef = db.doc(`Organisation/${organisationId}/WorkSpace/${workspaceId}`);
    if (!(await canUseWorkspace(request.auth, wsRef))) throw new HttpsError("permission-denied", "No access.");

    // Only leads from YOUR lead list.
    const field = platform === "reddit" ? "zernioConversationId" : "unipileChatId";
    let leadDoc = conversationId
      ? (await wsRef.collection("Leads").where(field, "==", conversationId).limit(1).get()).docs[0]
      : null;
    if (!leadDoc && platform === "reddit" && username) {
      const snap = await wsRef.collection("Leads").where("platform", "==", "reddit").get();
      leadDoc = snap.docs.find((d) => clean((d.data() || {}).redditUsername || (d.data() || {}).username)
        .replace(/^u\//i, "").toLowerCase() === username);
    }
    if (!leadDoc) throw new HttpsError("not-found", "This chat is not in your lead list.");

    const agents = await wsRef.collection("Agents").where("type", "==", "followups").limit(40).get();
    const agent = agents.docs.find((d) => Array.isArray(d.data().sources) && d.data().sources.includes(platform));
    if (!agent) throw new HttpsError("failed-precondition", `Create a Follow-up agent with ${platform === "reddit" ? "Reddit" : "LinkedIn"} as source first.`);

    const result = await runForWorkspace({ organisationId, workspaceId }, keysNow(),
      { run: "manual", onlyAgentId: agent.id, onlyLeadId: leadDoc.id, onlyPlatform: platform });
    const written = Number(result?.written || 0);
    const lead = leadDoc.data() || {};
    const why = written ? "" : (result?.notes || [])[0] ||
      (lead.doNotContact === true || lead.replyAgentStopped === true ? "This lead is marked do-not-contact."
        : "No draft written. Try again in a minute.");
    return { ok: true, written, why, leadId: leadDoc.id };
  },
);

const runReplyAgents = onSchedule(
  { region: REGION, schedule: "*/5 * * * *", timeZone: "UTC", timeoutSeconds: 300,
    memory: "512MiB", maxInstances: 1, secrets: [ZERNIO_API_KEY, UNIPILE_API_KEY, OPENAI_API_KEY, RESEND_API_KEY] },
  async () => {
    const keys = keysNow();
    if (!keys.openai) return;
    const startedAt = Date.now();
    const organisations = await db.collection("Organisation").get();
    for (const org of organisations.docs) {
      const workspaces = await org.ref.collection("WorkSpace").get();
      for (const ws of workspaces.docs) {
        if (Date.now() - startedAt > 4 * 60 * 1000) return;
        try {
          await runForWorkspace({ organisationId: org.id, workspaceId: ws.id }, keys);
        } catch (error) {
          logger.warn("Reply agent workspace failed", { organisationId: org.id, workspaceId: ws.id, error: errText(error) });
        }
      }
    }
  },
);

module.exports = { runReplyAgents, onReplyAgentChanged, draftReplyNow,
  // Exported for tests only.
  replyAgentInternals: { playbookOf, playbookPrompt, handoffPlan, handoffEmail } };