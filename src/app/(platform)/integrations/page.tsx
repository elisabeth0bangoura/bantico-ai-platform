"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Plus,
  Check,
  CircleDot,
  LoaderCircle,
  MessageCircle,
  MessagesSquare,
  Search,
  Users,
} from "lucide-react";

import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query as firestoreQuery,
  where,
} from "firebase/firestore";
import {
  getFunctions,
  httpsCallable,
} from "firebase/functions";

import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

type IntegrationCategory = "Social" | "Messaging" | "Email";

type IntegrationStatus = "connected" | "available" | "coming_soon";

type Capability = "Messages" | "Comments" | "Contacts";

type Integration = {
  id: string;
  name: string;
  description: string;
  category: IntegrationCategory;
  status: IntegrationStatus;
  logoUrl: string;
  capabilities: Capability[];
};

const BRANDFETCH_CLIENT_ID = "1idHhyM4UatCQKFblcg";

function getBrandfetchLogo(domain: string) {
  return `https://cdn.brandfetch.io/domain/${domain}/w/128/h/128/type/icon?c=${BRANDFETCH_CLIENT_ID}`;
}

const CATEGORY_OPTIONS = ["All", "Social", "Messaging", "Email"] as const;

const INTEGRATIONS: Integration[] = [
  {
    id: "reddit",
    name: "Reddit",
    description:
      "Sync Reddit chats, posts, comments, profile context, and follow-ups into Bantico.",
    category: "Social",
    status: "available",
    logoUrl: getBrandfetchLogo("reddit.com"),
    capabilities: ["Messages", "Comments", "Contacts"],
  },
  {
    id: "instagram",
    name: "Instagram",
    description:
      "Bring Instagram DMs, comments, profile context, and follow-ups into Bantico.",
    category: "Social",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("instagram.com"),
    capabilities: ["Messages", "Comments", "Contacts"],
  },
  {
    id: "facebook-messenger",
    name: "Facebook Messenger",
    description:
      "Bring Messenger conversations and Facebook page comments into one relationship timeline.",
    category: "Messaging",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("messenger.com"),
    capabilities: ["Messages", "Comments", "Contacts"],
  },
  {
    id: "whatsapp",
    name: "WhatsApp",
    description:
      "Connect WhatsApp Business conversations to the right relationship record.",
    category: "Messaging",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("whatsapp.com"),
    capabilities: ["Messages", "Contacts"],
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    description:
      "Sync LinkedIn conversations, profile context, and professional relationship activity.",
    category: "Social",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("linkedin.com"),
    capabilities: ["Messages", "Comments", "Contacts"],
  },
  {
    id: "x",
    name: "X",
    description:
      "Bring X direct messages, replies, mentions, and profile context into Bantico.",
    category: "Social",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("x.com"),
    capabilities: ["Messages", "Comments", "Contacts"],
  },
  {
    id: "tiktok",
    name: "TikTok",
    description:
      "Connect TikTok messages, comments, and creator or lead profile context.",
    category: "Social",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("tiktok.com"),
    capabilities: ["Messages", "Comments", "Contacts"],
  },
  {
    id: "gmail",
    name: "Gmail",
    description:
      "Add email threads to the same relationship timeline as social conversations.",
    category: "Email",
    status: "available",
    logoUrl: getBrandfetchLogo("gmail.com"),
    capabilities: ["Messages", "Contacts"],
  },
  {
    id: "outlook",
    name: "Microsoft Outlook",
    description:
      "Sync Outlook email conversations and keep follow-ups visible across relationship records.",
    category: "Email",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("outlook.com"),
    capabilities: ["Messages", "Contacts"],
  },
  {
    id: "slack",
    name: "Slack",
    description:
      "Connect Slack conversations and preserve relationship context across channels and teams.",
    category: "Messaging",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("slack.com"),
    capabilities: ["Messages", "Contacts"],
  },
  {
    id: "discord",
    name: "Discord",
    description:
      "Bring Discord direct messages and community conversations into Bantico.",
    category: "Messaging",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("discord.com"),
    capabilities: ["Messages", "Comments", "Contacts"],
  },
];


type SupportedIntegrationId = "reddit" | "gmail";

type WorkspaceIds = {
  organisationId: string;
  workspaceId: string;
};

type PendingIntegrationConnect = WorkspaceIds & {
  integration: SupportedIntegrationId;
  startedAt: number;
};

type StartIntegrationResponse = {
  authUrl?: string;
};

type RedditConnectionResponse = {
  connected?: boolean;
  accountId?: string | null;
  username?: string | null;
  profileId?: string | null;
};

type GmailConnectionResponse = {
  connected?: boolean;
  email?: string | null;
  scope?: string | null;
};

type DisconnectIntegrationResponse = {
  success?: boolean;
  connected?: boolean;
};

type ConnectionDetails = Partial<Record<SupportedIntegrationId, string>>;

const FIREBASE_FUNCTIONS_REGION = "europe-west3";
const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";
const PENDING_CONNECT_KEY = "bantico:pending-integration-connect";
const PENDING_CONNECT_TTL_MS = 30 * 60 * 1000;

function cleanStoredId(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function persistWorkspaceIds(ids: WorkspaceIds) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_KEY,
      ids.organisationId,
    );
    window.sessionStorage.setItem(
      WORKSPACE_ID_KEY,
      ids.workspaceId,
    );
  } catch {
    // Browser storage should never block integrations.
  }
}

function readStoredWorkspaceIds(): WorkspaceIds {
  if (typeof window === "undefined") {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    organisationId =
      window.sessionStorage.getItem(ORGANISATION_ID_KEY)?.trim() || "";
    workspaceId =
      window.sessionStorage.getItem(WORKSPACE_ID_KEY)?.trim() || "";

    if (!organisationId || !workspaceId) {
      const rawDraft =
        window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          organisationId?: unknown;
          workspaceId?: unknown;
        };

        organisationId =
          organisationId ||
          cleanStoredId(draft.organisationId);
        workspaceId =
          workspaceId ||
          cleanStoredId(draft.workspaceId);
      }
    }
  } catch {
    // Ignore unavailable/malformed browser storage.
  }

  return {
    organisationId,
    workspaceId,
  };
}

async function resolveWorkspaceIds(uid: string): Promise<WorkspaceIds | null> {
  const stored = readStoredWorkspaceIds();

  if (stored.organisationId && stored.workspaceId) {
    return stored;
  }

  // Some existing Bantico user documents may already carry the canonical IDs.
  try {
    const userSnapshot = await getDoc(
      doc(db, "users", uid),
    );

    if (userSnapshot.exists()) {
      const userData = userSnapshot.data() as Record<string, unknown>;
      const onboarding =
        userData.onboarding &&
        typeof userData.onboarding === "object"
          ? (userData.onboarding as Record<string, unknown>)
          : {};

      const organisationId =
        cleanStoredId(userData.organisationId) ||
        cleanStoredId(onboarding.organisationId);
      const workspaceId =
        cleanStoredId(userData.workspaceId) ||
        cleanStoredId(onboarding.workspaceId);

      if (organisationId && workspaceId) {
        const ids = {
          organisationId,
          workspaceId,
        };
        persistWorkspaceIds(ids);
        return ids;
      }
    }
  } catch {
    // Continue to membership/owner resolution.
  }

  // Team/member compatibility: accept canonical IDs when a user membership
  // contains both organisationId and workspaceId.
  for (const membershipCollection of [
    "workspaceMemberships",
    "WorkspaceMemberships",
  ]) {
    try {
      const membershipSnapshot = await getDocs(
        collection(
          db,
          "users",
          uid,
          membershipCollection,
        ),
      );

      for (const membershipDocument of membershipSnapshot.docs) {
        const data = membershipDocument.data() as Record<string, unknown>;
        const active =
          data.active !== false &&
          cleanStoredId(data.status).toLowerCase() !== "disabled";

        if (!active) continue;

        const organisationId =
          cleanStoredId(data.organisationId);
        const workspaceId =
          cleanStoredId(data.workspaceId) ||
          membershipDocument.id;

        if (organisationId && workspaceId) {
          const ids = {
            organisationId,
            workspaceId,
          };
          persistWorkspaceIds(ids);
          return ids;
        }
      }
    } catch {
      // Try the next supported membership shape.
    }
  }

  // Owner fallback used by Bantico's current canonical onboarding:
  // Organisation/{organisationId}/WorkSpace/{workspaceId}.
  const organisations = await getDocs(
    firestoreQuery(
      collection(db, "Organisation"),
      where("ownerUid", "==", uid),
      limit(5),
    ),
  );

  const selectedWorkspaceHint =
    typeof window !== "undefined"
      ? (
          window.localStorage.getItem("bantico:selectedWorkspaceId") ||
          window.localStorage.getItem("workspaceId") ||
          ""
        ).trim()
      : "";

  for (const organisationDocument of organisations.docs) {
    const organisationId = organisationDocument.id;
    const organisationData =
      organisationDocument.data() as Record<string, unknown>;
    const currentWorkspaceId =
      cleanStoredId(organisationData.currentWorkspaceId);

    if (selectedWorkspaceHint || currentWorkspaceId) {
      const candidateWorkspaceIds = Array.from(
        new Set(
          [
            selectedWorkspaceHint,
            currentWorkspaceId,
          ].filter(Boolean),
        ),
      );

      for (const workspaceId of candidateWorkspaceIds) {
        try {
          const workspaceSnapshot = await getDoc(
            doc(
              db,
              "Organisation",
              organisationId,
              "WorkSpace",
              workspaceId,
            ),
          );

          if (workspaceSnapshot.exists()) {
            const ids = {
              organisationId,
              workspaceId,
            };
            persistWorkspaceIds(ids);
            return ids;
          }
        } catch {
          // Fall through to the owned workspace query.
        }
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
        where("ownerUid", "==", uid),
        limit(5),
      ),
    );

    if (!workspaces.empty) {
      const ids = {
        organisationId,
        workspaceId: workspaces.docs[0].id,
      };
      persistWorkspaceIds(ids);
      return ids;
    }
  }

  return null;
}

function writePendingConnect(
  integration: SupportedIntegrationId,
  ids: WorkspaceIds,
) {
  if (typeof window === "undefined") return;

  const pending: PendingIntegrationConnect = {
    integration,
    organisationId: ids.organisationId,
    workspaceId: ids.workspaceId,
    startedAt: Date.now(),
  };

  try {
    window.sessionStorage.setItem(
      PENDING_CONNECT_KEY,
      JSON.stringify(pending),
    );
  } catch {
    // Analytics dedupe storage should not block OAuth.
  }
}

function readPendingConnect(): PendingIntegrationConnect | null {
  if (typeof window === "undefined") return null;

  try {
    const raw =
      window.sessionStorage.getItem(PENDING_CONNECT_KEY);

    if (!raw) return null;

    const parsed =
      JSON.parse(raw) as Partial<PendingIntegrationConnect>;

    if (
      (parsed.integration !== "reddit" &&
        parsed.integration !== "gmail") ||
      !cleanStoredId(parsed.organisationId) ||
      !cleanStoredId(parsed.workspaceId) ||
      typeof parsed.startedAt !== "number"
    ) {
      window.sessionStorage.removeItem(PENDING_CONNECT_KEY);
      return null;
    }

    if (
      Date.now() - parsed.startedAt >
      PENDING_CONNECT_TTL_MS
    ) {
      window.sessionStorage.removeItem(PENDING_CONNECT_KEY);
      return null;
    }

    return {
      integration: parsed.integration,
      organisationId: cleanStoredId(parsed.organisationId),
      workspaceId: cleanStoredId(parsed.workspaceId),
      startedAt: parsed.startedAt,
    };
  } catch {
    return null;
  }
}

function clearPendingConnect() {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.removeItem(PENDING_CONNECT_KEY);
  } catch {
    // Ignore browser storage failures.
  }
}

function buildIntegrationReturnUrl() {
  const url = new URL(window.location.href);

  // Do not send old Gmail callback state into a new OAuth flow.
  url.searchParams.delete("gmail");
  url.searchParams.delete("reason");
  url.searchParams.delete("email");

  return url.toString();
}

function cleanGmailCallbackParams() {
  if (typeof window === "undefined") return;

  const url = new URL(window.location.href);

  if (
    !url.searchParams.has("gmail") &&
    !url.searchParams.has("reason") &&
    !url.searchParams.has("email")
  ) {
    return;
  }

  url.searchParams.delete("gmail");
  url.searchParams.delete("reason");
  url.searchParams.delete("email");

  window.history.replaceState(
    window.history.state,
    "",
    `${url.pathname}${url.search}${url.hash}`,
  );
}

function isSupportedIntegrationId(
  value: string,
): value is SupportedIntegrationId {
  return value === "reddit" || value === "gmail";
}

function BrandLogo({ integration }: { integration: Integration }) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-[7px]">
      {!failed && (
        <img
          src={integration.logoUrl}
          alt={`${integration.name} logo`}
          className="block h-full w-full rounded-[5px] object-contain"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}

function CapabilityIcon({ capability }: { capability: Capability }) {
  const Icon =
    capability === "Messages"
      ? MessagesSquare
      : capability === "Comments"
        ? MessageCircle
        : Users;

  return (
    <span
      title={capability}
      className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-[#E7E7E7] bg-white text-[#626262]"
    >
      <Icon className="h-[14px] w-[14px]" strokeWidth={1.75} />
    </span>
  );
}

function StatusBadge({ status }: { status: IntegrationStatus }) {
  if (status === "connected") {
    return (
      <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[8px] border border-[#CBE9D3] bg-[#F2FBF5] px-2.5 text-[12px] font-medium text-[#2E7543]">
        <Check className="h-[13px] w-[13px]" strokeWidth={2} />
        Connected
      </span>
    );
  }

  if (status === "coming_soon") {
    return (
      <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[8px] border border-[#E3E3E3] bg-[#FAFAFA] px-2.5 text-[12px] font-medium text-[#777777]">
        <CircleDot className="h-[12px] w-[12px]" strokeWidth={1.8} />
        Coming soon
      </span>
    );
  }

  return (
    <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[8px] border border-[#DADADA] bg-white px-2.5 text-[12px] font-medium text-[#555555]">
      <CircleDot className="h-[12px] w-[12px]" strokeWidth={1.8} />
      Available
    </span>
  );
}

function IntegrationCard({
  integration,
  connected,
  busy,
  checking,
  detail,
  onConnect,
  onDisconnect,
}: {
  integration: Integration;
  connected: boolean;
  busy: boolean;
  checking: boolean;
  detail?: string;
  onConnect: (integration: Integration) => Promise<void>;
  onDisconnect: (integration: Integration) => Promise<void>;
}) {
  const comingSoon = integration.status === "coming_soon";
  const supported = isSupportedIntegrationId(integration.id);

  const effectiveStatus: IntegrationStatus = connected
    ? "connected"
    : integration.status;

  return (
    <article
      aria-disabled={comingSoon}
      className={[
        "group flex min-h-[230px] flex-col rounded-[14px] border border-[#E7E7E7] bg-white p-4 transition-[border-color,box-shadow,transform,opacity] duration-150",
        comingSoon
          ? "cursor-not-allowed opacity-60"
          : "hover:-translate-y-[1px] hover:border-[#D8D8D8] hover:shadow-[0_8px_24px_rgba(0,0,0,0.045)]",
      ].join(" ")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandLogo integration={integration} />

          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold tracking-[-0.01em] text-[#202020]">
              {integration.name}
            </h2>

            <p className="mt-0.5 text-[12px] text-[#8A8A8A]">
              {integration.category}
            </p>
          </div>
        </div>

        <StatusBadge status={effectiveStatus} />
      </div>

      <p className="mt-4 min-h-[60px] text-[13px] leading-[1.55] text-[#666666]">
        {integration.description}
      </p>

      {connected && detail ? (
        <p className="-mt-2 mb-2 truncate text-[12px] text-[#7A7A7A]">
          Connected as {detail}
        </p>
      ) : null}

      <div className="mt-auto flex items-end justify-between gap-3 pt-5">
        <div className="flex items-center gap-1.5">
          {integration.capabilities.map((capability) => (
            <CapabilityIcon key={capability} capability={capability} />
          ))}
        </div>

        {connected ? (
          <button
            type="button"
            disabled={busy || checking || !supported}
            onClick={() => void onDisconnect(integration)}
            className="inline-flex h-[34px] items-center justify-center gap-[6px] rounded-[8px] border border-[#E4E5E7] bg-white px-[11px] text-[12.5px] font-[500] text-[#33353A] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition hover:bg-[#FAFAFA] disabled:cursor-wait disabled:opacity-50"
          >
            {busy ? (
              <LoaderCircle
                className="h-[13px] w-[13px] animate-spin"
                strokeWidth={1.8}
              />
            ) : null}
            {busy ? "Disconnecting..." : "Disconnect"}
          </button>
        ) : comingSoon ? (
          <button
            type="button"
            disabled
            className="inline-flex h-[34px] cursor-not-allowed items-center justify-center rounded-[8px] border border-[#E4E5E7] bg-[#F7F7F7] px-[11px] text-[12.5px] font-[500] text-[#A0A3A8]"
          >
            Coming soon
          </button>
        ) : (
          <button
            type="button"
            disabled={busy || checking || !supported}
            onClick={() => void onConnect(integration)}
            className="inline-flex h-[34px] items-center justify-center gap-[6px] rounded-[8px] border border-[#E4E5E7] bg-white px-[11px] text-[12.5px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition hover:bg-[#FAFAFA] disabled:cursor-wait disabled:opacity-50"
          >
            {busy || checking ? (
              <LoaderCircle
                className="h-[13px] w-[13px] animate-spin"
                strokeWidth={1.8}
              />
            ) : (
              <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            )}
            {busy
              ? "Connecting..."
              : checking
                ? "Checking..."
                : "Connect"}
          </button>
        )}
      </div>
    </article>
  );
}

export default function IntegrationsPage() {
  const [query, setQuery] = useState("");

  const [category, setCategory] =
    useState<(typeof CATEGORY_OPTIONS)[number]>("All");

  const [currentUserId, setCurrentUserId] =
    useState<string | null>(auth.currentUser?.uid || null);

  const [authReady, setAuthReady] =
    useState(Boolean(auth.currentUser));

  const [workspaceIds, setWorkspaceIds] =
    useState<WorkspaceIds | null>(null);

  const [connectedIds, setConnectedIds] =
    useState<string[]>([]);

  const [connectionDetails, setConnectionDetails] =
    useState<ConnectionDetails>({});

  const [checkingConnections, setCheckingConnections] =
    useState(true);

  const [busyIntegrationId, setBusyIntegrationId] =
    useState<SupportedIntegrationId | null>(null);

  const [integrationError, setIntegrationError] =
    useState<string | null>(null);

  const filteredIntegrations = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    return INTEGRATIONS.filter((integration) => {
      const matchesCategory =
        category === "All" || integration.category === category;

      const matchesQuery =
        !normalizedQuery ||
        integration.name.toLowerCase().includes(normalizedQuery) ||
        integration.description.toLowerCase().includes(normalizedQuery) ||
        integration.category.toLowerCase().includes(normalizedQuery);

      return matchesCategory && matchesQuery;
    });
  }, [category, query]);

  const markConnected = useCallback(
    (
      integration: SupportedIntegrationId,
      connected: boolean,
      detail?: string | null,
    ) => {
      setConnectedIds((current) => {
        if (connected) {
          return current.includes(integration)
            ? current
            : [...current, integration];
        }

        return current.filter(
          (integrationId) =>
            integrationId !== integration,
        );
      });

      setConnectionDetails((current) => {
        const next = {
          ...current,
        };

        if (connected && detail) {
          next[integration] = detail;
        } else {
          delete next[integration];
        }

        return next;
      });
    },
    [],
  );

  useEffect(() => {
    return onAuthStateChanged(
      auth,
      (user) => {
        setCurrentUserId(user?.uid || null);
        setAuthReady(true);

        if (!user) {
          setWorkspaceIds(null);
          setConnectedIds([]);
          setConnectionDetails({});
          setCheckingConnections(false);
          setIntegrationError(
            "Sign in to manage integrations.",
          );
        }
      },
      (error) => {
        setAuthReady(true);
        setCheckingConnections(false);
        setIntegrationError(
          error.message ||
          "Bantico could not read your sign-in state.",
        );
      },
    );
  }, []);

  useEffect(() => {
    if (!authReady) return;

    if (!currentUserId) {
      setCheckingConnections(false);
      return;
    }

    let cancelled = false;

    async function loadIntegrationState(uid: string) {
      setCheckingConnections(true);
      setIntegrationError(null);

      try {
        const ids =
          await resolveWorkspaceIds(uid);

        if (!ids) {
          throw new Error(
            "Bantico could not resolve your Organisation and Workspace.",
          );
        }

        if (cancelled) return;

        setWorkspaceIds(ids);

        const functions =
          getFunctions(
            auth.app,
            FIREBASE_FUNCTIONS_REGION,
          );

        const getRedditConnection =
          httpsCallable<
            WorkspaceIds,
            RedditConnectionResponse
          >(
            functions,
            "getMyZernioRedditConnection",
          );

        const getGmailConnection =
          httpsCallable<
            WorkspaceIds,
            GmailConnectionResponse
          >(
            functions,
            "getGmailConnection",
          );

        const pending =
          readPendingConnect();

        const shouldRetryReddit =
          pending?.integration === "reddit" &&
          pending.organisationId ===
            ids.organisationId &&
          pending.workspaceId ===
            ids.workspaceId;

        let redditResult:
          | RedditConnectionResponse
          | null = null;

        let redditError:
          | unknown = null;

        const redditAttempts =
          shouldRetryReddit ? 4 : 1;

        for (
          let attempt = 0;
          attempt < redditAttempts;
          attempt += 1
        ) {
          try {
            const response =
              await getRedditConnection(ids);

            redditResult =
              response.data;

            if (
              redditResult.connected ||
              attempt ===
                redditAttempts - 1
            ) {
              break;
            }

            await new Promise((resolve) =>
              window.setTimeout(
                resolve,
                900,
              ),
            );
          } catch (error) {
            redditError = error;
            break;
          }
        }

        const gmailSettled =
          await Promise.allSettled([
            getGmailConnection(ids),
          ]);

        const gmailResult =
          gmailSettled[0].status ===
          "fulfilled"
            ? gmailSettled[0].value.data
            : null;

        const redditConnected =
          redditResult?.connected === true;

        const gmailConnected =
          gmailResult?.connected === true;

        if (cancelled) return;

        markConnected(
          "reddit",
          redditConnected,
          redditResult?.username
            ? `u/${redditResult.username}`
            : null,
        );

        markConnected(
          "gmail",
          gmailConnected,
          gmailResult?.email || null,
        );

        const callbackParams =
          new URLSearchParams(
            window.location.search,
          );

        const gmailCallbackStatus =
          callbackParams.get("gmail");

        if (
          gmailCallbackStatus === "error"
        ) {
          if (
            pending?.integration ===
            "gmail"
          ) {
            clearPendingConnect();
          }

          setIntegrationError(
            "Gmail was not connected. You can try again.",
          );
        }

        if (
          pending &&
          pending.organisationId ===
            ids.organisationId &&
          pending.workspaceId ===
            ids.workspaceId
        ) {
          const confirmed =
            pending.integration ===
            "reddit"
              ? redditConnected
              : gmailConnected;

          if (confirmed) {
            identifyMixpanelUser(uid);

            trackMixpanel(
              "Integration Connected",
              {
                userId: uid,
                integration:
                  pending.integration,
                source:
                  "integrations",
                organisationId:
                  ids.organisationId,
                workspaceId:
                  ids.workspaceId,
              },
            );

            clearPendingConnect();
          }
        }

        if (
          redditError &&
          gmailSettled[0].status ===
            "rejected"
        ) {
          throw new Error(
            "Bantico could not check your Reddit or Gmail connection.",
          );
        }

        cleanGmailCallbackParams();
      } catch (error) {
        if (!cancelled) {
          setIntegrationError(
            error instanceof Error
              ? error.message
              : "Bantico could not load your integrations.",
          );
        }
      } finally {
        if (!cancelled) {
          setCheckingConnections(false);
        }
      }
    }

    void loadIntegrationState(
      currentUserId,
    );

    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    currentUserId,
    markConnected,
  ]);

  async function getReadyWorkspaceIds() {
    const currentUser =
      auth.currentUser;

    if (!currentUser) {
      throw new Error(
        "You must be signed in to manage integrations.",
      );
    }

    if (workspaceIds) {
      return {
        userId: currentUser.uid,
        ids: workspaceIds,
      };
    }

    const ids =
      await resolveWorkspaceIds(
        currentUser.uid,
      );

    if (!ids) {
      throw new Error(
        "Bantico could not resolve your Organisation and Workspace.",
      );
    }

    setWorkspaceIds(ids);

    return {
      userId: currentUser.uid,
      ids,
    };
  }

  async function handleConnect(
    integration: Integration,
  ) {
    if (
      !isSupportedIntegrationId(
        integration.id,
      ) ||
      busyIntegrationId
    ) {
      return;
    }

    setBusyIntegrationId(
      integration.id,
    );
    setIntegrationError(null);

    try {
      const {
        ids,
      } =
        await getReadyWorkspaceIds();

      const functions =
        getFunctions(
          auth.app,
          FIREBASE_FUNCTIONS_REGION,
        );

      const returnUrl =
        buildIntegrationReturnUrl();

      writePendingConnect(
        integration.id,
        ids,
      );

      if (
        integration.id === "reddit"
      ) {
        const startRedditConnect =
          httpsCallable<
            WorkspaceIds & {
              returnUrl: string;
            },
            StartIntegrationResponse
          >(
            functions,
            "startZernioRedditConnect",
          );

        const result =
          await startRedditConnect({
            ...ids,
            returnUrl,
          });

        const authUrl =
          cleanStoredId(
            result.data?.authUrl,
          );

        if (!authUrl) {
          throw new Error(
            "Reddit did not return an authorization URL.",
          );
        }

        window.location.assign(
          authUrl,
        );
        return;
      }

      const startGmailConnect =
        httpsCallable<
          WorkspaceIds & {
            returnUrl: string;
          },
          StartIntegrationResponse
        >(
          functions,
          "startGmailOAuth",
        );

      const result =
        await startGmailConnect({
          ...ids,
          returnUrl,
        });

      const authUrl =
        cleanStoredId(
          result.data?.authUrl,
        );

      if (!authUrl) {
        throw new Error(
          "Gmail did not return an authorization URL.",
        );
      }

      window.location.assign(
        authUrl,
      );
    } catch (error) {
      clearPendingConnect();

      setIntegrationError(
        error instanceof Error
          ? error.message
          : `Could not connect ${integration.name}.`,
      );

      setBusyIntegrationId(null);
    }
  }

  async function handleDisconnect(
    integration: Integration,
  ) {
    if (
      !isSupportedIntegrationId(
        integration.id,
      ) ||
      busyIntegrationId
    ) {
      return;
    }

    const confirmed =
      window.confirm(
        `Disconnect ${integration.name} from Bantico?`,
      );

    if (!confirmed) return;

    setBusyIntegrationId(
      integration.id,
    );
    setIntegrationError(null);

    try {
      const {
        userId,
        ids,
      } =
        await getReadyWorkspaceIds();

      const functions =
        getFunctions(
          auth.app,
          FIREBASE_FUNCTIONS_REGION,
        );

      const functionName =
        integration.id === "reddit"
          ? "disconnectMyZernioReddit"
          : "disconnectGmail";

      const disconnect =
        httpsCallable<
          WorkspaceIds,
          DisconnectIntegrationResponse
        >(
          functions,
          functionName,
        );

      const result =
        await disconnect(ids);

      if (
        result.data?.success === false ||
        result.data?.connected === true
      ) {
        throw new Error(
          `${integration.name} did not confirm the disconnect.`,
        );
      }

      markConnected(
        integration.id,
        false,
      );

      identifyMixpanelUser(
        userId,
      );

      trackMixpanel(
        "Integration Disconnected",
        {
          userId,
          integration:
            integration.id,
          source:
            "integrations",
          organisationId:
            ids.organisationId,
          workspaceId:
            ids.workspaceId,
        },
      );
    } catch (error) {
      setIntegrationError(
        error instanceof Error
          ? error.message
          : `Could not disconnect ${integration.name}.`,
      );
    } finally {
      setBusyIntegrationId(null);
    }
  }

  return (
    <main className="min-h-screen bg-[#fff] px-5 pb-16 pt-7 sm:px-7 lg:px-10">
      <div className="mx-auto w-full max-w-[1280px]">
        <div className="flex flex-col gap-5 border-b border-[#E7E7E7] pb-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[#1F1F1F]">
              Integrations
            </h1>

            <p className="mt-1.5 max-w-[680px] text-[14px] leading-6 text-[#6F6F6F]">
              Connect Reddit and Gmail now. Instagram, Facebook Messenger,
              WhatsApp, LinkedIn, X, TikTok, Outlook, Slack, and Discord are
              coming soon.
            </p>
          </div>

          <label className="flex h-9 w-full max-w-[310px] items-center gap-2 rounded-[9px] border border-[#DEDEDE] bg-white px-3 shadow-[0_1px_1px_rgba(0,0,0,0.02)] focus-within:border-[#BDBDBD]">
            <Search
              className="h-[15px] w-[15px] shrink-0 text-[#8B8B8B]"
              strokeWidth={1.8}
            />

            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search integrations"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-[#2B2B2B] outline-none placeholder:text-[#9B9B9B]"
            />
          </label>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          {CATEGORY_OPTIONS.map((option) => {
            const selected = option === category;

            return (
              <button
                key={option}
                type="button"
                onClick={() => setCategory(option)}
                className={[
                  "inline-flex h-[34px] items-center justify-center rounded-[8px] border px-[11px] text-[12.5px] font-[500] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition",
                  selected
                    ? "border-[#D8DADD] bg-[#F7F7F7] text-[#303236]"
                    : "border-[#E4E5E7] bg-white text-[#606368] hover:bg-[#FAFAFA]",
                ].join(" ")}
              >
                {option}
              </button>
            );
          })}
        </div>

        {integrationError ? (
          <div className="mt-4 rounded-[10px] border border-[#F0CECB] bg-[#FFF8F7] px-3 py-2 text-[12.5px] leading-5 text-[#9D3B33]">
            {integrationError}
          </div>
        ) : null}

        {filteredIntegrations.length > 0 ? (
          <section className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {filteredIntegrations.map((integration) => (
              <IntegrationCard
                key={integration.id}
                integration={integration}
                connected={connectedIds.includes(integration.id)}
                busy={busyIntegrationId === integration.id}
                checking={
                  checkingConnections &&
                  isSupportedIntegrationId(
                    integration.id,
                  )
                }
                detail={
                  isSupportedIntegrationId(
                    integration.id,
                  )
                    ? connectionDetails[
                        integration.id
                      ]
                    : undefined
                }
                onConnect={handleConnect}
                onDisconnect={handleDisconnect}
              />
            ))}
          </section>
        ) : (
          <div className="mt-5 rounded-[14px] border border-dashed border-[#D9D9D9] bg-white px-6 py-14 text-center">
            <p className="text-[14px] font-medium text-[#404040]">
              No integrations found
            </p>

            <p className="mt-1 text-[13px] text-[#858585]">
              Try another search term or category.
            </p>
          </div>
        )}
      </div>
    </main>
  );
}
