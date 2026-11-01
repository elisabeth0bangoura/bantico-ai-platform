"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, FileSpreadsheet, FolderOpen, Pencil, Search, Upload } from "lucide-react";
import { collection, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import { ImportModal } from "./ImportModal";

type Rec = Record<string, unknown>;
type WorkspaceLead = Rec;
type WorkspaceAgent = Rec;
type ListKind = "import" | "discovery" | "unassigned";
type ListIdentity = { id: string; name: string; kind: ListKind; importId?: string; experimentId?: string; importListName?: string };
type ContactListSummary = ListIdentity & { count: number; reached: number; replies: number; lastAt: number };
const asText = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const text = asText;
const list = (value: unknown) => Array.isArray(value) ? value.map(text).filter(Boolean) : [];
const stableHash = (value: string) => {
  let n = 2166136261;
  for (let i = 0; i < value.length; i++) n = Math.imul(n ^ value.charCodeAt(i), 16777619);
  return (n >>> 0).toString(36);
};
function millis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value < 10_000_000_000 ? value * 1000 : value;
  if (typeof value === "string") { const ms = Date.parse(value); return Number.isFinite(ms) ? ms : 0; }
  if (typeof value === "object") {
    const v = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof v.toMillis === "function") return v.toMillis();
    if (typeof v.seconds === "number") return v.seconds * 1000;
    if (typeof v._seconds === "number") return v._seconds * 1000;
  }
  return 0;
}

/**
 * Imports are isolated by importId. Discovered people use their experiment ID.
 * Legacy LinkedIn leads without an experiment ID can be grouped with the only
 * LinkedIn experiment in the workspace, but keep their real attribution unset.
 * When several experiments exist, never guess which one owns an unmatched lead.
 */
function listOfLead(lead: WorkspaceLead, experiments: Map<string, WorkspaceAgent>): ListIdentity {
  const importId = asText(lead.importId);
  const importListName = asText(lead.importListName);
  if (asText(lead.source).toLowerCase() === "import" || importId || importListName) {
    const fallbackName = importListName || "Imported contacts";
    return {
      id: importId ? `import_${importId}` : `import_legacy_${stableHash(fallbackName.toLowerCase())}`,
      name: fallbackName,
      kind: "import",
      ...(importId ? { importId } : { importListName: fallbackName }),
    };
  }

  const directIds = [lead.agentId, lead.icpAgentId, lead.sourceAgentId, lead.foundByAgentId, lead.prospectingAgentId].map(asText);
  let experimentId = directIds.find((id) => experiments.has(id));
  if (!experimentId) {
    const marketId = asText(lead.marketId);
    if (marketId) {
      const matching = [...experiments.entries()].filter(([, a]) => asText(a.marketId) === marketId);
      if (matching.length === 1) experimentId = matching[0][0];
    }
  }
  if (!experimentId) {
    // This legacy fallback is ONLY safe when there's one active LinkedIn
    // experiment. It organizes contacts; it doesn't fabricate A/B test data.
    const linkedIn = Boolean(
      /linkedin/i.test(asText(lead.platform || lead.source || lead.channel)) ||
      asText(lead.linkedinProfileUrl || lead.publicIdentifier || lead.linkedinProviderId || lead.linkedinId) ||
      lead.linkedinInviteSentAt || lead.manualConnectionRequestSentAt || lead.linkedinFirstMessageSentAt
    );
    if (linkedIn) {
      const candidates = [...experiments.entries()].filter(([, agent]) => {
        const sources = Array.isArray(agent.sources) ? agent.sources.map(asText).map((s) => s.toLowerCase()) : [];
        return !sources.length || sources.includes("linkedin");
      });
      if (candidates.length === 1) experimentId = candidates[0][0];
    }
  }
  if (experimentId) {
    const experiment = experiments.get(experimentId)!;
    return {
      id: `experiment_${experimentId}`,
      name: asText(experiment.name) || asText(experiment.marketName) || "LinkedIn prospects",
      kind: "discovery",
      experimentId,
    };
  }
  // An independent unassigned list is used only if assigning a specific
  // experiment would invent an association, never as an automatic 'test'.
  return { id: "unassigned", name: "Unassigned contacts", kind: "unassigned" };
}

/**
 * "Who you can reach": every person in the workspace, counted once (same
 * LinkedIn profile or email = same person), grouped by role from their title.
 */
type SourceKey = "network" | "linkedin" | "import" | "crm";
const SOURCE_LABEL: Record<SourceKey, string> = { network: "Your network", linkedin: "LinkedIn search", import: "Imported", crm: "CRM" };
const SOURCE_SHORT: Record<SourceKey, string> = { network: "your network", linkedin: "LinkedIn search", import: "imported", crm: "CRM" };
type RoleTest = { id: string; reached: number; replied: number; last: number };
type RoleGroup = { key: string; label: string; count: number; reached: number; replies: number; sources: Record<SourceKey, number>; titles: Map<string, number>; tests: Map<string, RoleTest> };
type Outcome = "stopped" | "kept" | "default";
const OUTCOME: Record<Outcome, string> = { stopped: "Stopped", kept: "Kept", default: "Default" };
const fmtDay = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const isRunning = (a: Rec) => {
  const p = (a.prospecting && typeof a.prospecting === "object" ? a.prospecting : {}) as Rec;
  const raw = (text(p.status) || text(a.status)).toLowerCase();
  return a.archived !== true && (a.active === true || /running|active|live|searching/.test(raw)) && !/paused|stopped|completed|archived/.test(raw);
};
const ROLES: { key: string; label: string; test: RegExp }[] = [
  { key: "investors", label: "Investors", test: /\b(investor|venture|vc|angel|limited partner|general partner)\b/i },
  { key: "founders", label: "Founders & CEOs", test: /\b(founder|co-?founder|ceo|chief executive)\b/i },
  { key: "owners", label: "Owners", test: /\b(owner|proprietor|inhaber(in)?)\b/i },
  { key: "execs", label: "Executives", test: /\b(chief|cto|cfo|coo|cmo|cro|president|vp|vice president|svp|evp|director|head of|managing director|geschäftsführer(in)?|partner)\b/i },
  { key: "sales", label: "Sales", test: /\b(sales|business development|bdr|sdr|account executive|account manager|revenue|vertrieb)\b/i },
  { key: "marketing", label: "Marketing", test: /\b(marketing|growth|brand|content|seo|demand gen|communications)\b/i },
  { key: "ops", label: "Operations", test: /\b(operations|ops|supply chain|logistics|procurement)\b/i },
  { key: "product", label: "Product & engineering", test: /\b(product|engineer|engineering|developer|software|designer|architect)\b/i },
  { key: "people", label: "HR & recruiting", test: /\b(recruit(er|ing)?|talent|hr|human resources|people)\b/i },
  { key: "consult", label: "Consultants & freelancers", test: /\b(consultant|advisor|freelance(r)?|coach)\b/i },
];
const titleOf = (lead: WorkspaceLead) => text(lead.jobTitle) || text(lead.title) || text(lead.position) || text(lead.headline);
function roleOf(lead: WorkspaceLead) {
  const t = titleOf(lead);
  return ROLES.find((r) => r.test.test(t)) || { key: "other", label: "Other roles", test: /$^/ };
}
function sourceOf(lead: WorkspaceLead, kind: ListKind): SourceKey {
  const s = text(lead.source).toLowerCase();
  if (lead.isConnection === true || s === "linkedin_connection" || s === "linkedin_network" || Number(lead.connectionDegree) === 1) return "network";
  if (/hubspot|salesforce|pipedrive|crm/.test(s) || text(lead.crmId) || text(lead.hubspotId)) return "crm";
  if (kind === "import") return "import";
  return "linkedin";
}
function personKey(lead: WorkspaceLead) {
  const url = text(lead.linkedinProfileUrl).toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/[/?#].*$|\/$/, "");
  const handle = text(lead.publicIdentifier).toLowerCase();
  const fromUrl = url.startsWith("linkedin.com/in/") ? url.slice("linkedin.com/in/".length) : "";
  const li = text(lead.linkedinProfileUrl).toLowerCase().match(/linkedin\.com\/in\/([^/?#]+)/)?.[1] || fromUrl || handle;
  if (li) return `li:${decodeURIComponent(li)}`;
  const email = text(lead.email).toLowerCase();
  if (email) return `em:${email}`;
  return `id:${String(lead.id)}`;
}

export default function PeoplePage() {
  const { organisationId, workspaceId, loading, user } = useWorkspace() as {
    organisationId?: string; workspaceId?: string; loading?: boolean; user?: { uid?: string } | null;
  };
  const pathname = usePathname() || "";
  const linkTo = (path: string) => pathname.startsWith("/admin") ? `/admin${path}` : path;
  const [agents, setAgents] = useState<Rec[] | null>(null);
  const [leads, setLeads] = useState<Rec[] | null>(null);
  const [listNames, setListNames] = useState<Record<string,string>>({});
  const [decisions, setDecisions] = useState<Record<string, Outcome>>({});
  const [importOpen, setImportOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState("");

  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    setAgents(null); setLeads(null); setListNames({});
    const offAgents = onSnapshot(collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Agents"),
      (snap) => setAgents(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Rec) }))), () => setAgents([]));
    const offLeads = onSnapshot(collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads"),
      (snap) => setLeads(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Rec) }))), () => setLeads([]));
    const offListNames = onSnapshot(collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "PeopleLists"),
      (snap) => setListNames(Object.fromEntries(snap.docs.map((d) => [d.id, text(d.data().name)]))),
      () => setListNames({}));
    // Decisions written on GTM History (Stopped / Kept / Default).
    const offDecisions = onSnapshot(collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "GtmDecisions"),
      (snap) => setDecisions(Object.fromEntries(snap.docs.flatMap((d) => {
        const o = text(d.data().outcome) as Outcome;
        return OUTCOME[o] ? [[d.id, o] as const] : [];
      }))), () => setDecisions({}));
    return () => { offAgents(); offLeads(); offListNames(); offDecisions(); };
  }, [organisationId, workspaceId]);

  const groups = useMemo<ContactListSummary[]>(() => {
    const active = (agents || []).filter((a) => a.deleted !== true && a.archived !== true && text(a.type).toLowerCase() === "icp");
    const byId = new Map<string,WorkspaceAgent>(active.map((a) => [String(a.id), a]));
    const map = new Map<string,ContactListSummary>();
    for (const lead of (leads || [])) {
      if (lead.excluded === true || lead.excludedFromOutreach === true) continue;
      const group = listOfLead(lead, byId);
      const current = map.get(group.id) || { ...group, count: 0, reached: 0, replies: 0, lastAt: 0 };
      current.count++;
      const status = text(lead.outreachStatus || lead.status).toLowerCase();
      const sent = Math.max(...[
        lead.linkedinInviteSentAt, lead.manualConnectionRequestSentAt,
        lead.linkedinFirstMessageSentAt, lead.postAcceptanceMessageSentAt,
        lead.emailSentAt, lead.firstEmailSentAt, lead.outreachSentAt,
      ].map(millis));
      if (sent > 0) current.reached++;
      if (/repl|interested|meeting|booked/.test(status) || millis(lead.lastReplyAt) || millis(lead.repliedAt) || millis(lead.lastIncomingMessageAt)) current.replies++;
      current.lastAt = Math.max(current.lastAt, sent, millis(lead.createdAt), millis(lead.importedAt));
      map.set(group.id, current);
    }
    return [...map.values()].map((g) => ({ ...g, name: listNames[g.id] || g.name }))
      .sort((a,b) => (a.kind === "unassigned" ? 1 : 0) - (b.kind === "unassigned" ? 1 : 0) || b.lastAt - a.lastAt);
  }, [agents, leads, listNames]);
  // One entry per person, merged across lists and sources.
  const reach = useMemo(() => {
    const active = (agents || []).filter((a) => a.deleted !== true && a.archived !== true && text(a.type).toLowerCase() === "icp");
    const byId = new Map<string, WorkspaceAgent>(active.map((a) => [String(a.id), a]));
    const allTests = new Map<string, WorkspaceAgent>((agents || []).filter((a) => a.deleted !== true).map((a) => [String(a.id), a]));
    type Person = { lead: WorkspaceLead; sources: Set<SourceKey>; reached: boolean; replied: boolean; tests: Map<string, { sent: number; replied: boolean }> };
    const people = new Map<string, Person>();
    for (const lead of (leads || [])) {
      if (lead.excluded === true || lead.excludedFromOutreach === true) continue;
      const key = personKey(lead);
      const p: Person = people.get(key) || { lead, sources: new Set<SourceKey>(), reached: false, replied: false, tests: new Map() };
      if (!titleOf(p.lead) && titleOf(lead)) p.lead = lead;
      const listed = listOfLead(lead, byId);
      p.sources.add(sourceOf(lead, listed.kind));
      const sent = Math.max(...[lead.linkedinInviteSentAt, lead.manualConnectionRequestSentAt, lead.linkedinFirstMessageSentAt,
        lead.postAcceptanceMessageSentAt, lead.emailSentAt, lead.firstEmailSentAt, lead.outreachSentAt].map(millis));
      if (sent > 0) p.reached = true;
      const status = text(lead.outreachStatus || lead.status).toLowerCase();
      const replied = Boolean(/repl|interested|meeting|booked/.test(status) || millis(lead.lastReplyAt) || millis(lead.repliedAt) || millis(lead.lastIncomingMessageAt));
      if (replied) p.replied = true;
      // Which test reached this person: its own test ID first, then its list's test.
      const testId = [lead.agentId, lead.icpAgentId, lead.sourceAgentId, lead.foundByAgentId, lead.prospectingAgentId, lead.outreachAgentId]
        .map(asText).find((id) => allTests.has(id)) || listed.experimentId;
      if (testId && sent > 0) {
        const t = p.tests.get(testId) || { sent: 0, replied: false };
        p.tests.set(testId, { sent: Math.max(t.sent, sent), replied: t.replied || replied });
      }
      people.set(key, p);
    }
    const byRole = new Map<string, RoleGroup>();
    const totals: Record<SourceKey, number> = { network: 0, linkedin: 0, import: 0, crm: 0 };
    for (const p of people.values()) {
      const role = roleOf(p.lead);
      const g = byRole.get(role.key) || { key: role.key, label: role.label, count: 0, reached: 0, replies: 0, sources: { network: 0, linkedin: 0, import: 0, crm: 0 }, titles: new Map<string, number>(), tests: new Map<string, RoleTest>() };
      g.count++;
      if (p.reached) g.reached++;
      if (p.replied) g.replies++;
      p.tests.forEach((v, id) => {
        const t = g.tests.get(id) || { id, reached: 0, replied: 0, last: 0 };
        t.reached++; if (v.replied) t.replied++; t.last = Math.max(t.last, v.sent);
        g.tests.set(id, t);
      });
      p.sources.forEach((s) => { g.sources[s]++; totals[s]++; });
      const t = titleOf(p.lead).split(/[|,@·]| at /)[0].trim();
      if (t && t.length <= 40) g.titles.set(t, (g.titles.get(t) || 0) + 1);
      byRole.set(role.key, g);
    }
    const roles = [...byRole.values()]
      .filter((g) => g.count >= 3)
      .sort((a, b) => (a.key === "other" ? 1 : 0) - (b.key === "other" ? 1 : 0) || b.count - a.count)
      .slice(0, 8);
    const sourceCount = (Object.keys(totals) as SourceKey[]).filter((s) => totals[s] > 0).length;
    // Latest test per role, like the latest deployment on a Vercel project.
    const history = new Map(roles.map((g) => {
      const tests = [...g.tests.values()].filter((t) => t.reached >= 3).sort((a, b) => b.last - a.last);
      const latest = tests[0];
      const agent = latest ? allTests.get(latest.id) : undefined;
      return [g.key, latest && agent ? {
        ...latest,
        name: text(agent.name) || text(agent.marketName) || text(agent.prospectListName) || "Untitled test",
        running: isRunning(agent),
        href: text(agent.type).toLowerCase() === "outreach" ? linkTo(`/agents/${encodeURIComponent(latest.id)}`) : linkTo(`/reports/${encodeURIComponent(latest.id)}`),
        earlier: tests.length - 1,
      } : null] as const;
    }));
    return { total: people.size, roles, totals, sourceCount, history };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents, leads, pathname]);
  const testHref = (g: RoleGroup) => {
    const roles = [...g.titles.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t);
    const params = new URLSearchParams({ start: "find-customers", market: g.label, roles: (roles.length ? roles : [g.label]).join(", ") });
    return `${linkTo("/agents")}?${params.toString()}`;
  };

  const visible = groups.filter((g) => g.name.toLowerCase().includes(search.trim().toLowerCase()));
  const isLoading = loading || agents === null || leads === null;

  const openRename = (group: ContactListSummary) => {
    setRename({ id: group.id, name: group.name }); setRenameValue(group.name); setRenameError("");
  };
  const saveRename = async () => {
    if (!rename || !organisationId || !workspaceId || renameBusy) return;
    const name = renameValue.trim();
    if (!name) { setRenameError("Enter a list name."); return; }
    setRenameBusy(true); setRenameError("");
    try {
      await setDoc(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "PeopleLists", rename.id),
        { name, updatedAt: serverTimestamp() }, { merge: true });
      setRename(null);
    } catch (e) {
      console.error("[People] Rename failed", e); setRenameError("Could not save the name. Please try again.");
    } finally { setRenameBusy(false); }
  };

  return (
    <div className="ex-page">
      <style>{EX_CSS + PP_CSS + LISTS_CSS}</style>
      <div className="ex-header">
        <h1 className="ex-title">People <span className="pp-total">{isLoading ? "" : reach.total.toLocaleString("en-US")}</span></h1>
        <div className="pp-actions">
          <button type="button" className="ex-newBtn" onClick={() => setImportOpen(true)}><Upload size={15} strokeWidth={2} /> Import people</button>
        </div>
      </div>
      <main className="ex-main">
        <section className="pl-section" aria-labelledby="pl-title">
          <h2 className="pr-title" id="pl-title">Lists</h2>
          <div className="pl-toolbar">
            <span className="ex-count">{isLoading ? "Loading…" : `${visible.length.toLocaleString("en-US")} ${visible.length === 1 ? "list" : "lists"}`}</span>
            <label className="ex-search">
              <Search size={14} strokeWidth={2} aria-hidden="true" />
              <input aria-label="Search lists" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search lists…" />
            </label>
          </div>
          {isLoading ? <p className="pl-empty">Loading your contact lists…</p>
            : visible.length ? (
              <div className="pl-grid">
                {visible.map((g) => (
                  <div className="pl-card" key={g.id}>
                    <Link className="pl-cardLink" href={linkTo(`/people/lists/${encodeURIComponent(g.id)}`)}>
                      <span className="pl-cardTop">
                        {g.kind === "import" ? <FileSpreadsheet size={15} strokeWidth={2} aria-hidden="true" /> : <FolderOpen size={15} strokeWidth={2} aria-hidden="true" />}
                        {g.kind === "import" ? "Imported list" : g.kind === "discovery" ? "LinkedIn discovery" : "Needs assignment"}
                      </span>
                      <span className="pl-cardName" title={g.name}>{g.name}</span>
                      <span className="pl-cardStats"><strong>{g.count.toLocaleString("en-US")}</strong> contacts</span>
                      <span className="pl-cardMeta">{g.reached.toLocaleString("en-US")} reached · {g.replies.toLocaleString("en-US")} replied</span>
                    </Link>
                    <button
                      type="button"
                      className="pl-renameButton"
                      title="Rename list"
                      aria-label={`Rename ${g.name}`}
                      onClick={() => openRename(g)}
                    >
                      <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            ) : <p className="pl-empty">{groups.length ? "No lists match your search." : "No lists yet. Import a CSV or Excel file, or start prospect discovery to create your first list."}</p>}
        </section>

        <section className="pr-section" aria-labelledby="pr-title">
          <div className="pr-head">
            <h2 className="pr-title" id="pr-title">Who you can reach</h2>
            <p className="pr-sub">
              {isLoading ? "Loading…" : reach.total
                ? `${reach.total.toLocaleString("en-US")} people across ${reach.sourceCount} ${reach.sourceCount === 1 ? "source" : "sources"}, grouped by role. Each person is counted once.`
                : "Import a list or start discovery to see who you can reach."}
            </p>
            {!isLoading && reach.total ? (
              <div className="pr-sources">
                {(Object.keys(SOURCE_LABEL) as SourceKey[]).map((s) => (
                  <span key={s} className={`pr-src${reach.totals[s] ? "" : " is-empty"}`}>
                    {SOURCE_LABEL[s]} <b>{reach.totals[s] ? reach.totals[s].toLocaleString("en-US") : s === "network" || s === "crm" ? "Not connected" : "0"}</b>
                  </span>
                ))}
              </div>
            ) : null}
          </div>
          {!isLoading && reach.roles.length ? (
            <ul className="pr-list" aria-label="People by role">
              {reach.roles.map((g) => {
                const h = reach.history.get(g.key);
                const outcome = h && !h.running ? decisions[h.id] : undefined;
                const state = !h ? "never" : h.running ? "live" : outcome || "stopped";
                const label = !h ? "Never tested" : h.running ? "Running" : outcome ? OUTCOME[outcome] : "Stopped";
                const mix = (Object.keys(SOURCE_LABEL) as SourceKey[]).filter((src) => g.sources[src] > 0)
                  .map((src) => `${g.sources[src].toLocaleString("en-US")} ${SOURCE_SHORT[src]}`).join(" · ");
                return (
                  <li className="pr-row" key={g.key} role="link" tabIndex={0}
                    title={h ? `Open ${h.name}` : `Test ${g.label}`}
                    onClick={() => window.location.assign(h ? h.href : testHref(g))}
                    onKeyDown={(e) => { if (e.key === "Enter") window.location.assign(h ? h.href : testHref(g)); }}>
                    <span className="pr-c1">
                      <span className="pr-role">{g.label}</span>
                      <span className="pr-dim pr-ell" title={mix}>{mix}</span>
                    </span>
                    <span className="pr-c2"><b>{g.count.toLocaleString("en-US")}</b> people</span>
                    <span className="pr-c3">
                      <span className="pr-state"><i className={`pr-dot is-${state}`} aria-hidden="true" />{label}</span>
                      <span className="pr-dim">
                        {h ? `${h.replied} of ${h.reached} replied (${Math.round((h.replied / h.reached) * 1000) / 10}%)`
                          : g.reached ? `${g.reached.toLocaleString("en-US")} reached outside a test` : "No one reached yet"}
                      </span>
                    </span>
                    <span className="pr-c4">
                      {h ? <Link className="pr-testName pr-ell" href={h.href} title={h.name} onClick={(e) => e.stopPropagation()}>{h.name}</Link> : <span className="pr-dim">–</span>}
                      {h && h.earlier ? <span className="pr-dim">{h.earlier} earlier {h.earlier === 1 ? "test" : "tests"}</span> : null}
                    </span>
                    <span className="pr-c5 pr-dim">{h ? fmtDay(h.last) : ""}</span>
                    <span className="pr-c6">
                      <Link className="pr-test" href={testHref(g)} onClick={(e) => e.stopPropagation()}>Test this audience <ArrowRight size={13} strokeWidth={2} aria-hidden="true" /></Link>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </section>
      </main>
      {rename ? <div className="pl-modalBack" onMouseDown={e => { if (e.target === e.currentTarget && !renameBusy) setRename(null); }}>
        <form className="pl-modal" onSubmit={e => { e.preventDefault(); void saveRename(); }}>
          <h2>Rename list</h2><p>Use a name for this specific audience. The contacts will stay in the same list.</p>
          <input autoFocus className="pl-input" value={renameValue} maxLength={80} aria-label="List name" onChange={e => setRenameValue(e.target.value)} />
          {renameError ? <p className="pl-error" role="alert">{renameError}</p> : null}
          <div className="pl-modalActions"><button type="button" className="ex-ghostBtn" onClick={() => setRename(null)} disabled={renameBusy}>Cancel</button><button type="submit" className="ex-newBtn" disabled={renameBusy || !renameValue.trim()}>{renameBusy ? "Saving…" : "Save name"}</button></div>
        </form>
      </div> : null}
      <ImportModal
        open={importOpen} onClose={() => setImportOpen(false)}
        orgId={organisationId || ""} wsId={workspaceId || ""} uid={user?.uid || ""}
        existing={leads || []}
        experiments={(agents || []).filter(a => a.deleted !== true && a.archived !== true && text(a.type).toLowerCase() === "icp")
          .map(a => ({ id: String(a.id), name: text(a.name) || text(a.marketName) || "Untitled experiment", email: list(a.sources).includes("email") }))}
      />
    </div>
  );
}

const PP_CSS = `
.pp-actions { display: flex; align-items: center; gap: 8px; }
.pp-total { margin-left: 6px; font-size: 18px; font-weight: 500; color: #8f8f91; }
.pp-tr { grid-template-columns: minmax(240px, 2.2fr) minmax(130px, 1.2fr) minmax(130px, 1.2fr) 130px minmax(150px, 1.3fr) 110px 120px; min-width: 1120px; min-height: 52px; }
.pp-tr.ex-head { min-height: 0; height: 40px; }
.pp-person { display: flex; align-items: center; gap: 10px; min-width: 0; }
.pp-avatar { display: inline-flex; flex: none; align-items: center; justify-content: center; border-radius: 999px; object-fit: cover; color: #fff; font-weight: 600; }
.pp-link { color: #4f44e0; }
.pp-cell { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: #2a2a2f; }
.pp-muted { color: #8f8f91; font-size: 13px; }
.pp-more { display: flex; align-items: center; justify-content: center; gap: 12px; padding: 14px; border-top: 1px solid #e9e9e9; }
.pp-headRow { flex-direction: row !important; align-items: center !important; gap: 12px !important; }
.pp-headline { margin: 2px 0 0; font-size: 13px; color: #626266; }
.pp-ext { display: inline-flex; align-items: center; gap: 4px; }
.pp-val { color: #2a2a2f; word-break: break-word; }
.pp-timeline { list-style: none; margin: 0; padding: 0 0 0 4px; border-left: 1px solid #e9e9e9; }
.pp-timeline li { position: relative; display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 8px 0 8px 16px; font-size: 13px; }
.pp-dot { position: absolute; left: -5px; top: 13px; width: 9px; height: 9px; border-radius: 999px; background: #7856FF; box-shadow: 0 0 0 3px #fff; }
.pp-event { color: #2a2a2f; }
.ex-ghostBtn:disabled { opacity: .5; cursor: default; }
`;

const EX_CSS = `
.ex-page { min-height: 100vh; background: #fff; color: #2a2a2f; letter-spacing: -0.1px; -webkit-font-smoothing: antialiased; }
.ex-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 22px 32px 18px; }
.ex-title { margin: 0; font-size: 22px; line-height: 28px; font-weight: 600; color: #2a2a2f; }
.ex-newBtn { border: 0; font-family: inherit; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 14px; border-radius: 8px; background: #7856FF; color: #fff; font-size: 14px; font-weight: 500; text-decoration: none; transition: background .12s; white-space: nowrap; }
.ex-newBtn:hover { background: #6845f0; }
.ex-main { padding: 0 32px 40px; }

.ex-tableWrap { min-width: 0; }
.ex-filterBar { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 8px 0; flex-wrap: wrap; }
.ex-count { font-size: 14px; color: #626266; white-space: nowrap; }
.ex-divider { width: 1px; height: 20px; background: #e9e9e9; }
.ex-filters { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ex-spacer { flex: 1; }
.ex-select { position: relative; }
.ex-pill { display: inline-flex; align-items: center; gap: 4px; height: 30px; padding: 0 10px; border: 0; border-radius: 6px; background: #f6f6f6; color: #2a2a2f; font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; transition: background .12s; }
.ex-pill:hover { background: #ececec; }
.ex-pill svg { color: #8f8f91; }
.ex-pill.is-active { background: #edecfc; color: #322e6f; }
.ex-pill.is-active svg { color: #4f44e0; }
.ex-menu { position: absolute; top: calc(100% + 6px); left: 0; z-index: 30; min-width: 180px; padding: 6px; border-radius: 8px; background: #fff; box-shadow: 0 4px 10px rgba(55,56,60,.16), 0 0 2px rgba(55,56,60,.48); }
.ex-menuItem { display: flex; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 8px; border: 0; border-radius: 6px; background: transparent; color: #2a2a2f; font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
.ex-menuItem:hover { background: #f6f6f6; }
.ex-check { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 4px; border: 1px solid #d4d4d6; color: #fff; flex-shrink: 0; }
.ex-check.is-on { background: #4f44e0; border-color: #4f44e0; }
.ex-menuClear { display: block; width: 100%; margin-top: 4px; padding: 8px 8px 4px; border: 0; border-top: 1px solid #f6f6f6; background: transparent; color: #4f44e0; font: inherit; font-size: 13px; font-weight: 500; text-align: left; cursor: pointer; }
.ex-clear { display: inline-flex; align-items: center; gap: 4px; height: 30px; padding: 0 8px; border: 0; background: transparent; color: #626266; font: inherit; font-size: 13px; cursor: pointer; border-radius: 6px; }
.ex-clear:hover { background: #f6f6f6; color: #2a2a2f; }
.ex-search { display: inline-flex; align-items: center; gap: 6px; height: 30px; width: 220px; padding: 0 10px; border-radius: 6px; background: #f6f6f6; color: #8f8f91; }
.ex-search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; font: inherit; font-size: 14px; color: #2a2a2f; }
.ex-search input::placeholder { color: #8f8f91; }
.ex-search:focus-within { box-shadow: 0 0 0 3px rgba(79,68,224,.15); }

.ex-table { border-top: 1px solid #e9e9e9; overflow-x: auto; }
.ex-tr { display: grid; grid-template-columns: minmax(220px, 2.4fr) minmax(130px, 1.2fr) minmax(120px, 1fr) 90px 100px 96px 110px 120px; align-items: center; column-gap: 16px; min-width: 1040px; padding: 0 12px; border-bottom: 1px solid #e9e9e9; color: inherit; text-decoration: none; }
.ex-tr:not(.ex-head):not(.ex-skel) { min-height: 60px; transition: background .1s; }
.ex-tr:not(.ex-head):not(.ex-skel):hover { background: #f6f6f6; }
.ex-head { height: 40px; }
.ex-th { display: inline-flex; align-items: center; gap: 4px; height: 100%; padding: 0; border: 0; background: transparent; color: #626266; font: inherit; font-size: 13px; font-weight: 500; text-align: left; cursor: pointer; white-space: nowrap; }
.ex-th:hover, .ex-th.is-sorted { color: #2a2a2f; }
.ex-th.is-num { justify-content: flex-end; }
.ex-th.is-static { cursor: default; }
.ex-th.is-static:hover { color: #626266; }
.ex-th svg { color: #4f44e0; }

.ex-name { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ex-nameText { font-size: 14px; font-weight: 500; color: #2a2a2f; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ex-tr:hover .ex-nameText { color: #4f44e0; }
.ex-sub { font-size: 12px; color: #8f8f91; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ex-status { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.ex-statusLine { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; color: #2a2a2f; }
.ex-dot { width: 7px; height: 7px; border-radius: 999px; background: #8f8f91; }
.ex-dot.is-running { background: #219464; }
.ex-dot.is-paused { background: #df7800; }
.ex-dot.is-completed { background: #8f8f91; }
.ex-dayLine { display: flex; align-items: center; gap: 8px; }
.ex-progress { display: block; width: 56px; height: 4px; border-radius: 999px; background: #e9e9e9; overflow: hidden; flex-shrink: 0; }
.ex-progress > span { display: block; height: 100%; border-radius: 999px; background: #7856FF; }
.ex-channels { display: flex; flex-wrap: wrap; gap: 4px; }
.ex-tag { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 4px; background: #f6f6f6; color: #626266; font-size: 12px; font-weight: 500; }
.ex-num { text-align: right; font-size: 14px; font-variant-numeric: tabular-nums; color: #2a2a2f; }
.ex-date { font-size: 14px; color: #626266; white-space: nowrap; }
.ex-verdict { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 4px; font-size: 12px; font-weight: 500; white-space: nowrap; }
.ex-verdict.is-winning { background: #e7f5ee; color: #217d57; }
.ex-verdict.is-promising { background: #edecfc; color: #463dbb; }
.ex-verdict.is-weak { background: #fdeeea; color: #bc452d; }
.ex-verdict.is-early { background: #f6f6f6; color: #626266; }

.ex-skel { height: 60px; }
.ex-bone { display: block; height: 10px; border-radius: 4px; background: #f0f0f0; animation: ex-pulse 1.2s ease-in-out infinite; }
.ex-bone.is-num { justify-self: end; }
@keyframes ex-pulse { 50% { opacity: .5; } }

.ex-noMatch { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 40px 12px; font-size: 14px; color: #626266; }
.ex-noMatch button { border: 0; background: transparent; padding: 0; color: #4f44e0; font: inherit; font-weight: 500; cursor: pointer; }
.ex-note { margin: 14px 0 0; max-width: 720px; font-size: 12px; line-height: 18px; color: #8f8f91; }

.ex-intro { display: flex; flex-direction: column; align-items: flex-start; gap: 12px; max-width: 640px; margin-top: 8px; padding: 28px; border-radius: 10px; background: #f6f6f6; }
.ex-introIcon { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 8px; background: #fff; color: #7856FF; }
.ex-introTitle { margin: 4px 0 0; font-size: 18px; line-height: 24px; font-weight: 600; }
.ex-introText { margin: 0; font-size: 14px; line-height: 21px; color: #626266; }
.ex-introSteps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; width: 100%; margin: 4px 0 8px; }
.ex-introSteps > div { display: flex; flex-direction: column; gap: 3px; padding: 12px; border-radius: 8px; background: #fff; }
.ex-introSteps b { font-size: 13px; font-weight: 600; color: #2a2a2f; }
.ex-introSteps span { font-size: 12px; line-height: 17px; color: #626266; }

@media (max-width: 760px) {
  .ex-header { padding: 18px 16px 12px; }
  .ex-main { padding: 0 16px 32px; }
  .ex-divider { display: none; }
  .ex-search { width: 100%; }
  .ex-spacer { display: none; }
  .ex-introSteps { grid-template-columns: 1fr; }
}
/* Mixpanel list page: filters and table sit in one bordered card. */
.ex-card { border: 1px solid #e9e9e9; border-radius: 8px; background: #fff; overflow: hidden; }
.ex-card .ex-filterBar { min-height: 64px; padding: 12px 20px; border-bottom: 1px solid #e9e9e9; box-sizing: border-box; }
.ex-card .ex-table { border-top: 0; }
.ex-card .ex-tr { padding: 0 20px; }
.ex-card .ex-tr:last-child, .ex-card .au-rowBtn:last-child { border-bottom: 0; }
.ex-card .ex-noMatch { border-top: 1px solid #e9e9e9; }
.ex-ghostBtn { display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 14px; border: 0; border-radius: 8px; background: #f0f0f0; color: #2a2a2f; font: inherit; font-size: 14px; font-weight: 500; text-decoration: none; cursor: pointer; }
.ex-ghostBtn:hover { background: #e6e6e6; }
.ex-empty { display: flex; flex-direction: column; align-items: center; padding: 72px 24px 0; text-align: center; overflow: hidden; }
.ex-emptyTitle { margin: 0; font-size: 26px; line-height: 32px; font-weight: 600; color: #2a2a2f; letter-spacing: -0.3px; }
.ex-emptyText { margin: 10px 0 0; max-width: 520px; font-size: 15px; line-height: 22px; color: #2a2a2f; }
.ex-emptyAction { margin-top: 24px; }
.ex-preview { width: min(700px, 100%); margin-top: 44px; border: 1px solid #e9e9e9; border-bottom: 0; border-radius: 10px 10px 0 0; background: #fff; box-shadow: 0 0 24px rgba(120,86,255,.08); -webkit-mask-image: linear-gradient(#000 35%, transparent); mask-image: linear-gradient(#000 35%, transparent); }
.ex-previewBar { display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 14px; border-bottom: 1px solid #f0f0f0; }
.ex-previewBar span { height: 18px; border-radius: 4px; background: #f3f3f3; }
.ex-previewBar .is-search { margin-left: auto; width: 120px; }
.ex-previewRow { display: flex; align-items: center; gap: 22px; height: 46px; padding: 0 14px; border-bottom: 1px solid #f4f4f4; }
.ex-previewRow span { height: 8px; border-radius: 4px; background: #ececec; flex: none; }
.ex-previewRow .is-name { height: 9px; background: #d9d4ff; }
.ex-previewRow .is-bar { flex: 1; height: 6px; background: #f3f3f3; }
.ex-previewRow .is-bar i { display: block; height: 100%; border-radius: 4px; background: #7856FF; }
.ex-previewRow .is-pill { width: 52px; height: 16px; border-radius: 4px; background: #e7f5ee; }
.au-tab { border: 0 !important; box-shadow: none !important; outline: none; background: transparent !important; }
.au-tab:focus-visible { outline: 2px solid rgba(79,68,224,.4); outline-offset: 4px; border-radius: 4px; }
.ex-header { padding: 28px 32px 24px; }
.ex-title { font-size: 26px; line-height: 32px; letter-spacing: -0.3px; }
@media (max-width: 760px) { .ex-header { padding: 18px 16px 12px; } .ex-card .ex-filterBar, .ex-card .ex-tr { padding-left: 12px; padding-right: 12px; } }

`;

const LISTS_CSS = `
/* Additional list presentation reuses the supplied People card, filter, and typography tokens. */
/* Lists are top-level cards, not cards inside another card or table. */
.pl-section { margin: 0; }
.pl-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin: 0 0 16px; min-height: 34px; }
.pl-toolbar .ex-search { flex: 0 1 240px; }
.pl-grid { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); align-items: start; gap: 14px; }
.pl-card { position: relative; min-width: 0; border: 1px solid #e9e9e9; border-radius: 10px; background: #fff; transition: border-color .15s, box-shadow .15s; }
.pl-card:hover, .pl-card:focus-within { border-color: #d9d4ff; }
.pl-cardLink { display: flex; flex-direction: column; gap: 7px; min-height: 150px; padding: 17px 18px 16px; box-sizing: border-box; color: inherit; text-decoration: none; }
.pl-cardLink:focus-visible { outline: 2px solid #7856FF; outline-offset: 3px; border-radius: 10px; }
.pl-cardTop { display: flex; align-items: center; gap: 7px; padding-right: 28px; color: #626266; font-size: 12px; line-height: 18px; }
.pl-cardTop svg { color: #7856FF; flex: none; }
.pl-cardName { min-width: 0; padding-right: 12px; color: #2a2a2f; font-size: 15px; font-weight: 600; line-height: 21px; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.pl-cardStats { display: flex; align-items: baseline; gap: 6px; color: #626266; font-size: 12px; line-height: 23px; }
.pl-cardStats strong { color: #2a2a2f; font-size: 22px; line-height: 25px; font-weight: 600; font-variant-numeric: tabular-nums; }
.pl-cardMeta { color: #8f8f91; font-size: 12px; line-height: 16px; }
.pl-renameButton { position: absolute; top: 11px; right: 11px; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: 0; border-radius: 6px; background: transparent; color: #8f8f91; cursor: pointer; }
.pl-renameButton:hover, .pl-renameButton:focus-visible { background: #f6f6f6; color: #2a2a2f; }
.pl-renameButton:focus-visible { outline: 2px solid #7856FF; outline-offset: 2px; }
.pl-modalBack { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; padding: 16px; z-index: 120; background: rgba(42,42,47,.25); }
.pl-modal { width: min(420px, 100%); padding: 24px; box-sizing: border-box; background: #fff; border-radius: 12px; box-shadow: 0 12px 38px rgba(20,20,30,.14); }
.pl-modal h2 { font-size: 19px; margin: 0 0 8px; }
.pl-modal p { color: #626266; font-size: 13px; line-height: 20px; margin: 0 0 16px; }
.pl-input { width: 100%; box-sizing: border-box; height: 40px; padding: 0 12px; border: 1px solid #d9d9d9; border-radius: 8px; outline: 0; font: inherit; font-size: 14px; color: #2a2a2f; }
.pl-input:focus { border-color: #7856FF; box-shadow: 0 0 0 3px rgba(120,86,255,.12); }
.pl-modalActions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
.pl-error { margin: 10px 0 0 !important; color: #bc452d !important; }
.pl-back { display: inline-flex; align-items: center; gap: 5px; margin: 0 0 10px; font-size: 13px; color: #626266; text-decoration: none; }
.pl-back:hover { color: #4f44e0; }
.pl-detailHeading { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 20px; }
.pl-detailHeading h1 { margin: 0; font-size: 26px; line-height: 32px; font-weight: 600; }
.pl-detailSub { margin: 4px 0 0; color: #8f8f91; font-size: 13px; }
.pl-stats { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 12px; margin-bottom: 20px; }
.pl-stat { padding: 18px 20px; border: 1px solid #e9e9e9; border-radius: 10px; }
.pl-stat span { display: block; font-size: 12px; color: #626266; }
.pl-stat strong { display: block; margin: 8px 0 4px; font-size: 24px; line-height: 30px; font-weight: 600; font-variant-numeric: tabular-nums; }
.pl-detailGrid { display: grid; grid-template-columns: minmax(0,2fr) minmax(260px,1fr); gap: 16px; margin-bottom: 20px; }
.pl-detailInfo { padding: 18px 20px; border: 1px solid #e9e9e9; border-radius: 10px; }
.pl-detailInfo h2 { margin: 0 0 12px; font-size: 15px; font-weight: 600; }
.pl-row { display: flex; justify-content: space-between; gap: 12px; padding: 9px 0; border-bottom: 1px solid #f0f0f0; font-size: 13px; }
.pl-row:last-child { border-bottom: 0; }
.pl-row span:first-child { color: #626266; }
.pl-row span:last-child { color: #2a2a2f; overflow-wrap: anywhere; text-align: right; }
.pl-note { font-size: 12px; line-height: 18px; color: #8f8f91; margin: 10px 0 0; }
.pl-empty { font-size: 14px; color: #626266; padding: 22px 0; }
@media (max-width: 1100px) { .pl-grid { grid-template-columns: repeat(2,minmax(0,1fr)); } .pl-detailGrid { grid-template-columns: 1fr; } }
@media (max-width: 760px) { .pl-grid, .pl-stats { grid-template-columns: 1fr; } .pl-toolbar { align-items: stretch; flex-wrap: wrap; } .pl-toolbar .ex-search { flex: 1 1 100%; } .pl-detailHeading h1 { font-size: 22px; } }

/* Who you can reach */
.pr-section { margin: 0 0 36px; }
.pr-head { margin: 0 0 16px; }
.pr-title { margin: 0 0 4px; color: #2a2a2f; font-size: 16px; font-weight: 600; line-height: 22px; }
.pl-section > .pr-title { margin-bottom: 12px; }
.pr-sub { margin: 0; color: #626266; font-size: 13px; line-height: 19px; }
.pr-sources { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
.pr-src { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 10px; border-radius: 999px; background: #f6f6f6; color: #626266; font-size: 12px; }
.pr-src b { color: #2a2a2f; font-weight: 600; font-variant-numeric: tabular-nums; }
.pr-src.is-empty b { color: #8f8f91; font-weight: 500; }
.pr-grid { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); grid-auto-rows: 1fr; gap: 14px; }
.pr-card { display: flex; flex-direction: column; gap: 7px; min-width: 0; padding: 17px 18px 16px; border: 1px solid #e9e9e9; border-radius: 10px; background: #fff; transition: border-color .15s; }
.pr-card:hover, .pr-card:focus-within { border-color: #d9d4ff; }
.pr-cardName { color: #2a2a2f; font-size: 15px; font-weight: 600; line-height: 21px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pr-mix { color: #626266; font-size: 12px; line-height: 16px; min-height: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pr-test { align-self: flex-start; display: inline-flex; align-items: center; gap: 5px; height: 28px; margin-top: auto; padding: 0 11px; border-radius: 999px; background: #f6f6f6; color: #2a2a2f; font-size: 12px; font-weight: 500; text-decoration: none; transition: background .12s; }
.pr-last { display: flex; flex-direction: column; gap: 3px; min-width: 0; margin: 4px 0 10px; padding-top: 11px; border-top: 1px solid #f0f0f0; }
.pr-lastLabel { color: #8f8f91; font-size: 11px; line-height: 15px; }
.pr-lastName { color: #2a2a2f; font-size: 13px; font-weight: 500; line-height: 18px; text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
a.pr-lastName:hover { color: #7856FF; }
.pr-last.is-never .pr-lastName { color: #8f8f91; }
.pr-lastMeta { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; min-height: 18px; color: #626266; font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; }
.pr-tag { display: inline-flex; align-items: center; height: 18px; padding: 0 7px; border-radius: 999px; background: #f6f6f6; color: #626266; font-size: 11px; font-weight: 500; }
.pr-tag.is-live { background: #edecfc; color: #463dbb; }
.pr-tag.is-stopped { background: #fdeeea; color: #bc452d; }
.pr-tag.is-kept { background: #e7f5ee; color: #217d57; }
.pr-tag.is-default { background: #edecfc; color: #463dbb; }
.pr-test:hover { background: #ececec; }
.pr-test:focus-visible { outline: 2px solid #7856FF; outline-offset: 2px; }
@media (max-width: 1100px) { .pr-grid { grid-template-columns: repeat(2,minmax(0,1fr)); } }
@media (max-width: 560px) { .pr-grid { grid-template-columns: 1fr; } }

/* Who you can reach: rows like a deployment list */
.pr-section { margin: 40px 0 0 !important; }
.pr-list { margin: 0; padding: 0; list-style: none; border: 1px solid #e9e9e9; border-radius: 10px; background: #fff; overflow: hidden; }
.pr-row { display: grid; grid-template-columns: minmax(180px, 1.3fr) 110px 200px minmax(0, 1.6fr) 70px 170px; align-items: center; gap: 16px; min-height: 64px; padding: 10px 18px; font-size: 13px; color: #2a2a2f; }
.pr-row + .pr-row { border-top: 1px solid #f0f0f0; }
.pr-row { cursor: pointer; }
.pr-row:hover { background: #fafafa; }
.pr-row:hover .pr-role { color: #7856FF; }
.pr-row:focus-visible { outline: 2px solid #7856FF; outline-offset: -2px; }
.pr-c1, .pr-c3, .pr-c4 { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.pr-role { font-weight: 600; font-size: 14px; }
.pr-dim { color: #8f8f91; font-size: 12px; line-height: 17px; }
.pr-ell { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pr-c2 { color: #626266; font-variant-numeric: tabular-nums; }
.pr-c2 b { color: #2a2a2f; font-size: 15px; font-weight: 600; }
.pr-state { display: inline-flex; align-items: center; gap: 7px; font-weight: 500; }
.pr-dot { width: 8px; height: 8px; border-radius: 50%; background: #c9c9cc; flex: none; }
.pr-dot.is-live { background: #7856FF; }
.pr-dot.is-kept { background: #3fb57e; }
.pr-dot.is-default { background: #7856FF; }
.pr-dot.is-stopped { background: #FF7557; }
.pr-testName { color: #2a2a2f; text-decoration: none; }
.pr-testName:hover { color: #7856FF; }
.pr-c5 { text-align: right; font-variant-numeric: tabular-nums; }
.pr-c6 { display: flex; justify-content: flex-end; }
.pr-row .pr-test { margin: 0; }
@media (max-width: 1100px) { .pr-row { grid-template-columns: minmax(0, 1fr) 90px 170px; } .pr-c4, .pr-c5 { display: none; } .pr-c6 { grid-column: 1 / -1; justify-content: flex-start; } }
@media (max-width: 560px) { .pr-row { grid-template-columns: minmax(0, 1fr) auto; } .pr-c3 { grid-column: 1 / -1; } }
`;