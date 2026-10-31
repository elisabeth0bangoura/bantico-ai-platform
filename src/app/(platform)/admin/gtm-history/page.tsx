"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, Search } from "lucide-react";
import { collection, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

/**
 * GTM History: the decision log of every market test.
 *
 * One row per test, newest first: which audience, which channel, when, the
 * numbers (reached, accepted, replied, interested), the verdict and what it
 * means. A timeline on top shows how the tests followed each other, and the
 * next suggested market closes the story.
 *
 * Same data and verdict rules as the Audiences page and the dashboard.
 * Older outreach that was never linked to a test (for example an edited
 * campaign) is recovered from the contacted leads' industry, exactly like
 * the Audiences page does, so the history never starts in the middle.
 * Read-only: nothing on this page writes to Firestore.
 */

type Rec = Record<string, unknown>;
type Channel = "linkedin" | "email";
type Verdict = "winning" | "promising" | "weak" | "wrong" | "early";

const DAY = 86_400_000;
// Same thresholds as audiences/page.tsx and dashboard/page.tsx.
const MIN_INVITES = 100;
const MIN_AGE_DAYS = 7;
const REPLY_WINDOW_DAYS = 28;
const ACCEPT_WRONG_CHANNEL = 0.03;
const ACCEPT_NOT_LANDING = 0.15;
const ACCEPT_HEALTHY = 0.25;
const MIN_SLICE = 10;

const VERDICT: Record<Verdict, { label: string; tone: string }> = {
  winning: { label: "Working", tone: "is-win" },
  promising: { label: "Promising", tone: "is-promising" },
  weak: { label: "Not landing", tone: "is-weak" },
  wrong: { label: "Wrong channel", tone: "is-weak" },
  early: { label: "Too early", tone: "is-early" },
};

const txt = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const obj = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(txt).filter(Boolean) : txt(v) ? [txt(v)] : []);

function ms(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value < 10_000_000_000 ? value * 1000 : value;
  if (typeof value === "string") { const n = Date.parse(value); return Number.isFinite(n) ? n : 0; }
  if (typeof value === "object") {
    const t = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof t.toMillis === "function") return t.toMillis();
    if (typeof t.seconds === "number") return t.seconds * 1000;
    if (typeof t._seconds === "number") return t._seconds * 1000;
  }
  return 0;
}
const fmtDay = (t: number) => (t ? new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "–");
const pct = (part: number, whole: number) => (whole >= MIN_SLICE ? `${Math.round((part / whole) * 1000) / 10}%` : "–");

function verdictOf(r: { contacted: number; accepted: number; replied: number; interested: number; firstSentAt: number; channels: Channel[] }): Verdict {
  const { contacted, accepted, replied, interested, firstSentAt, channels } = r;
  const ageDays = firstSentAt ? (Date.now() - firstSentAt) / DAY : 0;
  const replyRate = contacted ? replied / contacted : 0;
  if (replied >= 3 && replyRate >= 0.05) return "winning";
  if (interested >= 1) return "promising";
  if (contacted < MIN_INVITES || ageDays < MIN_AGE_DAYS) return "early";
  if (channels.includes("linkedin")) {
    const acceptRate = accepted / contacted;
    if (acceptRate < ACCEPT_WRONG_CHANNEL) return "wrong";
    if (acceptRate < ACCEPT_NOT_LANDING) return "weak";
    if (ageDays >= REPLY_WINDOW_DAYS && replied === 0) return "weak";
    return acceptRate >= ACCEPT_HEALTHY ? "promising" : "early";
  }
  if (ageDays >= 14 && replied === 0) return "weak";
  return replyRate >= 0.02 ? "promising" : "early";
}

/** One plain sentence: what the numbers mean and what to do next. */
function learningOf(t: Test): string {
  const acc = t.contacted ? t.accepted / t.contacted : 0;
  const accTxt = pct(t.accepted, t.contacted);
  const stopped = t.status !== "running";
  const prefix = stopped ? "Stopped. " : "";
  const ageDays = t.firstSentAt ? Math.floor((Date.now() - t.firstSentAt) / DAY) : 0;
  switch (t.verdict) {
    case "winning":
      return `${prefix}${t.replied} replies (${pct(t.replied, t.contacted)}). This audience works: put more volume behind it.`;
    case "promising":
      if (t.interested) return `${prefix}${t.interested} interested so far. Keep going and follow up quickly.`;
      return `${prefix}${accTxt} accepted, a good sign. Replies usually follow 2–4 weeks after the request.`;
    case "wrong":
      return `${prefix}Almost nobody accepted (${accTxt}). This audience isn't reachable on LinkedIn: try email or meet them in person.`;
    case "weak":
      if (t.channels.includes("linkedin") && acc >= ACCEPT_NOT_LANDING) {
        return `${prefix}${accTxt} accepted but nobody replied in ${ageDays} days. The message or the offer doesn't fit this audience.`;
      }
      if (t.channels.includes("linkedin")) return `${prefix}Only ${accTxt} accepted. The audience isn't interested: test a different one.`;
      return `${prefix}No replies after ${ageDays} days on email. Test a different audience or message.`;
    default:
      // Not judged yet, but a clearly low accept rate is worth saying early.
      if (t.channels.includes("linkedin") && t.contacted >= 50 && acc < ACCEPT_NOT_LANDING) {
        return `${prefix}${t.contacted} reached, only ${accTxt} accepted so far: an early sign this audience may not land.`;
      }
      return t.contacted
        ? `${prefix}${t.contacted} reached so far. A verdict comes after ~${MIN_INVITES} people and ${MIN_AGE_DAYS} days.`
        : `${prefix}Nobody reached yet.`;
  }
}

// Older outreach without a linked test: recognised from the contacted
// leads' own industry / title (same list as the Audiences page).
const HISTORICAL_VERTICALS = [
  { key: "chiropractic", label: "Chiropractors", regex: /\bchiropract(?:ic|or|ors)|\bchiro\b/i },
  { key: "interior_design", label: "Interior designers", regex: /\binterior design(?:er|ers|ing)?\b/i },
  { key: "nursing_home", label: "Nursing homes", regex: /\bnursing home|senior living|assisted living\b/i },
  { key: "dental", label: "Dental practices", regex: /\bdentist|dental practice|orthodontist\b/i },
  { key: "veterinary", label: "Veterinary clinics", regex: /\bveterinarian|veterinary|vet clinic\b/i },
] as const;
function verticalOf(l: Rec) {
  const profile = [l.industry, l.companyIndustry, l.jobTitle, l.title, l.headline, l.specialty,
    l.marketName, l.audienceName, l.targetAudience, l.campaignName].map(txt).filter(Boolean).join(" ");
  return HISTORICAL_VERTICALS.find((v) => v.regex.test(profile)) || null;
}
function agentMentions(a: Rec, key: string) {
  const v = HISTORICAL_VERTICALS.find((x) => x.key === key);
  if (!v) return false;
  return v.regex.test([a.name, a.marketName, a.prospectListName, a.industry, ...arr(a.targetIndustries), ...arr(a.titles)]
    .map(txt).join(" "));
}

const sentAtOf = (l: Rec) =>
  ms(l.linkedinInviteSentAt) || ms(l.manualConnectionRequestSentAt) || ms(l.outreachSentAt) ||
  ms(l.dmSentAt) || ms(l.linkedinFirstMessageSentAt) || ms(l.emailSentAt) || ms(l.firstEmailSentAt) || ms(l.everContactedAt);
const statusOf = (l: Rec) => (txt(l.emailOutreachStatus) || txt(l.outreachStatus) || txt(l.status)).toLowerCase();
const didAccept = (l: Rec) => Boolean(
  ms(l.linkedinConnectedAt) || ms(l.connectionAcceptedAt) || l.linkedinConnectionAccepted === true ||
  txt(l.linkedinConnectionRequestStatus).toLowerCase() === "accepted" ||
  /^(connected|accepted|messaged|message_sent|dm_sent|replied|interested|qualified|meeting|booked)$/.test(statusOf(l)),
);
const didReply = (l: Rec) =>
  /repl|interested|meeting|booked|qualified/.test(statusOf(l)) ||
  Boolean(ms(l.lastReplyAt) || ms(l.repliedAt) || ms(l.linkedinRepliedAt) || ms(l.emailRepliedAt));
const isInterested = (l: Rec) => {
  const s = statusOf(l);
  if (/not[_ -]?interested|uninterested/.test(s)) return false;
  return /^(interested|qualified|positive|meeting|booked)$/.test(s) ||
    [l.emailReplyIntent, l.emailInterestStatus, l.replyIntent, l.interestStatus].some((v) => /^(interested|qualified|positive|meeting|booked)$/i.test(txt(v)));
};

type Test = {
  id: string;
  name: string;
  detail: string;
  channels: Channel[];
  status: "running" | "stopped";
  firstSentAt: number;
  lastSentAt: number;
  contacted: number;
  accepted: number;
  replied: number;
  interested: number;
  verdict: Verdict;
  href: string;
  recovered: boolean;
};

export default function GTMHistoryPage() {
  const { organisationId, workspaceId, loading } = useWorkspace() as {
    organisationId?: string; workspaceId?: string; loading?: boolean;
  };
  const pathname = usePathname() || "";
  const linkTo = (path: string) => (pathname.startsWith("/admin") ? `/admin${path}` : path);

  const [agents, setAgents] = useState<Rec[] | null>(null);
  const [leads, setLeads] = useState<Rec[] | null>(null);
  const [markets, setMarkets] = useState<Rec[] | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    setAgents(null); setLeads(null); setMarkets(null); setError("");
    if (!organisationId || !workspaceId) return;
    const root = ["Organisation", organisationId, "WorkSpace", workspaceId] as const;
    const fail = (area: string) => (e: unknown) => {
      console.error(`[Bantico GTM History] ${area} could not load`, e);
      setError(`Could not load ${area}. Check your workspace permissions.`);
    };
    const offA = onSnapshot(collection(db, ...root, "Agents"), (s) => setAgents(s.docs.map((d) => ({ ...d.data(), id: d.id }))), fail("tests"));
    const offL = onSnapshot(collection(db, ...root, "Leads"), (s) => setLeads(s.docs.map((d) => ({ ...d.data(), id: d.id }))), fail("contacts"));
    const offM = onSnapshot(collection(db, ...root, "Markets"), (s) => setMarkets(s.docs.map((d) => ({ ...d.data(), id: d.id }))), () => setMarkets([]));
    return () => { offA(); offL(); offM(); };
  }, [organisationId, workspaceId]);

  const tests = useMemo<Test[]>(() => {
    const raw = (agents || []).filter((a) => {
      if (a.deleted === true) return false;
      const type = txt(a.type).toLowerCase();
      if (type === "icp") return true;
      if (type !== "outreach") return false;
      return arr(a.sources).some((s) => s.toLowerCase() === "email") ||
        Boolean(txt(obj(obj(a.followUp).emailFirst).body) || txt(a.prospectListName));
    });
    const byId = new Map(raw.map((a) => [String(a.id), a]));
    const byMarket = new Map<string, Rec[]>();
    raw.forEach((a) => { const m = txt(a.marketId); if (m) byMarket.set(m, [...(byMarket.get(m) || []), a]); });
    const ownerOf = (l: Rec): Rec | undefined => {
      for (const f of ["emailOutreachAgentId", "icpAgentId", "prospectingAgentId", "agentId", "approvedByAgentId", "sourceAgentId", "foundByAgentId", "experimentId"]) {
        const a = byId.get(txt(l[f]));
        if (a) return a;
      }
      const m = byMarket.get(txt(l.marketId)) || [];
      return m.length === 1 ? m[0] : undefined;
    };
    const contacted = (leads || []).filter((l) => l.excluded !== true && sentAtOf(l) > 0);
    const summarise = (people: Rec[], channelsHint: Channel[]) => {
      const uniq = [...new Map(people.map((p) => [String(p.id), p])).values()];
      const times = uniq.map(sentAtOf).filter(Boolean);
      const li = uniq.some((p) => ms(p.linkedinInviteSentAt) || ms(p.linkedinFirstMessageSentAt) || ms(p.manualConnectionRequestSentAt));
      const em = uniq.some((p) => ms(p.emailSentAt) || ms(p.firstEmailSentAt));
      const channels: Channel[] = channelsHint.length ? channelsHint : [...(li || !em ? ["linkedin" as Channel] : []), ...(em ? ["email" as Channel] : [])];
      const r = {
        contacted: uniq.length,
        accepted: uniq.filter(didAccept).length,
        replied: uniq.filter(didReply).length,
        interested: uniq.filter(isInterested).length,
        firstSentAt: times.length ? Math.min(...times) : 0,
        lastSentAt: times.length ? Math.max(...times) : 0,
        channels,
      };
      return { ...r, verdict: verdictOf(r) };
    };

    // Recovered older tests (not linked to any saved test that targets them).
    const legacy = new Map<string, { label: string; people: Rec[] }>();
    for (const l of contacted) {
      const v = verticalOf(l);
      if (!v) continue;
      const owner = ownerOf(l);
      if (owner && agentMentions(owner, v.key)) continue;
      const g = legacy.get(v.key) || { label: v.label, people: [] };
      g.people.push(l);
      legacy.set(v.key, g);
    }
    const recovered: Test[] = [...legacy.entries()].filter(([, g]) => g.people.length >= 5).map(([key, g]) => {
      const s = summarise(g.people, []);
      return {
        id: `recovered:${key}`, name: g.label, detail: "Earlier outreach, recovered from contacted people",
        status: "stopped", href: linkTo("/audiences"), recovered: true, ...s,
      };
    });
    const claimed = new Set(recovered.flatMap((t) => legacy.get(t.id.replace("recovered:", ""))?.people.map((p) => String(p.id)) || []));

    const assigned = new Map<string, Rec[]>();
    for (const l of contacted) {
      if (claimed.has(String(l.id))) continue;
      const owner = ownerOf(l);
      if (owner) assigned.set(String(owner.id), [...(assigned.get(String(owner.id)) || []), l]);
    }
    const regular: Test[] = raw.flatMap((a) => {
      const id = String(a.id);
      const people = assigned.get(id) || [];
      const sources = arr(a.sources).map((s) => s.toLowerCase());
      const type = txt(a.type).toLowerCase();
      const channels: Channel[] = [
        ...(sources.includes("linkedin") || (type === "icp" && !sources.length) ? ["linkedin" as Channel] : []),
        ...(sources.includes("email") || type === "outreach" ? ["email" as Channel] : []),
      ];
      const s = summarise(people, channels);
      const rawStatus = (txt(obj(a.prospecting).status) || txt(a.status)).toLowerCase();
      const running = a.archived !== true && (a.active === true || /running|active|live|searching/.test(rawStatus)) &&
        !/paused|stopped|completed|archived/.test(rawStatus);
      // A test that never reached anyone isn't history yet.
      if (!s.contacted && !running) return [];
      const industries = [txt(a.industry), ...arr(a.targetIndustries)].filter(Boolean);
      const titles = arr(a.titles);
      const locations = arr(a.locations);
      return [{
        id, name: txt(a.name) || txt(a.marketName) || txt(a.prospectListName) || "Untitled test",
        detail: [industries.slice(0, 2).join(", "), titles.slice(0, 2).join(", ") + (titles.length > 2 ? ` +${titles.length - 2}` : ""), locations.slice(0, 2).join(", ")]
          .filter(Boolean).join(" · "),
        status: running ? "running" as const : "stopped" as const,
        href: type === "outreach" ? linkTo(`/agents/${encodeURIComponent(id)}`) : linkTo(`/reports/${encodeURIComponent(id)}`),
        recovered: false,
        ...s,
        firstSentAt: s.firstSentAt || ms(a.startedAt) || ms(a.createdAt),
        lastSentAt: s.lastSentAt || ms(a.startedAt) || ms(a.createdAt),
      }];
    });
    return [...regular, ...recovered].sort((x, y) => y.firstSentAt - x.firstSentAt);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents, leads, pathname]);

  const nextUp = useMemo(() => (markets || [])
    .filter((m) => txt(m.name) && (!txt(m.status) || txt(m.status).toLowerCase() === "suggested"))
    .sort((a, b) => (Number(b.batchNumber) || 0) - (Number(a.batchNumber) || 0) ||
      Number(b.origin === "results" || b.basis === "engagement") - Number(a.origin === "results" || a.basis === "engagement") ||
      (Number(a.rank) || 99) - (Number(b.rank) || 99))[0] || null, [markets]);

  const q = search.trim().toLowerCase();
  const rows = tests.filter((t) => !q || `${t.name} ${t.detail}`.toLowerCase().includes(q));
  const isLoading = loading || (Boolean(organisationId && workspaceId) && (agents === null || leads === null));

  const totals = {
    tests: tests.length,
    reached: tests.reduce((s, t) => s + t.contacted, 0),
    accepted: tests.reduce((s, t) => s + t.accepted, 0),
    replied: tests.reduce((s, t) => s + t.replied, 0),
  };

  // Timeline: oldest test at the top, from its first to its last send
  // (a running test continues to today).
  const now = Date.now();
  const dated = [...tests].filter((t) => t.firstSentAt).sort((a, b) => a.firstSentAt - b.firstSentAt);
  const start = dated.length ? dated[0].firstSentAt - 2 * DAY : now - 30 * DAY;
  const end = now + 3 * DAY;
  const span = Math.max(DAY, end - start);
  const x = (t: number) => Math.max(0, Math.min(100, ((t - start) / span) * 100));
  const ticks = [0, 1, 2, 3, 4].map((i) => start + (span * i) / 4);

  const openNext = () => {
    if (!nextUp) return;
    const params = new URLSearchParams({ start: "find-customers", marketId: String(nextUp.id), market: txt(nextUp.name), roles: txt(nextUp.roles) });
    if (txt(nextUp.company)) params.set("company", txt(nextUp.company));
    window.location.assign(`${linkTo("/agents")}?${params.toString()}`);
  };

  return (
    <div className="gh-page">
      <style>{CSS}</style>
      <div className="gh-heading">
        <div>
          <h1>GTM History</h1>
          <p>Every market we tested, what happened, and what we learned.</p>
        </div>
        <Link href={linkTo("/experiments")} className="gh-pageLink">View experiments <ArrowRight size={14} /></Link>
      </div>

      <main className="gh-main">
        {error ? <p className="gh-error" role="alert">{error}</p> : null}

        <section className="gh-kpis" aria-label="Summary">
          <div><span>Markets tested</span><strong>{isLoading ? "–" : totals.tests}</strong></div>
          <div><span>People reached</span><strong>{isLoading ? "–" : totals.reached.toLocaleString("en-US")}</strong></div>
          <div><span>Accepted</span><strong>{isLoading ? "–" : totals.accepted.toLocaleString("en-US")}</strong><em>{pct(totals.accepted, totals.reached)}</em></div>
          <div><span>Replied</span><strong>{isLoading ? "–" : totals.replied.toLocaleString("en-US")}</strong><em>{pct(totals.replied, totals.reached)}</em></div>
        </section>

        {dated.length ? (
          <section className="gh-card">
            <header className="gh-cardHead">
              <h2>Timeline</h2>
              <div className="gh-legend">
                <span><i className="is-li" />LinkedIn</span>
                <span><i className="is-em" />Email</span>
              </div>
            </header>
            <div className="gh-tl">
              {dated.map((t) => {
                const left = x(t.firstSentAt);
                const right = x(t.status === "running" ? now : Math.max(t.lastSentAt, t.firstSentAt + DAY));
                return (
                  <div key={t.id} className={`gh-tlRow${hover === t.id ? " is-hover" : ""}`} onMouseEnter={() => setHover(t.id)} onMouseLeave={() => setHover(null)}>
                    <span className="gh-tlName">{t.name}</span>
                    <span className="gh-tlTrack">
                      {ticks.map((tick) => <i key={tick} style={{ left: `${x(tick)}%` }} />)}
                      <a
                        href={`#test-${t.id}`}
                        className={`gh-tlBar ${t.channels.includes("email") && !t.channels.includes("linkedin") ? "is-em" : "is-li"}`}
                        style={{ left: `${left}%`, width: `${Math.max(1.5, right - left)}%` }}
                        title={`${t.name}: ${fmtDay(t.firstSentAt)} – ${t.status === "running" ? "now" : fmtDay(t.lastSentAt)}`}
                      >
                        <span>{VERDICT[t.verdict].label}</span>
                      </a>
                    </span>
                  </div>
                );
              })}
              <div className="gh-tlAxis">
                <span />
                <span className="gh-tlTicks">
                  {ticks.map((tick, i) => (
                    <em key={tick} style={{ left: `${x(tick)}%` }} className={i === 0 ? "is-first" : i === ticks.length - 1 ? "is-last" : ""}>
                      {fmtDay(tick)}
                    </em>
                  ))}
                </span>
              </div>
            </div>
          </section>
        ) : null}

        <section className="gh-card">
          <header className="gh-cardHead">
            <h2>What we tested and learned</h2>
            <label className="gh-search">
              <Search size={14} aria-hidden="true" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search markets" aria-label="Search markets" />
            </label>
          </header>

          {isLoading ? (
            <div className="gh-empty">Loading…</div>
          ) : !tests.length ? (
            <div className="gh-empty">No markets tested yet. Your first test shows up here once people have been reached.</div>
          ) : (
            <ol className="gh-log">
              {nextUp && !q ? (
                <li className="gh-entry is-next">
                  <span className="gh-dot" aria-hidden="true" />
                  <div className="gh-entryMain">
                    <div className="gh-entryTop">
                      <span className="gh-when">Next</span>
                      <span className="gh-name">{txt(nextUp.name)}</span>
                    </div>
                    <p className="gh-learn">{txt(nextUp.evidence) || txt(nextUp.why)}</p>
                  </div>
                  <button type="button" className="gh-pill" onClick={openNext}>Test</button>
                </li>
              ) : null}
              {rows.map((t) => (
                <li key={t.id} id={`test-${t.id}`} className="gh-entry">
                  <span className={`gh-dot ${VERDICT[t.verdict].tone}`} aria-hidden="true" />
                  <div className="gh-entryMain">
                    <div className="gh-entryTop">
                      <span className="gh-when">
                        {fmtDay(t.firstSentAt)} – {t.status === "running" ? "now" : fmtDay(t.lastSentAt)}
                      </span>
                      <Link href={t.href} className="gh-name">{t.name}</Link>
                      {t.channels.map((c) => <span key={c} className="gh-tag">{c === "linkedin" ? "LinkedIn" : "Email"}</span>)}
                      {t.status === "running" ? <span className="gh-tag is-live">Running</span> : null}
                      <span className={`gh-verdict ${VERDICT[t.verdict].tone}`}>{VERDICT[t.verdict].label}</span>
                    </div>
                    {t.detail ? <p className="gh-detail">{t.detail}</p> : null}
                    <div className="gh-stats">
                      <span><b>{t.contacted.toLocaleString("en-US")}</b> reached</span>
                      {t.channels.includes("linkedin") ? <span><b>{pct(t.accepted, t.contacted)}</b> accepted</span> : null}
                      <span><b>{t.replied}</b> replied</span>
                      <span><b>{t.interested}</b> interested</span>
                    </div>
                    <p className="gh-learn">{learningOf(t)}</p>
                  </div>
                </li>
              ))}
              {!rows.length && q ? <li className="gh-empty">No market matches “{search}”.</li> : null}
            </ol>
          )}
        </section>
      </main>
    </div>
  );
}

const CSS = `
.gh-page { min-height: 100%; background: #fff; color: #2a2a2f; -webkit-font-smoothing: antialiased; }
.gh-page *, .gh-page *::before, .gh-page *::after { box-sizing: border-box; }
.gh-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 28px 32px 20px; }
.gh-heading h1 { margin: 0; font-size: 26px; line-height: 32px; font-weight: 600; letter-spacing: -0.3px; }
.gh-heading p { margin: 6px 0 0; font-size: 14px; line-height: 20px; color: #8f8f91; }
.gh-pageLink { display: inline-flex; align-items: center; gap: 6px; padding: 8px 10px; border-radius: 6px; color: #4f44e0; font-size: 13px; font-weight: 500; text-decoration: none; white-space: nowrap; }
.gh-pageLink:hover { background: #f6f6f6; }
.gh-main { display: flex; flex-direction: column; gap: 16px; padding: 0 32px 40px; }
.gh-error { margin: 0; padding: 10px 12px; border-radius: 6px; background: #fff1ed; color: #a43d25; font-size: 13px; }

.gh-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border: 1px solid #e9e9e9; border-radius: 10px; }
.gh-kpis > div { display: flex; flex-direction: column; gap: 4px; padding: 16px 20px; }
.gh-kpis > div + div { border-left: 1px solid #e9e9e9; }
.gh-kpis span { font-size: 13px; color: #626266; }
.gh-kpis strong { font-size: 26px; line-height: 32px; font-weight: 600; font-variant-numeric: tabular-nums; }
.gh-kpis em { font-style: normal; font-size: 12px; color: #8f8f91; }

.gh-card { border: 1px solid #e9e9e9; border-radius: 10px; background: #fff; overflow: hidden; }
.gh-cardHead { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 60px; padding: 12px 20px; border-bottom: 1px solid #e9e9e9; }
.gh-cardHead h2 { margin: 0; font-size: 16px; font-weight: 600; }
.gh-legend { display: flex; gap: 14px; font-size: 12px; color: #626266; }
.gh-legend span { display: inline-flex; align-items: center; gap: 6px; }
.gh-legend i { width: 10px; height: 10px; border-radius: 3px; }
.gh-legend i.is-li, .gh-tlBar.is-li { background: #7856FF; }
.gh-legend i.is-em, .gh-tlBar.is-em { background: #80E1D9; }

.gh-tl { padding: 14px 20px 10px; }
.gh-tlRow, .gh-tlAxis { display: grid; grid-template-columns: minmax(200px, 280px) 1fr; align-items: center; gap: 16px; }
.gh-tlRow { min-height: 40px; border-radius: 6px; }
.gh-tlRow.is-hover { background: #fafafa; }
.gh-tlName { padding-left: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: #2a2a2f; }
.gh-tlTrack { position: relative; height: 40px; }
.gh-tlTrack > i { position: absolute; top: 0; bottom: 0; width: 1px; background: #f0f0f0; }
.gh-tlBar { position: absolute; top: 9px; height: 22px; min-width: 8px; border-radius: 4px; display: flex; align-items: center; overflow: hidden; text-decoration: none; }
.gh-tlBar span { padding: 0 8px; font-size: 11px; font-weight: 500; color: #fff; white-space: nowrap; }
.gh-tlBar.is-em span { color: #1d4e49; }
.gh-tlTicks { position: relative; height: 22px; }
.gh-tlTicks em { position: absolute; top: 4px; transform: translateX(-50%); font-style: normal; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #8f8f91; white-space: nowrap; }
.gh-tlTicks em.is-first { transform: none; }
.gh-tlTicks em.is-last { transform: translateX(-100%); }

.gh-search { display: inline-flex; align-items: center; gap: 6px; width: 220px; height: 30px; padding: 0 10px; border-radius: 6px; background: #f6f6f6; color: #8f8f91; }
.gh-search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; font: inherit; font-size: 13px; color: #2a2a2f; }

.gh-log { margin: 0; padding: 8px 0; list-style: none; }
.gh-entry { position: relative; display: flex; align-items: flex-start; gap: 14px; padding: 14px 20px 14px 44px; }
.gh-entry + .gh-entry { border-top: 1px solid #f0f0f0; }
.gh-entry::before { content: ""; position: absolute; left: 25px; top: 0; bottom: 0; width: 2px; background: #f0f0f0; }
.gh-entry:first-child::before { top: 22px; }
.gh-entry:last-child::before { bottom: calc(100% - 22px); }
.gh-dot { position: absolute; left: 20px; top: 17px; width: 12px; height: 12px; border-radius: 999px; background: #d4d4d6; box-shadow: 0 0 0 3px #fff; }
.gh-dot.is-win { background: #2f9e6e; }
.gh-dot.is-promising { background: #7856FF; }
.gh-dot.is-weak { background: #FF7557; }
.gh-entry.is-next .gh-dot { background: #fff; border: 2px dashed #7856FF; }
.gh-entryMain { display: flex; flex-direction: column; gap: 6px; flex: 1; min-width: 0; }
.gh-entryTop { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.gh-when { min-width: 120px; font-size: 12px; color: #8f8f91; font-variant-numeric: tabular-nums; }
.gh-name { font-size: 14px; font-weight: 600; color: #2a2a2f; text-decoration: none; }
a.gh-name:hover { color: #4f44e0; }
.gh-tag { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 4px; background: #f6f6f6; color: #626266; font-size: 11px; font-weight: 500; }
.gh-tag.is-live { background: #e7f5ee; color: #217d57; }
.gh-verdict { display: inline-flex; align-items: center; height: 22px; margin-left: auto; padding: 0 8px; border-radius: 4px; font-size: 12px; font-weight: 500; }
.gh-verdict.is-win { background: #e7f5ee; color: #217d57; }
.gh-verdict.is-promising { background: #edecfc; color: #463dbb; }
.gh-verdict.is-weak { background: #fdeeea; color: #bc452d; }
.gh-verdict.is-early { background: #f6f6f6; color: #626266; }
.gh-detail { margin: 0; padding-left: 128px; font-size: 12px; color: #8f8f91; }
.gh-stats { display: flex; flex-wrap: wrap; gap: 18px; padding-left: 128px; font-size: 13px; color: #626266; }
.gh-stats b { color: #2a2a2f; font-weight: 600; font-variant-numeric: tabular-nums; }
.gh-learn { margin: 0; padding-left: 128px; font-size: 13px; line-height: 19px; color: #2a2a2f; }
.gh-entry.is-next .gh-learn { color: #463dbb; }
.gh-pill { flex: none; height: 30px; padding: 0 12px; border: 0; border-radius: 6px; background: #f6f6f6; color: #2a2a2f; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
.gh-pill:hover { background: #ececec; }
.gh-empty { padding: 40px 20px; text-align: center; font-size: 13px; color: #8f8f91; list-style: none; }

@media (max-width: 900px) {
  .gh-heading { padding: 18px 16px 12px; }
  .gh-main { padding: 0 16px 32px; }
  .gh-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .gh-kpis > div:nth-child(3) { border-left: 0; }
  .gh-kpis > div:nth-child(n+3) { border-top: 1px solid #e9e9e9; }
  .gh-tlRow, .gh-tlAxis { grid-template-columns: 110px 1fr; }
  .gh-detail, .gh-stats, .gh-learn { padding-left: 0; }
  .gh-when { min-width: 0; }
  .gh-verdict { margin-left: 0; }
  .gh-search { width: 140px; }
}
`;