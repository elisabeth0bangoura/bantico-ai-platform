"use strict";
/** Converts the four legacy inbox call shapes used by runCampaignOutreach.js
 * into documented Redditapis cookie-authenticated DM endpoints, but ONLY
 * for accounts connected through the new encrypted session store.
 * Returning null allows the existing legacy adapter to serve old accounts.
 */
const { getFirestore } = require("firebase-admin/firestore");
const { loadSession } = require("./redditapisSessionStore");
const db = getFirestore();
const clean = (v) => typeof v === "string" ? v.trim() : "";
async function sessionFor(accountId) {
  const session = await loadSession(accountId);
  if (!session) return null;
  const integration = await db.doc(session.workspacePath).collection("integrations").doc("reddit").get();
  const d = integration.data() || {};
  if (d.provider !== "redditapis" || d.connected !== true || d.accountId !== accountId) {
    const err = new Error("This Reddit account is disconnected; messaging is disabled.");
    err.status = 403;
    throw err;
  }
  return session;
}
async function callRedditapis(path, apiKey, session, extra, { write = false } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 70000);
  try {
    const res = await fetch(`https://api.redditapis.com/api/reddit/${path}`, {
      method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...session.cookies, ...extra }), signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success !== true) {
      const err = new Error(`Redditapis ${path} request failed (HTTP ${res.status}).`);
      err.status = res.status;
      err.sendStatusUnknown = write && res.status >= 500;
      throw err;
    }
    return data;
  } catch (e) {
    if (write && !e.status) e.sendStatusUnknown = true;
    throw e;
  } finally { clearTimeout(timer); }
}
function asLegacyConversation(thread, accountId) {
  const timestamp = Number(thread.last_message?.ts || 0);
  return {
    id: thread.room_id, accountId,
    participantUsername: clean(thread.with_username),
    participantName: clean(thread.with_username),
    participantPicture: "", status: thread.with_membership || "",
    unreadCount: Number(thread.unread_count || 0),
    updatedTime: timestamp ? new Date(timestamp).toISOString() : "",
    latestMessageAt: timestamp ? new Date(timestamp).toISOString() : "",
    lastMessage: thread.last_message?.body || "",
  };
}
async function maybeGet(path, apiKey) {
  if (!path.startsWith("/inbox/conversations")) return null;
  const url = new URL(path, "https://local.invalid");
  const accountId = clean(url.searchParams.get("accountId"));
  if (!accountId) return null;
  const session = await sessionFor(accountId);
  if (!session) return null;
  if (url.pathname === "/inbox/conversations") {
    const payload = await callRedditapis("dm/threads", apiKey, session, {});
    return { data: (payload.threads || []).map((t) => asLegacyConversation(t, accountId)),
      meta: { accountsQueried: 1, accountsFailed: 0 }, nextCursor: null };
  }
  const match = url.pathname.match(/^\/inbox\/conversations\/([^/]+)\/messages$/);
  if (!match) return null;
  const roomId = decodeURIComponent(match[1]);
  const response = await callRedditapis("dm/messages", apiKey, session, {
    room_id: roomId,
    limit: Math.min(100, Number(url.searchParams.get("limit") || 50)),
    ...(url.searchParams.get("cursor") ? { before: url.searchParams.get("cursor") } : {}),
  });
  return { messages: (response.messages || []).map((m) => ({
      id: m.event_id, eventId: m.event_id, body: m.body,
      text: m.body, content: m.body, message: m.body,
      senderUsername: m.sender_displayname, author: m.sender_displayname,
      sender: m.sender_displayname, isOutgoing: m.from_me,
      direction: m.from_me ? "outbound" : "inbound",
      isFromMe: m.from_me, fromMe: m.from_me, createdAt: m.date,
      createdTime: m.ts, sentAt: m.date, accountId,
    })),
    nextCursor: response.has_more ? response.next_cursor || null : null,
  };
}
async function maybePost(path, apiKey, payload = {}) {
  const accountId = clean(payload.accountId);
  if (!accountId || !path.startsWith("/inbox/conversations")) return null;
  const session = await sessionFor(accountId);
  if (!session) return null;
  let recipient = clean(payload.participantUsername || payload.redditUsername);
  const match = path.match(/^\/inbox\/conversations\/([^/]+)\/messages$/);
  if (!recipient && match) {
    const roomId = decodeURIComponent(match[1]);
    const threads = await callRedditapis("dm/threads", apiKey, session, {});
    recipient = clean((threads.threads || []).find((t) => t.room_id === roomId)?.with_username);
  }
  if (!recipient) {
    const e = new Error("Could not resolve Reddit DM recipient; message not sent.");
    e.status = 400;
    throw e;
  }
  const message = clean(payload.message);
  if (!message) throw new Error("Empty Reddit DM not allowed.");
  const result = await callRedditapis("dm", apiKey, session, { to_username: recipient, message }, { write: true });
  // Existing sender expects a Zernio-style nested shape. Both values come
  // directly from Redditapis's documented /dm success response.
  return { data: {
    id: result.room_id, conversationId: result.room_id,
    messageId: result.event_id,
    sentAt: new Date().toISOString(),
  } };
}
module.exports = { maybeGet, maybePost };
