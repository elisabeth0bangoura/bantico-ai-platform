"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, type DocumentData } from "firebase/firestore";
import { CircleFlag } from "react-circle-flags";
import {
  ArrowUpRight, ChevronDown, Clock3, MailCheck, MessageSquare,
  RefreshCw, Search, Send, UserMinus, UserRound, MapPin,
} from "lucide-react";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

// Match the Market Discovery page's rp-* layout and styling exactly.
// Events are derived only from recorded workspace lead fields.
type Kind = "Found" | "Excluded" | "Connection request" | "Message sent" | "Follow-up" | "Reply";
type Event = {
  id: string;
  leadId: string;
  kind: Kind;
  name: string;
  company: string;
  jobTitle: string;
  photos: string[];
  location: string;
  country: string;
  flag: string;
  platform: string;
  at: number;
  detail: string;
  url: string;
};

const str = (value: unknown) => typeof value === "string" ? value.trim() : "";
function timestamp(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value < 1e11 ? value * 1000 : value;
  if (typeof value === "string") return Date.parse(value) || 0;
  if (typeof value !== "object") return 0;
  const item = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
  if (typeof item.toMillis === "function") return item.toMillis();
  return Number(item.seconds ?? item._seconds ?? 0) * 1000;
}
const firstTime = (data: DocumentData, keys: string[]) =>
  keys.map(key => timestamp(data[key])).find(value => value > 0) || 0;

const COUNTRY_CODES: Record<string, string> = {
  "united states of america": "us", "united states": "us", "vereinigte staaten von amerika": "us", "vereinigte staaten": "us", usa: "us", us: "us",
  "united kingdom": "gb", "vereinigtes königreich": "gb", england: "gb", uk: "gb", gb: "gb",
  germany: "de", deutschland: "de", de: "de", france: "fr", frankreich: "fr", fr: "fr",
  canada: "ca", kanada: "ca", ca: "ca", australia: "au", australien: "au", au: "au",
  india: "in", indien: "in", in: "in", switzerland: "ch", schweiz: "ch", ch: "ch",
  austria: "at", österreich: "at", at: "at", netherlands: "nl", niederlande: "nl", nl: "nl",
  belgium: "be", belgien: "be", be: "be", spain: "es", spanien: "es", es: "es",
  italy: "it", italien: "it", it: "it", portugal: "pt", pt: "pt", sweden: "se", schweden: "se", se: "se",
  norway: "no", norwegen: "no", no: "no", denmark: "dk", dänemark: "dk", dk: "dk",
  finland: "fi", finnland: "fi", fi: "fi", ireland: "ie", irland: "ie", ie: "ie",
  poland: "pl", polen: "pl", pl: "pl", brazil: "br", brasilien: "br", br: "br",
  mexico: "mx", mexiko: "mx", mx: "mx", japan: "jp", jp: "jp",
  china: "cn", cn: "cn", singapore: "sg", singapur: "sg", sg: "sg",
  "united arab emirates": "ae", "vereinigte arabische emirate": "ae", uae: "ae", ae: "ae",
  "south africa": "za", südafrika: "za", za: "za", "south korea": "kr", südkorea: "kr", kr: "kr",
  "new zealand": "nz", neuseeland: "nz", nz: "nz",
};

function resolveFlag(countryOrLocation: string): string {
  const raw = countryOrLocation.toLocaleLowerCase().trim();
  if (!raw) return "";
  if (/^[a-z]{2}$/.test(raw)) return raw === "uk" ? "gb" : raw;
  if (COUNTRY_CODES[raw]) return COUNTRY_CODES[raw];
  // Recognize explicitly supplied country names at the end of a location.
  const ordered = Object.entries(COUNTRY_CODES).sort((a, b) => b[0].length - a[0].length);
  const suffix = ordered.find(([key]) => raw.endsWith(`, ${key}`) || raw.endsWith(` · ${key}`));
  if (suffix) return suffix[1];
  // LinkedIn often supplies only a city / metropolitan region, without country.
  // Recognize clearly identifiable US locations and US states (English + common
  // German translations). Do not guess from ambiguous single-place names.
  const u = raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const usStates = /\b(?:alabama|alaska|arizona|arkansas|california|kalifornien|colorado|connecticut|delaware|florida|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|south carolina|north dakota|south dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming)\b/;
  const usCities = /\b(?:seattle|sacramento|san francisco|san jose|los angeles|san diego|new york city|nyc|chicago|boston|philadelphia|austin|houston|dallas|denver|phoenix|orlando|miami|tampa|atlanta|salt lake city|washington d\.?c\.?|metropolregion new york|san francisco bay area)\b/;
  if (usStates.test(u) || usCities.test(u)) return "us";
  return "";
}

function extractLocation(data: DocumentData) {
  const geo = typeof data.geo === "object" && data.geo !== null ? data.geo : {};
  const loc = typeof data.location === "object" && data.location !== null ? data.location : {};
  const country = str(data.countryCode) || str(data.country) || str(data.countryName) ||
    str(data.locationCountry) || str(geo.country) || str(loc.country);
  const location = str(data.location) || str(data.city) || str(data.region) ||
    [str(loc.city), str(loc.region), country].filter(Boolean).join(", ") || country;
  const flag = resolveFlag(country) || resolveFlag(location);
  // The inferred country is a country, never the last city/region segment.
  const countryNames: Record<string, string> = { us: "United States", gb: "United Kingdom", de: "Germany", ca: "Canada", au: "Australia", fr: "France" };
  return { country: country || (flag ? countryNames[flag] || flag.toUpperCase() : ""), location, flag };
}

function leadEvents(id: string, data: DocumentData): Event[] {
  // Suppress records explicitly hidden from customer-facing activity.
  if (data.hiddenFromCustomer === true) return [];
  const name = str(data.fullName) || str(data.name) || str(data.displayName) ||
    [str(data.firstName), str(data.lastName)].filter(Boolean).join(" ") || "Unnamed prospect";
  const company = str(data.companyName) || str(data.company) || str(data.organizationName) ||
    str(data.currentRole?.company);
  const jobTitle = str(data.jobTitle) || str(data.currentRole?.position) ||
    str(data.currentRole?.role) || str(data.headline) || str(data.title);
  // LinkedIn discovery can preserve a photo in any of these stored fields.
  // Some saved public CDN URLs expire, so keep alternative URLs to try on error.
  let rawProvider: DocumentData = {};
  try { rawProvider = typeof data.rawProviderJson === "string" ? JSON.parse(data.rawProviderJson) : {}; }
  catch { /* Keep the fields that are available directly on this lead. */ }
  const profile = data.profile && typeof data.profile === "object" ? data.profile : {};
  const raw = data.unipileRawItem && typeof data.unipileRawItem === "object" ? data.unipileRawItem : {};
  const photos = Array.from(new Set([
    data.profilePictureUrl, data.avatarUrl, data.publicPictureUrl,
    data.profileImage, data.profilePicture, data.profilePhoto, data.profilePhotoUrl,
    data.profileImageUrl, data.imageUrl, data.pictureUrl, data.picture, data.photoUrl,
    data.unipileProfilePictureUrlLarge, data.unipileProfilePictureUrl,
    profile.picture, profile.pictureUrl, profile.profile_picture_url,
    raw.profile_picture_url_large, raw.public_picture_url_large,
    raw.profile_picture_url, raw.public_picture_url, raw.picture_url,
    raw.avatar_url, raw.profilePicture, raw.avatarUrl,
    rawProvider.profile_picture_url_large, rawProvider.public_picture_url_large,
    rawProvider.profile_picture_url, rawProvider.public_picture_url,
    rawProvider.picture_url, rawProvider.avatar_url,
    rawProvider.profilePicture, rawProvider.avatarUrl,
  ].map(str).filter(value => /^https?:\/\//i.test(value))));
  const platform = str(data.platform) || str(data.sourcePlatform) || str(data.source) ||
    (data.linkedinId || data.linkedinProfileUrl ? "LinkedIn" : data.email ? "Email" : "");
  const url = str(data.linkedinProfileUrl) || str(data.profileUrl) || str(data.url);
  const { country, location, flag } = extractLocation(data);
  const items: Event[] = [];
  function add(kind: Kind, at: number, detail: string) {
    if (!at || !Number.isFinite(at)) return;
    items.push({ id: `${id}:${kind}`, leadId: id, kind, name, company, jobTitle, photos, location, country, flag, platform, at, detail, url });
  }
  add("Found", firstTime(data, ["foundAt", "discoveredAt", "lastFoundAt", "createdAt"]), "Added to your prospect list");
  if (data.excluded === true || data.excludedFromOutreach === true || data.isRejected === true || data.rejected === true || data.removed === true) {
    add("Excluded", firstTime(data, ["excludedAt", "rejectedAt", "removedAt"]),
      str(data.exclusionReason) || str(data.rejectionReason) || str(data.removalReason) || "Removed from outreach");
  }
  add("Connection request", firstTime(data, ["linkedinInviteSentAt", "manualConnectionRequestSentAt", "connectionRequestSentAt"]), "LinkedIn connection request sent");
  // outreachSentAt can also represent an invitation. Never use it as evidence of a message.
  add("Message sent", firstTime(data, ["linkedinFirstMessageSentAt", "postAcceptanceMessageSentAt", "agentFirstMessageSentAt", "linkedinMessageSentAt", "messageSentAt", "lastOutgoingMessageAt"]), "First outreach message sent");
  add("Follow-up", firstTime(data, ["lastFollowUpSentAt", "followUpSentAt", "linkedinFollowUpSentAt", "secondMessageSentAt"]), "Follow-up message sent");
  add("Reply", firstTime(data, ["lastIncomingMessageAt", "lastReplyAt", "latestReplyAt", "repliedAt", "lastInboundAt"]), "Prospect replied");
  return items;
}

const FILTERS = ["Qualified", "Excluded", "All", "Connection request", "Message sent", "Follow-up", "Reply"] as const;
const dayLabel = (at: number) => new Date(at).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const shortTime = (at: number) => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const KIND_LABELS: Record<Kind, string> = {
  Found: "Prospect found", Excluded: "Excluded", "Connection request": "Request sent",
  "Message sent": "Message sent", "Follow-up": "Follow-up sent", Reply: "Replied",
};

function ProspectAvatar({ event }: { event: Event }) {
  const [failed, setFailed] = useState<string[]>([]);
  const photo = event.photos.find(url => !failed.includes(url));
  // Match the dashboard's SxTile: 40px neutral square, 24px circular photo.
  // Only render images provided by the stored prospect record.
  const firstInitial = event.name.trim().charAt(0).toUpperCase() || "?";
  return (
    <span className="rp-tile ac-avatar-tile">
      <span className="ac-avatar-face">
        {photo ? (
          <img
            key={photo}
            className="ac-avatar-photo"
            src={photo}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            decoding="async"
            onError={() => setFailed(previous => previous.includes(photo) ? previous : [...previous, photo])}
          />
        ) : (
          <span className="ac-avatar-fallback" title={event.name}>{firstInitial}</span>
        )}
      </span>
    </span>
  );
}

function OverlappingLocationBadges({ event }: { event: Event }) {
  const linkedIn = event.platform.toLowerCase().includes("linkedin");
  if (!linkedIn && !event.flag) return null;
  return (
    <span className="ac-hover-badges" aria-hidden="true">
      {linkedIn && (
        <span className="ac-hover-linkedin">
          <svg viewBox="0 0 24 24" width="18" height="18" focusable="false" aria-hidden="true">
            <rect width="24" height="24" rx="5" fill="#0A66C2" />
            <path fill="#fff" d="M6.2 9.3h2.65V18H6.2V9.3Zm1.34-4.07a1.54 1.54 0 1 1 0 3.08 1.54 1.54 0 0 1 0-3.08ZM10.4 9.3h2.54v1.2h.04c.36-.67 1.22-1.38 2.5-1.38 2.68 0 3.18 1.76 3.18 4.05V18h-2.65v-4.27c0-1.02-.02-2.33-1.43-2.33-1.42 0-1.65 1.1-1.65 2.25V18H10.4V9.3Z" />
          </svg>
        </span>
      )}
      {event.flag && (
        <span className="ac-hover-country">
          <CircleFlag countryCode={event.flag} width={18} height={18} />
        </span>
      )}
    </span>
  );
}
function ActivityRow({ event }: { event: Event }) {
  const [open, setOpen] = useState(false);
  const tone = event.kind === "Excluded" ? "rp-tone-gray" : event.kind === "Reply" ? "rp-tone-green" : event.kind === "Message sent" ? "rp-tone-purple" : "rp-tone-gray";
  const defaultSubtitle = [event.jobTitle, event.company, event.platform].filter(Boolean).join(" · ") || KIND_LABELS[event.kind];
  const locationText = event.location || event.country;
  return <div className={`rp-row-wrap ac-prospect-row ${open ? "open" : ""}`}>
    <button type="button" className="rp-row" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <ProspectAvatar event={event} />
      <span className="rp-row-content">
        <span className="rp-row-title"><span className="rp-row-name">{event.name}</span></span>
        <span className="ac-subline" aria-label={[defaultSubtitle, locationText].filter(Boolean).join(". ")}>
          <span className="ac-subline-default">{defaultSubtitle}</span>
          <span className="ac-subline-hover" aria-hidden="true">
            <span className="ac-location-text">{locationText || "Location not available"}</span>
            <OverlappingLocationBadges event={event} />
          </span>
        </span>
      </span>
      <span className="rp-row-trailing">
        <span className={`rp-badge ${tone}`}>{KIND_LABELS[event.kind]}</span>
        <span className="ac-time">{shortTime(event.at)}</span>
        <ChevronDown size={16} className="rp-chev" />
      </span>
    </button>
    {open && <div className="rp-detail">
      <p className="rp-desc">{event.detail}</p>
      <dl className="rp-target">
        <div className="rp-target-row"><dt>Recorded at</dt><dd>{new Date(event.at).toLocaleString()}</dd></div>
        {event.jobTitle && <div className="rp-target-row"><dt>Role</dt><dd>{event.jobTitle}</dd></div>}
        {event.company && <div className="rp-target-row"><dt>Company</dt><dd>{event.company}</dd></div>}
        {locationText && <div className="rp-target-row"><dt>Location</dt><dd className="ac-with-flag">{event.flag && <CircleFlag countryCode={event.flag} height="18" width="18" />}{locationText}</dd></div>}
        {event.platform && <div className="rp-target-row"><dt>Channel</dt><dd>{event.platform}</dd></div>}
      </dl>
      {/^https:\/\//i.test(event.url) && <a className="ac-link" href={event.url} target="_blank" rel="noopener noreferrer">Open prospect profile <ArrowUpRight size={14} /></a>}
    </div>}
  </div>;
}

export default function ActivityPage() {
  const { organisationId, workspaceId } = useWorkspace();
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("Qualified");
  const [search, setSearch] = useState("");
  const [countryFilter, setCountryFilter] = useState("All countries");
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!organisationId || !workspaceId) { setEvents([]); setLoading(false); return; }
    setLoading(true); setError("");
    return onSnapshot(collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads"), snapshot => {
      setEvents(snapshot.docs.flatMap(item => leadEvents(item.id, item.data())).sort((a,b) => b.at-a.at));
      setLoading(false);
    }, err => { setError(err.message || "Unable to load Activity."); setLoading(false); });
  }, [organisationId, workspaceId, reloadKey]);

  const counts = useMemo(() => {
    const next = { Found: 0, Excluded: 0, "Connection request": 0, "Message sent": 0, "Follow-up": 0, Reply: 0 } as Record<Kind,number>;
    events.forEach(event => { next[event.kind] += 1; });
    return next;
  }, [events]);
  const countries = useMemo(() => [...new Set(events.filter(e => e.flag).map(e => e.country || e.location).filter(Boolean))].sort(), [events]);
  const excludedLeadIds = useMemo(() => new Set(events.filter(event => event.kind === "Excluded").map(event => event.leadId)), [events]);
  const filtered = useMemo(() => events.filter(event =>
    (filter === "All" || (filter === "Qualified" ? event.kind === "Found" && !excludedLeadIds.has(event.leadId) : event.kind === filter)) &&
    (countryFilter === "All countries" || (event.country || event.location) === countryFilter) &&
    `${event.name} ${event.company} ${event.platform} ${event.location} ${event.detail}`.toLowerCase().includes(search.trim().toLowerCase()),
  ), [events, filter, countryFilter, search, excludedLeadIds]);
  const groups = useMemo(() => {
    const grouped = new Map<string, Event[]>();
    filtered.slice(0, visibleLimit).forEach(event => {
      const date = dayLabel(event.at);
      const group = grouped.get(date);
      if (group) group.push(event); else grouped.set(date, [event]);
    });
    return [...grouped.entries()];
  }, [filtered, visibleLimit]);
  const countriesReached = useMemo(() => {
    const groups = new Map<string, { count: number; flag: string; leads: Set<string> }>();
    events.filter(e => e.kind === "Connection request" || e.kind === "Message sent" || e.kind === "Follow-up").forEach(event => {
      if (!event.flag) return;
      const label = event.country || event.location;
      const existing = groups.get(label) || { count: 0, flag: event.flag, leads: new Set<string>() };
      existing.leads.add(event.leadId);
      groups.set(label, existing);
    });
    return [...groups.entries()].map(([label, item]) => ({ label, flag: item.flag, count: item.leads.size })).sort((a,b) => b.count-a.count);
  }, [events]);

  function chooseFilter(value: (typeof FILTERS)[number]) { setFilter(value); setVisibleLimit(60); }
  return <div className="rp-page">
    <style>{MARKET_DISCOVERY_STYLES + ACTIVITY_STYLES}</style>
    <section className="rp-wrap">
      <header className="rp-head">
        <div className="rp-head-text"><h1 className="rp-h1">Activity</h1><p className="rp-sub">See the people we’ve found, with excluded prospects in a separate category.</p></div>
        <button type="button" className="rp-btn" onClick={() => setReloadKey(value => value + 1)} disabled={loading}>
          <RefreshCw size={16} className={loading ? "rp-spin" : ""} /> Refresh
        </button>
      </header>
      {error && <div className="rp-error" role="alert">{error}</div>}
      <div className="rp-grid">
        <main className="rp-main">
          <div className="rp-stats3">
            {([
              ["Found", "Prospects found"], ["Connection request", "Requests sent"], ["Message sent", "Messages sent"],
            ] as [Kind, string][]).map(([kind, label]) => <div key={kind} className="rp-card rp-stat-card">
              <div className="rp-stat-top"><span className="rp-stat-value">{counts[kind]}</span><span className="rp-view">Recorded</span></div>
              <div className="rp-stat-bottom"><span className="rp-stat-label">{label}</span></div>
            </div>)}
          </div>
          <div className="rp-card rp-list md-list ac-list">
            <div className="rp-toolbar">
              <div className="rp-chips">{FILTERS.map(value => <button key={value} type="button" className={`rp-chip ${filter === value ? "on" : ""}`} onClick={() => chooseFilter(value)}>{value === "Qualified" ? "People found" : value === "All" ? "All activity" : KIND_LABELS[value as Kind]}</button>)}</div>
              <label className="rp-search"><Search size={16} /><input value={search} onChange={event => {setSearch(event.target.value);setVisibleLimit(60);}} placeholder="Search prospects..." aria-label="Search activity" /></label>
              <label className="ac-country-select"><select value={countryFilter} onChange={event => {setCountryFilter(event.target.value);setVisibleLimit(60);}} aria-label="Filter by country"><option>All countries</option>{countries.map(c => <option key={c}>{c}</option>)}</select><ChevronDown size={14} /></label>
            </div>
            {loading ? <p className="rp-empty">Loading activity…</p> : !filtered.length ? <p className="rp-empty">No prospects or activities match these filters.</p> :
              <div className="rp-rows">
                {groups.map(([date, records]) => <section key={date} className="ac-day-group"><h2 className="ac-day-heading">{date}</h2>{records.map(event => <ActivityRow key={event.id} event={event} />)}</section>)}
              </div>
            }
            {!loading && filtered.length > visibleLimit && <button type="button" className="ac-more" onClick={() => setVisibleLimit(value => value + 60)}>Show more activity</button>}
          </div>
          <p className="rp-foot">People found excludes leads marked as excluded when an exclusion event is recorded. Other activity is available through the filters.</p>
        </main>
        <aside className="rp-side">
          <div className="rp-card rp-card-xl">
            <h2 className="rp-panel-title">Activity summary</h2>
            <div className="ac-summary-total"><strong>{events.length}</strong><span>Recorded activities</span></div>
            <dl className="ac-summary-list">{([
              ["Prospects found", counts.Found], ["Requests sent", counts["Connection request"]],
              ["Messages sent", counts["Message sent"]], ["Follow-ups sent", counts["Follow-up"]],
              ["Excluded", counts.Excluded], ["Replies", counts.Reply],
            ] as [string,number][]).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          </div>
          <div className="rp-card rp-card-xl">
            <h2 className="rp-panel-title">Countries reached</h2>
            <p className="ac-muted">Distinct prospects contacted, where country information is available.</p>
            {countriesReached.length ? <div className="ac-country-list">{countriesReached.slice(0,8).map(c => <div key={c.label} className="ac-country-row"><span><CircleFlag countryCode={c.flag} height="21" width="21" />{c.label}</span><b>{c.count}</b></div>)}</div> : <p className="ac-muted ac-empty-side">No country data recorded for contacted prospects yet.</p>}
          </div>
          <div className="rp-ai-summary">
            <div className="rp-ai-title">A history of the work we've completed</div>
            <p className="rp-ai-body">Review every recorded discovery, outreach action, exclusion, follow-up, and reply. Open a prospect to see the details.</p>
          </div>
        </aside>
      </div>
    </section>
  </div>;
}

const MARKET_DISCOVERY_STYLES = `
/* Design tokens, scoped to this page so it renders the same whether or not globals.css defines them. */
.rp-page{
  --white:#fff;--canvas:#fafafa;--gray-100:#f2f2f2;--gray-200:#ebebeb;--gray-300:#e5e5e5;--gray-400:#d9d9d9;--gray-500:#c9c9c9;--gray-700:#8f8f8f;--gray-800:#7d7d7d;--gray-900:#666;--gray-1000:#171717;
  --brand-100:#f6f2ff;--brand-200:#e1d8fd;--brand-400:#b8a4f8;--brand-500:#a290e5;--brand-600:#8b7bd2;--brand-700:#7567bf;--brand-900:#483e98;
  --background-default-default:var(--white);--background-default-default-hover:var(--gray-100);--background-default-secondary:var(--canvas);--background-default-tertiary:var(--gray-100);--background-default-inverse:var(--gray-1000);
  --background-brand-tertiary:var(--brand-100);--background-brand-tertiary-hover:var(--brand-200);--background-brand-accent:var(--brand-400);--background-brand-accent-hover:var(--brand-700);
  --background-positive-tertiary:#effbef;--background-danger-tertiary:#feeaea;
  --text-default-default:var(--gray-1000);--text-default-secondary:var(--gray-900);--text-default-tertiary:var(--gray-700);--text-default-on-inverse:#f2f2f2;--text-disabled-on-disabled:var(--gray-500);
  --text-brand-default:var(--brand-900);--text-brand-secondary:var(--brand-600);--text-brand-on-brand-tertiary:var(--brand-900);
  --text-positive-default:#297a3a;--text-danger-default:#cb2a2f;
  --icon-default-default:var(--gray-1000);--icon-default-tertiary:var(--gray-700);--icon-brand-secondary:var(--brand-600);
  --border-default-default:#00000028;--border-default-secondary:var(--gray-300);--border-default-tertiary:var(--gray-400);--border-default-quaternary:var(--gray-500);--border-utilities-focus:#0072f5;
  --elevation-100:0 1px 2px 0 #0000000d;--elevation-150:0 1px 2px 0 #0000000a,0 2px 4px -1px #00000005;--elevation-floating:0 2px 4px 0 #0000000a,0 12px 24px -8px #00000014;
  --shadow-medium:0 2px 2px 0 #0000000a,0 8px 8px -8px #0000000a;--shadow-tabs:0 1px 2px -1px #00000014,0 1px 3px 0 #00000014;
  --ease-out-quint:cubic-bezier(.23,1,.32,1);--ease-out-expo:cubic-bezier(.16,1,.3,1);
  --font-brand:"Reckless Standard","Instrument Serif",Georgia,serif;--font-sans:"Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;--default-mono-font-family:"Geist Mono",ui-monospace,monospace;
}
.rp-page,.rp-page *,.rp-page *::before,.rp-page *::after{box-sizing:border-box}
.dark .rp-page{
  --white:#0a0a0a;--canvas:#000;--gray-100:#1a1a1a;--gray-200:#1f1f1f;--gray-300:#292929;--gray-400:#2e2e2e;--gray-500:#454545;--gray-700:#8f8f8f;--gray-900:#a1a1a1;--gray-1000:#ededed;
  --brand-100:#312985;--brand-400:#7567bf;--brand-600:#a290e5;--brand-700:#b8a4f8;--brand-900:#e1d8fd;
  --background-brand-tertiary-hover:#483e98;--background-brand-accent:var(--brand-700);--background-positive-tertiary:#0d3016;--background-danger-tertiary:#3c1618;
  --text-positive-default:#62c073;--text-danger-default:#ff6166;--border-default-default:#ffffff24;
  --elevation-100:0 0 0 1px var(--border-default-default);--elevation-150:0 0 0 1px var(--border-default-default);--elevation-floating:0 0 0 1px var(--border-default-default);
  --shadow-medium:0 0 0 1px var(--border-default-default);--shadow-tabs:0 0 0 1px var(--border-default-default);
}
/* Built on the app's design tokens (globals.css), laid out like the Protection page. */
.rp-page{min-height:100%;background:var(--background-default-secondary);color:var(--text-default-default);font-family:var(--font-sans,"Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif);-webkit-font-smoothing:antialiased}
.rp-wrap{display:flex;width:100%;max-width:1440px;margin:0 auto;flex-direction:column;gap:16px;padding:32px 24px}

/* header */
.rp-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:0 4px}
.rp-head-text{display:flex;min-width:0;flex-direction:column;gap:4px}
.rp-h1{margin:0;font-size:28px;line-height:36px;font-weight:600;letter-spacing:-.56px}
.rp-sub{margin:0;color:var(--text-default-secondary);font-size:15px;line-height:20px;letter-spacing:-.28px}
.rp-btn{display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 16px;border:0;border-radius:999px;background:var(--background-default-default);color:var(--text-default-default);font:inherit;font-size:15px;font-weight:500;letter-spacing:-.28px;box-shadow:none;cursor:pointer;transition:background-color .15s,transform .15s var(--ease-out-quint)}
.rp-btn:hover:not(:disabled){background:var(--background-default-default-hover)}
.rp-btn:active:not(:disabled){transform:scale(.97)}
.rp-btn:disabled{color:var(--text-disabled-on-disabled);cursor:default}
.rp-spin{animation:rpspin 1s linear infinite}@keyframes rpspin{to{transform:rotate(360deg)}}

/* layout */
.rp-grid{display:grid;grid-template-columns:minmax(0,1fr);align-items:start;gap:16px 32px}
@media (min-width:1280px){.rp-grid{grid-template-columns:minmax(0,1fr) 360px}}
.rp-main{display:flex;min-width:0;flex-direction:column;gap:16px}
.rp-side{display:flex;min-width:0;flex-direction:column;gap:16px}

/* cards */
.rp-card{position:relative;display:flex;flex-direction:column;overflow:hidden;background:var(--background-default-default);color:var(--text-default-default);font-size:15px;line-height:20px;border-radius:24px;box-shadow:none}
.rp-card-xl{border-radius:32px;padding:16px;gap:16px}
.rp-error{padding:12px 16px;border-radius:16px;background:var(--background-danger-tertiary);color:var(--text-danger-default);font-size:14px}

/* stat cards */
.rp-stats3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.rp-stat-card{min-height:112px;justify-content:space-between;gap:16px;padding:16px;transition:background-color .15s;--stat-value-bg:var(--background-default-tertiary)}
.rp-stat-card:has(.rp-overlay:hover){background:var(--background-default-default-hover);--stat-value-bg:var(--background-default-default)}
.rp-overlay{position:absolute;inset:0;border:0;border-radius:inherit;background:transparent;cursor:pointer}
.rp-overlay:focus-visible{outline:2px solid var(--border-utilities-focus)}
.rp-stat-top{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.rp-stat-value{display:flex;height:44px;min-width:57px;flex-shrink:0;align-items:center;justify-content:center;padding:8px 12px;border-radius:16px;background:var(--stat-value-bg);font-size:25px;line-height:28px;font-weight:600;font-variant-numeric:tabular-nums;transition:background-color .15s}
.rp-view{font-size:14px;line-height:20px;font-weight:600;letter-spacing:-.28px;color:var(--text-default-tertiary)}
.rp-stat-bottom{display:flex;align-items:flex-end;justify-content:space-between;gap:8px}
.rp-stat-label{font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px;color:var(--text-default-tertiary)}
.rp-stat-note{font-size:13px;line-height:16px;font-weight:600;color:var(--text-brand-secondary);font-variant-numeric:tabular-nums}

/* market list */
.rp-list{gap:12px;padding:16px;scroll-margin-top:24px}
.rp-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.rp-chips{display:flex;flex-wrap:wrap;gap:6px}
.rp-chip{flex-shrink:0;padding:8px 10px;border:0;border-radius:999px;background:var(--background-default-default);color:var(--text-default-default);font:inherit;font-size:13px;line-height:16px;font-weight:500;letter-spacing:.12px;white-space:nowrap;box-shadow:inset 0 0 0 1px var(--border-default-tertiary);cursor:pointer;transition:background-color .2s,box-shadow .2s,color .2s}
.rp-chip:hover{background:var(--background-default-tertiary)}
.rp-chip.on{background:var(--background-default-inverse);color:var(--text-default-on-inverse);box-shadow:none}
.rp-search{display:flex;min-width:180px;flex:1;height:32px;align-items:center;gap:8px;padding:0 16px;border:1px solid var(--border-default-default);border-radius:999px;background:var(--background-default-default);box-shadow:none;color:var(--text-default-tertiary)}
.rp-search:focus-within{border-color:var(--border-default-quaternary)}
.rp-search input{min-width:0;flex:1;border:0;padding:0;background:transparent;outline:none;color:var(--text-default-default);font:inherit;font-size:14px;line-height:20px;letter-spacing:-.28px}
.rp-search input::placeholder{color:var(--text-default-tertiary)}
.rp-empty{padding:32px 12px;text-align:center;color:var(--text-default-tertiary)}
.rp-rows{display:flex;flex-direction:column}
.rp-row-wrap{margin:0 -12px;border-radius:16px;transition:background-color .15s}
.rp-row-wrap.open{background:var(--background-default-secondary)}
.rp-row{display:flex;width:100%;min-width:0;align-items:center;gap:12px;padding:12px;border:0;border-radius:16px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background-color .15s}
.rp-row:hover{background:var(--background-default-tertiary)}
.rp-row:focus-visible{outline:2px solid var(--border-utilities-focus)}
.rp-tile{display:flex;width:40px;height:40px;flex-shrink:0;align-items:center;justify-content:center;overflow:hidden;border-radius:12px;background:var(--background-default-tertiary);box-shadow:none;color:var(--text-default-secondary);font-size:13px;font-weight:500}
.rp-tile img{width:20px;height:20px;border-radius:4px}
.rp-row-content{display:flex;min-width:0;flex:1;flex-direction:column;gap:1px}
.rp-row-title{display:flex;min-width:0;align-items:center;gap:8px}
.rp-row-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px}
.rp-new{flex-shrink:0;padding:2px 6px;border-radius:999px;background:var(--background-brand-tertiary-hover);color:var(--text-brand-default);font-size:11px;line-height:14px;font-weight:500}
.rp-row-sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:16px;letter-spacing:.12px;color:var(--text-default-tertiary)}
.rp-row-trailing{display:flex;flex-shrink:0;align-items:center;gap:12px}
.rp-badge{display:inline-flex;align-items:center;padding:4px 10px;border-radius:999px;color:var(--text-default-secondary);font-size:13px;line-height:16px;font-weight:500;letter-spacing:.12px;white-space:nowrap;box-shadow:inset 0 0 0 1px var(--border-default-tertiary);font-variant-numeric:tabular-nums}
.rp-tone-green{background:var(--background-positive-tertiary);color:var(--text-positive-default);box-shadow:none}
.rp-tone-purple{background:var(--background-brand-tertiary-hover);color:var(--text-brand-default);box-shadow:none}
.rp-tone-red{background:var(--background-danger-tertiary);color:var(--text-danger-default);box-shadow:none}
.rp-tone-gray{background:var(--background-default-tertiary);color:var(--text-default-secondary);box-shadow:none}
.rp-chev{color:var(--icon-default-tertiary);transition:transform .2s var(--ease-out-quint)}
.rp-row-wrap.open .rp-chev{transform:rotate(180deg)}

/* expanded row */
.rp-detail.is-closed{display:none}
.rp-detail{display:flex;flex-direction:column;gap:16px;padding:4px 12px 16px 64px}
.rp-desc{margin:0;color:var(--text-default-secondary);font-size:14px;line-height:20px}
.rp-target{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px 16px;margin:0}
.rp-target-row{display:flex;min-width:0;flex-direction:column;gap:2px}
.rp-target-row dt{color:var(--text-default-tertiary);font-size:13px;line-height:16px;font-weight:500}
.rp-target-row dd{margin:0;font-size:14px;line-height:20px}
.rp-mini-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px}
.rp-mini{display:flex;flex-direction:column;gap:4px;padding:12px;border-radius:16px;background:var(--background-default-default);box-shadow:none}
.rp-mini-value{font-size:20px;line-height:28px;font-weight:600;font-variant-numeric:tabular-nums}
.rp-mini-value small{margin-left:6px;color:var(--text-brand-secondary);font-size:13px;font-weight:600}
.rp-mini-label{color:var(--text-default-tertiary);font-size:13px;line-height:16px;font-weight:500}
.rp-verdict-note{margin:0;font-size:14px;line-height:20px;color:var(--text-default-secondary)}
.rp-quotes{display:flex;flex-direction:column;gap:8px}
.rp-quotes-k{color:var(--text-default-tertiary);font-size:13px;line-height:16px;font-weight:500}
.rp-quote{margin:0;padding:12px 16px;border-radius:16px;background:var(--background-default-default);box-shadow:none}
.rp-quote blockquote{margin:0;font-size:14px;line-height:20px}
.rp-quote figcaption{margin-top:4px;color:var(--text-default-tertiary);font-size:12px}
.rp-kind.interested{color:var(--text-positive-default);font-weight:600}
.rp-kind.declined{color:var(--text-danger-default);font-weight:600}
.rp-kind.replied{color:var(--text-brand-secondary);font-weight:600}
.rp-foot{margin:0;padding:0 4px;color:var(--text-default-tertiary);font-size:13px;line-height:16px}`;
const ACTIVITY_STYLES = `
/* Activity only. The layout, cards, typography, chips, search and rows above are copied unchanged from Market Discovery. */
/* Compact profile-photo rows and Uniswap-style animated secondary details. */
.rp-tile.ac-avatar-tile{display:flex;width:40px;height:40px;flex-shrink:0;align-items:center;justify-content:center;overflow:hidden;border-radius:12px;background:#f2f2f2;box-shadow:none}
.ac-avatar-face{display:flex;width:24px;height:24px;align-items:center;justify-content:center;overflow:hidden;flex-shrink:0;border-radius:999px}
.rp-tile.ac-avatar-tile img.ac-avatar-photo{display:block;width:24px;height:24px;max-width:none;max-height:none;object-fit:cover;border-radius:999px}
.ac-avatar-fallback{display:flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:999px;font-weight:600;font-size:11px;color:#fff;background:#579bf0}
/* Uniswap-inspired circular LinkedIn + flag icons overlapping in the hover subline. */
.ac-hover-badges{display:inline-flex;align-items:center;flex-shrink:0;padding-left:2px;margin-left:1px;isolation:isolate;transform:translateY(4px) scale(.9);transition:transform .28s var(--ease-out-expo)}
.ac-hover-linkedin,.ac-hover-country{display:inline-flex;width:22px;height:22px;flex-shrink:0;align-items:center;justify-content:center;border:2px solid #fff;border-radius:50%;background:#fff;overflow:hidden}
.ac-hover-linkedin svg{display:block;width:18px;height:18px;flex-shrink:0;border-radius:50%}
.ac-hover-country{margin-left:-7px;position:relative;z-index:1}
.ac-hover-country svg,.ac-hover-country img{display:block;width:18px;height:18px;flex-shrink:0;border-radius:50%;object-fit:cover}
.ac-prospect-row:hover .ac-hover-badges,.ac-prospect-row:focus-within .ac-hover-badges,.ac-prospect-row.open .ac-hover-badges{transform:translateY(0) scale(1)}
.ac-subline{position:relative;display:block;height:20px;min-width:0;overflow:hidden;font-size:13px;line-height:20px;color:var(--text-default-tertiary)}
.ac-subline-default,.ac-subline-hover{position:absolute;inset:0;display:flex;min-width:0;align-items:center;white-space:nowrap;overflow:hidden;transition:opacity .24s var(--ease-out-expo),transform .32s var(--ease-out-expo)}
.ac-subline-default{opacity:1;transform:translateY(0);display:block;text-overflow:ellipsis}
.ac-subline-hover{gap:7px;opacity:0;transform:translateY(10px);pointer-events:none}
.ac-subline-hover svg,.ac-subline-hover img{flex-shrink:0}
.ac-location-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media (hover:hover){
  .ac-prospect-row:hover .ac-subline-default{opacity:0;transform:translateY(-9px)}
  .ac-prospect-row:hover .ac-subline-hover{opacity:1;transform:translateY(0)}
}
.ac-prospect-row:focus-within .ac-subline-default,.ac-prospect-row.open .ac-subline-default{opacity:0;transform:translateY(-9px)}
.ac-prospect-row:focus-within .ac-subline-hover,.ac-prospect-row.open .ac-subline-hover{opacity:1;transform:translateY(0)}
@media (prefers-reduced-motion:reduce){.ac-subline-default,.ac-subline-hover{transition:none}}

.ac-list{gap:14px}
.ac-day-group{padding-top:6px}
.ac-day-group+.ac-day-group{margin-top:16px}
.ac-day-heading{margin:4px 0 12px;padding:0 4px 10px;font-size:14px;line-height:20px;font-weight:600;color:var(--text-default-default);border-bottom:1px solid var(--border-default-secondary)}
.ac-time{font-size:13px;line-height:16px;color:var(--text-default-tertiary);white-space:nowrap;font-variant-numeric:tabular-nums}
.ac-country-select{display:flex;height:32px;align-items:center;gap:6px;padding:0 12px;border:1px solid var(--border-default-default);border-radius:999px;background:var(--background-default-default);color:var(--text-default-secondary)}
.ac-country-select select{max-width:145px;border:0;outline:0;appearance:none;background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer}
.ac-with-flag{display:flex;align-items:center;gap:7px}
.ac-link{display:inline-flex;width:fit-content;align-items:center;gap:6px;border-radius:999px;padding:9px 14px;background:var(--background-default-inverse);color:var(--text-default-on-inverse);font-size:13px;font-weight:500;text-decoration:none}
.ac-link:hover{opacity:.88}
.ac-more{align-self:center;border:0;border-radius:999px;background:var(--background-default-tertiary);padding:10px 18px;font:inherit;font-size:13px;font-weight:500;cursor:pointer}
.ac-more:hover{background:var(--gray-200)}
.ac-summary-total{display:flex;flex-direction:column;gap:4px;padding:4px 0 16px}
.ac-summary-total strong{font-size:28px;line-height:32px;font-weight:600;letter-spacing:-.56px;font-variant-numeric:tabular-nums}
.ac-summary-total span,.ac-muted{margin:0;color:var(--text-default-tertiary);font-size:13px;line-height:18px}
.ac-summary-list{display:flex;flex-direction:column;gap:14px;margin:0;padding:16px 0 0;border-top:1px solid var(--border-default-secondary)}
.ac-summary-list>div{display:flex;justify-content:space-between;gap:14px;font-size:14px;line-height:20px}
.ac-summary-list dt{color:var(--text-default-secondary)}
.ac-summary-list dd{margin:0;font-weight:600;font-variant-numeric:tabular-nums}
.ac-country-list{display:flex;flex-direction:column;gap:13px;padding:8px 0 4px}
.ac-country-row,.ac-country-row>span{display:flex;align-items:center;gap:10px}
.ac-country-row{justify-content:space-between;font-size:13px}
.ac-country-row span{min-width:0;color:var(--text-default-secondary)}
.ac-country-row b{font-weight:600;font-variant-numeric:tabular-nums}
.ac-empty-side{padding:14px 0 0}
.rp-ai-summary{display:flex;flex-direction:column;gap:6px;padding:20px;border-radius:24px;background:var(--background-brand-tertiary)}
.rp-ai-title{font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px;color:var(--text-brand-default)}
.rp-ai-body{margin:0;font-size:15px;line-height:20px;letter-spacing:-.28px;color:var(--text-brand-secondary)}
@media(max-width:900px){.rp-grid{grid-template-columns:minmax(0,1fr)}.rp-stats3{gap:8px}.rp-stat-card{padding:12px}.rp-wrap{padding:24px 16px}}
@media(max-width:640px){.rp-stats3{grid-template-columns:repeat(3,minmax(0,1fr))}.rp-stat-card{min-height:106px}.rp-stat-value{font-size:21px;height:36px;min-width:42px}.rp-stat-label{font-size:12px}.rp-stat-top .rp-view{display:none}.rp-row{gap:8px;padding:10px 6px}.rp-row-trailing{gap:5px}.ac-time{display:none}.rp-row-trailing .rp-badge{display:none}.ac-country-select{width:100%;justify-content:space-between}.rp-list{padding:12px}}
`;
