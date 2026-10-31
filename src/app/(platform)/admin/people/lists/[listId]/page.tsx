"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { ArrowDown, ArrowLeft, ArrowUp, ChevronDown, ChevronRight, Download, ExternalLink, FileSpreadsheet, FolderOpen, MapPin, Pencil, Save, Search, SlidersHorizontal, Upload, X, Check } from "lucide-react";
import { collection, doc, onSnapshot, serverTimestamp, setDoc, writeBatch } from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../../../WorkspaceContext";
import { ImportModal } from "../../ImportModal";

type Rec = Record<string, unknown>;

/** Identifiers for isolated People lists. These group existing Leads without copying them. */
type ListKind = "import" | "discovery" | "unassigned";
type WorkspaceLead = Record<string, unknown>;
type WorkspaceAgent = Record<string, unknown>;
type ListIdentity = {
  id: string;
  name: string;
  kind: ListKind;
  importId?: string;
  experimentId?: string;
  importListName?: string;
};

const asText = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const stableHash = (value: string) => {
  let n = 2166136261;
  for (let i = 0; i < value.length; i++) n = Math.imul(n ^ value.charCodeAt(i), 16777619);
  return (n >>> 0).toString(36);
};

/** Imported contacts get a separate list even when also attached to an experiment. */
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

function listMatchesLead(lead: WorkspaceLead, experiments: Map<string, WorkspaceAgent>, listId: string): boolean {
  return listOfLead(lead, experiments).id === listId;
}

type ContactListSummary = ListIdentity & {
  count: number;
  replies: number;
  reached: number;
  lastAt: number;
};

type Stage = "found" | "requested" | "accepted" | "contacted" | "replied" | "interested" | "meeting" | "not";
const STAGE: Record<Stage, { label: string; tone: string; rank: number }> = {
  meeting: { label: "Meeting booked", tone: "is-winning", rank: 0 },
  interested: { label: "Interested", tone: "is-winning", rank: 1 },
  replied: { label: "Replied", tone: "is-promising", rank: 2 },
  contacted: { label: "Messaged", tone: "is-early", rank: 3 },
  accepted: { label: "Accepted", tone: "is-early", rank: 4 },
  requested: { label: "Request sent", tone: "is-early", rank: 5 },
  found: { label: "Found", tone: "is-early", rank: 6 },
  not: { label: "Not interested", tone: "is-weak", rank: 7 },
};
const PAGE = 100;
const text = (x: unknown) => typeof x === "string" ? x.trim() : "";
function millis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value < 10_000_000_000 ? value * 1000 : value;
  if (typeof value === "string") { const parsed = Date.parse(value); return Number.isFinite(parsed) ? parsed : 0; }
  if (typeof value === "object") {
    const v = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof v.toMillis === "function") return v.toMillis();
    if (typeof v.seconds === "number") return v.seconds * 1000;
    if (typeof v._seconds === "number") return v._seconds * 1000;
  }
  return 0;
}
function stamp(ms: number) { return ms ? new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–"; }
function ago(ms: number) {
  if (!ms) return "–";
  const d = Math.max(0, Date.now() - ms);
  if (d < 3_600_000) return `${Math.max(1, Math.round(d / 60_000))} min ago`;
  if (d < 86_400_000) return `${Math.round(d / 3_600_000)} hours ago`;
  if (d < 604_800_000) return `${Math.floor(d / 86_400_000)} days ago`;
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
const avatarColors = ["#7856FF", "#FF7557", "#80E1D9", "#F8BC3B", "#b9a9ff", "#5c9ded"];
function Avatar({ name, src }: { name: string; src: string }) {
  const [broken, setBroken] = useState(false);
  if (src && !broken) return <img className="pp-avatar" src={src} alt="" onError={() => setBroken(true)} style={{ width: 28, height: 28 }} />;
  return <span className="pp-avatar" style={{ width: 28, height: 28, background: avatarColors[name.length % avatarColors.length], fontSize: 12 }} aria-hidden="true">{(name[0] || "?").toUpperCase()}</span>;
}

type ListPerson = {
  id: string; name: string; headline: string; company: string; email: string; location: string;
  city: string; state: string; postalCode: string; streetAddress: string; industry: string; distanceMiles?: number;
  avatar: string; linkedin: string; stage: Stage; channels: string[]; experimentId: string;
  experimentName: string; lastAt: number; importedAt: number; sentAt: number; repliedAt: number;
  events: Array<{ label: string; at: number }>;
};

function toPerson(lead: Rec, agents: Map<string, WorkspaceAgent>): ListPerson {
  const status = text(lead.outreachStatus || lead.status).toLowerCase();
  const foundAt = Math.max(millis(lead.createdAt), millis(lead.foundAt), millis(lead.discoveredAt));
  const requested = Math.max(millis(lead.linkedinInviteSentAt), millis(lead.manualConnectionRequestSentAt));
  const accepted = Math.max(millis(lead.linkedinConnectedAt), millis(lead.connectionAcceptedAt));
  const messaged = Math.max(millis(lead.linkedinFirstMessageSentAt), millis(lead.postAcceptanceMessageSentAt), millis(lead.dmSentAt));
  const emailed = Math.max(millis(lead.emailSentAt), millis(lead.firstEmailSentAt));
  const repliedAt = Math.max(millis(lead.lastReplyAt), millis(lead.repliedAt), millis(lead.lastIncomingMessageAt));
  const importedAt = millis(lead.importedAt);
  const sentAt = Math.max(requested, messaged, emailed, millis(lead.outreachSentAt));
  const stage: Stage = /not[_ ]interested/.test(status) ? "not"
    : /meeting|booked/.test(status) ? "meeting"
      : /interested|qualified/.test(status) ? "interested"
        : /repl/.test(status) || repliedAt ? "replied"
          : messaged || emailed || (/messaged|sent/.test(status) && !requested) ? "contacted"
            : accepted || /connected|accepted/.test(status) ? "accepted"
              : requested || /request|invite/.test(status) ? "requested" : "found";
  const experimentId = [lead.agentId, lead.icpAgentId, lead.sourceAgentId, lead.foundByAgentId, lead.prospectingAgentId].map(text).find((id) => agents.has(id)) || "";
  const experiment = experimentId ? agents.get(experimentId) : undefined;
  const name = text(lead.displayName) || text(lead.fullName) || [text(lead.firstName), text(lead.lastName)].filter(Boolean).join(" ") || text(lead.name) || "Unknown";
  const events = [
    { label: text(lead.source) === "import" ? "Imported into People" : "Found for experiment", at: importedAt || foundAt },
    { label: "LinkedIn request sent", at: requested },
    { label: "Connection accepted", at: accepted },
    { label: "LinkedIn message sent", at: messaged },
    { label: "Email sent", at: emailed },
    { label: "Replied", at: repliedAt },
  ].filter((x) => x.at > 0).sort((a, b) => b.at - a.at);
  return {
    id: String(lead.id), name, headline: text(lead.headline) || text(lead.jobTitle),
    company: text(lead.companyName) || text(lead.company), email: text(lead.email) || text(lead.workEmail),
    location: text(lead.location) || [text(lead.city), text(lead.state), text(lead.postalCode), text(lead.country)].filter(Boolean).join(", "),
    city: text(lead.city), state: text(lead.state), postalCode: text(lead.postalCode || lead.zipCode || lead.zip),
    streetAddress: text(lead.streetAddress || lead.address), industry: text(lead.industry || lead.industryType),
    avatar: text(lead.avatarUrl || lead.profilePictureUrl || lead.publicPictureUrl),
    linkedin: text(lead.linkedinProfileUrl || lead.profileUrl), stage, experimentId,
    experimentName: experiment ? text(experiment.name) || text(experiment.marketName) : "",
    channels: [...(requested || messaged || accepted ? ["LinkedIn"] : []), ...(emailed ? ["Email"] : [])],
    lastAt: Math.max(foundAt, importedAt, requested, accepted, messaged, emailed, repliedAt),
    importedAt, sentAt, repliedAt, events,
  };
}

type ZipMatch = { zip: string; latitude: number; longitude: number; city: string; state: string };
type ZipLibrary = { lookup: (zip: string) => ZipMatch | null | undefined; lookupByName: (city: string, state: string) => ZipMatch[] };
type SavedAudience = { id: string; name: string; filters: { near: string; radius: number; industry?: string; industries?: string[]; emailOnly: boolean; uncontactedOnly: boolean } };

/** Preserve older audiences that stored one industry string. */
function industryTermsFromFilters(filters: SavedAudience["filters"]): string[] {
  if (Array.isArray(filters.industries)) return [...new Set(filters.industries.map(v => v.trim()).filter(Boolean))];
  return typeof filters.industry === "string" && filters.industry.trim() ? [filters.industry.trim()] : [];
}

/** Straight-line distance between ZIP code centroids, not driving distance. */
function milesBetween(a: ZipMatch, b: ZipMatch): number {
  const rad = (v: number) => v * Math.PI / 180;
  const lat = rad(b.latitude - a.latitude);
  const lon = rad(b.longitude - a.longitude);
  const h = Math.sin(lat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(lon / 2) ** 2;
  return 3958.76 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function resolvePlace(query: string, zip: ZipLibrary): ZipMatch | null {
  const code = query.match(/\b\d{5}\b/)?.[0];
  if (code) return zip.lookup(code) || null;
  const cityState = query.match(/^\s*([^,]+),\s*([A-Za-z]{2})\s*$/);
  if (!cityState) return null;
  return zip.lookupByName(cityState[1].trim(), cityState[2].toUpperCase())[0] || null;
}
function personZip(p: ListPerson, zip: ZipLibrary): ZipMatch | null {
  const code = p.postalCode.match(/\b\d{5}\b/)?.[0] || p.location.match(/\b\d{5}\b/)?.[0];
  if (code) return zip.lookup(code) || null;
  if (p.city && /^[A-Za-z]{2}$/.test(p.state)) return zip.lookupByName(p.city, p.state.toUpperCase())[0] || null;
  return null;
}

export default function PeopleListDetailPage() {
  const params = useParams<{ listId: string }>();
  const listId = Array.isArray(params.listId) ? params.listId[0] : params.listId;
  const pathname = usePathname() || "";
  const linkTo = (url: string) => pathname.startsWith("/admin") ? `/admin${url}` : url;
  const { organisationId, workspaceId, loading, user } = useWorkspace() as { organisationId?: string; workspaceId?: string; loading?: boolean; user?: { uid?: string } | null };
  const [leads, setLeads] = useState<Rec[] | null>(null);
  const [agents, setAgents] = useState<Rec[] | null>(null);
  const [customName, setCustomName] = useState("");
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [importMode, setImportMode] = useState<"add" | "enrich" | null>(null);
  const importMenuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!importMenuOpen) return;
    const onMouseDown = (event: MouseEvent) => {
      if (!importMenuRef.current?.contains(event.target as Node)) setImportMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setImportMenuOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("mousedown", onMouseDown); document.removeEventListener("keydown", onKeyDown); };
  }, [importMenuOpen]);
  const [search, setSearch] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [nearDraft, setNearDraft] = useState("");
  const [near, setNear] = useState("");
  const [radius, setRadius] = useState(25);
  const [nearOpen, setNearOpen] = useState(false);
  const [industryTerms, setIndustryTerms] = useState<string[]>([]);
  const [industryDraft, setIndustryDraft] = useState("");
  const [industryOpen, setIndustryOpen] = useState(false);
  const [emailOnly, setEmailOnly] = useState(false);
  const [uncontactedOnly, setUncontactedOnly] = useState(false);
  const [zipLibrary, setZipLibrary] = useState<ZipLibrary | null>(null);
  const [nearError, setNearError] = useState("");
  const [savedAudiences, setSavedAudiences] = useState<SavedAudience[]>([]);
  const [savingAudience, setSavingAudience] = useState(false);
  const [saveAudienceOpen, setSaveAudienceOpen] = useState(false);
  const [audienceName, setAudienceName] = useState("");
  const [audienceNotice, setAudienceNotice] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [sort, setSort] = useState<{ key: "name" | "stage" | "lastAt" | "distance"; dir: 1 | -1 }>({ key: "lastAt", dir: 1 });
  const [openId, setOpenId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    setLeads(null); setAgents(null); setCustomName("");
    const offLeads = onSnapshot(collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads"), snap => setLeads(snap.docs.map(d => ({ id: d.id, ...(d.data() as Rec) }))), () => setLeads([]));
    const offAgents = onSnapshot(collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Agents"), snap => setAgents(snap.docs.map(d => ({ id: d.id, ...(d.data() as Rec) }))), () => setAgents([]));
    const offName = onSnapshot(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "PeopleLists", listId), snap => setCustomName(text(snap.data()?.name)), () => setCustomName(""));
    const offAudiences = onSnapshot(collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "PeopleLists", listId, "Audiences"), snap =>
      setSavedAudiences(snap.docs.map(d => ({ id: d.id, name: text(d.data().name), filters: d.data().filters as SavedAudience["filters"] })).filter(a => a.filters)),
      () => setSavedAudiences([]));
    return () => { offLeads(); offAgents(); offName(); offAudiences(); };
  }, [organisationId, workspaceId, listId]);

  const info = useMemo(() => {
    const activeAgents = (agents || []).filter(a => a.deleted !== true && a.archived !== true && text(a.type).toLowerCase() === "icp");
    const byId = new Map<string, WorkspaceAgent>(activeAgents.map(a => [String(a.id), a]));
    const source = (leads || []).filter(l => l.excluded !== true && l.excludedFromOutreach !== true)
      .filter(l => listOfLead(l, byId).id === listId);
    const identity: ListIdentity | null = source.length ? listOfLead(source[0], byId) : null;
    const people = source.map(l => toPerson(l, byId));
    const experiments = [...new Map(people.filter(p => p.experimentId).map(p => [p.experimentId, p.experimentName || "Untitled experiment"]))].map(([id, name]) => ({ id, name }));
    const importDates = people.map(p => p.importedAt).filter(Boolean);
    return { identity, people, source, experiments, importedAt: importDates.length ? Math.min(...importDates) : 0,
      reached: people.filter(p => p.sentAt > 0).length, replied: people.filter(p => p.repliedAt > 0 || ["replied", "interested", "meeting"].includes(p.stage)).length,
      interested: people.filter(p => p.stage === "interested" || p.stage === "meeting").length };
  }, [agents, leads, listId]);

  const isLoading = loading || leads === null || agents === null;
  const title = customName || info.identity?.name || "Contact list";
  // Load geodata only when somebody uses "Near". Requires the local zipcodes npm package.
  useEffect(() => {
    if (!near) { setNearError(""); return; }
    let alive = true;
    setNearError("");
    // zipcodes@8 is CommonJS without bundled TypeScript declarations. Its
    // runtime API is checked and cast to ZipLibrary below; suppress only the
    // upstream "no declaration file" warning on this exact import.
    // @ts-ignore TS7016: no bundled declarations for zipcodes@8
    import("zipcodes").then(mod => {
      if (!alive) return;
      const library = ((mod as unknown as { default?: ZipLibrary }).default || mod) as ZipLibrary;
      setZipLibrary(library);
      if (!resolvePlace(near, library)) setNearError("Enter a valid US ZIP code or City, ST (for example Cedar Grove, NJ). Exact street distances are not available.");
    }).catch(() => {
      if (alive) setNearError("ZIP lookup is unavailable. Install the zipcodes package, then refresh the page.");
    });
    return () => { alive = false; };
  }, [near]);

  const center = useMemo(() => near && zipLibrary ? resolvePlace(near, zipLibrary) : null, [near, zipLibrary]);
  // Options come exclusively from this particular list's imported Industry Type values.
  // Recalculate counts against the active location + eligibility filters, but NOT
  // against the selected industries themselves (so options remain available to add).
  const industryOptions = useMemo(() => {
    const counts = new Map<string, { name: string; count: number }>();
    for (const p of info.people) {
      const name = p.industry.trim();
      if (!name || (emailOnly && !p.email) || (uncontactedOnly && p.sentAt)) continue;
      if (near) {
        if (!zipLibrary || !center) continue;
        const coord = personZip(p, zipLibrary);
        if (!coord || milesBetween(center, coord) > radius) continue;
      }
      // The uploaded file can contain inconsistent capitalization for the same label.
      const key = name.toLocaleLowerCase();
      const current = counts.get(key);
      if (current) current.count += 1;
      else counts.set(key, { name, count: 1 });
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [info.people, near, radius, zipLibrary, center, emailOnly, uncontactedOnly]);
  const visibleIndustries = useMemo(() => {
    const q = industryDraft.trim().toLocaleLowerCase();
    // Show ALL matching labels from this list, not a hardcoded subset or a top-10 cap.
    return industryOptions.filter(o => !q || o.name.toLocaleLowerCase().includes(q));
  }, [industryOptions, industryDraft]);
  const toggleIndustry = (name: string) => {
    setIndustryTerms(previous => previous.some(value => value.toLocaleLowerCase() === name.toLocaleLowerCase())
      ? previous.filter(value => value.toLocaleLowerCase() !== name.toLocaleLowerCase())
      : [...previous, name]);
  };
  const locationDataCount = useMemo(() => info.people.filter(p => Boolean(p.postalCode || (p.city && p.state))).length, [info.people]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const selectedIndustries = industryTerms.map(s => s.toLowerCase());
    const filtered = info.people.flatMap((p): ListPerson[] => {
      if (term && ![p.name, p.headline, p.company, p.email, p.location, p.industry].join(" ").toLowerCase().includes(term)) return [];
      if (emailOnly && !p.email) return [];
      if (uncontactedOnly && p.sentAt) return [];
      // OR across chosen values: a contact only needs to match one industry.
      if (selectedIndustries.length && !selectedIndustries.includes(p.industry.trim().toLocaleLowerCase())) return [];
      if (!near) return [p];
      if (!zipLibrary || !center) return [];
      const coord = personZip(p, zipLibrary);
      if (!coord) return [];
      const distanceMiles = milesBetween(center, coord);
      return distanceMiles <= radius ? [{ ...p, distanceMiles }] : [];
    });
    const val = (p: ListPerson): string | number => sort.key === "name" ? p.name.toLowerCase() : sort.key === "stage" ? STAGE[p.stage].rank : sort.key === "distance" ? p.distanceMiles ?? Number.MAX_SAFE_INTEGER : -p.lastAt;
    return filtered.sort((a,b) => (val(a) < val(b) ? -1 : val(a) > val(b) ? 1 : 0) * sort.dir);
  }, [info.people, search, industryTerms, emailOnly, uncontactedOnly, near, radius, zipLibrary, center, sort]);
  useEffect(() => setShown(PAGE), [search, sort, near, radius, industryTerms, emailOnly, uncontactedOnly]);

  /** A frozen snapshot of the exact IDs shown; does not modify a campaign or send email. */
  const saveFilteredAudience = async () => {
    if (!organisationId || !workspaceId || savingAudience || !rows.length || (near && (!center || nearError))) return;
    setSavingAudience(true); setAudienceNotice("");
    try {
      const ref = doc(collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "PeopleLists", listId, "Audiences"));
      const batch = writeBatch(db);
      const ids = rows.map(p => p.id);
      batch.set(ref, {
        name: audienceName.trim() || `Filtered audience ${new Date().toLocaleDateString()}`,
        sourceListId: listId,
        // Explicit multi-select is authoritative; keep the old single value only when applicable.
        filters: { near, radius, industries: industryTerms, industry: industryTerms.length === 1 ? industryTerms[0] : "", emailOnly, uncontactedOnly },
        count: ids.length, locationMethod: near ? "us_zip_centroid_straight_line" : "none",
        status: "draft", createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      // Chunk the ID snapshot to stay far below Firestore's 1 MiB document limit.
      for (let i = 0; i < ids.length; i += 200) {
        batch.set(doc(collection(ref, "Chunks"), `chunk_${String(i / 200).padStart(5, "0")}`), { leadIds: ids.slice(i, i + 200), count: Math.min(200, ids.length - i) });
      }
      await batch.commit();
      setSaveAudienceOpen(false);
      setAudienceNotice(`Saved ${ids.length.toLocaleString("en-US")} contacts as an audience. This does not start outreach or assign it to an agent.`);
    } catch (err) {
      console.error("[People] Could not save audience:", err);
      setAudienceNotice("Could not save audience. Check Firestore permissions for PeopleLists/Audiences/Chunks.");
    } finally { setSavingAudience(false); }
  };
  const loadAudience = (a: SavedAudience) => {
    setNear(a.filters.near || ""); setNearDraft(a.filters.near || ""); setSort({ key: a.filters.near ? "distance" : "lastAt", dir: 1 });
    setRadius(a.filters.radius || 25); setIndustryTerms(industryTermsFromFilters(a.filters)); setIndustryDraft("");
    setEmailOnly(Boolean(a.filters.emailOnly)); setUncontactedOnly(Boolean(a.filters.uncontactedOnly));
    setAudienceNotice(`Loaded filters from “${a.name}”. Results are recalculated from current contacts; the saved audience's original ID snapshot is unchanged.`);
  };
  const open = info.people.find(p => p.id === openId) || null;

  const exportCsv = () => {
    const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const records = [["Name", "Title", "Company", "Email", "Location", "Industry", "Approx. distance (miles)", "Status", "Channel", "Experiment", "Last activity"].map(quote).join(","),
      ...rows.map(p => [p.name, p.headline, p.company, p.email, p.location, p.industry, p.distanceMiles === undefined ? "" : p.distanceMiles.toFixed(1), STAGE[p.stage].label, p.channels.join(" + "), p.experimentName, p.lastAt ? new Date(p.lastAt).toISOString() : ""].map(quote).join(","))];
    const url = URL.createObjectURL(new Blob(["\ufeff" + records.join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `${title.replace(/[^a-z0-9_-]/gi, "_")}-people.csv`; a.click();
    URL.revokeObjectURL(url);
  };
  const header = (key: "name" | "stage" | "lastAt" | "distance", label: string) => {
    const active = sort.key === key;
    return <button type="button" className={`ex-th${active ? " is-sorted" : ""}`} onClick={() => setSort(s => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }))}>{label}{active ? sort.dir === 1 ? <ArrowDown size={12} /> : <ArrowUp size={12} /> : null}</button>;
  };
  const saveName = async () => {
    if (!organisationId || !workspaceId || !draftName.trim() || saving) return;
    setSaving(true); setSaveError("");
    try {
      await setDoc(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "PeopleLists", listId), { name: draftName.trim(), updatedAt: serverTimestamp() }, { merge: true });
      setRenaming(false);
    } catch (e) { console.error("[People] List rename failed", e); setSaveError("Could not save the name. Try again."); }
    finally { setSaving(false); }
  };

  return (
    <div className="ex-page">
      <style>{PV_CSS + EX_CSS + AU_CSS + PP_CSS + LISTS_CSS}</style>
      <div className="ex-header pl-pageHeader">
        <div className="pl-headCopy">
          <Link className="pl-back" href={linkTo("/people")}><ArrowLeft size={14} /> Lists</Link>
          <h1 className="ex-title">{isLoading ? "Loading list…" : title}</h1>
          {!isLoading && info.identity ? (
            <p className="pl-headerMeta">
              {info.identity.kind === "import" ? "Spreadsheet import" : info.identity.kind === "discovery" ? "LinkedIn discovery" : "Contact list"}
              {info.importedAt ? <><span aria-hidden="true">·</span> Imported {stamp(info.importedAt)}</> : null}
            </p>
          ) : null}
        </div>
        <div className="pp-actions">
          <button type="button" className="ex-ghostBtn" onClick={() => { setDraftName(title); setRenaming(true); setSaveError(""); }} disabled={!info.identity}><Pencil size={14} /> Rename</button>
          <div className="pl-importAction" ref={importMenuRef}>
            <button type="button" className="ex-ghostBtn" aria-label="Import contacts" aria-haspopup="menu" aria-expanded={importMenuOpen} disabled={!info.identity}
              onClick={() => setImportMenuOpen((v) => !v)}>
              <Upload size={14} /> Import <ChevronDown size={13} />
            </button>
            {importMenuOpen ? <div className="pl-importDropdown" role="menu" aria-label="Import options">
              <button type="button" role="menuitem" onClick={() => { setImportMenuOpen(false); setImportMode("enrich"); }}>
                <strong>Update this list</strong><span>Match by email and fill missing details</span>
              </button>
              <button type="button" role="menuitem" onClick={() => { setImportMenuOpen(false); setImportMode("add"); }}>
                <strong>Import new list</strong><span>Upload contacts as a separate list</span>
              </button>
            </div> : null}
          </div>
          <button type="button" className="ex-ghostBtn" onClick={exportCsv} disabled={!rows.length}><Download size={14} /> Export</button>
        </div>
      </div>
      <main className="ex-main pl-main">
        {!isLoading && !info.identity ? <div className="ex-card pl-empty">This list has no contacts or could not be found. <Link href={linkTo("/people")} className="au-link">Back to People</Link></div> : (
          <>
            <div className="pl-overview" aria-label="Contact list summary">
              <div className="pl-summaryMetrics">
                {[
                  ["Contacts", info.people.length], ["Reached", info.reached], ["Replied", info.replied], ["Interested", info.interested],
                ].map(([label, count]) => (
                  <div key={label} className="pl-summaryMetric">
                    <strong>{isLoading ? "–" : Number(count).toLocaleString("en-US")}</strong>
                    <span>{label}</span>
                  </div>
                ))}
              </div>
              <button type="button" className="pl-detailsToggle" aria-expanded={detailsOpen} aria-controls="pl-list-metadata" onClick={() => setDetailsOpen((v) => !v)}>
                List details <ChevronRight size={15} className={detailsOpen ? "is-open" : ""} />
              </button>
            </div>
            {detailsOpen ? (
              <section id="pl-list-metadata" className="pl-expandedDetails" aria-label="List details">
                <div className="pl-facts">
                  <div><span>Source</span><strong>{info.identity?.kind === "import" ? "Spreadsheet import" : info.identity?.kind === "discovery" ? "Bantico discovery" : "Unassigned"}</strong></div>
                  <div><span>Imported</span><strong>{info.importedAt ? stamp(info.importedAt) : "–"}</strong></div>
                  <div><span>With email</span><strong>{info.people.filter((p) => Boolean(p.email)).length.toLocaleString("en-US")}</strong></div>
                  <div><span>LinkedIn profiles</span><strong>{info.people.filter((p) => Boolean(p.linkedin)).length.toLocaleString("en-US")}</strong></div>
                </div>
                <div className="pl-linkedExperiments">
                  <span>Experiments</span>
                  {info.experiments.length ? info.experiments.map((e) => (
                    <Link key={e.id} className="pl-experimentLink" href={linkTo(`/reports/${encodeURIComponent(e.id)}`)}>{e.name}<ChevronRight size={13} /></Link>
                  )) : <strong>Not linked to an experiment</strong>}
                </div>
              </section>
            ) : null}
            <section className="ex-card" aria-label="List contacts">
              <div className="ex-filterBar">
                <span className="ex-count">{isLoading ? "Loading…" : `${rows.length.toLocaleString("en-US")} people`}</span>
                <div className="ex-spacer" />
                <label className="ex-search"><Search size={14} /><input aria-label="Search list contacts" placeholder="Search name, company, email…" value={search} onChange={e => setSearch(e.target.value)} /></label>
              </div>
              <div className="pl-filterLine" aria-label="Filter list contacts">
                <div className="pl-filterAnchor">
                  <button type="button" className={`pl-filterButton${near ? " is-selected" : ""}`} aria-expanded={nearOpen} onClick={() => { setNearOpen(!nearOpen); setIndustryOpen(false); }}><MapPin size={14}/>{near || "Near location"}<ChevronDown size={13}/></button>
                  {nearOpen ? <div className="pl-filterFlyout" role="group" aria-label="Location filter">
                    <label>City, state or ZIP code (United States)</label>
                    <input value={nearDraft} onChange={e => setNearDraft(e.target.value)} placeholder="Cedar Grove, NJ or 07009" />
                    <label>Within distance (straight-line miles)</label>
                    <div className="pl-distanceChoices">{[10,25,50,100].map(n => <button key={n} type="button" className={radius === n ? "is-active" : ""} onClick={() => setRadius(n)}>{n} mi</button>)}</div>
                    <div className="pl-filterActions"><button type="button" onClick={() => { setNear(""); setNearDraft(""); setSort({ key: "lastAt", dir: 1 }); setNearOpen(false); }}>Clear</button><button type="button" className="is-primary" onClick={() => { setNear(nearDraft.trim()); setSort({ key: nearDraft.trim() ? "distance" : "lastAt", dir: 1 }); setNearOpen(false); }}>Apply</button></div>
                  </div> : null}
                </div>
                <div className="pl-filterAnchor">
                  <button type="button" className={`pl-filterButton${industryTerms.length ? " is-selected" : ""}`} aria-expanded={industryOpen} onClick={() => { setIndustryOpen(!industryOpen); setNearOpen(false); }}><SlidersHorizontal size={14}/>{industryTerms.length ? `Industry (${industryTerms.length})` : "Industry"}<ChevronDown size={13}/></button>
                  {industryOpen ? <div className="pl-filterFlyout pl-industryFlyout" role="group" aria-label="Industry filter">
                    <label className="pl-industrySearch" htmlFor="pl-industry-query">
                      <Search size={14} strokeWidth={1.8} aria-hidden="true" />
                      <input id="pl-industry-query" value={industryDraft} onChange={e => setIndustryDraft(e.target.value)}
                        placeholder="Search industries" autoComplete="off" aria-label="Search industries in this list" />
                      {industryDraft ? <button type="button" aria-label="Clear industry search" onClick={() => setIndustryDraft("")}><X size={13}/></button> : null}
                    </label>
                    <div className="pl-industryOptions" role="group" aria-label="Industries available in this list">
                      {visibleIndustries.map(({ name, count }) => {
                        const checked = industryTerms.some(term => term.toLocaleLowerCase() === name.toLocaleLowerCase());
                        return <button type="button" key={name} className={`pl-industryOption${checked ? " is-checked" : ""}`}
                          aria-pressed={checked} onClick={() => toggleIndustry(name)}>
                          <span className="pl-industryCheckbox" aria-hidden="true">{checked ? <Check size={13} strokeWidth={2.5}/> : null}</span>
                          <span className="pl-industryName">{name}</span>
                          <span className="pl-industryCount">{count.toLocaleString("en-US")}</span>
                        </button>;
                      })}
                      {!visibleIndustries.length ? <div className="pl-industryEmpty">
                        {industryOptions.length ? "No industries match your search." : "No industry values in this filtered list."}
                      </div> : null}
                    </div>
                    <div className="pl-industryFooter">
                      <span>{industryTerms.length ? `${industryTerms.length} selected` : `${industryOptions.length} categories in this selection`}</span>
                      {industryTerms.length ? <button type="button" onClick={() => setIndustryTerms([])}>Clear</button> : null}
                    </div>
                  </div> : null}
                </div>
                <button type="button" className={`pl-filterButton${emailOnly ? " is-selected" : ""}`} aria-pressed={emailOnly} onClick={() => setEmailOnly(!emailOnly)}>Has email</button>
                <button type="button" className={`pl-filterButton${uncontactedOnly ? " is-selected" : ""}`} aria-pressed={uncontactedOnly} onClick={() => setUncontactedOnly(!uncontactedOnly)}>Not contacted</button>
                {(near || industryTerms.length || emailOnly || uncontactedOnly) ? <button type="button" className="pl-clearFilters" onClick={() => { setNear(""); setNearDraft(""); setSort({ key: "lastAt", dir: 1 }); setIndustryTerms([]); setIndustryDraft(""); setEmailOnly(false); setUncontactedOnly(false); }}>Clear all</button> : null}
                <span className="pl-filterSpacer"/>
                <button type="button" className="pl-saveAudience" disabled={!rows.length || Boolean(near && (!center || nearError))} onClick={() => { setAudienceName(`${title} · ${near ? `near ${near}` : industryTerms.length ? industryTerms.join(" + ") : "Filtered"}`); setSaveAudienceOpen(true); }}><Save size={13}/> Save audience</button>
              </div>
              {near ? <div className="pl-filterNote" role="status">{nearError || (!center ? "Loading ZIP locations…" : `${rows.length.toLocaleString("en-US")} within ${radius} miles of ${near} · ZIP center estimates, not driving distance. ${locationDataCount.toLocaleString("en-US")} / ${info.people.length.toLocaleString("en-US")} contacts have city/state or ZIP fields.`)}</div> : null}
              {audienceNotice ? <div className="pl-filterNote" role="status">{audienceNotice}</div> : null}
              {savedAudiences.length ? <div className="pl-savedViews"><span>Saved audiences</span>{savedAudiences.map(item => <button key={item.id} type="button" onClick={() => loadAudience(item)}>{item.name}</button>)}</div> : null}
              <div className="ex-table" role="table" aria-label="Contacts in list">
                <div className="ex-tr pp-tr ex-head" role="row">
                  {header("name", "Name")}
                  <span role="columnheader" className="ex-th is-static">Company</span>
                  <span role="columnheader" className="ex-th is-static">Email</span>
                  {header("stage", "Status")}
                  <span role="columnheader" className="ex-th is-static">Experiment</span>
                  <span role="columnheader" className="ex-th is-static">Channel</span>
                  {header("lastAt", "Last activity")}
                </div>
                {rows.slice(0,shown).map(p => (
                  <button key={p.id} type="button" role="row" className="ex-tr pp-tr au-rowBtn" onClick={() => setOpenId(p.id)}>
                    <span role="cell" className="pp-person"><Avatar name={p.name} src={p.avatar} /><span className="ex-name"><span className="ex-nameText pp-link">{p.name}</span><span className="ex-sub">{p.headline || "–"}</span></span></span>
                    <span role="cell" className="pp-cell">{p.company || "–"}{p.distanceMiles !== undefined ? <small className="pl-distanceText">{p.distanceMiles.toFixed(1)} mi away</small> : null}</span>
                    <span role="cell" className="pp-cell">{p.email || "–"}</span>
                    <span role="cell"><span className={`ex-verdict ${STAGE[p.stage].tone}`}>{STAGE[p.stage].label}</span></span>
                    <span role="cell" className="pp-cell">{p.experimentName || "–"}</span>
                    <span role="cell" className="pp-cell">{p.channels.join(", ") || "–"}</span>
                    <span role="cell" className="pp-cell pp-muted">{ago(p.lastAt)}</span>
                  </button>
                ))}
                {!isLoading && !rows.length ? <div className="pl-empty">No contacts match this search.</div> : null}
                {rows.length > shown ? <div className="pp-more"><button type="button" className="ex-ghostBtn" onClick={() => setShown(n => n + PAGE)}>Show {Math.min(PAGE, rows.length - shown)} more</button><span className="pp-muted">{shown} of {rows.length.toLocaleString("en-US")}</span></div> : null}
              </div>
            </section>
          </>
        )}
      </main>
      {saveAudienceOpen ? <div className="pl-modalBack" onMouseDown={e => { if (e.target === e.currentTarget && !savingAudience) setSaveAudienceOpen(false); }}>
        <form className="pl-modal" onSubmit={e => { e.preventDefault(); void saveFilteredAudience(); }}>
          <h2>Save filtered audience</h2>
          <p>Save these {rows.length.toLocaleString("en-US")} contact IDs for an Outreach Agent. Saving does not send emails or connect the audience to an agent.</p>
          <label className="pl-formLabel">Audience name</label>
          <input autoFocus className="pl-input" value={audienceName} maxLength={80} onChange={e => setAudienceName(e.target.value)} required/>
          <div className="pl-modalActions"><button type="button" className="ex-ghostBtn" onClick={() => setSaveAudienceOpen(false)} disabled={savingAudience}>Cancel</button><button type="submit" className="ex-newBtn" disabled={savingAudience || !audienceName.trim()}>{savingAudience ? "Saving…" : "Save audience"}</button></div>
        </form>
      </div> : null}
      <ImportModal
        open={importMode !== null}
        onClose={() => setImportMode(null)}
        orgId={organisationId || ""}
        wsId={workspaceId || ""}
        uid={user?.uid || ""}
        initialMode={importMode || "add"}
        targetListName={importMode === "enrich" ? title : undefined}
        existing={importMode === "enrich" ? info.source : (leads || [])}
        experiments={(agents || []).filter(a => a.deleted !== true && a.archived !== true && text(a.type).toLowerCase() === "icp")
          .map(a => ({ id: String(a.id), name: text(a.name) || text(a.marketName) || "Untitled experiment", email: Array.isArray(a.sources) && a.sources.includes("email") }))}
      />
      {renaming ? <div className="pl-modalBack" onMouseDown={e => { if (e.target === e.currentTarget && !saving) setRenaming(false); }}>
        <form className="pl-modal" onSubmit={e => { e.preventDefault(); void saveName(); }}>
          <h2>Rename list</h2><p>The new name will appear on the People card and this detail page.</p>
          <input autoFocus className="pl-input" value={draftName} maxLength={80} aria-label="List name" onChange={e => setDraftName(e.target.value)} />
          {saveError ? <p className="pl-error" role="alert">{saveError}</p> : null}
          <div className="pl-modalActions"><button type="button" className="ex-ghostBtn" onClick={() => setRenaming(false)} disabled={saving}>Cancel</button><button type="submit" className="ex-newBtn" disabled={saving || !draftName.trim()}>{saving ? "Saving…" : "Save name"}</button></div>
        </form>
      </div> : null}
      {open ? <div className="au-overlay" onMouseDown={e => { if (e.target === e.currentTarget) setOpenId(null); }}>
        <aside className="au-panel" role="dialog" aria-modal="true" aria-labelledby="pl-person-title">
          <div className="au-panelHead"><div><h2 className="au-panelTitle" id="pl-person-title">{open.name}</h2><p className="pp-headline">{open.headline}</p></div><button type="button" className="au-x" aria-label="Close" onClick={() => setOpenId(null)}><X size={18} /></button></div>
          <div className="au-actions"><span className={`ex-verdict ${STAGE[open.stage].tone}`}>{STAGE[open.stage].label}</span>{open.linkedin ? <a href={open.linkedin} target="_blank" rel="noreferrer" className="au-pill">LinkedIn <ExternalLink size={12} /></a> : null}</div>
          <section className="au-section"><h3 className="au-h3">Properties</h3><div className="au-def">{[
            ["Company",open.company],["Email",open.email],["Location",open.location],["Street",open.streetAddress],["ZIP",open.postalCode],["Industry",open.industry],["List",title],["Experiment",open.experimentName],["Channels",open.channels.join(", ")],
          ].map(([k,v]) => <div className="au-defRow" key={k}><span>{k}</span><span className="pp-val">{v || "–"}</span></div>)}</div></section>
          <section className="au-section"><h3 className="au-h3">Activity</h3>{open.events.length ? <ol className="pp-timeline">{open.events.map((event,i) => <li key={`${event.label}-${i}`}><span className="pp-dot" /><span className="pp-event">{event.label}</span><span className="pp-muted">{stamp(event.at)}</span></li>)}</ol> : <p className="ex-sub">No activity yet.</p>}</section>
          {open.experimentId ? <Link className="au-link au-people" href={linkTo(`/reports/${encodeURIComponent(open.experimentId)}`)}>Open experiment report <ChevronRight size={14} /></Link> : null}
        </aside>
      </div> : null}
    </div>
  );
}


/* Inline original People CSS. No extra stylesheet files required. */
// The exact styles from the supplied People page, extracted without redesign.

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

const PV_CSS = `
.pv { width: min(720px, 100%); margin-top: 40px; border: 1px solid #e9e9e9; border-bottom: 0; border-radius: 12px 12px 0 0; background: #fff; box-shadow: 0 0 0 6px rgba(120,86,255,.04), 0 18px 40px -12px rgba(120,86,255,.22); text-align: left; -webkit-mask-image: linear-gradient(#000 45%, transparent 98%); mask-image: linear-gradient(#000 45%, transparent 98%); pointer-events: none; user-select: none; }
.pv-bar1 { display: flex; align-items: center; gap: 6px; padding: 10px 14px; border-bottom: 1px solid #f0f0f0; }
.pv-count { margin-right: 6px; font-size: 11px; font-weight: 600; color: #2a2a2f; }
.pv-filter { display: inline-flex; align-items: center; gap: 3px; height: 20px; padding: 0 7px; border: 1px solid #e9e9e9; border-radius: 4px; font-size: 10px; font-weight: 500; color: #2a2a2f; }
.pv-search { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; width: 120px; height: 20px; padding: 0 7px; border-radius: 4px; background: #f6f6f6; font-size: 10px; color: #8f8f91; }
.pv-row { display: grid; align-items: center; gap: 12px; min-height: 40px; padding: 0 14px; border-bottom: 1px solid #f4f4f4; font-size: 11px; color: #626266; }
.pv-head { min-height: 30px; font-size: 10px; font-weight: 600; color: #2a2a2f; }
.pv-first { color: #4f44e0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pv-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pv-chip { display: inline-flex; align-items: center; height: 17px; padding: 0 6px; border-radius: 3px; font-size: 10px; font-weight: 500; }
.pv-chip.is-win { background: #e7f5ee; color: #217d57; }
.pv-chip.is-promising { background: #edecfc; color: #463dbb; }
.pv-chip.is-weak { background: #fdeeea; color: #bc452d; }
.pv-chip.is-early { background: #f6f6f6; color: #626266; }
.pv-barCell { display: flex; align-items: center; gap: 6px; }
.pv-num { width: 30px; color: #2a2a2f; font-variant-numeric: tabular-nums; }
.pv-bar { flex: 1; height: 5px; border-radius: 3px; background: #f0f0f0; overflow: hidden; }
.pv-bar i { display: block; height: 100%; border-radius: 3px; background: #7856FF; }
.pv-person { display: flex; align-items: center; gap: 8px; min-width: 0; }
.pv-avatar { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 999px; color: #fff; font-size: 10px; font-weight: 600; }
.pv-personText { display: flex; flex-direction: column; min-width: 0; }
.pv-personText b { font-weight: 600; color: #2a2a2f; }
.pv-personText span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;

const AU_CSS = `
.au-tabs { display: flex; gap: 24px; margin-bottom: 16px; border-bottom: 1px solid #e9e9e9; }
.au-tab { position: relative; display: inline-flex; align-items: center; gap: 6px; padding: 0 0 10px; border: 0; background: transparent; color: #626266; font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; }
.au-tab:hover { color: #2a2a2f; }
.au-tab span { display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 4px; background: #f6f6f6; color: #626266; font-size: 12px; }
.au-tab.is-active { color: #4f44e0; }
.au-tab.is-active span { background: #edecfc; color: #4f44e0; }
.au-tab.is-active::after { content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; border-radius: 2px; background: #4f44e0; }

.au-tr { grid-template-columns: minmax(260px, 2.6fr) 96px 90px 100px 96px minmax(180px, 1.6fr) 110px; min-width: 1000px; }
.au-rowBtn { width: 100%; border: 0; border-bottom: 1px solid #e9e9e9; background: transparent; font: inherit; text-align: left; cursor: pointer; }
.au-msg { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: #626266; }
.au-sg { grid-template-columns: minmax(220px, 1.6fr) minmax(240px, 2.4fr) minmax(160px, 1.4fr) 150px; min-width: 900px; min-height: 64px; padding-top: 10px; padding-bottom: 10px; }
.au-sg.ex-head { min-height: 0; height: 40px; padding-top: 0; padding-bottom: 0; }
.au-why { font-size: 13px; line-height: 18px; color: #626266; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.au-act { display: flex; justify-content: flex-end; }
.au-pill { display: inline-flex; align-items: center; height: 30px; padding: 0 12px; border-radius: 6px; background: #f6f6f6; color: #2a2a2f; font-size: 13px; font-weight: 500; text-decoration: none; white-space: nowrap; transition: background .12s; }
.au-pill:hover { background: #ececec; }
.au-link { color: #4f44e0; font-weight: 500; text-decoration: none; }
button.au-pill { border: 0; font-family: inherit; cursor: pointer; }
.au-link:hover { text-decoration: underline; }

.au-overlay { position: fixed; inset: 0; z-index: 110; display: flex; justify-content: flex-end; background: rgba(42,42,47,.18); animation: au-fade .15s ease both; }
.au-panel { display: flex; flex-direction: column; gap: 20px; width: min(520px, 100vw); height: 100%; overflow-y: auto; padding: 24px; box-sizing: border-box; background: #fff; box-shadow: 0 4px 10px rgba(55,56,60,.16), 0 0 2px rgba(55,56,60,.48); animation: au-in .22s cubic-bezier(.16,1,.3,1) both; color: #2a2a2f; }
.au-panelHead { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.au-panelHead > div { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; min-width: 0; }
.au-panelTitle { margin: 0; font-size: 20px; line-height: 26px; font-weight: 600; }
.au-x { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border: 0; border-radius: 6px; background: transparent; color: #8f8f91; cursor: pointer; }
.au-x:hover { background: #f6f6f6; color: #2a2a2f; }
.au-stats { display: grid; grid-template-columns: repeat(3, 1fr); border: 1px solid #e9e9e9; border-radius: 8px; }
.au-stats > div { display: flex; flex-direction: column; gap: 4px; padding: 12px 14px; }
.au-stats > div + div { border-left: 1px solid #e9e9e9; }
.au-stats span { font-size: 12px; color: #626266; }
.au-stats strong { font-size: 20px; line-height: 24px; font-weight: 600; font-variant-numeric: tabular-nums; }
.au-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.au-section { display: flex; flex-direction: column; gap: 10px; }
.au-sectionHead { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.au-h3 { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 15px; font-weight: 600; }
.au-count { display: inline-flex; height: 18px; align-items: center; padding: 0 6px; border-radius: 4px; background: #f6f6f6; color: #626266; font-size: 12px; font-weight: 500; }
.au-def { display: flex; flex-direction: column; border-top: 1px solid #f0f0f0; }
.au-defRow { display: grid; grid-template-columns: 110px 1fr; gap: 12px; padding: 9px 0; border-bottom: 1px solid #f0f0f0; font-size: 13px; }
.au-defRow > span:first-child { color: #626266; padding-top: 3px; }
.au-chips { display: flex; flex-wrap: wrap; gap: 4px; }
.au-seg { display: inline-flex; padding: 2px; border-radius: 6px; background: #f6f6f6; }
.au-seg button { height: 26px; padding: 0 10px; border: 0; border-radius: 5px; background: transparent; color: #626266; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
.au-seg button.is-on { background: #fff; color: #2a2a2f; box-shadow: 0 1px 2px rgba(0,0,0,.08); }
.au-mini { border-top: 1px solid #e9e9e9; }
.au-miniTr { display: grid; grid-template-columns: 1fr 64px 64px 64px; gap: 8px; align-items: center; min-height: 36px; border-bottom: 1px solid #f0f0f0; font-size: 13px; }
.au-miniTr > span:not(:first-child) { text-align: right; font-variant-numeric: tabular-nums; }
.au-miniHead { min-height: 32px; color: #626266; font-weight: 500; font-size: 12px; }
.au-ellipsis { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.au-empty { margin: 0; }
.au-expList { display: flex; flex-direction: column; border-top: 1px solid #e9e9e9; }
.au-exp { display: grid; grid-template-columns: 1fr 64px 92px; align-items: center; gap: 10px; min-height: 52px; padding: 6px 4px; border-bottom: 1px solid #f0f0f0; color: inherit; text-decoration: none; }
.au-exp:hover { background: #f6f6f6; }
.au-exp .ex-verdict { justify-self: end; }
.au-people { display: inline-flex; align-items: center; gap: 2px; font-size: 14px; }
@keyframes au-fade { from { opacity: 0; } }
@keyframes au-in { from { transform: translateX(24px); opacity: 0; } }
@media (max-width: 760px) { .au-panel { padding: 18px 16px; } .au-defRow { grid-template-columns: 1fr; gap: 4px; } }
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

/* Inline list/card/detail CSS, following existing People styles. */
const LISTS_CSS = `
.pl-importAction { position:relative; }
.pl-importDropdown { position:absolute; z-index:80; top:calc(100% + 6px); right:0; width:240px; padding:5px; border:1px solid #e9e9e9; border-radius:8px; background:#fff; box-shadow:0 4px 10px rgba(55,56,60,.16),0 0 2px rgba(55,56,60,.28); }
.pl-importDropdown button { width:100%; padding:10px 12px; display:flex; flex-direction:column; gap:4px; border:0; border-radius:5px; background:transparent; color:#2a2a2f; text-align:left; font:inherit; cursor:pointer; }
.pl-importDropdown button:hover, .pl-importDropdown button:focus-visible { background:#f6f6f6; }
.pl-importDropdown strong { font-size:13px; font-weight:500; }
.pl-importDropdown span { color:#8f8f91; font-size:12px; }

/* Reuse the existing Mixpanel-inspired palette; filters live directly inside the list card. */
.pl-main .ex-card { overflow: visible; }
.pl-main .ex-card .ex-table { overflow-x: auto; }
.pl-filterLine { display:flex; align-items:center; flex-wrap:wrap; gap:8px; padding:10px 20px; border-bottom:1px solid #e9e9e9; }
.pl-filterAnchor { position:relative; }
.pl-filterButton { display:inline-flex; align-items:center; gap:7px; min-height:32px; max-width:280px; padding:0 10px; border:1px solid #e9e9e9; border-radius:6px; background:#f6f6f6; color:#626266; font:inherit; font-size:13px; cursor:pointer; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.pl-filterButton:hover, .pl-filterButton.is-selected { background:#e9e9e9; color:#2a2a2f; border-color:#e9e9e9; }
.pl-filterFlyout { position:absolute; top:calc(100% + 6px); left:0; z-index:15; width:300px; padding:16px; border-radius:9px; box-sizing:border-box; background:#fff; box-shadow:0 4px 10px #37383c29,0 0 2px #37383c7a; display:flex; flex-direction:column; gap:10px; }
.pl-filterFlyout label, .pl-formLabel { color:#626266; font-size:12px; font-weight:500; }
.pl-filterFlyout input { width:100%; height:36px; padding:0 10px; border:1px solid #e9e9e9; border-radius:6px; outline:none; font:inherit; font-size:13px; box-sizing:border-box; }
.pl-filterFlyout input:focus { border-color:#4f44e0; }
.pl-distanceChoices { display:flex; gap:6px; }
.pl-distanceChoices button { flex:1; padding:7px 4px; border:1px solid transparent; border-radius:6px; background:#f6f6f6; color:#626266; font:inherit; font-size:12px; cursor:pointer; }
.pl-distanceChoices button.is-active { border-color:#2a2a2f; color:#2a2a2f; background:#f6f6f6; }
.pl-filterActions { display:flex; justify-content:flex-end; gap:8px; padding-top:5px; }
.pl-filterActions button { border:0; padding:7px 12px; border-radius:6px; color:#2a2a2f; background:#f6f6f6; font:inherit; font-size:13px; cursor:pointer; }
.pl-filterActions button.is-primary { color:#fff; background:#4f44e0; }
.pl-filterSpacer { flex:1; }
.pl-clearFilters { border:0; background:none; color:#626266; font:inherit; font-size:12px; cursor:pointer; }
.pl-saveAudience { display:inline-flex; gap:6px; align-items:center; height:32px; padding:0 12px; border:0; border-radius:6px; background:#7856FF; color:#fff; font:inherit; font-size:13px; cursor:pointer; white-space:nowrap; }
.pl-saveAudience:disabled { opacity:.45; cursor:not-allowed; }
.pl-filterNote { padding:8px 20px; border-bottom:1px solid #e9e9e9; font-size:12px; color:#626266; line-height:18px; }
.pl-savedViews { display:flex; align-items:center; gap:7px; flex-wrap:wrap; padding:8px 20px; border-bottom:1px solid #e9e9e9; font-size:12px; color:#8f8f91; }
.pl-savedViews button { padding:5px 8px; border:1px solid #e9e9e9; border-radius:5px; background:#fff; color:#4f44e0; font:inherit; font-size:12px; cursor:pointer; }
.pl-distanceText { display:block; color:#8f8f91; font-size:11px; line-height:17px; }
@media(max-width:760px){ .pl-filterLine{padding:10px 12px;} .pl-filterFlyout{left:0;max-width:calc(100vw - 60px);} }


/* Clean checkbox dropdown; choices come solely from the current list data. */
.pl-industryFlyout { width:270px; max-width:calc(100vw - 40px); padding:6px; gap:0; border:1px solid #e9e9e9; border-radius:9px; box-shadow:0 4px 10px #37383c29,0 0 2px #37383c7a; }
.pl-industrySearch { display:flex; align-items:center; gap:7px; padding:2px 8px 6px; color:#8f8f91; border-bottom:1px solid #e9e9e9; }
.pl-industryFlyout .pl-industrySearch input { min-width:0; flex:1; height:32px; border:0; border-radius:0; background:transparent; outline:none; padding:0; font-size:13px; color:#2a2a2f; box-shadow:none; }
.pl-industryFlyout .pl-industrySearch input:focus { border:0; outline:none; box-shadow:none; }
.pl-industrySearch button { display:inline-flex; align-items:center; justify-content:center; width:22px; height:22px; border:0; background:transparent; color:#8f8f91; cursor:pointer; }
.pl-industryOptions { display:flex; flex-direction:column; max-height:min(324px,48vh); overflow-y:auto; padding:5px 0; }
.pl-industryOption { display:flex; align-items:center; gap:9px; width:100%; min-height:33px; border:0; border-radius:5px; padding:6px 8px; background:#fff; color:#2a2a2f; text-align:left; font:inherit; font-size:13px; cursor:pointer; }
.pl-industryOption:hover, .pl-industryOption.is-checked { background:#f6f6f6; }
.pl-industryOption:focus-visible { outline:1px solid #2a2a2f; outline-offset:-1px; }
.pl-industryCheckbox { display:inline-flex; flex:none; width:16px; height:16px; align-items:center; justify-content:center; box-sizing:border-box; border:1px solid #a8a8ab; border-radius:3px; background:#fff; color:#fff; }
.pl-industryOption.is-checked .pl-industryCheckbox { background:#2a2a2f; border-color:#2a2a2f; }
.pl-industryName { min-width:0; flex:1; overflow-wrap:anywhere; }
.pl-industryCount { flex:none; font-size:11px; color:#8f8f91; font-variant-numeric:tabular-nums; }
.pl-industryEmpty { color:#8f8f91; font-size:12px; padding:10px 8px; }
.pl-industryFooter { display:flex; justify-content:space-between; align-items:center; min-height:30px; gap:8px; border-top:1px solid #e9e9e9; padding:5px 8px 2px; font-size:11px; color:#8f8f91; }
.pl-industryFooter button { background:transparent; border:0; padding:5px; font:inherit; font-size:12px; color:#626266; cursor:pointer; }
.pl-industryFooter button:hover { color:#2a2a2f; }

/* Compact list detail header: contacts are the focus, metadata stays optional. */
.pl-pageHeader { padding-top: 24px; padding-bottom: 15px; align-items: flex-end; }
.pl-headCopy { display: flex; flex-direction: column; min-width: 0; gap: 3px; }
.pl-pageHeader .pl-back { margin-bottom: 7px; width: fit-content; }
.pl-pageHeader .ex-title { max-width: 100%; overflow-wrap: anywhere; font-size: 22px; line-height: 29px; }
.pl-headerMeta { margin: 2px 0 0; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; color: #8f8f91; font-size: 12px; }
.pl-overview { display: flex; justify-content: space-between; align-items: center; gap: 18px; margin-bottom: 15px; padding: 13px 0 12px; border-bottom: 1px solid #e9e9e9; }
.pl-summaryMetrics { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 0; min-width: 0; }
.pl-summaryMetric { display: flex; align-items: baseline; gap: 6px; padding: 0 18px; border-right: 1px solid #e9e9e9; white-space: nowrap; }
.pl-summaryMetric:first-child { padding-left: 0; }
.pl-summaryMetric:last-child { border-right: 0; }
.pl-summaryMetric strong { color: #2a2a2f; font-size: 17px; line-height: 22px; font-weight: 600; font-variant-numeric: tabular-nums; }
.pl-summaryMetric span { color: #8f8f91; font-size: 12px; }
.pl-detailsToggle { display: inline-flex; align-items: center; gap: 5px; flex: none; border: 0; border-radius: 6px; background: transparent; color: #626266; font: inherit; font-size: 13px; cursor: pointer; padding: 7px 6px; }
.pl-detailsToggle:hover { background: #f6f6f6; color: #2a2a2f; }
.pl-detailsToggle svg { transition: transform .15s; }
.pl-detailsToggle svg.is-open { transform: rotate(90deg); }
.pl-expandedDetails { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 20px 28px; margin: 0 0 16px; padding: 16px 18px; border: 1px solid #e9e9e9; border-radius: 8px; background: #fff; }
.pl-facts { display: grid; flex: 2 1 480px; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 14px 24px; }
.pl-facts > div { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.pl-facts span, .pl-linkedExperiments > span { color: #8f8f91; font-size: 12px; }
.pl-facts strong, .pl-linkedExperiments strong { overflow-wrap: anywhere; font-size: 13px; font-weight: 500; color: #2a2a2f; }
.pl-linkedExperiments { display: flex; flex: 1 1 220px; flex-direction: column; align-items: flex-start; gap: 8px; }
.pl-experimentLink { display: inline-flex; align-items: center; gap: 3px; color: #4f44e0; text-decoration: none; font-size: 13px; }
.pl-experimentLink:hover { text-decoration: underline; }
.pl-main .ex-card .ex-filterBar { min-height: 54px; padding-top: 9px; padding-bottom: 9px; }
@media (max-width: 900px) { .pl-overview { align-items: flex-start; } .pl-summaryMetric { padding-left: 12px; padding-right: 12px; } }
@media (max-width: 760px) { .pl-pageHeader { align-items: flex-start; gap: 12px; } .pl-overview { flex-wrap: wrap; } .pl-summaryMetric:nth-child(3) { padding-left: 0; } .pl-summaryMetric:nth-child(2) { border-right: 0; } .pl-expandedDetails { padding: 12px; } .pl-facts { grid-template-columns: 1fr 1fr; } }

/* Additional list presentation reuses the supplied People card, filter, and typography tokens. */
.pl-section { margin-bottom: 26px; }
.pl-heading { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.pl-heading h2 { margin: 0; font-size: 16px; line-height: 22px; font-weight: 600; color: #2a2a2f; }
.pl-grid { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 12px; }
.pl-card { position: relative; display: flex; flex-direction: column; min-width: 0; padding: 16px 18px; border: 1px solid #e9e9e9; border-radius: 10px; background: #fff; color: #2a2a2f; }
.pl-card:hover { border-color: #d9d4ff; }
.pl-cardLink { display: flex; flex: 1; flex-direction: column; gap: 8px; min-width: 0; color: inherit; text-decoration: none; }
.pl-cardTop { display: flex; align-items: center; gap: 8px; color: #626266; font-size: 12px; }
.pl-cardTop svg { color: #7856FF; }
.pl-cardName { font-size: 15px; line-height: 21px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pl-cardCount { font-size: 24px; line-height: 30px; font-weight: 600; font-variant-numeric: tabular-nums; }
.pl-cardMeta { font-size: 12px; color: #8f8f91; }
.pl-cardBottom { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding-top: 10px; margin-top: 8px; border-top: 1px solid #f0f0f0; font-size: 12px; color: #626266; }
.pl-cardBottom button { padding: 4px 8px; border: 0; border-radius: 6px; background: #f6f6f6; font: inherit; font-size: 12px; color: #626266; cursor: pointer; }
.pl-cardBottom button:hover { background: #ececec; }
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
.pl-empty { font-size: 14px; color: #626266; padding: 22px 20px; }
@media (max-width: 1100px) { .pl-grid { grid-template-columns: repeat(2,minmax(0,1fr)); } .pl-detailGrid { grid-template-columns: 1fr; } }
@media (max-width: 760px) { .pl-grid, .pl-stats { grid-template-columns: 1fr; } .pl-detailHeading h1 { font-size: 22px; } }
`;
