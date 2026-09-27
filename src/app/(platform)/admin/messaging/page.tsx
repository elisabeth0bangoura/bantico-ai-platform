"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Layers3, Plus } from "lucide-react";
import {
  collection,
  doc,
  onSnapshot,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import {
  getFunctions,
  httpsCallable,
} from "firebase/functions";

import { auth, db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import CreateCampaignModal from "./CreateCampaignModal";

type Platform = "linkedin" | "reddit" | "x";
type MessageKind = "request" | "dm" | "outreach";

type CampaignRecord = {
  id: string;
  name: string;
  platform: Platform | "";
  connectionRequestMessage: string;
  postAcceptanceMessage: string;
};

type LeadRecord = {
  id: string;
  campaignId: string;
  platform: Platform | "";
  stage: string;
  outreachStatus: string;
  outreachMessage: string;
  connectionRequestMessageSent: string;
  postAcceptanceMessageSent: string;
  requestSent: boolean;
  requestAccepted: boolean;
  replied: boolean;
};

type MessagePerformance = {
  id: string;
  message: string;
  displayMessage: string;
  kind: MessageKind;
  platform: Platform;
  campaignId: string;
  campaignName: string;
  sent: number;
  responses: number;
  configured: boolean;
};

type SavedLibraryMessage = {
  id: string;
  name: string;
  body: string;
  platform: Platform;
  kind: MessageKind;
};

const css = `
:root {
  --msg-bg:#fff;
  --msg-bg-2:#f5f5f5;
  --msg-bg-a1:#00000008;
  --msg-fg-1:#b3b3b3;
  --msg-fg-2:#999;
  --msg-fg-3:#666;
  --msg-fg-4:#181925;
  --msg-font:"OpenRunde","Open Runde","Inter",ui-sans-serif,system-ui,sans-serif;
  --msg-mono:SF Mono,Menlo,"OpenRunde","Open Runde",sans-serif;
}

*,
*::before,
*::after {
  box-sizing:border-box;
}

.msg-page {
  min-height:100dvh;
  width:100%;
  background:var(--msg-bg);
  color:var(--msg-fg-3);
  font-family:var(--msg-font);
  letter-spacing:-.02em;
}

.msg-shell {
  width:100%;
  min-width:0;
  padding:58px 12px 120px;
  display:flex;
  flex-direction:column;
  gap:42px;
}

.msg-header {
  width:100%;
  display:flex;
  align-items:flex-start;
  justify-content:space-between;
  gap:24px;
}

.msg-title {
  margin:0;
  color:var(--msg-fg-4);
  font-size:30px;
  line-height:38px;
  font-weight:500;
  letter-spacing:-.04em;
}

.msg-subtitle {
  margin:4px 0 0;
  color:var(--msg-fg-2);
  font-size:14px;
  line-height:20px;
}

.msg-subtitle-note {
  margin-top:3px;
  color:var(--msg-fg-1);
  font-size:11px;
  line-height:16px;
}

.msg-add-message-button {
  height:34px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:7px;
  padding:0 14px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:8px;
  background:#fff;
  color:var(--msg-fg-4);
  font:inherit;
  font-size:12px;
  line-height:16px;
  font-weight:500;
  white-space:nowrap;
  cursor:pointer;
  box-shadow:0 1px 2px rgba(0,0,0,.03);
  transition:background .15s ease,border-color .15s ease,transform .15s ease;
}

.msg-add-message-button:hover {
  background:#fafafa;
  border-color:rgba(24,25,37,.16);
}

.msg-add-message-button:active {
  transform:scale(.985);
}

.msg-list-panel {
  width:100%;
  min-width:0;
}

.msg-section-heading {
  width:100%;
  min-height:32px;
  display:flex;
  align-items:center;
  justify-content:flex-end;
  gap:18px;
  margin-bottom:12px;
}

.msg-section-heading > span {
  color:var(--msg-fg-2);
  font-size:12px;
}

.msg-controls {
  width:100%;
  margin:0 0 16px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
}

.msg-search-wrap {
  position:relative;
  width:100%;
  max-width:288px;
}

.msg-search-icon {
  position:absolute;
  left:10px;
  top:50%;
  transform:translateY(-50%);
  color:var(--msg-fg-2);
  pointer-events:none;
}

.msg-search-input {
  width:100%;
  height:32px;
  padding:0 12px 0 32px;
  border:0;
  border-radius:8px;
  outline:2px solid transparent;
  background:var(--msg-bg-2);
  color:var(--msg-fg-4);
  font:inherit;
  font-size:14px;
  font-weight:500;
}

.msg-search-input::placeholder {
  color:var(--msg-fg-1);
}

.msg-search-input:focus {
  outline-color:rgba(145,141,246,.55);
  box-shadow:0 0 0 2px rgba(218,217,252,.8);
}

.msg-platform-segment {
  position:relative;
  display:inline-flex;
  height:32px;
  align-items:stretch;
  justify-content:center;
  gap:2px;
  padding:1px;
  border-radius:999px;
  background:var(--msg-bg-a1);
  width:max-content;
  flex-shrink:0;
}

.msg-platform-button {
  position:relative;
  z-index:2;
  width:34px;
  height:30px;
  padding:0;
  border:0;
  border-radius:999px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:transparent;
  cursor:pointer;
}

.msg-platform-button img {
  width:15px;
  height:15px;
  object-fit:cover;
  display:block;
  border-radius:999px;
}

.msg-platform-pill {
  position:absolute;
  z-index:1;
  top:1px;
  width:34px;
  height:30px;
  border-radius:999px;
  background:#fff;
  box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.04);
  transition:left .18s ease;
}

.msg-platform-pill.pos-0 { left:1px; }
.msg-platform-pill.pos-1 { left:37px; }
.msg-platform-pill.pos-2 { left:73px; }
.msg-platform-pill.pos-3 { left:109px; }

.msg-table {
  width:100%;
  overflow:hidden;
  border:1px solid rgba(24,25,37,.11);
  border-radius:8px;
  background:#fff;
  box-shadow:0 1px 2px rgba(0,0,0,.02);
}

.msg-table-head,
.msg-row {
  display:grid;
  grid-template-columns:
    minmax(0,3.5fr)
    minmax(110px,1fr)
    minmax(125px,1fr)
    minmax(70px,.65fr)
    minmax(90px,.8fr)
    minmax(70px,.65fr);
  align-items:center;
  gap:16px;
  padding:0 14px;
}

.msg-table-head {
  min-height:38px;
  background:#fafafa;
  color:var(--msg-fg-2);
  font-family:var(--msg-mono);
  font-size:9px;
  line-height:14px;
  font-weight:600;
  letter-spacing:.07em;
  text-transform:uppercase;
}

.msg-table-head > div {
  white-space:nowrap;
}

.msg-table-head > :nth-child(n+4) {
  text-align:right;
}

.msg-row {
  min-height:64px;
  border-top:1px solid rgba(24,25,37,.055);
  color:var(--msg-fg-3);
}

.msg-row:first-of-type {
  border-top:0;
}

.msg-row:hover {
  background:#fafafa;
}

.msg-copy {
  min-width:0;
}

.msg-text {
  overflow:hidden;
  color:var(--msg-fg-4);
  font-size:12px;
  line-height:17px;
  font-weight:500;
  text-overflow:ellipsis;
  white-space:normal;
  display:-webkit-box;
  -webkit-box-orient:vertical;
  -webkit-line-clamp:2;
}

.msg-meta {
  overflow:hidden;
  margin-top:2px;
  color:var(--msg-fg-2);
  font-size:10px;
  line-height:14px;
  text-overflow:ellipsis;
  white-space:nowrap;
}

.msg-kind-pill,
.msg-channel-pill {
  width:max-content;
  max-width:100%;
  height:24px;
  display:inline-flex;
  align-items:center;
  gap:5px;
  padding:0 8px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:6px;
  background:#fff;
  color:var(--msg-fg-3);
  font-size:11px;
  line-height:16px;
  white-space:nowrap;
}

.msg-kind-pill {
  background:#fff;
}

.msg-channel-pill {
  padding-left:5px;
}

.msg-channel-pill img {
  width:15px;
  height:15px;
  object-fit:cover;
  border-radius:999px;
}

.msg-number {
  color:var(--msg-fg-3);
  font-family:var(--msg-mono);
  font-size:11px;
  line-height:16px;
  text-align:right;
}

.msg-rate {
  color:var(--msg-fg-3);
  font-family:var(--msg-mono);
  font-size:11px;
  line-height:16px;
  font-weight:600;
  text-align:right;
}

.msg-empty {
  padding:52px 20px;
  color:var(--msg-fg-2);
  font-size:13px;
  line-height:20px;
  text-align:center;
}

@media (max-width: 950px) {
  .msg-table {
    overflow-x:auto;
  }

  .msg-table-head,
  .msg-row {
    min-width:980px;
  }
}

@media (max-width: 700px) {
  .msg-shell {
    padding-left:18px;
    padding-right:18px;
  }

  .msg-controls {
    align-items:flex-start;
    flex-direction:column;
  }
}
`;

const BRAND_LOGOS: Record<Platform, string> = {
  linkedin: "https://cdn.brandfetch.io/linkedin.com/w/32/h/32",
  reddit: "https://cdn.brandfetch.io/reddit.com/w/32/h/32",
  x: "https://cdn.brandfetch.io/x.com/w/32/h/32",
};

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeMessage(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function readPlatform(data: DocumentData): Platform | "" {
  const raw = readString(
    data.platform ||
      data.sourcePlatform ||
      data.channel ||
      data.source ||
      data.provider,
  ).toLowerCase();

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

function hasReply(data: DocumentData): boolean {
  const stage = readString(data.stage).toLowerCase();
  const status = readString(
    data.outreachStatus ||
      data.status ||
      data.lastReplyStatus,
  ).toLowerCase();

  if (
    [
      "replied",
      "interested",
      "qualified",
      "positive",
      "meeting",
      "booked",
    ].some(
      (token) =>
        stage.includes(token) ||
        status.includes(token),
    )
  ) {
    return true;
  }

  return Boolean(
    data.lastReplyAt ||
      data.lastReplyAtMs ||
      data.repliedAt ||
      data.repliedAtMs ||
      data.firstReplyAt ||
      data.firstReplyAtMs,
  );
}

function requestWasSent(data: DocumentData): boolean {
  const status = readString(data.outreachStatus).toLowerCase();

  return Boolean(
    data.manualConnectionRequest === true ||
      data.linkedinInviteAlreadyExisted === true ||
      data.linkedinConnectionRequestSentAt ||
      data.connectionRequestSentAt ||
      data.inviteSentAt ||
      [
        "connection_requested",
        "connection_request_sent",
        "invite_sent",
        "invitation_sent",
        "connection_pending",
        "request_sent",
        "requested",
        "connected",
        "accepted",
        "message_sent",
        "dm_sent",
        "sent",
        "replied",
        "interested",
        "qualified",
        "meeting",
        "booked",
      ].includes(status),
  );
}

function requestWasAccepted(data: DocumentData): boolean {
  const status = readString(data.outreachStatus).toLowerCase();
  const requestStatus = readString(
    data.linkedinConnectionRequestStatus,
  ).toLowerCase();
  const connectionState = readString(
    data.linkedinConnectionState ||
      data.connectionState ||
      data.linkedinStatus,
  ).toLowerCase();

  return Boolean(
    data.linkedinConnectionAccepted === true ||
      requestStatus === "accepted" ||
      connectionState === "accepted" ||
      connectionState === "connected" ||
      data.linkedinConnectedAt ||
      data.linkedinConnectionAcceptedAt ||
      data.connectionAcceptedAt ||
      data.linkedinFirstMessageSentAt ||
      data.postAcceptanceMessageSentAt ||
      [
        "connected",
        "accepted",
        "message_sent",
        "dm_sent",
        "sent",
        "replied",
        "interested",
        "qualified",
        "meeting",
        "booked",
      ].includes(status),
  );
}

function mapCampaign(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): CampaignRecord {
  const data = snapshot.data();

  return {
    id: snapshot.id,
    name:
      readString(
        data.name ||
          data.campaignName ||
          data.title,
      ) || "Campaign",
    platform: readPlatform(data),
    connectionRequestMessage: readString(
      data.connectionRequestMessage,
    ),
    postAcceptanceMessage: readString(
      data.postAcceptanceMessage,
    ),
  };
}

function mapLead(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): LeadRecord {
  const data = snapshot.data();

  return {
    id: snapshot.id,
    campaignId: readString(data.campaignId),
    platform: readPlatform(data),
    stage: readString(data.stage),
    outreachStatus: readString(data.outreachStatus),
    outreachMessage: readString(data.outreachMessage),
    connectionRequestMessageSent: readString(
      data.connectionRequestMessageSent ||
        data.connectionRequestMessage,
    ),
    postAcceptanceMessageSent: readString(
      data.postAcceptanceMessageSent,
    ),
    requestSent: requestWasSent(data),
    requestAccepted: requestWasAccepted(data),
    replied: hasReply(data),
  };
}

function kindLabel(kind: MessageKind): string {
  if (kind === "request") return "Request message";
  if (kind === "dm") return "DM opener";
  return "Outreach message";
}

function channelLabel(platform: Platform): string {
  if (platform === "linkedin") return "LinkedIn";
  if (platform === "reddit") return "Reddit";
  return "X";
}

function SearchIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <circle
        cx="7"
        cy="7"
        r="4.25"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M10.3 10.3 14 14"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function MessagingPerformancePage() {
  const {
    loading: workspaceLoading,
    organisationId,
    workspaceId,
  } = useWorkspace();

  const [campaigns, setCampaigns] =
    useState<CampaignRecord[]>([]);
  const [leads, setLeads] =
    useState<LeadRecord[]>([]);
  const [savedMessages, setSavedMessages] =
    useState<SavedLibraryMessage[]>([]);
  const [query, setQuery] = useState("");
  const [platformFilter, setPlatformFilter] =
    useState<Platform | "all">("all");
  const [customMessageModalOpen, setCustomMessageModalOpen] =
    useState(false);
  const [customMessageModalResetKey, setCustomMessageModalResetKey] =
    useState(0);

  useEffect(() => {
    if (
      workspaceLoading ||
      !organisationId ||
      !workspaceId ||
      !auth.currentUser
    ) {
      return;
    }

    let disposed = false;
    let inFlight = false;

    const refreshMessagingPerformance = async () => {
      if (
        disposed ||
        inFlight ||
        document.visibilityState === "hidden"
      ) {
        return;
      }

      inFlight = true;

      try {
        const functions = getFunctions(
          auth.app,
          "europe-west3",
        );

        const syncConnectionStatuses =
          httpsCallable<
            {
              organisationId: string;
              workspaceId: string;
            },
            {
              success?: boolean;
              acceptedCount?: number;
              pendingCount?: number;
            }
          >(
            functions,
            "syncLinkedInConnectionStatusesNow",
            { timeout: 120_000 },
          );

        const syncLinkedInInbox =
          httpsCallable<
            {
              organisationId: string;
              workspaceId: string;
              maxChats?: number;
              messagesPerChat?: number;
            },
            {
              success?: boolean;
            }
          >(
            functions,
            "syncLinkedInInbox",
            { timeout: 300_000 },
          );

        await Promise.allSettled([
          syncConnectionStatuses({
            organisationId,
            workspaceId,
          }),
          syncLinkedInInbox({
            organisationId,
            workspaceId,
            maxChats: 50,
            messagesPerChat: 100,
          }),
        ]);
      } catch (error) {
        console.error(
          "[Bantico Messaging] Could not refresh LinkedIn performance data:",
          error,
        );
      } finally {
        inFlight = false;
      }
    };

    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") {
        void refreshMessagingPerformance();
      }
    };

    void refreshMessagingPerformance();

    const intervalId = window.setInterval(
      refreshMessagingPerformance,
      30_000,
    );

    document.addEventListener(
      "visibilitychange",
      refreshWhenVisible,
    );

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
      document.removeEventListener(
        "visibilitychange",
        refreshWhenVisible,
      );
    };
  }, [
    workspaceLoading,
    organisationId,
    workspaceId,
  ]);

  useEffect(() => {
    if (
      workspaceLoading ||
      !organisationId ||
      !workspaceId
    ) {
      setCampaigns([]);
      return;
    }

    const workspaceRef = doc(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
    );

    return onSnapshot(
      collection(workspaceRef, "Campaigns"),
      (snapshot) => {
        setCampaigns(
          snapshot.docs.map(mapCampaign),
        );
      },
      (error) => {
        console.error(
          "[Bantico Messaging] Could not load campaigns:",
          error,
        );
        setCampaigns([]);
      },
    );
  }, [
    workspaceLoading,
    organisationId,
    workspaceId,
  ]);

  useEffect(() => {
    if (
      workspaceLoading ||
      !organisationId ||
      !workspaceId
    ) {
      setLeads([]);
      return;
    }

    const workspaceRef = doc(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
    );

    return onSnapshot(
      collection(workspaceRef, "Leads"),
      (snapshot) => {
        setLeads(
          snapshot.docs.map(mapLead),
        );
      },
      (error) => {
        console.error(
          "[Bantico Messaging] Could not load leads:",
          error,
        );
        setLeads([]);
      },
    );
  }, [
    workspaceLoading,
    organisationId,
    workspaceId,
  ]);

  useEffect(() => {
    if (
      workspaceLoading ||
      !organisationId ||
      !workspaceId
    ) {
      setSavedMessages([]);
      return;
    }

    const messagesRef = collection(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
      "AutomationFlows",
      "message-library",
      "Messages",
    );

    return onSnapshot(
      messagesRef,
      (snapshot) => {
        const nextMessages =
          snapshot.docs
            .map((messageDocument) => {
              const data =
                messageDocument.data();

              const platform =
                readPlatform(data);

              if (!platform) {
                return null;
              }

              const rawKind =
                readString(
                  data.messageKind,
                ).toLowerCase();

              const kind: MessageKind =
                rawKind ===
                "connection_request"
                  ? "request"
                  : rawKind ===
                      "post_acceptance"
                    ? "dm"
                    : "outreach";

              const body =
                readString(
                  data.body ||
                    data.message ||
                    data.text ||
                    data.content,
                );

              if (!body) {
                return null;
              }

              return {
                id: messageDocument.id,
                name:
                  readString(
                    data.name ||
                      data.title,
                  ) ||
                  "Saved message",
                body,
                platform,
                kind,
              } satisfies SavedLibraryMessage;
            })
            .filter(
              (
                message,
              ): message is SavedLibraryMessage =>
                Boolean(message),
            );

        setSavedMessages(
          nextMessages,
        );
      },
      (error) => {
        console.error(
          "[Bantico Messaging] Could not load saved message library:",
          error,
        );
        setSavedMessages([]);
      },
    );
  }, [
    workspaceLoading,
    organisationId,
    workspaceId,
  ]);

  const campaignById = useMemo(() => {
    return new Map(
      campaigns.map((campaign) => [
        campaign.id,
        campaign,
      ]),
    );
  }, [campaigns]);

  const messageRows = useMemo(() => {
    const rows = new Map<
      string,
      MessagePerformance
    >();

    const makeKey = (
      platform: Platform,
      campaignId: string,
      kind: MessageKind,
    ) =>
      [
        platform,
        campaignId || "none",
        kind,
      ].join("|");

    const ensureRow = ({
      platform,
      campaignId,
      kind,
      message,
      configured,
    }: {
      platform: Platform;
      campaignId: string;
      kind: MessageKind;
      message: string;
      configured: boolean;
    }) => {
      const normalized =
        normalizeMessage(message);

      const displayMessage =
        kind === "request" && !normalized
          ? "Connection request. No note"
          : normalized || "Message";

      const key = makeKey(
        platform,
        campaignId,
        kind,
      );

      if (!rows.has(key)) {
        const campaign =
          campaignById.get(campaignId);

        rows.set(key, {
          id: key,
          message: normalized,
          displayMessage,
          kind,
          platform,
          campaignId,
          campaignName:
            campaign?.name || "Campaign",
          sent: 0,
          responses: 0,
          configured,
        });
      } else {
        const current = rows.get(key);

        if (current) {
          if (configured) {
            current.configured = true;

            if (normalized) {
              current.message = normalized;
              current.displayMessage = displayMessage;
            }
          } else if (
            !current.message &&
            normalized
          ) {
            current.message = normalized;
            current.displayMessage = displayMessage;
          }
        }
      }

      return rows.get(key)!;
    };

    // Saved reusable templates belong to Messaging even before
    // they are attached to a campaign or have any sends.
    savedMessages.forEach((message) => {
      const key =
        `library|${message.id}`;

      rows.set(key, {
        id: key,
        message:
          normalizeMessage(
            message.body,
          ),
        displayMessage:
          normalizeMessage(
            message.body,
          ) || "Message",
        kind:
          message.kind,
        platform:
          message.platform,
        campaignId: "",
        campaignName:
          message.name,
        sent: 0,
        responses: 0,
        configured: true,
      });
    });

    // Always show configured campaign messages, even before they have sends.
    campaigns.forEach((campaign) => {
      if (!campaign.platform) return;

      if (
        campaign.connectionRequestMessage
      ) {
        ensureRow({
          platform: campaign.platform,
          campaignId: campaign.id,
          kind: "request",
          message:
            campaign.connectionRequestMessage,
          configured: true,
        });
      }

      if (
        campaign.postAcceptanceMessage
      ) {
        ensureRow({
          platform: campaign.platform,
          campaignId: campaign.id,
          kind: "dm",
          message:
            campaign.postAcceptanceMessage,
          configured: true,
        });
      }
    });

    leads.forEach((lead) => {
      const campaign =
        campaignById.get(lead.campaignId);

      const platform =
        lead.platform ||
        campaign?.platform ||
        "";

      if (!platform) return;

      const requestText =
        normalizeMessage(
          lead.connectionRequestMessageSent ||
            campaign?.connectionRequestMessage ||
            "",
        );

      if (
        platform === "linkedin" &&
        lead.requestSent
      ) {
        const row = ensureRow({
          platform,
          campaignId: lead.campaignId,
          kind: "request",
          message: requestText,
          configured: Boolean(
            campaign?.connectionRequestMessage,
          ),
        });

        row.sent += 1;

        if (lead.requestAccepted) {
          row.responses += 1;
        }
      }

      const openerText =
        normalizeMessage(
          lead.postAcceptanceMessageSent ||
            campaign?.postAcceptanceMessage ||
            "",
        );

      if (lead.postAcceptanceMessageSent) {
        const row = ensureRow({
          platform,
          campaignId: lead.campaignId,
          kind: "dm",
          message: openerText,
          configured: Boolean(
            campaign?.postAcceptanceMessage,
          ),
        });

        row.sent += 1;

        if (lead.replied) {
          row.responses += 1;
        }
      }

      const outreachText =
        normalizeMessage(
          lead.outreachMessage,
        );

      const duplicatesRequest =
        Boolean(outreachText) &&
        Boolean(requestText) &&
        outreachText === requestText;

      const duplicatesOpener =
        Boolean(outreachText) &&
        Boolean(openerText) &&
        outreachText === openerText;

      if (
        outreachText &&
        !duplicatesRequest &&
        !duplicatesOpener
      ) {
        const row = ensureRow({
          platform,
          campaignId: lead.campaignId,
          kind:
            platform === "linkedin"
              ? "outreach"
              : "dm",
          message: outreachText,
          configured: false,
        });

        row.sent += 1;

        if (lead.replied) {
          row.responses += 1;
        }
      }
    });

    return Array.from(rows.values()).sort(
      (first, second) =>
        second.sent - first.sent ||
        second.responses - first.responses ||
        first.displayMessage.localeCompare(
          second.displayMessage,
        ),
    );
  }, [
    campaigns,
    leads,
    savedMessages,
    campaignById,
  ]);

  const filteredRows = useMemo(() => {
    const needle = query
      .trim()
      .toLowerCase();

    return messageRows.filter((row) => {
      if (
        platformFilter !== "all" &&
        row.platform !== platformFilter
      ) {
        return false;
      }

      if (!needle) return true;

      return [
        row.displayMessage,
        row.campaignName,
        kindLabel(row.kind),
        channelLabel(row.platform),
      ]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [
    messageRows,
    platformFilter,
    query,
  ]);

  const platformPosition =
    platformFilter === "all"
      ? 0
      : platformFilter === "reddit"
        ? 1
        : platformFilter === "linkedin"
          ? 2
          : 3;

  function togglePlatform(
    platform: Platform,
  ) {
    setPlatformFilter((current) =>
      current === platform
        ? "all"
        : platform,
    );
  }

  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html: css,
        }}
      />

      <div className="msg-page">
        <main className="msg-shell">
          <header className="msg-header">
            <div>
              <h1 className="msg-title">
                Messaging
              </h1>

              <p className="msg-subtitle">
                Save reusable messaging and see how
                campaign messages perform.
              </p>

              <div className="msg-subtitle-note">
                Saved messages can be reused before
                creating a campaign.
              </div>
            </div>

            <button
              type="button"
              className="msg-add-message-button"
              onClick={() => {
                setCustomMessageModalResetKey(
                  (current) => current + 1,
                );
                setCustomMessageModalOpen(true);
              }}
            >
              <Plus
                size={14}
                strokeWidth={1.8}
                aria-hidden="true"
              />
              Add custom message
            </button>
          </header>

          <section className="msg-list-panel">
            <div className="msg-section-heading">
              <span>
                {filteredRows.length}{" "}
                {filteredRows.length === 1
                  ? "message"
                  : "messages"}
              </span>
            </div>

            <div className="msg-controls">
              <div className="msg-search-wrap">
                <span className="msg-search-icon">
                  <SearchIcon />
                </span>

                <input
                  className="msg-search-input"
                  value={query}
                  onChange={(event) =>
                    setQuery(event.target.value)
                  }
                  aria-label="Search messages"
                />
              </div>

              <div
                className="msg-platform-segment"
                role="group"
                aria-label="Filter by platform"
              >
                <span
                  className={`msg-platform-pill pos-${platformPosition}`}
                  aria-hidden="true"
                />

                <button
                  type="button"
                  className="msg-platform-button"
                  title="All platforms"
                  aria-label="Show all platforms"
                  onClick={() => setPlatformFilter("all")}
                >
                  <Layers3
                    size={15}
                    strokeWidth={1.8}
                    color="#55595f"
                  />
                </button>

                <button
                  type="button"
                  className="msg-platform-button"
                  title="Reddit"
                  aria-label="Reddit messages"
                  onClick={() =>
                    togglePlatform("reddit")
                  }
                >
                  <img
                    src={
                      BRAND_LOGOS.reddit
                    }
                    alt=""
                  />
                </button>

                <button
                  type="button"
                  className="msg-platform-button"
                  title="LinkedIn"
                  aria-label="LinkedIn messages"
                  onClick={() =>
                    togglePlatform("linkedin")
                  }
                >
                  <img
                    src={
                      BRAND_LOGOS.linkedin
                    }
                    alt=""
                  />
                </button>

                <button
                  type="button"
                  className="msg-platform-button"
                  title="X"
                  aria-label="X messages"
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
            </div>

            <div className="msg-table">
              <div className="msg-table-head">
                <div>Message</div>
                <div>Type</div>
                <div>Channel</div>
                <div>Sent</div>
                <div>Responses</div>
                <div>Rate</div>
              </div>

              {filteredRows.length ? (
                filteredRows.map((row) => {
                  const rate =
                    row.sent > 0
                      ? Math.round(
                          (row.responses /
                            row.sent) *
                            100,
                        )
                      : 0;

                  return (
                    <div
                      className="msg-row"
                      key={row.id}
                    >
                      <div className="msg-copy">
                        <div
                          className="msg-text"
                          title={
                            row.displayMessage
                          }
                        >
                          {row.displayMessage}
                        </div>

                        <div className="msg-meta">
                          {row.campaignName}
                          {row.configured
                            ? " · Configured"
                            : ""}
                        </div>
                      </div>

                      <div>
                        <span className="msg-kind-pill">
                          {kindLabel(
                            row.kind,
                          )}
                        </span>
                      </div>

                      <div>
                        <span className="msg-channel-pill">
                          <img
                            src={
                              BRAND_LOGOS[
                                row.platform
                              ]
                            }
                            alt=""
                          />
                          {channelLabel(
                            row.platform,
                          )}
                        </span>
                      </div>

                      <div className="msg-number">
                        {row.sent}
                      </div>

                      <div className="msg-number">
                        {row.responses}
                      </div>

                      <div className="msg-rate">
                        {rate}%
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="msg-empty">
                  No messaging performance data yet.
                </div>
              )}
            </div>
          </section>
        </main>
      </div>

      <CreateCampaignModal
        key={`messaging-custom-message-${customMessageModalResetKey}`}
        open={customMessageModalOpen}
        hasCampaigns={campaigns.length > 0}
        canEdit={Boolean(auth.currentUser)}
        user={auth.currentUser}
        organisationId={organisationId}
        workspaceId={workspaceId}
        workspaceReady={
          !workspaceLoading &&
          Boolean(organisationId) &&
          Boolean(workspaceId)
        }
        resetKey={customMessageModalResetKey}
        onClose={() => {
          setCustomMessageModalOpen(false);
        }}
        onCreated={() => {
          setCustomMessageModalOpen(false);
          setCustomMessageModalResetKey(
            (current) => current + 1,
          );
        }}
      />
    </>
  );
}
