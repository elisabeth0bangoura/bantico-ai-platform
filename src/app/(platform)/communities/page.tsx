"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  CircleAlert,
  Database,
  ExternalLink,
  Hash,
  Loader2,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";
import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
  type DocumentData,
} from "firebase/firestore";
import {
  getFunctions,
  httpsCallable,
} from "firebase/functions";

import { auth, db } from "@/lib/firebaseClient";
import { useWorkspace } from "../WorkspaceContext";

type WorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

type Community = {
  name: string;
  title: string;
  description: string;
  subscribers: number;
  submissionType: string;
  fitScore: number;
  audienceFit: string;
  reason: string;
  suggestedPostAngles: string[];
  riskNotes: string;
  matchedQueries: string[];
  samplePosts: Array<Record<string, unknown>>;
  redditUrl: string;
  source: string;
  lastSeenAtMs: number;
};

type FindCommunitiesResponse = {
  success?: boolean;
  queries?: string[];
  communities?: Array<Record<string, unknown>>;
};

const css = `
:root {
  --font-mono: SF Mono, Menlo, "OpenRunde", "Open Runde", monospace;
  --font-sans: "OpenRunde", "Open Runde", "Inter", ui-sans-serif, system-ui, sans-serif;
  --background: #fff;
  --bg-2: #f5f5f5;
  --bg-3: #ececec;
  --fg-1: #b3b3b3;
  --fg-2: #999;
  --fg-3: #666;
  --fg-4: #181925;
  --green-1: #effbf2;
  --green-4: #33c758;
  --amber-1: #fff8eb;
  --amber-4: #d98b00;
  --red-1: #fff3f0;
  --red-4: #e5484d;
  --purple-1: #f1f1fe;
  --purple-4: #7c78ed;
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

button,
input {
  font: inherit;
}

button {
  border: 0;
}

a {
  color: inherit;
  text-decoration: none;
}

.communities-page {
  width: 100%;
  min-height: 100dvh;
  background: var(--background);
  color: var(--fg-3);
  font-family: var(--font-sans);
  letter-spacing: -.02em;
}

.communities-shell {
  width: 100%;
  padding: 58px 28px 120px;
}

.communities-header {
  width: 100%;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
  margin-bottom: 54px;
}

.communities-title {
  margin: 0;
  color: var(--fg-4);
  font-size: 30px;
  line-height: 38px;
  font-weight: 500;
  letter-spacing: -.04em;
}

.communities-subtitle {
  max-width: 680px;
  margin: 4px 0 0;
  color: var(--fg-2);
  font-size: 14px;
  line-height: 20px;
}

.fetch-button {
  height: 34px;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 0 13px;
  border: 1px solid rgba(24,25,37,.12);
  border-radius: 7px;
  background: #fff;
  color: var(--fg-4);
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(0,0,0,.025);
}

.fetch-button:hover {
  background: #fafafa;
  border-color: rgba(24,25,37,.18);
}

.fetch-button:disabled {
  cursor: not-allowed;
  opacity: .5;
}

.spin {
  animation: spin .9s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.summary-row {
  min-height: 38px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  margin-bottom: 14px;
}

.summary-copy {
  display: flex;
  align-items: center;
  gap: 26px;
  color: var(--fg-3);
  font-size: 16px;
  line-height: 22px;
}

.summary-copy strong {
  color: var(--fg-4);
  font-weight: 500;
}

.summary-meta {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--fg-2);
  font-size: 12px;
}

.summary-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--fg-1);
}

.summary-dot.is-connected {
  background: var(--green-4);
}

.summary-dot.is-disconnected {
  background: var(--fg-1);
}

.summary-dot.is-loading {
  background: var(--fg-1);
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 18px;
}

.search-wrap {
  position: relative;
  width: min(360px, 100%);
}

.search-icon {
  position: absolute;
  left: 10px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--fg-2);
  pointer-events: none;
}

.search-input {
  width: 100%;
  height: 34px;
  padding: 0 12px 0 32px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: var(--bg-2);
  color: var(--fg-4);
  outline: none;
  font-size: 13px;
}

.search-input::placeholder {
  color: var(--fg-1);
}

.search-input:focus {
  border-color: rgba(124,120,237,.4);
  box-shadow: 0 0 0 2px rgba(124,120,237,.10);
}

.sort-wrap {
  position: relative;
}

.sort-button {
  height: 32px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 0 10px;
  border: 1px solid rgba(24,25,37,.12);
  border-radius: 7px;
  background: #fff;
  color: var(--fg-3);
  font-size: 12px;
  cursor: pointer;
}

.sort-menu {
  position: absolute;
  z-index: 50;
  top: calc(100% + 7px);
  right: 0;
  width: 170px;
  padding: 5px;
  border: 1px solid rgba(24,25,37,.08);
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 8px 24px rgba(0,0,0,.09);
}

.sort-option {
  width: 100%;
  min-height: 32px;
  padding: 6px 8px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: transparent;
  color: var(--fg-4);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.sort-option:hover {
  background: var(--bg-2);
}

.sort-selected {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--purple-4);
}

.error-banner {
  margin-bottom: 16px;
  padding: 10px 12px;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  border: 1px solid rgba(229,72,77,.16);
  border-radius: 7px;
  background: var(--red-1);
  color: #9f2d32;
  font-size: 13px;
  line-height: 18px;
}

.table-shell {
  width: 100%;
  overflow-x: auto;
  border: 1px solid rgba(24,25,37,.105);
  border-radius: 8px;
  background: #fff;
}

.table-header,
.community-row {
  min-width: 980px;
  display: grid;
  grid-template-columns: minmax(260px, 1.5fr) 90px 110px minmax(320px, 1.5fr) 110px;
  align-items: center;
  gap: 18px;
}

.table-header {
  height: 42px;
  padding: 0 14px;
  border-bottom: 1px solid rgba(24,25,37,.08);
  color: var(--fg-2);
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 14px;
  font-weight: 600;
  letter-spacing: .09em;
  text-transform: uppercase;
}

.community-row {
  min-height: 64px;
  padding: 10px 14px;
  border-bottom: 1px solid rgba(24,25,37,.065);
}

.community-row:last-child {
  border-bottom: 0;
}

.community-row:hover {
  background: #fafafa;
}

.community-primary {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.community-icon {
  width: 32px;
  height: 32px;
  flex: 0 0 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(24,25,37,.09);
  border-radius: 7px;
  background: #fff;
  color: var(--fg-3);
}

.community-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.community-name {
  display: block;
  width: 100%;
  color: var(--fg-4);
  font-size: 13px;
  line-height: 18px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.community-description {
  display: block;
  width: 100%;
  margin-top: 2px;
  color: var(--fg-2);
  font-size: 11px;
  line-height: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fit-pill,
.source-pill {
  width: fit-content;
  min-width: 42px;
  min-height: 22px;
  padding: 0 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-radius: 5px;
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
}

.fit-pill {
  background: var(--green-1);
  color: var(--green-4);
}


.source-pill {
  background: var(--purple-1);
  color: var(--purple-4);
}

.member-count,
.reason-copy {
  color: var(--fg-3);
  font-size: 12px;
  line-height: 17px;
}

.reason-copy {
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.community-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.icon-button {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(24,25,37,.10);
  border-radius: 7px;
  background: #fff;
  color: var(--fg-3);
  cursor: pointer;
}

.icon-button:hover {
  background: var(--bg-2);
  color: var(--fg-4);
}

.empty-state {
  min-height: 280px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 36px;
  color: var(--fg-2);
  text-align: center;
}

.empty-icon {
  width: 42px;
  height: 42px;
  margin-bottom: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(24,25,37,.10);
  border-radius: 9px;
  color: var(--fg-3);
}

.empty-title {
  color: var(--fg-4);
  font-size: 14px;
  font-weight: 500;
}

.empty-copy {
  max-width: 440px;
  margin-top: 4px;
  font-size: 12px;
  line-height: 18px;
}

.details-panel {
  margin-top: 18px;
  border: 1px solid rgba(24,25,37,.105);
  border-radius: 8px;
  overflow: hidden;
  background: #fff;
}

.details-header {
  padding: 14px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  border-bottom: 1px solid rgba(24,25,37,.08);
}

.details-title {
  color: var(--fg-4);
  font-size: 14px;
  font-weight: 500;
}

.details-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0,1fr));
}

.details-card {
  min-height: 128px;
  padding: 14px 16px;
  border-right: 1px solid rgba(24,25,37,.07);
}

.details-card:last-child {
  border-right: 0;
}

.details-label {
  color: var(--fg-2);
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: .08em;
  text-transform: uppercase;
}

.details-body {
  margin-top: 8px;
  color: var(--fg-3);
  font-size: 12px;
  line-height: 18px;
}

.angle-list {
  margin: 8px 0 0;
  padding-left: 16px;
}

.angle-list li + li {
  margin-top: 4px;
}

@media (max-width: 900px) {
  .communities-shell {
    padding-left: 18px;
    padding-right: 18px;
  }

  .communities-header {
    margin-bottom: 38px;
  }

  .details-grid {
    grid-template-columns: 1fr;
  }

  .details-card {
    border-right: 0;
    border-bottom: 1px solid rgba(24,25,37,.07);
  }

  .details-card:last-child {
    border-bottom: 0;
  }
}

@media (max-width: 640px) {
  .communities-header {
    flex-direction: column;
  }

  .fetch-button {
    align-self: flex-start;
  }

  .summary-row,
  .toolbar {
    align-items: flex-start;
    flex-direction: column;
  }

  .summary-copy {
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }

  .search-wrap {
    width: 100%;
  }
}
`;

function cleanString(value: unknown) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function numberValue(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : 0;
}

function toMillis(value: unknown) {
  if (!value) return 0;

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "number") {
    return value < 10_000_000_000
      ? value * 1000
      : value;
  }

  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed)
      ? parsed
      : 0;
  }

  if (typeof value === "object") {
    const timestamp = value as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: number;
      _seconds?: number;
    };

    if (typeof timestamp.toMillis === "function") {
      return timestamp.toMillis();
    }

    if (typeof timestamp.toDate === "function") {
      return timestamp.toDate().getTime();
    }

    const seconds =
      timestamp.seconds ??
      timestamp._seconds;

    if (typeof seconds === "number") {
      return seconds * 1000;
    }
  }

  return 0;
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

function normalizeCommunity(
  value: unknown,
  options?: {
    source?: string;
    lastSeenAtMs?: number;
  },
): Community | null {
  const raw =
    value &&
    typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};

  const name =
    cleanString(raw.name)
      .replace(/^r\//i, "");

  if (!name) return null;

  return {
    name,
    title:
      cleanString(raw.title),
    description:
      cleanString(raw.description),
    subscribers:
      numberValue(raw.subscribers),
    submissionType:
      cleanString(raw.submissionType),
    fitScore:
      numberValue(raw.fitScore),
    audienceFit:
      cleanString(raw.audienceFit),
    reason:
      cleanString(raw.reason),
    suggestedPostAngles:
      Array.isArray(
        raw.suggestedPostAngles,
      )
        ? raw.suggestedPostAngles
            .map(cleanString)
            .filter(Boolean)
        : [],
    riskNotes:
      cleanString(raw.riskNotes),
    matchedQueries:
      Array.isArray(raw.matchedQueries)
        ? raw.matchedQueries
            .map(cleanString)
            .filter(Boolean)
        : [],
    samplePosts:
      Array.isArray(raw.samplePosts)
        ? (raw.samplePosts as Array<
            Record<string, unknown>
          >)
        : [],
    redditUrl:
      cleanString(raw.redditUrl) ||
      `https://www.reddit.com/r/${name}/`,
    source:
      options?.source ||
      cleanString(raw.source) ||
      "firebase",
    lastSeenAtMs:
      options?.lastSeenAtMs ||
      toMillis(
        raw.lastSeenAt ??
        raw.generatedAt ??
        raw.updatedAt,
      ),
  };
}

function formatSubscribers(value: number) {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000)
      .toFixed(
        value >= 10_000_000
          ? 0
          : 1,
      )}M`;
  }

  if (value >= 1_000) {
    return `${(value / 1_000)
      .toFixed(
        value >= 100_000
          ? 0
          : 1,
      )}K`;
  }

  return new Intl.NumberFormat(
    "en-US",
  ).format(value);
}

function formatLastSeen(value: number) {
  if (!value) return "Saved";

  return new Date(
    value,
  ).toLocaleString(
    "en-US",
    {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    },
  );
}

export default function CommunitiesPage() {
  const {
    user,
    loading: workspaceLoading,
    organisationId,
    workspaceId,
  } = useWorkspace();

  const workspaceContext =
    useMemo<WorkspaceContext | null>(() => {
      const resolvedOrganisationId =
        cleanWorkspaceId(organisationId);

      const resolvedWorkspaceId =
        cleanWorkspaceId(workspaceId);

      if (
        !resolvedOrganisationId ||
        !resolvedWorkspaceId
      ) {
        return null;
      }

      return {
        organisationId:
          resolvedOrganisationId,
        workspaceId:
          resolvedWorkspaceId,
      };
    }, [
      organisationId,
      workspaceId,
    ]);

  const workspaceReady = Boolean(
    !workspaceLoading &&
      user &&
      workspaceContext
  );

  const [
    archiveCommunities,
    setArchiveCommunities,
  ] = useState<Community[]>([]);

  const [
    currentDiscovery,
    setCurrentDiscovery,
  ] = useState<Community[]>([]);

  const [search, setSearch] =
    useState("");

  const [sort, setSort] =
    useState<
      "fit" |
      "members" |
      "name"
    >("fit");

  const [sortOpen, setSortOpen] =
    useState(false);

  const [
    fetching,
    setFetching,
  ] = useState(false);

  const [error, setError] =
    useState("");

  const [
    selectedCommunity,
    setSelectedCommunity,
  ] =
    useState<Community | null>(
      null,
    );

  const [
    lastDiscoveryAtMs,
    setLastDiscoveryAtMs,
  ] = useState(0);

  const [
    redditConnected,
    setRedditConnected,
  ] = useState<boolean | null>(null);

  useEffect(() => {
    /*
     * WorkspaceContext is the single source of truth.
     * Switching customer bases clears the previous customer's community data
     * before the existing workspace-scoped listeners attach to the new base.
     */
    setArchiveCommunities([]);
    setCurrentDiscovery([]);
    setSelectedCommunity(null);
    setLastDiscoveryAtMs(0);
    setRedditConnected(null);
    setError("");
  }, [
    organisationId,
    workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !workspaceContext
    ) {
      setRedditConnected(null);
      return;
    }

    const workspaceRef =
      doc(
        db,
        "Organisation",
        workspaceContext.organisationId,
        "WorkSpace",
        workspaceContext.workspaceId,
      );

    return onSnapshot(
      workspaceRef,
      (snapshot) => {
        const data =
          snapshot.data() as
            | Record<string, unknown>
            | undefined;

        setRedditConnected(
          data?.redditConnected === true,
        );
      },
      (snapshotError) => {
        console.error(
          "[Bantico Communities] Could not load Reddit connection status:",
          snapshotError,
        );

        setRedditConnected(false);
      },
    );
  }, [
    workspaceReady,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !workspaceContext
    ) {
      return;
    }

    const archiveRef =
      collection(
        db,
        "Organisation",
        workspaceContext.organisationId,
        "WorkSpace",
        workspaceContext.workspaceId,
        "Communities",
      );

    return onSnapshot(
      archiveRef,
      (snapshot) => {
        const communities =
          snapshot.docs
            .map((document) =>
              normalizeCommunity(
                document.data(),
                {
                  source:
                    cleanString(
                      document.data()
                        .source,
                    ) ||
                    "firebase",
                  lastSeenAtMs:
                    toMillis(
                      document.data()
                        .lastSeenAt,
                    ),
                },
              ),
            )
            .filter(
              (
                community,
              ): community is Community =>
                Boolean(
                  community,
                ),
            );

        setArchiveCommunities(
          communities,
        );
      },
      (snapshotError) => {
        console.error(
          "[Bantico Communities] Could not listen to Communities collection:",
          snapshotError,
        );

        setError(
          "Could not load saved communities from Firebase.",
        );
      },
    );
  }, [
    workspaceReady,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !workspaceContext
    ) {
      return;
    }

    const discoveryRef =
      doc(
        db,
        "Organisation",
        workspaceContext.organisationId,
        "WorkSpace",
        workspaceContext.workspaceId,
        "PostOutreach",
        "communityDiscovery",
      );

    return onSnapshot(
      discoveryRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          setCurrentDiscovery([]);
          setLastDiscoveryAtMs(0);
          return;
        }

        const raw =
          snapshot.data() as
            Record<string, unknown>;

        const generatedAtMs =
          toMillis(raw.generatedAt);

        const communities =
          Array.isArray(
            raw.communities,
          )
            ? raw.communities
                .map((community) =>
                  normalizeCommunity(
                    community,
                    {
                      source:
                        "discovery",
                      lastSeenAtMs:
                        generatedAtMs,
                    },
                  ),
                )
                .filter(
                  (
                    community,
                  ): community is Community =>
                    Boolean(
                      community,
                    ),
                )
            : [];

        setCurrentDiscovery(
          communities,
        );
        setLastDiscoveryAtMs(
          generatedAtMs,
        );

        /*
         * Migrate the latest discovery into the Communities collection.
         * This means the new Communities page keeps an archive instead of
         * losing older communities whenever communityDiscovery is refreshed.
         */
        if (
          communities.length >
            0
        ) {
          const batch =
            writeBatch(db);

          communities.forEach(
            (community) => {
              const communityRef =
                doc(
                  db,
                  "Organisation",
                  workspaceContext.organisationId,
                  "WorkSpace",
                  workspaceContext.workspaceId,
                  "Communities",
                  community.name.toLowerCase(),
                );

              batch.set(
                communityRef,
                {
                  ...community,
                  source:
                    "discovery",
                  lastSeenAt:
                    serverTimestamp(),
                  archivedFrom:
                    "PostOutreach/communityDiscovery",
                },
                {
                  merge: true,
                },
              );
            },
          );

          void batch
            .commit()
            .catch(
              (migrationError) => {
                console.warn(
                  "[Bantico Communities] Could not archive discovery results:",
                  migrationError,
                );
              },
            );
        }
      },
      (snapshotError) => {
        console.error(
          "[Bantico Communities] Could not load PostOutreach/communityDiscovery:",
          snapshotError,
        );

        setError(
          "Could not load the latest community discovery.",
        );
      },
    );
  }, [
    workspaceReady,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  const communities =
    useMemo(() => {
      const byName =
        new Map<
          string,
          Community
        >();

      [
        ...archiveCommunities,
        ...currentDiscovery,
      ].forEach((community) => {
        const key =
          community.name.toLowerCase();

        const existing =
          byName.get(key);

        if (
          !existing ||
          community.lastSeenAtMs >=
            existing.lastSeenAtMs
        ) {
          byName.set(
            key,
            {
              ...existing,
              ...community,
              source:
                community.source ||
                existing?.source ||
                "firebase",
            },
          );
        }
      });

      return [
        ...byName.values(),
      ];
    }, [
      archiveCommunities,
      currentDiscovery,
    ]);

  const visibleCommunities =
    useMemo(() => {
      const queryValue =
        search
          .trim()
          .toLowerCase();

      const filtered =
        communities.filter(
          (community) => {
            if (!queryValue) {
              return true;
            }

            return [
              community.name,
              community.title,
              community.description,
              community.audienceFit,
              community.reason,
              ...community.matchedQueries,
            ]
              .join(" ")
              .toLowerCase()
              .includes(
                queryValue,
              );
          },
        );

      return filtered.sort(
        (first, second) => {
          if (sort === "name") {
            return first.name.localeCompare(
              second.name,
            );
          }

          if (
            sort === "members"
          ) {
            return (
              second.subscribers -
              first.subscribers
            );
          }

          return (
            second.fitScore -
            first.fitScore
          );
        },
      );
    }, [
      communities,
      search,
      sort,
    ]);

  const averageFit =
    communities.length > 0
      ? Math.round(
          communities.reduce(
            (sum, community) =>
              sum +
              community.fitScore,
            0,
          ) /
            communities.length,
        )
      : 0;

  const findCommunities =
    async () => {
      if (
        !user ||
        !workspaceContext ||
        fetching
      ) {
        return;
      }

      if (redditConnected !== true) {
        setError(
          "Connect Reddit before finding communities.",
        );
        return;
      }

      setFetching(true);
      setError("");

      try {
        const functions =
          getFunctions(
            auth.app,
            "europe-west1",
          );

        const findCommunities =
          httpsCallable<
            {
              organisationId: string;
              workspaceId: string;
            },
            FindCommunitiesResponse
          >(
            functions,
            "findPostOutreachCommunities",
            {
              timeout: 330_000,
            },
          );

        const response =
          await findCommunities({
            organisationId:
              workspaceContext.organisationId,
            workspaceId:
              workspaceContext.workspaceId,
          });

        const returned =
          Array.isArray(
            response.data
              ?.communities,
          )
            ? response.data
                .communities
                .map(
                  (
                    community,
                  ) =>
                    normalizeCommunity(
                      community,
                      {
                        source:
                          "discovery",
                        lastSeenAtMs:
                          Date.now(),
                      },
                    ),
                )
                .filter(
                  (
                    community,
                  ): community is Community =>
                    Boolean(
                      community,
                    ),
                )
            : [];

        /*
         * The Firebase Function already writes its latest result to
         * PostOutreach/communityDiscovery. We additionally archive every
         * returned community in /Communities so repeated searches accumulate
         * instead of replacing older discoveries.
         */
        if (
          returned.length >
            0
        ) {
          const batch =
            writeBatch(db);

          returned.forEach(
            (community) => {
              batch.set(
                doc(
                  db,
                  "Organisation",
                  workspaceContext.organisationId,
                  "WorkSpace",
                  workspaceContext.workspaceId,
                  "Communities",
                  community.name.toLowerCase(),
                ),
                {
                  ...community,
                  source:
                    "discovery",
                  lastSeenAt:
                    serverTimestamp(),
                },
                {
                  merge: true,
                },
              );
            },
          );

          await batch.commit();
        }
      } catch (
        fetchError
      ) {
        console.error(
          "[Bantico Communities] Community discovery failed:",
          fetchError,
        );

        setError(
          fetchError instanceof
            Error
            ? fetchError.message.replace(
                /^internal\s*:\s*/i,
                "",
              )
            : "Could not find communities.",
        );
      } finally {
        setFetching(false);
      }
    };

  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html: css,
        }}
      />

      <div className="communities-page">
        <main className="communities-shell">
          <header className="communities-header">
            <div>
              <h1 className="communities-title">
                Communities
              </h1>

              <p className="communities-subtitle">
                All Reddit communities Bantico has found for this workspace. Saved results load from Firebase, and you can run a fresh community search at any time.
              </p>
            </div>

            <button
              type="button"
              className="fetch-button"
              onClick={() => {
                void findCommunities();
              }}
              disabled={
                !workspaceReady ||
                redditConnected !== true ||
                fetching
              }
              title={
                redditConnected === false
                  ? "Connect Reddit to find communities"
                  : undefined
              }
            >
              {fetching ? (
                <Loader2
                  size={14}
                  className="spin"
                />
              ) : (
                <RefreshCw
                  size={14}
                />
              )}

              {fetching
                ? "Finding…"
                : "Find communities"}
            </button>
          </header>

          <section>
            <div className="summary-row">
              <div className="summary-copy">
                <span>
                  <strong>
                    {
                      communities.length
                    }
                  </strong>{" "}
                  Communities
                </span>

                <span>
                  <strong>
                    {averageFit}%
                  </strong>{" "}
                  Avg. fit
                </span>
              </div>

              <div className="summary-meta">
                <span
                  className={`summary-dot ${
                    redditConnected === true
                      ? "is-connected"
                      : redditConnected === false
                        ? "is-disconnected"
                        : "is-loading"
                  }`}
                  aria-hidden="true"
                />

                {lastDiscoveryAtMs
                  ? `Last fetched ${formatLastSeen(
                      lastDiscoveryAtMs,
                    )}`
                  : redditConnected === true
                    ? "Reddit connected"
                    : redditConnected === false
                      ? "Reddit not connected"
                      : "Checking Reddit connection…"}
              </div>
            </div>

            {error ? (
              <div className="error-banner">
                <CircleAlert
                  size={15}
                  style={{
                    flexShrink: 0,
                    marginTop: 1,
                  }}
                />
                <span>
                  {error}
                </span>
              </div>
            ) : null}

            <div className="toolbar">
              <div className="search-wrap">
                <Search
                  size={14}
                  className="search-icon"
                />

                <input
                  className="search-input"
                  value={search}
                  onChange={(
                    event,
                  ) =>
                    setSearch(
                      event.target
                        .value,
                    )
                  }
                  placeholder="Search communities"
                  aria-label="Search communities"
                />
              </div>

              <div className="sort-wrap">
                <button
                  type="button"
                  className="sort-button"
                  aria-haspopup="menu"
                  aria-expanded={
                    sortOpen
                  }
                  onClick={() =>
                    setSortOpen(
                      (open) =>
                        !open,
                    )
                  }
                >
                  {sort === "fit"
                    ? "Best fit"
                    : sort ===
                        "members"
                      ? "Most members"
                      : "Name"}

                  <ChevronDown
                    size={13}
                  />
                </button>

                {sortOpen ? (
                  <div
                    className="sort-menu"
                    role="menu"
                  >
                    {[
                      {
                        value:
                          "fit" as const,
                        label:
                          "Best fit",
                      },
                      {
                        value:
                          "members" as const,
                        label:
                          "Most members",
                      },
                      {
                        value:
                          "name" as const,
                        label:
                          "Name",
                      },
                    ].map(
                      (option) => (
                        <button
                          key={
                            option.value
                          }
                          type="button"
                          role="menuitem"
                          className="sort-option"
                          onClick={() => {
                            setSort(
                              option.value,
                            );
                            setSortOpen(
                              false,
                            );
                          }}
                        >
                          <span>
                            {
                              option.label
                            }
                          </span>

                          {sort ===
                          option.value ? (
                            <span
                              className="sort-selected"
                              aria-hidden="true"
                            />
                          ) : null}
                        </button>
                      ),
                    )}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="table-shell">
              <div className="table-header">
                <span>
                  Community
                </span>
                <span>Fit</span>
                <span>Members</span>
                <span>
                  Why it fits
                </span>
                <span />
              </div>

              {visibleCommunities.length >
              0 ? (
                visibleCommunities.map(
                  (community) => (
                    <div
                      className="community-row"
                      key={
                        community.name
                      }
                    >
                      <button
                        type="button"
                        className="community-primary"
                        style={{
                          border: 0,
                          background:
                            "transparent",
                          padding: 0,
                          textAlign:
                            "left",
                          cursor:
                            "pointer",
                        }}
                        onClick={() =>
                          setSelectedCommunity(
                            community,
                          )
                        }
                      >
                        <span className="community-icon">
                          <Hash
                            size={16}
                          />
                        </span>

                        <span className="community-copy">
                          <span className="community-name">
                            r/
                            {
                              community.name
                            }
                          </span>

                          <span className="community-description">
                            {community.title ||
                              community.description ||
                              "Reddit community"}
                          </span>
                        </span>
                      </button>

                      <span className="fit-pill">
                        {Math.round(
                          community.fitScore,
                        )}
                        %
                      </span>

                      <span className="member-count">
                        {formatSubscribers(
                          community.subscribers,
                        )}
                      </span>

                      <span
                        className="reason-copy"
                        title={
                          community.reason ||
                          community.audienceFit
                        }
                      >
                        {community.reason ||
                          community.audienceFit ||
                          "Matches your saved business profile"}
                      </span>

                      <span className="community-actions">
                        <span className="source-pill">
                          <Database
                            size={11}
                          />
                          Saved
                        </span>

                        <a
                          className="icon-button"
                          href={
                            community.redditUrl
                          }
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Open r/${community.name} on Reddit`}
                          title="Open on Reddit"
                        >
                          <ExternalLink
                            size={14}
                          />
                        </a>
                      </span>
                    </div>
                  ),
                )
              ) : (
                <div className="empty-state">
                  <div className="empty-icon">
                    <Users
                      size={18}
                    />
                  </div>

                  <div className="empty-title">
                    {search
                      ? "No communities match your search"
                      : redditConnected === false
                        ? "Connect Reddit to discover communities"
                        : "No communities found yet"}
                  </div>

                  <div className="empty-copy">
                    {search
                      ? "Try a different community name, topic, or keyword."
                      : redditConnected === false
                        ? "Once Reddit is connected, Bantico can find communities that match this business and use them for Post Outreach."
                        : redditConnected === null
                          ? "Checking the Reddit connection for this workspace…"
                          : "Click “Find communities” to discover Reddit communities that match the business profile saved for this workspace."}
                  </div>
                </div>
              )}
            </div>
          </section>

          {selectedCommunity ? (
            <section className="details-panel">
              <div className="details-header">
                <div>
                  <div className="details-title">
                    r/
                    {
                      selectedCommunity.name
                    }
                  </div>

                  <div
                    style={{
                      marginTop: 2,
                      color:
                        "var(--fg-2)",
                      fontSize: 11,
                    }}
                  >
                    {selectedCommunity.title ||
                      `${Math.round(
                        selectedCommunity.fitScore,
                      )}% fit`}
                  </div>
                </div>

                <a
                  href={
                    selectedCommunity.redditUrl
                  }
                  target="_blank"
                  rel="noreferrer"
                  className="fetch-button"
                  style={{
                    height: 30,
                  }}
                >
                  Open Reddit
                  <ArrowUpRight
                    size={13}
                  />
                </a>
              </div>

              <div className="details-grid">
                <div className="details-card">
                  <div className="details-label">
                    Audience fit
                  </div>

                  <div className="details-body">
                    {selectedCommunity.audienceFit ||
                      selectedCommunity.reason ||
                      "No audience-fit explanation saved yet."}
                  </div>
                </div>

                <div className="details-card">
                  <div className="details-label">
                    Suggested post angles
                  </div>

                  <div className="details-body">
                    {selectedCommunity
                      .suggestedPostAngles
                      .length >
                    0 ? (
                      <ul className="angle-list">
                        {selectedCommunity.suggestedPostAngles.map(
                          (
                            angle,
                            index,
                          ) => (
                            <li
                              key={`${angle}-${index}`}
                            >
                              {angle}
                            </li>
                          ),
                        )}
                      </ul>
                    ) : (
                      "No post angles saved yet."
                    )}
                  </div>
                </div>
              </div>
            </section>
          ) : null}
        </main>
      </div>
    </>
  );
}
