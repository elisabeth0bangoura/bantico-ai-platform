"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EllipsisVertical, Loader2 } from "lucide-react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query as firestoreQuery,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import Charts from "./Charts";

type CampaignStatus = "active" | "paused";

type Campaign = {
  id: string;
  name: string;
  description: string;
  status: CampaignStatus;
  leads: number;
  sent: number;
  replies: number;
  interested: number;
  meetings: number;
  lastActive: string;
  updatedAtMs: number;
};


const SYNC_REDDIT_CHATS_URL =
  "https://syncredditchatsfromzernio-d75swaux4a-ew.a.run.app";

const ORGANISATION_ID_SESSION_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_SESSION_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

type RedditProfile = {
  id: string;
  username: string;
  avatarUrl?: string;
  lastActivityAt: number;
};

type SyncResult = {
  success?: boolean;
  conversationsFound?: number;
  conversationsSynced?: number;
  messagesSynced?: number;
};

type CallableResponse<T> = {
  result?: T;
  error?: {
    message?: string;
    status?: string;
    details?: unknown;
  };
};

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function cleanWorkspaceId(value: unknown) {
  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "." ||
    raw === ".." ||
    raw === "/" ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "false" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function persistWorkspaceContext(context: BanticoWorkspaceContext) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_SESSION_KEY,
      context.organisationId,
    );
    window.sessionStorage.setItem(
      WORKSPACE_ID_SESSION_KEY,
      context.workspaceId,
    );
    window.localStorage.setItem(
      "banticoOrganisationId",
      context.organisationId,
    );
    window.localStorage.setItem(
      "organisationId",
      context.organisationId,
    );
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      context.workspaceId,
    );
    window.localStorage.setItem(
      "workspaceId",
      context.workspaceId,
    );
  } catch {
    // Storage should never block the campaign page.
  }
}

function readStoredWorkspaceContext(): BanticoWorkspaceContext {
  if (typeof window === "undefined") {
    return { organisationId: "", workspaceId: "" };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    const params = new URLSearchParams(window.location.search);

    organisationId =
      cleanWorkspaceId(params.get("organisationId")) ||
      cleanWorkspaceId(params.get("organizationId")) ||
      cleanWorkspaceId(
        window.sessionStorage.getItem(ORGANISATION_ID_SESSION_KEY),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem("banticoOrganisationId"),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem("organisationId"),
      );

    workspaceId =
      cleanWorkspaceId(params.get("workspaceId")) ||
      cleanWorkspaceId(params.get("workSpaceId")) ||
      cleanWorkspaceId(
        window.sessionStorage.getItem(WORKSPACE_ID_SESSION_KEY),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem("bantico:selectedWorkspaceId"),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem("workspaceId"),
      );

    if (!organisationId || !workspaceId) {
      const rawDraft =
        window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          organisationId?: unknown;
          organizationId?: unknown;
          workspaceId?: unknown;
          workSpaceId?: unknown;
        };

        organisationId =
          organisationId ||
          cleanWorkspaceId(draft.organisationId) ||
          cleanWorkspaceId(draft.organizationId);

        workspaceId =
          workspaceId ||
          cleanWorkspaceId(draft.workspaceId) ||
          cleanWorkspaceId(draft.workSpaceId);
      }
    }
  } catch {
    // Ignore malformed browser storage.
  }

  return {
    organisationId,
    workspaceId,
  };
}

async function resolveWorkspaceContext(
  user: User,
): Promise<BanticoWorkspaceContext> {
  const stored = readStoredWorkspaceContext();

  if (stored.organisationId && stored.workspaceId) {
    const storedWorkspaceSnapshot = await getDoc(
      doc(
        db,
        "Organisation",
        stored.organisationId,
        "WorkSpace",
        stored.workspaceId,
      ),
    );

    if (storedWorkspaceSnapshot.exists()) {
      persistWorkspaceContext(stored);
      return stored;
    }
  }

  const organisations = await getDocs(
    firestoreQuery(
      collection(db, "Organisation"),
      where("ownerUid", "==", user.uid),
      limit(5),
    ),
  );

  for (const organisationDocument of organisations.docs) {
    const organisationId = organisationDocument.id;
    const organisationData =
      organisationDocument.data() as Record<string, unknown>;

    const currentWorkspaceId =
      cleanWorkspaceId(organisationData.currentWorkspaceId);

    if (currentWorkspaceId) {
      const currentWorkspaceSnapshot = await getDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          currentWorkspaceId,
        ),
      );

      if (currentWorkspaceSnapshot.exists()) {
        const context = {
          organisationId,
          workspaceId: currentWorkspaceId,
        };

        persistWorkspaceContext(context);
        return context;
      }
    }

    const workspaces = await getDocs(
      firestoreQuery(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
        ),
        where("ownerUid", "==", user.uid),
        limit(5),
      ),
    );

    if (!workspaces.empty) {
      const context = {
        organisationId,
        workspaceId: workspaces.docs[0].id,
      };

      persistWorkspaceContext(context);
      return context;
    }
  }

  throw new Error(
    "Your Bantico Organisation/WorkSpace could not be resolved.",
  );
}

function getWorkspaceRef(context: BanticoWorkspaceContext) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
  );
}

function normalizeRedditUsername(value: string) {
  return value.replace(/^\/?u\//i, "").trim();
}

function normalizeAvatarUrl(value: string) {
  const cleaned = value
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&")
    .trim();

  if (!cleaned) return "";

  if (cleaned.startsWith("//")) {
    return `https:${cleaned}`;
  }

  if (/^http:\/\//i.test(cleaned)) {
    return cleaned.replace(/^http:\/\//i, "https://");
  }

  return cleaned;
}

function readNestedString(
  value: unknown,
  paths: ReadonlyArray<ReadonlyArray<string>>,
) {
  if (!value || typeof value !== "object") {
    return "";
  }

  for (const path of paths) {
    let current: unknown = value;

    for (const key of path) {
      if (!current || typeof current !== "object") {
        current = undefined;
        break;
      }

      current = (current as Record<string, unknown>)[key];
    }

    const result = readString(current);

    if (result) {
      return result;
    }
  }

  return "";
}

function extractStoredAvatarUrl(data: DocumentData) {
  const avatar = readNestedString(data, [
    ["participantPicture"],
    ["participantAvatar"],
    ["participantAvatarUrl"],
    ["participantImage"],
    ["participantImageUrl"],
    ["participantPhoto"],
    ["participantPhotoUrl"],
    ["participantProfilePicture"],
    ["participant_picture"],
    ["participant_avatar"],
    ["participant_avatar_url"],
    ["avatar"],
    ["avatarUrl"],
    ["avatar_url"],
    ["profilePicture"],
    ["profilePictureUrl"],
    ["iconImg"],
    ["icon_img"],
    ["snoovatarImg"],
    ["snoovatar_img"],
    ["participant", "picture"],
    ["participant", "avatar"],
    ["participant", "avatarUrl"],
    ["participant", "imageUrl"],
    ["participant", "profilePicture"],
    ["user", "avatar"],
    ["user", "avatarUrl"],
    ["profile", "avatar"],
    ["profile", "avatarUrl"],
  ]);

  return normalizeAvatarUrl(avatar) || undefined;
}

function toMillis(value: unknown): number {
  if (!value) return 0;

  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === "string") {
    const numeric = Number(value);

    if (Number.isFinite(numeric) && value.trim()) {
      return numeric < 10_000_000_000 ? numeric * 1000 : numeric;
    }

    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "object") {
    const timestamp = value as {
      seconds?: number;
      _seconds?: number;
      toMillis?: () => number;
      toDate?: () => Date;
    };

    if (typeof timestamp.toMillis === "function") {
      return timestamp.toMillis();
    }

    if (typeof timestamp.toDate === "function") {
      return timestamp.toDate().getTime();
    }

    const seconds = timestamp.seconds ?? timestamp._seconds;

    if (typeof seconds === "number") {
      return seconds * 1000;
    }
  }

  return 0;
}

function getRedditFallbackAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function mapRedditProfileDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): RedditProfile {
  const data = snapshot.data();

  const username = normalizeRedditUsername(
    readString(data.participantName) ||
      readString(data.participantId) ||
      readString(data.username) ||
      "reddit",
  );

  const lastMessage =
    data.lastMessage && typeof data.lastMessage === "object"
      ? (data.lastMessage as Record<string, unknown>)
      : undefined;

  const lastActivityAt =
    toMillis(data.lastMessageAt) ||
    toMillis(data.lastMessageTimestamp) ||
    toMillis(lastMessage?.createdAt) ||
    toMillis(lastMessage?.sentAt) ||
    toMillis(lastMessage?.timestamp) ||
    toMillis(data.createdAt);

  return {
    id: snapshot.id,
    username,
    avatarUrl: extractStoredAvatarUrl(data),
    lastActivityAt,
  };
}

function isRedditSystemProfile(profile: RedditProfile) {
  const username = profile.username.toLowerCase();

  return (
    username.startsWith("#") ||
    username === "reddit" ||
    username === "redditadmin" ||
    username === "automoderator" ||
    username === "[deleted]"
  );
}

async function callRedditChatSync(
  user: User,
  workspaceContext: BanticoWorkspaceContext,
): Promise<SyncResult> {
  const idToken = await user.getIdToken();

  const response = await fetch(SYNC_REDDIT_CHATS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      data: {
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
      },
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as CallableResponse<
    SyncResult
  >;

  if (!response.ok || payload.error) {
    throw new Error(
      payload.error?.message ||
        `Reddit chat sync failed with status ${response.status}.`,
    );
  }

  return payload.result ?? {};
}

function readCampaignNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function formatCampaignRelativeTime(value: unknown) {
  const ms = toMillis(value);

  if (!ms) return "—";

  const diff = Math.max(0, Date.now() - ms);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < minute) return "now";
  if (diff < hour) return `${Math.max(1, Math.floor(diff / minute))}m`;
  if (diff < day) return `${Math.max(1, Math.floor(diff / hour))}h`;

  return `${Math.max(1, Math.floor(diff / day))}d`;
}

function mapCampaignDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): Campaign {
  const data = snapshot.data();
  const rawStatus = readString(data.status).toLowerCase();

  const status: CampaignStatus =
    data.active === true ||
    rawStatus === "active" ||
    rawStatus === "running" ||
    rawStatus === "live"
      ? "active"
      : "paused";

  const activityTimestamp =
    data.lastActivityAt ||
    data.updatedAt ||
    data.createdAt;

  return {
    id: snapshot.id,
    name:
      readString(data.name) ||
      readString(data.campaignName) ||
      readString(data.title) ||
      "Untitled campaign",
    description:
      readString(data.description) ||
      readString(data.objective) ||
      readString(data.goal) ||
      "Reddit customer acquisition campaign",
    status,
    leads: readCampaignNumber(
      data.leadsFound ??
      data.leads ??
      data.targetsCount,
    ),
    sent: readCampaignNumber(
      data.dmsSent ??
      data.sent,
    ),
    replies: readCampaignNumber(data.replies),
    interested: readCampaignNumber(
      data.interested ??
      data.positiveReplies,
    ),
    meetings: readCampaignNumber(data.meetings),
    lastActive: formatCampaignRelativeTime(activityTimestamp),
    updatedAtMs: toMillis(activityTimestamp),
  };
}

type CampaignLeadProfile = RedditProfile & {
  campaignId: string;
};

function mapCampaignLeadDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): CampaignLeadProfile | null {
  const data = snapshot.data();

  const username = normalizeRedditUsername(
    readString(data.redditUsername) ||
    readString(data.username),
  );

  const campaignId = readString(data.campaignId);

  if (!username || !campaignId) {
    return null;
  }

  return {
    id: snapshot.id,
    username,
    avatarUrl:
      normalizeAvatarUrl(readString(data.avatarUrl)) ||
      extractStoredAvatarUrl(data),
    lastActivityAt:
      toMillis(data.lastFoundAt) ||
      toMillis(data.updatedAt) ||
      toMillis(data.createdAt),
    campaignId,
  };
}

const css = `
:root {
  --font-mono: SF Mono,Menlo,"OpenRunde","Open Runde",sans-serif;
  --color-black:#000;
  --color-white:#fff;
  --spacing:.25rem;
  --container-3xl:48rem;
  --text-xs:.75rem;
  --text-sm:.875rem;
  --text-base:1rem;
  --text-lg:1.125rem;
  --text-xl:1.25rem;
  --text-2xl:1.5rem;
  --font-weight-normal:400;
  --font-weight-medium:500;
  --font-weight-semibold:600;
  --ease-out:cubic-bezier(0,0,.2,1);
  --ease-in-out:cubic-bezier(.4,0,.2,1);
  --default-font-family:"OpenRunde","Open Runde","Inter",sans-serif;
  --default-mono-font-family:SF Mono,Menlo,"OpenRunde","Open Runde",sans-serif;

  --background:#fff;
  --background-subtle:#fafafa;
  --bg-1:#fff;
  --bg-2:#f5f5f5;
  --bg-3:#f0f0f0;
  --bg-4:#e8e8e8;
  --fg-1:#b3b3b3;
  --fg-2:#999;
  --fg-3:#666;
  --fg-4:#181925;
  --bg-a1:#00000008;
  --bg-a2:#0000000d;
  --bg-a3:#00000014;
  --bg-a4:#0000001f;
  --fg-a1:#0000004d;
  --fg-a2:#0006;
  --fg-a3:#0009;
  --fg-a4:#181925e0;

  --gray-1:#f7f7f7;
  --gray-2:#e0e0e0;
  --gray-3:#ccc;
  --gray-4:#b3b3b3;

  --green-1:#effbf2;
  --green-2:#c2efcd;
  --green-3:#71da8b;
  --green-4:#33c758;
  --amber-1:#fff8eb;
  --amber-4:#ffa600;
  --purple-1:#f1f1fe;
  --purple-2:#dad9fc;
  --purple-3:#b5b3f9;
  --purple-4:#918df6;
  --sky-1:#ebf2ff;
  --sky-2:#bed5fe;
  --sky-4:#2c78fc;

  --shadow-1:0px 1px 1px #00000014,0px 0px 0px 1px #0000000d;
  --shadow-2:0px 1px 3px #00000014,0px 0px 0px 1px #00000005;
  --shadow-3:0px 1px 3px #0000000f,0px 8px 16px #0000000f,0px 0px 0px 1px #00000005;
}

*,
*::before,
*::after {
  box-sizing:border-box;
}

html,
body {
  margin:0;
  min-height:100%;
  background:var(--background);
  color:var(--fg-3);
  font-family:var(--default-font-family,ui-sans-serif,system-ui,sans-serif);
  -webkit-font-smoothing:antialiased;
  -moz-osx-font-smoothing:grayscale;
}

button,input {
  font:inherit;
}

button {
  border:0;
}

a {
  color:inherit;
  text-decoration:none;
}

svg {
  display:block;
}

.v-page {
  min-height:100dvh;
  width:100%;
  background:var(--background);
  color:var(--fg-3);
  font-family:var(--default-font-family,ui-sans-serif,system-ui,sans-serif);
  letter-spacing:-.02em;
}

.v-root {
  position:relative;
  display:flex;
  min-height:100dvh;
  flex-direction:column;
}

.v-container {
  width:100%;
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding-inline:20px;
}

/* Visitors header */
.v-header {
  position:fixed;
  z-index:50;
  top:0;
  left:0;
  right:0;
  display:flex;
  flex-direction:column;
}

.v-header-blur {
  position:absolute;
  left:0;
  right:0;
  top:0;
  bottom:-16px;
  pointer-events:none;
  background:color-mix(in srgb,var(--background) 1%,transparent);
  backdrop-filter:blur(16px);
  -webkit-backdrop-filter:blur(16px);
  mask:linear-gradient(to top,rgba(0,0,0,0) 0%,rgba(0,0,0,1) 50%);
  -webkit-mask:linear-gradient(to top,rgba(0,0,0,0) 0%,rgba(0,0,0,1) 50%);
}

.v-header-inner {
  position:relative;
  display:flex;
  align-items:center;
  justify-content:space-between;
  padding-top:4px;
  padding-bottom:4px;
}

.v-header-left,
.v-header-right {
  display:flex;
  align-items:center;
  gap:12px;
}

.logo {
  width:32px;
  height:32px;
  color:var(--fg-4);
  flex-shrink:0;
}

.workspace-button {
  display:flex;
  height:32px;
  align-items:center;
  justify-content:center;
  gap:8px;
  padding:0 10px 0 4px;
  border-radius:999px;
  background:transparent;
  color:var(--fg-4);
  font-size:14px;
  font-weight:500;
  cursor:pointer;
  transition:all .15s var(--ease-out);
}

.workspace-button:hover {
  background:color-mix(in srgb,var(--bg-a2) 70%,transparent);
}

.workspace-favicon {
  width:24px;
  height:24px;
  border-radius:999px;
  background:var(--bg-2);
  box-shadow:0 0 0 1px rgba(0,0,0,.10);
  display:flex;
  align-items:center;
  justify-content:center;
}

.workspace-favicon-inner {
  width:16px;
  height:16px;
  border-radius:999px;
  background:#181925;
  color:#fff;
  display:flex;
  align-items:center;
  justify-content:center;
  font-size:8px;
  font-weight:600;
}

.avatar {
  width:30px;
  height:30px;
  border-radius:999px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:var(--bg-4);
  color:var(--fg-2);
  font-size:14px;
  font-weight:500;
  cursor:default;
}

/* exact People-page spacing */
.page-body {
  display:flex;
  flex:1;
  flex-direction:column;
  gap:32px;
  width:100%;
  padding-top:54px;
  padding-bottom:120px;
}

.controls-wrap {
  width:100%;
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:0 20px;
  display:flex;
  flex-direction:column;
  gap:24px;
}

.controls-row {
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
}

.search-slot {
  width:100%;
}

.search-wrap {
  position:relative;
  width:100%;
  max-width:288px;
}

.search-icon {
  position:absolute;
  left:10px;
  top:50%;
  transform:translateY(-50%);
  color:var(--fg-2);
  pointer-events:none;
  z-index:5;
}

.search-input {
  width:100%;
  height:32px;
  padding:0 12px 0 32px;
  border-radius:8px;
  background:var(--bg-2);
  color:var(--fg-4);
  outline:2px solid transparent;
  font-size:14px;
  font-weight:500;
  transition:all .15s;
}

.search-input::placeholder {
  color:var(--fg-1);
}

.search-input:focus {
  outline-color:var(--purple-4);
  box-shadow:0 0 0 2px var(--purple-2);
}

.controls-right {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:flex-end;
  gap:16px;
}

.segment {
  height:32px;
  position:relative;
  display:inline-flex;
  align-items:stretch;
  justify-content:center;
  gap:2px;
  padding:1px;
  border-radius:999px;
  background:var(--bg-a1);
  width:max-content;
}

.segment button {
  position:relative;
  z-index:10;
  height:30px;
  min-width:32px;
  padding:0 8px;
  border-radius:999px;
  background:transparent;
  color:var(--fg-2);
  font-size:14px;
  font-weight:500;
  white-space:nowrap;
  cursor:pointer;
  transition:color .15s,background .15s,box-shadow .15s;
}

.segment button:hover {
  color:var(--fg-4);
}

.segment button.active {
  color:var(--fg-4);
  background:var(--background);
  box-shadow:0px 1px 1px rgba(0,0,0,.08),0px 0px 0px 1px rgba(0,0,0,.05);
}

.icon-segment button {
  width:32px;
  padding:0;
  display:flex;
  align-items:center;
  justify-content:center;
}

.round-button {
  width:30px;
  height:30px;
  border-radius:999px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:var(--background);
  color:var(--fg-2);
  box-shadow:0px 1px 1px rgba(0,0,0,.08),0px 0px 0px 1px rgba(0,0,0,.05);
  cursor:pointer;
  transition:all .15s;
}

.round-button:hover {
  box-shadow:0px 1px 1px rgba(0,0,0,.12),0px 0px 0px 1px rgba(0,0,0,.10);
}



/* Visitors performance-page top */
.performance-controls-wrap {
  width:100%;
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:0 20px;
}

.performance-controls-row {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:12px;
}

.performance-controls-right {
  display:flex;
  align-items:center;
  gap:12px;
}

.performance-period-dropdown {
  position:relative;
}

.period-menu {
  position:absolute;
  z-index:80;
  top:calc(100% + 8px);
  right:0;
  width:180px;
  min-width:128px;
  overflow:hidden;
  border-radius:12px;
  background:var(--background);
  color:var(--fg-2);
  box-shadow:var(--shadow-3);
  transform-origin:top right;
  animation:periodMenuIn .15s ease both;
}

.period-menu-group {
  padding:5px;
}

.period-menu-label {
  padding:6px 8px 4px;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
  font-weight:500;
}

.period-menu-item {
  position:relative;
  display:flex;
  width:100%;
  align-items:center;
  gap:8px;
  border-radius:6px;
  padding:6px 8px;
  background:transparent;
  color:var(--fg-4);
  font-size:14px;
  line-height:20px;
  font-weight:500;
  text-align:left;
  cursor:default;
  user-select:none;
  outline:none;
  transition:background-color .12s ease;
}

.period-menu-item:hover,
.period-menu-item:focus-visible {
  background:var(--bg-a1);
}

.period-menu-item-inner {
  position:relative;
  z-index:1;
  display:flex;
  width:100%;
  align-items:center;
  justify-content:space-between;
  gap:8px;
}

.period-selected-dot {
  width:8px;
  height:8px;
  flex-shrink:0;
  border-radius:999px;
  background:var(--purple-4);
}


.performance-filter-dropdown {
  position:relative;
}

.filter-menu {
  position:absolute;
  z-index:80;
  top:calc(100% + 8px);
  right:0;
  width:180px;
  min-width:128px;
  overflow:hidden;
  border-radius:12px;
  background:var(--background);
  color:var(--fg-2);
  box-shadow:var(--shadow-3);
  transform-origin:top right;
  animation:periodMenuIn .15s ease both;
}

.filter-menu-group {
  padding:5px;
}

.filter-menu-label {
  padding:6px 8px 4px;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
  font-weight:500;
}

.filter-menu-item {
  position:relative;
  display:flex;
  width:100%;
  align-items:center;
  gap:8px;
  border-radius:6px;
  padding:6px 8px;
  background:transparent;
  color:var(--fg-4);
  font-size:14px;
  line-height:20px;
  font-weight:500;
  text-align:left;
  cursor:default;
  user-select:none;
  outline:none;
  transition:background-color .12s ease;
}

.filter-menu-item:hover,
.filter-menu-item:focus-visible {
  background:var(--bg-a1);
}

.filter-menu-item-inner {
  position:relative;
  z-index:1;
  display:flex;
  width:100%;
  align-items:center;
  gap:8px;
}

.filter-menu-item-label {
  flex:1;
  display:flex;
  align-items:center;
  gap:8px;
}

.filter-menu-icon {
  width:16px;
  height:16px;
  flex-shrink:0;
  color:var(--fg-2);
}

.filter-submenu {
  position:absolute;
  z-index:90;
  top:0;
  right:calc(100% + 8px);
  width:180px;
  overflow:hidden;
  border-radius:12px;
  background:var(--background);
  box-shadow:var(--shadow-3);
  animation:periodMenuIn .15s ease both;
}

.filter-submenu-group {
  padding:5px;
}

.filter-submenu-label {
  padding:6px 8px 4px;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
  font-weight:500;
}

.filter-selected-dot {
  width:8px;
  height:8px;
  flex-shrink:0;
  border-radius:999px;
  background:var(--purple-4);
}

@keyframes periodMenuIn {
  from {
    opacity:0;
    transform:translateY(-8px) scale(.95);
  }
  to {
    opacity:1;
    transform:translateY(0) scale(1);
  }
}

.pill-button {
  height:32px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:8px;
  padding:0 10px;
  border-radius:999px;
  background:var(--background);
  color:var(--fg-4);
  box-shadow:0px 1px 1px rgba(0,0,0,.08),0px 0px 0px 1px rgba(0,0,0,.05);
  font-size:14px;
  font-weight:500;
  white-space:nowrap;
  cursor:pointer;
  transition:all .15s var(--ease-out);
}

.pill-button:hover {
  box-shadow:0px 1px 1px rgba(0,0,0,.12),0px 0px 0px 1px rgba(0,0,0,.10);
}

.performance-summary-wrap {
  width:100%;
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:0 20px;
  display:flex;
  flex-direction:column;
  gap:24px;
}

.performance-summary {
  width:100%;
  display:flex;
  flex-direction:row;
  gap:24px;
  padding:32px 0;
}

.performance-summary-left,
.performance-summary-right {
  flex:1;
  min-width:0;
}

.performance-summary-left {
  display:flex;
  flex-direction:column;
  align-items:flex-start;
  gap:16px;
}

.performance-score-ring {
  position:relative;
  width:80px;
  height:80px;
  display:flex;
  align-items:center;
  justify-content:center;
}

.performance-score-ring svg {
  width:80px;
  height:80px;
}

.performance-score-number {
  position:absolute;
  inset:0;
  display:flex;
  align-items:center;
  justify-content:center;
  pointer-events:none;
  color:var(--fg-4);
  font-size:24px;
  line-height:32px;
  font-weight:500;
}

.performance-copy-group {
  display:flex;
  flex-direction:column;
  gap:8px;
}

.performance-title {
  margin:0;
  color:var(--fg-4);
  font-size:20px;
  line-height:28px;
  font-weight:500;
}

.performance-copy {
  max-width:288px;
  margin:0;
  color:var(--fg-3);
  font-size:14px;
  line-height:20px;
}

.performance-legend {
  display:flex;
  align-items:center;
  gap:16px;
  color:var(--fg-4);
  font-size:14px;
}

.performance-legend-item {
  display:flex;
  align-items:center;
  gap:6px;
  font-weight:500;
}

.performance-legend-dot {
  width:8px;
  height:8px;
  border-radius:999px;
}

.performance-summary-right {
  display:flex;
  flex-direction:column;
  gap:24px;
}

.performance-summary-right > p {
  margin:0;
  color:var(--fg-3);
  font-size:14px;
  line-height:20px;
}

.performance-markers {
  flex:1;
  display:grid;
  grid-template-columns:repeat(2,minmax(0,1fr));
  align-content:start;
  row-gap:16px;
  column-gap:32px;
  flex-shrink:0;
}

.performance-marker {
  display:flex;
  flex-shrink:0;
  flex-direction:column;
  gap:2px;
}

.performance-marker-label {
  width:max-content;
  color:var(--fg-3);
  font-size:14px;
  font-weight:500;
  text-decoration:underline dotted;
  text-underline-offset:2px;
}

.performance-marker-value {
  display:flex;
  align-items:center;
  gap:4px;
  color:var(--fg-4);
  font-size:14px;
  font-weight:500;
}

.performance-marker-dot {
  width:8px;
  height:8px;
  border-radius:999px;
  background:var(--green-4);
}

/* List controls live below the chart, like a separate People-style section */
.list-controls-wrap {
  width:100%;
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:0 20px;
  display:flex;
  flex-direction:column;
  gap:24px;
}

/* Visitors performance-style full-width chart */
.chart-shell {
  width:100%;
  height:400px;
  position:relative;
  margin-top:8px;
  margin-bottom:8px;
  overflow:hidden;
}

.chart-shell svg {
  width:100%;
  height:100%;
  display:block;
  overflow:visible;
}

.chart-fade-left,
.chart-fade-right {
  width:32px;
  position:absolute;
  top:0;
  bottom:0;
  pointer-events:none;
  background:color-mix(in srgb,var(--background) 1%,transparent);
  backdrop-filter:blur(24px);
  -webkit-backdrop-filter:blur(24px);
}

.chart-fade-left {
  left:0;
  mask:linear-gradient(to right,#000 0%,transparent 100%);
  -webkit-mask:linear-gradient(to right,#000 0%,transparent 100%);
}

.chart-fade-right {
  right:0;
  mask:linear-gradient(to left,#000 0%,transparent 100%);
  -webkit-mask:linear-gradient(to left,#000 0%,transparent 100%);
}

/* exact Visitors full-width list pattern */
.list-stack {
  display:flex;
  flex-direction:column;
  gap:32px;
}

.list-section {
  display:flex;
  flex-direction:column;
}

.section-heading {
  border:0;
  display:flex;
  flex-direction:column;
  align-items:center;
  margin-bottom:0;
}

.section-heading-inner {
  width:100%;
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:8px 20px;
  color:var(--fg-2);
  font-size:14px;
  font-weight:500;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:8px;
  box-shadow:inset 0 -1px 0 var(--bg-a1);
}

.campaign-row {
  position:relative;
  width:100%;
  height:40px;
  display:flex;
  align-items:center;
  justify-content:center;
  cursor:default;
}

.campaign-row:hover {
  background:transparent;
}

.campaign-row:hover .campaign-row-inner {
  background:var(--bg-a1);
}

.campaign-row-inner {
  position:relative;
  z-index:10;
  width:100%;
  height:100%;
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:0 20px;
  display:flex;
  align-items:center;
  justify-content:center;
  gap:16px;
  overflow:hidden;
}

.campaign-menu-wrap {
  position:relative;
  flex-shrink:0;
}

.campaign-menu-button {
  width:24px;
  height:24px;
  padding:0;
  border-radius:6px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  background:transparent;
  color:var(--fg-2);
  cursor:pointer;
  transition:background .12s var(--ease-out),color .12s var(--ease-out);
}

.campaign-menu-button:hover,
.campaign-menu-button[aria-expanded="true"] {
  background:var(--bg-a1);
  color:var(--fg-4);
}

.campaign-action-menu {
  position:fixed;
  z-index:9999;
  width:256px;
  min-width:128px;
  overflow:hidden;
  border-radius:12px;
  background:var(--background);
  color:var(--fg-2);
  box-shadow:var(--shadow-3);
  transform-origin:top right;
  animation:campaignMenuIn .15s var(--ease-out);
}

@keyframes campaignMenuIn {
  from {
    opacity:0;
    transform:translateY(-8px) scale(.95);
  }
  to {
    opacity:1;
    transform:translateY(0) scale(1);
  }
}

.campaign-action-menu.open-above {
  transform-origin:bottom right;
  animation-name:campaignMenuInAbove;
}

@keyframes campaignMenuInAbove {
  from {
    opacity:0;
    transform:translateY(8px) scale(.95);
  }
  to {
    opacity:1;
    transform:translateY(0) scale(1);
  }
}

.campaign-action-menu-group {
  padding:5px;
}

.campaign-action-menu-label {
  padding:6px 8px 4px;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
  font-weight:500;
}

.campaign-action-menu-item {
  position:relative;
  width:100%;
  min-height:32px;
  padding:6px 8px;
  border-radius:6px;
  display:flex;
  align-items:center;
  gap:8px;
  background:transparent;
  color:var(--fg-4);
  font-size:14px;
  line-height:20px;
  font-weight:500;
  text-align:left;
  cursor:default;
  user-select:none;
  outline:none;
  transition:background-color .12s var(--ease-out);
}

.campaign-action-menu-item:hover,
.campaign-action-menu-item:focus-visible {
  background:var(--bg-a1);
}

.campaign-action-menu-item.danger {
  color:#d92d20;
}

.campaign-action-menu-item:disabled {
  opacity:.5;
  cursor:not-allowed;
}

.campaign-action-menu-separator {
  height:1px;
  margin:4px 0;
  background:var(--bg-a1);
}

.campaign-primary {
  display:flex;
  flex:1;
  align-items:center;
  gap:8px;
  overflow:hidden;
}

.campaign-icon-wrap {
  width:42px;
  height:22px;
  display:flex;
  align-items:center;
  flex-shrink:0;
  position:relative;
}

.reddit-profile-avatar {
  width:22px;
  height:22px;
  border-radius:999px;
  position:absolute;
  top:0;
  object-fit:cover;
  background:var(--bg-3);
  border:2px solid var(--background);
  box-shadow:0 0 0 1px rgba(24,25,37,.06);
}

.reddit-profile-avatar:nth-child(1) { left:0; z-index:3; }
.reddit-profile-avatar:nth-child(2) { left:10px; z-index:2; }
.reddit-profile-avatar:nth-child(3) { left:20px; z-index:1; }

.campaign-name-wrap {
  flex:1;
  display:flex;
  align-items:center;
  gap:4px;
  overflow:hidden;
  flex-shrink:0;
}

.campaign-name {
  color:var(--fg-4);
  font-size:14px;
  font-weight:500;
  overflow:hidden;
  text-overflow:ellipsis;
  white-space:nowrap;
}

.campaign-row:hover .campaign-name {
  text-decoration:none;
}

.campaign-status-col {
  display:flex;
  flex:1;
  align-items:center;
  position:relative;
}

.status-pill {
  max-width:100%;
  height:24px;
  display:inline-flex;
  align-items:center;
  gap:4px;
  padding:0 10px 0 6px;
  border-radius:999px;
  background:var(--background);
  border:1px solid rgba(24,25,37,.10);
  background-clip:padding-box;
  color:var(--fg-2);
  font-size:12px;
  white-space:nowrap;
}

.status-pill.active {
  color:var(--fg-4);
}

.status-dot {
  width:8px;
  height:8px;
  border-radius:999px;
}

.status-dot.active {
  background:var(--green-4);
}

.status-dot.paused {
  background:var(--amber-4);
}

.campaign-leads {
  width:80px;
  flex-shrink:0;
  color:var(--fg-2);
  font-size:13px;
  font-weight:500;
}

.campaign-time {
  width:32px;
  flex-shrink:0;
  text-align:right;
  color:var(--fg-2);
  font-size:13px;
}

.empty-state {
  width:100%;
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:40px 20px;
  color:var(--fg-2);
  font-size:14px;
  text-align:center;
}

/* bottom nav */
.bottom-wrap {
  position:fixed;
  z-index:50;
  bottom:0;
  left:50%;
  transform:translateX(-50%);
  padding:0 20px 16px;
  max-width:100%;
}

.bottom-shell {
  width:254px;
  height:42px;
  min-height:42px;
  overflow:hidden;
  border-radius:20px;
  background:#14141f;
  box-shadow:var(--shadow-3);
  backdrop-filter:blur(12px);
  -webkit-backdrop-filter:blur(12px);
}

.bottom-nav {
  height:42px;
  padding:4px;
  display:flex;
  justify-content:center;
  align-items:center;
  gap:4px;
}

.nav-item {
  position:relative;
  min-width:36px;
  min-height:36px;
  padding:0 8px;
  display:flex;
  align-items:center;
  justify-content:center;
  color:#9192a1;
}

.nav-item.active {
  color:#eaeaeb;
}

.nav-item.live {
  color:#9580ff;
}

.nav-pill {
  position:absolute;
  inset:0;
  border-radius:999px;
  background:#333447;
}

.nav-content {
  position:relative;
  z-index:1;
  display:flex;
  align-items:center;
  gap:4px;
}

@media (max-width:767px) {
  .performance-summary {
    flex-direction:column;
  }

  .performance-markers {
    grid-template-columns:repeat(2,minmax(0,1fr));
  }

  .chart-shell {
    height:320px;
  }

  .controls-row {
    flex-direction:column;
    align-items:stretch;
  }

  .search-wrap {
    max-width:none;
  }

  .controls-right {
    justify-content:space-between;
  }

  .campaign-status-col {
    display:none;
  }

  .campaign-leads {
    width:64px;
  }
}
`;

const Chevron = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16" style={{ color:"var(--fg-2)", marginLeft:-2 }}>
    <path d="M4 9.5L8 13.5L12 9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M4 6.5L8 2.5L12 6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const Logo = () => (
  <svg className="logo" viewBox="0 0 32 32" fill="none">
    <path d="M16 3C27 3 31 10 31 16C31 22 27 29 16 29C5 29 1 22 1 16C1 10 5 3 16 3ZM15 9C11.134 9 8 12.134 8 16C8 19.866 11.134 23 15 23H17C20.866 23 24 19.866 24 16C24 12.134 20.866 9 17 9H15Z" fill="currentColor" />
  </svg>
);



const SearchIcon = () => (
  <svg width="14" height="14" fill="none" viewBox="0 0 16 16">
    <path d="M15 15L11.5013 11.5013M11.5013 11.5013C12.6145 10.3881 13.303 8.85018 13.303 7.15152C13.303 3.75413 10.5489 1 7.15152 1C3.75413 1 1 3.75413 1 7.15152C1 10.5489 3.75413 13.303 7.15152 13.303C8.85018 13.303 10.3881 12.6145 11.5013 11.5013Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const FilterIcon = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path d="M1 3H15M3 8H13M5 13H11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);





function RedditProfileImage({
  profile,
  className,
}: {
  profile: RedditProfile;
  className: string;
}) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [profile.avatarUrl]);

  const src =
    profile.avatarUrl && !imageFailed
      ? profile.avatarUrl
      : getRedditFallbackAvatar(profile.username || "reddit");

  return (
    <img
      src={src}
      alt={`u/${profile.username} avatar`}
      title={`u/${profile.username}`}
      className={className}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={() => setImageFailed(true)}
    />
  );
}

function CampaignRedditProfiles({
  profiles,
}: {
  profiles: RedditProfile[];
}) {
  const visible = profiles.slice(0, 3);

  return (
    <div
      className="campaign-icon-wrap"
      aria-label={`${visible.length} Reddit profiles`}
    >
      {visible.map((profile) => (
        <RedditProfileImage
          key={profile.id}
          profile={profile}
          className="reddit-profile-avatar"
        />
      ))}
    </div>
  );
}



const DashboardIcon = () => (
  <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
    <path d="M15 14H1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M15 10C10.5 10 12.5313 2 8 2C3.5 2 5.5 10 1 10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const PeopleIcon = () => (
  <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
    <path d="M8 15c3.866 0 7-3.134 7-7S11.866 1 8 1 1 4.134 1 8s3.134 7 7 7Z" stroke="currentColor" strokeWidth="1.5" />
    <path d="M5.29 9.4c.31 1.21 1.41 2.1 2.71 2.1s2.4-.89 2.71-2.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    <circle cx="5.55" cy="6.25" r="1.05" fill="currentColor" />
    <circle cx="10.45" cy="6.25" r="1.05" fill="currentColor" />
  </svg>
);

const PerformanceIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 16 16">
    <path d="M10.2703 6.48649L8.19668 10.4609M14.0541 10.8378H1.94595M12.9497 3.05026C10.2161.316581 5.78393.316581 3.05026 3.05026.316581 5.78391.316581 10.2161 3.05026 12.9497 5.78391 15.6834 10.2161 15.6834 12.9497 12.9497 15.6834 10.2161 15.6834 5.78393 12.9497 3.05026Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const FunnelIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 16 16">
    <path d="M1 15s1.5-2 3-2h4s2.5-2.5 4-2.5H15M4 13V3H8V13M4 3C2.5 3 1 1 1 1M8 3s2.5 2.5 4 2.5H15M12 5.5v5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const SettingsIcon = () => (
  <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
    <path d="M8 1c.437 0 .846.219 1.088.582l.432.648c.349.524.986.777 1.599.635l.533-.123c.45-.104.921.031 1.248.358.327.327.462.798.358 1.248l-.123.533c-.142.613.111 1.25.635 1.599l.648.432C14.781 7.154 15 7.563 15 8c0 .437-.219.846-.582 1.088l-.648.432c-.524.349-.777.986-.635 1.599l.123.533c.104.45-.031.921-.358 1.248-.327.327-.798.462-1.248.358l-.533-.123c-.613-.142-1.25.111-1.599.635l-.432.648C8.846 14.781 8.437 15 8 15c-.437 0-.846-.219-1.088-.582l-.432-.648c-.349-.524-.986-.777-1.599-.635l-.533.123c-.45.104-.921-.031-1.248-.358-.327-.327-.462-.798-.358-1.248l.123-.533c.142-.613-.111-1.25-.635-1.599l-.648-.432C1.219 8.846 1 8.437 1 8c0-.437.219-.846.582-1.088l.648-.432c.524-.349.777-.986.635-1.599l-.123-.533c-.104-.45.031-.921.358-1.248.327-.327.798-.462 1.248-.358l.533.123c.613.142 1.25-.111 1.599-.635l.432-.648C7.154 1.219 7.563 1 8 1Z" stroke="currentColor" strokeWidth="1.5" />
    <circle cx="8" cy="8" r="2.081" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);

const GlobeIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 16 16">
    <path d="M8 15c3.866 0 7-3.134 7-7s-3.134-7-7-7M8 15c-3.866 0-7-3.134-7-7s3.134-7 7-7M8 15c-1.776 0-3.216-3.134-3.216-7S6.224 1 8 1M8 15c1.776 0 3.216-3.134 3.216-7S9.776 1 8 1M14.811 8H1.189" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);



type CampaignPeriod =
  | "24 hours"
  | "7 days"
  | "30 days"
  | "6 months"
  | "12 months";

const CAMPAIGN_PERIODS: CampaignPeriod[] = [
  "24 hours",
  "7 days",
  "30 days",
  "6 months",
  "12 months",
];


type PerformanceFilterKey =
  | "Campaign"
  | "DM status"
  | "Reply status"
  | "Lead intent"
  | "Outcome";

const STATIC_PERFORMANCE_FILTERS: Array<{
  key: Exclude<PerformanceFilterKey, "Campaign">;
  options: string[];
}> = [
  {
    key: "DM status",
    options: ["All DMs", "Sent", "Queued", "Failed"],
  },
  {
    key: "Reply status",
    options: ["All replies", "Replied", "No reply"],
  },
  {
    key: "Lead intent",
    options: ["All intent", "High intent", "Medium intent", "Low intent"],
  },
  {
    key: "Outcome",
    options: ["All outcomes", "Interested", "Not interested", "Meeting booked"],
  },
];

function getPerformanceFilters(campaigns: Campaign[]): Array<{
  key: PerformanceFilterKey;
  options: string[];
}> {
  return [
    {
      key: "Campaign",
      options: [
        "All campaigns",
        ...campaigns.map((campaign) => campaign.name),
      ],
    },
    ...STATIC_PERFORMANCE_FILTERS,
  ];
}

const CampaignFilterIcon = () => (
  <svg className="filter-menu-icon" width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path d="M2 3.5H14M2 8H10M2 12.5H7" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
  </svg>
);

const StatusFilterIcon = () => (
  <svg className="filter-menu-icon" width="16" height="16" fill="none" viewBox="0 0 16 16">
    <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.25" />
    <path d="M5 8L7 10L11 6" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const SubredditFilterIcon = () => (
  <svg className="filter-menu-icon" width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path d="M8 15C11.866 15 15 11.866 15 8C15 4.13401 11.866 1 8 1M8 15C4.13401 15 1 11.866 1 8C1 4.13401 4.13401 1 8 1M8 15C6.22373 15 4.78378 11.866 4.78378 8C4.78378 4.13401 6.22373 1 8 1M8 15C9.77626 15 11.2162 11.866 11.2162 8C11.2162 4.13401 9.77626 1 8 1M14.8108 8H1.18919" stroke="currentColor" strokeWidth="1.25" />
  </svg>
);

const IntentFilterIcon = () => (
  <svg className="filter-menu-icon" width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path d="M8 2.5V1M11.5 4L12.6 2.9M12.5 8H14M4.5 4L3.4 2.9M3.5 8H2M8 14.5V11.5M5.4 9.8C4.8 9.2 4.5 8.4 4.5 7.5C4.5 5.57 6.07 4 8 4C9.93 4 11.5 5.57 11.5 7.5C11.5 8.4 11.2 9.2 10.6 9.8C10.15 10.25 9.85 10.75 9.7 11.5H6.3C6.15 10.75 5.85 10.25 5.4 9.8Z" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const OutcomeFilterIcon = () => (
  <svg className="filter-menu-icon" width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path d="M2 13.5L5.5 10L8 11.5L13.5 5.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M10.5 5.5H13.5V8.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const SmallChevronRight = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16" style={{ color: "var(--fg-2)" }}>
    <path d="M6 12L10 8L6 4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

function getPerformanceFilterIcon(key: PerformanceFilterKey) {
  switch (key) {
    case "Campaign":
      return <CampaignFilterIcon />;
    case "DM status":
      return <StatusFilterIcon />;
    case "Reply status":
      return <SubredditFilterIcon />;
    case "Lead intent":
      return <IntentFilterIcon />;
    case "Outcome":
      return <OutcomeFilterIcon />;
  }
}

function CampaignPerformanceTop({
  campaigns,
  period,
  setPeriod,
}: {
  campaigns: Campaign[];
  period: CampaignPeriod;
  setPeriod: React.Dispatch<React.SetStateAction<CampaignPeriod>>;
}) {
  const [periodOpen, setPeriodOpen] = useState(false);
  const periodDropdownRef = useRef<HTMLDivElement | null>(null);

  const [filterOpen, setFilterOpen] = useState(false);
  const [activeFilterMenu, setActiveFilterMenu] =
    useState<PerformanceFilterKey | null>(null);
  const [selectedPerformanceFilters, setSelectedPerformanceFilters] =
    useState<Partial<Record<PerformanceFilterKey, string>>>({});
  const filterDropdownRef = useRef<HTMLDivElement | null>(null);

  const performanceFilters = useMemo(
    () => getPerformanceFilters(campaigns),
    [campaigns],
  );

  useEffect(() => {
    if (!periodOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;

      if (
        periodDropdownRef.current &&
        !periodDropdownRef.current.contains(target)
      ) {
        setPeriodOpen(false);
      }

      if (
        filterDropdownRef.current &&
        !filterDropdownRef.current.contains(target)
      ) {
        setFilterOpen(false);
        setActiveFilterMenu(null);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPeriodOpen(false);
        setFilterOpen(false);
        setActiveFilterMenu(null);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [periodOpen, filterOpen]);

  const totalLeads = campaigns.reduce((sum, campaign) => sum + campaign.leads, 0);
  const totalSent = campaigns.reduce((sum, campaign) => sum + campaign.sent, 0);
  const totalReplies = campaigns.reduce((sum, campaign) => sum + campaign.replies, 0);
  const totalInterested = campaigns.reduce(
    (sum, campaign) => sum + campaign.interested,
    0,
  );
  const totalMeetings = campaigns.reduce(
    (sum, campaign) => sum + campaign.meetings,
    0,
  );

  const replyRate = totalSent > 0 ? (totalReplies / totalSent) * 100 : 0;
  const interestedRate =
    totalReplies > 0 ? (totalInterested / totalReplies) * 100 : 0;

  const score = Math.round(replyRate);
  const ringRadius = 36;
  const circumference = 2 * Math.PI * ringRadius;
  const progress = Math.max(0, Math.min(score / 100, 1));
  const dashOffset = circumference * (1 - progress);

  return (
    <>
      <div className="performance-controls-wrap">
        <div className="performance-controls-row">
          <button className="pill-button">
            Reply rate
            <Chevron />
          </button>

          <div className="performance-controls-right">
            <div
              className="performance-period-dropdown"
              ref={periodDropdownRef}
            >
              <button
                type="button"
                className="pill-button"
                aria-haspopup="menu"
                aria-expanded={periodOpen}
                onClick={() => setPeriodOpen((open) => !open)}
              >
                {period}
                <Chevron />
              </button>

              {periodOpen ? (
                <div
                  className="period-menu"
                  role="menu"
                  aria-label="Period"
                >
                  <div className="period-menu-group" role="group">
                    <div className="period-menu-label">
                      Period
                    </div>

                    {CAMPAIGN_PERIODS.map((option) => {
                      const selected = option === period;

                      return (
                        <button
                          type="button"
                          role="menuitem"
                          key={option}
                          className="period-menu-item"
                          onClick={() => {
                            setPeriod(option);
                            setPeriodOpen(false);
                          }}
                        >
                          <span className="period-menu-item-inner">
                            <span>{option}</span>

                            {selected ? (
                              <span className="period-selected-dot" />
                            ) : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>

            <div
              className="performance-filter-dropdown"
              ref={filterDropdownRef}
            >
              <button
                type="button"
                className="round-button"
                aria-label="Filter performance"
                aria-haspopup="menu"
                aria-expanded={filterOpen}
                onClick={() => {
                  setFilterOpen((open) => !open);
                  setActiveFilterMenu(null);
                }}
              >
                <FilterIcon />
              </button>

              {filterOpen ? (
                <div
                  className="filter-menu"
                  role="menu"
                  aria-label="Filter DMs by"
                >
                  <div className="filter-menu-group" role="group">
                    <div className="filter-menu-label">
                      Filter DMs by
                    </div>

                    {performanceFilters.map((item) => (
                      <button
                        type="button"
                        role="menuitem"
                        key={item.key}
                        className="filter-menu-item"
                        onMouseEnter={() => setActiveFilterMenu(item.key)}
                        onClick={() =>
                          setActiveFilterMenu((current) =>
                            current === item.key ? null : item.key,
                          )
                        }
                      >
                        <span className="filter-menu-item-inner">
                          <span className="filter-menu-item-label">
                            {getPerformanceFilterIcon(item.key)}
                            {item.key}
                          </span>

                          <SmallChevronRight />
                        </span>
                      </button>
                    ))}
                  </div>

                  {activeFilterMenu ? (
                    <div
                      className="filter-submenu"
                      role="menu"
                      aria-label={activeFilterMenu}
                    >
                      <div className="filter-submenu-group">
                        <div className="filter-submenu-label">
                          {activeFilterMenu}
                        </div>

                        {performanceFilters.find(
                          (item) => item.key === activeFilterMenu,
                        )?.options.map((option) => {
                          const selected =
                            selectedPerformanceFilters[activeFilterMenu] ===
                            option;

                          return (
                            <button
                              type="button"
                              role="menuitem"
                              key={option}
                              className="filter-menu-item"
                              onClick={() => {
                                setSelectedPerformanceFilters((current) => ({
                                  ...current,
                                  [activeFilterMenu]: option,
                                }));
                                setFilterOpen(false);
                                setActiveFilterMenu(null);
                              }}
                            >
                              <span className="filter-menu-item-inner">
                                <span>{option}</span>

                                {selected ? (
                                  <span className="filter-selected-dot" />
                                ) : null}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      <div className="performance-summary-wrap">
        <div className="performance-summary">
          <div className="performance-summary-left">
            <div className="performance-score-ring">
              <svg viewBox="0 0 80 80" aria-hidden="true">
                <circle
                  cx="40"
                  cy="40"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--bg-3)"
                  strokeWidth="8"
                />
                <circle
                  cx="40"
                  cy="40"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--green-4)"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                  transform="rotate(-90 40 40)"
                  style={{ transition: "stroke-dashoffset 300ms ease-out" }}
                />
              </svg>

              <div className="performance-score-number">{score}%</div>
            </div>

            <div className="performance-copy-group">
              <h1 className="performance-title">Strong</h1>
              <p className="performance-copy">
                {totalReplies} people replied from {totalSent} messages sent.
                Bantico is turning outreach into real conversations.
              </p>
            </div>

            <div className="performance-legend">
              <div className="performance-legend-item">
                <span
                  className="performance-legend-dot"
                  style={{ background: "var(--green-4)" }}
                />
                Replies
              </div>

              <div className="performance-legend-item">
                <span
                  className="performance-legend-dot"
                  style={{ background: "var(--purple-4)" }}
                />
                Interested
              </div>
            </div>
          </div>

          <div className="performance-summary-right">
            <p>
              Campaign performance shows how Bantico moves people from discovery
              to qualified customer conversations across your active outreach.
            </p>

            <div className="performance-markers">
              <div className="performance-marker">
                <span className="performance-marker-label">Leads found</span>
                <span className="performance-marker-value">
                  {totalLeads}
                  <span className="performance-marker-dot" />
                </span>
              </div>

              <div className="performance-marker">
                <span className="performance-marker-label">DMs sent</span>
                <span className="performance-marker-value">
                  {totalSent}
                  <span className="performance-marker-dot" />
                </span>
              </div>

              <div className="performance-marker">
                <span className="performance-marker-label">Replies</span>
                <span className="performance-marker-value">
                  {totalReplies}
                  <span className="performance-marker-dot" />
                </span>
              </div>

              <div className="performance-marker">
                <span className="performance-marker-label">Interested</span>
                <span className="performance-marker-value">
                  {totalInterested}
                  <span className="performance-marker-dot" />
                </span>
              </div>

              <div className="performance-marker">
                <span className="performance-marker-label">Meetings</span>
                <span className="performance-marker-value">
                  {totalMeetings}
                  <span className="performance-marker-dot" />
                </span>
              </div>

              <div className="performance-marker">
                <span className="performance-marker-label">Interest rate</span>
                <span className="performance-marker-value">
                  {Math.round(interestedRate)}%
                  <span className="performance-marker-dot" />
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}


function PauseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M5 3.25V12.75M11 3.25V12.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M5.25 3.5L12.25 8L5.25 12.5V3.5Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/>
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.5 4.5H12.5M6 4.5V2.75H10V4.5M5 6.5V12M8 6.5V12M11 6.5V12M4.25 4.5L4.75 13.25H11.25L11.75 4.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}


type DeleteCampaignModalProps = {
  open: boolean;
  campaignName?: string | null;
  loading?: boolean;
  onClose: () => void;
  onDelete: () => void | Promise<void>;
};

const BRAND_RED = "#FF3B30";

function SoftButton({
  children,
  onClick,
  disabled = false,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="select-none flex h-11 w-full items-center justify-center gap-2 rounded-full bg-black/[0.04] px-5 text-sm font-medium text-[#666666] transition-all hover:bg-black/[0.07] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
    >
      {children}
    </button>
  );
}

function TapAgainDeleteButton({
  onComplete,
  disabled = false,
  loading = false,
}: {
  onComplete: () => void;
  disabled?: boolean;
  loading?: boolean;
}) {
  const RESET_MS = 1800;
  const REQUIRED_TAPS = 3;

  const resetTimerRef = React.useRef<number | null>(null);
  const [tapCount, setTapCount] = React.useState(1);

  const progress = Math.min((tapCount / REQUIRED_TAPS) * 100, 100);
  const rightClip = `${100 - progress}%`;

  const clearTimers = React.useCallback(() => {
    if (resetTimerRef.current) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }

  }, []);

  const scheduleReset = React.useCallback(() => {
    if (resetTimerRef.current) {
      window.clearTimeout(resetTimerRef.current);
    }

    resetTimerRef.current = window.setTimeout(() => {
      setTapCount(1);
      resetTimerRef.current = null;
    }, RESET_MS);
  }, []);

  React.useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  React.useEffect(() => {
    if (!loading) return;
    clearTimers();
  }, [clearTimers, loading]);

  React.useEffect(() => {
    if (!loading) {
      setTapCount(1);
    }
  }, [loading]);

  function handleClick() {
    if (disabled || loading) return;

    const nextCount = Math.min(tapCount + 1, REQUIRED_TAPS);
    setTapCount(nextCount);

    if (nextCount >= REQUIRED_TAPS) {
      clearTimers();
      onComplete();
      return;
    }

    scheduleReset();
  }

  const label = loading
    ? "Deleting..."
    : tapCount >= REQUIRED_TAPS - 1
      ? "Delete campaign"
      : "Tap again";

  return (
    <button
      type="button"
      disabled={disabled || loading}
      onClick={handleClick}
      className="relative flex h-11 w-full cursor-pointer select-none items-center justify-center overflow-hidden rounded-full bg-[#FFE9E7] px-5 text-sm font-medium text-[#D93025] transition-all active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
    >
      <div
        className="absolute bottom-0 left-0 top-0 rounded-full transition-[width] duration-200 ease-out"
        style={{
          width: `${progress}%`,
          background: BRAND_RED,
        }}
      />

      <span
        className="absolute inset-0 z-20 flex items-center justify-center text-white transition-[clip-path] duration-200 ease-out"
        style={{
          clipPath: `inset(0px ${rightClip} 0px 0px)`,
          WebkitClipPath: `inset(0px ${rightClip} 0px 0px)`,
        }}
      >
        {loading ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : null}
        {label}
      </span>

      <span className="relative z-10 flex items-center justify-center">
        {loading ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : null}
        {label}
      </span>
    </button>
  );
}

function DeleteCampaignModal({
  open,
  campaignName,
  loading = false,
  onClose,
  onDelete,
}: DeleteCampaignModalProps) {
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth =
      window.innerWidth - document.documentElement.clientWidth;

    setMounted(true);
    document.body.style.overflow = "hidden";

    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !loading) {
        onClose();
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      setMounted(false);
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [loading, onClose, open]);

  if (!open || !mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999999]"
      onPointerDownCapture={(event) => {
        event.stopPropagation();
      }}
      onPointerUpCapture={(event) => {
        event.stopPropagation();
      }}
      onClickCapture={(event) => {
        event.stopPropagation();
      }}
      onClick={(event) => {
        event.stopPropagation();
      }}
      onMouseDown={(event) => {
        event.stopPropagation();

        if (
          !loading &&
          event.target === event.currentTarget
        ) {
          onClose();
        }
      }}
    >
      <div
        className="absolute inset-0 bg-black/15 backdrop-blur-[2px]"
        onMouseDown={(event) => {
          event.preventDefault();
          event.stopPropagation();

          if (!loading) {
            onClose();
          }
        }}
      />

      <div className="absolute inset-0 overflow-y-auto">
        <div className="flex min-h-[100dvh] w-full items-center justify-center px-4 py-8">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-campaign-title"
            className="grid w-full max-w-[360px] gap-4 rounded-3xl bg-white shadow-[0_16px_45px_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.06)] outline-none"
            onMouseDown={(event) => {
              event.stopPropagation();
            }}
          >
            <div className="flex flex-col items-center gap-2.5 px-6 pb-0 pt-6 text-center">
              <span className="flex h-6 items-center justify-center rounded-full bg-black/[0.04] px-2 text-sm font-medium text-[#999999]">
                Delete campaign
              </span>

              <h2
                id="delete-campaign-title"
                className="text-center text-xl font-medium leading-tight text-[#181925]"
              >
                You are about to delete this campaign
              </h2>

              <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                <strong className="font-medium text-[#181925]">
                  This action cannot be undone.
                </strong>{" "}
                The campaign will be permanently removed.
              </p>

              {campaignName ? (
                <div className="mt-1 max-w-[280px] truncate rounded-full bg-black/[0.04] px-3 py-1 text-sm font-medium text-[#666666]">
                  {campaignName}
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-3 px-6 pb-6 sm:grid-cols-2">
              <SoftButton onClick={onClose} disabled={loading}>
                Cancel
              </SoftButton>

              <TapAgainDeleteButton
                onComplete={() => void onDelete()}
                disabled={loading}
                loading={loading}
              />
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function CampaignRow({
  campaign,
  profiles,
  workspaceContext,
  openMenuAbove = false,
}: {
  campaign: Campaign;
  profiles: RedditProfile[];
  workspaceContext: BanticoWorkspaceContext;
  openMenuAbove?: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
  const [saving, setSaving] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;

    const closeMenu = (event: MouseEvent) => {
      const target = event.target as Node;

      if (
        menuButtonRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }

      setMenuOpen(false);
    };

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };

    window.addEventListener("mousedown", closeMenu);
    window.addEventListener("keydown", closeOnEscape);

    return () => {
      window.removeEventListener("mousedown", closeMenu);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);

  const toggleMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();

    const rect = event.currentTarget.getBoundingClientRect();

    const menuHeight = 118;

    setMenuPosition({
      top: openMenuAbove
        ? Math.max(8, rect.top - menuHeight - 8)
        : rect.bottom + 8,
      left: Math.max(
        8,
        Math.min(rect.right - 256, window.innerWidth - 264),
      ),
    });

    setMenuOpen((current) => !current);
  };

  const campaignRef = () =>
    doc(
      db,
      "Organisation",
      workspaceContext.organisationId,
      "WorkSpace",
      workspaceContext.workspaceId,
      "Campaigns",
      campaign.id,
    );

  const toggleCampaignStatus = async (
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    event.preventDefault();
    event.stopPropagation();

    if (saving) return;

    setSaving(true);

    try {
      const nextActive = campaign.status !== "active";

      await updateDoc(campaignRef(), {
        status: nextActive ? "active" : "paused",
        active: nextActive,
        automationEnabled: nextActive,
        outreachEnabled: nextActive,
        updatedAt: serverTimestamp(),
      });

      setMenuOpen(false);
    } catch (error) {
      console.error("Could not update campaign status:", error);
    } finally {
      setSaving(false);
    }
  };

  const openDeleteCampaignModal = (
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    event.preventDefault();
    event.stopPropagation();

    if (saving || deleting) return;

    setMenuOpen(false);
    setDeleteModalOpen(true);
  };

  const deleteCampaign = async () => {
    if (deleting) return;

    setDeleting(true);

    try {
      const assignedLeads = await getDocs(
        firestoreQuery(
          collection(
            getWorkspaceRef(workspaceContext),
            "Leads",
          ),
          where("campaignId", "==", campaign.id),
        ),
      );

      if (!assignedLeads.empty) {
        const batch = writeBatch(db);

        assignedLeads.docs.forEach((leadDocument) => {
          batch.update(leadDocument.ref, {
            campaignId: null,
            outreachStatus: "not_started",
            updatedAt: serverTimestamp(),
          });
        });

        await batch.commit();
      }

      await deleteDoc(campaignRef());
      setDeleteModalOpen(false);
    } catch (error) {
      console.error("Could not delete campaign:", error);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <div
        className="campaign-row"
      >
      <div className="campaign-row-inner">
        <div className="campaign-primary">
          <CampaignRedditProfiles profiles={profiles} />

          <div className="campaign-name-wrap">
            <h2 className="campaign-name">{campaign.name}</h2>
          </div>
        </div>

        <div className="campaign-status-col">
          <span className={`status-pill ${campaign.status}`}>
            <span className={`status-dot ${campaign.status}`} />
            <span>{campaign.status === "active" ? "Active" : "Paused"}</span>
          </span>
        </div>

        <span className="campaign-leads">
          {campaign.leads} leads
        </span>

        <span className="campaign-time">
          {campaign.lastActive}
        </span>

        <div className="campaign-menu-wrap">
          <button
            ref={menuButtonRef}
            type="button"
            className="campaign-menu-button"
            aria-label={`Actions for ${campaign.name}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={toggleMenu}
          >
            <EllipsisVertical size={16} strokeWidth={1.5} />
          </button>

          {menuOpen && typeof document !== "undefined"
            ? createPortal(
                <div
                  ref={menuRef}
                  role="menu"
                  className={`campaign-action-menu ${openMenuAbove ? "open-above" : ""}`}
                  style={{
                    top: menuPosition.top,
                    left: menuPosition.left,
                  }}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                >
                  <div className="campaign-action-menu-group">
                    <div className="campaign-action-menu-label">
                      Campaign actions
                    </div>

                    <button
                      type="button"
                      role="menuitem"
                      className="campaign-action-menu-item"
                      disabled={saving}
                      onClick={toggleCampaignStatus}
                    >
                      {campaign.status === "active" ? <PauseIcon /> : <PlayIcon />}
                      <span>
                        {campaign.status === "active"
                          ? "Pause campaign"
                          : "Resume campaign"}
                      </span>
                    </button>

                    <div className="campaign-action-menu-separator" />

                    <button
                      type="button"
                      role="menuitem"
                      className="campaign-action-menu-item danger"
                      disabled={saving || deleting}
                      onClick={openDeleteCampaignModal}
                    >
                      <TrashIcon />
                      <span>Delete campaign</span>
                    </button>
                  </div>
                </div>,
                document.body,
              )
            : null}
        </div>
      </div>
    </div>

      <DeleteCampaignModal
        open={deleteModalOpen}
        campaignName={campaign.name}
        loading={deleting}
        onClose={() => {
          if (!deleting) {
            setDeleteModalOpen(false);
          }
        }}
        onDelete={deleteCampaign}
      />
    </>
  );
}

function campaignPeriodToTimeline(
  period: CampaignPeriod,
): "today" | "7 days" | "30 days" | "90 days" | "12 months" {
  switch (period) {
    case "24 hours":
      return "today";
    case "7 days":
      return "7 days";
    case "30 days":
      return "30 days";
    case "6 months":
      return "90 days";
    case "12 months":
      return "12 months";
  }
}

export default function CampaignsPage() {
  const [query, setQuery] = useState("");
  const [period, setPeriod] = useState<CampaignPeriod>("24 hours");
  const [filter, setFilter] = useState<"all" | CampaignStatus>("all");
  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [redditProfiles, setRedditProfiles] = useState<RedditProfile[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [campaignLeadProfiles, setCampaignLeadProfiles] =
    useState<CampaignLeadProfile[]>([]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUserId(user?.uid ?? null);
      setWorkspaceContext(null);
      setRedditProfiles([]);
      setCampaigns([]);
      setCampaignLeadProfiles([]);

      if (!user) return;

      void resolveWorkspaceContext(user)
        .then((context) => {
          setWorkspaceContext(context);

          // Use the same Zernio sync used by Bantico's Reddit Chats page.
          void callRedditChatSync(user, context).catch((error) => {
            console.error("Could not sync Reddit profiles from Zernio:", error);
          });
        })
        .catch((error) => {
          console.error("Could not resolve Bantico workspace:", error);
        });
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!currentUserId || !workspaceContext) {
      return;
    }

    const chatsReference = collection(
      getWorkspaceRef(workspaceContext),
      "redditChats",
    );

    return onSnapshot(
      chatsReference,
      (snapshot) => {
        const profiles = snapshot.docs
          .map(mapRedditProfileDocument)
          .filter((profile) => !isRedditSystemProfile(profile))
          .sort(
            (first, second) =>
              second.lastActivityAt - first.lastActivityAt ||
              first.id.localeCompare(second.id),
          );

        setRedditProfiles(profiles);
      },
      (error) => {
        console.error("Could not load Reddit profiles:", error);
      },
    );
  }, [
    currentUserId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!currentUserId || !workspaceContext) {
      setCampaigns([]);
      return;
    }

    const campaignsReference = collection(
      getWorkspaceRef(workspaceContext),
      "Campaigns",
    );

    return onSnapshot(
      campaignsReference,
      (snapshot) => {
        const nextCampaigns = snapshot.docs
          .map(mapCampaignDocument)
          .sort(
            (first, second) =>
              second.updatedAtMs - first.updatedAtMs ||
              first.name.localeCompare(second.name),
          );

        setCampaigns(nextCampaigns);
      },
      (error) => {
        console.error("Could not load real Bantico campaigns:", error);
        setCampaigns([]);
      },
    );
  }, [
    currentUserId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!currentUserId || !workspaceContext) {
      setCampaignLeadProfiles([]);
      return;
    }

    const leadsReference = collection(
      getWorkspaceRef(workspaceContext),
      "Leads",
    );

    return onSnapshot(
      leadsReference,
      (snapshot) => {
        const profiles = snapshot.docs
          .map(mapCampaignLeadDocument)
          .filter(Boolean) as CampaignLeadProfile[];

        setCampaignLeadProfiles(profiles);
      },
      (error) => {
        console.error("Could not load campaign lead profiles:", error);
        setCampaignLeadProfiles([]);
      },
    );
  }, [
    currentUserId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  const profilesForCampaign = (campaignId: string) => {
    return campaignLeadProfiles
      .filter((profile) => profile.campaignId === campaignId)
      .sort(
        (first, second) =>
          second.lastActivityAt - first.lastActivityAt,
      )
      .slice(0, 3)
      .map((leadProfile) => {
        const chatProfile = redditProfiles.find(
          (profile) =>
            profile.username.toLowerCase() ===
            leadProfile.username.toLowerCase(),
        );

        return {
          ...leadProfile,
          avatarUrl:
            leadProfile.avatarUrl ||
            chatProfile?.avatarUrl,
        };
      });
  };

  const visibleCampaigns = useMemo(() => {
    const q = query.trim().toLowerCase();

    return campaigns.filter((campaign) => {
      const matchesFilter =
        filter === "all" || campaign.status === filter;

      const matchesQuery =
        !q ||
        campaign.name.toLowerCase().includes(q) ||
        campaign.description.toLowerCase().includes(q);

      return matchesFilter && matchesQuery;
    });
  }, [campaigns, query, filter]);

  const active = visibleCampaigns.filter((campaign) => campaign.status === "active");
  const paused = visibleCampaigns.filter((campaign) => campaign.status === "paused");

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: css }} />

      <div className="v-page">
        <div className="v-root">

          <main className="page-body">
            <CampaignPerformanceTop
              campaigns={campaigns}
              period={period}
              setPeriod={setPeriod}
            />

            <Charts timeline={campaignPeriodToTimeline(period)} />

            <div className="list-controls-wrap">
              <div className="controls-row">
                <div className="search-slot">
                  <div className="search-wrap">
                    <span className="search-icon">
                      <SearchIcon />
                    </span>

                    <input
                      className="search-input"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder=""
                      aria-label="Search campaigns"
                    />
                  </div>
                </div>

                <div className="controls-right">
                  <div className="segment">
                    <button
                      className={filter === "all" ? "active" : ""}
                      onClick={() => setFilter("all")}
                    >
                      All
                    </button>

                    <button
                      className={filter === "active" ? "active" : ""}
                      onClick={() => setFilter("active")}
                    >
                      Active
                    </button>

                    <button
                      className={filter === "paused" ? "active" : ""}
                      onClick={() => setFilter("paused")}
                    >
                      Paused
                    </button>
                  </div>

                  <button className="round-button" aria-label="Filter campaigns">
                    <FilterIcon />
                  </button>
                </div>
              </div>
            </div>

            <div className="list-stack">
              {active.length > 0 && (
                <section className="list-section">
                  <div className="section-heading">
                    <div className="section-heading-inner">
                      <span>Recently active</span>
                    </div>
                  </div>

                  {active.map((campaign, index) => (
                    <CampaignRow
                      key={campaign.id}
                      campaign={campaign}
                      profiles={profilesForCampaign(campaign.id)}
                      workspaceContext={workspaceContext!}
                      openMenuAbove={
                        paused.length === 0 &&
                        index === active.length - 1
                      }
                    />
                  ))}
                </section>
              )}

              {paused.length > 0 && (
                <section className="list-section">
                  <div className="section-heading">
                    <div className="section-heading-inner">
                      <span>Paused</span>
                    </div>
                  </div>

                  {paused.map((campaign, index) => (
                    <CampaignRow
                      key={campaign.id}
                      campaign={campaign}
                      profiles={profilesForCampaign(campaign.id)}
                      workspaceContext={workspaceContext!}
                      openMenuAbove={index === paused.length - 1}
                    />
                  ))}
                </section>
              )}

              {visibleCampaigns.length === 0 && (
                <div className="empty-state">
                  No campaigns found
                </div>
              )}
            </div>
          </main>
        </div>
      </div>
    </>
  );
}
