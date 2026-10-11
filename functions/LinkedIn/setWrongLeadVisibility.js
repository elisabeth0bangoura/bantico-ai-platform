const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

if (!getApps().length) initializeApp();
const db = getFirestore();
const REGION = "europe-west3";

// Same internal-admin workspace used by the existing LinkedIn send/sync functions.
const INTERNAL_ADMIN_ORGANISATION_ID = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_ADMIN_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";

function safeId(value) {
  const s = typeof value === "string" ? value.trim() : "";
  if (!s || s.includes("/")) throw new HttpsError("invalid-argument", "Invalid document or workspace ID.");
  return s;
}
function norm(value) { return String(value || "").trim().toLowerCase(); }
function first(...values) { return values.map(x => String(x || "").trim()).find(Boolean) || ""; }

async function assertBanticoInternalAdmin(request) {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Please sign in first.");
  if (request.auth.token?.internalAdmin === true || request.auth.token?.internal_admin === true) return uid;

  const [internalWorkspace, userDoc] = await Promise.all([
    db.doc(`Organisation/${INTERNAL_ADMIN_ORGANISATION_ID}/WorkSpace/${INTERNAL_ADMIN_WORKSPACE_ID}`).get(),
    db.doc(`users/${uid}`).get(),
  ]);
  if (
    (internalWorkspace.exists && String(internalWorkspace.data()?.ownerUid || "").trim() === uid) ||
    (userDoc.exists && (userDoc.data()?.isInternalAdmin === true || userDoc.data()?.internalAdmin === true))
  ) return uid;
  throw new HttpsError("permission-denied", "Only Bantico internal admins can remove leads from a customer view.");
}

function getLeadIdentity(data, id) {
  return {
    id,
    providerId: first(data.linkedinId, data.linkedinProviderId, data.providerId, data.provider_id),
    publicIdentifier: norm(first(data.linkedinPublicIdentifier, data.publicIdentifier, data.linkedinUsername)),
    name: norm(first(data.displayName, data.fullName, data.name, data.username)),
    linkedChatId: first(data.linkedinChatDocumentId, data.linkedinConversationDocumentId, data.banticoLinkedinConversationId),
  };
}
function getChatIdentity(data, id) {
  return {
    id,
    providerId: first(data.participantId, data.linkedinProviderId),
    publicIdentifier: norm(data.publicIdentifier),
    name: norm(first(data.participantName, data.name)),
    linkedLeadId: first(data.leadId, data.linkedinLeadId, data.leadDocumentId),
  };
}
function samePerson(chat, lead) {
  if (chat.linkedLeadId && chat.linkedLeadId === lead.id) return true;
  if (lead.linkedChatId && lead.linkedChatId === chat.id) return true;
  if (chat.providerId && lead.providerId) return chat.providerId === lead.providerId;
  if (chat.publicIdentifier && lead.publicIdentifier) return chat.publicIdentifier === lead.publicIdentifier;
  // Legacy chats may not have provider IDs or public identifiers.
  return Boolean(chat.name && lead.name && chat.name !== "linkedin user" && chat.name === lead.name);
}

const setWrongLeadVisibility = onCall(
  { region: REGION, timeoutSeconds: 60 },
  async (request) => {
    const uid = await assertBanticoInternalAdmin(request);
    const organisationId = safeId(request.data?.organisationId);
    const workspaceId = safeId(request.data?.workspaceId);
    const leadId = request.data?.leadId ? safeId(request.data.leadId) : "";
    const chatId = request.data?.chatId ? safeId(request.data.chatId) : "";
    if (Boolean(leadId) === Boolean(chatId)) {
      throw new HttpsError("invalid-argument", "Provide exactly one leadId or chatId.");
    }
    if (typeof request.data?.hidden !== "boolean") {
      throw new HttpsError("invalid-argument", "hidden must be a boolean.");
    }

    const workspaceRef = db.doc(`Organisation/${organisationId}/WorkSpace/${workspaceId}`);
    if (!(await workspaceRef.get()).exists) throw new HttpsError("not-found", "Customer workspace not found.");

    const leadsRef = workspaceRef.collection("Leads");
    const chatsRef = workspaceRef.collection("linkedinChats");
    const [leadDocs, chatDocs] = await Promise.all([leadsRef.get(), chatsRef.get()]);
    const leadList = leadDocs.docs.map((doc) => ({ ref: doc.ref, ...getLeadIdentity(doc.data(), doc.id) }));
    const chatList = chatDocs.docs.map((doc) => ({ ref: doc.ref, ...getChatIdentity(doc.data(), doc.id) }));

    const selectedLead = leadId ? leadList.find((item) => item.id === leadId) : null;
    const selectedChat = chatId ? chatList.find((item) => item.id === chatId) : null;
    if ((leadId && !selectedLead) || (chatId && !selectedChat)) {
      throw new HttpsError("not-found", "That lead/conversation was not found.");
    }

    const matchedLeads = selectedLead
      ? [selectedLead]
      : leadList.filter((lead) => samePerson(selectedChat, lead));
    const matchedChats = selectedChat
      ? [selectedChat]
      : chatList.filter((chat) => samePerson(chat, selectedLead));

    const updates = {
      hiddenFromCustomer: request.data.hidden,
      hiddenReason: request.data.hidden ? "wrong_lead" : null,
      hiddenAt: request.data.hidden ? FieldValue.serverTimestamp() : null,
      hiddenBy: request.data.hidden ? uid : null,
    };
    const batch = db.batch();
    matchedLeads.forEach((lead) => batch.update(lead.ref, updates));
    matchedChats.forEach((chat) => batch.update(chat.ref, updates));
    await batch.commit();

    return {
      ok: true,
      hidden: request.data.hidden,
      leadsUpdated: matchedLeads.length,
      chatsUpdated: matchedChats.length,
    };
  }
);

module.exports = { setWrongLeadVisibility };
