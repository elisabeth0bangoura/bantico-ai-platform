"use client";



import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {

  collection,

  onSnapshot,

  type DocumentData,

  type QueryDocumentSnapshot,

} from "firebase/firestore";

import {

  getFunctions,

  httpsCallable,

} from "firebase/functions";

import {

  ChevronDown,


  Layers3,

  MessageCircle,

  Play,


  Square,


} from "lucide-react";



import { db } from "@/lib/firebaseClient";

import {
  ADMIN_MODE_KEY,
  ADMIN_ORGANISATION_ID_KEY,
  ADMIN_WORKSPACE_ID_KEY,
  WORKSPACE_CHANGE_EVENT,
  useWorkspace,
} from "../../WorkspaceContext";



type Platform = "linkedin" | "reddit" | "x";

type Intent = "High intent" | "Good fit" | "New";



type OpportunityComment = {

  id: string;

  avatar: string;

  username: string;

  age: string;

  text: string;

  likes: number;

  createdAtMs: number;

};



type OpportunityItem = {

  id: string;

  documentId: string;

  platform: Platform;

  title: string;

  excerpt: string;

  category: string;

  intent: Intent;

  highIntent: boolean;

  matchScore: number;

  profileAvatars: string[];

  age: string;

  discoveredAtMs: number;

  sourceUrl: string;

  author: string;

  commentCount: number;

  comments: OpportunityComment[];

  sourceKind: "post" | "profile" | "conversation";

};



const BRAND_LOGOS: Record<Platform, string> = {

  linkedin: "https://cdn.brandfetch.io/linkedin.com/w/64/h/64",

  reddit: "https://cdn.brandfetch.io/reddit.com/w/64/h/64",

  x: "https://cdn.brandfetch.io/x.com/w/64/h/64",

};



function cleanString(value: unknown): string {

return typeof value === "string" ? value.trim() : "";

}



function cleanStringArray(value: unknown): string[] {

  if (!Array.isArray(value)) return [];



return value

    .map((item) => cleanString(item))

    .filter(Boolean);

}



function numberValue(value: unknown): number {

const number = Number(value);

return Number.isFinite(number) ? number : 0;

}



function toMillis(value: unknown): number {

  if (!value) return 0;



  if (typeof value === "number") {

return value < 10_000_000_000

      ? value * 1000

      : value;

  }



  if (value instanceof Date) {

return value.getTime();

  }



  if (typeof value === "object") {

const objectValue = value as {

      toMillis?: () => number;

      seconds?: number;

      _seconds?: number;

    };



    if (typeof objectValue.toMillis === "function") {

return objectValue.toMillis();

    }



const seconds =

      objectValue.seconds ??

      objectValue._seconds;



    if (typeof seconds === "number") {

return seconds * 1000;

    }

  }



return 0;

}



function normalizePlatform(value: unknown): Platform | "" {

const raw = cleanString(value).toLowerCase();



  if (

    raw === "linkedin" ||

    raw.includes("linkedin")

  ) {

return "linkedin";

  }



  if (

    raw === "reddit" ||

    raw.includes("reddit")

  ) {

return "reddit";

  }



  if (

    raw === "x" ||

    raw === "twitter" ||

    raw.includes("twitter") ||

    raw.includes("x.com")

  ) {

return "x";

  }



return "";

}



function formatAge(timestampMs: number): string {

  if (!timestampMs) return "";



const difference = Math.max(

    0,

    Date.now() - timestampMs,

  );



const minutes = Math.floor(

    difference / 60_000,

  );



  if (minutes < 1) return "now";

  if (minutes < 60) {

return `${minutes} min. ago`;

  }



const hours = Math.floor(

    minutes / 60,

  );



  if (hours < 24) {

return `${hours} hr. ago`;

  }



const days = Math.floor(

    hours / 24,

  );



  if (days < 30) {

return `${days}d ago`;

  }



return new Date(timestampMs).toLocaleDateString(

    undefined,

    {

      month: "short",

      day: "numeric",

    },

  );

}



function intentFromScore(

  score: number,

  storedIntent?: unknown,

): Intent {

const intent = cleanString(

    storedIntent,

  ).toLowerCase();



  if (

    intent.includes("high") ||

    intent.includes("strong")

  ) {

return "High intent";

  }



  if (

    intent.includes("good") ||

    intent.includes("problem aware") ||

    intent.includes("relevant")

  ) {

return "Good fit";

  }



  if (score >= 90) {

return "High intent";

  }



  if (score >= 75) {

return "Good fit";

  }



return "New";

}



function normalizeUrl(

  value: unknown,

  platform: Platform,

): string {

const url = cleanString(value);



  if (!url) return "";



  if (/^https?:\/\//i.test(url)) {

return url;

  }



  if (

    platform === "reddit" &&

    url.startsWith("/")

  ) {

return `https://www.reddit.com${url}`;

  }



return url;

}



function mapStoredComments(

  value: unknown,

  fallbackAge: string,

): OpportunityComment[] {

  if (!Array.isArray(value)) {

return [];

  }



return value

    .map((raw, index) => {

      if (

        !raw ||

        typeof raw !== "object"

      ) {

return null;

      }



const data = raw as Record<

        string,

        unknown

      >;



const text =

        cleanString(

          data.text ||

            data.body ||

            data.content ||

            data.message,

        );



      if (!text) return null;



const createdAtMs =

        toMillis(

          data.createdAtMs ||

            data.createdAt ||

            data.createdUtc ||

            data.created_utc ||

            data.timestamp ||

            data.postedAt,

        );



return {

        id:

          cleanString(

            data.id ||

              data.commentId ||

              data.zernioCommentId,

          ) || `comment-${index}`,

        avatar:

          cleanString(

            data.avatarUrl ||

              data.authorAvatarUrl ||

              data.profileImageUrl ||

              data.profilePictureUrl,

          ),

        username:

          cleanString(

            data.username ||

              data.author ||

              data.displayName ||

              data.name,

          ) || "User",

        age:

          formatAge(createdAtMs) ||

          fallbackAge,

        text,

        likes:

          numberValue(

            data.likes ||

              data.likeCount ||

              data.score ||

              data.ups,

          ),

        createdAtMs,

      } satisfies OpportunityComment;

    })

    .filter(

      (

        comment,

      ): comment is OpportunityComment =>

        comment !== null,

    );

}



function collectRealAvatars(

  data: Record<string, unknown>,

  comments: OpportunityComment[],

): string[] {

const direct = [

...cleanStringArray(

      data.profileAvatars,

    ),

...cleanStringArray(

      data.commentAvatars,

    ),

    cleanString(

      data.avatarUrl ||

        data.authorAvatarUrl ||

        data.profileImageUrl ||

        data.profilePictureUrl ||

        data.pictureUrl,

    ),

...comments.map(

      (comment) => comment.avatar,

    ),

  ].filter(Boolean);



return [

...new Set(direct),

  ].slice(0, 3);

}



function categoryFromOpportunity(
  data: Record<string, unknown>,
): string {
  const subreddit = cleanString(
    data.subreddit,
  );

  if (subreddit) {
    return subreddit.startsWith("r/")
      ? subreddit
      : `r/${subreddit}`;
  }

  const matchedQueries =
    cleanStringArray(
      data.matchedQueries,
    );

  return (
    matchedQueries[0] ||
    cleanString(
      data.targetSegment ||
        data.companyIndustry ||
        data.industry ||
        data.category,
    )
  );
}



function mapOpportunityDocument(

  snapshot: QueryDocumentSnapshot<DocumentData>,

): OpportunityItem | null {

const data =

    snapshot.data() as Record<

      string,

      unknown

    >;



const platform =

    normalizePlatform(

      data.platform ||

        data.sourcePlatform ||

        data.channel,

    );



  if (!platform) return null;



const discoveredAtMs =

    toMillis(

      data.lastFoundAt ||

        data.discoveredAt ||

        data.foundAt ||

        data.createdAt ||

        data.updatedAt ||

        data.createdUtc,

    );



const age =

    formatAge(discoveredAtMs);



const comments =

    mapStoredComments(

      data.comments,

      age,

    );



const score =

    Math.max(

      0,

      Math.min(

        100,

        numberValue(

          data.matchScore ||

            data.relevanceScore ||

            data.opportunityMatchScore ||

            data.score,

        ),

      ),

    );



const storedIntent =

    data.intent ||

    data.opportunityIntent ||

    data.intentLevel;



const intent =

    intentFromScore(

      score,

      storedIntent,

    );



const intentLevel =

    cleanString(

      data.intentLevel,

    ).toLowerCase();



// Prefer the backend's explicit highIntent classification. Older stored

// opportunities may not have the field yet, so keep a compatibility

// fallback until they are refreshed by discovery.

const highIntent =

    typeof data.highIntent === "boolean"

      ? data.highIntent

      : intentLevel

        ? intentLevel === "high" ||

          intentLevel === "high_intent" ||

          intentLevel === "high intent"

        : intent === "High intent";



const title =

    cleanString(

      data.title ||

        data.postTitle ||

        data.sourceTitle ||

        data.headline ||

        data.subject,

    ) ||

    cleanString(

      data.displayName ||

        data.author ||

        data.username,

    ) ||

    "Opportunity";



const excerpt =

    cleanString(

      data.text ||

        data.body ||

        data.content ||

        data.sourceText ||

        data.whyTheyMatch ||

        data.relevanceReason ||

        data.summary,

    );



return {

    id: `opportunity:${snapshot.id}`,

    documentId: snapshot.id,

    platform,

    title,

    excerpt,

    category:

      categoryFromOpportunity(
        data,
      ),

    intent,

    highIntent,

    matchScore: score,

    profileAvatars:

      collectRealAvatars(

        data,

        comments,

      ),

    age,

    discoveredAtMs,

    sourceUrl:

      normalizeUrl(

        data.url ||

          data.permalink ||

          data.postUrl ||

          data.sourceUrl ||

          data.profileUrl,

        platform,

      ),

    author:

      cleanString(

        data.redditUsername ||

          data.author ||

          data.username ||

          data.displayName ||

          data.name,

      ),

    commentCount:

      Math.max(

        comments.length,

        numberValue(

          data.commentCount ||

            data.commentsCount ||

            data.numComments ||

            data.num_comments,

        ),

      ),

    comments,

    sourceKind:

      cleanString(data.sourceType).includes(

        "profile",

      )

        ? "profile"

        : "post",

  };

}



function dedupeOpportunityItems(

  items: OpportunityItem[],

): OpportunityItem[] {

const byKey =

    new Map<string, OpportunityItem>();



  items.forEach((item) => {

const key =

      item.sourceUrl

        ? `${item.platform}:${item.sourceUrl.toLowerCase()}`

        : item.id;



const existing =

      byKey.get(key);



    if (

      !existing ||

      item.discoveredAtMs >

        existing.discoveredAtMs ||

      item.matchScore >

        existing.matchScore

    ) {

      byKey.set(key, item);

    }

  });



return Array.from(

    byKey.values(),

  ).sort(

    (first, second) =>

      second.discoveredAtMs -

        first.discoveredAtMs ||

      second.matchScore -

        first.matchScore,

  );

}



const css = `

:root {

  --op-font:"OpenRunde","Open Runde","Inter",ui-sans-serif,system-ui,sans-serif;

  --op-fg:#181925;

  --op-muted:#8a8e95;

  --op-border:#e3e4e7;

}



*,

*::before,

*::after {

  box-sizing:border-box;

}



.op-page {

  min-height:100dvh;

  width:100%;

  background:#fff;

  color:var(--op-fg);

  font-family:var(--op-font);

  letter-spacing:-.02em;

}



.op-shell {

  width:100%;

  min-width:0;

  padding:58px 12px 120px;

}



.op-header {

  display:flex;

  align-items:flex-start;

  justify-content:space-between;

  gap:24px;

  margin-bottom:38px;

}



.op-title {

  margin:0;

  color:#181925;

  font-size:30px;

  line-height:38px;

  font-weight:500;

  letter-spacing:-.04em;

}



.op-subtitle {

  margin:4px 0 0;

  max-width:680px;

  color:#999;

  font-size:14px;

  line-height:20px;

}



.op-feed-head {

  display:flex;

  align-items:center;

  justify-content:space-between;

  gap:18px;

  margin-bottom:10px;

}



.op-feed-stage {

  width:100%;

  margin:0 auto;

}



.op-feed-section {

  width:100%;

  max-width:520px;

  min-width:0;

  margin:0 auto;

}



/* Opening comments must never move or resize the centered feed. */

.op-feed-stage.has-panel {

  width:100%;

}



.op-feed-title {

  display:flex;

  align-items:center;

  gap:8px;

}



.op-feed-title h2 {

  margin:0;

  color:#2a2b2d;

  font-size:14px;

  line-height:18px;

  font-weight:600;

}



.op-filters {

  display:flex;

  align-items:center;

  width:100%;

  gap:10px;

}



.op-platforms {

  position:relative;

  display:inline-flex;

  align-items:center;

  gap:2px;

  height:32px;

  padding:1px;

  border-radius:999px;

  background:#00000008;

}



.op-platform-pill {

  position:absolute;

  top:1px;

  width:34px;

  height:30px;

  border-radius:999px;

  background:#fff;

  box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.04);

  transition:left .18s ease;

}



.op-platform-pill.pos-0 { left:1px; }

.op-platform-pill.pos-1 { left:37px; }

.op-platform-pill.pos-2 { left:73px; }

.op-platform-pill.pos-3 { left:109px; }



.op-platform-button {

  position:relative;

  z-index:2;

  width:34px;

  height:30px;

  padding:0;

  border:0;

  border-radius:999px;

  background:transparent;

  display:flex;

  align-items:center;

  justify-content:center;

  cursor:pointer;

}



.op-platform-button img {

  width:15px;

  height:15px;

  display:block;

  object-fit:contain;

  border-radius:50%;

}



.op-toggle {

  display:flex;

  align-items:center;

  gap:8px;

  height:24px;

  padding:0;

  border:0;

  background:transparent;

  cursor:pointer;

}



.op-toggle-track {

  position:relative;

  width:38px;

  height:18px;

  border-radius:999px;

  background:#e5e5e7;

  transition:background .18s ease;

}



.op-toggle-track.active {

  background:#3ECF8E;

}



.op-toggle-knob {

  position:absolute;

  top:2px;

  left:2px;

  width:14px;

  height:14px;

  border-radius:50%;

  background:#fff;

  box-shadow:0 1px 2px rgba(0,0,0,.12);

  transition:left .18s ease;

}



.op-toggle-track.active .op-toggle-knob {

  left:22px;

}



.op-toggle-label {

  color:#4d4f53;

  font-size:11px;

  line-height:16px;

  font-weight:500;

}



.op-discovery-controls {

  display:flex;

  align-items:center;

  gap:10px;

  margin-left:auto;

}



.op-discovery-state {

  display:inline-flex;

  align-items:center;

  gap:8px;

  min-width:72px;

  color:#66686d;

  font-size:11px;

  line-height:18px;

  font-weight:500;

  white-space:nowrap;

}



.op-discovery-state-dot {

  width:8px;

  height:8px;

  border-radius:999px;

  background:#b9bcc1;

  flex:0 0 auto;

}



.op-discovery-state.running .op-discovery-state-dot {

  background:#31c867;

}



.op-discovery-switch {

  height:32px;

  padding:1px;

  display:inline-flex;

  align-items:center;

  gap:2px;

  border-radius:999px;

  background:#00000008;

}



.op-discovery-switch-button {

  width:34px;

  height:30px;

  padding:0;

  border:1px solid transparent;

  border-radius:999px;

  background:transparent;

  color:#9a9da2;

  display:flex;

  align-items:center;

  justify-content:center;

  cursor:pointer;

  transition:background .16s ease,border-color .16s ease,box-shadow .16s ease,color .16s ease,transform .16s ease;

}



.op-discovery-switch-button:hover:not(:disabled) {

  color:#181925;

}



.op-discovery-switch-button.active {

  border-color:#e1e2e5;

  background:#fff;

  color:#181925;

  box-shadow:0 1px 2px rgba(0,0,0,.09),0 0 0 1px rgba(0,0,0,.02);

}



.op-discovery-switch-button:active:not(:disabled) {

  transform:scale(.97);

}



.op-discovery-switch-button:disabled {

  cursor:default;

}



.op-discovery-platform-status {

  max-width:92px;

  overflow:hidden;

  color:#9a9da2;

  font-size:10px;

  line-height:14px;

  text-overflow:ellipsis;

  white-space:nowrap;

}



.op-feed {

  display:flex;

  flex-direction:column;

  gap:10px;

}



.op-card-link {

  display:block;

  color:inherit;

  text-decoration:none;

  border-radius:14px;

}



.op-card-link .op-card {

  cursor:pointer;

  transition:border-color .14s ease,box-shadow .14s ease,transform .14s ease;

}



.op-card-link:hover .op-card {

  border-color:#d8dadd;

  box-shadow:0 2px 8px rgba(0,0,0,.045);

}



.op-card-link:focus-visible {

  outline:2px solid #181925;

  outline-offset:3px;

}



.op-card {

  width:100%;

  min-height:98px;

  padding:14px 16px 12px;

  border:1px solid var(--op-border);

  border-radius:14px;

  background:#fff;

  box-shadow:0 1px 0 rgba(0,0,0,.02);

}



.op-card-top {

  display:flex;

  align-items:flex-start;

  gap:10px;

}



.op-source-logo {

  width:18px;

  height:18px;

  margin-top:1px;

  border-radius:50%;

  object-fit:contain;

  flex:0 0 auto;

}



.op-copy {

  min-width:0;

  flex:1;

}



.op-card-title {

  overflow:hidden;

  color:#222426;

  font-size:13px;

  line-height:17px;

  font-weight:600;

  text-overflow:ellipsis;

  white-space:nowrap;

}

.op-card-title-link {

  color:inherit;

  text-decoration:none;

}

.op-card-title-link:hover {

  text-decoration:underline;

  text-underline-offset:2px;

}



.op-card-excerpt {

  margin-top:5px;

  overflow:hidden;

  color:#8a8e95;

  font-size:12px;

  line-height:16px;

  display:-webkit-box;

  -webkit-box-orient:vertical;

  -webkit-line-clamp:2;

}



.op-card-bottom {

  display:flex;

  align-items:center;

  justify-content:space-between;

  gap:12px;

  margin-top:9px;

}



.op-left-meta,

.op-right-meta {

  display:flex;

  align-items:center;

}



.op-left-meta {

  min-width:0;

  gap:7px;

}



.op-right-meta {

  gap:9px;

}



.op-rank {

  color:#9ba0a6;

  font-size:10px;

}



.op-bantico {

  width:15px;

  height:15px;

  display:flex;

  align-items:center;

  justify-content:center;

  border-radius:50%;

  background:#000;

  flex:0 0 auto;

}



.op-bantico::after {

  content:"";

  width:0;

  height:0;

  border-left:3.5px solid transparent;

  border-right:3.5px solid transparent;

  border-bottom:6px solid #fff;

}



.op-score {

  display:flex;

  align-items:center;

  gap:5px;

  color:#5d6167;

  font-size:11px;

}



.op-dot {

  width:6px;

  height:6px;

  border-radius:50%;

}



.op-dot.high { background:#84d300; }

.op-dot.good { background:#f4a62a; }

.op-dot.new { background:#b8bcc2; }



.op-category {

  max-width:220px;

  overflow:hidden;

  padding:3px 7px;

  border:1px solid #e5e6e8;

  border-radius:6px;

  background:#fff;

  color:#777b81;

  font-size:10px;

  line-height:14px;

  text-overflow:ellipsis;

  white-space:nowrap;

}



.op-avatars {

  display:flex;

  align-items:center;

}



.op-avatar-button {

  width:18px;

  height:18px;

  margin:0;

  padding:0;

  border:0;

  border-radius:50%;

  background:transparent;

  cursor:pointer;

  display:block;

}



.op-avatar-button + .op-avatar-button {

  margin-left:-5px;

}



.op-avatar {

  width:18px;

  height:18px;

  border:1px solid #fff;

  border-radius:50%;

  background:#f1f2f3;

  object-fit:cover;

  display:block;

}



.op-avatar-button:hover {

  z-index:2;

}



.op-avatar-button:hover .op-avatar {

  box-shadow:0 0 0 1px rgba(0,0,0,.10);

}



.op-age {

  color:#8e9298;

  font-size:11px;

  white-space:nowrap;

}



.op-comment-count-button,
.op-comment-count-display {

  height:22px;

  padding:0 6px;

  border:1px solid #e5e6e8;

  border-radius:999px;

  background:#fff;

  color:#777b81;

  display:inline-flex;

  align-items:center;

  gap:4px;

  font:inherit;

  font-size:10px;

  cursor:pointer;

}



.op-comment-count-display {

  cursor:default;

}



.op-comment-count-button:hover {

  background:#fafafa;

}





.op-comments-panel {

  position:fixed;

  z-index:80;

  bottom:18px;

  width:343px;

  height:600px;

  max-height:calc(100vh - 36px);

  min-height:0;

  overflow:hidden;

  display:flex;

  flex-direction:column;

  border:1px solid var(--op-border);

  border-radius:14px;

  background:#fff;

  box-shadow:0 6px 24px rgba(0,0,0,.06);

}



.op-comments-header {

  position:relative;

  height:68px;

  min-height:68px;

  display:flex;

  align-items:center;

  justify-content:center;

  border-bottom:1px solid #eceef0;

}



.op-comments-close {

  position:absolute;

  left:16px;

  top:50%;

  transform:translateY(-50%);

  width:32px;

  height:32px;

  padding:0;

  border:0;

  border-radius:50%;

  display:flex;

  align-items:center;

  justify-content:center;

  background:transparent;

  color:#1f2328;

  cursor:pointer;

}



.op-comments-close:hover {

  background:#f5f5f5;

}



.op-comments-title {

  color:#1f2328;

  font-size:14px;

  line-height:20px;

  font-weight:600;

}



.op-comments-filter {

  min-height:52px;

  padding:0 16px;

  display:flex;

  align-items:center;

  gap:5px;

  color:#777b81;

  font-size:12px;

  line-height:18px;

}



.op-comments-list {

  min-height:0;

  flex:1;

  overflow-y:auto;

  padding:2px 14px 12px;

  scrollbar-width:none;

}



.op-comments-list::-webkit-scrollbar {

  display:none;

}



.op-comments-post {

  padding:4px 0 16px;

  margin-bottom:2px;

  border-bottom:1px solid #eceef0;

}



.op-comments-post-head {

  display:flex;

  align-items:center;

  gap:8px;

  margin-bottom:8px;

}



.op-comments-post-logo {

  width:22px;

  height:22px;

  border-radius:50%;

  object-fit:contain;

  flex:0 0 auto;

}



.op-comments-post-meta {

  min-width:0;

  display:flex;

  align-items:center;

  gap:6px;

  color:#8e9298;

  font-size:10px;

  line-height:14px;

}



.op-comments-post-platform {

  color:#222426;

  font-weight:600;

}



.op-comments-post-title {

  margin:0 0 6px;

  color:#222426;

  font-size:13px;

  line-height:18px;

  font-weight:600;

}



.op-comments-post-text {

  color:#4d4f53;

  font-size:12px;

  line-height:18px;

  white-space:pre-wrap;

  word-break:break-word;

}



.op-comment {

  position:relative;

  display:grid;

  grid-template-columns:32px minmax(0,1fr) 24px;

  align-items:start;

  gap:10px;

  padding:10px 0 12px;

}



.op-comment-avatar {

  width:32px;

  height:32px;

  border-radius:50%;

  object-fit:cover;

  background:#f2f3f5;

}



.op-comment-avatar-empty {

  border:1px solid #eceef0;

}



.op-comments-empty {

  padding:26px 8px;

  color:#8a8e95;

  font-size:11px;

  line-height:17px;

  text-align:center;

}



.op-comment-main {

  min-width:0;

}



.op-comment-line {

  color:#222426;

  font-size:12px;

  line-height:18px;

}



.op-comment-user {

  margin-right:5px;

  font-weight:600;

}



.op-comment-age {

  color:#8e9298;

  font-weight:400;

}



.op-comment-text {

  margin-top:1px;

  color:#222426;

  font-size:12px;

  line-height:18px;

}



.op-comment-meta {

  margin-top:7px;

  display:flex;

  align-items:center;

  gap:12px;

  color:#777b81;

  font-size:10px;

  line-height:14px;

  font-weight:600;

}



.op-comment-heart {

  width:24px;

  height:28px;

  padding:4px;

  border:0;

  background:transparent;

  color:#8a8e95;

  cursor:pointer;

}



.op-comments-composer {

  min-height:52px;

  padding:8px 12px;

  display:flex;

  align-items:center;

  gap:8px;

  border-top:1px solid #eceef0;

  background:#fff;

}



.op-composer-platform-logo {

  width:18px;

  height:18px;

  flex:0 0 auto;

  border-radius:50%;

  object-fit:contain;

}



.op-composer-box {

  min-width:0;

  flex:1;

  height:36px;

  padding:0 10px 0 12px;

  display:flex;

  align-items:center;

  gap:8px;

  border:1px solid #e0e2e5;

  border-radius:999px;

  background:#fff;

}



.op-composer-placeholder {

  min-width:0;

  flex:1;

  overflow:hidden;

  color:#9ba0a6;

  font-size:12px;

  line-height:16px;

  text-overflow:ellipsis;

  white-space:nowrap;

}



.op-composer-smile {

  width:24px;

  height:24px;

  padding:0;

  border:0;

  display:flex;

  align-items:center;

  justify-content:center;

  background:transparent;

  color:#777b81;

}



.op-empty {

  padding:56px 20px;

  color:#999;

  font-size:13px;

  text-align:center;

}



@media (max-width: 1040px) {

  .op-comments-panel {

    right:18px;

    left:auto;

    bottom:18px;

    width:min(343px,calc(100vw - 36px));

    height:min(600px,calc(100vh - 36px));

    max-height:calc(100vh - 36px);

  }

}



@media (max-width: 760px) {

  .op-filters {

    flex-wrap:wrap;

  }

  .op-discovery-controls {

    margin-left:auto;

  }

  .op-shell {

    padding-left:18px;

    padding-right:18px;

  }



  .op-header,

  .op-feed-head {

    align-items:flex-start;

    flex-direction:column;

  }



  .op-card-bottom {

    align-items:flex-start;

    flex-direction:column;

  }



  .op-right-meta {

    width:100%;

    justify-content:flex-end;

  }

}

`;



function FeedCard({
  item,
  rank,
}: {
  item: OpportunityItem;
  rank: number;
}) {
  const dotClass =
    item.intent === "High intent"
      ? "high"
      : item.intent === "Good fit"
        ? "good"
        : "new";

  const card = (
    <article className="op-card">
      <div className="op-card-top">
        <img
          className="op-source-logo"
          src={BRAND_LOGOS[item.platform]}
          alt=""
          aria-hidden="true"
        />

        <div className="op-copy">
          <div className="op-card-title">
            {item.title}
          </div>

          <div className="op-card-excerpt">
            {item.excerpt}
          </div>
        </div>
      </div>

      <div className="op-card-bottom">
        <div className="op-left-meta">
          <span className="op-rank"># {rank}</span>

          <span
            className="op-bantico"
            aria-hidden="true"
          />

          <span className="op-score">
            <span
              className={`op-dot ${dotClass}`}
            />
            {item.matchScore}
          </span>

          {item.category ? (
            <span className="op-category">
              {item.category}
            </span>
          ) : null}
        </div>

        <div className="op-right-meta">
          {item.profileAvatars.length > 0 ? (
            <div className="op-avatars">
              {item.profileAvatars
                .slice(0, 3)
                .map((avatar, index) => (
                  <img
                    key={`${item.id}-${index}`}
                    className="op-avatar"
                    src={avatar}
                    alt=""
                    aria-hidden="true"
                  />
                ))}
            </div>
          ) : item.commentCount > 0 ? (
            <span
              className="op-comment-count-display"
              aria-label={`${item.commentCount} comments`}
            >
              <MessageCircle
                size={13}
                strokeWidth={1.7}
              />
              {item.commentCount}
            </span>
          ) : null}

          {item.age ? (
            <span className="op-age">
              {item.age}
            </span>
          ) : null}
        </div>
      </div>
    </article>
  );

  if (!item.sourceUrl) {
    return card;
  }

  return (
    <a
      className="op-card-link"
      href={item.sourceUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open this post on ${
        item.platform === "linkedin"
          ? "LinkedIn"
          : item.platform === "reddit"
            ? "Reddit"
            : "X"
      }`}
    >
      {card}
    </a>
  );
}


export default function OpportunitiesPage() {

const {
    organisationId: contextOrganisationId,
    workspaceId: contextWorkspaceId,
    loading: workspaceLoading,
    isInternalAdmin,
    isAdminCustomerMode,
  } = useWorkspace();

  const [adminCustomerTarget, setAdminCustomerTarget] =
    useState<{
      organisationId: string;
      workspaceId: string;
    } | null>(null);

  const [adminCustomerTargetReady, setAdminCustomerTargetReady] =
    useState(false);

  useEffect(() => {
    const syncAdminCustomerTarget = () => {
      if (!isInternalAdmin || typeof window === "undefined") {
        setAdminCustomerTarget(null);
        setAdminCustomerTargetReady(true);
        return;
      }

      try {
        const adminMode =
          window.sessionStorage.getItem(ADMIN_MODE_KEY) === "true";

        const selectedOrganisationId = cleanString(
          window.sessionStorage.getItem(
            ADMIN_ORGANISATION_ID_KEY,
          ),
        );

        const selectedWorkspaceId = cleanString(
          window.sessionStorage.getItem(
            ADMIN_WORKSPACE_ID_KEY,
          ),
        );

        if (
          adminMode &&
          selectedOrganisationId &&
          selectedWorkspaceId
        ) {
          setAdminCustomerTarget({
            organisationId: selectedOrganisationId,
            workspaceId: selectedWorkspaceId,
          });
        } else {
          setAdminCustomerTarget(null);
        }
      } catch (error) {
        console.error(
          "[Bantico Opportunities] Could not resolve admin customer base:",
          error,
        );
        setAdminCustomerTarget(null);
      } finally {
        setAdminCustomerTargetReady(true);
      }
    };

    syncAdminCustomerTarget();

    if (typeof window === "undefined") return;

    window.addEventListener(
      WORKSPACE_CHANGE_EVENT,
      syncAdminCustomerTarget,
    );
    window.addEventListener(
      "storage",
      syncAdminCustomerTarget,
    );

    return () => {
      window.removeEventListener(
        WORKSPACE_CHANGE_EVENT,
        syncAdminCustomerTarget,
      );
      window.removeEventListener(
        "storage",
        syncAdminCustomerTarget,
      );
    };
  }, [
    isInternalAdmin,
    isAdminCustomerMode,
  ]);

  const organisationId =
    adminCustomerTarget?.organisationId ||
    contextOrganisationId;

  const workspaceId =
    adminCustomerTarget?.workspaceId ||
    contextWorkspaceId;

  const activeWorkspaceLoading =
    workspaceLoading ||
    (isInternalAdmin && !adminCustomerTargetReady);



const [platform, setPlatform] =

    useState<Platform | "all">("all");

const [highIntentOnly, setHighIntentOnly] =

    useState(false);

const [storedOpportunities, setStoredOpportunities] =

    useState<OpportunityItem[]>([]);

const [dataLoading, setDataLoading] =

    useState(true);

const [dataError, setDataError] =

    useState("");



const [discoveryRunning, setDiscoveryRunning] =

    useState(false);

const [discoveryStopped, setDiscoveryStopped] =

    useState(false);

const [activeDiscoveryPlatform, setActiveDiscoveryPlatform] =

    useState<Platform | null>(null);

const stopDiscoveryRef = useRef(false);

const discoveryRunningRef = useRef(false);

const discoveryRunTokenRef = useRef(0);



const runDiscovery = useCallback(

    async ({

      ignoreCooldown = false,

      requestedPlatforms,

    }: {

      ignoreCooldown?: boolean;

      requestedPlatforms?: Platform[];

    } = {}) => {

      if (

        activeWorkspaceLoading ||

        !organisationId ||

        !workspaceId ||

        discoveryRunningRef.current

      ) {

return;

      }



const runToken =

        ++discoveryRunTokenRef.current;



      stopDiscoveryRef.current = false;

      discoveryRunningRef.current = true;

      setDiscoveryRunning(true);

      setDiscoveryStopped(false);

      setActiveDiscoveryPlatform(null);

      setDataError("");



const storageKey =

        `bantico:opportunity-discovery:${organisationId}:${workspaceId}`;



// Run each provider independently so Reddit/X failures never prevent

// LinkedIn from running (and vice versa). Run is sequential on purpose:

// the Stop button can prevent the next platform from starting.

const discoveryPlatforms: Platform[] =

        requestedPlatforms?.length

          ? [...new Set(requestedPlatforms)]

          : ["reddit", "x", "linkedin"];



      try {

const functions = getFunctions(

          db.app,

          "europe-west3",

        );



const discoverOpportunities =

          httpsCallable<

            {

              organisationId: string;

              workspaceId: string;

              platforms: Platform[];

              maxSignals?: number;

              resultsPerSignal?: number;

              maxSavedPerPlatform?: number;

            },

            {

              success?: boolean;

              resultCount?: number;

              runId?: string;

              platforms?: Record<string, unknown>;

            }

          >(

            functions,

            "discoverOpportunities",

            {

              timeout: 300_000,

            },

          );



const duePlatforms =

          ignoreCooldown

            ? discoveryPlatforms

            : discoveryPlatforms.filter(

                (currentPlatform) => {

                  try {

const platformStorageKey =

                      `${storageKey}:${currentPlatform}`;

const lastRunAt = Number(

                      window.sessionStorage.getItem(

                        platformStorageKey,

                      ) || 0,

                    );



return !(

                      Number.isFinite(lastRunAt) &&

                      Date.now() - lastRunAt <

                        10 * 60 * 1000

                    );

                  } catch {

return true;

                  }

                },

              );



        for (const currentPlatform of duePlatforms) {

          if (

            stopDiscoveryRef.current ||

            discoveryRunTokenRef.current !== runToken

          ) {

            break;

          }



          setActiveDiscoveryPlatform(

            currentPlatform,

          );



          try {

await discoverOpportunities({

              organisationId,

              workspaceId,

              platforms: [currentPlatform],

              maxSignals: 12,

              resultsPerSignal: 20,

              maxSavedPerPlatform: 30,

            });



            if (

              stopDiscoveryRef.current ||

              discoveryRunTokenRef.current !==

                runToken

            ) {

              break;

            }



            try {

              window.sessionStorage.setItem(

                `${storageKey}:${currentPlatform}`,

                String(Date.now()),

              );

            } catch {

// Ignore storage failures.

            }

          } catch (error) {

            console.error(

              `[Bantico Opportunities] ${currentPlatform} discovery failed:`,

              error,

            );

          }

        }

      } finally {

        if (

          discoveryRunTokenRef.current === runToken

        ) {

          discoveryRunningRef.current = false;

          setDiscoveryRunning(false);

          setActiveDiscoveryPlatform(null);

        }

      }

    },

    [

      activeWorkspaceLoading,

      organisationId,

      workspaceId,

    ],

  );



const stopDiscovery = () => {

    if (!discoveryRunningRef.current) return;



    stopDiscoveryRef.current = true;

    discoveryRunTokenRef.current += 1;

    discoveryRunningRef.current = false;

    setDiscoveryRunning(false);

    setDiscoveryStopped(true);

    setActiveDiscoveryPlatform(null);

  };



  useEffect(() => {

return () => {

      stopDiscoveryRef.current = true;

      discoveryRunTokenRef.current += 1;

      discoveryRunningRef.current = false;

    };

  }, []);



  useEffect(() => {

    if (

      activeWorkspaceLoading ||

      !organisationId ||

      !workspaceId

    ) {

      setStoredOpportunities([]);

      setDataLoading(
        activeWorkspaceLoading,
      );

return;

    }



    setStoredOpportunities([]);
    setDataLoading(true);
    setDataError("");

    console.info(
      "[Bantico Opportunities] Loading selected workspace:",
      {
        organisationId,
        workspaceId,
        adminCustomerMode:
          isInternalAdmin &&
          Boolean(adminCustomerTarget),
      },
    );

    return onSnapshot(

      collection(

        db,

        "Organisation",

        organisationId,

        "WorkSpace",

        workspaceId,

        "Opportunities",

      ),

      (snapshot) => {

        setStoredOpportunities(

          snapshot.docs

            .map(

              mapOpportunityDocument,

            )

            .filter(

              (

                item,

              ): item is OpportunityItem =>

                item !== null,

            ),

        );

        setDataLoading(false);

      },

      (error) => {

        console.error(

          "[Bantico Opportunities] Opportunities subscription failed:",

          error,

        );

        setStoredOpportunities([]);

        setDataError(

          "Bantico could not load opportunities.",

        );

        setDataLoading(false);

      },

    );

  }, [
    activeWorkspaceLoading,
    organisationId,
    workspaceId,
    isInternalAdmin,
    adminCustomerTarget,
  ]);



const opportunities =

    useMemo(

      () =>

        dedupeOpportunityItems(

          storedOpportunities,

        ),

      [storedOpportunities],

    );



const platformPosition =

    platform === "all"

      ? 0

      : platform === "linkedin"

        ? 1

        : platform === "reddit"

          ? 2

          : 3;



const visibleItems = useMemo(() => {

return opportunities.filter((item) => {

      if (

        platform !== "all" &&

        item.platform !== platform

      ) {

return false;

      }



      if (

        highIntentOnly &&

        !item.highIntent

      ) {

return false;

      }



return true;

    });

  }, [opportunities, platform, highIntentOnly]);



const togglePlatform = (

    next: Platform,

  ) => {

    setPlatform((current) =>

      current === next ? "all" : next,

    );

  };



return (

    <>

      <style

        dangerouslySetInnerHTML={{

          __html: css,

        }}

      />



      <div className="op-page">

        <main className="op-shell">

          <header className="op-header">

            <div>

              <h1 className="op-title">

                Opportunities

              </h1>



              <p className="op-subtitle">

                Opportunities across LinkedIn, Reddit

                and X that match your company

                knowledge and the problem your product

                solves.

              </p>

            </div>

          </header>



          <section className="op-feed-stage">

            <div className="op-feed-section">

              <div className="op-feed-head">



              <div className="op-filters">

                <div

                  className="op-platforms"

                  role="group"

                  aria-label="Filter opportunities by platform"

                >

                  <span

                    className={`op-platform-pill pos-${platformPosition}`}

                    aria-hidden="true"

                  />



                  <button

                    type="button"

                    className="op-platform-button"

                    title="All platforms"

                    aria-label="Show all platforms"

                    onClick={() => setPlatform("all")}

                  >

                    <Layers3

                      size={15}

                      strokeWidth={1.8}

                      color="#55595f"

                    />

                  </button>



                  <button

                    type="button"

                    className="op-platform-button"

                    title="LinkedIn"

                    onClick={() =>

                      togglePlatform("linkedin")

                    }

                  >

                    <img

                      src={BRAND_LOGOS.linkedin}

                      alt=""

                    />

                  </button>



                  <button

                    type="button"

                    className="op-platform-button"

                    title="Reddit"

                    onClick={() =>

                      togglePlatform("reddit")

                    }

                  >

                    <img

                      src={BRAND_LOGOS.reddit}

                      alt=""

                    />

                  </button>



                  <button

                    type="button"

                    className="op-platform-button"

                    title="X"

                    onClick={() =>

                      togglePlatform("x")

                    }

                  >

                    <img

                      src={BRAND_LOGOS.x}

                      alt=""

                    />

                  </button>

                </div>



                <button

                  type="button"

                  className="op-toggle"

                  onClick={() =>

                    setHighIntentOnly(

                      (current) => !current,

                    )

                  }

                  aria-pressed={

                    highIntentOnly

                  }

                >

                  <span

                    className={`op-toggle-track ${

                      highIntentOnly

                        ? "active"

                        : ""

                    }`}

                  >

                    <span className="op-toggle-knob" />

                  </span>



                  <span className="op-toggle-label">

                    High intent only

                  </span>

                </button>





                <div className="op-discovery-controls">

                  <div

                    className={`op-discovery-state ${

                      discoveryRunning ? "running" : ""

                    }`}

                    aria-live="polite"

                  >

                    <span

                      className="op-discovery-state-dot"

                      aria-hidden="true"

                    />

                    <span>

                      {discoveryRunning

                        ? "Running"

                        : discoveryStopped

                          ? "Stopped"

                          : "Ready"}

                    </span>

                  </div>



                  <div

                    className="op-discovery-switch"

                    role="group"

                    aria-label="Opportunity discovery controls"

                  >

                    <button

                      type="button"

                      className={`op-discovery-switch-button ${

                        discoveryRunning ? "active" : ""

                      }`}

                      title="Run discovery"

                      aria-label="Run discovery"

                      aria-pressed={discoveryRunning}

                      disabled={

                        discoveryRunning ||

                        activeWorkspaceLoading ||

                        !organisationId ||

                        !workspaceId

                      }

                      onClick={() =>

                        void runDiscovery({

                          ignoreCooldown: true,

                          requestedPlatforms:

                            platform === "all"

                              ? undefined

                              : [platform],

                        })

                      }

                    >

                      <Play

                        size={15}

                        strokeWidth={1.9}

                        fill="none"

                      />

                    </button>



                    <button

                      type="button"

                      className={`op-discovery-switch-button ${

                        discoveryStopped && !discoveryRunning

                          ? "active"

                          : ""

                      }`}

                      title="Stop discovery"

                      aria-label="Stop discovery"

                      aria-pressed={

                        discoveryStopped && !discoveryRunning

                      }

                      disabled={!discoveryRunning}

                      onClick={stopDiscovery}

                    >

                      <Square

                        size={13}

                        strokeWidth={1.9}

                      />

                    </button>

                  </div>



                  {discoveryRunning &&

                  activeDiscoveryPlatform ? (

                    <span className="op-discovery-platform-status">

                      {activeDiscoveryPlatform === "x"

                        ? "X"

                        : activeDiscoveryPlatform === "linkedin"

                          ? "LinkedIn"

                          : "Reddit"}

                    </span>

                  ) : null}

                </div>

              </div>

            </div>



            <div className="op-feed">

              {visibleItems.length ? (

                visibleItems.map((item, index) => (
                  <FeedCard
                    key={item.id}
                    item={item}
                    rank={index + 1}
                  />
                ))

              ) : (

                <div className="op-empty">

                  {dataLoading

                    ? "Loading opportunities…"

                    : dataError ||

                      (platform === "all"

                        ? "Bantico is searching LinkedIn, Reddit and X for opportunities that match this workspace Knowledge."

                        : `No ${platform === "x" ? "X" : platform === "linkedin" ? "LinkedIn" : "Reddit"} opportunities match this filter yet.`)}

                </div>

              )}

              </div>

            </div>



          </section>

        </main>

      </div>

    </>

  );

}
