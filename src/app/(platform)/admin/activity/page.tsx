"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, type DocumentData } from "firebase/firestore";
import { CircleFlag } from "react-circle-flags";
import {
  ArrowUpRight, Clock3, MailCheck, MessageSquare, RefreshCw, Search, Send, UserMinus, UserRound,
} from "lucide-react";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

// Laid out like visitors.now (People page + stats row), using their CSS tokens.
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

type Filter = "Qualified" | "All" | Kind;
type Period = "7d" | "30d" | "all";
const PERIOD_LABEL: Record<Period, string> = { "7d": "Last 7 days", "30d": "Last 30 days", all: "All time" };
const PERIOD_PHRASE: Record<Period, string> = { "7d": "in the last 7 days", "30d": "in the last 30 days", all: "so far" };
const DAY = 24 * 60 * 60 * 1000;
const KIND_LABELS: Record<Kind, string> = {
  Found: "Prospect found", Excluded: "Excluded", "Connection request": "Request sent",
  "Message sent": "Message sent", "Follow-up": "Follow-up sent", Reply: "Replied",
};
const KIND_ICONS: Record<Kind, typeof Send> = {
  Found: UserRound, Excluded: UserMinus, "Connection request": Send,
  "Message sent": MessageSquare, "Follow-up": Clock3, Reply: MailCheck,
};
// Stats row (Visitors style). Clicking one filters the list to that activity.
const STATS: { filter: Filter; label: string; noun: [string, string] }[] = [
  { filter: "Qualified", label: "Found", noun: ["person found", "people found"] },
  { filter: "Connection request", label: "Requests", noun: ["request sent", "requests sent"] },
  { filter: "Message sent", label: "Messages", noun: ["message sent", "messages sent"] },
  { filter: "Follow-up", label: "Follow-ups", noun: ["follow-up sent", "follow-ups sent"] },
  { filter: "Reply", label: "Replies", noun: ["reply", "replies"] },
  { filter: "Excluded", label: "Excluded", noun: ["person excluded", "people excluded"] },
];

/* "29m", "5h", "3d", then a date, like Visitors. */
function ago(at: number) {
  const diff = Math.max(0, Date.now() - at);
  if (diff < 60 * 60 * 1000) return `${Math.max(1, Math.round(diff / 60000))}m`;
  if (diff < DAY) return `${Math.round(diff / (60 * 60 * 1000))}h`;
  if (diff < 30 * DAY) return `${Math.floor(diff / DAY)}d`;
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function ProspectAvatar({ event }: { event: Event }) {
  const [failed, setFailed] = useState<string[]>([]);
  const photo = event.photos.find(url => !failed.includes(url));
  // Only render images provided by the stored prospect record.
  const firstInitial = event.name.trim().charAt(0).toUpperCase() || "?";
  return photo ? (
    <img
      key={photo}
      className="vp-avatar"
      src={photo}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      decoding="async"
      onError={() => setFailed(previous => previous.includes(photo) ? previous : [...previous, photo])}
    />
  ) : (
    <span className="vp-avatar vp-avatar-fallback" title={event.name}>{firstInitial}</span>
  );
}

function ActivityRow({ event }: { event: Event }) {
  const [open, setOpen] = useState(false);
  const Icon = KIND_ICONS[event.kind];
  const locationText = event.location || event.country;
  return <div className={`vp-rowWrap ${open ? "open" : ""}`}>
    <button type="button" className="vp-row" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <div className="vp-c1">
        <span className="vp-mark">
          <ProspectAvatar event={event} />
          {event.flag ? <span className="vp-flag"><CircleFlag countryCode={event.flag} width={16} height={16} /></span> : null}
        </span>
        <span className="vp-name">{event.name}</span>
      </div>
      <div className="vp-c2">
        <span className={`vp-kind is-${event.kind === "Reply" ? "reply" : event.kind === "Excluded" ? "excluded" : "default"}`}>
          <Icon size={11} strokeWidth={2.2} aria-hidden="true" />{KIND_LABELS[event.kind]}
        </span>
      </div>
      <span className="vp-sub">{event.company}</span>
      <span className="vp-time" title={new Date(event.at).toLocaleString()}>{ago(event.at)}</span>
    </button>
    {open && <div className="vp-detail">
      <p className="vp-desc">{event.detail}</p>
      <dl className="vp-facts">
        <div><dt>Recorded at</dt><dd>{new Date(event.at).toLocaleString()}</dd></div>
        {event.jobTitle && <div><dt>Role</dt><dd>{event.jobTitle}</dd></div>}
        {event.company && <div><dt>Company</dt><dd>{event.company}</dd></div>}
        {locationText && <div><dt>Location</dt><dd className="vp-withFlag">{event.flag && <CircleFlag countryCode={event.flag} height="16" width="16" />}{locationText}</dd></div>}
        {event.platform && <div><dt>Channel</dt><dd>{event.platform}</dd></div>}
      </dl>
      {/^https:\/\//i.test(event.url) && <a className="vp-pillLink" href={event.url} target="_blank" rel="noopener noreferrer">Open profile <ArrowUpRight size={14} /></a>}
    </div>}
  </div>;
}

function UpDown() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9.5 8 13.5 12 9.5M4 6.5 8 2.5 12 6.5" /></svg>;
}

export default function ActivityPage() {
  const { organisationId, workspaceId } = useWorkspace();
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("Qualified");
  const [period, setPeriod] = useState<Period>("30d");
  const [periodOpen, setPeriodOpen] = useState(false);
  const [sort, setSort] = useState<"recent" | "oldest">("recent");
  const [filtersOpen, setFiltersOpen] = useState(false);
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

  const excludedLeadIds = useMemo(() => new Set(events.filter(event => event.kind === "Excluded").map(event => event.leadId)), [events]);
  const matchesFilter = (event: Event, f: Filter) =>
    f === "All" || (f === "Qualified" ? event.kind === "Found" && !excludedLeadIds.has(event.leadId) : event.kind === f);

  // Selected period and the one before it (for the % chips).
  const { from, prevFrom } = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const span = period === "7d" ? 7 : 30;
    const start = period === "all" ? 0 : today.getTime() - (span - 1) * DAY;
    return { from: start, prevFrom: period === "all" ? 0 : start - span * DAY };
  }, [period]);

  const stats = useMemo(() => STATS.map(stat => {
    const cur = events.filter(e => e.at >= from && matchesFilter(e, stat.filter)).length;
    const prev = events.filter(e => e.at >= prevFrom && e.at < from && matchesFilter(e, stat.filter)).length;
    const change = period === "all" || (cur === 0 && prev === 0) ? null : prev > 0 ? Math.round(((cur - prev) / prev) * 100) : cur > 0 ? "new" as const : 0;
    return { ...stat, value: cur, change };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [events, from, prevFrom, period, excludedLeadIds]);

  const countries = useMemo(() => [...new Set(events.filter(e => e.flag).map(e => e.country || e.location).filter(Boolean))].sort(), [events]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = events.filter(event =>
      event.at >= from && matchesFilter(event, filter) &&
      (countryFilter === "All countries" || (event.country || event.location) === countryFilter) &&
      (!q || `${event.name} ${event.company} ${event.jobTitle} ${event.platform} ${event.location} ${event.detail}`.toLowerCase().includes(q)),
    );
    return sort === "recent" ? list : [...list].reverse();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, filter, countryFilter, search, from, sort, excludedLeadIds]);

  const current = STATS.find(s => s.filter === filter);
  const subtitle = filter === "All"
    ? `${filtered.length.toLocaleString("en-US")} ${filtered.length === 1 ? "activity" : "activities"} ${PERIOD_PHRASE[period]}`
    : `${filtered.length.toLocaleString("en-US")} ${current ? current.noun[filtered.length === 1 ? 0 : 1] : ""} ${PERIOD_PHRASE[period]}`;
  const filtersActive = Boolean(search.trim()) || countryFilter !== "All countries";

  function chooseFilter(value: Filter) { setFilter(value); setVisibleLimit(60); }

  return <div className="vp-page">
    <style>{VISITORS_STYLES}</style>
    <section className="vp-wrap">
      <header className="vp-head">
        <h1 className="vp-h1">Activity</h1>
        <p className="vp-subtitle">{loading ? "Loading…" : subtitle}</p>
      </header>

      {error && <div className="vp-error" role="alert">{error}</div>}

      {/* Toolbar: period on the left; sort, filters and refresh on the right (like Visitors) */}
      <div className="vp-bar">
        <div className="vp-menuWrap">
          <button type="button" className="vp-pill" aria-haspopup="listbox" aria-expanded={periodOpen} onClick={() => setPeriodOpen(o => !o)}>
            {PERIOD_LABEL[period]}<UpDown />
          </button>
          {periodOpen && <div className="vp-menu" role="listbox">
            {(["7d", "30d", "all"] as const).map(p => (
              <button key={p} type="button" role="option" aria-selected={period === p} className="vp-menuItem"
                onClick={() => { setPeriod(p); setPeriodOpen(false); setVisibleLimit(60); }}>{PERIOD_LABEL[p]}</button>
            ))}
          </div>}
        </div>
        <div className="vp-barRight">
          <button type="button" className="vp-pill" onClick={() => setSort(s => s === "recent" ? "oldest" : "recent")} title="Change sort order">
            <Clock3 size={15} strokeWidth={1.75} aria-hidden="true" />{sort === "recent" ? "Recent" : "Oldest"}<UpDown />
          </button>
          <div className="vp-menuWrap">
            <button type="button" className={`vp-iconBtn ${filtersActive ? "is-on" : ""}`} aria-label="Search and filters" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(o => !o)}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" /></svg>
            </button>
            {filtersOpen && <div className="vp-menu vp-menuRight vp-filters">
              <label className="vp-search"><Search size={15} aria-hidden="true" /><input autoFocus value={search} onChange={e => { setSearch(e.target.value); setVisibleLimit(60); }} placeholder="Search people, companies…" aria-label="Search activity" /></label>
              <div className="vp-menuLabel">Country</div>
              <div className="vp-menuScroll">
                {["All countries", ...countries].map(c => (
                  <button key={c} type="button" className="vp-menuItem" aria-selected={countryFilter === c} onClick={() => { setCountryFilter(c); setVisibleLimit(60); }}>{c}</button>
                ))}
              </div>
              <div className="vp-menuLabel">Show</div>
              <button type="button" className="vp-menuItem" aria-selected={filter === "All"} onClick={() => chooseFilter("All")}>All activity</button>
            </div>}
          </div>
          <button type="button" className="vp-iconBtn" aria-label="Refresh" title="Refresh" onClick={() => setReloadKey(v => v + 1)} disabled={loading}>
            <RefreshCw size={15} strokeWidth={1.75} className={loading ? "vp-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Stats (Visitors style): click one to show only that activity */}
      <div className="vp-stats">
        {stats.map(st => (
          <button key={st.filter} type="button" className={`vp-stat ${filter === st.filter ? "is-on" : ""}`} aria-pressed={filter === st.filter}
            onClick={() => chooseFilter(filter === st.filter ? "All" : st.filter)}>
            <span className="vp-statLabel">{st.label}</span>
            <span className="vp-statValue">{st.value.toLocaleString("en-US")}</span>
            {st.change == null ? null : st.change === "new"
              ? <span className="vp-chip is-up">New</span>
              : <span className={`vp-chip ${st.change > 0 ? "is-up" : st.change < 0 ? "is-down" : "is-flat"}`}>{st.change > 0 ? "+" : ""}{st.change}%</span>}
          </button>
        ))}
      </div>

      {loading ? <p className="vp-empty">Loading activity…</p> : !filtered.length ? <p className="vp-empty">Nothing matches these filters {PERIOD_PHRASE[period]}.</p> :
        <div className="vp-rows">{filtered.slice(0, visibleLimit).map(event => <ActivityRow key={event.id} event={event} />)}</div>}
      {!loading && filtered.length > visibleLimit && <button type="button" className="vp-more" onClick={() => setVisibleLimit(value => value + 60)}>Show more</button>}
    </section>
  </div>;
}

/* Tokens from visitors.now: fg-4 #181925, fg-3 #666, fg-2 #999, fg-1 #b3b3b3, bg-2 #f5f5f5, bg-3 #f0f0f0,
   shadow-1 for pills, green-1/green-3 and red-1/red-3 for the % chips. */
const VISITORS_STYLES = `
.vp-page{min-height:100%;background:#fff;color:#181925;font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:20px;-webkit-font-smoothing:antialiased}
.vp-page *,.vp-page *::before,.vp-page *::after{box-sizing:border-box}
.vp-page button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
.vp-wrap{width:100%;max-width:808px;margin:0 auto;padding:40px 20px 96px;display:flex;flex-direction:column;gap:20px}

.vp-head{display:flex;flex-direction:column;align-items:center;gap:2px;text-align:center;padding-bottom:12px}
.vp-h1{margin:0;font-size:20px;line-height:28px;font-weight:500;letter-spacing:-.01em}
.vp-subtitle{margin:0;color:#999;font-size:15px}
.vp-error{padding:10px 14px;border-radius:12px;background:#fff3f0;color:#b32100}

.vp-bar{display:flex;align-items:center;justify-content:space-between;gap:8px}
.vp-barRight{display:flex;align-items:center;gap:8px}
.vp-menuWrap{position:relative}
.vp-pill{display:inline-flex;align-items:center;gap:7px;height:32px;padding:0 10px 0 12px;border-radius:999px;background:#fff;box-shadow:0 1px 1px #00000014,0 0 0 1px #0000000d;font-size:14px;font-weight:500;color:#181925;white-space:nowrap;transition:box-shadow .15s}
.vp-pill:hover{box-shadow:0 1px 1px #0000001f,0 0 0 1px #0000001a}
.vp-pill svg{color:#999;flex-shrink:0}
.vp-iconBtn{width:32px;height:32px;display:grid;place-items:center;border-radius:999px;background:#fff;box-shadow:0 1px 1px #00000014,0 0 0 1px #0000000d;color:#666;transition:box-shadow .15s,color .15s}
.vp-iconBtn:hover{box-shadow:0 1px 1px #0000001f,0 0 0 1px #0000001a;color:#181925}
.vp-iconBtn.is-on{color:#181925;box-shadow:0 1px 1px #0000001f,0 0 0 1px #00000033}
.vp-iconBtn:disabled{opacity:.6;cursor:default}
.vp-spin{animation:vpspin 1s linear infinite}@keyframes vpspin{to{transform:rotate(360deg)}}
.vp-menu{position:absolute;top:calc(100% + 6px);left:0;z-index:30;min-width:170px;padding:4px;border-radius:12px;background:#fff;box-shadow:0 1px 3px #0000000f,0 8px 16px #0000000f,0 0 0 1px #00000005;display:flex;flex-direction:column}
.vp-menuRight{left:auto;right:0}
.vp-filters{width:260px;gap:2px}
.vp-menuLabel{padding:8px 10px 4px;font-size:12px;color:#999}
.vp-menuScroll{max-height:180px;overflow:auto;display:flex;flex-direction:column;scrollbar-width:none}
.vp-menuItem{display:block;width:100%;padding:7px 10px;border-radius:8px;text-align:left;font-size:14px;color:#181925}
.vp-menuItem:hover,.vp-menuItem[aria-selected="true"]{background:#f5f5f5}
.vp-search{display:flex;align-items:center;gap:8px;height:34px;margin:2px 2px 4px;padding:0 10px;border-radius:8px;background:#f5f5f5;color:#999}
.vp-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;font:inherit;font-size:14px;color:#181925}
.vp-search input::placeholder{color:#999}

.vp-stats{display:flex;flex-wrap:wrap;gap:14px 32px;padding:4px 0 8px}
.vp-stat{display:flex!important;flex-direction:column;align-items:flex-start;gap:2px;padding:0;text-align:left}
.vp-statLabel{font-size:14px;font-weight:500;color:#999;transition:color .15s}
.vp-stat:hover .vp-statLabel{color:#666}
.vp-stat.is-on .vp-statLabel{color:#181925}
.vp-statValue{font-size:14px;font-weight:500;color:#181925;font-variant-numeric:tabular-nums}
.vp-chip{display:inline-flex;align-items:center;height:16px;margin-top:2px;padding:0 4px;border-radius:5px;font-size:11px;font-weight:500;font-variant-numeric:tabular-nums}
.vp-chip.is-up{background:#effbf2;color:#258e3f}
.vp-chip.is-down{background:#fff3f0;color:#b32100}
.vp-chip.is-flat{background:#f5f5f5;color:#999}

.vp-empty{padding:48px 0;text-align:center;color:#999}
.vp-rows{display:flex;flex-direction:column}
.vp-rowWrap{border-radius:12px;transition:background-color .15s}
.vp-rowWrap.open{background:#f5f5f5}
.vp-row{display:flex!important;width:100%;align-items:center;gap:12px;height:53px;padding:0 8px;border-radius:12px;text-align:left}
.vp-row:hover{background:#f5f5f5}
.vp-avatar{width:22px;height:22px;flex-shrink:0;border-radius:50%;object-fit:cover;background:#f0f0f0}
.vp-avatar-fallback{display:grid;place-items:center;font-size:10px;font-weight:600;color:#666}
.vp-name{flex-shrink:0;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px;color:#181925}
.vp-sub{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;color:#999}
.vp-flag{width:18px;height:18px;flex-shrink:0;display:inline-flex}
.vp-flag svg,.vp-flag img{width:18px;height:18px;border-radius:50%}
.vp-kind{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;flex-shrink:0;border-radius:999px;box-shadow:inset 0 0 0 1px #0000000f;font-size:13px;color:#999;white-space:nowrap;background:#fff}
.vp-kind svg{color:#b3b3b3}
.vp-kind.is-reply{color:#258e3f;background:#effbf2;box-shadow:none}
.vp-kind.is-reply svg{color:#33c758}
.vp-kind.is-excluded{color:#b3b3b3}
.vp-time{width:44px;flex-shrink:0;text-align:right;font-size:15px;color:#999;font-variant-numeric:tabular-nums}
.vp-detail{display:flex;flex-direction:column;gap:14px;padding:2px 12px 16px 42px}
.vp-desc{margin:0;color:#666}
.vp-facts{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px 16px;margin:0}
.vp-facts div{display:flex;flex-direction:column;gap:2px;min-width:0}
.vp-facts dt{font-size:12.5px;color:#999}
.vp-facts dd{margin:0;color:#181925}
.vp-withFlag{display:flex;align-items:center;gap:6px}
.vp-pillLink{display:inline-flex;width:fit-content;align-items:center;gap:4px;height:28px;padding:0 10px;border-radius:999px;background:#fff;box-shadow:0 1px 1px #00000014,0 0 0 1px #0000000d;color:#181925;font-size:13px;font-weight:500;text-decoration:none}
.vp-more{align-self:center;height:32px;padding:0 14px;border-radius:999px;background:#f5f5f5!important;color:#666!important;font-size:13px;font-weight:500}
.vp-more:hover{background:#f0f0f0!important;color:#181925!important}

@media(max-width:640px){
  .vp-wrap{padding:24px 16px 80px}
  .vp-sub,.vp-kind{display:none}
  .vp-name{max-width:none;flex:1}
  .vp-stats{gap:12px 24px}
}

/* Sizes copied from the reference People list (Tailwind values): title 24px, subtitle 15px,
   32px controls, 40px rows on a 4-column grid, 14px names, 17px avatars, 24px chips with 12px text, 13px times. */
.vp-wrap{max-width:768px!important;padding:80px 20px 128px!important;gap:0!important}
.vp-head{gap:4px!important;margin-bottom:48px!important;padding-bottom:0!important}
.vp-h1{font-size:24px!important;line-height:32px!important;font-weight:500!important;letter-spacing:-.025em!important;color:#181925!important}
.vp-subtitle{font-size:15px!important;color:#666!important}
.vp-bar{margin-bottom:24px!important}
.vp-pill{height:32px!important;padding:0 10px!important;gap:6px!important;font-size:13px!important;font-weight:500!important}
.vp-pill svg{width:14px;height:14px}
.vp-iconBtn{width:32px!important;height:32px!important}
.vp-iconBtn svg{width:16px;height:16px}
.vp-menu{border-radius:16px!important;box-shadow:0 10px 40px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.06)!important;min-width:220px!important}
.vp-menuItem{font-size:13px!important;padding:6px 8px!important}
.vp-search{height:32px!important;font-size:14px}
.vp-search input{font-size:14px!important;font-weight:500}
.vp-rows{margin:0 -8px}
.vp-row{display:grid!important;grid-template-columns:1.45fr 1fr minmax(56px,120px) minmax(36px,56px);align-items:center;gap:16px!important;height:40px!important;padding:0 8px!important;border-radius:8px!important;background:none}
.vp-row:hover{background:rgba(0,0,0,.03)!important}
.vp-c1{display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden}
.vp-c2{min-width:0}
.vp-name{width:auto!important;flex:1 1 auto!important;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px!important;font-weight:500!important;color:#181925!important}
.vp-time{width:auto!important;margin-left:0!important;justify-self:end;text-align:right;font-size:13px!important;color:#999!important}
.vp-more{margin-top:16px;height:32px!important;font-size:13px!important}
.vp-kind{display:inline-flex!important;align-items:center;gap:6px!important;max-width:100%;height:24px!important;padding:0 10px 0 6px!important;border-radius:999px;border:1px solid #1819251a;box-shadow:none!important;background:#fff!important;font-size:12px!important;color:#181925!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vp-kind svg{color:#999!important;flex-shrink:0;width:11px;height:11px}
.vp-head{align-items:center}
.vp-stats{margin-bottom:24px;gap:12px 28px!important;padding:0!important}
.vp-statLabel,.vp-statValue{font-size:13px!important}
.vp-mark{display:inline-flex;align-items:center;flex-shrink:0}
.vp-avatar{width:17px!important;height:17px!important;font-size:8px!important}
.vp-flag{width:16px!important;height:16px!important;margin-left:-4px;border-radius:50%;overflow:hidden;box-shadow:0 0 0 1px #fff,0 0 0 2px rgba(0,0,0,.06)}
.vp-flag svg,.vp-flag img{width:16px!important;height:16px!important}
.vp-sub{min-width:0;font-size:13px!important;color:#999!important;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vp-kind.is-reply{color:#258e3f!important}
.vp-detail{padding:4px 8px 16px 33px!important;font-size:13px}
@media(max-width:640px){.vp-wrap{padding:40px 16px 96px!important}.vp-head{margin-bottom:32px!important}.vp-row{grid-template-columns:1fr auto!important}.vp-row>:nth-child(2),.vp-row>:nth-child(3){display:none!important}}
`;