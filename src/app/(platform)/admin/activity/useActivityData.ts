"use client";

import { useEffect, useMemo, useState } from "react";
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
} from "firebase/firestore";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

/*
 * Live data for the Activity pages. Everything comes from Firestore:
 *   Organisation/{org}/WorkSpace/{ws}                (name, engine, targeting)
 *   Organisation/{org}/WorkSpace/{ws}/Leads          (found / sent / replies)
 *   Organisation/{org}/WorkSpace/{ws}/LeadDiscoveryRuns (research runs)
 */

export type ActivityStatus =
  | "In progress"
  | "Running"
  | "Paused"
  | "Completed"
  | "Needs attention";

export type ActivityId = "lead-research" | "outbound" | "targeting";

export type ActivityItem = {
  id: ActivityId;
  category: "Lead research" | "Outbound" | "Targeting";
  title: string;
  owner: string;
  status: ActivityStatus;
  summary: string;
  primaryMetric: string;
  secondaryMetric?: string;
  updatedAtMs: number;
  startedAtMs: number;
};

export type TimelineState = "done" | "current" | "upcoming";

export type StageKey = "leadsFound" | "qualityControl" | "approval" | "outreach";

export type TimelineItem = {
  stageKey?: StageKey;
  title: string;
  description: string;
  atMs?: number;
  state: TimelineState;
};

type AnyRecord = Record<string, unknown>;

export const TEAM_NAME = "Bantico team";

export function toMillis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value < 10_000_000_000 ? value * 1000 : value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (value instanceof Date) return value.getTime();
  if (typeof value === "object") {
    const ts = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof ts.toMillis === "function") return ts.toMillis();
    const seconds = ts.seconds ?? ts._seconds;
    if (typeof seconds === "number") return seconds * 1000;
  }
  return 0;
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function list(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(text).filter(Boolean);
  if (typeof value === "string") return value.split(/[\n,]/).map((v) => v.trim()).filter(Boolean);
  return [];
}

function record(value: unknown): AnyRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as AnyRecord) : {};
}

function maxMs(...values: unknown[]) {
  return Math.max(0, ...values.map(toMillis));
}

function minPositive(values: number[]) {
  const positive = values.filter((v) => v > 0);
  return positive.length ? Math.min(...positive) : 0;
}

const SENT_STATUS = /sent|request|invite|messaged|connected|accepted|replied|reply|interested|qualified|meeting|booked/;
const REPLY_STATUS = /replied|reply|interested|qualified|positive|meeting|booked/;

export function formatDay(ms: number) {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

export function formatDate(ms: number) {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

export function formatTime(ms: number) {
  if (!ms) return "";
  return new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export function formatUpdated(ms: number) {
  if (!ms) return "";
  const today = new Date();
  const date = new Date(ms);
  return date.toDateString() === today.toDateString()
    ? formatTime(ms)
    : `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${formatTime(ms)}`;
}

function plural(count: number, word: string) {
  return `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
}

type Stage = { stageKey: StageKey; title: string; description: string; atMs?: number; done: boolean };

// First stage that isn't done is "current"; everything after it is upcoming.
function stageTimeline(stages: Stage[]): TimelineItem[] {
  const currentIndex = stages.findIndex((stage) => !stage.done);
  return stages.map((stage, index) => ({
    stageKey: stage.stageKey,
    title: stage.title,
    description: stage.description,
    atMs: index <= currentIndex || currentIndex === -1 ? stage.atMs : undefined,
    state:
      stage.done
        ? "done"
        : index === currentIndex
          ? "current"
          : "upcoming",
  }));
}

export function useActivityData() {
  const { organisationId, workspaceId } = useWorkspace();
  const [workspace, setWorkspace] = useState<AnyRecord | null>(null);
  const [leads, setLeads] = useState<AnyRecord[]>([]);
  const [runs, setRuns] = useState<AnyRecord[]>([]);
  const [loaded, setLoaded] = useState({ workspace: false, leads: false, runs: false });
  const [error, setError] = useState("");

  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    const base = ["Organisation", organisationId, "WorkSpace", workspaceId] as const;
    const fail = (e: unknown) => setError(e instanceof Error ? e.message : "Could not load activity.");

    const offWorkspace = onSnapshot(
      doc(db, ...base),
      (snap) => {
        setWorkspace(snap.data() || {});
        setLoaded((l) => ({ ...l, workspace: true }));
      },
      fail,
    );
    const offLeads = onSnapshot(
      collection(db, ...base, "Leads"),
      (snap) => {
        setLeads(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setLoaded((l) => ({ ...l, leads: true }));
      },
      fail,
    );
    const offRuns = onSnapshot(
      query(collection(db, ...base, "LeadDiscoveryRuns"), orderBy("createdAt", "desc"), limit(30)),
      (snap) => {
        setRuns(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setLoaded((l) => ({ ...l, runs: true }));
      },
      () => setLoaded((l) => ({ ...l, runs: true })),
    );

    return () => {
      offWorkspace();
      offLeads();
      offRuns();
    };
  }, [organisationId, workspaceId]);

  return useMemo(() => {
    const ws = workspace || {};
    const business = record(ws.business);
    const offering = record(ws.offering);
    const profile = { ...record(ws.businessProfile), ...offering };
    const control = record(ws.acquisitionControl);
    const automation = record(ws.acquisitionAutomation);

    const title =
      text(business.name) ||
      text(ws.businessName) ||
      text(ws.companyName) ||
      text(ws.name) ||
      text(offering.name) ||
      "Your business";

    const engineRunning = control.engineRunning === true && control.leadDiscovery !== false;
    // Stages are marked done by hand by the Bantico team (admin view).
    const stagesDone = record(ws.researchStages);
    const stageDoneAt = (key: StageKey) => toMillis(stagesDone[key]);

    // ---- leads -----------------------------------------------------------
    const leadFoundAt = (lead: AnyRecord) => maxMs(lead.createdAt, lead.discoveredAt, lead.foundAtMs);
    const leadSentAt = (lead: AnyRecord) =>
      minPositive([
        toMillis(lead.linkedinInviteSentAt),
        toMillis(lead.outreachSentAt),
        toMillis(lead.everContactedAt),
        toMillis(lead.dmSentAt),
        toMillis(lead.linkedinFirstMessageSentAt),
      ]);
    const status = (lead: AnyRecord) => text(lead.outreachStatus).toLowerCase();

    const found = leads.length;
    const removed = leads.filter((l) => l.excluded === true || l.excludedFromOutreach === true).length;
    const qualified = found - removed;

    const sentLeads = leads.filter((l) => {
      const s = status(l);
      return leadSentAt(l) > 0 || (SENT_STATUS.test(s) && !/^not[_ ]|excluded|failed/.test(s));
    });
    const sent = sentLeads.length;
    const repliedLeads = leads.filter((l) => REPLY_STATUS.test(status(l)));
    const replies = repliedLeads.length;
    const accepted = leads.filter(
      (l) => l.linkedinConnectionAccepted === true || toMillis(l.linkedinConnectedAt) > 0,
    ).length;

    const firstLeadAt = minPositive(leads.map(leadFoundAt));
    const lastLeadAt = Math.max(0, ...leads.map(leadFoundAt));
    const firstSentAt = minPositive(sentLeads.map(leadSentAt));
    const lastSentAt = Math.max(0, ...sentLeads.map(leadSentAt));
    const firstAcceptedAt = minPositive(leads.map((l) => maxMs(l.linkedinConnectionAcceptedAt, l.linkedinConnectedAt)));
    const firstReplyAt = minPositive(repliedLeads.map((l) => maxMs(l.lastIncomingMessageAt, l.repliedAt, l.updatedAt)));

    // ---- research runs ---------------------------------------------------
    const completedRuns = runs.filter((r) => text(r.status) === "completed");
    const lastRun = runs[0];
    const lastRunAt = lastRun ? maxMs(lastRun.completedAt, lastRun.updatedAt, lastRun.createdAt) : 0;
    const lastRunFailed = lastRun && text(lastRun.status) === "failed";

    // ---- targeting -------------------------------------------------------
    const locations = [...list(profile.targetLocations), ...list(profile.cities), ...list(profile.regions)];
    const countries = list(profile.countries);
    const customers = list(profile.targetCustomers);
    const excluded = list(profile.excludedIndustries);
    const sizeMin = Number(profile.companySizeMin) || 0;
    const sizeMax = Number(profile.companySizeMax) || 0;
    const targetingChangedAt = maxMs(automation.linkedinTargetingChangedAtMs, profile.updatedAt, ws.businessProfileUpdatedAt);
    const cleanupRemoved = Number(automation.linkedinTargetingCleanupRemoved) || 0;
    const hasTargeting = Boolean(locations.length || countries.length || customers.length || excluded.length || sizeMin || sizeMax);

    const sizeText =
      sizeMin && sizeMax ? `${sizeMin}–${sizeMax} employees` : sizeMax ? `up to ${sizeMax} employees` : sizeMin ? `${sizeMin}+ employees` : "";
    const whereText = (locations.length ? locations : countries).join(", ");

    const requestText = [
      customers.length ? `Find ${customers.slice(0, 6).join(", ")}` : "Find businesses that match the target customer",
      sizeText ? `with ${sizeText}` : "",
      whereText ? `in ${whereText}` : "",
    ]
      .filter(Boolean)
      .join(" ")
      .concat(".")
      .concat(excluded.length ? ` Excluding ${excluded.slice(0, 8).join(", ")}.` : "");

    // ---- activity items --------------------------------------------------
    const items: ActivityItem[] = [];

    if (found || runs.length || engineRunning) {
      items.push({
        id: "lead-research",
        category: "Lead research",
        title,
        owner: TEAM_NAME,
        status: lastRunFailed && !found
          ? "Needs attention"
          : engineRunning
            ? "In progress"
            : found
              ? "Completed"
              : "Paused",
        summary: engineRunning
          ? "Finding businesses and decision-makers that match the target customer."
          : found
            ? "Lead research is paused. The leads found so far are ready to review."
            : "Lead research hasn't started yet.",
        primaryMetric: `${plural(qualified, "lead")} in list`,
        secondaryMetric: removed ? `${removed.toLocaleString("en-US")} removed` : undefined,
        updatedAtMs: Math.max(lastRunAt, lastLeadAt),
        startedAtMs: minPositive([toMillis(control.startedAt), firstLeadAt]),
      });
    }

    if (sent) {
      const recent = Date.now() - lastSentAt < 3 * 24 * 60 * 60 * 1000;
      items.push({
        id: "outbound",
        category: "Outbound",
        title,
        owner: TEAM_NAME,
        status: recent ? "Running" : "Completed",
        summary: "Reaching out to qualified prospects on LinkedIn. Every message is reviewed before it goes out.",
        primaryMetric: `${sent.toLocaleString("en-US")} sent`,
        secondaryMetric: plural(replies, "reply").replace("replys", "replies"),
        updatedAtMs: Math.max(lastSentAt, firstReplyAt),
        startedAtMs: firstSentAt,
      });
    }

    if (hasTargeting) {
      items.push({
        id: "targeting",
        category: "Targeting",
        title,
        owner: TEAM_NAME,
        status: "Completed",
        summary: [whereText, sizeText, customers.length ? `${plural(customers.length, "customer type")}` : ""]
          .filter(Boolean)
          .join(" · ") || "Target customer set up.",
        primaryMetric: "Targeting set",
        secondaryMetric: cleanupRemoved ? `${plural(cleanupRemoved, "off-target lead")} removed` : undefined,
        updatedAtMs: targetingChangedAt,
        startedAtMs: targetingChangedAt,
      });
    }

    items.sort((a, b) => b.updatedAtMs - a.updatedAtMs);

    // ---- timelines for the detail page ------------------------------------
    const timelines: Record<ActivityId, TimelineItem[]> = {
      // Four fixed stages. Research runs again and again, so individual runs
      // are not listed; stage 1 just shows the running total.
      "lead-research": stageTimeline([
        {
          stageKey: "leadsFound",
          title: "Leads found",
          description: qualified
            ? `${plural(qualified, "lead")} in your list.`
            : "Finding companies and decision-makers that match the target customer.",
          atMs: stageDoneAt("leadsFound") || lastLeadAt || undefined,
          done: Boolean(stageDoneAt("leadsFound")),
        },
        {
          stageKey: "qualityControl",
          title: "Quality control",
          description: "Every lead and message is checked by hand. Leads that don't fit are removed.",
          atMs: stageDoneAt("qualityControl") || undefined,
          done: Boolean(stageDoneAt("qualityControl")),
        },
        {
          stageKey: "approval",
          title: "Waiting for your approval",
          description: stageDoneAt("approval")
            ? "You approved the leads and messages."
            : "We send you the leads and messages to review before anything goes out.",
          atMs: stageDoneAt("approval") || undefined,
          done: Boolean(stageDoneAt("approval")),
        },
        {
          stageKey: "outreach",
          title: "Outreach",
          description: sent
            ? `${plural(sent, "person").replace("persons", "people")} contacted, ${plural(replies, "reply").replace("replys", "replies")} so far.`
            : "Approved leads get a connection request and one short message.",
          atMs: stageDoneAt("outreach") || lastSentAt || undefined,
          done: Boolean(stageDoneAt("outreach")),
        },
      ]),
      outbound: [
        {
          title: "First connection request sent",
          description: "Outreach started from the connected LinkedIn account.",
          atMs: firstSentAt,
          state: (firstSentAt ? "done" : "upcoming") as TimelineState,
        },
        {
          title: `${plural(sent, "person")} contacted`.replace("persons", "people"),
          description: `${accepted.toLocaleString("en-US")} accepted the connection request so far.`,
          atMs: lastSentAt,
          state: (sent ? "current" : "upcoming") as TimelineState,
        },
        {
          title: firstAcceptedAt ? "First connection accepted" : "Waiting for acceptances",
          description: "After someone accepts, we send one short, hand-checked message.",
          atMs: firstAcceptedAt || undefined,
          state: (firstAcceptedAt ? "done" : "upcoming") as TimelineState,
        },
        {
          title: replies ? `${plural(replies, "reply").replace("replys", "replies")} received` : "Replies",
          description: replies ? "Replies show up in your Inbox." : "Replies will show up in your Inbox.",
          atMs: firstReplyAt || undefined,
          state: (replies ? "done" : "upcoming") as TimelineState,
        },
      ],
      targeting: [
        {
          title: "Target customer defined",
          description: requestText,
          atMs: targetingChangedAt || undefined,
          state: "done" as TimelineState,
        },
        {
          title: cleanupRemoved ? `${plural(cleanupRemoved, "off-target lead")} removed` : "Lead list checked",
          description: "Leads outside the targeting are removed before anyone is contacted.",
          state: "done" as TimelineState,
        },
      ],
    };

    const details: Record<ActivityId, { label: string; value: string; note: string; icon: "leads" | "qualified" | "owner" }[]> = {
      "lead-research": [
        { label: `${plural(qualified, "lead")} in your list`, value: "", note: lastLeadAt ? `Updated ${formatDate(lastLeadAt)} · ${formatTime(lastLeadAt)}` : "No leads yet", icon: "leads" },
        { label: "Checked by hand", value: "", note: removed ? `${removed.toLocaleString("en-US")} leads removed in quality control` : "Every lead is reviewed before outreach", icon: "qualified" },
        { label: TEAM_NAME, value: "", note: "Working on this delivery", icon: "owner" },
      ],
      outbound: [
        { label: `${sent.toLocaleString("en-US")} contacted`, value: "", note: lastSentAt ? `Last sent ${formatDate(lastSentAt)} · ${formatTime(lastSentAt)}` : "Nothing sent yet", icon: "leads" },
        { label: `${plural(replies, "reply").replace("replys", "replies")}`, value: "", note: `${accepted.toLocaleString("en-US")} accepted the connection request`, icon: "qualified" },
        { label: TEAM_NAME, value: "", note: "Every message is reviewed before sending", icon: "owner" },
      ],
      targeting: [
        { label: whereText || "No location set", value: "", note: "Target area", icon: "leads" },
        { label: sizeText || "Any company size", value: "", note: excluded.length ? `${plural(excluded.length, "excluded industry")}`.replace("industrys", "industries") : "No exclusions", icon: "qualified" },
        { label: TEAM_NAME, value: "", note: "Set up the targeting", icon: "owner" },
      ],
    };

    const latest = items[0];

    return {
      loading: !(loaded.workspace && loaded.leads && loaded.runs),
      error,
      title,
      engineRunning,
      items,
      timelines,
      details,
      requestText,

      summary: {
        activeWork: items.filter((i) => i.status === "In progress" || i.status === "Running").length,
        found: qualified,
        sent,
        replies,
      },
      latestUpdate: latest
        ? `${TEAM_NAME} updated ${latest.category.toLowerCase()} ${
            new Date(latest.updatedAtMs).toDateString() === new Date().toDateString() ? "today" : `on ${formatDate(latest.updatedAtMs)}`
          } at ${formatTime(latest.updatedAtMs)}.`
        : "",
    };
  }, [workspace, leads, runs, loaded, error]);
}