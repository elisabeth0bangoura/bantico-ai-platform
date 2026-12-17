"use client";

/*
 * Bantico Home.
 *  - Team (admin): Supabase project overview, copied 1:1 — "Get connected" tiles,
 *    metric cards with warnings/errors, "Advisor". Data: getOpsOverview.
 *  - Customers: Uber "Request a ride" page on a white background — request outreach,
 *    explore services, your orders + how it works. Data: their own workspace.
 */

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { httpsCallable } from "firebase/functions";
import { collection, doc, getDoc, getDocs, onSnapshot, query, where } from "firebase/firestore";
import {
  Check, ChevronLeft, ChevronRight, Clock, Network, RefreshCw, Send, Users,
} from "lucide-react";

import { db, functions } from "@/lib/firebaseClient";
import { useWorkspace } from "@/app/(platform)/WorkspaceContext";
import { useViewMode } from "@/app/(platform)/useViewMode";

/* ------------------------------ Types ------------------------------ */

type Health = "ok" | "warning" | "stalled" | "stopped" | "idle";
type Engine = { id: string; type: string; name: string; sources: string[]; replyMode: "off" | "draft" | "auto" | null; lastRunAtMs: number; notes: string[]; health: Health; reason: string };
type CustomerRow = {
  organisationId: string; workspaceId: string; name: string; billingStatus: string | null; emergencyStopped: boolean;
  playbookStatus: "approved" | "draft" | "missing"; health: Health; agents: Engine[]; linkedinConnected?: boolean;
  stats: { leads: number; found7d: number; sentToday: number; sent7d: number; followUpsToday: number; followUps7d: number; replies7d: number; waitingReview: number; interested: number; handedOff: number; lastActivityMs: number;
    requests7d?: number; requests30d?: number; accepted30d?: number; lastRequestAtMs?: number; replies30d?: number; lastReplyAtMs?: number };
};

/* Per customer: is outreach going out, and are replies coming in.
 * LinkedIn and email are judged separately: email customers have no LinkedIn
 * connection and no connection requests, so they're judged by emails sent. */
type Tone = "bad" | "good" | "off";
const isEmailEngine = (a: Engine) => a.sources.some((s) => s.toLowerCase() === "email");
function channelsOf(c: CustomerRow) {
  const live = c.agents.filter((a) => a.type !== "followups" && ["ok", "warning", "stalled"].includes(a.health));
  return { email: live.some(isEmailEngine), linkedin: live.some((a) => !isEmailEngine(a)) };
}
const emailOnly = (c: CustomerRow) => { const ch = channelsOf(c); return ch.email && !ch.linkedin; };
function sendingStatus(c: CustomerRow, now: number): { tone: Tone; label: string; note: string } {
  const ch = channelsOf(c);
  if (c.emergencyStopped) return { tone: "off", label: "Stopped", note: "Stop all outreach is on" };
  if (!ch.email && !ch.linkedin) return { tone: "off", label: "Off", note: "No campaign running" };
  const notes: string[] = [];
  let good = false;
  if (ch.linkedin) {
    const last = Number(c.stats.lastRequestAtMs || 0);
    if (c.linkedinConnected === false) notes.push("LinkedIn not connected");
    else if (last && now - last < 2 * 86400000) good = true;
    else notes.push(last ? `LinkedIn: nothing sent for ${Math.floor((now - last) / 86400000)} days` : "LinkedIn: nothing sent yet");
  }
  if (ch.email) {
    // Email sends are counted in sent / followUps (requests are LinkedIn only).
    const today = Number(c.stats.sentToday || 0) + Number(c.stats.followUpsToday || 0);
    const week = Number(c.stats.sent7d || 0) + Number(c.stats.followUps7d || 0);
    if (today > 0 || week > 0) good = true;
    else notes.push("Email: nothing sent in 7 days");
  }
  if (good) return { tone: "good", label: "Sending", note: notes.join(" · ") };
  return { tone: "bad", label: "Not sending", note: notes.join(" · ") };
}
function replyStatus(c: CustomerRow): { tone: Tone; label: string } {
  const replies = Math.max(Number(c.stats.replies30d || 0), Number(c.stats.replies7d || 0));
  if (replies > 0) return { tone: "good", label: "Getting replies" };
  // Too early to judge with only a few people reached.
  const enoughLinkedIn = Number(c.stats.accepted30d || 0) >= 5 || Number(c.stats.requests30d || 0) >= 30;
  const enoughEmail = channelsOf(c).email && Number(c.stats.sent7d || 0) + Number(c.stats.followUps7d || 0) >= 100;
  if (enoughLinkedIn || enoughEmail) return { tone: "bad", label: "No replies" };
  return { tone: "off", label: "Too early" };
}
const TONE_RANK: Record<Tone, number> = { bad: 0, off: 1, good: 2 };
type Overview = {
  generatedAtMs: number;
  scheduler: { lastRunAtMs: number; totalWorkspaces: number };
  totals: { customers: number; agents: number; agentsOk: number; agentsWarning: number; agentsStopped: number; found7d: number; sentToday: number; sent7d: number; followUpsToday: number; followUps7d: number; replies7d: number; waitingReview: number; interested: number; handedOff: number };
  series: { day: string; sent: number; followUps: number; replies: number; found: number; requests?: number }[];
  attention: { level: "error" | "warning"; customer: string; text: string; detail?: string; organisationId?: string; workspaceId?: string }[];
  customers: CustomerRow[];
};

const EMPTY: Overview = {
  generatedAtMs: 0,
  scheduler: { lastRunAtMs: 0, totalWorkspaces: 0 },
  totals: { customers: 0, agents: 0, agentsOk: 0, agentsWarning: 0, agentsStopped: 0, found7d: 0, sentToday: 0, sent7d: 0, followUpsToday: 0, followUps7d: 0, replies7d: 0, waitingReview: 0, interested: 0, handedOff: 0 },
  series: Array.from({ length: 14 }, (_, i) => ({ day: String(i), sent: 0, followUps: 0, replies: 0, found: 0 })),
  attention: [],
  customers: [],
};


/* ------------------------------ Styles ------------------------------ */

const CSS = `
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;450;500;600;700&family=Source+Code+Pro:wght@400;500&display=swap");
.sb{--sb-border:#ececee;--sb-fg:#171717;--sb-light:#6f6f6f;--sb-lighter:#8f8f8f;--sb-brand:#3ecf8e;--sb-warning:#e0961a;--sb-destructive:#e5484d;
 --sb-purple:#b5a5f2;--sb-purple-hover:#a897ec;--ub-grey:#f6f6f6;font-family:Inter,system-ui,"Helvetica Neue",Helvetica,Arial,sans-serif;font-size:14px;font-weight:400;line-height:1.5;color:var(--sb-fg);
 -webkit-font-smoothing:antialiased;background:#fdfdfd;min-height:100vh}
.sb *{box-sizing:border-box}
.sb button,.sb input,.sb select{font:inherit}
.sb button{cursor:pointer}
.sb a{color:inherit}

/* ---- Admin: Supabase project overview ---- */
.sb-wrap{max-width:1600px;margin:0 auto;padding:48px 40px 128px}
.sb-section{margin-top:56px}
.sb-section:first-child{margin-top:0}
.sb-section-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:24px}
.sb-section-head h2{margin:0;font-size:20px;font-weight:500;letter-spacing:-.01em}
.sb-connect{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));border:1px dashed #dcdce0;border-radius:8px;overflow:hidden}
.sb-connect a{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:32px 12px;text-align:center;text-decoration:none;border-left:1px dashed #dcdce0}
.sb-connect a:first-child{border-left:0}
.sb-connect a:hover{background:#fafafa}
.sb-connect strong{font-size:14px;font-weight:500;margin-top:8px}
.sb-connect span{font-size:13px;color:var(--sb-light)}
.sb-total{display:flex;align-items:baseline;gap:6px;font-size:20px;line-height:28px}
.sb-total span:last-child{color:var(--sb-light)}
.sb-btn{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;border:1px solid var(--sb-border);border-radius:6px;background:#fff;color:var(--sb-fg);font-size:13px;font-weight:500;white-space:nowrap;text-decoration:none}
.sb-btn:hover{background:#f7f7f8}
.sb-mc{height:256px;display:flex;flex-direction:column;overflow:hidden;border-radius:8px;border:1px solid var(--sb-border);background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.03)}
.sb-mc-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:20px 20px 0}
.sb-mc-label{margin:0;font-family:"Source Code Pro",Menlo,monospace;font-size:12px;font-weight:500;line-height:16px;text-transform:uppercase;color:var(--sb-fg);letter-spacing:.06em}
.sb-mc-num{display:block;font-size:20px;line-height:28px;margin-top:4px}
.sb-mc-flags{display:flex;gap:14px}
.sb-mc-flag{display:flex;flex-direction:column;align-items:flex-end}
.sb-mc-flag div{display:flex;align-items:center;gap:5px}
.sb-mc-flag i{width:6px;height:6px;border-radius:50%;display:block}
.sb-mc-flag small{font-family:"Source Code Pro",Menlo,monospace;font-size:10px;font-weight:500;letter-spacing:.06em;text-transform:uppercase;color:var(--sb-light)}
.sb-mc-flag strong{font-size:16px;line-height:24px;font-weight:450}
.sb-mc-body{flex:1;min-height:0;padding:16px 24px 18px;display:flex;flex-direction:column}
.sb-mc-plot{position:relative;flex:1;min-height:0;margin-bottom:12px}
.sb-mc-bars{position:absolute;inset:0;display:flex;align-items:flex-end;gap:2px;border-bottom:1px solid #e4e4e7}
.sb-mc-slot{flex:1;height:100%;display:flex;align-items:flex-end;justify-content:center;min-width:0}
.sb-mc-bar{width:100%;max-width:8px;background:var(--sb-purple)}
.sb-mc-slot.is-hover .sb-mc-bar{background:var(--sb-purple-hover)}
.sb-mc-cross{position:absolute;top:0;bottom:0;width:1px;background:#e4e4e7;pointer-events:none}
.sb-mc-tip{position:absolute;top:0;transform:translateX(-50%);background:#fff;border:1px solid var(--sb-border);border-radius:6px;box-shadow:0 4px 12px rgba(0,0,0,.08);padding:6px 8px;font-size:12px;white-space:nowrap;pointer-events:none;z-index:2}
.sb-mc-tip span{display:block;font-family:"Source Code Pro",Menlo,monospace;font-size:10px;color:var(--sb-lighter);margin-bottom:2px}
.sb-mc-axis{display:flex;justify-content:space-between;font-family:"Source Code Pro",Menlo,monospace;font-size:10px;color:var(--sb-lighter)}
.sb-chartrow-wrap{position:relative}
.sb-chartrow{display:flex;gap:20px;overflow-x:auto;scrollbar-width:none;--column-width:max(300px,calc((100% - 60px)/4))}
.sb-chartrow::-webkit-scrollbar{display:none}
.sb-chartcol{flex:0 0 var(--column-width);width:var(--column-width)}
.sb-arrow{position:absolute;top:50%;transform:translateY(-50%);width:40px;height:40px;border-radius:50%;border:1px solid var(--sb-border);background:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 3px rgba(0,0,0,.08);z-index:3}
.sb-arrow.prev{left:-20px}.sb-arrow.next{right:-20px}
.sb-range{display:inline-flex;align-items:center;gap:10px;height:36px;padding:0 12px;border:1px solid var(--sb-border);border-radius:6px;background:#fff;font-size:14px;color:var(--sb-fg)}
.sb-range-menu{position:absolute;right:0;top:38px;z-index:20;background:#fff;border:1px solid var(--sb-border);border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,.08);padding:4px;min-width:180px}
.sb-range-menu button{display:flex;justify-content:space-between;align-items:center;width:100%;border:0;background:transparent;padding:6px 8px;border-radius:4px;font-size:13px;text-align:left}
.sb-range-menu button:hover,.sb-range-menu button[aria-checked=true]{background:#f7f7f8}
.sb-advisor{border:1px solid var(--sb-border);border-radius:8px;min-height:300px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;color:var(--sb-light);font-size:14px;text-align:center;padding:40px}
.sb-advisor strong{color:var(--sb-fg);font-weight:450}
.sb-issue{display:flex;align-items:center;gap:14px;padding:16px 20px;border-top:1px solid var(--sb-border)}
.sb-issue:first-child{border-top:0}
.sb-dot{width:6px;height:6px;border-radius:50%;flex:0 0 auto;display:inline-block}
.sb-sub{font-size:13px;color:var(--sb-light)}
.sb-err{margin-bottom:24px;padding:10px 12px;border-radius:6px;border:1px solid rgba(229,72,77,.3);background:#fff8f8;color:#b42318;font-size:13px}
@media(max-width:1100px){.sb-connect{grid-template-columns:repeat(3,minmax(0,1fr))}.sb-connect a:nth-child(4){border-left:0}.sb-connect a:nth-child(n+4){border-top:1px dashed #dcdce0}}
@media(max-width:700px){.sb-wrap{padding:24px 16px 80px}.sb-connect{grid-template-columns:repeat(2,minmax(0,1fr))}}

/* ---- Home (customer + team): Uber layout, Bantico UI — white cards, hairline borders, Supabase buttons ---- */
.ub{max-width:none;margin:0;padding:40px 40px 120px}
.ub h1{font-size:44px;line-height:1.1;font-weight:700;letter-spacing:-.035em;margin:0}
.ub h2{font-size:28px;line-height:1.2;font-weight:700;letter-spacing:-.025em;margin:0 0 24px}
.ub-hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:48px;align-items:start}
.ub-pill{display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 12px;border-radius:6px;background:#fff;border:1px solid #e4e4e7;box-shadow:0 1px 2px rgba(0,0,0,.05);font-size:14px;font-weight:500;color:var(--sb-fg);margin:28px 0 16px;cursor:pointer}
.ub-menu{position:absolute;left:0;top:calc(100% - 10px);z-index:30;width:340px;background:#fff;border:1px solid #ececee;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.08);padding:4px}
.ub-menu button{display:flex;align-items:center;gap:12px;width:100%;border:0;background:transparent;padding:8px;border-radius:6px;text-align:left;color:var(--sb-fg)}
.ub-menu button:hover,.ub-menu button[aria-selected=true]{background:#f7f7f8}
.ub-menu b{display:block;font-size:14px;font-weight:500}
.ub-menu small{display:block;font-size:12px;color:var(--sb-light)}
.ub-fields{display:flex;flex-direction:column;gap:10px;max-width:560px}
.ub-field{display:flex;align-items:center;gap:10px;height:44px;padding:0 14px;border-radius:6px;background:#fff;border:1px solid #e4e4e7;color:var(--sb-lighter)}
.ub-field:focus-within{border-color:var(--sb-purple);box-shadow:0 0 0 3px rgba(181,165,242,.3)}
.ub-field input{flex:1;border:0;background:transparent;outline:none;font-size:15px;color:var(--sb-fg);min-width:0}
.ub-field input::placeholder{color:#8f8f8f}
.ub-cta{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;padding:0 16px;border-radius:6px;border:1px solid #a393ec;background:var(--sb-purple);color:#171717;font-size:14px;font-weight:500;text-decoration:none;margin-top:16px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
.ub-cta:hover{background:var(--sb-purple-hover)}
.ub-panel{border-radius:12px;background:#fff;border:1px solid #ececee;padding:24px;min-height:360px;display:flex;flex-direction:column}
.ub-panel h3{font-size:20px;font-weight:700;letter-spacing:-.02em;margin:0}
.ub-order{background:#fff;border:1px solid #ececee;border-radius:10px;padding:18px;margin-top:16px}
.ub-order + .ub-order{margin-top:12px}
.ub-chip{display:inline-flex;align-items:center;height:24px;padding:0 8px;border-radius:4px;background:#e9f7ef;color:#1f7a4a;font-size:12px;font-weight:600;white-space:nowrap}
.ub-chip.done{background:#e9f7ef;color:#1f7a4a}
.ub-chip.setup{background:#fff;border:1px solid rgba(224,150,26,.6);color:#a35d00}
.ub-stats{display:flex;gap:32px;font-family:"Source Code Pro",Menlo,monospace;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#8f8f8f}
.ub-stats span{display:flex;flex-direction:column}
.ub-stats b{display:block;order:2;font-family:Inter,system-ui,sans-serif;font-size:20px;font-weight:400;letter-spacing:0;text-transform:none;color:var(--sb-fg);margin-top:2px}
.ub-section{margin-top:56px}
.ub-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.ub-card{position:relative;border-radius:12px;background:#fff;border:1px solid #ececee;padding:20px;min-height:190px;display:flex;flex-direction:column}
.ub-card h4{font-size:16px;font-weight:600;margin:14px 0 6px}
.ub-card p{font-size:14px;line-height:1.55;margin:0;color:var(--sb-light)}
.ub-ico{width:36px;height:36px;border-radius:6px;background:#fff;border:1px solid #e4e4e7;display:grid;place-items:center;color:#525252}
.ub-details{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:6px;background:#fff;border:1px solid #e4e4e7;box-shadow:0 1px 2px rgba(0,0,0,.05);color:var(--sb-fg);font-size:13px;font-weight:500;text-decoration:none;margin-top:auto;align-self:flex-start;cursor:pointer}
.ub-details:hover{background:#fafafa;border-color:#d4d4d8}
.ub-plan{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:16px;align-items:start}
.ub-list{border-radius:12px;background:#fff;border:1px solid #ececee;padding:4px 24px}
.ub-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px 0;border-top:1px solid #ececee}
.ub-row:first-of-type{border-top:0}
.ub-benefits{border:1px solid #ececee;border-radius:12px;background:#fff;padding:20px 24px}
.ub-benefits h4{font-size:18px;font-weight:700;margin:0 0 6px}
.ub-benefit{display:flex;gap:14px;align-items:center;padding:14px 0;border-top:1px solid #ececee;font-size:14px;line-height:1.5}
.ub-benefit:first-of-type{border-top:0}
.ub-benefit svg{flex:0 0 auto;color:#525252}
@media(max-width:960px){.ub-hero,.ub-plan{grid-template-columns:1fr;gap:32px}.ub-cards{grid-template-columns:1fr}.ub h1{font-size:34px}.ub h2{font-size:24px}}
/* Supabase metric card */
.sc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}
.sc{height:256px;display:flex;flex-direction:column;border:1px solid #ececee;border-radius:8px;background:#fff;overflow:hidden}
.sc-head{display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding:18px 20px 0}
.sc-label{margin:0;font-family:"Source Code Pro",Menlo,monospace;font-size:12px;font-weight:500;letter-spacing:.06em;text-transform:uppercase;color:#171717}
.sc-num{display:block;font-size:20px;line-height:28px;margin-top:2px}
.sc-flags{display:flex;gap:14px}
.sc-flag{display:flex;flex-direction:column;align-items:flex-end}
.sc-flag div{display:flex;align-items:center;gap:6px}
.sc-flag i{width:6px;height:6px;border-radius:50%;display:block}
.sc-flag small{font-family:"Source Code Pro",Menlo,monospace;font-size:11px;font-weight:500;letter-spacing:.06em;text-transform:uppercase;color:#6f6f6f}
.sc-flag strong{font-size:16px;line-height:24px;font-weight:400}
.sc-body{flex:1;min-height:0;padding:12px 20px 16px;display:flex;flex-direction:column}
.sc-plot{position:relative;flex:1;min-height:0}
.sc-bars{position:absolute;inset:0;display:flex;align-items:flex-end;gap:3px;border-bottom:1px solid #ececee}
.sc-slot{flex:1;height:100%;display:flex;align-items:flex-end;justify-content:center;min-width:0}
.sc-bar{width:100%;max-width:6px;background:var(--sb-brand);transition:opacity .1s}
.sc-tip{position:absolute;top:0;transform:translateX(-50%);background:#fff;border:1px solid #ececee;border-radius:6px;box-shadow:0 4px 14px rgba(0,0,0,.08);padding:8px 10px;font-size:13px;white-space:nowrap;pointer-events:none;z-index:2;min-width:130px}
.sc-tip span{display:block;margin-bottom:4px}
.sc-tip div{display:flex;align-items:center;gap:8px;color:#6f6f6f}
.sc-tip div i{width:8px;height:8px;border-radius:2px;background:var(--sb-brand)}
.sc-tip div b{margin-left:auto;color:#171717;font-weight:500}
.sc-axis{display:flex;justify-content:space-between;margin-top:10px;font-family:"Source Code Pro",Menlo,monospace;font-size:11px;color:#8f8f8f}
/* Order progress like Supabase log levels: small square + mono label */
.ub-progress{display:flex;flex-wrap:wrap;gap:6px 20px;margin-top:14px;font-family:"Source Code Pro",Menlo,monospace;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#a1a1aa}
.ub-progress span{display:inline-flex;align-items:center;gap:7px}
.ub-progress i{width:8px;height:8px;border-radius:2px;background:#e4e4e7;display:block}
.ub-progress span[data-done="true"]{color:#3f3f46}
.ub-progress span[data-done="true"] i{background:#3ecf8e}
/* Chart group: wide chart on top, two halves below; 3 horizontal grid lines; wide stacked bars */
.cg{border:1px solid #e7e8ed;border-radius:12px;overflow:hidden;background:#fff}
.cg-full{border-bottom:1px solid #e7e8ed}
.cg-duo{display:grid;grid-template-columns:1fr 1fr}
.cg-duo>div+div{border-left:1px solid #e7e8ed}
.cg-title{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:14px 18px 0;font-size:13px;color:#6f6f6f;font-weight:500}
.cg-title span{display:inline-flex;align-items:center;gap:8px}
.cg-title i{width:7px;height:7px;border-radius:2px;display:inline-block}
.cg-title strong{color:#171717;font-weight:500}
.cg-area{position:relative;height:170px;padding:12px 18px 28px}
.cg-half .cg-area{height:140px}
.cg-lines{position:absolute;top:12px;left:18px;right:18px;bottom:28px;display:flex;flex-direction:column;justify-content:space-between;pointer-events:none}
.cg-lines span{height:1px;background:#eef0f4;display:block}
.cg-bars{position:relative;z-index:1;height:100%;display:flex;align-items:stretch;gap:4px}
.cg-slot{flex:1;min-width:0;display:flex;align-items:flex-end;justify-content:center;cursor:default}
.cg-stack{width:min(24px,82%);display:flex;flex-direction:column-reverse;min-height:0}
.cg-stack b{display:block}
.cg-slot:hover .cg-stack{filter:brightness(.95)}
.cg-labels{position:absolute;left:18px;right:18px;bottom:6px;display:flex;justify-content:space-between;font-size:11px;color:#a3a5ab}
.cg-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:13px;color:#a3a5ab}
.cg-tip{position:absolute;top:4px;transform:translateX(-50%);z-index:3;background:#fff;border:1px solid #e7e8ed;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.08);padding:8px 10px;font-size:12px;min-width:140px;pointer-events:none}
.cg-tip strong{display:block;margin-bottom:4px;font-weight:500}
.cg-tip div{display:flex;align-items:center;gap:6px;color:#6f6f6f}
.cg-tip div b{margin-left:auto;color:#171717;font-weight:500}
.cg-tip i{width:7px;height:7px;border-radius:2px;display:inline-block}
.cg-legend{display:flex;gap:16px;font-size:13px;color:#6f6f6f}
.cg-legend span{display:inline-flex;align-items:center;gap:6px}
.cg-legend i{width:8px;height:8px;border-radius:2px;display:inline-block}
.ub-head{display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:28px}
.ub-head h2{margin:0}
.ub-tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin-bottom:24px}
.ub-tile{border-radius:12px;background:#fff;border:1px solid #ececee;padding:18px 20px;text-decoration:none;color:inherit}
.ub-tile span{display:block;font-family:"Source Code Pro",Menlo,monospace;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#8f8f8f}
.ub-tile b{display:block;font-size:24px;line-height:1.2;font-weight:400;margin-top:6px}
.ub-issue{background:#fff;border:1px solid #ececee;border-radius:10px;padding:16px 18px;margin-top:12px;display:flex;align-items:center;gap:14px}
.ub-sel{display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 12px;border-radius:6px;background:#fff;border:1px solid #e4e4e7;box-shadow:0 1px 2px rgba(0,0,0,.05);font-size:13px;font-weight:500}
@media(max-width:960px){.cg-duo{grid-template-columns:1fr}.cg-duo>div+div{border-left:0;border-top:1px solid #e7e8ed}.ub-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:960px){.ub-hero,.ub-plan{grid-template-columns:1fr;gap:40px}.ub-cards{grid-template-columns:1fr}.ub h1{font-size:40px}.ub h2{font-size:30px}}
/* Supabase loader: ring drawn with a moving dash */
.sb-loading{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;color:var(--sb-lighter);font-size:13px;padding:32px 0}
.sb-loading path{stroke-dasharray:30 220;animation:1.15s cubic-bezier(.39,.29,.5,.59) infinite both sb-dash}
@keyframes sb-dash{0%{stroke-dashoffset:52px}to{stroke-dashoffset:280px}}
/* ---- Supabase type scale (heading-title 22, heading-section 18, text-sm 13, text-xs 12; weight 450) ---- */
.sb{font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:13px;font-weight:450}
.ub{padding:32px 40px 120px}
.ub h1{font-size:22px;line-height:28px;font-weight:450;letter-spacing:-.025em}
.ub h2{font-size:18px;line-height:28px;font-weight:450;letter-spacing:-.01em;margin:0 0 16px}
.ub-head{margin-bottom:16px}
.ub-section{margin-top:40px}
.ub-hero{gap:24px}
.sb-sub{font-size:13px;color:#696969}
.sb-total{font-size:18px;line-height:28px}
.sb-total span:last-child{font-size:13px;color:#696969}
.ub-panel{border-radius:10.67px;padding:16px;min-height:300px}
.ub-panel h3{font-size:13px;line-height:20px;font-weight:500;letter-spacing:0}
.ub-order,.ub-issue{border-radius:8px;padding:12px 14px;margin-top:10px}
.ub-order + .ub-order{margin-top:8px}
.ub-chip{height:20px;padding:0 6px;border-radius:999px;font-size:11px;font-weight:500;background:#fff;border:1px solid rgba(62,207,142,.6);color:#1f7a52}
.ub-tiles{gap:12px;margin-bottom:16px}
.ub-tile{border-radius:10.67px;padding:14px 16px}
.ub-tile span{font-size:11px}
.ub-tile b{font-size:20px;line-height:28px;font-weight:400;margin-top:2px}
.ub-pill{height:26px;padding:0 10px;font-size:12px;font-weight:450;margin:20px 0 12px;gap:6px}
.ub-menu{width:300px}
.ub-menu b{font-size:13px;font-weight:500}
.ub-menu small{font-size:12px}
.ub-fields{gap:8px;max-width:480px}
.ub-field{height:34px;padding:0 10px;gap:8px;border-color:#dfdfdf}
.ub-field input{font-size:13px}
.ub-cta,.ub-details,.ub-sel{height:26px;padding:0 10px;font-size:12px;font-weight:450;gap:6px}
.ub-cta{margin-top:12px}
.ub-stats{gap:24px}
.ub-stats b{font-size:18px;line-height:24px}
.ub-cards{gap:16px}
.ub-card{border-radius:10.67px;padding:16px;min-height:160px}
.ub-card h4{font-size:13px;font-weight:500;margin:12px 0 4px}
.ub-card p{font-size:13px;line-height:1.5;color:#696969}
.ub-ico{width:28px;height:28px}
.ub-list{border-radius:10.67px;padding:0 16px}
.ub-row{padding:12px 0}
.ub-benefits{border-radius:10.67px;padding:16px}
.ub-benefits h4{font-size:13px;font-weight:500;margin:0 0 4px}
.ub-benefit{font-size:13px;padding:12px 0;gap:10px}
.sc,.ub-panel,.ub-card,.ub-tile,.ub-list,.ub-benefits,.ub-order,.ub-issue{box-shadow:none}
.sb-err{font-size:13px}
/* Request form: primary action sizes (Supabase medium controls) */
.ub-pill{height:34px;padding:0 12px;font-size:13px;font-weight:500;gap:8px}
.ub-fields{gap:10px;max-width:560px}
.ub-field{height:40px;padding:0 12px;gap:10px}
.ub-field input{font-size:14px}
.ub-cta{height:38px;padding:0 20px;font-size:14px;font-weight:500;margin-top:14px;min-width:140px}
@media(max-width:960px){.ub h1{font-size:22px}.ub h2{font-size:18px}}
/* Request form: pick-only dropdowns (LinkedIn's own lists via Unipile), white card menus, chips */
.ub-pick{position:relative}
.ub-pickBox{position:relative;display:flex;align-items:center;flex-wrap:nowrap;gap:6px;height:40px;padding:0 34px 0 10px;border-radius:6px;background:#fff;border:1px solid #dfdfdf;color:var(--sb-lighter);cursor:text;overflow:hidden}
.ub-pickBox>.ub-pickIco{flex:0 0 auto;display:flex}
.ub-pickArrow{position:absolute;right:10px;top:50%;transform:translateY(-50%);display:flex;pointer-events:none}
.ub-more{flex:0 0 auto;height:24px;display:inline-flex;align-items:center;padding:0 7px;border-radius:5px;background:#f2f2f2;color:#6f6f6f;font-size:12.5px;white-space:nowrap}
.ub-pickBox[data-open]{border-color:var(--sb-purple);box-shadow:0 0 0 3px rgba(181,165,242,.3)}
.ub-pickBox input{flex:1;min-width:24px;height:28px;border:0;background:transparent;outline:none;font-size:14px;color:var(--sb-fg)}
.ub-pickBox input::placeholder{color:#8f8f8f}
.ub-tag{flex:0 1 auto;min-width:0;max-width:170px;display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 4px 0 8px;border-radius:5px;background:#f2f2f2;color:var(--sb-fg);font-size:12.5px;font-weight:450;white-space:nowrap}
.ub-tag>b{font-weight:450;overflow:hidden;text-overflow:ellipsis}
.ub-tag svg,.ub-tag img{flex:0 0 auto}
.ub-tag button{flex:0 0 auto;display:grid;place-items:center;width:16px;height:16px;border:0;border-radius:4px;background:transparent;color:#6f6f6f;padding:0}
.ub-tag button:hover{background:#e4e4e4;color:#171717}
.ub-pickMenu{position:absolute;left:0;right:0;top:calc(100% + 4px);z-index:40;max-height:264px;overflow-y:auto;margin:0;padding:4px;list-style:none;background:#fff;border:1px solid #ececee;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.08)}
.ub-pickMenu li{display:flex;align-items:center;gap:8px;padding:7px 8px;border-radius:5px;font-size:13px;color:var(--sb-fg);cursor:pointer}
.ub-pickMenu li[data-hover]{background:#f6f6f6}
.ub-pickMenu li.ub-pickHead{cursor:default;padding:6px 8px 2px;font-family:"Source Code Pro",Menlo,monospace;font-size:10.5px;letter-spacing:.05em;text-transform:uppercase;color:#8f8f8f}
.ub-pickMenu li.ub-pickEmpty{cursor:default;color:#8f8f8f}
.ub-pickMenu li svg.ub-on{margin-left:auto;color:#3ecf8e}
.ub-pickRow{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px}
.ub-cta[aria-disabled=true]{opacity:.5;pointer-events:none}
.ub-hint{font-size:12px;color:#8f8f8f;margin:8px 0 0}
.ub-spin{animation:ub-spin 1s linear infinite}
@keyframes ub-spin{to{transform:rotate(360deg)}}
@media(max-width:700px){.ub-pickRow{grid-template-columns:1fr}}
/* Your next best moves (ManyChat-style cards, pop colors) */
.mv-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.mv-card{display:flex;flex-direction:column;padding:20px;border:1px solid #ececee;border-radius:8px;background:#fff}
.mv-label{margin:0;font-size:13px;color:#707070}
.mv-title{margin:6px 0 0;font-size:17px;line-height:24px;font-weight:500;color:#171717;max-width:520px}
.mv-art{position:relative;margin-top:20px;height:220px;border-radius:8px;overflow:hidden;background:#f4f4f5;display:flex;flex-direction:column;justify-content:center;gap:8px;padding:0 24px}
/* Network: rows with pop "View" pills; a cursor clicks the middle one (loops, like the ManyChat video) */
.mv-row{display:flex;align-items:center;gap:12px;height:52px;padding:0 8px 0 10px;border-radius:10px;background:#fff;transition:transform .2s}
.mv-row.is-picked{animation:mvPick 6s ease-in-out infinite}
.mv-rowText{flex:1;min-width:0;font-size:14px;color:#171717;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mv-rowNum{font-size:14px;font-weight:450;color:#707070}
.mv-pillBtn{flex:none;height:32px;padding:0 16px;border-radius:999px;background:#3b2fd9;color:#fff;font-family:"Source Code Pro",Menlo,monospace;font-size:12px;font-weight:500;letter-spacing:.12em;text-transform:uppercase;display:grid;place-items:center}
.mv-row.is-picked .mv-pillBtn{animation:mvPress 6s ease-in-out infinite}
.mv-cursor{position:absolute;left:calc(100% - 82px);top:calc(50% + 2px);width:28px;height:28px;z-index:2;pointer-events:none;animation:mvCursor 6s ease-in-out infinite;filter:drop-shadow(0 2px 3px rgba(0,0,0,.25))}
@keyframes mvCursor{0%,15%{transform:translate(60px,80px)}40%,58%{transform:translate(0,0)}48%{transform:translate(0,0) scale(.85)}80%,100%{transform:translate(60px,80px)}}
@keyframes mvPick{0%,35%,65%,100%{transform:scale(1)}42%,58%{transform:scale(1.03);box-shadow:0 6px 16px rgba(0,0,0,.08)}}
@keyframes mvPress{0%,44%,52%,100%{transform:scale(1)}48%{transform:scale(.92)}}
/* Go Pro: LinkedIn-style message thread (ChatLoop) */
.mv-chat{justify-content:center}
.li-thread{width:min(440px,72%);background:#fff;border-radius:10px;padding:14px 16px;display:flex;flex-direction:column;gap:14px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
.li-msg{display:flex;gap:10px;align-items:flex-start;transition:opacity .3s}
.li-body{min-width:0;flex:1}
.li-head{margin:0;display:flex;align-items:baseline;gap:8px;font-size:13px;line-height:18px}
.li-head b{font-weight:600;color:#171717}
.li-head span{font-size:12px;color:#8f8f8f}
.li-text{margin:2px 0 0;font-size:14px;line-height:20px;color:#171717;min-height:20px}
.li-you{display:grid!important;place-items:center;background:#6d3df5!important;color:#fff;font-size:10px;font-weight:600}
.li-dots{margin:6px 0 0;display:flex;gap:4px}
.li-dots i{width:6px;height:6px;border-radius:50%;background:#8f8f8f;animation:liDot 1s infinite}
.li-dots i:nth-child(2){animation-delay:.15s}.li-dots i:nth-child(3){animation-delay:.3s}
@keyframes liDot{0%,60%,100%{opacity:.3;transform:none}30%{opacity:1;transform:translateY(-2px)}}
.mv-caret{display:inline-block;width:2px;height:15px;margin-left:2px;vertical-align:-2px;background:#171717}
.mv-face{flex:none;width:32px;height:32px;border-radius:999px;overflow:hidden;background:#e4e4e7}
.mv-face img{width:100%;height:100%;object-fit:cover;display:block}
.mv-face.is-blurred img{filter:blur(4px);transform:scale(1.2)}
.mv-face.mv-memoji{display:grid;place-items:center;border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.06)}
.mv-memojiEmoji{font-family:"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif;font-size:24px;line-height:1;user-select:none}
.mv-face.is-blurred .mv-memojiEmoji{filter:blur(4px)}
.mv-price{position:absolute;right:20px;bottom:20px;padding:10px 16px;border-radius:12px;background:#ffe94d;color:#171717;font-size:28px;line-height:32px;font-weight:600;transform:rotate(-4deg)}
.mv-price small{font-size:13px;font-weight:500;margin-left:2px}
@media (prefers-reduced-motion:reduce){.mv-art *{animation:none!important}.mv-cursor{display:none}}
.mv-actions{display:flex;gap:8px;margin-top:20px}
.mv-primary{height:32px;padding:0 14px;border:1px solid #a393ec;border-radius:6px;background:#b5a5f2;color:#171717;font:inherit;font-size:13px;font-weight:500;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.06)}
.mv-primary:hover{background:#a897ec}
.mv-primary:disabled{opacity:.6;cursor:default}
@media(max-width:1000px){.mv-grid{grid-template-columns:1fr}}
/* ---- Customer home: Supabase project home layout ---- */
.hp-node{font:inherit;text-align:left;cursor:pointer}
button.hp-node:hover{border-color:#d4d4d8}
.ub-avatar.is-blurred{filter:blur(4px)}
.hp-back{border:0;background:transparent;padding:0;font:inherit;font-size:13px;color:#707070;cursor:pointer}
.hp-back:hover{color:#171717}
.hp-note{font-size:13px;color:#8f8f8f}
.nw-grid{margin-top:32px;display:grid;grid-template-columns:280px minmax(0,1fr);gap:32px;align-items:start}
.nw-group{display:flex;justify-content:space-between;align-items:center;width:100%;height:32px;padding:0 8px;border:0;border-radius:6px;background:transparent;font:inherit;font-size:13px;color:#525252;cursor:pointer;text-align:left}
.nw-group:hover{background:#f7f7f8;color:#171717}
.nw-group[aria-pressed=true]{background:#f4f4f5;color:#171717}
.nw-group b{font-weight:450;color:#8f8f8f}
.nw-country{display:grid;grid-template-columns:100px minmax(0,1fr) 28px;align-items:center;gap:10px;font-size:13px;padding:4px 0}
.nw-country span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#525252}
.nw-country b{font-weight:450;text-align:right}
.nw-track{height:8px;background:#f2f2f2;border-radius:2px;overflow:hidden}
.nw-track i{display:block;height:100%;background:#3ecf8e}
.nw-search{width:100%;height:34px;padding:0 12px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;font:inherit;font-size:14px;outline:none;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.nw-search:focus{border-color:#171717}
.nw-tag{flex:none;height:20px;display:inline-flex;align-items:center;padding:0 8px;border:1px solid #e4e4e7;border-radius:999px;font-size:11px;color:#525252;background:#fff}
@media(max-width:900px){.nw-grid{grid-template-columns:1fr}}

.hp{max-width:1600px;margin:0 auto;padding:48px 40px 128px;font-size:15px;font-weight:450;color:#171717}
.hp-top{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:32px;align-items:center}
.hp-title{margin:0;font-size:28px;line-height:34px;font-weight:450;letter-spacing:-.01em}
.hp-subline{margin-top:12px;display:flex;align-items:center;gap:12px;color:#707070;font-size:15px}
.hp-btn{display:inline-flex;align-items:center;height:26px;padding:0 10px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#171717;font-size:12px;font-weight:500;text-decoration:none;box-shadow:0 1px 2px rgba(0,0,0,.05);white-space:nowrap}
.hp-btn:hover{background:#fafafa}
.hp-link{color:#171717;text-decoration:underline;text-underline-offset:3px}
.hp-tiles{margin-top:32px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px}
.hp-tile{display:flex;align-items:center;gap:16px;min-width:0}
.hp-tileBox{flex:none;width:64px;height:64px;border-radius:8px;background:#fcfcfc;border:1px solid #ececee;display:grid;place-items:center;color:#707070}
.hp-dots{display:grid;grid-template-columns:repeat(3,6px);gap:4px}
.hp-dots i{width:6px;height:6px;border-radius:50%;background:#3ecf8e}
.hp-meta{font-family:"Source Code Pro",Menlo,monospace;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.05em;text-transform:uppercase;color:#707070}
.hp-tileValue{min-height:34px;display:flex;align-items:center;font-size:15px}
/* Canvas with the three small cards (like Supabase's database diagram) */
.hp-canvas{position:relative;min-height:300px;border:1px solid #ececee;border-radius:8px;background-color:#fcfcfc;background-image:radial-gradient(#d4d4d8 1px,transparent 1px);background-size:20px 20px;display:flex;align-items:center;justify-content:center;padding:24px;overflow:hidden}
.hp-flow{display:flex;flex-direction:column;align-items:center}
.hp-rowWrap{position:relative;margin-top:32px}
.hp-cards{display:flex;gap:16px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}
.hp-cards::-webkit-scrollbar{display:none}
.hp-cards > .hp-node{flex:0 0 min(460px,85vw);scroll-snap-align:start}
.hp-bigNum{margin-left:auto;padding-left:12px;font-size:24px;line-height:32px;font-weight:450;white-space:nowrap}
.hp-node{display:flex;align-items:center;gap:12px;min-width:0;min-height:84px;padding:16px 20px;border:1px solid #ececee;border-radius:8px;background:#fff;text-decoration:none;color:inherit}
a.hp-node:hover{border-color:#d4d4d8}
.hp-nodeIco{flex:none;width:32px;height:32px;border-radius:6px;background:#fff;border:1px solid #e4e4e7;color:#525252;display:grid;place-items:center;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.hp-nodeBody{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px}
.hp-nodeTitle,.hp-nodeSub{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hp-nodeTitle{margin:0;font-size:13px;line-height:18px;color:#171717}
.hp-nodeSub{margin:0;font-size:13px;line-height:18px;color:#707070}
.hp-state{color:#171717}
.hp-state.is-running{color:#1f7a52}
.hp-state.is-setting-up{color:#a35d00}
.hp-edge{display:block;width:1px;height:20px;background:#c7c7c7}
.hp-faces{display:flex;align-items:center;margin-left:auto;padding-left:12px;align-self:center;flex:none}
.hp-faces img,.hp-faces span{width:44px;height:44px;border-radius:999px;border:2px solid #fff;object-fit:cover;margin-left:-12px;background:#f2f2f2;color:#6f6f6f;font-size:13px;font-weight:500;display:grid;place-items:center;flex:none}
.hp-faces > :first-child{margin-left:0}
.hp-faces .hp-more{width:44px;min-width:44px;padding:0;font-size:11px;letter-spacing:-.02em;color:#525252;position:relative;z-index:1;white-space:nowrap}
.hp-faces .hp-face{position:relative;overflow:hidden;padding:0;background:#e4e4e7}
.hp-faces .hp-face img,.hp-faces .hp-face .hp-faceFallback{width:100%;height:100%;margin:0;border:0;border-radius:0;display:block;object-fit:cover}
.hp-faces .hp-face .hp-faceFallback svg{display:block;width:100%;height:100%}
/* Blur stays inside each circle; the white ring stays sharp (like ManyChat). */
.hp-faces.is-blurred .hp-face img,.hp-faces.is-blurred .hp-face .hp-faceFallback{filter:blur(5px);transform:scale(1.2)}
.hp-faces .hp-faceBlank{background:#e4e4e7;color:#8f8f8f}
/* Sections */
.hp-section{margin-top:48px}
.hp-sectionHead{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:24px}
.hp-totals{display:flex;flex-wrap:wrap;gap:24px;font-size:18px;line-height:28px;color:#707070}
.hp-totals b{font-weight:450;color:#171717;margin-right:6px}
.hp-h3{margin:0;font-size:18px;line-height:28px;font-weight:450}
.hp-range{display:inline-flex;align-items:center;height:26px;padding:0 10px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;font-size:12px;color:#171717}
.hp-list{border:1px solid #ececee;border-radius:8px;background:#fff;padding:0 16px}
.hp-row{display:flex;align-items:center;gap:12px;padding:12px 0;border-top:1px solid #ececee}
.hp-row:first-child{border-top:0}
.hp-empty{border:1px dashed #dcdce0;border-radius:8px;padding:48px 16px;text-align:center}
.hp-emptyTitle{margin:0 0 2px;font-size:14px}
@media(max-width:1000px){.hp-top{grid-template-columns:1fr}.hp{padding:32px 16px 96px}}

/* Customer home: outreach rows + accepted people */
.ub-outreach{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:24px}
.ub-rowStats{gap:24px}
.ub-rowStats b{font-size:15px;line-height:20px}
.ub-chip.off{background:#fff;border:1px solid #e4e4e7;color:#6f6f6f}
.ub-avatar{width:32px;height:32px;border-radius:999px;object-fit:cover;flex:none}
.ub-avatarLetter{display:grid;place-items:center;background:#f2f2f2;color:#6f6f6f;font-size:13px;font-weight:500}
@media(max-width:860px){.ub-outreach{grid-template-columns:1fr}.ub-rowStats{order:2}}
.ub-duo{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
.ub-cardHead{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:6px}
.ub-person{display:flex;align-items:center;gap:12px;padding:10px 0;border-top:1px solid #ececee}
.ub-cardHead + .ub-person{border-top:0}
.ub-bars{display:flex;flex-direction:column;gap:10px;margin-top:10px}
.ub-barRow{display:grid;grid-template-columns:130px minmax(0,1fr) 56px;align-items:center;gap:12px;font-size:13px}
.ub-barRow span{color:#525252;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ub-barRow b{font-weight:450;text-align:right}
.ub-barTrack{height:20px;background:#f6f6f6;border-radius:4px;overflow:hidden}
.ub-barTrack i{display:block;height:100%;background:var(--sb-brand);border-radius:4px}
@media(max-width:960px){.ub-duo{grid-template-columns:1fr}}
/* Admin: customers table (sending / replies) */
.cs-table{overflow-x:auto}
.cs-row{display:grid;grid-template-columns:minmax(160px,1.4fr) minmax(170px,1.3fr) 100px 90px 90px 80px 130px 90px 80px 100px;gap:12px;align-items:center;padding:12px 0;border-top:1px solid #ececee;font-size:13px;min-width:1180px}
.ub-tiles5{grid-template-columns:repeat(5,minmax(0,1fr))}
.ub-tileOf{font-size:13px;color:#8f8f8f}
@media(max-width:960px){.ub-tiles5{grid-template-columns:repeat(2,minmax(0,1fr))}}
.cs-row:first-child{border-top:0}
.cs-headRow{font-family:"Source Code Pro",Menlo,monospace;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#8f8f8f}
.cs-name{font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cs-num{text-align:right;font-variant-numeric:tabular-nums}
.cs-note{display:block;margin-top:2px;font-size:12px;color:#8f8f8f}
.ub-chip.cs-good{background:#fff;border:1px solid rgba(62,207,142,.6);color:#1f7a52}
.ub-chip.cs-bad{background:#fff;border:1px solid rgba(229,72,77,.55);color:#b42318}
.ub-chip.cs-off{background:#fff;border:1px solid #e4e4e7;color:#6f6f6f}
`;

/* ------------------------------ Helpers ------------------------------ */

function ago(ms: number, now: number) {
  if (!ms) return "never";
  const m = Math.round(Math.max(0, now - ms) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}


/** Supabase loader: a ring drawn by a moving dash. */
function Loading({ label }: { label: string }) {
  return (
    <div className="sb-loading" role="status">
      <svg width="28" height="28" viewBox="0 0 100 100" fill="none" aria-hidden="true">
        <path d="M50 10a40 40 0 1 1 0 80a40 40 0 1 1 0-80" stroke="var(--sb-brand)" strokeWidth="10" strokeLinecap="round" />
      </svg>
      {label}
    </div>
  );
}


function stamp(ms: number) {
  return new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric" });
}

type Flag = { label: string; value: number; color: string; suffix?: string };

/** Supabase project-overview metric card: mono label + number, two flags, thin bars on a baseline, mono dates, hover card. */
function SupaChart({ label, value, flags, values, from, to }: { label: string; value: number; flags: Flag[]; values: number[]; from: number; to: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...values);
  const step = values.length ? (to - from) / values.length : 0;
  const pct = (i: number) => ((i + 0.5) / Math.max(1, values.length)) * 100;
  return (
    <div className="sc">
      <div className="sc-head">
        <div><h3 className="sc-label">{label}</h3><span className="sc-num">{value.toLocaleString()}</span></div>
        <div className="sc-flags">
          {flags.map((f) => (
            <div key={f.label} className="sc-flag"><div><i style={{ background: f.color }} /><small>{f.label}</small></div><strong>{f.value.toLocaleString()}{f.suffix || ""}</strong></div>
          ))}
        </div>
      </div>
      <div className="sc-body">
        <div className="sc-plot" onMouseLeave={() => setHover(null)}>
          <div className="sc-bars">
            {values.map((v, i) => (
              <div key={i} className="sc-slot" onMouseEnter={() => setHover(i)}>
                {v ? <div className="sc-bar" style={{ height: `${Math.max(4, (v / max) * 100)}%`, opacity: hover === null || hover === i ? 1 : 0.55 }} /> : null}
              </div>
            ))}
          </div>
          {hover !== null && values[hover] ? (
            <div className="sc-tip" style={{ left: `${Math.min(78, Math.max(22, pct(hover)))}%` }}>
              <span>{stamp(from + step * hover)}</span>
              <div><i />{label.charAt(0) + label.slice(1).toLowerCase()}<b>{values[hover]}</b></div>
            </div>
          ) : null}
        </div>
        <div className="sc-axis"><span>{stamp(from)}</span><span>{stamp(to)}</span></div>
      </div>
    </div>
  );
}

/* --------------------------- Team (admin) --------------------------- */

function TeamHome() {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async (refresh = false) => {
    if (refresh) setRefreshing(true);
    setError("");
    try {
      const res = await httpsCallable<{ refresh?: boolean }, Overview>(functions, "getOpsOverview")({ refresh });
      setData(res.data);
    } catch (err) {
      const code = String((err as { code?: string })?.code || "");
      const message = err instanceof Error ? err.message : "";
      setError(code === "functions/permission-denied" ? "Team only: log in with the admin account."
        : message.trim().toLowerCase() === "internal" ? "getOpsOverview isn't reachable. Deploy it or check: firebase functions:log --only getOpsOverview"
          : message || "Could not load the overview.");
    } finally {
      setLoading(false);
      setRefreshing(false);
      setNow(Date.now());
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 120_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const view = data || EMPTY;
  const customerRows = useMemo(() => view.customers
    .map((c) => ({ c, send: sendingStatus(c, now), reply: replyStatus(c), waiting: Number(c.stats.waitingReview || 0) + Number(c.stats.handedOff || 0) }))
    // Not sending first, then replies waiting, then no replies, then the rest.
    .sort((a, b) => TONE_RANK[a.send.tone] - TONE_RANK[b.send.tone] || b.waiting - a.waiting ||
      TONE_RANK[a.reply.tone] - TONE_RANK[b.reply.tone] || a.c.name.localeCompare(b.c.name)),
  [view, now]);
  const notSending = customerRows.filter((r) => r.send.tone === "bad").length;
  const sending = customerRows.filter((r) => r.send.tone === "good").length;
  const noReplies = customerRows.filter((r) => r.reply.tone === "bad").length;
  const waitingTotal = customerRows.reduce((n, r) => n + r.waiting, 0);
  const requests7d = customerRows.reduce((n, r) => n + Number(r.c.stats.requests7d || 0), 0);

  // Everything that needs a look, in one list: worst first.
  const attention = useMemo(() => {
    type Item = { level: "error" | "warning"; customer: string; text: string; detail?: string };
    const items: Item[] = [];
    for (const { c, send, reply, waiting } of customerRows) {
      const last = Number(c.stats.lastRequestAtMs || 0);
      if (send.tone === "bad") items.push({ level: "error", customer: c.name, text: send.note || "Not sending", detail: last ? `Last request ${ago(last, now)}` : undefined });
      else if (send.tone === "good" && channelsOf(c).linkedin && last && now - last > DAY) {
        items.push({ level: "warning", customer: c.name, text: `No request for ${Math.floor((now - last) / 3_600_000)} h`, detail: `Last request ${ago(last, now)}` });
      }
      if (waiting > 0) items.push({ level: "warning", customer: c.name, text: `${waiting} ${waiting === 1 ? "reply" : "replies"} waiting for you`, detail: c.stats.lastReplyAtMs ? `Last reply ${ago(Number(c.stats.lastReplyAtMs), now)}` : undefined });
      if (reply.tone === "bad") items.push({ level: "warning", customer: c.name, text: "No replies yet", detail: emailOnly(c)
        ? `${Number(c.stats.sent7d || 0) + Number(c.stats.followUps7d || 0)} emails in 7 days`
        : `${Number(c.stats.accepted30d || 0)} accepted · ${Number(c.stats.requests30d || 0)} requests` });
    }
    // Backend findings (getOpsOverview), unless we already show the same customer and text.
    for (const a of view.attention) {
      if (!items.some((i) => i.customer === a.customer && i.text === a.text)) items.push({ level: a.level, customer: a.customer, text: a.text, detail: a.detail });
    }
    return items.sort((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1));
  }, [customerRows, view.attention, now]);

  // Last 14 days across all customers.
  const series = view.series.length ? view.series : EMPTY.series;
  const to = view.generatedAtMs || now;
  const from = to - (series.length - 1) * DAY;
  const requestsSeries = series.map((d) => Number(d.requests || 0));
  const messagesSeries = series.map((d) => Number(d.sent || 0) + Number(d.followUps || 0));
  const repliesSeries = series.map((d) => Number(d.replies || 0));
  const sum = (a: number[]) => a.reduce((n, v) => n + v, 0);
  const lastOf = (a: number[]) => a[a.length - 1] || 0;

  return (
    <div className="ub">
      {error ? <div className="sb-err">{error} <button type="button" onClick={() => void load(true)} style={{ background: "none", border: 0, textDecoration: "underline", color: "inherit" }}>Try again</button></div> : null}

      <div className="ub-head">
        <div>
          <h1>Overview</h1>
          <p className="sb-sub" style={{ fontSize: 13, margin: "4px 0 0" }}>
            {view.generatedAtMs ? `${customerRows.length} customers · updated ${ago(view.generatedAtMs, now)}` : loading ? "Checking every customer…" : "No data yet"}
          </p>
        </div>
        <button type="button" className="ub-details" onClick={() => void load(true)} disabled={refreshing} style={{ marginTop: 0 }}>
          <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {/* At a glance */}
      <div className="ub-tiles ub-tiles5">
        <div className="ub-tile"><span>Sending</span><b>{sending}<small className="ub-tileOf"> / {customerRows.length}</small></b></div>
        <div className="ub-tile"><span>Not sending</span><b style={{ color: notSending ? "#b42318" : undefined }}>{notSending}</b></div>
        <div className="ub-tile"><span>Replies waiting</span><b style={{ color: waitingTotal ? "#a35d00" : undefined }}>{waitingTotal}</b></div>
        <div className="ub-tile"><span>Requests 7d</span><b>{requests7d.toLocaleString()}</b></div>
        <div className="ub-tile"><span>Replies 7d</span><b>{view.totals.replies7d.toLocaleString()}</b></div>
      </div>

      {/* Needs attention */}
      <section className="ub-section" style={{ marginTop: 24 }}>
        <h2>Needs attention {attention.length ? <span className="sb-sub" style={{ fontSize: 13 }}>· {attention.length}</span> : null}</h2>
        <div className="ub-list">
          {attention.length ? attention.map((a, i) => (
            <div key={`${a.customer}:${a.text}:${i}`} className="ub-row" style={{ justifyContent: "flex-start", gap: 12 }}>
              <span className="sb-dot" style={{ background: a.level === "error" ? "var(--sb-destructive)" : "var(--sb-warning)" }} />
              <span style={{ fontWeight: 500, minWidth: 160 }}>{a.customer}</span>
              <span style={{ flex: 1 }}>{a.text}</span>
              {a.detail ? <span className="sb-sub">{a.detail}</span> : null}
            </div>
          )) : loading ? <Loading label="Checking every customer…" /> : (
            <div className="sb-sub" style={{ fontSize: 13, padding: "14px 0" }}>All good. Every customer is sending and nothing is waiting for you.</div>
          )}
        </div>
      </section>

      {/* Activity across all customers */}
      <section className="ub-section">
        <h2>Activity</h2>
        <div className="sc-grid">
          <SupaChart label="Connection requests" value={sum(requestsSeries)} values={requestsSeries} from={from} to={to}
            flags={[{ label: "Today", value: lastOf(requestsSeries), color: "var(--sb-brand)" }]} />
          <SupaChart label="Messages" value={sum(messagesSeries)} values={messagesSeries} from={from} to={to}
            flags={[{ label: "Today", value: view.totals.sentToday + view.totals.followUpsToday, color: "var(--sb-brand)" }]} />
          <SupaChart label="Replies" value={sum(repliesSeries)} values={repliesSeries} from={from} to={to}
            flags={[{ label: "Today", value: lastOf(repliesSeries), color: "var(--sb-brand)" }, { label: "Waiting", value: waitingTotal, color: "var(--sb-warning)" }]} />
        </div>
      </section>

      {/* Every customer: problems first */}
      <section className="ub-section">
        <h2>Customers <span className="sb-sub" style={{ fontSize: 13 }}>· {notSending} not sending · {noReplies} without replies</span></h2>
        <div className="ub-list cs-table">
          <div className="cs-row cs-headRow">
            <span>Customer</span><span>Sending</span><span>Last request</span><span className="cs-num">Requests 7d</span>
            <span className="cs-num">Msgs today</span><span className="cs-num">Msgs 7d</span><span>Replies</span>
            <span className="cs-num">Replies 7d</span><span className="cs-num">Waiting</span><span>Last reply</span>
          </div>
          {customerRows.length ? customerRows.map(({ c, send, reply, waiting }) => {
            const last = Number(c.stats.lastRequestAtMs || 0);
            const stale = send.tone !== "off" && channelsOf(c).linkedin && last > 0 && now - last > DAY;
            return (
              <div key={`${c.organisationId}/${c.workspaceId}`} className="cs-row">
                <span className="cs-name">{c.name}</span>
                <span><span className={`ub-chip cs-${send.tone}`}>{send.label}</span>{send.note ? <small className="cs-note">{send.note}</small> : null}</span>
                <span className="sb-sub" style={stale ? { color: "#b42318" } : undefined}>{emailOnly(c) ? "Email" : ago(last, now)}</span>
                <span className="cs-num">{Number(c.stats.requests7d || 0)}</span>
                <span className="cs-num">{Number(c.stats.sentToday || 0) + Number(c.stats.followUpsToday || 0)}</span>
                <span className="cs-num">{Number(c.stats.sent7d || 0) + Number(c.stats.followUps7d || 0)}</span>
                <span><span className={`ub-chip cs-${reply.tone}`}>{reply.label}</span></span>
                <span className="cs-num">{Number(c.stats.replies7d || 0)}</span>
                <span className="cs-num" style={waiting ? { color: "#a35d00", fontWeight: 500 } : undefined}>{waiting}</span>
                <span className="sb-sub">{ago(Number(c.stats.lastReplyAtMs || 0), now)}</span>
              </div>
            );
          }) : loading ? <Loading label="Checking every customer…" /> : (
            <div className="sb-sub" style={{ fontSize: 13, padding: "14px 0" }}>No customers yet.</div>
          )}
        </div>
      </section>
    </div>
  );
}

/* ------------------------------ Customer data ------------------------------ */

type Engine0 = { id: string; type: string; name: string; goal: string; running: boolean; settingUp: boolean; startedMs: number; hidden: boolean };
// Agent types that are orders (a request the customer sees). Follow-up and reply engines belong to an order.
const ORDER_TYPES = ["icp", "prospecting", "ideal_customers", "outreach"];
// An order we created for the customer that hasn't started yet (e.g. waiting for their LinkedIn).
const SETUP_STATUSES = ["draft", "setup", "pending", "needs_setup", "awaiting_connection"];
const SENT_STATUSES = ["sent", "message_sent", "replied", "interested", "qualified", "in_conversation", "connected"];

function toMs(v: unknown): number {
  if (!v) return 0;
  if (typeof v === "number") return v < 1e12 ? v * 1000 : v;
  if (typeof v === "string") { const n = Date.parse(v); return Number.isFinite(n) ? n : 0; }
  const t = v as { toMillis?: () => number; seconds?: number };
  if (typeof t.toMillis === "function") return t.toMillis();
  return typeof t.seconds === "number" ? t.seconds * 1000 : 0;
}

/* ------------------------------ Customer ------------------------------ */

// The customer dashboard must read the same workspace-scoped, agent-attributed
// documents as the agent details page. NEVER use the size of the entire Leads
// collection as "people found", or sample 3,000 unrelated records for metrics.
const FIRST_FIELDS = ["agentFirstMessageSentAt", "linkedinFirstMessageSentAt", "postAcceptanceMessageSentAt", "automatedOpenerSentAt", "messageSentAt"];
const FOLLOW_FIELDS = ["linkedinFollowUpSentAt", "agentNoReplySentAt", "followUpSentAt", "lastFollowUpSentAt"];
const REPLY_FIELDS = ["lastReplyAt", "lastReplyAtMs", "linkedinLastReplyAt", "lastInboundMessageAt", "lastReplyReceivedAt"];
const INVITE_FIELDS = ["linkedinInviteSentAt", "manualConnectionRequestSentAt", "linkedinRequestSentAt", "linkedinConnectionRequestSentAt",
  "linkedinInvitationSentAt", "invitationSentAt", "connectionRequestSentAt"];
const ACCEPT_FIELDS = ["linkedinConnectionAcceptedAt", "linkedinConnectedAt", "connectionAcceptedAt", "linkedinAcceptedAt"];
const firstOf = (d: Record<string, unknown>, fields: string[]) => Math.max(0, ...fields.map((f) => toMs(d[f])));
const DAY = 86_400_000;
const CUSTOMER_DAYS = 14;
type Record0 = Record<string, unknown>;
type ScopedLead = { id: string; data: Record0; owners: string[] };
type EmailQueueItem = { id: string; agentId: string; data: Record0 };
type LeadTime = { invite: number; accept: number; first: number; follow: number; reply: number };
type OrderProgress = { found: number; reached: number; requests: number; accepted: number; replies: number; followUps: number };
const emptyProgress = (): OrderProgress => ({ found: 0, reached: 0, requests: 0, accepted: 0, replies: 0, followUps: 0 });
const text0 = (v: unknown) => typeof v === "string" ? v.trim() : "";
const object0 = (v: unknown): Record0 => v && typeof v === "object" && !Array.isArray(v) ? v as Record0 : {};
type AcceptedPerson = { id: string; name: string; title: string; company: string; picture: string; profileUrl: string; acceptedMs: number; replied: boolean };
type NetworkSummary = { connected?: boolean; total?: number; complete?: boolean; groups?: { label: string; count: number; pictures?: string[] }[];
  countries?: { label: string; count: number }[]; countrySample?: number; faces?: string[]; updatedAtMs?: number };
/** Paid = same rule as SubscriptionAccessGate (Stripe "trialing" with a card on file counts as paid). */
function workspaceIsPaid(ws: Record0 | undefined): boolean {
  const billing = object0(ws?.billing);
  const status = text0(billing.status).toLowerCase();
  return billing.internalAccess === true || (status === "active" && billing.accessAllowed !== false) ||
    // Card on file, inside the 7-day free week (Stripe "trialing"): full access.
    (status === "trialing" && billing.accessAllowed === true) ||
    (status === "past_due" && billing.accessAllowed === true);
}
function personFirstName(data: Record0): string {
  const profile = object0(data.profile);
  const name = text0(data.firstName) || text0(data.name) || text0(data.fullName) || text0(data.displayName) ||
    text0(profile.firstName) || text0(profile.name) || text0(profile.fullName);
  return name.split(/\s+/)[0] || "";
}
const FOUND_FIELDS = ["createdAt", "foundAt", "discoveredAt", "savedAt"];
// Lead docs were written by several pipelines, so read the common name/title/photo fields.
function personFrom(id: string, d: Record0, acceptedMs: number, replyMs: number): AcceptedPerson {
  const pick = (...keys: string[]) => keys.map((k) => text0(d[k])).find(Boolean) || "";
  const role = object0(d.currentRole);
  const name = pick("name", "fullName", "displayName") || [text0(d.firstName), text0(d.lastName)].filter(Boolean).join(" ");
  const url = pick("linkedinProfileUrl", "profileUrl", "linkedinUrl", "publicProfileUrl");
  return {
    id, name: /^linkedin (member|mitglied)$/i.test(name) ? "" : name,
    title: pick("position", "title", "jobTitle", "headline") || text0(role.title),
    company: pick("companyName", "company") || text0(role.company),
    picture: pick("profilePictureUrl", "profilePicture", "pictureUrl", "photoUrl", "avatarUrl"),
    profileUrl: /^https:\/\/(www\.)?linkedin\.com\//i.test(url) ? url : "",
    acceptedMs, replied: replyMs > 0,
  };
}
const isImported = (d: Record0) => Boolean(text0(d.importId) || text0(d.importListName) || text0(d.source).toLowerCase() === "import");
const isRemoved = (d: Record0) => d.excluded === true || d.excludedFromOutreach === true || d.hiddenFromCustomer === true ||
  d.doNotContact === true || text0(d.approvalStatus).toLowerCase() === "rejected" ||
  text0(d.outreachStatus).toLowerCase() === "excluded" || text0(object0(d.targetFit).verdict).toLowerCase() === "off_target";

// The Winnr worker writes exactly one recorded outbound message after the
// provider acknowledges it. Pending, claimed, and unknown sends NEVER count.
// The inbound webhook writes emailMessages and repliedAt on the same queue item.
function emailHistory(item: EmailQueueItem) {
  const d = item.data;
  const messages = Array.isArray(d.emailMessages) ? d.emailMessages.map(object0) : [];
  const out = messages.filter(m => text0(m.direction) === "outbound");
  let first = out.filter(m => Number(m.step) === 0).map(m => toMs(m.at)).filter(Boolean);
  const follow = out.filter(m => Number(m.step) === 1).map(m => toMs(m.at)).filter(Boolean);
  // Compatibility with older confirmed queue records without emailMessages.
  // Do not reconstruct multiple sends from a single lastSentAt timestamp.
  if (!out.length && toMs(d.lastSentAt)) first = [toMs(d.lastSentAt)];
  const inbound = messages.filter(m => text0(m.direction) === "inbound").map(m => toMs(m.at)).filter(Boolean);
  const reply = inbound.length ? Math.min(...inbound) : toMs(d.repliedAt);
  return { first, follow, reply };
}

// Bounces and unsubscribes on an email queue item. Written by the Winnr event
// webhook; several field shapes are accepted (flag, timestamp, status, event).
const BOUNCE_RE = /bounce|undeliverable|invalid[_ -]?(email|address)|mailbox[_ -]?not[_ -]?found/i;
const UNSUB_RE = /unsubscribe|opt[_ -]?out/i;
function emailOutcome(item: EmailQueueItem) {
  const d = item.data;
  const messages = Array.isArray(d.emailMessages) ? d.emailMessages.map(object0) : [];
  const statusText = ["status", "state", "deliveryStatus", "emailStatus", "lastEvent", "lastEventType", "stopReason"]
    .map((k) => text0(d[k])).join(" ");
  const eventOf = (m: Record0) => [m.direction, m.type, m.event, m.status].map(text0).join(" ");
  const bounceMsg = messages.find((m) => BOUNCE_RE.test(eventOf(m)));
  const unsubMsg = messages.find((m) => UNSUB_RE.test(eventOf(m)));
  const bounced = d.bounced === true || d.hardBounce === true || toMs(d.bouncedAt) > 0 || BOUNCE_RE.test(statusText) || Boolean(bounceMsg);
  const unsubscribed = d.unsubscribed === true || toMs(d.unsubscribedAt) > 0 || UNSUB_RE.test(statusText) || Boolean(unsubMsg);
  return {
    bounced, bounceAt: bounced ? toMs(d.bouncedAt) || toMs(bounceMsg?.at) : 0,
    unsubscribed, unsubAt: unsubscribed ? toMs(d.unsubscribedAt) || toMs(unsubMsg?.at) : 0,
  };
}

function CustomerHome() {
  const workspace = useWorkspace() as ReturnType<typeof useWorkspace> & { workspaceName?: string; user: { uid: string; displayName?: string | null; email?: string | null } | null };
  const { organisationId, workspaceId, user, isInternalAdmin } = workspace;
  const [engines, setEngines] = useState<Engine0[] | null>(null);
  const [scopedLeads, setScopedLeads] = useState<ScopedLead[]>([]);
  const [emailItems, setEmailItems] = useState<EmailQueueItem[]>([]);
  const [metricsError, setMetricsError] = useState("");
  const [linkedinConnected, setLinkedinConnected] = useState<boolean | null>(null);
  const [now] = useState(() => Date.now());
  const [network, setNetwork] = useState<NetworkSummary | null>(null);
  const [networkFailed, setNetworkFailed] = useState(false);
  const [networkError, setNetworkError] = useState("");
  // Trial customers see their network's photos blurred until they subscribe.
  const [paid, setPaid] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const view = searchParams.get("view") || "";
  // Old links: /dashboard?view=network → the Network page.
  useEffect(() => { if (view === "network") router.replace("/network"); }, [view, router]);

  const [ownerUid, setOwnerUid] = useState("");
  const [ownerFirstName, setOwnerFirstName] = useState("");
  const [ownerNameHint, setOwnerNameHint] = useState("");
  const [ownerEmailHint, setOwnerEmailHint] = useState("");
  useEffect(() => {
    setPaid(false);
    setOwnerUid("");
    setOwnerFirstName("");
    setOwnerNameHint("");
    setOwnerEmailHint("");
    if (!organisationId || !workspaceId) return;
    return onSnapshot(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId),
      (snap) => {
        const data = snap.data() as Record0 | undefined;
        const owner = object0(data?.owner);
        setPaid(workspaceIsPaid(data));
        setOwnerUid(text0(data?.ownerUid) || text0(owner.uid));
        setOwnerNameHint(text0(data?.customerOwnerName) || text0(data?.customerName) || text0(data?.ownerFirstName) ||
          text0(data?.ownerName) || text0(owner.name) || text0(owner.displayName));
        setOwnerEmailHint(text0(data?.customerEmail) || text0(data?.ownerEmail) || text0(owner.email));
      },
      () => setPaid(false));
  }, [organisationId, workspaceId]);

  // Customer view must greet the customer, even when an internal admin created
  // the base and is currently viewing it. An absent ownerUid is NOT the viewer.
  useEffect(() => {
    setOwnerFirstName("");
    if (!organisationId || !workspaceId) return;
    let current = true;
    const peopleRef = collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "People");
    const resolveOwner = async () => {
      const people = await getDocs(peopleRef).then((snap) => snap.docs.map((entry) => ({
        id: entry.id, data: entry.data() as Record0,
      }))).catch(() => [] as { id: string; data: Record0 }[]);
      const viewerEmail = (user?.email || "").toLowerCase();
      const isViewer = (entry: { id: string; data: Record0 }) =>
        entry.id === user?.uid || (!!viewerEmail && text0(entry.data.email).toLowerCase() === viewerEmail);
      // In admin preview, prefer the customer over the employee who set up the base.
      const eligible = isInternalAdmin ? people.filter((entry) => !isViewer(entry)) : people;
      const email = ownerEmailHint.toLowerCase();
      const match = (email && eligible.find((entry) => text0(entry.data.email).toLowerCase() === email)) ||
        eligible.find((entry) => entry.data.isOwner === true || ["owner", "customer_owner"].includes(text0(entry.data.role).toLowerCase())) ||
        eligible.find((entry) => entry.id === ownerUid) ||
        (eligible.length === 1 ? eligible[0] : undefined);
      let firstName = match ? personFirstName(match.data) : "";
      if (!firstName && ownerUid && (!isInternalAdmin || ownerUid !== user?.uid)) {
        const ownerSnap = await getDoc(doc(peopleRef, ownerUid)).catch(() => null);
        firstName = personFirstName((ownerSnap?.data() || {}) as Record0);
      }
      const hintFirstName = ownerNameHint.split(/\s+/)[0] || "";
      const viewerFirstName = (user?.displayName || "").trim().split(/\s+/)[0] || "";
      if (!firstName && !(isInternalAdmin && hintFirstName.toLowerCase() === viewerFirstName.toLowerCase())) {
        firstName = hintFirstName;
      }
      if (current) setOwnerFirstName(firstName);
    };
    void resolveOwner();
    return () => { current = false; };
  }, [organisationId, workspaceId, ownerUid, ownerNameHint, ownerEmailHint, user?.uid, user?.email, isInternalAdmin]);

  // Their LinkedIn connections grouped by role (cached server-side for a day).
  useEffect(() => {
    setNetwork(null); setNetworkFailed(false); setNetworkError("");
    if (!organisationId || !workspaceId) return;
    let current = true;
    httpsCallable<{ organisationId: string; workspaceId: string; operation: string }, NetworkSummary>(functions, "discoverLinkedInLeads", { timeout: 120000 })(
      { organisationId, workspaceId, operation: "network_summary" })
      .then((res) => { if (current) setNetwork(res.data || {}); })
      .catch((err: unknown) => {
        if (!current) return;
        console.error("[Bantico dashboard] network_summary failed", err);
        const code = String((err as { code?: string })?.code || "").replace("functions/", "");
        const msg = String((err as { message?: string })?.message || "");
        setNetworkError(code === "not-found" || msg.toLowerCase() === "internal" ? "Backend not deployed yet" : msg || code);
        setNetworkFailed(true);
      });
    return () => { current = false; };
  }, [organisationId, workspaceId]);

  // Is the customer's LinkedIn connected? Same live check as onboarding
  // (getLinkedInAccountConnection asks Unipile), not a stored workspace flag.
  useEffect(() => {
    setLinkedinConnected(null);
    if (!organisationId || !workspaceId) return;
    let current = true;
    httpsCallable<{ organisationId: string; workspaceId: string }, { connected?: boolean }>(functions, "getLinkedInAccountConnection")({ organisationId, workspaceId })
      .then((res) => { if (current) setLinkedinConnected(res.data?.connected === true); })
      .catch(() => { if (current) setLinkedinConnected(null); });
    return () => { current = false; };
  }, [organisationId, workspaceId]);

  // Live agent list: includes all orders and keeps running/paused state current.
  useEffect(() => {
    setEngines(null); // Do not briefly show the previous workspace's orders.
    if (!organisationId || !workspaceId) return;
    let cancelled = false;
    const off = onSnapshot(collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Agents"), snap => {
      if (cancelled) return;
      setEngines(snap.docs.map(d => {
        const a = d.data() as Record0;
        const status = text0(a.status).toLowerCase();
        const sources = Array.isArray(a.sources) ? a.sources.map(text0) : [];
        const running = a.active !== false && ["active", "running", "live"].includes(status);
        return {
          id: d.id, type: `${text0(a.type).toLowerCase()}|${sources.includes("email") ? "Email" : "LinkedIn"}`,
          name: text0(a.name || a.title), goal: text0(a.goal),
          hidden: a.deleted === true || a.archived === true || a.hiddenFromCustomer === true,
          running, settingUp: !running && a.deleted !== true && a.archived !== true && SETUP_STATUSES.includes(status),
          startedMs: toMs(a.createdAt),
        };
      }));
    }, err => {
      console.error("[Bantico dashboard] Cannot load customer orders", err);
      if (!cancelled) { setEngines([]); setMetricsError("Cannot load customer orders. Check workspace permissions."); }
    });
    return () => { cancelled = true; off(); };
  }, [organisationId, workspaceId]);

  // Firestore subscriptions are scoped to the real LinkedIn agents and Winnr
  // email queues in this workspace. The detail page uses these same two lead
  // attribution fields; additional legacy agent fields are included so older
  // discovered contacts are not silently lost. Document IDs deduplicate joins.
  const trackedLinkedIn = (engines || []).filter(e => !e.hidden &&
    ORDER_TYPES.includes(e.type.split("|")[0]) && e.type.endsWith("|LinkedIn")).map(e => e.id).sort();
  const trackedEmail = (engines || []).filter(e => !e.hidden &&
    e.type === "outreach|Email").map(e => e.id).sort();
  const linkedKey = trackedLinkedIn.join("|");
  const emailKey = trackedEmail.join("|");
  const agentsLoaded = engines !== null;

  useEffect(() => {
    setScopedLeads([]);
    setEmailItems([]);
    setMetricsError("");
    if (!organisationId || !workspaceId || !agentsLoaded) return;
    const base = ["Organisation", organisationId, "WorkSpace", workspaceId] as const;
    const unsubs: Array<() => void> = [];
    let closed = false;
    const partitions = new Map<string, Map<string, Record0>>();
    const queuePartitions = new Map<string, EmailQueueItem[]>();
    const publishLinkedIn = () => {
      if (closed) return;
      const combined = new Map<string, { data: Record0; owners: Set<string> }>();
      for (const [key, records] of partitions) {
        const owner = key.slice(0, key.indexOf(":"));
        for (const [id, data] of records) {
          const prev = combined.get(id) || { data, owners: new Set<string>() };
          prev.data = data;
          prev.owners.add(owner);
          combined.set(id, prev);
        }
      }
      setScopedLeads([...combined.entries()].map(([id, v]) => ({ id, data: v.data, owners: [...v.owners] })));
    };
    const publishEmail = () => {
      if (!closed) setEmailItems([...queuePartitions.values()].flat());
    };
    // All these equality queries use Firestore's standard single-field indexes.
    const linkageFields = ["approvedByAgentId", "prospectingAgentId", "foundByAgentId", "icpAgentId", "sourceAgentId", "agentId"];
    for (const agentId of linkedKey.split("|").filter(Boolean)) {
      for (const field of linkageFields) {
        const key = `${agentId}:${field}`;
        const ref = query(collection(db, ...base, "Leads"), where(field, "==", agentId));
        unsubs.push(onSnapshot(ref, snapshot => {
          partitions.set(key, new Map(snapshot.docs.map(d => [d.id, d.data() as Record0])));
          publishLinkedIn();
        }, err => {
          console.error("[Bantico dashboard] Cannot read attributed LinkedIn leads", field, err);
          if (!closed) setMetricsError("Some outreach metrics are unavailable. Check workspace read permissions.");
        }));
      }
    }
    for (const agentId of emailKey.split("|").filter(Boolean)) {
      const ref = collection(db, ...base, "EmailQueues", agentId, "Items");
      unsubs.push(onSnapshot(ref, snapshot => {
        queuePartitions.set(agentId, snapshot.docs.map(d => ({ id: d.id, agentId, data: d.data() as Record0 })));
        publishEmail();
      }, err => {
        console.error("[Bantico dashboard] Cannot read email queue", agentId, err);
        if (!closed) setMetricsError("Email sending metrics are unavailable. Check workspace read permissions.");
      }));
    }
    return () => { closed = true; unsubs.forEach(off => off()); };
  }, [organisationId, workspaceId, linkedKey, emailKey, agentsLoaded]);

  const { counts, progressByAgent, times, acceptedPeople, foundPeople } = useMemo(() => {
    const progress = new Map<string, OrderProgress>();
    const unique = new Map<string, LeadTime>();
    const accepted: AcceptedPerson[] = [];
    const found: AcceptedPerson[] = [];
    for (const row of scopedLeads) {
      if (isImported(row.data)) continue; // Imported email contacts are NOT discovered LinkedIn prospects.
      const d = row.data;
      const invite = firstOf(d, INVITE_FIELDS), accept = firstOf(d, ACCEPT_FIELDS);
      const first = firstOf(d, FIRST_FIELDS), follow = firstOf(d, FOLLOW_FIELDS), reply = firstOf(d, REPLY_FIELDS);
      const removed = isRemoved(d);
      const status = text0(d.outreachStatus).toLowerCase();
      const reached = Boolean(invite || first || follow || SENT_STATUSES.includes(status));
      for (const owner of row.owners) {
        const p = progress.get(owner) || emptyProgress();
        if (!removed) p.found++;
        if (reached) p.reached++;
        if (invite) p.requests++;
        if (accept) p.accepted++;
        if (reply) p.replies++;
        if (follow) p.followUps++;
        progress.set(owner, p);
      }
      if (accept && !unique.has(row.id)) accepted.push(personFrom(row.id, d, accept, reply));
      if (!removed && !unique.has(row.id)) found.push(personFrom(row.id, d, firstOf(d, FOUND_FIELDS), reply));
      unique.set(row.id, { invite, accept, first, follow, reply });
    }
    const linked = [...unique.values()];
    const linkedFound = [...scopedLeads].filter(r => !isImported(r.data) && !isRemoved(r.data)).length;
    const requests = linked.filter(r => r.invite > 0).length;
    const acceptedCount = linked.filter(r => r.accept > 0).length;
    const email = emailItems.map(item => ({ item, history: emailHistory(item) }));
    const emailSent = email.reduce((n, r) => n + r.history.first.length + r.history.follow.length, 0);
    const emailReplies = email.filter(r => r.history.reply > 0).length;
    for (const { item, history } of email) {
      const p = progress.get(item.agentId) || emptyProgress();
      p.found++;
      if (history.first.length || history.follow.length) p.reached++;
      if (history.follow.length) p.followUps++;
      if (history.reply) p.replies++;
      progress.set(item.agentId, p);
    }
    const emailTimes: LeadTime[] = email.map(({ history }) => ({
      invite: 0, accept: 0, first: history.first[0] || 0, follow: history.follow[0] || 0, reply: history.reply,
    }));
    accepted.sort((a, b) => b.acceptedMs - a.acceptedMs);
    found.sort((a, b) => b.acceptedMs - a.acceptedMs);
    return {
      counts: {
        found: linkedFound, requests, accepted: acceptedCount, reached: linked.filter(r => r.invite || r.first).length + emailSent,
        emailSent, replies: linked.filter(r => r.reply > 0).length + emailReplies,
      },
      progressByAgent: progress,
      times: [...linked, ...emailTimes],
      acceptedPeople: accepted.slice(0, 8),
      foundPeople: found.slice(0, 5),
    };
  }, [scopedLeads, emailItems]);

  // Daily charts show confirmed activity only. Queued emails never appear as sent.
  const activity = useMemo(() => {
    const to = new Date().setHours(24, 0, 0, 0);
    const from = to - CUSTOMER_DAYS * DAY;
    const make = () => Array.from({ length: CUSTOMER_DAYS }, () => 0);
    const out = { from, to: to - 1, invite: make(), accept: make(), messages: make(), reply: make() };
    const put = (arr: number[], at: number) => { if (at >= from && at < to) arr[Math.floor((at - from) / DAY)]++; };
    for (const t of times) {
      put(out.invite, t.invite); put(out.accept, t.accept);
      put(out.messages, t.first); put(out.messages, t.follow); put(out.reply, t.reply);
    }
    return out;
  }, [times]);
  const total = (a: number[]) => a.reduce((n, v) => n + v, 0);
  const last = (a: number[]) => a[a.length - 1] || 0;

  // Email outreach (Winnr queues): sends, replies, bounces, unsubscribes.
  const emailStats = useMemo(() => {
    const to = new Date().setHours(24, 0, 0, 0);
    const from = to - CUSTOMER_DAYS * DAY;
    const make = () => Array.from({ length: CUSTOMER_DAYS }, () => 0);
    const put = (arr: number[], at: number) => { if (at >= from && at < to) arr[Math.floor((at - from) / DAY)]++; };
    const out = { from, to: to - 1, sent: make(), replies: make(), bounces: make(), unsubs: make(),
      contacts: emailItems.length, emailed: 0, waiting: 0, firstSent: 0, followSent: 0, replied: 0, bounced: 0, unsubscribed: 0 };
    for (const item of emailItems) {
      const h = emailHistory(item);
      const o = emailOutcome(item);
      const sentAny = h.first.length + h.follow.length > 0;
      if (sentAny) out.emailed++;
      else if (!o.bounced && !o.unsubscribed && !h.reply) out.waiting++;
      out.firstSent += h.first.length;
      out.followSent += h.follow.length;
      for (const at of [...h.first, ...h.follow]) put(out.sent, at);
      if (h.reply) { out.replied++; put(out.replies, h.reply); }
      if (o.bounced) { out.bounced++; put(out.bounces, o.bounceAt); }
      if (o.unsubscribed) { out.unsubscribed++; put(out.unsubs, o.unsubAt); }
    }
    const pct = (n: number) => (out.emailed ? Math.round((n / out.emailed) * 1000) / 10 : 0);
    return { ...out, replyRate: pct(out.replied), bounceRate: pct(out.bounced) };
  }, [emailItems]);
  const hasEmail = trackedEmail.length > 0;

  // One row per outreach (the agents the customer set up, e.g. "First Outreach").
  // Follow-up engines aren't shown on their own; they belong to the outreach.
  const outreach = useMemo(() => (engines || [])
    .filter((e) => !e.hidden && ORDER_TYPES.includes(e.type.split("|")[0]))
    .map((e) => ({ ...e, channel: e.type.split("|")[1] as "LinkedIn" | "Email" }))
    .sort((a, b) => Number(b.running) - Number(a.running) || Number(b.settingUp) - Number(a.settingUp) || b.startedMs - a.startedMs),
  [engines]);
  const runningCount = outreach.filter((o) => o.running).length;
  const firstName = ownerFirstName || (!isInternalAdmin && ownerUid === user?.uid
    ? (user?.displayName || "").trim().split(/\s+/)[0] || "" : "");


  // Time saved (like ManyChat): what this would have taken by hand.
  // ~2 min to find and check a lead, ~1 min per request, ~3 min per written message.
  const messagesSent = times.filter((t) => t.first).length + times.filter((t) => t.follow).length;
  const minutesSaved = counts.found * 2 + counts.requests * 1 + messagesSent * 3;
  const timeSaved = minutesSaved >= 60 ? `${(minutesSaved / 60).toFixed(minutesSaved >= 600 ? 0 : 1)} h` : `${minutesSaved} min`;

  const lead = outreach[0];
  const leadProgress = lead ? (progressByAgent.get(lead.id) || emptyProgress()) : emptyProgress();
  const leadState = !lead ? "" : lead.running ? "Running" : lead.settingUp ? "Setting up" : "Paused";
  const networkGroups = network?.groups || [];
  const vcs = networkGroups.find((g) => g.label === "Investors & VCs");
  const networkFaces = (network?.faces?.length ? network.faces : networkGroups.flatMap((g) => g.pictures || [])).slice(0, 4);

  return (
    <div className="hp">
      {/* Title */}
      <section>
          <h1 className="hp-title">{firstName ? `Hello, ${firstName}` : "Hello"}</h1>
          <div className="hp-subline">
            <span>
              {linkedinConnected === false ? <Link href="/admin/settings/account" className="hp-link">Connect LinkedIn</Link> : linkedinConnected ? "LinkedIn connected" : workspace.workspaceName || "Your workspace"}
              {engines !== null ? ` · ${runningCount} running` : ""}
            </span>
            <Link href="/conversations" className="hp-btn">See replies</Link>
          </div>
      </section>

      {/* Cards: one row, scroll sideways with arrows (like Supabase's metric cards) */}
      <CardRow>
            {/* 3. Your network: blurred overlapping faces + who's in it */}
            <button type="button" className="hp-node" onClick={() => router.push("/network")}>
              <div className="hp-nodeIco"><Network size={15} strokeWidth={1.75} /></div>
              <div className="hp-nodeBody">
                <p className="hp-nodeTitle">Your network</p>
                <p className="hp-nodeSub">
                  {network === null && !networkFailed ? "Reading your connections…"
                    : networkFailed ? `Couldn't load: ${networkError || "try again later"}`
                      : network?.connected === false ? "Connect LinkedIn to see it"
                        : `${(network?.total || 0).toLocaleString()}${network?.complete === false ? "+" : ""} connections${vcs ? ` · ${vcs.count} VCs` : ""}`}
                </p>

              </div>
              {(network?.total || 0) > 0 ? (
                <div className={`hp-faces${paid ? "" : " is-blurred"}`}>
                  {networkFaces.length
                    ? networkFaces.map((src, i) => (
                        <FaceAvatar key={i} src={src} seed={`network-${i}-${src || "empty"}`} />
                      ))
                    : Array.from({ length: Math.min(4, network?.total || 0) }, (_, i) => <FaceAvatar key={i} seed={`network-${i}`} />)}
                  {(network?.total || 0) > 4 ? <span className="hp-more">+{compactCount((network?.total || 0) - 4)}</span> : null}
                </div>
              ) : null}
            </button>
            {/* 1. Outreach */}
            <Link href={lead ? "/orders" : "/orders?new=linkedin"} className="hp-node">
              <div className="hp-nodeIco"><Send size={15} strokeWidth={1.75} /></div>
              <div className="hp-nodeBody">
                <p className="hp-nodeTitle">{lead ? (lead.name || "LinkedIn outreach").replace(/\s*·\s*LinkedIn$/i, "") : "Find new customers"}</p>
                <p className="hp-nodeSub">{lead ? <><span className={`hp-state is-${leadState.toLowerCase().replace(" ", "-")}`}>{leadState}</span> · {leadProgress.requests.toLocaleString()} requests</> : "Create your first campaign"}</p>
              </div>
            </Link>
            {/* 2. Who we found: overlapping faces */}
            <div className="hp-node">
              <div className="hp-nodeIco"><Users size={15} strokeWidth={1.75} /></div>
              <div className="hp-nodeBody">
                <p className="hp-nodeTitle">Who we found</p>
                <p className="hp-nodeSub">{counts.found ? `${counts.found.toLocaleString()} people match` : "Nobody yet"}</p>
              </div>
              {foundPeople.length ? (
                <div className="hp-faces">
                  {foundPeople.slice(0, 4).map((a) => (
                    <FaceAvatar key={a.id} src={a.picture} seed={a.name || a.id} title={a.name} />
                  ))}
                  {counts.found > 4 ? <span className="hp-more">+{compactCount(counts.found - 4)}</span> : null}
                </div>
              ) : null}
            </div>
            {/* 0. Time saved */}
            <div className="hp-node">
              <div className="hp-nodeIco"><Clock size={15} strokeWidth={1.75} /></div>
              <div className="hp-nodeBody">
                <p className="hp-nodeTitle">Time saved</p>
                <p className="hp-nodeSub">{minutesSaved ? "Finding, requests and messages done for you" : "No data yet. Check back in 24h"}</p>
              </div>
              {minutesSaved ? <span className="hp-bigNum">{timeSaved}</span> : null}
            </div>
      </CardRow>

      {/* Your next best moves: two bigger cards with illustrations (ManyChat style) */}
      <section className="hp-section">
        <h3 className="hp-h3" style={{ marginBottom: 24 }}>Your next best moves</h3>
        <div className="mv-grid">
          <div className="mv-card">
            <p className="mv-label">Your network</p>
            <p className="mv-title">{network?.total ? `${network.total.toLocaleString()} people in your network. See who they are.` : "See who's in your LinkedIn network."}</p>
            <div className="mv-art">
              {(networkGroups.length ? networkGroups.filter((g) => g.label !== "Other").slice(0, 3) : [{ label: "Founders & CEOs", count: 0, pictures: [] }, { label: "Investors & VCs", count: 0, pictures: [] }, { label: "Directors & Heads", count: 0, pictures: [] }])
                .map((g, i) => (
                  <div key={g.label} className={`mv-row${i === 1 ? " is-picked" : ""}`}>
                    <DemoAvatar picture={g.pictures?.[0]} index={i} blurred={!paid} />
                    <span className="mv-rowText">{g.label}</span>
                    {g.count ? <b className="mv-rowNum">{g.count.toLocaleString()}</b> : null}
                    <span className="mv-pillBtn">View</span>
                  </div>
                ))}
              <svg className="mv-cursor" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 2l16 9-7 2-3 7z" fill="#171717" stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" /></svg>
            </div>
            <div className="mv-actions">
              <button type="button" className="mv-primary" onClick={() => router.push("/network")}>View your network</button>
            </div>
          </div>

          {/* All customers get the same fulfillment dashboard, regardless of signup date. */}
          <div className="mv-card">
            <p className="mv-label">Conversations</p>
            <p className="mv-title">Every reply in one inbox. We answer for you, or you jump in.</p>
            <ChatLoop face={networkFaces[0]} blurred={!paid} showPrice={false} />
            <div className="mv-actions">
              <button type="button" className="mv-primary" onClick={() => router.push("/conversations")}>Open conversations</button>
            </div>
          </div>
        </div>
      </section>

      {metricsError ? <p className="sb-sub" role="alert" style={{ marginTop: 16 }}>{metricsError}</p> : null}

      {/* Supabase "Total Requests · Success Rate" row + metric cards */}
      <section className="hp-section">
        <div className="hp-sectionHead">
          <div className="hp-totals">
            <span><b>{counts.requests.toLocaleString()}</b> Connection requests</span>
            <span><b>{counts.requests ? `${Math.min(100, Math.round((counts.accepted / counts.requests) * 100))}%` : "0%"}</b> Accept rate</span>
          </div>
          <span className="hp-range">Last 14 days</span>
        </div>
        <div className="sc-grid">
          <SupaChart label="Connection requests" value={total(activity.invite)} values={activity.invite} from={activity.from} to={activity.to}
            flags={[{ label: "Today", value: last(activity.invite), color: "var(--sb-brand)" }, { label: "Total", value: counts.requests, color: "var(--sb-lighter)" }]} />
          <SupaChart label="Accepted" value={total(activity.accept)} values={activity.accept} from={activity.from} to={activity.to}
            flags={[{ label: "Today", value: last(activity.accept), color: "var(--sb-brand)" }, { label: "Total", value: counts.accepted, color: "var(--sb-lighter)" }]} />
          <SupaChart label="Messages" value={total(activity.messages)} values={activity.messages} from={activity.from} to={activity.to}
            flags={[{ label: "Today", value: last(activity.messages), color: "var(--sb-brand)" }]} />
          <SupaChart label="Replies" value={total(activity.reply)} values={activity.reply} from={activity.from} to={activity.to}
            flags={[{ label: "Today", value: last(activity.reply), color: "var(--sb-brand)" }, { label: "Total", value: counts.replies, color: "var(--sb-lighter)" }]} />
        </div>
      </section>

      {/* Email outreach: sends, replies, bounces (only when there is an email campaign) */}
      {hasEmail ? (
        <section className="hp-section">
          <div className="hp-sectionHead">
            <div className="hp-totals">
              <span><b>{(emailStats.firstSent + emailStats.followSent).toLocaleString()}</b> Emails sent</span>
              <span><b>{emailStats.replyRate}%</b> Reply rate</span>
              <span><b>{emailStats.bounceRate}%</b> Bounce rate</span>
            </div>
            <span className="hp-range">Last 14 days</span>
          </div>
          <div className="sc-grid">
            <SupaChart label="Emails sent" value={total(emailStats.sent)} values={emailStats.sent} from={emailStats.from} to={emailStats.to}
              flags={[{ label: "Today", value: last(emailStats.sent), color: "var(--sb-brand)" }, { label: "Follow-ups", value: emailStats.followSent, color: "var(--sb-lighter)" }]} />
            <SupaChart label="Replies" value={total(emailStats.replies)} values={emailStats.replies} from={emailStats.from} to={emailStats.to}
              flags={[{ label: "Total", value: emailStats.replied, color: "var(--sb-brand)" }, { label: "Rate", value: emailStats.replyRate, suffix: "%", color: "var(--sb-lighter)" }]} />
            <SupaChart label="Bounces" value={total(emailStats.bounces)} values={emailStats.bounces} from={emailStats.from} to={emailStats.to}
              flags={[{ label: "Total", value: emailStats.bounced, color: "var(--sb-warning)" }, { label: "Rate", value: emailStats.bounceRate, suffix: "%", color: "var(--sb-lighter)" }]} />
            <SupaChart label="Unsubscribed" value={total(emailStats.unsubs)} values={emailStats.unsubs} from={emailStats.from} to={emailStats.to}
              flags={[{ label: "Total", value: emailStats.unsubscribed, color: "var(--sb-lighter)" }]} />
          </div>
          <div className="hp-list" style={{ marginTop: 16 }}>
            {[
              ["Contacts in the campaign", emailStats.contacts],
              ["Emailed so far", emailStats.emailed],
              ["Waiting for their first email", emailStats.waiting],
              ["First emails", emailStats.firstSent],
              ["Follow-ups", emailStats.followSent],
            ].map(([label, value]) => (
              <div key={String(label)} className="hp-row" style={{ justifyContent: "space-between" }}>
                <span className="sb-sub" style={{ fontSize: 14 }}>{label}</span>
                <span style={{ fontSize: 14 }}>{Number(value).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Accepted your request */}
      <section className="hp-section">
        <div className="hp-sectionHead">
          <h3 className="hp-h3">Accepted your request</h3>
          <span className="hp-range">{counts.accepted.toLocaleString()} total</span>
        </div>
        {acceptedPeople.length ? (
          <div className="hp-list">
            {acceptedPeople.map((a) => (
              <div key={a.id} className="hp-row">
                <PersonAvatar name={a.name || a.profileUrl || a.id} picture={a.picture} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 14 }}>{a.name || "LinkedIn member"}</div>
                  <div className="sb-sub" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{[a.title, a.company].filter(Boolean).join(" · ")}</div>
                </div>
                {a.replied ? <span className="ub-chip">Replied</span> : null}
                <span className="sb-sub" style={{ flex: "none" }}>{ago(a.acceptedMs, now)}</span>
                {a.profileUrl ? <a href={a.profileUrl} target="_blank" rel="noreferrer" className="hp-btn">Profile</a> : null}
              </div>
            ))}
          </div>
        ) : (
          <div className="hp-empty">
            <p className="hp-emptyTitle">Nobody yet</p>
            <p className="sb-sub">People who accept your connection request show up here.</p>
          </div>
        )}
      </section>
    </div>
  );
}


const MARBLE_PALETTES = [
  ["#6BCB77", "#4D96FF", "#845EC2"], ["#EA3546", "#43BCCD", "#2D3047"], ["#F9C80E", "#F86624", "#EA3546"],
  ["#4D96FF", "#845EC2", "#F9C80E"], ["#845EC2", "#F9C80E", "#F86624"], ["#F86624", "#EA3546", "#43BCCD"],
  ["#FFD93D", "#6BCB77", "#4D96FF"], ["#2D3047", "#FF6B6B", "#FFD93D"], ["#43BCCD", "#2D3047", "#FF6B6B"],
  ["#FF6B6B", "#FFD93D", "#6BCB77"],
];
function marbleHash(seed: string) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return Math.abs(h);
}
/** Colourful blurred "marble" avatar, the same style as the reference markers. */
function marbleSvg(seed: string, size = 24): string {
  const h = marbleHash(seed || "x");
  const [a, b, c] = MARBLE_PALETTES[h % MARBLE_PALETTES.length];
  const r1 = (h % 360) - 180, r2 = ((h >> 3) % 360) - 180, t1 = (h % 9) - 4, t2 = ((h >> 2) % 13) - 6, sc = 1.2 + (h % 4) / 10;
  const id = `m${h}`;
  return `<svg viewBox="0 0 80 80" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="80" height="80"><rect width="80" height="80" rx="160" fill="#fff"/></mask><g mask="url(#${id})"><rect width="80" height="80" fill="${a}"/><path filter="url(#f${id})" d="M32.414 59.35L50.376 70.5H72.5v-71H33.728L26.5 13.381l19.057 27.08L32.414 59.35z" fill="${b}" transform="translate(${t1} ${-t1}) rotate(${r1} 40 40) scale(${sc})"/><path filter="url(#f${id})" d="M22.216 24L0 46.75l14.108 38.129L78 86l-3.081-59.276-22.378 4.005 12.972 20.186-23.35 27.395L22.215 24z" fill="${c}" transform="translate(${t2} ${t2}) rotate(${r2} 40 40) scale(${sc})" style="mix-blend-mode:overlay"/></g><defs><filter id="f${id}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur stdDeviation="7" result="effect1_foregroundBlur"/></filter></defs></svg>`;
}

/**
 * LinkedIn photo, or a blurred colour marble (the visitors.now look, same as the Network page) when there's no photo or the link is dead
 * (LinkedIn photo links expire, which showed as broken images).
 */
function PersonAvatar({ name, picture, size = 32 }: { name: string; picture?: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [picture]);
  if (picture && !failed) {
    return <img src={picture} alt="" width={size} height={size} className="ub-avatar" onError={() => setFailed(true)} />;
  }
  return (
    <span className="ub-avatar" style={{ width: size, height: size, overflow: "hidden" }} aria-hidden="true">
      <span style={{ display: "block", width: size, height: size }} dangerouslySetInnerHTML={{ __html: marbleSvg(name || "Bantico", size) }} />
    </span>
  );
}

/** Stacked profile photo with the same marble fallback used in the accepted-people list. */
function FaceAvatar({ src, seed, title }: { src?: string; seed: string; title?: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  useEffect(() => setFailedSrc(null), [src]);
  return (
    <span className="hp-face" title={title} aria-hidden={title ? undefined : true}>
      {src && failedSrc !== src
        ? <img key={src} src={src} alt={title || ""} onError={() => setFailedSrc(src)} />
        : <span className="hp-faceFallback" aria-hidden="true" dangerouslySetInnerHTML={{ __html: marbleSvg(seed || "Bantico", 44) }} />}
    </span>
  );
}

/** 907 → 907, 1240 → 1.2k: fits inside the round bubble. */
function compactCount(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, "")}k` : String(n);
}

const MEMOJI_FACES = [
  { emoji: "👩🏽‍💼", background: "#f9d5ec" },
  { emoji: "👨🏻‍💻", background: "#abd9ff" },
  { emoji: "👩🏻‍🦰", background: "#c7d8ff" },
  { emoji: "👩🏿‍🦱", background: "#f5abd1" },
  { emoji: "👨🏽‍🦱", background: "#afd4fa" },
];

/** Apple-style emoji illustrations for demo profiles when no real photo is available. */
function DemoAvatar({ picture, index = 0, blurred = false }: { picture?: string; index?: number; blurred?: boolean }) {
  const face = MEMOJI_FACES[index % MEMOJI_FACES.length];
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  useEffect(() => setFailedSrc(null), [picture]);
  return (
    <span className={`mv-face${picture ? "" : " mv-memoji"}${blurred ? " is-blurred" : ""}`}
      style={picture ? undefined : { background: face.background }} aria-hidden="true">
      {picture ? (failedSrc !== picture
        ? <img key={picture} src={picture} alt="" onError={() => setFailedSrc(picture)} />
        : <span style={{ display: "block", width: "100%", height: "100%", filter: blurred ? "blur(4px)" : undefined, transform: blurred ? "scale(1.2)" : undefined }} dangerouslySetInnerHTML={{ __html: marbleSvg(picture, 32) }} />)
        : <span className="mv-memojiEmoji">{face.emoji}</span>}
    </span>
  );
}

/** Go Pro illustration: a LinkedIn message thread. Their reply comes in, then ours types out. Loops. */
function ChatLoop({ face, blurred, showPrice = true }: { face?: string; blurred: boolean; showPrice?: boolean }) {
  const text = "Hi Anna, thanks for connecting! Would a quick 15-min call this week work for you?";
  const END = text.length + 3;
  const [step, setStep] = useState(0); // 0 empty, 1 their message, 2 "typing…", 3+ our text types out
  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setStep(END); return; }
    const timer = window.setTimeout(() => setStep((s) => (s >= END + 50 ? 0 : s + 1)), step === 0 ? 600 : step === 1 ? 1000 : step === 2 ? 900 : 35);
    return () => window.clearTimeout(timer);
  }, [step, END]);
  const typed = Math.max(0, Math.min(text.length, step - 2));
  return (
    <div className="mv-art mv-chat">
      <div className="li-thread">
        <div className="li-msg" style={{ opacity: step >= 1 ? 1 : 0 }}>
          <DemoAvatar picture={face} index={3} blurred={blurred} />
          <div className="li-body">
            <p className="li-head"><b>Anna Schmidt</b><span>10:42 AM</span></p>
            <p className="li-text">Sounds interesting, tell me more!</p>
          </div>
        </div>
        <div className="li-msg" style={{ opacity: step >= 2 ? 1 : 0 }}>
          <DemoAvatar index={4} />
          <div className="li-body">
            <p className="li-head"><b>You</b><span>10:43 AM</span></p>
            {step === 2 ? <p className="li-dots"><i /><i /><i /></p>
              : <p className="li-text">{text.slice(0, typed)}<i className="mv-caret" style={{ opacity: typed < text.length ? 1 : 0 }} /></p>}
          </div>
        </div>
      </div>
      {showPrice ? <div className="mv-price">$19<small>/month</small></div> : null}
    </div>
  );
}

/** One row of cards that scrolls sideways, with Supabase-style round arrows. */
function CardRow({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setEdges({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  }, []);
  useEffect(() => {
    update();
    const el = ref.current;
    const observer = el ? new ResizeObserver(update) : null;
    if (el) observer?.observe(el);
    return () => observer?.disconnect();
  }, [update]);
  const move = (dir: number) => ref.current?.scrollBy({ left: dir * (ref.current.clientWidth * 0.8), behavior: "smooth" });
  return (
    <div className="hp-rowWrap">
      <div ref={ref} className="hp-cards" onScroll={update}>{children}</div>
      {edges.left ? <button type="button" className="sb-arrow prev" aria-label="Scroll left" onClick={() => move(-1)}><ChevronLeft size={16} /></button> : null}
      {edges.right ? <button type="button" className="sb-arrow next" aria-label="Scroll right" onClick={() => move(1)}><ChevronRight size={16} /></button> : null}
    </div>
  );
}

/* ------------------------------ Entry ------------------------------ */

export default function Dashboard() {
  const { isInternalAdmin } = useWorkspace();
  const { viewAsCustomer } = useViewMode();
  const customerPortalMode = !isInternalAdmin || viewAsCustomer;
  return (
    <div className="sb">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      {customerPortalMode ? <Suspense fallback={null}><CustomerHome /></Suspense> : <TeamHome />}
    </div>
  );
}