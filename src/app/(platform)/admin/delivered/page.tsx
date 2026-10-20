"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight, Check, ChevronDown, ChevronRight, Clock3, Inbox,
  PackageCheck, Search, Users,
} from "lucide-react";
import { collection, getDocs, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

type LeadRecord = Record<string, unknown> & { id: string };
type Channel = "LinkedIn" | "Reddit" | "X" | "Email";
type ChannelFilter = Channel | "All";

// Keep the same Firestore fields and counting behavior as the original Delivered page.
const SENT_STATUSES = new Set([
  "connection_requested", "connection_request_sent", "invite_sent", "invitation_sent",
  "connection_pending", "request_sent", "requested", "message_sent", "dm_sent",
  "sent", "delivered", "success", "succeeded", "completed", "replied",
  "interested", "qualified", "meeting", "booked",
]);

const CHANNELS: Channel[] = ["LinkedIn", "Reddit", "X", "Email"];
const CHANNEL_COLORS: Record<Channel, string> = {
  LinkedIn: "#99ceff", Reddit: "#f5b8cc", X: "#a8a8a8", Email: "#c9b8f5",
};

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
function millis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value < 1e10 ? value * 1000 : value;
  if (typeof value === "string") return Date.parse(value) || 0;
  if (typeof value === "object") {
    const date = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof date.toMillis === "function") return date.toMillis();
    const seconds = date.seconds ?? date._seconds;
    return typeof seconds === "number" ? seconds * 1000 : 0;
  }
  return 0;
}
function leadName(lead: LeadRecord) {
  return stringValue(lead.displayName) || stringValue(lead.fullName) ||
    [stringValue(lead.firstName), stringValue(lead.lastName)].filter(Boolean).join(" ") ||
    stringValue(lead.name) || stringValue(lead.redditUsername) ||
    stringValue(lead.xUsername) || "Potential customer";
}
function leadPlatform(lead: LeadRecord): Channel | "Other" {
  const explicit = stringValue(lead.platform || lead.sourcePlatform || lead.source || lead.channel).toLowerCase();
  if (explicit.includes("linkedin") || lead.linkedinId || lead.linkedinProviderId || lead.linkedinProfileUrl) return "LinkedIn";
  if (explicit.includes("reddit") || lead.redditUsername) return "Reddit";
  if (explicit === "x" || explicit.includes("twitter") || lead.xUsername || lead.twitterUsername) return "X";
  if (explicit.includes("email")) return "Email";
  return "Other";
}
function sentAt(lead: LeadRecord): number {
  return Math.max(0,
    millis(lead.linkedinInviteSentAt), millis(lead.manualConnectionRequestSentAt),
    millis(lead.linkedinFirstMessageSentAt), millis(lead.postAcceptanceMessageSentAt),
    millis(lead.messageSentAt), millis(lead.outreachSentAt),
    millis(lead.sentAt), millis(lead.lastOutreachAt));
}
function hasSentEvidence(lead: LeadRecord) {
  const status = stringValue(lead.outreachStatus).toLowerCase();
  return sentAt(lead) > 0 || SENT_STATUSES.has(status) ||
    lead.manualConnectionRequest === true || lead.linkedinInviteAlreadyExisted === true;
}
function hasReplyEvidence(lead: LeadRecord) {
  const status = [lead.outreachStatus, lead.status, lead.stage, lead.lastReplyStatus]
    .map(stringValue).join(" ").toLowerCase();
  return /repl|interested|qualified|positive|meeting|booked/.test(status) ||
    [lead.lastIncomingMessageAt, lead.lastReplyAt, lead.latestReplyAt, lead.repliedAt]
      .some((stamp) => millis(stamp) > 0);
}
// Dashboard and Inbox store inbound replies in chat message subcollections;
// lead.lastReplyAt/outreachStatus is not reliably synchronized with them.
// Keep the same message direction, Bantico-send markers, and first-touch
// checks as the current Dashboard customer replies view.
type ReplyPlatform = "LinkedIn" | "Reddit";
type ReplyConversation = {
  chatId: string;
  platform: ReplyPlatform;
  participant: string;
  keys: string[];
  repliedAt: number;
  avatarUrl: string;
  company: string;
};

type DeliveredContact = {
  id: string;
  lead: LeadRecord;
  platform: Channel | "Other";
  name: string;
  company: string;
  contactedAt: number;
  latestAt: number;
  replied: boolean;
};

function cleanIdentity(value: unknown): string {
  return stringValue(value).replace(/^\/?u\//i, "").trim().toLowerCase().replace(/\s+/g, " ");
}
function cleanRedditUsername(value: unknown): string {
  return cleanIdentity(stringValue(value)
    .replace(/^https?:\/\/(?:www\.)?reddit\.com\/user\//i, "")
    .replace(/\/+$/, ""));
}
function firstTouchForLead(lead: LeadRecord): number {
  // Match the Dashboard's first recorded outbound event (not the latest one).
  return millis(lead.outreachSentAt) || millis(lead.linkedinInviteSentAt) ||
    millis(lead.manualConnectionRequestSentAt) || millis(lead.linkedinFirstMessageSentAt) ||
    millis(lead.postAcceptanceMessageSentAt);
}
function replyKeysForLead(lead: LeadRecord): string[] {
  const platform = leadPlatform(lead);
  const keys = new Set<string>();
  if (lead.id) keys.add(`lead:${lead.id}`);
  if (platform === "LinkedIn") {
    for (const value of [lead.linkedinId, lead.linkedinProviderId, lead.providerId,
      lead.linkedinPublicIdentifier, lead.publicIdentifier]) {
      const id = cleanIdentity(value);
      if (id) keys.add(`li:${id}`);
    }
  } else if (platform === "Reddit") {
    const user = cleanRedditUsername(lead.redditUsername || lead.username);
    if (user) keys.add(`rd:${user}`);
  }
  if (platform === "LinkedIn" || platform === "Reddit") {
    const name = cleanIdentity(leadName(lead));
    if (name) keys.add(`name:${platform}:${name}`);
  }
  return [...keys];
}
function messageIsIncoming(data: Record<string, unknown>): boolean {
  const direction = stringValue(data.direction).toLowerCase();
  return !(direction === "outgoing" || direction === "sent" ||
    data.isIncoming === false || data.incoming === false ||
    data.isMine === true || data.fromMe === true);
}
function messageSentByBantico(data: Record<string, unknown>): boolean {
  const source = stringValue(data.source).toLowerCase();
  return data.automated === true || Boolean(stringValue(data.automationType)) ||
    Boolean(stringValue(data.campaignId)) || Boolean(stringValue(data.sentByUid)) ||
    /bantico|campaign|follow|opener|automation|flow/.test(source);
}
function messageText(data: Record<string, unknown>): string {
  return stringValue(data.message || data.text || data.body || data.content);
}
function replyKeysForChat(platform: ReplyPlatform, data: Record<string, unknown>): string[] {
  const keys = new Set<string>();
  for (const value of [data.leadId, data.prospectId]) {
    const id = stringValue(value);
    if (id) keys.add(`lead:${id}`);
  }
  if (platform === "LinkedIn") {
    for (const value of [data.participantId, data.linkedinProviderId, data.publicIdentifier]) {
      const id = cleanIdentity(value);
      if (id) keys.add(`li:${id}`);
    }
  } else {
    const user = cleanRedditUsername(data.participantUsername || data.username);
    if (user) keys.add(`rd:${user}`);
  }
  const participant = cleanIdentity(data.participantName || data.name);
  if (participant) keys.add(`name:${platform}:${participant}`);
  return [...keys];
}
function isEligible(lead: LeadRecord) {
  const status = stringValue(lead.outreachStatus).toLowerCase();
  return lead.excluded !== true && lead.excludedFromOutreach !== true &&
    !["excluded", "do_not_contact"].includes(status);
}
function formattedDate(ms: number) {
  return ms ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(ms) : "Date not recorded";
}
function avatarColor(value: string) {
  const colors = ["#927ccf", "#6c8ac5", "#679c87", "#c28d68", "#bd7893"];
  let hash = 0;
  for (const char of value) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return colors[hash % colors.length];
}

// Use the prospect photos already saved by Bantico's LinkedIn / Reddit / X
// enrichment. These names match the avatar fields consumed elsewhere in
// Bantico's dashboard; no external people search is needed here.
function photoValue(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const image = value as Record<string, unknown>;
    return [image.url, image.src, image.uri, image.downloadURL]
      .map((candidate) => typeof candidate === "string" ? candidate.trim() : "")
      .find(Boolean) || "";
  }
  return "";
}

function leadPhotoUrls(lead: LeadRecord): string[] {
  const candidates = [
    lead.avatarUrl,
    lead.profilePictureUrl,
    lead.profile_picture_url,
    lead.publicPictureUrl,
    lead.profilePicture,
    lead.participantPicture,
    lead.participantAvatar,
    lead.profileImage,
    lead.profileImageUrl,
    lead.pictureUrl,
    lead.photoUrl,
    lead.iconImg,
    lead.snoovatarImg,
    lead.avatar,
  ];
  return Array.from(new Set(candidates.map(photoValue).filter((value) =>
    /^https?:\/\//i.test(value) || value.startsWith("/") && !value.startsWith("//")
  )));
}

function LeadPhoto({ lead, name }: { lead: LeadRecord; name: string }) {
  const urls = leadPhotoUrls(lead);
  const [photoIndex, setPhotoIndex] = useState(0);
  const candidate = urls[photoIndex];

  // If Firestore updates the lead's image, re-check the new set of URLs.
  const photoKey = urls.join("|");
  useEffect(() => setPhotoIndex(0), [photoKey]);

  return (
    <span className="dv-avatar-box" aria-hidden="true">
      {candidate ? (
        <img
          className="dv-avatar dv-avatar-photo"
          src={candidate}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setPhotoIndex((index) => index + 1)}
        />
      ) : (
        <span className="dv-avatar" style={{ backgroundColor: avatarColor(name) }}>
          {name.replace(/^u\//i, "").trim().charAt(0).toUpperCase() || "?"}
        </span>
      )}
    </span>
  );
}

function Stat({ value, label, href }: { value: number | string; label: string; href: string }) {
  return (
    <div className="dv-stat">
      <div className="dv-stat-head">
        <span className="dv-stat-number">{typeof value === "number" ? value.toLocaleString("en-US") : value}</span>
        <Link href={href} className="dv-stat-link">View</Link>
      </div>
      <span className="dv-stat-label">{label}</span>
    </div>
  );
}

// The same interactive SVG donut + legend used by Bantico's Agents page.
// Keep the layout, radius, stroke, segment spacing, typography and source colors
// aligned with AgDonut and AgLegend in app/admin/agents/page.tsx.
type DeliveredChannelSegment = { key: Channel; label: string; value: number; color: string };

function DeliveredChannelDonut({
  segments, hovered, selected, onHover, onSelect,
}: {
  segments: DeliveredChannelSegment[];
  hovered: Channel | null;
  selected: Channel | null;
  onHover: (channel: Channel | null) => void;
  onSelect: (channel: Channel) => void;
}) {
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  if (!total) {
    return <div className="dv-chart-empty" aria-label="No delivery data yet">—</div>;
  }

  // Match the existing agent chart precisely (200×200, radius 72, stroke 22).
  const radius = 72;
  const circumference = 2 * Math.PI * radius;
  const gap = segments.filter((segment) => segment.value > 0).length > 1 ? 4 : 0;
  const activeChannel = hovered || selected;
  const active = activeChannel ? segments.find((segment) => segment.key === activeChannel) : null;
  let offset = 0;

  return (
    <div className="dv-donut">
      <svg viewBox="0 0 200 200" role="group" aria-label="People contacted by channel">
        {segments.map((segment) => {
          if (!segment.value) return null;
          const length = (segment.value / total) * circumference;
          const dash = Math.max(0, length - gap);
          const element = (
            <circle
              key={segment.key}
              cx="100" cy="100" r={radius}
              fill="none" stroke={segment.color}
              strokeWidth={activeChannel === segment.key ? 26 : 22}
              strokeDasharray={`${dash} ${circumference - dash}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 100 100)"
              className="dv-donut-segment"
              style={{ opacity: activeChannel && activeChannel !== segment.key ? 0.35 : 1 }}
              role="button"
              tabIndex={0}
              aria-label={`${segment.label}: ${segment.value} people contacted. Filter by this channel.`}
              aria-pressed={selected === segment.key}
              onMouseEnter={() => onHover(segment.key)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(segment.key)}
              onBlur={() => onHover(null)}
              onClick={() => onSelect(segment.key)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(segment.key);
                }
              }}
            />
          );
          offset += length;
          return element;
        })}
      </svg>
      <div className="dv-donut-center" aria-live="polite">
        <strong>{(active ? active.value : total).toLocaleString("en-US")}</strong>
        <span>{active ? active.label : "people"}</span>
      </div>
    </div>
  );
}

function DeliveredChannelLegend({
  items, hovered, selected, onHover, onSelect,
}: {
  items: DeliveredChannelSegment[];
  hovered: Channel | null;
  selected: Channel | null;
  onHover: (channel: Channel | null) => void;
  onSelect: (channel: Channel) => void;
}) {
  const activeChannel = hovered || selected;
  return (
    <ul className="dv-legend">
      {items.map((item) => (
        <li
          key={item.key}
          style={{ opacity: activeChannel && activeChannel !== item.key ? 0.4 : 1 }}
        >
          <button
            type="button"
            className="dv-legend-row"
            aria-label={`Filter people by ${item.label}, ${item.value} contacted`}
            aria-pressed={selected === item.key}
            onMouseEnter={() => onHover(item.key)}
            onMouseLeave={() => onHover(null)}
            onFocus={() => onHover(item.key)}
            onBlur={() => onHover(null)}
            onClick={() => onSelect(item.key)}
          >
            <span className="dv-legend-dot" style={{ background: item.color }} />
            <span className={`dv-legend-label${activeChannel === item.key ? " active" : ""}`}>{item.label}</span>
            <span className="dv-legend-value">{item.value.toLocaleString("en-US")}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function DeliveredPage() {
  const { organisationId, workspaceId } = useWorkspace();
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [chatReplies, setChatReplies] = useState<Record<ReplyPlatform, ReplyConversation[]>>({
    LinkedIn: [], Reddit: [],
  });
  const [replyLoaded, setReplyLoaded] = useState<Record<ReplyPlatform, boolean>>({
    LinkedIn: false, Reddit: false,
  });
  const [replyLoadError, setReplyLoadError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [search, setSearch] = useState("");
  const [channel, setChannel] = useState<ChannelFilter>("All");
  const [repliesOnly, setRepliesOnly] = useState(false);
  const [channelMenuOpen, setChannelMenuOpen] = useState(false);
  const [hoveredChannel, setHoveredChannel] = useState<Channel | null>(null);
  const [visibleCount, setVisibleCount] = useState(10);

  useEffect(() => {
    if (!organisationId || !workspaceId) {
      setLeads([]);
      setLoaded(false);
      return;
    }
    setLoaded(false);
    setError(false);
    const stop = onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads"),
      (snapshot) => {
        setLeads(snapshot.docs.map((document) => ({ ...document.data(), id: document.id })));
        setLoaded(true);
        setError(false);
      },
      () => { setError(true); setLoaded(true); },
    );
    return () => stop();
  }, [organisationId, workspaceId]);

  const contactedIdentities = useMemo(() => {
    const touched = new Map<string, number>();
    // Dashboard includes previously connected/accepted prospects, even if their
    // Lead record has not yet been updated with an explicit "sent" timestamp.
    leads.filter((lead) => hasSentEvidence(lead) ||
      /sent|requested|invite|connected|accepted|replied|interested|qualified|meeting|booked/.test(
        stringValue(lead.outreachStatus).toLowerCase(),
      )).forEach((lead) => {
      for (const key of replyKeysForLead(lead)) {
        if (key.startsWith("name:")) continue; // Dashboard checks verified IDs for first-touch evidence.
        const time = firstTouchForLead(lead);
        const current = touched.get(key);
        touched.set(key, current && time ? Math.min(current, time) : time || current || 0);
      }
    });
    return touched;
  }, [leads]);

  useEffect(() => {
    if (!organisationId || !workspaceId || !loaded) {
      setChatReplies({ LinkedIn: [], Reddit: [] });
      setReplyLoaded({ LinkedIn: false, Reddit: false });
      return;
    }
    setReplyLoaded({ LinkedIn: false, Reddit: false });
    setReplyLoadError(false);
    let cancelled = false;
    // Read from the same source as Dashboard's "Replies" section.
    // A reply counts once per person and only after Bantico's first contact.
    const listen = (platform: ReplyPlatform, chatCollection: string) => onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, chatCollection),
      async (snapshot) => {
        try {
          const rows = await Promise.all(snapshot.docs.slice(0, 200).map(async (chatDoc) => {
            const data = chatDoc.data() as Record<string, unknown>;
            const keys = replyKeysForChat(platform, data);
            const messages = (await getDocs(collection(chatDoc.ref, "messages"))).docs
              .map((message) => message.data() as Record<string, unknown>)
              .map((raw) => ({
                raw,
                incoming: messageIsIncoming(raw),
                text: messageText(raw),
                at: millis(raw.sentAt) || millis(raw.createdAt) || millis(raw.timestamp),
              }));
            const touches = [
              ...messages.filter((msg) => !msg.incoming && messageSentByBantico(msg.raw)).map((msg) => msg.at),
              millis(data.automatedOpenerSentAt),
              ...keys.filter((key) => !key.startsWith("name:")).map((key) => contactedIdentities.get(key) || 0),
            ].filter((ms) => ms > 0);
            const contactedByUs = touches.length > 0 ||
              messages.some((msg) => !msg.incoming && messageSentByBantico(msg.raw)) ||
              stringValue(data.source).toLowerCase().includes("campaign") ||
              keys.some((key) => !key.startsWith("name:") && contactedIdentities.has(key));
            if (!contactedByUs) return null;
            const firstTouch = touches.length ? Math.min(...touches) : 0;
            const lastIncoming = messages.filter((msg) => msg.incoming && msg.text &&
              (!firstTouch || msg.at >= firstTouch)).sort((a, b) => b.at - a.at)[0];
            if (!lastIncoming) return null;
            const participant = platform === "Reddit"
              ? (stringValue(data.participantUsername || data.username) || stringValue(data.participantName) || chatDoc.id)
              : (stringValue(data.participantName || data.name) || chatDoc.id);
            return {
              chatId: chatDoc.id,
              platform,
              participant,
              keys,
              repliedAt: lastIncoming.at,
              avatarUrl: photoValue(data.participantPicture) || photoValue(data.participantAvatar) ||
                photoValue(data.avatarUrl) || photoValue(data.profilePictureUrl),
              company: stringValue(data.participantCompany || data.companyName || data.company),
            } as ReplyConversation;
          }));
          if (cancelled) return;
          setChatReplies((current) => ({
            ...current, [platform]: rows.filter((row): row is ReplyConversation => Boolean(row)),
          }));
          setReplyLoaded((current) => ({ ...current, [platform]: true }));
        } catch (error) {
          console.error(`Could not load ${platform} replies for Delivered:`, error);
          if (!cancelled) {
            setReplyLoadError(true);
            setReplyLoaded((current) => ({ ...current, [platform]: true }));
          }
        }
      },
      (error) => {
        console.error(`Could not watch ${platform} conversations for Delivered:`, error);
        if (!cancelled) {
          setReplyLoadError(true);
          setReplyLoaded((current) => ({ ...current, [platform]: true }));
        }
      },
    );
    const stopLinkedIn = listen("LinkedIn", "linkedinChats");
    const stopReddit = listen("Reddit", "redditChats");
    return () => { cancelled = true; stopLinkedIn(); stopReddit(); };
  }, [organisationId, workspaceId, loaded, contactedIdentities]);

  // Count each participant once, just like the dashboard. These chat records
  // are the authoritative evidence of a reply even when no Leads document
  // has a matching status or identity field.
  const replyIndex = useMemo(() => {
    const people = new Map<string, ReplyConversation>();
    for (const row of [...chatReplies.LinkedIn, ...chatReplies.Reddit].sort((a, b) => b.repliedAt - a.repliedAt)) {
      const key = `${row.platform}:${cleanIdentity(row.participant) || row.chatId}`;
      if (!people.has(key)) people.set(key, row);
    }
    return [...people.values()];
  }, [chatReplies]);
  const repliesReady = replyLoaded.LinkedIn && replyLoaded.Reddit && !replyLoadError;

  // Previously, Delivered counted replies from linkedinChats/redditChats but
  // rendered ONLY sent Leads. Any reply whose Lead was absent, not marked sent,
  // or had a different provider ID vanished when "Replied" was selected.
  // Join known leads with verified reply conversations; add unmatched replies
  // as conversation-backed rows. Never invent an outreach or a person.
  const delivery = useMemo(() => {
    const eligible = leads.filter(isEligible);
    const byAlias = new Map<string, LeadRecord[]>();
    eligible.forEach((lead) => {
      replyKeysForLead(lead).forEach((key) => {
        const matches = byAlias.get(key) || [];
        matches.push(lead);
        byAlias.set(key, matches);
      });
    });

    const repliesForLead = new Map<string, ReplyConversation>();
    const unmatchedReplies: ReplyConversation[] = [];
    replyIndex.forEach((reply) => {
      // Prefer explicit lead IDs, then provider identity, then an unambiguous
      // exact name in the same channel. Never merge two people on a guess.
      const direct = reply.keys.filter((key) => key.startsWith("lead:"));
      const provider = reply.keys.filter((key) => key.startsWith("li:") || key.startsWith("rd:"));
      const names = reply.keys.filter((key) => key.startsWith("name:"));
      let matchedLead: LeadRecord | undefined;
      for (const group of [direct, provider, names]) {
        for (const alias of group) {
          const candidates = byAlias.get(alias) || [];
          if (candidates.length === 1 && !repliesForLead.has(candidates[0].id)) {
            matchedLead = candidates[0];
            break;
          }
        }
        if (matchedLead) break;
      }
      if (matchedLead) repliesForLead.set(matchedLead.id, reply);
      else unmatchedReplies.push(reply);
    });

    const contactedLeadRows: DeliveredContact[] = eligible
      .filter((lead) => hasSentEvidence(lead) || repliesForLead.has(lead.id))
      .map((lead) => {
        const reply = repliesForLead.get(lead.id);
        const recordedPlatform = leadPlatform(lead);
        const platform = recordedPlatform === "Other" && reply ? reply.platform : recordedPlatform;
        const contactedAt = sentAt(lead);
        return {
          id: `lead:${lead.id}`,
          lead: reply?.avatarUrl ? { ...lead, participantAvatar: reply.avatarUrl } : lead,
          platform,
          name: leadName(lead),
          company: stringValue(lead.companyName || lead.company) || reply?.company || "",
          contactedAt,
          latestAt: Math.max(contactedAt, reply?.repliedAt || 0),
          replied: Boolean(reply) || (
            (platform === "X" || platform === "Email" || platform === "Other") && hasReplyEvidence(lead)
          ),
        };
      });

    const conversationRows: DeliveredContact[] = unmatchedReplies.map((reply) => {
      const name = reply.platform === "Reddit" && reply.participant &&
        !/^u\//i.test(reply.participant)
        ? `u/${reply.participant}` : reply.participant;
      const lead: LeadRecord = {
        id: `conversation:${reply.platform}:${reply.chatId}`,
        fullName: name,
        companyName: reply.company,
        platform: reply.platform.toLowerCase(),
        avatarUrl: reply.avatarUrl,
      };
      return {
        id: lead.id,
        lead,
        platform: reply.platform,
        name: name || (reply.platform === "Reddit" ? "Reddit user" : "LinkedIn member"),
        company: reply.company,
        contactedAt: 0,
        latestAt: reply.repliedAt,
        replied: true,
      };
    });

    const recent = [...contactedLeadRows, ...conversationRows]
      .sort((a, b) => b.latestAt - a.latestAt || a.name.localeCompare(b.name));
    const byChannel = CHANNELS.map((key) => ({
      name: key,
      count: recent.filter((row) => row.platform === key).length,
      color: CHANNEL_COLORS[key],
    }));
    return {
      found: eligible.length,
      contacted: recent.length,
      replied: recent.filter((row) => row.replied).length,
      recent,
      byChannel,
    };
  }, [leads, replyIndex]);

  const visibleLeads = useMemo(() => delivery.recent.filter((row) => {
    if (channel !== "All" && row.platform !== channel) return false;
    if (repliesOnly && !row.replied) return false;
    const query = search.trim().toLowerCase();
    return !query || `${row.name} ${row.company} ${row.platform}`.toLowerCase().includes(query);
  }), [delivery.recent, channel, repliesOnly, search]);

  const latestSentAt = delivery.recent.reduce((max, row) => Math.max(max, row.contactedAt), 0);
  const channelSegments: DeliveredChannelSegment[] = delivery.byChannel.map(({ name, count, color }) => ({
    key: name, label: name, value: count, color,
  }));
  const selectChartChannel = (selectedChannel: Channel) => {
    setChannel((current) => current === selectedChannel ? "All" : selectedChannel);
    setVisibleCount(10);
    setChannelMenuOpen(false);
  };

  return (
    <main className="dv-page">
      <style dangerouslySetInnerHTML={{ __html: DELIVERED_CSS }} />
      <div className="dv-section">
        <header className="dv-header">
          <div>
            <h1>What we've delivered</h1>
            <p>A clear record of the people we've found, contacted, and heard back from.</p>
          </div>
          <Link className="dv-btn dv-btn-muted" href="/admin/dashboard">Overview <ArrowUpRight size={15} strokeWidth={1.8} /></Link>
        </header>

        {(error || replyLoadError) && (
          <div className="dv-error" role="alert">Some delivery records or replies couldn't be loaded. Please refresh or contact support.</div>
        )}

        <div className="dv-grid">
          <div className="dv-main">
            <div className="dv-stats">
              <Stat value={delivery.found} label="People found" href="/admin/view-leads" />
              <Stat value={delivery.contacted} label="Contacted" href="#delivered-people" />
              <Stat value={repliesReady ? delivery.replied : "—"} label="Replies received" href="/admin/connections" />
            </div>

            <section id="delivered-people" className="dv-card dv-feed">
              <div className="dv-feed-heading">
                <h2>People we've reached</h2>
                <span className="dv-count">{repliesOnly && !repliesReady ? "—" : (repliesOnly ? delivery.replied : delivery.contacted).toLocaleString("en-US")}</span>
              </div>
              <div className="dv-toolbar">
                <div className="dv-chips" role="group" aria-label="Filter outreach">
                  <button type="button" className={`dv-chip${!repliesOnly ? " active" : ""}`} onClick={() => { setRepliesOnly(false); setVisibleCount(10); }}>All</button>
                  <button type="button" className={`dv-chip${repliesOnly ? " active" : ""}`} onClick={() => { setRepliesOnly(true); setVisibleCount(10); }}>Replied</button>
                </div>
                <div className="dv-toolbar-end">
                  <label className="dv-search">
                    <Search size={15} strokeWidth={1.8} aria-hidden="true" />
                    <input type="search" placeholder="Search people..." value={search} aria-label="Search people" onChange={(event) => { setSearch(event.target.value); setVisibleCount(10); }} />
                  </label>
                  <div className="dv-dropdown">
                    <button type="button" className="dv-filter" aria-expanded={channelMenuOpen} aria-label="Filter by channel" onClick={() => setChannelMenuOpen((open) => !open)}>
                      {channel === "All" ? "Channel" : channel} <ChevronDown size={14} />
                    </button>
                    {channelMenuOpen && (
                      <div className="dv-menu" role="group" aria-label="Channels">
                        {(["All", ...CHANNELS] as ChannelFilter[]).map((option) => (
                          <button type="button" key={option} className="dv-menu-item" onClick={() => { setChannel(option); setChannelMenuOpen(false); setVisibleCount(10); }}>
                            <span>{option === "All" ? "All channels" : option}</span>
                            {channel === option && <Check size={15} strokeWidth={1.9} />}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {!loaded || (repliesOnly && !replyLoaded.LinkedIn && !replyLoaded.Reddit) ? (
                <div className="dv-empty">Loading your delivery records…</div>
              ) : visibleLeads.length === 0 ? (
                <div className="dv-empty">
                  <strong>{delivery.contacted === 0 ? "No outreach recorded yet" : "No matching results"}</strong>
                  <span>{delivery.contacted === 0 ? "People will appear here as your approved outreach is sent." : "Try another name or filter."}</span>
                </div>
              ) : (
                <div className="dv-rows">
                  {visibleLeads.slice(0, visibleCount).map((row) => (
                    <div className="dv-row" key={row.id}>
                      <LeadPhoto lead={row.lead} name={row.name} />
                      <div className="dv-row-copy">
                        <span className="dv-row-name">{row.name}</span>
                        <span className="dv-row-sub">{row.company ? `${row.company} · ` : ""}{formattedDate(row.latestAt)}</span>
                      </div>
                      <div className="dv-row-meta">
                        <span className="dv-outline"><span className="dv-dot" style={{ background: row.platform === "Other" ? "#d9d9d9" : CHANNEL_COLORS[row.platform] }} />{row.platform}</span>
                        <span className={`dv-status ${row.replied ? "answered" : "contacted"}`}>{row.replied ? "Replied" : "Contacted"}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {loaded && visibleLeads.length > visibleCount ? (
                <button type="button" className="dv-more" onClick={() => setVisibleCount((current) => current + 12)}>
                  Show more people <ChevronRight size={17} />
                </button>
              ) : (
                <Link href="/admin/view-leads" className="dv-more">See all people <ChevronRight size={17} /></Link>
              )}
            </section>
          </div>

          <aside className="dv-aside">
            <section className="dv-card dv-summary">
              <div className="dv-summary-top">
                <span className="dv-round-icon"><PackageCheck size={19} strokeWidth={1.8} /></span>
                <span className="dv-soft-label">Delivery overview</span>
              </div>
              <div className="dv-summary-main">
                <strong>{delivery.contacted.toLocaleString("en-US")}</strong>
                <span>people contacted for you</span>
              </div>
              <div className="dv-summary-brief">
                <span className="dv-brief-label">Your latest update</span>
                <p>{!repliesReady
                  ? "We're checking your conversations for replies."
                  : delivery.replied > 0
                    ? `We've recorded ${delivery.replied.toLocaleString("en-US")} ${delivery.replied === 1 ? "reply" : "replies"} from people contacted on your behalf.`
                    : delivery.contacted > 0
                      ? "Your outreach activity is recorded here. We'll show replies as they come in."
                      : "Your completed outreach will appear here once delivery begins."}</p>
                <span className="dv-brief-foot">{latestSentAt ? `Last recorded outreach · ${formattedDate(latestSentAt)}` : "Based on your workspace activity"}</span>
              </div>
              <Link href="/admin/connections" className="dv-btn dv-btn-black">See conversations <ArrowUpRight size={16} /></Link>
            </section>

            <section className="dv-card dv-breakdown">
              <div className="dv-aside-head"><h2>Delivered by channel</h2></div>
              <DeliveredChannelDonut
                segments={channelSegments}
                hovered={hoveredChannel}
                selected={channel === "All" ? null : channel}
                onHover={setHoveredChannel}
                onSelect={selectChartChannel}
              />
              <DeliveredChannelLegend
                items={channelSegments}
                hovered={hoveredChannel}
                selected={channel === "All" ? null : channel}
                onHover={setHoveredChannel}
                onSelect={selectChartChannel}
              />
            </section>

            <section className="dv-card dv-next">
              <div className="dv-aside-head">
                <h2>Need to check something?</h2>
                <span className="dv-round-icon small"><Inbox size={16} strokeWidth={1.9} /></span>
              </div>
              <p>See current progress and any conversations that might need your attention.</p>
              <div className="dv-next-actions">
                <Link className="dv-btn dv-btn-muted" href="/admin/dashboard">Current progress</Link>
                <Link className="dv-btn dv-btn-muted" href="/admin/connections">Inbox</Link>
              </div>
            </section>
          </aside>
        </div>
        <p className="dv-disclaimer"><Clock3 size={13} /> Counts are based on recorded workspace leads and outreach. Package credits and payments will be shown when connected to billing data.</p>
      </div>
    </main>
  );
}

const DELIVERED_CSS = `
.dv-page{--dv-canvas:#fafafa;--dv-white:#fff;--dv-g100:#f2f2f2;--dv-g200:#ebebeb;--dv-g300:#e5e5e5;--dv-g400:#d9d9d9;--dv-g700:#8f8f8f;--dv-g900:#666;--dv-ink:#171717;--dv-b100:#f6f2ff;--dv-b200:#e1d8fd;--dv-b400:#b8a4f8;--dv-b500:#a290e5;--dv-b600:#8b7bd2;--dv-b900:#483e98;--dv-shadow-medium:0 2px 2px 0 #0000000a,0 8px 8px -8px #0000000a;--dv-shadow-200:0 1px 2px 0 #0000000a,0 3px 6px -2px #0000000a;--dv-shadow-300:0 2px 4px 0 #0000000a,0 8px 16px -8px #0000000a;min-height:100%;background:var(--dv-canvas);color:var(--dv-ink);font-family:"Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
.dv-page *,.dv-page *:before,.dv-page *:after{box-sizing:border-box}
.dv-page :where(a){text-decoration:none;color:inherit}
.dv-page :where(button){font:inherit;cursor:pointer}
.dv-section{max-width:1440px;margin:0 auto;padding:32px 24px 48px;display:flex;flex-direction:column;gap:16px}
.dv-header{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;padding:0 1px 4px}
.dv-header h1{margin:0;font-size:24px;line-height:30px;font-weight:600;letter-spacing:-.7px}
.dv-header p{margin:6px 0 0;color:var(--dv-g900);font-size:14px;line-height:20px;letter-spacing:-.14px}
.dv-grid{display:grid;grid-template-columns:minmax(0,1fr);align-items:start;gap:16px 32px}
.dv-main,.dv-aside{display:flex;flex-direction:column;gap:16px;min-width:0}
@media(min-width:1280px){.dv-grid{grid-template-columns:minmax(0,1fr) 360px}.dv-aside{position:sticky;top:32px}}
.dv-card{display:flex;flex-direction:column;min-width:0;background:var(--dv-white);color:var(--dv-ink)}
.dv-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.dv-stat{display:flex;min-height:112px;flex-direction:column;justify-content:space-between;gap:14px;padding:16px;border-radius:24px;background:var(--dv-white);box-shadow:var(--dv-shadow-medium)}
.dv-stat-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.dv-stat-number{display:inline-flex;align-items:center;justify-content:center;min-width:54px;min-height:44px;padding:6px 12px;border-radius:16px;background:var(--dv-g100);font-size:25px;line-height:28px;font-weight:600;font-variant-numeric:tabular-nums}
.dv-stat-link{font-size:14px;line-height:20px;font-weight:600;letter-spacing:-.28px;color:var(--dv-g700)!important}
.dv-stat-link:hover{color:var(--dv-ink)!important}
.dv-stat-label{font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px;color:var(--dv-g700)}
.dv-feed{padding:16px;gap:12px;border-radius:24px;box-shadow:var(--dv-shadow-medium)}
.dv-feed-heading{display:flex;align-items:center;gap:8px;padding:4px 0}
.dv-feed-heading h2{margin:0;font-size:20px;line-height:28px;font-weight:600;letter-spacing:-.4px}
.dv-count{display:inline-flex;align-items:center;justify-content:center;min-width:28px;height:24px;padding:0 8px;border-radius:999px;background:var(--dv-g100);color:var(--dv-g900);font-size:12px;font-weight:500}
.dv-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.dv-chips{display:flex;align-items:center;gap:6px}
.dv-page .dv-chip{flex-shrink:0;padding:8px 10px;border:0!important;border-radius:999px!important;background:var(--dv-white)!important;color:var(--dv-ink)!important;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px;box-shadow:inset 0 0 0 1px var(--dv-g400);transition:background .15s}
.dv-page .dv-chip:hover{background:var(--dv-g100)!important}
.dv-page .dv-chip.active{background:var(--dv-ink)!important;color:#f2f2f2!important;box-shadow:inset 0 0 0 1px var(--dv-ink)}
.dv-toolbar-end{display:flex;flex:1;min-width:0;align-items:center;gap:8px}
.dv-search{display:flex;flex:1;min-width:100px;height:32px;align-items:center;gap:8px;padding:0 14px;border:1px solid #00000028;border-radius:999px;background:var(--dv-white);box-shadow:0 1px 2px 0 #0000000a,0 2px 4px -1px #00000005;color:var(--dv-g700)}
.dv-search:focus-within{border-color:var(--dv-b600)}
.dv-search input{flex:1;min-width:0;border:0!important;outline:0!important;background:transparent!important;color:var(--dv-ink);font:inherit;font-size:13px;line-height:20px;box-shadow:none!important}
.dv-search input::placeholder{color:var(--dv-g700)}
.dv-dropdown{position:relative;flex-shrink:0}
.dv-page .dv-filter{display:flex;align-items:center;gap:5px;padding:8px 10px;border:0!important;border-radius:999px!important;background:var(--dv-g100)!important;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px}
.dv-page .dv-filter:hover{background:var(--dv-g200)!important}
.dv-menu{position:absolute;right:0;top:calc(100% + 8px);z-index:20;width:176px;padding:5px;border-radius:12px;background:var(--dv-white);box-shadow:0 1px 3px #0000000f,0 8px 16px #0000000f,0 0 0 1px #00000005}
.dv-page .dv-menu-item{display:flex;width:100%;min-height:34px;align-items:center;justify-content:space-between;padding:7px 9px;border:0!important;border-radius:7px!important;background:transparent!important;font-size:13px;text-align:left}
.dv-page .dv-menu-item:hover{background:var(--dv-g100)!important}
.dv-rows{display:flex;flex-direction:column}
.dv-row{display:flex;min-width:0;min-height:74px;align-items:center;gap:12px;margin:0 -12px;padding:12px;border-radius:16px;transition:background .15s}
.dv-row:hover{background:var(--dv-g100)}
.dv-avatar-box{display:flex;width:40px;height:40px;flex-shrink:0;align-items:center;justify-content:center;border-radius:12px;background:var(--dv-g100)}
.dv-avatar{display:flex;width:25px;height:25px;align-items:center;justify-content:center;border-radius:999px;color:#fff;font-size:12px;font-weight:600}
.dv-avatar-photo{display:block;width:32px;height:32px;max-width:32px;max-height:32px;border-radius:999px;object-fit:cover;object-position:center;background:var(--dv-g100);color:transparent}
.dv-row-copy{display:flex;flex:1;min-width:0;flex-direction:column;gap:2px}
.dv-row-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px}
.dv-row-sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dv-g700);font-size:12px;line-height:16px}
.dv-row-meta{display:flex;flex-shrink:0;align-items:center;gap:8px;margin-left:8px}
.dv-outline,.dv-status{display:inline-flex;min-height:24px;align-items:center;justify-content:center;gap:5px;padding:4px 10px;border-radius:999px;font-size:12px;line-height:16px;font-weight:500;white-space:nowrap}
.dv-outline{min-width:96px;color:var(--dv-g900);box-shadow:inset 0 0 0 1px var(--dv-g400)}
.dv-dot{display:block;width:7px;height:7px;border-radius:50%}
.dv-status{min-width:94px}
.dv-status.answered{background:#effbef;color:#297a3a}
.dv-status.contacted{background:var(--dv-g100);color:var(--dv-ink)}
.dv-more{display:flex;min-height:40px;width:100%;align-items:center;justify-content:center;gap:8px;border:0!important;border-radius:999px!important;background:var(--dv-g100)!important;color:var(--dv-ink)!important;font-size:14px;font-weight:500;letter-spacing:-.2px}
.dv-more:hover{background:var(--dv-g200)!important}
.dv-empty{display:flex;min-height:225px;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center;color:var(--dv-g700);font-size:13px}
.dv-empty strong{font-size:15px;color:var(--dv-ink);font-weight:500}
.dv-btn{display:inline-flex;min-height:40px;align-items:center;justify-content:center;gap:8px;padding:0 16px;border-radius:999px;font-size:14px;font-weight:500;letter-spacing:-.2px;white-space:nowrap;transition:background .15s}
.dv-btn-muted{background:var(--dv-g100);color:var(--dv-ink)!important}.dv-btn-muted:hover{background:var(--dv-g200)}
.dv-btn-black{background:var(--dv-ink);color:#fff!important}.dv-btn-black:hover{background:var(--dv-g900)}
.dv-summary{gap:16px;padding:20px;border-radius:32px;box-shadow:var(--dv-shadow-medium)}
.dv-summary-top,.dv-aside-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.dv-round-icon{display:flex;width:40px;height:40px;flex-shrink:0;align-items:center;justify-content:center;border-radius:12px;background:var(--dv-g100);color:var(--dv-ink)}
.dv-round-icon.small{width:32px;height:32px;border-radius:10px}
.dv-soft-label{color:var(--dv-g700);font-size:13px;font-weight:500}
.dv-summary-main{display:flex;flex-direction:column;gap:5px}
.dv-summary-main strong{font-size:36px;line-height:40px;letter-spacing:-1px;font-weight:600;font-variant-numeric:tabular-nums}
.dv-summary-main>span{font-size:15px;line-height:20px;font-weight:500}
.dv-summary-brief{display:flex;flex-direction:column;gap:8px;padding:18px 16px;border-radius:24px;background:var(--dv-b100);color:var(--dv-b900)}
.dv-brief-label{font-size:14px;font-weight:500}
.dv-summary-brief p{margin:0;font-size:13px;line-height:19px;color:var(--dv-b600)}
.dv-brief-foot{font-size:12px;font-weight:500}
.dv-summary .dv-btn-black{width:100%}
.dv-breakdown,.dv-next{gap:16px;padding:16px;border-radius:24px;box-shadow:var(--dv-shadow-200)}
.dv-aside-head h2{margin:0;font-size:16px;line-height:24px;font-weight:600;letter-spacing:-.22px}
.dv-breakdown>p,.dv-next>p{margin:-8px 0 0;color:var(--dv-g900);font-size:13px;line-height:19px}
/* Exactly the sizing, geometry, and interaction styling from AgDonut/AgLegend. */
.dv-chart-empty{display:flex;height:200px;width:100%;align-items:center;justify-content:center;color:var(--dv-g700);font-size:25px;line-height:28px;font-weight:600}
.dv-donut{position:relative;display:flex;height:200px;width:100%;align-items:center;justify-content:center}
.dv-donut svg{width:200px;height:200px;overflow:visible}
.dv-donut-segment{cursor:pointer;transition:stroke-width .15s,opacity .15s;outline:none}
.dv-donut-segment:focus-visible{filter:drop-shadow(0 0 3px #8b7bd2)}
.dv-donut-center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none}
.dv-donut-center strong{font-size:25px;line-height:28px;font-weight:600;font-variant-numeric:tabular-nums}
.dv-donut-center span{color:var(--dv-g700);font-size:12px;line-height:16px}
.dv-legend{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
.dv-legend li{list-style:none;transition:opacity .15s}
.dv-page .dv-legend-row{display:flex;height:32px;width:100%;align-items:center;gap:8px;padding:0 8px;border:0!important;border-radius:8px!important;background:transparent!important;text-align:left;cursor:pointer}
.dv-page .dv-legend-row:hover{background:var(--dv-g100)!important}
.dv-page .dv-legend-row:focus-visible{outline:2px solid var(--dv-b600);outline-offset:1px}
.dv-legend-dot{width:8px;height:8px;flex-shrink:0;border-radius:999px}
.dv-legend-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dv-g900);font-size:12px;line-height:16px;transition:color .15s}
.dv-legend-label.active{color:var(--dv-ink)}
.dv-legend-value{flex-shrink:0;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px;font-variant-numeric:tabular-nums}
.dv-next-actions{display:flex;gap:8px;flex-wrap:wrap}
.dv-disclaimer{display:flex;align-items:center;gap:7px;margin:0;color:var(--dv-g700);font-size:12px;line-height:18px}
.dv-error{padding:12px 16px;border-radius:16px;background:#fff0f0;color:#cb2a2f;font-size:13px}
@media(max-width:900px){.dv-row-meta{gap:5px}.dv-outline{min-width:auto}.dv-status{min-width:auto}}
@media(max-width:720px){.dv-section{padding:20px 14px 36px}.dv-stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.dv-stat{min-height:112px}.dv-row-meta .dv-outline{display:none}.dv-row{min-height:66px}.dv-header h1{font-size:21px}.dv-toolbar{align-items:stretch}.dv-toolbar-end{flex-basis:100%}.dv-search{min-width:0}.dv-aside{gap:12px}}
@media(max-width:410px){.dv-stats{grid-template-columns:1fr 1fr}.dv-stats>.dv-stat:last-child{grid-column:1/-1}.dv-stat{padding:14px}.dv-stat-label{font-size:13px}.dv-feed{padding:14px}.dv-row{gap:8px}.dv-row-name{font-size:13px}.dv-row-sub{font-size:11px}}
`;
