"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock3, History, Search } from "lucide-react";
import { collection, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

/**
 * GTM History
 * Read-only, workspace-scoped acquisition timeline. No demo data and no writes.
 * Draws real experiments from Agents and saved ideas from Markets.
 * The bars show the recorded interval, not a guessed 60-day performance result.
 * For immutable settings revisions, add server-side event snapshots separately.
 */

type Rec = Record<string, unknown>;
type Channel = "linkedin" | "email" | "other";
type Stage = "running" | "paused" | "completed" | "archived" | "saved";
type Range = "all" | "90" | "180" | "365";
type MatrixMode = "signals" | "roles" | "locations";
type ChartHoverDetails = {
  title: string;
  label: string;
  value: string;
  unit: string;
  color: string;
  note?: string;
};
type ChartHover = ChartHoverDetails & { x: number; y: number; placement: "above" | "below" };

type HistoryItem = {
  id: string;
  kind: "experiment" | "saved";
  title: string;
  market: string;
  stage: Stage;
  channels: Channel[];
  startAt: number;
  endAt: number;
  dateSource: "started" | "created" | "saved";
  href: string;
  roles: string[];
  geography: string;
  description: string;
  marketId: string;
  agentId: string;
};

type LeadMetrics = { reached: number; replies: number; interested: number; roles: string[]; places: string[] };

const txt = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const obj = (value: unknown): Rec => value && typeof value === "object" && !Array.isArray(value) ? value as Rec : {};
const arr = (value: unknown): string[] => Array.isArray(value) ? value.map(txt).filter(Boolean) : [];
const DAY = 86_400_000;

function dateMs(value: unknown): number {
  if (typeof value === "number") return value < 10_000_000_000 ? value * 1000 : value;
  if (typeof value === "string") { const n = Date.parse(value); return Number.isFinite(n) ? n : 0; }
  if (value && typeof value === "object") {
    const t = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof t.toMillis === "function") return t.toMillis();
    if (typeof t.seconds === "number") return t.seconds * 1000;
    if (typeof t._seconds === "number") return t._seconds * 1000;
  }
  return 0;
}
const dateLabel = (ms: number) => ms ? new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "Date unavailable";

function listRoles(agent: Rec): string[] {
  const p = obj(agent.prospecting);
  const targeting = obj(agent.targeting);
  const config = obj(agent.config);
  const choices = [agent.roles, agent.targetRoles, p.roles, p.titleKeywords, targeting.roles, targeting.jobTitles, config.roles];
  for (const value of choices) {
    const asList = arr(value);
    if (asList.length) return [...new Set(asList)].slice(0, 8);
    const str = txt(value);
    if (str) return str.split(/[,;·]/).map(s => s.trim()).filter(Boolean).slice(0, 8);
  }
  return [];
}
function place(agent: Rec): string {
  const p = obj(agent.prospecting);
  const target = obj(agent.targeting);
  const values = [agent.targetLocation, agent.location, agent.geography, p.location, p.locations, target.location, target.locations];
  for (const value of values) {
    if (txt(value)) return txt(value);
    if (arr(value).length) return arr(value).slice(0, 3).join(", ");
  }
  return "";
}
function shortenMarket(raw: string): string {
  const cleaned = raw
    .replace(/\s+email\s+list\s*$/i, "")
    .replace(/\s*[-–]\s*(?:retail store )?email outreach\s*$/i, "")
    .replace(/^find\s+/i, "")
    .replace(/\s+for\s+[^,]+$/i, "")
    .trim();
  return cleaned ? cleaned[0].toUpperCase() + cleaned.slice(1) : "Untitled market";
}
function channelsOf(agent: Rec): Channel[] {
  const type = txt(agent.type).toLowerCase();
  const sources = arr(agent.sources).map(x => x.toLowerCase());
  const follow = obj(agent.followUp);
  const result: Channel[] = [];
  if (sources.includes("linkedin")) result.push("linkedin");
  if (sources.includes("email")) result.push("email");
  if (type === "outreach" && (obj(follow.emailFirst).body || sources.includes("email"))) {
    if (!result.includes("email")) result.push("email");
  }
  if (type === "icp" && !result.length) result.push("linkedin");
  return result.length ? result : ["other"];
}
function agentIsExperiment(agent: Rec): boolean {
  if (agent.deleted === true) return false;
  if (txt(agent.type).toLowerCase() === "icp") return true;
  if (txt(agent.type).toLowerCase() !== "outreach") return false;
  const follow = obj(agent.followUp);
  return arr(agent.sources).some(s => s.toLowerCase() === "email") || Boolean(follow.emailFirst);
}
function stageOf(agent: Rec): Stage {
  const p = obj(agent.prospecting);
  const raw = (txt(p.status) || txt(agent.status)).toLowerCase();
  if (agent.archived === true || /archived/.test(raw)) return "archived";
  if (/completed|finished|ended|closed/.test(raw) || dateMs(agent.completedAt)) return "completed";
  if (agent.active === true || /running|active|live/.test(raw)) return "running";
  return "paused";
}
function hasContactEvidence(lead: Rec, channel: Channel): boolean {
  if (channel === "email") return Boolean(dateMs(lead.emailSentAt) || dateMs(lead.firstEmailSentAt));
  return Boolean(
    dateMs(lead.linkedinInviteSentAt) || dateMs(lead.manualConnectionRequestSentAt) ||
    dateMs(lead.dmSentAt) || dateMs(lead.linkedinFirstMessageSentAt) ||
    dateMs(lead.outreachSentAt) || dateMs(lead.everContactedAt)
  );
}
function pillChannel(channel: Channel) {
  return channel === "linkedin" ? "LinkedIn" : channel === "email" ? "Email" : "Other";
}
const STAGE_LABEL: Record<Stage, string> = { running: "Running", paused: "Paused", completed: "Completed", archived: "Archived", saved: "Saved for later" };

export default function GTMHistoryPage() {
  const { organisationId, workspaceId, loading } = useWorkspace() as {
    organisationId?: string; workspaceId?: string; loading?: boolean;
  };
  const pathname = usePathname() || "";
  const localPath = (path: string) => pathname.startsWith("/admin/") ? `/admin${path}` : path;
  const [agents, setAgents] = useState<Rec[] | null>(null);
  const [markets, setMarkets] = useState<Rec[] | null>(null);
  const [leads, setLeads] = useState<Rec[] | null>(null);
  const [dataError, setDataError] = useState("");
  const [range, setRange] = useState<Range>("all");
  const [channelFilter, setChannelFilter] = useState<"all" | Channel>("all");
  const [stageFilter, setStageFilter] = useState<"all" | Stage>("all");
  const [search, setSearch] = useState("");
  const [matrixMode, setMatrixMode] = useState<MatrixMode>("signals");
  const [marketBreakdownTab, setMarketBreakdownTab] = useState<"markets" | "channels">("markets");
  const [learningBreakdownTab, setLearningBreakdownTab] = useState<"signals" | "activity">("signals");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Dashboard-style chart hover: compact floating card with a colored left marker.
  // Fixed positioning prevents the scrollable audience comparison table from clipping it.
  const [chartHover, setChartHover] = useState<ChartHover | null>(null);
  const showChartHover = (event: { clientX: number; clientY: number }, details: ChartHoverDetails) => {
    const placement = event.clientY >= 122 ? "above" : "below";
    setChartHover({
      ...details,
      x: Math.max(8, Math.min(event.clientX - 54, window.innerWidth - 268)),
      y: placement === "above" ? event.clientY - 12 : event.clientY + 14,
      placement,
    });
  };
  const showFocusedChartHover = (
    event: { currentTarget: { getBoundingClientRect: () => { left: number; top: number; width: number; height: number; bottom: number } } },
    details: ChartHoverDetails
  ) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const placement = rect.top >= 122 ? "above" : "below";
    setChartHover({
      ...details,
      x: Math.max(8, Math.min(rect.left + Math.min(rect.width / 2, 70) - 54, window.innerWidth - 268)),
      y: placement === "above" ? rect.top - 10 : rect.bottom + 12,
      placement,
    });
  };
  const [now] = useState(() => Date.now());

  useEffect(() => {
    setAgents(null); setMarkets(null); setLeads(null); setDataError("");
    if (!organisationId || !workspaceId) return;
    const root = ["Organisation", organisationId, "WorkSpace", workspaceId] as const;
    const fail = (area: string) => (error: unknown) => {
      console.error(`[Bantico GTM History] ${area} could not load`, error);
      setDataError(`Could not load ${area.toLowerCase()}. Check your workspace permissions.`);
    };
    const offAgents = onSnapshot(collection(db, ...root, "Agents"),
      s => setAgents(s.docs.map(d => ({ ...d.data(), id: d.id }))), fail("Experiments"));
    const offMarkets = onSnapshot(collection(db, ...root, "Markets"),
      s => setMarkets(s.docs.map(d => ({ ...d.data(), id: d.id }))), fail("Saved markets"));
    const offLeads = onSnapshot(collection(db, ...root, "Leads"),
      s => setLeads(s.docs.map(d => ({ ...d.data(), id: d.id }))), fail("Contact history"));
    return () => { offAgents(); offMarkets(); offLeads(); };
  }, [organisationId, workspaceId]);

  const allItems = useMemo<HistoryItem[]>(() => {
    const linkedMarkets = new Set<string>();
    const experimentRows: HistoryItem[] = (agents || []).filter(agentIsExperiment).map(a => {
      const id = txt(a.id);
      const isEmail = txt(a.type).toLowerCase() === "outreach";
      const title = txt(a.marketName) || txt(a.name) || "Untitled experiment";
      const audience = isEmail ? (txt(a.prospectListName) || title) : title;
      const marketId = txt(a.marketId);
      if (marketId) linkedMarkets.add(marketId);
      const state = stageOf(a);
      const started = dateMs(a.startedAt) || dateMs(a.launchedAt);
      const created = dateMs(a.createdAt);
      const startAt = started || created;
      const recordedEnd = dateMs(a.completedAt) || dateMs(a.finishedAt) || dateMs(a.archivedAt) || dateMs(a.pausedAt);
      const endAt = state === "running" ? now : recordedEnd || dateMs(a.updatedAt) || startAt;
      return {
        id: `agent:${id}`, kind: "experiment", agentId: id, marketId, title,
        market: shortenMarket(audience), stage: state, channels: channelsOf(a),
        startAt, endAt: Math.max(startAt, Math.min(endAt, now)),
        dateSource: started ? "started" : "created",
        href: isEmail ? localPath(`/agents/${encodeURIComponent(id)}`) : localPath(`/reports/${encodeURIComponent(id)}`),
        roles: listRoles(a), geography: place(a),
        description: txt(a.statusDetail) || txt(obj(a.prospecting).statusDetail),
      };
    });
    const savedRows: HistoryItem[] = (markets || []).flatMap(m => {
      const id = txt(m.id);
      const status = txt(m.status).toLowerCase();
      // Legacy 'testing' ideas may have been tagged before any Agent was created.
      if (!id || (status !== "saved" && status !== "testing") || linkedMarkets.has(id)) return [];
      const name = txt(m.name);
      if (!name) return [];
      const savedAt = dateMs(m.savedAt) || dateMs(m.createdAt);
      return [{
        id: `saved:${id}`, kind: "saved" as const, agentId: "", marketId: id,
        title: name, market: shortenMarket(name), stage: "saved" as const,
        channels: [] as Channel[], startAt: savedAt, endAt: savedAt,
        dateSource: "saved" as const,
        href: localPath("/experiments?tab=saved"),
        roles: txt(m.roles).split(/[,;·]/).map(x => x.trim()).filter(Boolean),
        geography: txt(m.location) || txt(m.country),
        description: txt(m.why) || txt(m.description) || txt(m.evidence),
      }];
    });
    return [...experimentRows, ...savedRows].sort((a, b) => a.startAt - b.startAt || a.title.localeCompare(b.title));
  }, [agents, markets, pathname, now]);

  // Aggregate only *contacted* leads. Imported/queued leads are not yet a market test result.
  const metricsByAgent = useMemo(() => {
    const map = new Map<string, LeadMetrics>();
    const agentList = allItems.filter(i => i.kind === "experiment");
    const agentById = new Map(agentList.map(i => [i.agentId, i] as const));
    const marketIdIndex = new Map<string, string[]>();
    agentList.forEach(i => {
      map.set(i.agentId, { reached: 0, replies: 0, interested: 0, roles: [], places: [] });
      if (i.marketId) marketIdIndex.set(i.marketId, [...(marketIdIndex.get(i.marketId) || []), i.agentId]);
    });
    for (const lead of leads || []) {
      const ids = new Set<string>();
      [lead.emailOutreachAgentId, lead.agentId, lead.icpAgentId, lead.sourceAgentId, lead.foundByAgentId, lead.prospectingAgentId]
        .forEach(v => { if (txt(v)) ids.add(txt(v)); });
      if (!ids.size && txt(lead.marketId)) (marketIdIndex.get(txt(lead.marketId)) || []).forEach(id => ids.add(id));
      for (const id of ids) {
        const item = agentById.get(id);
        const metric = map.get(id);
        if (!item || !metric) continue;
        if (!item.channels.some(c => hasContactEvidence(lead, c))) continue;
        metric.reached += 1;
        const status = (txt(lead.emailOutreachStatus) || txt(lead.outreachStatus) || txt(lead.status)).toLowerCase();
        const replied = item.channels.includes("email")
          ? Boolean(dateMs(lead.emailRepliedAt) || status === "replied")
          : Boolean(dateMs(lead.linkedinRepliedAt) || dateMs(lead.lastReplyAt) || /(^|[_ ])replied($|[_ ])/.test(status));
        if (replied) metric.replies += 1;
        if ([lead.emailReplyIntent, lead.emailInterestStatus, lead.replyIntent, lead.interestStatus].some(v => /^(positive|interested|qualified|meeting|booked)$/i.test(txt(v))) || /^(interested|meeting|booked)$/i.test(status)) metric.interested += 1;
        const role = txt(lead.jobTitle) || txt(lead.title);
        const geo = [txt(lead.city), txt(lead.state)].filter(Boolean).join(", ") || txt(lead.location);
        if (role && !metric.roles.includes(role) && metric.roles.length < 8) metric.roles.push(role);
        if (geo && !metric.places.includes(geo) && metric.places.length < 8) metric.places.push(geo);
      }
    }
    return map;
  }, [allItems, leads]);

  const visible = useMemo(() => {
    const horizon = range === "all" ? 0 : now - Number(range) * DAY;
    const q = search.trim().toLowerCase();
    return allItems.filter(item =>
      (!horizon || item.endAt >= horizon || item.startAt >= horizon) &&
      (channelFilter === "all" || item.channels.includes(channelFilter)) &&
      (stageFilter === "all" || item.stage === stageFilter) &&
      (!q || [item.title, item.market, item.geography, item.roles.join(" "), item.description].some(s => s.toLowerCase().includes(q)))
    );
  }, [allItems, range, channelFilter, stageFilter, search, now]);

  const timelineRef = useRef<HTMLDivElement>(null);
  const dated = visible.filter(i => i.startAt > 0);
  const minDate = dated.length ? Math.min(...dated.map(i => i.startAt)) : now - 30 * DAY;
  // For "All time", start at the *first recorded event*. The old calculation added
  // 7-14 empty days before the earliest event, leaving all bars pushed to the right.
  // Explicit ranges (90 days / 6 months / 12 months) still show their full chosen period.
  const chartStart = range === "all" ? minDate : now - Number(range) * DAY;
  const chartEnd = now + Math.max(5 * DAY, Math.min(14 * DAY, (now - chartStart) * 0.08));
  const chartSpan = Math.max(1, chartEnd - chartStart);
  // Give each day enough room to remain readable. Only the timeline scrolls; the page stays at its normal width.
  const timelineMinWidth = Math.max(1560, Math.min(12000, Math.ceil(chartSpan / DAY) * 18 + 230));
  // Always open the timeline on its earliest date. This also prevents the browser from
  // retaining a stale horizontal position when a filter switches the date range.
  useEffect(() => { if (timelineRef.current) timelineRef.current.scrollLeft = 0; }, [chartStart, range, channelFilter, stageFilter, search]);
  const pct = (value: number) => Math.min(100, Math.max(0, (value - chartStart) / chartSpan * 100));
  const ticks = Array.from({ length: 5 }, (_, n) => chartStart + chartSpan * n / 4);
  const axisFormat = (tick: number) => new Date(tick).toLocaleDateString("en-US", chartSpan < 100 * DAY ? { month: "short", day: "numeric" } : { month: "short", year: "2-digit" });
  const activeItem = visible.find(i => i.id === selectedId) || null;
  const loadingData = loading || (Boolean(organisationId && workspaceId) && (agents === null || markets === null || leads === null));
  const experiments = allItems.filter(i => i.kind === "experiment");
  const savedCount = allItems.filter(i => i.kind === "saved").length;
  const totalReached = experiments.reduce((sum, i) => sum + (metricsByAgent.get(i.agentId)?.reached || 0), 0);
  const channelsUsed = new Set(experiments.flatMap(i => i.channels).filter(c => c !== "other")).size;
  const uniqueMarkets = new Set(experiments.map(i => i.market.toLowerCase())).size;

  // This section follows the currently selected time/channel/status/search filters.
  // All figures are based on contacted lead records, never the size of an imported prospect list.
  const comparedExperiments = useMemo(() => visible.filter(i => i.kind === "experiment"), [visible]);
  const comparedReached = comparedExperiments.reduce((sum, i) => sum + (metricsByAgent.get(i.agentId)?.reached || 0), 0);
  const comparedReplied = comparedExperiments.reduce((sum, i) => sum + (metricsByAgent.get(i.agentId)?.replies || 0), 0);
  const comparedInterested = comparedExperiments.reduce((sum, i) => sum + (metricsByAgent.get(i.agentId)?.interested || 0), 0);
  const funnelStages = [
    { label: "Contacted", count: comparedReached, summary: "People with recorded outreach", tone: "contacted" },
    { label: "Replied", count: comparedReplied, summary: "People who responded", tone: "replied" },
    { label: "Interested", count: comparedInterested, summary: "People with recorded positive intent", tone: "interested" },
  ];

  // Dynamically derive role and location columns from the *contacted* lead data.
  // Unknown fields are kept explicit instead of guessing a job title or geography.
  const audienceProfiles = useMemo(() => {
    const profiles = new Map<string, { roles: Map<string, number>; locations: Map<string, number> }>();
    const compared = allItems.filter(i => i.kind === "experiment");
    const byAgent = new Map(compared.map(i => [i.agentId, i] as const));
    const byMarket = new Map<string, string[]>();
    compared.forEach(item => {
      profiles.set(item.agentId, { roles: new Map(), locations: new Map() });
      if (item.marketId) byMarket.set(item.marketId, [...(byMarket.get(item.marketId) || []), item.agentId]);
    });
    for (const lead of leads || []) {
      const ids = new Set<string>();
      [lead.emailOutreachAgentId, lead.agentId, lead.icpAgentId, lead.sourceAgentId, lead.foundByAgentId, lead.prospectingAgentId]
        .forEach(value => { if (txt(value)) ids.add(txt(value)); });
      if (!ids.size && txt(lead.marketId)) (byMarket.get(txt(lead.marketId)) || []).forEach(id => ids.add(id));
      const role = txt(lead.jobTitle) || txt(lead.title) || "Role not recorded";
      const location = [txt(lead.city), txt(lead.state)].filter(Boolean).join(", ") || txt(lead.location) || "Location not recorded";
      for (const id of ids) {
        const item = byAgent.get(id);
        const profile = profiles.get(id);
        if (!item || !profile || !item.channels.some(c => hasContactEvidence(lead, c))) continue;
        profile.roles.set(role, (profile.roles.get(role) || 0) + 1);
        profile.locations.set(location, (profile.locations.get(location) || 0) + 1);
      }
    }
    return profiles;
  }, [allItems, leads]);

  // Combine repeated experiments for the same market to form a clear comparison row.
  const audienceRows = useMemo(() => {
    const rows = new Map<string, { key: string; label: string; reached: number; replied: number; interested: number; roles: Map<string, number>; locations: Map<string, number> }>();
    for (const experiment of comparedExperiments) {
      const key = experiment.market.toLocaleLowerCase();
      const current = rows.get(key) || { key, label: experiment.market, reached: 0, replied: 0, interested: 0, roles: new Map<string, number>(), locations: new Map<string, number>() };
      const metrics = metricsByAgent.get(experiment.agentId);
      current.reached += metrics?.reached || 0;
      current.replied += metrics?.replies || 0;
      current.interested += metrics?.interested || 0;
      const profile = audienceProfiles.get(experiment.agentId);
      if (profile) {
        for (const mode of ["roles", "locations"] as const) {
          for (const [label, count] of profile[mode]) current[mode].set(label, (current[mode].get(label) || 0) + count);
        }
      }
      rows.set(key, current);
    }
    return Array.from(rows.values()).sort((a, b) => b.reached - a.reached || a.label.localeCompare(b.label)).slice(0, 7);
  }, [comparedExperiments, metricsByAgent, audienceProfiles]);

  const matrixColumns = useMemo(() => {
    if (matrixMode === "signals") return ["Contacted", "Replied", "Interested"];
    const totals = new Map<string, number>();
    for (const row of audienceRows) {
      for (const [name, count] of row[matrixMode]) totals.set(name, (totals.get(name) || 0) + count);
    }
    return Array.from(totals).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([name]) => name);
  }, [audienceRows, matrixMode]);
  const matrixCell = (row: (typeof audienceRows)[number], column: string) => {
    const value = matrixMode === "signals"
      ? column === "Contacted" ? row.reached : column === "Replied" ? row.replied : row.interested
      : row[matrixMode].get(column) || 0;
    const rate = row.reached > 0 ? Math.min(100, Math.round((value / row.reached) * 100)) : 0;
    const showRate = matrixMode === "signals" ? row.reached >= 10 && column !== "Contacted" : row.reached > 0;
    return { value, rate, showRate };
  };

  // Breakdown cards follow the same filters as the timeline. All counts are from
  // actual recorded experiment/contact data, never imported/queued prospects.
  const marketBreakdown = Array.from(comparedExperiments.reduce((map, item) => {
    const key = item.market.toLocaleLowerCase();
    const row = map.get(key) || { name: item.market, reached: 0, channels: new Set<string>() };
    row.reached += metricsByAgent.get(item.agentId)?.reached || 0;
    item.channels.forEach(c => row.channels.add(pillChannel(c)));
    map.set(key, row);
    return map;
  }, new Map<string, { name: string; reached: number; channels: Set<string> }>()).values())
    .sort((a, b) => b.reached - a.reached || a.name.localeCompare(b.name));
  const channelBreakdown = Array.from(comparedExperiments.reduce((map, item) => {
    item.channels.forEach(channel => {
      const name = pillChannel(channel);
      const current = map.get(name) || { name, reached: 0 };
      current.reached += metricsByAgent.get(item.agentId)?.reached || 0;
      map.set(name, current);
    });
    return map;
  }, new Map<string, { name: string; reached: number }>()).values())
    .sort((a, b) => b.reached - a.reached || a.name.localeCompare(b.name));
  const learningRows = learningBreakdownTab === "signals" ? [
    { name: "Experiments with replies", value: comparedExperiments.filter(i => (metricsByAgent.get(i.agentId)?.replies || 0) > 0).length },
    { name: "Replies recorded", value: comparedReplied },
    { name: "Recorded interest signals", value: comparedInterested },
  ] : [
    { name: "Running experiments", value: comparedExperiments.filter(i => i.stage === "running").length },
    { name: "Completed experiments", value: comparedExperiments.filter(i => i.stage === "completed").length },
    { name: "Saved for later", value: visible.filter(i => i.kind === "saved").length },
  ];
  const breakdownColors = ["#7856ff", "#ff7866", "#73d6cc", "#ffbb41", "#ad5872", "#75baef"];

  return (
    <div className="gh-page">
      <style>{GTM_CSS}</style>
      <div className="gh-heading">
        <div><h1>GTM History</h1><p>Your company's customer-acquisition experiments, audiences and learnings over time.</p></div>
        <Link href={localPath("/experiments")} className="gh-pageLink">View experiments <ArrowRight size={14}/></Link>
      </div>

      <div className="gh-main">
        <section className="gh-overview" aria-label="GTM history overview">
          <div><span>Experiments recorded</span><strong>{experiments.length}</strong></div>
          <div><span>Markets explored</span><strong>{uniqueMarkets}</strong></div>
          <div><span>People contacted</span><strong>{totalReached.toLocaleString()}</strong></div>
          <div><span>Saved for later</span><strong>{savedCount}</strong></div>
        </section>

        <section className="gh-card gh-timelineCard">
          <div className="gh-cardHead">
            <div><h2>Acquisition history</h2><p>Markets and audiences tested over time</p></div>
            <div className="gh-headActions">
              <div className="gh-legend"><span><i className="gh-swatch gh-purple"/>LinkedIn</span><span><i className="gh-swatch gh-mint"/>Email</span><span><i className="gh-swatch gh-saved"/>Saved idea</span></div>
              <div className="gh-scrollControls" aria-label="Timeline navigation">
                <button type="button" aria-label="Scroll timeline left" title="Scroll timeline left" onClick={() => timelineRef.current?.scrollBy({ left: -420, behavior: "smooth" })}><ChevronLeft size={15}/></button>
                <button type="button" aria-label="Scroll timeline right" title="Scroll timeline right" onClick={() => timelineRef.current?.scrollBy({ left: 420, behavior: "smooth" })}><ChevronRight size={15}/></button>
              </div>
            </div>
          </div>
          <div className="gh-toolbar">
            <label className="gh-search"><Search size={14}/><input aria-label="Search markets, audiences and roles" placeholder="Search markets or audiences" value={search} onChange={(e: { target: { value: string } }) => setSearch(e.target.value)}/></label>
            <label className="gh-select"><span>Channel</span><select value={channelFilter} aria-label="Filter by channel" onChange={(e: { target: { value: string } }) => setChannelFilter(e.target.value as typeof channelFilter)}><option value="all">All channels</option><option value="linkedin">LinkedIn</option><option value="email">Email</option></select><ChevronDown size={13}/></label>
            <label className="gh-select"><span>Status</span><select value={stageFilter} aria-label="Filter by status" onChange={(e: { target: { value: string } }) => setStageFilter(e.target.value as typeof stageFilter)}><option value="all">All statuses</option><option value="running">Running</option><option value="paused">Paused</option><option value="completed">Completed</option><option value="archived">Archived</option><option value="saved">Saved ideas</option></select><ChevronDown size={13}/></label>
            <label className="gh-select"><CalendarDays size={13}/><select value={range} aria-label="Time range" onChange={(e: { target: { value: string } }) => setRange(e.target.value as Range)}><option value="all">All time</option><option value="90">90 days</option><option value="180">6 months</option><option value="365">12 months</option></select><ChevronDown size={13}/></label>
          </div>
          <div className="gh-chart">
            {dataError ? <div className="gh-notice" role="alert">{dataError}</div> : null}
            {!dataError && loadingData ? <div className="gh-chartEmpty">Loading acquisition history…</div> : null}
            {!dataError && !loadingData && visible.length === 0 ? (
              <div className="gh-chartEmpty"><History size={22}/><strong>{allItems.length ? "No matching history" : "Your acquisition timeline starts with your first test"}</strong><span>{allItems.length ? "Try another channel, date range or search." : "Started experiments and saved markets will appear here automatically."}</span></div>
            ) : null}
            {!dataError && !loadingData && visible.length > 0 ? (
              <div className="gh-chartScroll" ref={timelineRef} tabIndex={0} role="region" aria-label="Horizontally scrollable acquisition timeline">
                <div className="gh-chartRows" style={{ minWidth: `max(${timelineMinWidth}px, calc(100% + 440px))` }}>
                  <div className="gh-timeCaption"><span>MARKET / AUDIENCE</span><span>RECORDED TIMELINE</span></div>
                  {visible.map(item => {
                    const left = pct(item.startAt);
                    const right = pct(item.endAt);
                    const width = Math.max(0.8, right - left);
                    const selected = activeItem?.id === item.id;
                    return <div className={`gh-timelineRow${selected ? " is-active" : ""}`} key={item.id}>
                      <button type="button" className="gh-marketName" onClick={() => setSelectedId(selected ? null : item.id)} title={item.title} aria-pressed={selected}>
                        <strong>{item.market}</strong><span>{STAGE_LABEL[item.stage]} {item.startAt ? ` · ${dateLabel(item.startAt)}` : ""}</span>
                      </button>
                      <div className="gh-track">
                        {ticks.map((tick, index) => <i className="gh-gridLine" key={index} style={{ left: `${pct(tick)}%` }}/>) }
                        {item.startAt ? <button type="button"
                          className={`gh-bar ${item.kind === "saved" ? "is-saved" : item.channels.includes("email") ? "is-email" : "is-linkedin"}${selected ? " is-selected" : ""}`}
                          style={{ left: `${Math.min(item.kind === "saved" ? 92 : 97, left)}%`, width: item.kind === "saved" ? undefined : `${width}%` }}
                          title={`${item.title} · ${STAGE_LABEL[item.stage]} · ${dateLabel(item.startAt)}${item.kind === "experiment" ? ` to ${dateLabel(item.endAt)}` : ""}`}
                          onClick={() => setSelectedId(selected ? null : item.id)}>
                          {item.kind === "saved" ? "Saved" : item.channels.length > 1 ? "LinkedIn + Email" : pillChannel(item.channels[0])}
                        </button> : <span className="gh-undated">Date unavailable</span>}
                      </div>
                    </div>;
                  })}
                  <div className="gh-axisRow"><div className="gh-axisSpacer"/><div className="gh-axisTrack">{ticks.map((tick, index) => <span key={index} style={{ left: `${pct(tick)}%`, transform: index === 0 ? "none" : index === ticks.length - 1 ? "translateX(-100%)" : "translateX(-50%)" }}>{axisFormat(tick)}</span>)}</div></div>
                </div>
              </div>
            ) : null}
          </div>
          <div className="gh-chartFoot">Bars show recorded experiment periods; very short periods have a larger click target for readability. Saved ideas are not experiments. Scroll sideways to explore dates, or use the arrows above. Click a bar to inspect.</div>
        </section>

        {activeItem ? <section className="gh-card gh-detail" aria-label="Selected acquisition test">
          <div className="gh-detailHeader"><div><div className="gh-eyebrow">{activeItem.kind === "saved" ? "Saved market idea" : "Experiment"} · {STAGE_LABEL[activeItem.stage]}</div><h2>{activeItem.title}</h2></div><button type="button" className="gh-close" onClick={() => setSelectedId(null)}>Close</button></div>
          <div className="gh-detailGrid">
            <div><span>Recorded {activeItem.dateSource}</span><strong>{dateLabel(activeItem.startAt)}</strong></div>
            <div><span>Channel</span><strong>{activeItem.channels.length ? activeItem.channels.map(pillChannel).join(" + ") : "Not configured"}</strong></div>
            <div><span>Reached</span><strong>{activeItem.kind === "saved" ? "Not started" : (metricsByAgent.get(activeItem.agentId)?.reached || 0).toLocaleString()}</strong></div>
            <div><span>Replies</span><strong>{activeItem.kind === "saved" ? "—" : (metricsByAgent.get(activeItem.agentId)?.replies || 0).toLocaleString()}</strong></div>
          </div>
          {activeItem.roles.length ? <p className="gh-detailBody"><b>Target roles:</b> {activeItem.roles.join(", ")}</p> : null}
          {activeItem.geography ? <p className="gh-detailBody"><b>Geography:</b> {activeItem.geography}</p> : null}
          {activeItem.description ? <p className="gh-detailBody">{activeItem.description}</p> : null}
          <Link href={activeItem.href} className="gh-detailLink">{activeItem.kind === "saved" ? "View saved test" : "Open experiment"} <ArrowRight size={14}/></Link>
        </section> : null}

        <div className="gh-visualGrid" aria-label="Audience analysis">
          <section className="gh-card gh-journeyCard">
            <div className="gh-cardHead gh-analysisHead">
              <div><h2>Audience journey</h2><p>How contacted people responded across selected tests</p></div>
            </div>
            <div className="gh-funnelArea">
              {funnelStages.map((stage, index) => (
                <div className="gh-funnelRow" key={stage.label} tabIndex={0}
                  aria-label={`${stage.label}: ${stage.count.toLocaleString()} recorded, out of ${comparedReached.toLocaleString()} contacted`}
                  onMouseEnter={(event: { clientX: number; clientY: number }) => showChartHover(event, {
                    title: stage.label, label: stage.summary, value: stage.count.toLocaleString(), unit: "total",
                    color: stage.tone === "contacted" ? "#7856ff" : stage.tone === "replied" ? "#73d6cc" : "#ff7866",
                    note: index > 0 && comparedReached >= 10 ? `${Math.round(stage.count / comparedReached * 100)}% of contacted` : undefined,
                  })}
                  onMouseMove={(event: { clientX: number; clientY: number }) => showChartHover(event, {
                    title: stage.label, label: stage.summary, value: stage.count.toLocaleString(), unit: "total",
                    color: stage.tone === "contacted" ? "#7856ff" : stage.tone === "replied" ? "#73d6cc" : "#ff7866",
                    note: index > 0 && comparedReached >= 10 ? `${Math.round(stage.count / comparedReached * 100)}% of contacted` : undefined,
                  })}
                  onMouseLeave={() => setChartHover(null)}
                  onFocus={(event: { currentTarget: { getBoundingClientRect: () => { left: number; top: number; width: number; height: number; bottom: number } } }) => showFocusedChartHover(event, {
                    title: stage.label, label: stage.summary, value: stage.count.toLocaleString(), unit: "total",
                    color: stage.tone === "contacted" ? "#7856ff" : stage.tone === "replied" ? "#73d6cc" : "#ff7866",
                    note: index > 0 && comparedReached >= 10 ? `${Math.round(stage.count / comparedReached * 100)}% of contacted` : undefined,
                  })}
                  onBlur={() => setChartHover(null)}>
                  <div className={`gh-funnelShape is-${stage.tone}${stage.count === 0 ? " is-empty" : ""}`}>
                    <strong>{stage.count.toLocaleString()}</strong>
                  </div>
                  <div className="gh-funnelAnnotation">
                    <div><strong>{stage.label}</strong><span>{index === 0 ? "Recorded" : comparedReached >= 10 ? `${Math.round(stage.count / comparedReached * 100)}%` : "Early"}</span></div>
                    <p>{stage.summary}</p>
                  </div>
                </div>
              ))}
            </div>
            <div className="gh-analysisFoot">{comparedReached === 0 ? "No contacted people recorded for the selected experiments yet." : comparedReached < 10 ? "Small sample. Conversion rates are shown after 10 contacted people." : "Percentages are calculated from contacted people, not imported or queued contacts."}</div>
          </section>
          <section className="gh-card gh-matrixCard">
            <div className="gh-cardHead gh-analysisHead">
              <div><h2>Audience comparison</h2><p>Compare markets, outcomes, job titles and locations</p></div>
            </div>
            <div className="gh-matrixToolbar" aria-label="Audience comparison view">
              <div className="gh-matrixTabs">
                {(["signals", "roles", "locations"] as MatrixMode[]).map(mode => <button
                  key={mode} type="button" aria-pressed={matrixMode === mode}
                  onClick={() => setMatrixMode(mode)}>{mode === "signals" ? "Results" : mode === "roles" ? "Job titles" : "Locations"}</button>)}
              </div>
              <span>Based on contacted people</span>
            </div>
            {audienceRows.length === 0 ? <div className="gh-matrixEmpty">No experiments match these filters.</div> : matrixColumns.length === 0 ? <div className="gh-matrixEmpty">There are no recorded {matrixMode === "roles" ? "job titles" : "locations"} for these audiences yet.</div> : (
              <div className="gh-matrixScroll" onScroll={() => setChartHover(null)}>
                <table className="gh-heatmap"><thead><tr><th scope="col">Market / audience</th>{matrixColumns.map(column => <th scope="col" key={column} title={column}>{column}</th>)}</tr></thead>
                  <tbody>{audienceRows.map(row => <tr className="gh-heatRow" key={row.key}><th scope="row" title={row.label}><span>{row.label}</span><small>{row.reached.toLocaleString()} contacted</small></th>
                    {matrixColumns.map(column => {
                      const cell = matrixCell(row, column);
                      const unknown = row.reached < 10 && matrixMode === "signals" && column !== "Contacted";
                      return <td key={column}>
                        <div className={`gh-heatCell${cell.value === 0 ? " is-zero" : ""}`} tabIndex={0} role="img"
                          style={{ backgroundColor: cell.value ? "#7856ff" : undefined,
                            color: cell.value ? "#ffffff" : undefined }}
                          aria-label={`${row.label}, ${column}: ${cell.value} recorded of ${row.reached} contacted`}
                          onMouseEnter={(event: { clientX: number; clientY: number }) => showChartHover(event, {
                            title: row.label, label: column, value: cell.value.toLocaleString(),
                            unit: matrixMode === "signals" ? "total" : "people",
                            color: column === "Replied" ? "#73d6cc" : column === "Interested" ? "#ff7866" : "#7856ff",
                            note: cell.showRate ? `${cell.rate}% of contacted` : undefined,
                          })}
                          onMouseMove={(event: { clientX: number; clientY: number }) => showChartHover(event, {
                            title: row.label, label: column, value: cell.value.toLocaleString(),
                            unit: matrixMode === "signals" ? "total" : "people",
                            color: column === "Replied" ? "#73d6cc" : column === "Interested" ? "#ff7866" : "#7856ff",
                            note: cell.showRate ? `${cell.rate}% of contacted` : undefined,
                          })}
                          onMouseLeave={() => setChartHover(null)}
                          onFocus={(event: { currentTarget: { getBoundingClientRect: () => { left: number; top: number; width: number; height: number; bottom: number } } }) => showFocusedChartHover(event, {
                            title: row.label, label: column, value: cell.value.toLocaleString(),
                            unit: matrixMode === "signals" ? "total" : "people",
                            color: column === "Replied" ? "#73d6cc" : column === "Interested" ? "#ff7866" : "#7856ff",
                            note: cell.showRate ? `${cell.rate}% of contacted` : undefined,
                          })}
                          onBlur={() => setChartHover(null)}>
                          <strong>{unknown ? cell.value.toLocaleString() : cell.showRate ? `${cell.rate}%` : cell.value.toLocaleString()}</strong>
                          {matrixMode !== "signals" && cell.value > 0 ? <small>{cell.value} people</small> : null}
                        </div>
                      </td>;
                    })}</tr>)}</tbody>
                </table>
              </div>
            )}
            <div className="gh-analysisFoot">{matrixMode === "signals" ? "Contacted is a count; reply and interest rates appear after at least 10 contacted people. No performance verdict is inferred." : `Columns come from real ${matrixMode === "roles" ? "job titles" : "locations"} on contacted leads, not hardcoded categories. Hover a cell for the count.`}</div>
          </section>
        </div>
        {chartHover ? <div className="gh-chartHover" role="tooltip" style={{
          left: chartHover.x,
          top: chartHover.y,
          transform: chartHover.placement === "above" ? "translateY(-100%)" : undefined,
        }}>
          <i className="gh-hoverStripe" style={{ backgroundColor: chartHover.color }} aria-hidden="true" />
          <strong className="gh-hoverTitle">{chartHover.title}</strong>
          <span className="gh-hoverLabel">{chartHover.label}</span>
          <div className="gh-hoverValueRow"><b>{chartHover.value}</b><span>{chartHover.unit}</span></div>
          {chartHover.note ? <span className="gh-hoverNote">{chartHover.note}</span> : null}
        </div> : null}

        <div className="gh-bottomGrid">
          <section className="gh-card gh-breakdownCard" aria-label="Markets explored">
            <div className="gh-breakdownHead"><h2>Markets explored</h2><Link href={localPath("/experiments")}>See all <ChevronRight size={14} aria-hidden="true" /></Link></div>
            <div className="gh-breakdownTabs" aria-label="Market breakdown">
              <button type="button" aria-pressed={marketBreakdownTab === "markets"} onClick={() => setMarketBreakdownTab("markets")}>Markets</button>
              <button type="button" aria-pressed={marketBreakdownTab === "channels"} onClick={() => setMarketBreakdownTab("channels")}>Channels</button>
            </div>
            <div className="gh-breakdownTable" role="table" aria-label={marketBreakdownTab === "markets" ? "Contacted people by market" : "Contacted people by channel"}>
              <div className="gh-breakdownRow gh-breakdownColumnHead" role="row"><span role="columnheader">{marketBreakdownTab === "markets" ? "Market / audience" : "Channel"}</span><span role="columnheader">Contacted</span></div>
              {(marketBreakdownTab === "markets" ? marketBreakdown.map(row => ({ name: row.name, value: row.reached })) : channelBreakdown.map(row => ({ name: row.name, value: row.reached }))).slice(0, 6).map((row, index) =>
                <div className="gh-breakdownRow" role="row" key={`${marketBreakdownTab}-${row.name}`}>
                  <span className="gh-breakdownName" role="cell"><i className="gh-breakdownSwatch" style={{ background: breakdownColors[index % breakdownColors.length] }}/><span title={row.name}>{row.name}</span></span>
                  <strong role="cell">{row.value.toLocaleString()}</strong>
                </div>
              )}
              {(marketBreakdownTab === "markets" ? marketBreakdown : channelBreakdown).length === 0 ? <p className="gh-breakdownEmpty">No recorded experiments match these filters.</p> : null}
            </div>
            <div className="gh-breakdownFoot">{marketBreakdownTab === "markets" ? `Showing ${Math.min(6, marketBreakdown.length)} of ${marketBreakdown.length} markets` : `Showing ${channelBreakdown.length} acquisition channels`} · Confirmed outreach only, not imported contacts.</div>
          </section>
          <section className="gh-card gh-breakdownCard" aria-label="What we've learned">
            <div className="gh-breakdownHead"><h2>What we've learned</h2></div>
            <div className="gh-breakdownTabs" aria-label="Learning breakdown">
              <button type="button" aria-pressed={learningBreakdownTab === "signals"} onClick={() => setLearningBreakdownTab("signals")}>Reply signals</button>
              <button type="button" aria-pressed={learningBreakdownTab === "activity"} onClick={() => setLearningBreakdownTab("activity")}>Test status</button>
            </div>
            <div className="gh-breakdownTable" role="table" aria-label="Acquisition learning signals">
              <div className="gh-breakdownRow gh-breakdownColumnHead" role="row"><span role="columnheader">{learningBreakdownTab === "signals" ? "Signal" : "Status"}</span><span role="columnheader">Count</span></div>
              {learningRows.map((row, index) =>
                <div className="gh-breakdownRow" role="row" key={`${learningBreakdownTab}-${row.name}`}>
                  <span className="gh-breakdownName" role="cell"><i className="gh-breakdownSwatch" style={{ background: breakdownColors[index % breakdownColors.length] }}/><span title={row.name}>{row.name}</span></span>
                  <strong role="cell">{row.value.toLocaleString()}</strong>
                </div>
              )}
            </div>
            <div className="gh-breakdownFoot">{learningBreakdownTab === "signals" ? "Only recorded replies and explicit interest count. Connection acceptances aren't buying signals." : "Current recorded status, not a verdict on market fit."}</div>
          </section>
        </div>
      </div>
    </div>
  );
}

const GTM_CSS = `
.gh-page { min-height:100%; background:#fff; color:#2a2a2f; font-family:inherit; }
.gh-page *, .gh-page *::before, .gh-page *::after { box-sizing:border-box; }
.gh-heading { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; padding:26px 32px 20px; }
.gh-heading h1 { margin:0; font-size:26px; font-weight:650; letter-spacing:-.4px; line-height:32px; }
.gh-heading p { margin:7px 0 0; font-size:14px; color:#8f8f91; line-height:20px; }
.gh-pageLink { display:inline-flex; align-items:center; gap:7px; padding:8px 10px; text-decoration:none; color:#4f44e0; font-size:13px; font-weight:500; white-space:nowrap; border-radius:6px; }
.gh-pageLink:hover { background:#f6f6f6; }
.gh-main { display:flex; flex-direction:column; gap:14px; padding:0 32px 35px; }
.gh-overview { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); overflow:hidden; border:1px solid #e9e9e9; border-radius:9px; }
.gh-overview>div { display:flex; flex-direction:column; gap:6px; min-width:0; padding:13px 18px; border-right:1px solid #e9e9e9; }
.gh-overview>div:last-child { border-right:0; }
.gh-overview span { font-size:12px; color:#626266; }
.gh-overview strong { font-size:25px; font-weight:650; font-variant-numeric:tabular-nums; line-height:1.2; }
.gh-card { min-width:0; border:1px solid #e9e9e9; border-radius:9px; background:#fff; overflow:hidden; }
.gh-cardHead { display:flex; justify-content:space-between; gap:12px; align-items:flex-start; padding:16px 18px 14px; }
.gh-cardHead h2 { margin:0; font-size:16px; line-height:21px; font-weight:600; }
.gh-cardHead p { margin:4px 0 0; color:#8f8f91; font-size:13px; line-height:18px; }
.gh-headActions { display:flex; align-items:center; gap:14px; flex-wrap:wrap; justify-content:flex-end; }
.gh-legend { display:flex; gap:15px; align-items:center; flex-wrap:wrap; margin-top:3px; }
.gh-scrollControls { display:flex; align-items:center; gap:4px; }
.gh-scrollControls button { display:flex; align-items:center; justify-content:center; width:28px; height:28px; border:0; border-radius:6px; background:#f6f6f6; color:#626266; cursor:pointer; padding:0; }
.gh-scrollControls button:hover { background:#ebebed; color:#2a2a2f; }
.gh-scrollControls button:focus-visible { outline:2px solid #7856ff; outline-offset:1px; }
.gh-legend span { display:inline-flex; align-items:center; gap:6px; color:#626266; font-size:12px; }
.gh-swatch { display:block; height:10px; width:10px; border-radius:3px; }
.gh-purple { background:#7856ff; }.gh-mint { background:#73d6cc; }.gh-saved { background:#e5e5e8; border:0; }
.gh-toolbar { display:flex; align-items:center; flex-wrap:wrap; gap:8px; min-height:54px; padding:9px 18px; border-top:1px solid #f2f2f2; border-bottom:1px solid #e9e9e9; }
.gh-search { display:flex; align-items:center; gap:7px; background:#f6f6f6; border-radius:6px; height:32px; min-width:180px; width:245px; padding:0 10px; color:#8f8f91; margin-right:auto; }
.gh-search input { border:0; outline:0; width:100%; min-width:0; font:inherit; font-size:13px; background:transparent; color:#2a2a2f; }
.gh-search input::placeholder { color:#8f8f91; }
.gh-search:focus-within { outline:2px solid #c9c2ff; }
.gh-select { display:inline-flex; align-items:center; position:relative; gap:6px; height:32px; border-radius:6px; background:#f6f6f6; padding:0 9px; color:#626266; font-size:12px; }
.gh-select select { max-width:130px; appearance:none; -webkit-appearance:none; background:transparent; outline:0; border:0; font:inherit; font-size:13px; color:#2a2a2f; cursor:pointer; }
.gh-select>svg:last-child { flex:none; pointer-events:none; }
.gh-chart { padding:9px 18px 10px; }
/* Scroll only the date axis and bars horizontally. Preserve the vertical page flow, hide scrollbar chrome. */
.gh-chartScroll { overflow-x:auto; overflow-y:hidden; scrollbar-width:none; -ms-overflow-style:none; overscroll-behavior-x:contain; }
.gh-chartScroll::-webkit-scrollbar { display:none; width:0; height:0; }
.gh-chartScroll:focus-visible { outline:2px solid #bfb4ff; outline-offset:-2px; border-radius:4px; }
.gh-chartRows { position:relative; }
.gh-timeCaption { display:grid; grid-template-columns:230px minmax(0,1fr); padding:3px 14px 12px 2px; color:#9a9aa0; font-size:10px; font-weight:600; letter-spacing:.06em; }
.gh-timeCaption span:first-child { position:sticky; left:0; z-index:4; background:#fff; }
.gh-axisRow { display:grid; grid-template-columns:230px minmax(0,1fr); align-items:end; min-height:42px; padding:0 14px 0 2px; border-top:1px solid #f1f1f1; }
.gh-axisSpacer { position:sticky; left:0; z-index:4; background:#fff; align-self:stretch; }
.gh-axisTrack { position:relative; height:38px; }
.gh-axisTrack span { position:absolute; bottom:12px; color:#8f8f91; font-size:11px; white-space:nowrap; }
.gh-timelineRow { display:grid; grid-template-columns:230px minmax(0,1fr); gap:0; align-items:center; min-height:70px; padding:0 14px 0 2px; border-top:1px solid #f7f7f7; }.gh-timelineRow.is-active { background:#faf9ff; }.gh-timelineRow:hover { background:#fafafa; }
.gh-marketName { display:flex; align-items:flex-start; flex-direction:column; justify-content:center; text-align:left; gap:4px; width:100%; height:100%; align-self:stretch; position:sticky; left:0; z-index:4; padding:0 20px 0 0; min-width:0; background:#fff; border:0; cursor:pointer; font:inherit; }
.gh-timelineRow.is-active .gh-marketName { background:#faf9ff; }
.gh-timelineRow:hover .gh-marketName { background:#fafafa; }
.gh-marketName strong { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:100%; font-size:14px; font-weight:600; color:#2a2a2f; }
.gh-marketName:hover strong, .gh-marketName[aria-pressed='true'] strong { color:#4f44e0; }
.gh-marketName span { color:#8f8f91; font-size:12px; }
.gh-track { position:relative; height:69px; min-width:0; }
.gh-gridLine { position:absolute; z-index:0; top:0; bottom:0; border-left:1px dashed #eeeeef; }
.gh-bar { position:absolute; z-index:1; top:50%; transform:translateY(-50%); height:32px; min-width:56px; max-width:calc(100% - 4px); padding:0 12px; border:0; outline:0; border-radius:6px; display:flex; align-items:center; justify-content:flex-start; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; cursor:pointer; font:inherit; font-size:12px; font-weight:600; transition:filter .12s, transform .12s; }.gh-bar:hover { filter:brightness(.96); }.gh-bar:focus-visible { outline:2px solid #28282e; outline-offset:3px; }
.gh-bar.is-linkedin { color:#fff; background:#7856ff; }
.gh-bar.is-email { color:#20554e; background:#73d6cc; }
.gh-bar.is-saved { color:#57575c; background:#e5e5e8; border:0; outline:none; box-shadow:none; }
.gh-bar.is-selected { filter:brightness(.94); }
.gh-undated { position:absolute; left:0; top:32px; color:#8f8f91; font-size:12px; }
.gh-chartEmpty { display:flex; align-items:center; flex-direction:column; gap:10px; justify-content:center; min-height:270px; color:#8f8f91; text-align:center; font-size:14px; }
.gh-chartEmpty strong { color:#2a2a2f; font-size:16px; }
.gh-chartEmpty span { max-width:380px; font-size:13px; }
.gh-chartFoot { border-top:1px solid #f2f2f2; padding:11px 20px; color:#8f8f91; font-size:12px; line-height:18px; }
.gh-notice { padding:12px; border:1px solid #e9e9e9; border-radius:6px; color:#a64033; font-size:13px; }
.gh-detail { padding:20px; }
.gh-detailHeader { display:flex; align-items:flex-start; justify-content:space-between; gap:20px; }
.gh-detailHeader h2 { margin:5px 0 0; font-size:18px; font-weight:600; }
.gh-eyebrow { color:#8f8f91; font-size:12px; }
.gh-close { border:0; background:#f6f6f6; border-radius:6px; padding:7px 11px; cursor:pointer; color:#2a2a2f; font:inherit; font-size:13px; }
.gh-detailGrid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); border:1px solid #e9e9e9; border-radius:8px; margin:16px 0 12px; }
.gh-detailGrid>div { padding:14px; display:flex; flex-direction:column; gap:6px; border-right:1px solid #e9e9e9; }
.gh-detailGrid>div:last-child { border:0; }
.gh-detailGrid span { color:#8f8f91; font-size:12px; }
.gh-detailGrid strong { color:#2a2a2f; font-size:14px; font-weight:600; }
.gh-detailBody { margin:9px 0; font-size:13px; line-height:19px; color:#626266; }
.gh-detailBody b { color:#2a2a2f; font-weight:600; }
.gh-detailLink { display:inline-flex; align-items:center; gap:6px; color:#4f44e0; margin-top:12px; text-decoration:none; font-size:13px; font-weight:600; }
/* Match the existing Dashboard's Mixpanel breakdown tables: compact tabs, row dividers and swatches. */
.gh-bottomGrid { display:grid; grid-template-columns:1fr 1fr; gap:14px; align-items:stretch; }
.gh-breakdownCard { display:flex; flex-direction:column; min-height:260px; }
.gh-breakdownHead { padding:16px 18px 0; display:flex; align-items:center; justify-content:space-between; gap:10px; }
.gh-breakdownHead h2 { margin:0; font-size:16px; line-height:22px; font-weight:600; }
.gh-breakdownHead a { display:inline-flex; gap:2px; align-items:center; white-space:nowrap; text-decoration:none; font-size:13px; color:#4f44e0; }
.gh-breakdownHead a:hover { text-decoration:underline; }
.gh-breakdownTabs { display:flex; align-items:center; gap:20px; margin-top:10px; padding:0 18px; border-bottom:1px solid #e9e9e9; }
.gh-breakdownTabs button { appearance:none; position:relative; border:0; background:transparent; padding:0 0 10px; font:inherit; font-size:13px; font-weight:500; color:#8f8f91; cursor:pointer; }
.gh-breakdownTabs button:hover { color:#2a2a2f; }
.gh-breakdownTabs button[aria-pressed='true'] { color:#4f44e0; }
.gh-breakdownTabs button[aria-pressed='true']::after { content:''; position:absolute; height:2px; background:#4f44e0; left:0; right:0; bottom:-1px; border-radius:2px; }
.gh-breakdownTabs button:focus-visible { outline:2px solid #7856ff; outline-offset:2px; border-radius:2px; }
.gh-breakdownTable { width:100%; }
.gh-breakdownRow { display:grid; grid-template-columns:minmax(0,1fr) 90px; align-items:center; min-height:39px; padding:0 18px; gap:10px; border-bottom:1px solid #f0f0f0; font-size:13px; }
.gh-breakdownRow>strong { text-align:right; font-weight:500; font-variant-numeric:tabular-nums; }
.gh-breakdownColumnHead { min-height:33px; font-size:12px; color:#626266; }
.gh-breakdownColumnHead span:last-child { text-align:right; }
.gh-breakdownName { display:flex; gap:10px; align-items:center; min-width:0; }
.gh-breakdownName span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.gh-breakdownSwatch { display:inline-block; flex:0 0 10px; width:10px; height:10px; border-radius:3px; }
.gh-breakdownEmpty { margin:0; padding:24px 18px; color:#8f8f91; font-size:13px; }
.gh-breakdownFoot { margin-top:auto; padding:10px 18px; color:#8f8f91; font-size:11.5px; line-height:17px; }

/* Mixpanel-style audience charts: read-only and driven by matched contacted leads. */
.gh-visualGrid { display:grid; grid-template-columns:1fr 1.08fr; gap:14px; align-items:stretch; }
.gh-analysisHead { border-bottom:1px solid #ededee; padding:15px 18px 13px; }
.gh-funnelArea { padding:14px 18px 12px; display:flex; flex-direction:column; gap:2px; }
.gh-funnelRow { display:grid; grid-template-columns:minmax(0,1.2fr) minmax(130px,.92fr); gap:12px; align-items:center; min-height:66px; border-radius:5px; cursor:default; outline:0; transition:background .12s; }
.gh-funnelRow:hover, .gh-funnelRow:focus-visible { background:#f7f7f8; }
.gh-funnelRow:focus-visible { box-shadow:inset 0 0 0 2px #7856ff; }
.gh-funnelRow:hover .gh-funnelShape, .gh-funnelRow:focus-visible .gh-funnelShape { filter:brightness(.97); }
.gh-funnelShape { height:62px; display:flex; align-items:center; justify-content:center; margin:auto; width:100%; clip-path:polygon(0 0,100% 0,94% 100%,6% 100%); color:#fff; border:0; transition:opacity .15s; }
.gh-funnelShape strong { font-size:23px; font-weight:650; font-variant-numeric:tabular-nums; }
.gh-funnelShape.is-contacted { background:#7856ff; }
.gh-funnelShape.is-replied { width:89%; background:#73d6cc; color:#1a4a43; }
.gh-funnelShape.is-interested { width:78%; background:#ff7866; color:#fff; }
.gh-funnelShape.is-empty { background:#ededf0; color:#8f8f91; }
.gh-funnelAnnotation>div { display:flex; gap:8px; justify-content:space-between; align-items:center; }
.gh-funnelAnnotation strong { font-size:13px; font-weight:600; }
.gh-funnelAnnotation span { border-radius:4px; padding:3px 5px; background:#f3f3f3; color:#707074; font-size:11px; }
.gh-funnelAnnotation p { margin:3px 0 0; font-size:12px; line-height:16px; color:#98989b; }
.gh-analysisFoot { margin-top:auto; border-top:1px solid #ededee; padding:10px 18px; font-size:11.5px; line-height:17px; color:#85858b; }
.gh-journeyCard, .gh-matrixCard { display:flex; flex-direction:column; min-height:0; }
.gh-matrixToolbar { padding:10px 15px; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; }
.gh-matrixToolbar>span { font-size:11px; color:#9a9a9a; }
.gh-matrixTabs { display:flex; align-items:center; gap:3px; background:#f6f6f6; padding:3px; border-radius:7px; }
.gh-matrixTabs button { padding:6px 10px; font:inherit; font-size:12px; color:#64646a; border:0; border-radius:5px; background:transparent; cursor:pointer; }
.gh-matrixTabs button[aria-pressed='true'] { background:#fff; color:#2a2a2f; box-shadow:0 1px 3px #00000012; font-weight:600; }
.gh-matrixTabs button:focus-visible { outline:2px solid #7856ff; }
.gh-matrixScroll { max-height:280px; overflow:auto; padding:0 15px 10px; flex:1; }
.gh-heatmap { width:100%; border-collapse:separate; border-spacing:2px; table-layout:fixed; }
.gh-heatmap thead th { position:sticky; top:0; background:#fff; color:#76767c; font-size:11px; font-weight:600; padding:8px 5px; text-align:center; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gh-heatmap thead th:first-child { width:35%; text-align:left; }
.gh-heatmap tbody th { padding:6px 7px 6px 2px; font-weight:500; text-align:left; vertical-align:middle; border-top:1px solid #f4f4f4; transition:background .12s; }
.gh-heatRow:hover th, .gh-heatRow:focus-within th { background:#f7f7f8; }
.gh-heatmap tbody th span { display:block; color:#34343a; font-size:12px; line-height:16px; overflow:hidden; text-overflow:ellipsis; }
.gh-heatmap tbody th small { display:block; color:#9a9aa1; font-size:11px; font-weight:400; padding-top:4px; }
.gh-heatmap td { height:49px; padding:0; }
.gh-heatCell { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:2px; height:100%; min-height:47px; border:0; border-radius:2px; color:#fff; background:#7856ff; cursor:default; outline:0; transition:filter .12s; }
.gh-heatRow:hover .gh-heatCell { filter:brightness(.985); }
.gh-heatCell:hover, .gh-heatCell:focus-visible { filter:brightness(.92) !important; }
.gh-heatCell:focus-visible { outline:2px solid #7856ff; outline-offset:-2px; }
.gh-heatCell strong { font-size:13px; font-weight:650; font-variant-numeric:tabular-nums; }
.gh-heatCell small { font-size:10px; opacity:.86; }
.gh-heatCell.is-zero { background:#f6f6f6; color:#9b9ba1; }
.gh-matrixEmpty { flex:1; min-height:170px; display:flex; align-items:center; justify-content:center; padding:24px; color:#98989c; font-size:13px; text-align:center; }
/* Matches the white hover card on Dashboard > Your outreach. */
.gh-chartHover { position:fixed; z-index:4000; box-sizing:border-box; width:max-content; min-width:152px; max-width:min(250px, calc(100vw - 16px)); pointer-events:none; background:#fff; color:#24242a; border:1px solid #e4e4e7; border-radius:8px; padding:9px 12px 9px 22px; box-shadow:0 3px 11px #00000020; display:flex; flex-direction:column; align-items:flex-start; gap:4px; font-size:12px; line-height:16px; }
.gh-hoverStripe { position:absolute; left:10px; top:9px; bottom:9px; width:3px; border-radius:3px; }
.gh-hoverTitle { display:block; max-width:100%; font-size:12px; font-weight:500; line-height:16px; overflow-wrap:anywhere; }
.gh-hoverLabel { display:block; color:#74747b; font-size:11.5px; line-height:16px; overflow-wrap:anywhere; }
.gh-hoverValueRow { display:flex; align-items:center; gap:5px; line-height:16px; font-size:11.5px; }
.gh-hoverValueRow b { border-radius:3px; background:#f5f5f6; padding:1px 4px; font-size:11.5px; font-weight:600; color:#28282e; font-variant-numeric:tabular-nums; }
.gh-hoverValueRow span, .gh-hoverNote { color:#77777d; }
.gh-hoverNote { font-size:11px; line-height:14px; }

@media(max-width:1050px) { .gh-visualGrid { grid-template-columns:1fr; } }
@media(max-width:860px) { .gh-heading { padding:22px 16px 15px; }.gh-main { padding:0 16px 30px; }.gh-overview { grid-template-columns:repeat(2,1fr); }.gh-overview>div:nth-child(2) { border-right:0; }.gh-overview>div:nth-child(-n+2) { border-bottom:1px solid #e9e9e9; }.gh-bottomGrid { grid-template-columns:1fr; }.gh-legend { gap:8px; }.gh-search { width:100%; }.gh-toolbar { gap:8px; } }
@media(max-width:550px) { .gh-pageLink { display:none; }.gh-detailGrid { grid-template-columns:repeat(2,1fr); }.gh-detailGrid>div:nth-child(2) { border-right:0; }.gh-detailGrid>div:nth-child(-n+2) { border-bottom:1px solid #e9e9e9; }.gh-cardHead { flex-direction:column; }.gh-heading h1 { font-size:23px; } }
`;
