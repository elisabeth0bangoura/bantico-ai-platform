"use strict";

// Pure lead-data checks shared by native discovery, agent queueing, and
// campaign sending. These are not AI qualification or industry scoring.
const clean = (value) => typeof value === "string" ? value.trim() : "";

function isUsableLinkedInPersonName(value) {
  const name = clean(value).replace(/\s+/g, " ");
  if (name.length < 3 || !/[\p{L}]{2,}/u.test(name)) return false;
  // Exact placeholder labels may be localized or suffixed with UI metadata.
  // Do not treat those as actual people in discovery, queueing or send-time gates.
  const withoutTrailingPunctuation = name.replace(/[.,;:!·\s]+$/g, "");
  return !/^(?:linked\s*in[ -]?(?:member|mitglied|membre|prospect|user|profile)|private (?:member|profile)|unknown(?: user| member| person)?|anonymous(?: user| member)?|member|user|n\/?a|not available|profile unavailable|restricted profile)(?:\s*[·|([{:–—-].*)?$/i.test(withoutTrailingPunctuation);
}

function linkedInLeadIssues(lead = {}, { requireRoleAndEmployer = false } = {}) {
  const issues = [];
  const combined = [clean(lead.firstName), clean(lead.lastName)].filter(Boolean).join(" ");
  const name = [clean(lead.displayName), clean(lead.fullName), clean(lead.name), combined]
    .find(isUsableLinkedInPersonName);
  if (!name) issues.push("missing_real_name");

  const identity = clean(lead.linkedinProviderId || lead.linkedinId || lead.providerId || lead.provider_id ||
    lead.linkedinProfileUrl || lead.profileUrl || lead.public_profile_url || lead.profile_url ||
    lead.linkedinPublicIdentifier || lead.public_identifier);
  if (!identity) issues.push("missing_linkedin_identity");

  if (requireRoleAndEmployer) {
    const role = clean(lead.jobTitle || lead.currentRole?.position || lead.currentRole?.role);
    const company = clean(lead.companyName || lead.currentRole?.company);
    if (!role || /^(?:linkedin (?:member|prospect)|unknown|n\/?a|not available)$/i.test(role)) {
      issues.push("missing_job_title");
    }
    if (!company || /^(?:linkedin (?:member|prospect)|unknown|n\/?a|not available|self-employed)$/i.test(company)) {
      issues.push("missing_employer");
    }
  }
  return issues;
}

module.exports = { isUsableLinkedInPersonName, linkedInLeadIssues };
