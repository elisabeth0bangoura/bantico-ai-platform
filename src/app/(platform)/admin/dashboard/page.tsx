"use client";

/*
 * Bantico Home.
 *  - Team (admin): Supabase project overview, copied 1:1 — "Get connected" tiles,
 *    metric cards with warnings/errors, "Advisor". Data: getOpsOverview.
 *  - Customers: Uber "Request a ride" page on a white background — request outreach,
 *    explore services, your orders + how it works. Data: their own workspace.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { httpsCallable } from "firebase/functions";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import {
  BookOpen, Briefcase, Building2, CalendarCheck, MapPin, Check, ChevronDown, Factory, HeartPulse, Inbox, ListChecks, Loader2, Mail, MessageSquare, RefreshCw, Search, Store, X,
} from "lucide-react";
import { CircleFlag } from "react-circle-flags";

import { db, functions } from "@/lib/firebaseClient";
import { useWorkspace } from "@/app/(platform)/WorkspaceContext";
import { useViewMode } from "@/app/(platform)/useViewMode";

/* ------------------------------ Types ------------------------------ */

type Health = "ok" | "warning" | "stalled" | "stopped" | "idle";
type Engine = { id: string; type: string; name: string; sources: string[]; replyMode: "off" | "draft" | "auto" | null; lastRunAtMs: number; notes: string[]; health: Health; reason: string };
type CustomerRow = {
  organisationId: string; workspaceId: string; name: string; billingStatus: string | null; emergencyStopped: boolean;
  playbookStatus: "approved" | "draft" | "missing"; health: Health; agents: Engine[];
  stats: { leads: number; found7d: number; sentToday: number; sent7d: number; followUpsToday: number; followUps7d: number; replies7d: number; waitingReview: number; interested: number; handedOff: number; lastActivityMs: number };
};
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
 -webkit-font-smoothing:antialiased;background:#fff;min-height:100vh}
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

/** Channel picker: real dropdown (the native select was invisible behind the styled pill). */
const CHANNELS = [
  { key: "linkedin" as const, title: "LinkedIn outreach", text: "Connection requests, messages and follow-ups" },
  { key: "email" as const, title: "Email outreach", text: "Cold emails to the right contacts, with follow-ups" },
];
function ChannelSelect({ value, onChange }: { value: "linkedin" | "email"; onChange: (v: "linkedin" | "email") => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  const current = CHANNELS.find((c) => c.key === value) || CHANNELS[0];
  const icon = (k: string) => (k === "email" ? <Mail size={15} /> : <Briefcase size={15} />);
  return (
    <div ref={ref} style={{ position: "relative", display: "inline-block" }}>
      <button type="button" className="ub-pill" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {icon(current.key)}{current.title}<ChevronDown size={14} style={{ transform: open ? "rotate(180deg)" : undefined, transition: "transform .15s" }} />
      </button>
      {open ? (
        <div className="ub-menu" role="listbox">
          {CHANNELS.map((c) => (
            <button key={c.key} type="button" role="option" aria-selected={c.key === value} onClick={() => { onChange(c.key); setOpen(false); }}>
              <span className="ub-ico" style={{ width: 32, height: 32, minWidth: 32 }}>{icon(c.key)}</span>
              <span style={{ flex: 1, minWidth: 0 }}><b>{c.title}</b><small>{c.text}</small></span>
              {c.key === value ? <Check size={15} /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* ---------------- Request targeting: pick from LinkedIn's lists only ---------------- */

type Opt = { id: string; label: string; flag?: string };

// LinkedIn company headcount ranges (same buckets as LinkedIn search).
const COMPANY_SIZES: Opt[] = ["1-10", "11-50", "51-200", "201-500", "501-1,000", "1,001-5,000", "5,001-10,000", "10,001+"]
  .map((r) => ({ id: `size:${r}`, label: `${r} employees` }));
// Shown before typing; picking one still uses LinkedIn's wording.
const POPULAR_TITLES = ["CEO", "Founder", "Co-Founder", "Managing Director", "Owner", "VP of Sales", "Head of Sales", "Head of Marketing", "CTO", "Head of Operations"]
  .map((t) => ({ id: `title:${t.toLowerCase()}`, label: t }));
const POPULAR_PLACES = ["US", "DE", "GB", "CA", "FR", "NL", "CH", "AT", "AU", "AE"];

let regionNames: { of: (c: string) => string | undefined } | null | undefined;
let nameToCode: Map<string, string> | null = null;
function countryName(code: string) {
  if (regionNames === undefined) {
    try { regionNames = new Intl.DisplayNames(["en"], { type: "region" }); } catch { regionNames = null; }
  }
  return regionNames?.of(code) || code;
}
/** "Munich, Bavaria, Germany" → "de" (flag), from the last part of LinkedIn's location name. */
function flagFor(label: string): string | undefined {
  if (!nameToCode) {
    nameToCode = new Map();
    const codes = "AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PR PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VN VU WS YE ZA ZM ZW".split(" ");
    for (const c of codes) nameToCode.set(countryName(c).toLowerCase(), c.toLowerCase());
    nameToCode.set("united states", "us"); nameToCode.set("usa", "us"); nameToCode.set("uk", "gb");
  }
  const last = label.split(",").pop()?.trim().toLowerCase() || "";
  return nameToCode.get(last);
}

/** Multi-select that only accepts items from the list (no free text). */
function PickField({ icon, placeholder, values, onChange, search, suggestions, suggestionsLabel, max = 10, browse = false, maxChips = 3 }: {
  icon: React.ReactNode; placeholder: string; values: Opt[]; onChange: (v: Opt[]) => void;
  search?: (q: string) => Promise<Opt[]>; suggestions?: Opt[]; suggestionsLabel?: string; max?: number;
  /** Load the full list from the search on open, without typing (LinkedIn industries). */
  browse?: boolean;
  /** Chips shown in the one-line box; the rest become "+N" (all stay checked in the menu). */
  maxChips?: number;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Opt[]>([]);
  const [failed, setFailed] = useState(false);
  const [why, setWhy] = useState("");
  const [hover, setHover] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  useEffect(() => {
    const term = q.trim();
    if (!open || !search || (!browse && term.length < 2)) { setFound([]); setBusy(false); setFailed(false); return; }
    const id = ++seq.current;
    const t = window.setTimeout(() => {
      setBusy(true);
      search(term)
        .then((r) => { if (id === seq.current) { setFound(r); setFailed(false); setHover(0); } })
        .catch((err: unknown) => {
          if (id !== seq.current) return;
          const code = String((err as { code?: string })?.code || "").replace("functions/", "");
          const msg = String((err as { message?: string })?.message || "").trim();
          setWhy(code === "not-found" || msg.toLowerCase() === "internal" ? "The LinkedIn search function isn't deployed yet."
            : code === "permission-denied" ? "No access to this workspace."
              : code === "failed-precondition" ? "No LinkedIn account is connected in Unipile."
                : msg || code);
          setFound([]); setFailed(true);
        })
        .finally(() => { if (id === seq.current) setBusy(false); });
    }, term ? 250 : 0);
    return () => window.clearTimeout(t);
  }, [q, open, search, browse]);

  const taken = new Set(values.map((v) => v.id));
  const term = q.trim().toLowerCase();
  const local = (suggestions || []).filter((o) => !term || o.label.toLowerCase().includes(term));
  const searching = Boolean(search) && (browse || term.length >= 2);
  const fromSearch = searching ? found : [];
  const seen = new Set<string>();
  const list = [...fromSearch, ...(searching ? [] : local)]
    .filter((o) => { const k = o.label.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  const toggle = (o: Opt) => {
    if (taken.has(o.id)) onChange(values.filter((v) => v.id !== o.id));
    else if (values.length < max) onChange([...values, o]);
    setQ("");
    inputRef.current?.focus();
  };
  const showHead = !term && suggestionsLabel && list.length > 0;

  return (
    <div className="ub-pick" ref={ref}>
      <div className="ub-pickBox" data-open={open || undefined} onClick={() => { setOpen(true); inputRef.current?.focus(); }}>
        <span className="ub-pickIco">{icon}</span>
        {values.slice(0, maxChips).map((v) => (
          <span key={v.id} className="ub-tag" title={v.label}>
            {v.flag ? <CircleFlag countryCode={v.flag} height="14" width="14" /> : null}
            <b>{v.label}</b>
            <button type="button" aria-label={`Remove ${v.label}`} onClick={(e) => { e.stopPropagation(); onChange(values.filter((x) => x.id !== v.id)); }}><X size={11} /></button>
          </span>
        ))}
        {values.length > maxChips ? <span className="ub-more">+{values.length - maxChips}</span> : null}
        <input ref={inputRef} value={q} placeholder={values.length ? "" : placeholder} aria-label={placeholder}
          readOnly={!search && !suggestions?.length}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setHover((h) => Math.min(h + 1, Math.max(0, list.length - 1))); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setHover((h) => Math.max(0, h - 1)); }
            else if (e.key === "Enter") { e.preventDefault(); const o = list[hover]; if (o) toggle(o); }
            else if (e.key === "Escape") setOpen(false);
            else if (e.key === "Backspace" && !q && values.length) onChange(values.slice(0, -1));
          }} />
        <span className="ub-pickArrow">{busy ? <Loader2 size={14} className="ub-spin" /> : <ChevronDown size={14} />}</span>
      </div>
      {open ? (
        <ul className="ub-pickMenu" role="listbox" aria-multiselectable="true">
          {showHead ? <li className="ub-pickHead">{suggestionsLabel}</li> : null}
          {list.map((o, i) => (
            <li key={o.id} role="option" aria-selected={taken.has(o.id)} data-hover={i === hover || undefined}
              onMouseEnter={() => setHover(i)} onMouseDown={(e) => { e.preventDefault(); toggle(o); }}>
              {o.flag ? <CircleFlag countryCode={o.flag} height="16" width="16" /> : null}
              <span style={{ flex: 1, minWidth: 0 }}>{o.label}</span>
              {taken.has(o.id) ? <Check size={14} className="ub-on" /> : null}
            </li>
          ))}
          {!list.length ? (
            <li className="ub-pickEmpty">
              {busy ? "Searching LinkedIn…" : failed ? (why || "LinkedIn search isn't available right now. Try again in a moment.")
                : search && !browse && term.length < 2 ? "Type at least 2 letters to search LinkedIn" : "No matches on LinkedIn"}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

/** Supabase range dropdown ("Last 60 minutes ⌄"). */
function RangeSelect<T extends string | number>({ value, options, label, onChange }: { value: T; options: readonly T[]; label: (v: T) => string; onChange: (v: T) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button type="button" className="ub-sel" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {label(value)} <ChevronDown size={13} />
      </button>
      {open ? (
        <div className="sb-range-menu" role="menu">
          {options.map((o) => (
            <button key={String(o)} type="button" role="menuitemradio" aria-checked={o === value} onClick={() => { onChange(o); setOpen(false); }}>
              {label(o)}{o === value ? <Check size={14} /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* --------------------------- Team (admin) --------------------------- */

function TeamHome() {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [days, setDays] = useState<7 | 14>(14);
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
  const t = view.totals;
  const series = view.series.slice(-days);
  type K = "sent" | "followUps" | "replies" | "found" | "requests";
  const sum = (k: K) => series.reduce((n, d) => n + (Number(d[k]) || 0), 0);
  const rangeTo = view.generatedAtMs || now;
  const rangeFrom = rangeTo - days * 86400000;
  const sent = sum("sent") + sum("followUps");
  const replyRate = sent ? `${((sum("replies") / sent) * 100).toFixed(1)}%` : "—";
  const bars = (k: K) => series.map((d) => Number(d[k]) || 0);
  const requests = sum("requests");

  const eng = useMemo(() => {
    const all = view.customers.flatMap((c) => c.agents);
    const p = all.filter((a) => a.type !== "followups");
    const f = all.filter((a) => a.type === "followups");
    const n = (l: Engine[], h: Health[]) => l.filter((a) => h.includes(a.health)).length;
    return { pWarn: n(p, ["warning", "stalled"]), pErr: n(p, ["stopped"]), fWarn: n(f, ["warning", "stalled"]), fErr: n(f, ["stopped"]) };
  }, [view]);
  // Engines (agents), not failed sends: "Stalled" = running but nothing happening, "Stopped" = not running.
  const warn = (w: number, e: number): Flag[] => [{ label: "Stalled", value: w, color: "var(--sb-warning)" }, { label: "Stopped", value: e, color: "var(--sb-destructive)" }];
  const shortcuts = [
    { href: "/playbook?view=review", icon: <ListChecks size={16} strokeWidth={1.5} />, title: "Review queue", text: `${t.waitingReview} replies waiting for the team to approve.` },
    { href: "/requests", icon: <Mail size={16} strokeWidth={1.5} />, title: "Requests", text: "Customer emails and new outreach requests." },
    { href: "/conversations", icon: <Inbox size={16} strokeWidth={1.5} />, title: "Conversations", text: `Every reply across customers. ${t.interested} interested.` },
    { href: "/playbook", icon: <BookOpen size={16} strokeWidth={1.5} />, title: "Playbooks", text: "How we reply for each customer." },
    { href: "/admin/customer-bases", icon: <Store size={16} strokeWidth={1.5} />, title: "Customer bases", text: `${t.customers} customers and their orders.` },
    { href: "/account-health", icon: <HeartPulse size={16} strokeWidth={1.5} />, title: "Account health", text: `${t.agentsOk} of ${t.agents} engines running.` },
  ];

  return (
    <div className="ub">
      {error ? <div className="sb-err">{error} <button type="button" onClick={() => void load(true)} style={{ background: "none", border: 0, textDecoration: "underline", color: "inherit" }}>Try again</button></div> : null}

      {/* Hero: what's happening + what needs the team */}
      <section className="ub-hero">
        <div>
          <h1>Operations</h1>
          <p className="sb-sub" style={{ fontSize: 13, margin: "4px 0 24px" }}>
            {view.generatedAtMs ? `${t.customers} customers · ${t.agents} engines · updated ${ago(view.generatedAtMs, now)}` : loading ? "Checking every customer and engine…" : "No data yet"}
          </p>
          <div className="ub-tiles" style={{ gridTemplateColumns: "repeat(2,minmax(0,1fr))" }}>
            <div className="ub-tile"><span>Engines running</span><b>{t.agentsOk}<span style={{ display: "inline", fontSize: 14, fontWeight: 400, color: "#8f8f8f" }}> / {t.agents}</span></b></div>
            <div className="ub-tile"><span>Not running</span><b>{t.agentsStopped}</b></div>
            <Link href="/playbook?view=review" className="ub-tile"><span>Replies to review (all)</span><b>{t.waitingReview}</b></Link>
            <div className="ub-tile"><span>Interested leads</span><b>{t.interested}</b></div>
          </div>
          <button type="button" className="ub-details" onClick={() => void load(true)} disabled={refreshing} style={{ marginTop: 8 }}>
            <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} /> Refresh
          </button>
        </div>

        <div className="ub-panel">
          <h3>{view.attention.length ? `Needs attention · ${view.attention.length}` : "Needs attention"}</h3>
          {loading && !view.generatedAtMs ? <Loading label="Checking every customer…" /> : null}
          {view.attention.slice(0, 4).map((a, i) => (
            <div key={`${a.customer}-${a.text}-${i}`} className="ub-issue">
              <span className="sb-dot" style={{ background: a.level === "error" ? "var(--sb-destructive)" : "var(--sb-warning)" }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 500 }}>{a.text}</div>
                <div className="sb-sub">{a.customer}{a.detail ? ` · ${a.detail}` : ""}</div>
              </div>
            </div>
          ))}
          {view.generatedAtMs && !view.attention.length ? (
            <p className="sb-sub" style={{ fontSize: 13, marginTop: 10 }}>No stopped or stalled engines. Everything is running.</p>
          ) : null}
          <div style={{ marginTop: "auto", paddingTop: 24, display: "flex", justifyContent: "flex-end" }}>
            <a href="#issues" className="ub-details">See all issues</a>
          </div>
        </div>
      </section>

      {/* Activity: Supabase metric cards */}
      <section className="ub-section">
        <div className="ub-head">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 28, alignItems: "baseline" }}>
            <div className="sb-total"><span>{requests.toLocaleString()}</span><span>Connection requests</span></div>
            <div className="sb-total"><span>{sent.toLocaleString()}</span><span>Messages sent</span></div>
            <div className="sb-total"><span>{replyRate}</span><span>Reply rate</span></div>
          </div>
          <RangeSelect value={days} options={[7, 14] as const} label={(d) => `Last ${d} days`} onChange={setDays} />
        </div>
        <div className="sc-grid">
          <SupaChart label="Prospects found" value={sum("found")} values={bars("found")} from={rangeFrom} to={rangeTo} flags={warn(eng.pWarn, eng.pErr)} />
          <SupaChart label="Connection requests" value={requests} values={bars("requests")} from={rangeFrom} to={rangeTo} flags={warn(eng.pWarn, eng.pErr)} />
          <SupaChart label="First messages" value={sum("sent")} values={bars("sent")} from={rangeFrom} to={rangeTo} flags={warn(eng.pWarn, eng.pErr)} />
          <SupaChart label="Follow-ups" value={sum("followUps")} values={bars("followUps")} from={rangeFrom} to={rangeTo} flags={warn(eng.fWarn, eng.fErr)} />
          <SupaChart label="Replies" value={sum("replies")} values={bars("replies")} from={rangeFrom} to={rangeTo}
            flags={[{ label: "To review", value: t.waitingReview, color: "var(--sb-warning)" }, { label: "Interested", value: t.interested, color: "var(--sb-brand)" }]} />
        </div>
      </section>

      {/* Shortcuts: Uber "Explore" cards */}
      <section className="ub-section">
        <h2>Run the service</h2>
        <div className="ub-cards">
          {shortcuts.map((c) => (
            <div key={c.title} className="ub-card">
              <div className="ub-ico">{c.icon}</div>
              <h4>{c.title}</h4>
              <p>{c.text}</p>
              <Link href={c.href} className="ub-details" style={{ marginTop: 20 }}>Open</Link>
            </div>
          ))}
        </div>
      </section>

      {/* All issues */}
      <section className="ub-section" id="issues">
        <h2>{view.attention.length ? `${view.attention.length} issues` : "Issues"}</h2>
        <div className="ub-list">
          {view.attention.length ? view.attention.map((a, i) => (
            <div key={`${a.customer}-${a.text}-${i}`} className="ub-row">
              <div style={{ display: "flex", alignItems: "center", gap: 14, minWidth: 0 }}>
                <span className="sb-dot" style={{ background: a.level === "error" ? "var(--sb-destructive)" : "var(--sb-warning)" }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 500 }}>{a.text}</div>
                  <div className="sb-sub">{a.customer}{a.detail ? ` · ${a.detail}` : ""}</div>
                </div>
              </div>
              {a.workspaceId ? <Link href="/admin/customer-bases" className="ub-details" style={{ marginTop: 0 }}>Open customer</Link> : null}
            </div>
          )) : (
            <div className="sb-sub" style={{ fontSize: 13, padding: "14px 0" }}>{view.generatedAtMs ? "No issues. Every engine is running." : "No checks have run yet."}</div>
          )}
        </div>
      </section>
    </div>
  );
}

/* ------------------------------ Customer data ------------------------------ */

type Engine0 = { id: string; type: string; name: string; goal: string; running: boolean; settingUp: boolean; startedMs: number; hidden: boolean };
type CustomerOrder = { key: string; title: string; goal: string; channel: "LinkedIn" | "Email"; running: boolean; settingUp: boolean; startedMs: number; followUpsOn: boolean };
// Agent types that are orders (a request the customer sees). Follow-up and reply engines belong to an order.
const ORDER_TYPES = ["icp", "prospecting", "ideal_customers", "outreach"];
// An order we created for the customer that hasn't started yet (e.g. waiting for their LinkedIn).
const SETUP_STATUSES = ["draft", "setup", "pending", "needs_setup", "awaiting_connection"];
const SENT_STATUSES = ["sent", "message_sent", "replied", "interested", "qualified", "in_conversation", "connected"];

function Steps({ found, reached, followUpsOn, channel }: { found: number; reached: number; followUpsOn: boolean; channel: "LinkedIn" | "Email" }) {
  const email = channel === "Email";
  const steps = [
    { label: email ? "Contacts prepared" : "Finding people", done: found > 0 },
    { label: email ? "Sending emails" : "Reaching out", done: reached > 0 },
    { label: "Following up", done: followUpsOn && reached > 0 },
  ];
  return (
    <div className="ub-progress">
      {steps.map((st) => <span key={st.label} data-done={st.done}><i />{st.label}</span>)}
    </div>
  );
}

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
type OrderProgress = { found: number; reached: number; followUps: number };
const emptyProgress = (): OrderProgress => ({ found: 0, reached: 0, followUps: 0 });
const text0 = (v: unknown) => typeof v === "string" ? v.trim() : "";
const object0 = (v: unknown): Record0 => v && typeof v === "object" && !Array.isArray(v) ? v as Record0 : {};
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

function CustomerHome() {
  const { organisationId, workspaceId } = useWorkspace();
  const [engines, setEngines] = useState<Engine0[] | null>(null);
  const [scopedLeads, setScopedLeads] = useState<ScopedLead[]>([]);
  const [emailItems, setEmailItems] = useState<EmailQueueItem[]>([]);
  const [metricsError, setMetricsError] = useState("");
  const [channel, setChannel] = useState<"linkedin" | "email">("linkedin");
  const [titles, setTitles] = useState<Opt[]>([]);
  const [industries, setIndustries] = useState<Opt[]>([]);
  const [places, setPlaces] = useState<Opt[]>([]);
  const [sizes, setSizes] = useState<Opt[]>([]);

  // LinkedIn's own lists (Unipile search parameters), so nobody types random targeting.
  const linkedinSearch = useMemo(() => {
    const call = httpsCallable<{ organisationId: string; workspaceId: string; type: string; keywords: string }, { items: { id: string; title: string }[] }>(functions, "linkedinSearchParameters");
    return (type: "JOB_TITLE" | "INDUSTRY" | "LOCATION") => async (q: string): Promise<Opt[]> => {
      if (q.length < 2 || !organisationId || !workspaceId) return [];
      const res = await call({ organisationId, workspaceId, type, keywords: q });
      return (res.data.items || []).map((x) => ({
        id: `${type}:${x.id}`, label: x.title, ...(type === "LOCATION" ? { flag: flagFor(x.title) } : {}),
      }));
    };
  }, [organisationId, workspaceId]);
  const searchTitles = useMemo(() => linkedinSearch("JOB_TITLE"), [linkedinSearch]);
  // LinkedIn's industry catalogue via Unipile (searchLinkedInIndustries): full list on open, filtered while typing.
  const searchIndustries = useMemo(() => {
    // 1) linkedinSearchParameters (type INDUSTRY; browses without typing, falls back to any healthy LinkedIn account)
    // 2) searchLinkedInIndustries (older Unipile industry function) if the first one fails.
    const primary = httpsCallable<{ organisationId: string; workspaceId: string; type: string; keywords: string }, { items: { id: string; title: string }[] }>(functions, "linkedinSearchParameters");
    const backup = httpsCallable<{ kind: "industry"; query: string; organisationId: string; workspaceId: string }, { items: { id: string; name: string }[] }>(functions, "searchLinkedInIndustries");
    return async (q: string): Promise<Opt[]> => {
      if (!organisationId || !workspaceId) return [];
      try {
        const res = await primary({ organisationId, workspaceId, type: "INDUSTRY", keywords: q });
        const list = (res.data.items || []).map((x) => ({ id: `INDUSTRY:${x.id}`, label: x.title }));
        if (list.length || q) return list;
      } catch (error) {
        console.warn("linkedinSearchParameters (INDUSTRY) failed, trying searchLinkedInIndustries", error);
      }
      const res = await backup({ kind: "industry", query: q, organisationId, workspaceId });
      return (res.data.items || []).map((x) => ({ id: `INDUSTRY:${x.id}`, label: x.name }));
    };
  }, [organisationId, workspaceId]);
  const searchPlaces = useMemo(() => linkedinSearch("LOCATION"), [linkedinSearch]);
  const popularPlaces = useMemo<Opt[]>(() => POPULAR_PLACES.map((c) => ({ id: `country:${c}`, label: countryName(c), flag: c.toLowerCase() })), []);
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

  const { counts, progressByAgent, times } = useMemo(() => {
    const progress = new Map<string, OrderProgress>();
    const unique = new Map<string, LeadTime>();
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
        if (follow) p.followUps++;
        progress.set(owner, p);
      }
      unique.set(row.id, { invite, accept, first, follow, reply });
    }
    const linked = [...unique.values()];
    const linkedFound = [...scopedLeads].filter(r => !isImported(r.data) && !isRemoved(r.data)).length;
    const requests = linked.filter(r => r.invite > 0).length;
    const accepted = linked.filter(r => r.accept > 0).length;
    const email = emailItems.map(item => ({ item, history: emailHistory(item) }));
    const emailSent = email.reduce((n, r) => n + r.history.first.length + r.history.follow.length, 0);
    const emailReplies = email.filter(r => r.history.reply > 0).length;
    for (const { item, history } of email) {
      const p = progress.get(item.agentId) || emptyProgress();
      p.found++;
      if (history.first.length || history.follow.length) p.reached++;
      if (history.follow.length) p.followUps++;
      progress.set(item.agentId, p);
    }
    const emailTimes: LeadTime[] = email.map(({ history }) => ({
      invite: 0, accept: 0, first: history.first[0] || 0, follow: history.follow[0] || 0, reply: history.reply,
    }));
    return {
      counts: {
        found: linkedFound, requests, accepted, reached: linked.filter(r => r.invite || r.first).length + emailSent,
        emailSent, replies: linked.filter(r => r.reply > 0).length + emailReplies,
      },
      progressByAgent: progress,
      times: [...linked, ...emailTimes],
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

  // One row per order, each with its own name. Follow-up engines aren't orders;
  // they switch on "Following up" for the orders of their channel.
  const orders = useMemo<CustomerOrder[]>(() => {
    const list = (engines || []).filter((e) => !e.hidden);
    const followUpsRunning = new Set(
      list.filter((e) => e.type.startsWith("followups") && e.running).map((e) => e.type.split("|")[1]),
    );
    return list
      .filter((e) => ORDER_TYPES.includes(e.type.split("|")[0]))
      .map((e) => {
        const ch = e.type.split("|")[1] as "LinkedIn" | "Email";
        return {
          key: e.id, title: e.name || `${ch} outreach`, goal: e.goal, channel: ch,
          running: e.running, settingUp: e.settingUp, startedMs: e.startedMs,
          followUpsOn: followUpsRunning.has(ch),
        };
      })
      .sort((a, b) =>
        Number(b.running) - Number(a.running) ||
        Number(b.settingUp) - Number(a.settingUp) ||
        b.startedMs - a.startedMs);
  }, [engines]);

  // Shown in the right panel: running orders, and orders we're still setting up.
  const active = orders.filter((o) => o.running || o.settingUp);
  const anyRunning = orders.some((o) => o.running);
  const date = (ms: number) => (ms && Number.isFinite(ms) ? new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "");
  // Orders reads ?pick= (the exact LinkedIn items) and pre-fills the request.
  const requestHref = (ch: string) => {
    const q = new URLSearchParams({ new: ch });
    const strip = (l: Opt[]) => l.map(({ id, label, flag }) => (flag ? { id, label, flag } : { id, label }));
    if (titles.length || industries.length || places.length || sizes.length) {
      q.set("pick", JSON.stringify({ titles: strip(titles), industries: strip(industries), places: strip(places), sizes: strip(sizes) }));
    }
    return `/orders?${q.toString()}`;
  };
  const canSeePrice = (titles.length + industries.length) > 0 && places.length > 0;

  return (
    <div className="ub">
      {/* Request a ride → Request outreach */}
      <section className="ub-hero">
        <div>
          <h1>Request outreach</h1>
<ChannelSelect value={channel} onChange={setChannel} />
          <div className="ub-fields">
            <PickField icon={<Search size={15} />} placeholder="Who should we reach? e.g. CEO, Head of Sales"
              values={titles} onChange={setTitles} search={searchTitles} suggestions={POPULAR_TITLES} suggestionsLabel="Popular job titles" />
            <PickField icon={<MapPin size={15} />} placeholder="Where? Countries or cities"
              values={places} onChange={setPlaces} search={searchPlaces} suggestions={popularPlaces} suggestionsLabel="Popular countries" />
            <div className="ub-pickRow">
              <PickField icon={<Factory size={15} />} placeholder="Industry (optional)"
                values={industries} onChange={setIndustries} search={searchIndustries} browse maxChips={1} />
              <PickField icon={<Building2 size={15} />} placeholder="Company size (optional)"
                values={sizes} onChange={setSizes} suggestions={COMPANY_SIZES} max={8} maxChips={1} />
            </div>
          </div>
          <Link href={requestHref(channel)} className="ub-cta" aria-disabled={!canSeePrice}
            onClick={(e: { preventDefault: () => void }) => { if (!canSeePrice) e.preventDefault(); }}>See price</Link>
          {!canSeePrice ? <p className="ub-hint">Pick who to reach and where. Everything comes from LinkedIn&apos;s own lists.</p> : null}
        </div>

        {/* Right side: what's running now */}
        <div className="ub-panel">
          <h3>{engines === null ? "Your orders" : anyRunning ? "Being fulfilled now" : active.length ? "Your order" : "No orders right now"}</h3>
          {engines === null ? <Loading label="Loading your orders…" /> : null}
          {active.map((o) => (
            <div key={o.key} className="ub-order">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 500 }}>{o.title}</div>
                  <div className="sb-sub">{o.channel} outreach{o.startedMs ? ` · ordered ${date(o.startedMs)}` : ""}{o.channel === "Email" ? ` · ${(progressByAgent.get(o.key) || emptyProgress()).found} contacts prepared · ${(progressByAgent.get(o.key) || emptyProgress()).reached} reached` : ""}</div>
                  {o.goal ? <div className="sb-sub" style={{ marginTop: 4 }}>{o.goal}</div> : null}
                </div>
                {o.running ? <span className="ub-chip">Being fulfilled</span> : <span className="ub-chip setup">Setting up</span>}
              </div>
              {o.running
                ? <Steps channel={o.channel} found={(progressByAgent.get(o.key) || emptyProgress()).found}
                    reached={(progressByAgent.get(o.key) || emptyProgress()).reached}
                    followUpsOn={(progressByAgent.get(o.key) || emptyProgress()).followUps > 0} />
                : <p className="sb-sub" style={{ fontSize: 13, margin: "10px 0 0" }}>{o.channel === "LinkedIn" ? "Connect your LinkedIn and we start. We'll let you know as soon as it's running." : "We're setting this up and will let you know when it starts."}</p>}
            </div>
          ))}
          {engines !== null && !active.length ? (
            <p className="sb-sub" style={{ fontSize: 13, marginTop: 10 }}>Tell us who you want to reach. We find the people, reach out and follow up.</p>
          ) : null}
          {metricsError ? <p className="sb-sub" role="alert">{metricsError}</p> : null}
          <div style={{ marginTop: "auto", paddingTop: 24, display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
            <div className="ub-stats">
              <span><b>{counts.found.toLocaleString()}</b>People found</span>
              <span><b>{counts.requests.toLocaleString()}</b>Requests sent</span>
              <span><b>{counts.accepted.toLocaleString()}</b>Accepted</span>
              <span><b>{counts.replies.toLocaleString()}</b>Replies</span>
            </div>
            <Link href="/conversations" className="ub-details">See replies</Link>
          </div>
        </div>
      </section>

      {/* Your results: Supabase metric cards */}
      <section className="ub-section">
        <div className="ub-head">
          <h2>Your results</h2>
          <span className="sb-sub">Last 14 days</span>
        </div>
        <div className="sc-grid">
          <SupaChart label="Connection requests" value={total(activity.invite)} values={activity.invite} from={activity.from} to={activity.to}
            flags={[{ label: "Today", value: last(activity.invite), color: "var(--sb-brand)" }, { label: "Total", value: counts.requests, color: "var(--sb-lighter)" }]} />
          <SupaChart label="Accepted" value={total(activity.accept)} values={activity.accept} from={activity.from} to={activity.to}
            flags={[{ label: "Today", value: last(activity.accept), color: "var(--sb-brand)" }, { label: "Rate", value: counts.requests ? Math.min(100, Math.round((counts.accepted / counts.requests) * 100)) : 0, color: "var(--sb-lighter)", suffix: "%" }]} />
          <SupaChart label="Messages" value={total(activity.messages)} values={activity.messages} from={activity.from} to={activity.to}
            flags={[{ label: "Today", value: last(activity.messages), color: "var(--sb-brand)" }]} />
          <SupaChart label="Replies" value={total(activity.reply)} values={activity.reply} from={activity.from} to={activity.to}
            flags={[{ label: "Today", value: last(activity.reply), color: "var(--sb-brand)" }, { label: "Total", value: counts.replies, color: "var(--sb-lighter)" }]} />
        </div>
      </section>

      {/* Explore what you can do */}
      <section className="ub-section">
        <h2>Explore what you can do with Bantico</h2>
        <div className="ub-cards">
          {[
            { title: "LinkedIn outreach", text: "We find people who match your audience, reach out and follow up.", href: requestHref("linkedin"), icon: <Briefcase size={16} strokeWidth={1.5} /> },
            { title: "Email outreach", text: "We find the right contacts, send the emails and handle follow-ups.", href: requestHref("email"), icon: <Mail size={16} strokeWidth={1.5} /> },
            { title: "Replies", text: "Every reply in one place. We answer the easy ones and hand you the warm leads.", href: "/conversations", icon: <MessageSquare size={16} strokeWidth={1.5} /> },
          ].map((c) => (
            <div key={c.title} className="ub-card">
              <div className="ub-ico">{c.icon}</div>
              <h4>{c.title}</h4>
              <p>{c.text}</p>
              <Link href={c.href} className="ub-details" style={{ marginTop: 20 }}>Details</Link>
            </div>
          ))}
        </div>
      </section>

      {/* Plan for later → Your orders + how it works */}
      <section className="ub-section">
        <h2>Your orders</h2>
        <div className="ub-plan">
          <div className="ub-list">
            {orders.length ? orders.map((o) => (
              <div key={o.key} className="ub-row">
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 500 }}>{o.title}</div>
                  <div className="sb-sub">{o.channel} outreach{o.startedMs ? ` · ${date(o.startedMs)}` : ""} · {o.running ? "Being fulfilled" : o.settingUp ? "Setting up" : "Completed"}</div>
                </div>
                {o.running
                  ? <span className="ub-chip">Being fulfilled</span>
                  : o.settingUp
                    ? <span className="ub-chip setup">Setting up</span>
                    : <Link href={requestHref(o.channel.toLowerCase())} className="ub-details" style={{ marginTop: 0 }}>Request again</Link>}
              </div>
            )) : (
              <div className="sb-sub" style={{ fontSize: 13, padding: "14px 0" }}>{engines === null ? "Loading…" : "No orders yet. Request outreach above."}</div>
            )}
          </div>
          <div className="ub-benefits">
            <h4>How it works</h4>
            <div className="ub-benefit"><CalendarCheck size={16} />You approve the audience and price before we start.</div>
            <div className="ub-benefit"><Briefcase size={16} />We find the people, reach out and follow up every day.</div>
            <div className="ub-benefit"><MessageSquare size={16} />Replies land in your inbox here. Warm leads go straight to you.</div>
          </div>
        </div>
      </section>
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
      {customerPortalMode ? <CustomerHome /> : <TeamHome />}
    </div>
  );
}