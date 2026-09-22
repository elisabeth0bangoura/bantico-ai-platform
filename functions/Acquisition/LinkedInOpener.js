"use strict";

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
}

function cleanArray(value) {
  return Array.isArray(value)
    ? value.map(clean).filter(Boolean)
    : [];
}

function sanitizeMessage(value) {
  return clean(value)
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\s+,/g, ",")
    .replace(/,{2,}/g, ",")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([?.!,])/g, "$1")
    .trim();
}

function shortTopic(value) {
  let text = clean(value)
    .replace(/[—–]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[.!]+$/g, "")
    .trim();

  if (!text) return "this process";

  text = text
    .replace(/^(schools?|preschools?|companies?|businesses?|founders?|teams?|customers?|users?|freelancers?)\s+(often\s+)?/i, "")
    .replace(/^(struggle|struggles|struggling)\s+(with|to)\s+/i, "")
    .replace(/^(need|needs|needing)\s+(help\s+)?(with|to)\s+/i, "")
    .replace(/^(difficulty|problems?|issues?)\s+(with|around)\s+/i, "")
    .trim();

  if (!text) return "this process";
  if (text.length > 96) text = text.slice(0, 96).replace(/\s+\S*$/, "").trim();
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function buildLinkedInOpener({ workspaceData = {}, leadData = {} }) {
  const profile = asObject(workspaceData.businessProfile);
  const firstName =
    clean(leadData.firstName) ||
    clean(leadData.displayName).split(/\s+/).filter(Boolean)[0] ||
    "there";

  const jobTitle = clean(leadData.jobTitle || asObject(leadData.currentRole).position);
  const companyName = clean(leadData.companyName || asObject(leadData.currentRole).company);

  let context = "came across your LinkedIn profile";
  if (jobTitle && companyName) {
    context = `noticed you handle ${jobTitle} at ${companyName}`;
  } else if (companyName) {
    context = `noticed you're with ${companyName}`;
  } else if (jobTitle) {
    context = `noticed you handle ${jobTitle}`;
  }

  const customerProblems = cleanArray(profile.customerProblems);
  const targetDetails = cleanArray(profile.targetDetails);
  const offering = clean(profile.offering || workspaceData.offering?.name);

  const topic = shortTopic(
    customerProblems[0] ||
    targetDetails[0] ||
    offering ||
    "this process"
  );

  return sanitizeMessage(
    `Hi ${firstName}, ${context}. Quick question: how are you currently handling ${topic}?`,
  );
}

module.exports = {
  buildLinkedInOpener,
  sanitizeMessage,
};
