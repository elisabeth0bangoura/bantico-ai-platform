"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { httpsCallable } from "firebase/functions";

import { functions } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

const STYLES = `
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400..600&display=swap");
:root {
  --si-bg: #ffffff;
  --si-surface: #ffffff;
  --si-surface-2: #f7f7f7;
  --si-surface-3: #f2f2f2;
  --si-text: #171717;
  --si-text-light: #5f5f5f;
  --si-text-lighter: #8a8a8a;
  --si-border: rgba(0, 0, 0, 0.095);
  --si-border-strong: rgba(0, 0, 0, 0.16);
  --si-green: #24b47e;
  --si-green-soft: #effaf5;
  --si-orange: #f59d0b;
}

* { box-sizing: border-box; }

.si-app {
  width: 100%;
  min-height: 100%;
  overflow: visible;
  color: var(--si-text);
  background: var(--si-bg);
  font-family: Inter, "Inter Fallback", -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
  font-size: 13px;
  line-height: 1.4;
  letter-spacing: -0.005em;
}

.si-app button,
.si-app input { font: inherit; }
.si-app button { color: inherit; }
.si-app a { color: inherit; text-decoration: none; }

.si-topbar {
  height: 40px;
  border-bottom: 1px solid var(--si-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 0 12px 0 8px;
  white-space: nowrap;
  background: #fff;
  position: relative;
  z-index: 10;
}

.si-top-left,
.si-top-right { display: flex; align-items: center; gap: 8px; min-width: 0; }
.si-top-left { color: #313131; flex: 1; overflow: hidden; }
.si-top-right { gap: 7px; }
.si-slash { color: #d2d2d2; margin: 0 2px; }
.si-project-name { font-weight: 500; }
.si-account { max-width: 230px; overflow: hidden; text-overflow: ellipsis; }
.si-cube, .si-branch { color: #9c9c9c; font-size: 15px; }

.si-brand-bolt { width: 18px; height: 18px; display: grid; place-items: center; position: relative; }
.si-brand-bolt:before,
.si-brand-bolt:after { content: ""; position: absolute; background: #3ecf8e; transform: skewX(-18deg); }
.si-brand-bolt:before { width: 8px; height: 12px; left: 4px; top: 2px; clip-path: polygon(45% 0, 100% 0, 58% 50%, 92% 50%, 20% 100%, 39% 57%, 8% 57%); }
.si-brand-bolt span { display:none; }

.si-free-badge,
.si-production {
  border: 1px solid var(--si-border-strong);
  border-radius: 999px;
  line-height: 16px;
  padding: 0 6px;
  font-size: 9px;
  letter-spacing: .06em;
}
.si-free-badge { color: #666; background: #fafafa; }
.si-production { color: #b46b00; background: #fff7e6; border-color: #f2be6e; }

.si-connect,
.si-docs,
.si-filter,
.si-search-top,
.si-view-switch,
.si-round {
  border: 1px solid var(--si-border-strong);
  background: #fff;
  border-radius: 6px;
  box-shadow: 0 1px 1px rgba(0,0,0,.02);
}

.si-connect { height: 27px; padding: 0 12px; display:flex; align-items:center; gap:7px; margin-left: 2px; }
.si-plug { font-size: 12px; color: #666; }
.si-feedback { color: #666; margin-right: 2px; }
.si-search-top { height: 28px; width: 150px; padding: 0 8px; display:flex; align-items:center; gap:7px; color:#777; }
.si-search-top span { flex:1; text-align:left; }
.si-search-top kbd { color:#9a9a9a; font-size:10px; font-family:inherit; background:transparent; }
.si-round { width: 28px; height: 28px; border-radius: 50%; display:grid; place-items:center; color:#6f6f6f; }
.si-round.green-diamond { color: #27a873; }
.si-avatar { width: 28px; height: 28px; border-radius:50%; border:0; background:#111; color:#fff; display:grid; place-items:center; }

.si-shell-body {
  height: calc(100vh - 40px);
  display: grid;
  grid-template-columns: 36px 204px minmax(0, 1fr);
  overflow: hidden;
}

.si-rail {
  height: 100%;
  border-right: 1px solid var(--si-border);
  display:flex;
  flex-direction:column;
  justify-content:space-between;
  background:#fff;
  padding: 7px 4px 8px;
}
.si-rail-main { display:flex; flex-direction:column; align-items:center; gap:4px; }
.si-rail-button { width:28px; height:28px; border:0; background:transparent; border-radius:5px; display:grid; place-items:center; color:#6f6f6f; cursor:pointer; }
.si-rail-button:hover, .si-rail-button.is-active { background:#f2f2f2; color:#303030; }
.si-rail-button.green-ring { background:#f0fff8; border:1px solid #69d7ab; color:#1e5a45; box-shadow:0 0 0 1px #dff7ed inset; }
.si-rail-separator { width:23px; height:1px; background:#ececec; margin:4px 0; }
.si-rail-bottom { align-self:center; }

.si-subsidebar {
  position:sticky;
  top:0;
  align-self:start;
  height:100vh;
  min-height:100vh;
  min-width:0;
  border-right:1px solid var(--si-border);
  background:#fff;
  overflow:hidden;
  display:flex;
  flex-direction:column;
  padding-top:52px;
}
.si-subsidebar-title {
  height: 48px;
  min-height: 48px;
  flex-shrink: 0;
  display:flex !important;
  align-items:center;
  padding: 0 16px;
  border-bottom:1px solid var(--si-border);
  font-size:13px;
  font-weight:500;
  color:var(--si-text);
  background:#fff;
}
.si-subnav { padding:12px 12px; display:flex; flex-direction:column; gap:2px; }
.si-subnav-item { min-height:28px; display:flex; align-items:center; gap:8px; border-radius:4px; padding:0 8px; color:#565656; cursor:pointer; }
.si-subnav-item.is-selected { background:#F7F7F7; color:#202020; }
.si-subnav-item > span:nth-child(2) { flex:1; }
.si-subnav-label { padding: 12px 8px 5px; color:#8b8b8b; font-size:10px; font-family:"SFMono-Regular",Consolas,"Liberation Mono",Menlo,monospace; letter-spacing:.08em; }
.si-mini-mark { width:18px; height:18px; border:1px solid var(--si-border); background:#fff; border-radius:4px; display:grid; place-items:center; color:#333; }

.si-page-shell {
  width: 100%;
  min-height: 100%;
  display: grid;
  grid-template-columns: 256px minmax(0, 1fr);
  background: #fff;
}

.si-main { height:100%; min-width:0; overflow-y:auto; overflow-x:hidden; background:#fff; }
.si-main-inner { max-width:1600px; width:100%; margin:0 auto; padding:0 40px 52px; }
.si-page-header { padding-top:120px; display:flex; align-items:flex-start; justify-content:space-between; gap:20px; }
.si-page-header h1 { margin:0; font-family:Manrope,Inter,sans-serif; font-size:22px; line-height:1.18; font-weight:500; letter-spacing:-.025em; }
.si-page-header p { margin:4px 0 0; color:var(--si-text-light); font-size:13px; }
.si-docs { height:27px; padding:0 10px; display:flex; align-items:center; gap:7px; margin-top:5px; font-size:12px; }

.si-featured-section { padding-top:24px; }
.si-featured-section h2 { margin:0 0 8px; font-size:13px; font-weight:450; }
.si-feature-grid { display:grid; grid-template-columns:2fr 1fr 1fr; gap:12px; align-items:stretch; }
.si-feature { min-height:248px; border:1px solid var(--si-border); border-radius:8px; background:#fff; overflow:hidden; box-shadow:0 1px 2px rgba(0,0,0,.05); position:relative; }
.si-feature:hover, .si-integration-card:hover { border-color:var(--si-border-strong); }
.si-feature-wide { display:grid; grid-template-columns: 46% 54%; }
.si-feature-copy { padding:16px; display:flex; flex-direction:column; min-width:0; z-index:2; }
.si-logo-box { width:36px; height:36px; border:1px solid var(--si-border); border-radius:6px; background:#fff; display:grid; place-items:center; overflow:hidden; }
.si-logo-box.small { width:36px; height:36px; }
.si-logo-box img { width:100%; height:100%; object-fit:contain; padding:7px; }
.si-logo-box img.si-bantico-logo { width:24px; height:24px; padding:0; object-fit:contain; display:block; }
.si-feature-title { margin-top:10px; font-size:13px; font-weight:500; line-height:1.25; }
.si-feature p, .si-integration-card p { margin:5px 0 0; font-size:12px; line-height:1.35; color:var(--si-text-light); }
.si-feature-built { margin-top:10px; color:var(--si-text-lighter); font-size:11px; }
.si-card-spacer { flex:1; min-height:10px; }
.si-pill { display:inline-flex; align-items:center; justify-content:center; border:1px solid var(--si-border-strong); border-radius:999px; height:16px; padding:0 6px; font-size:9px; line-height:1; letter-spacing:.07em; font-weight:500; color:#666; white-space:nowrap; }
.si-pill.beta { color:#c87500; border-color:#e7a241; background:#fff8ed; }

.si-grafana-art { position:relative; overflow:hidden; background:linear-gradient(180deg,#fafafa,#fff); border-left:1px solid rgba(0,0,0,.03); }
.si-grafana-art:before { content:""; position:absolute; inset:0; background:linear-gradient(90deg,rgba(255,255,255,.8),rgba(255,255,255,.15) 30%,rgba(255,255,255,0)); z-index:2; pointer-events:none; }
.si-grafana-topline { position:absolute; top:38px; left:15px; right:10px; display:flex; gap:24px; opacity:.55; }
.si-grafana-topline span { width:36px; height:5px; border-radius:3px; background:#d7d7d7; box-shadow:0 9px 0 #ececec; }
.si-gauge-row { position:absolute; top:58px; left:20px; right:12px; display:flex; gap:9px; align-items:flex-end; }
.si-gauge { width:52px; height:32px; border:4px solid #ddd; border-bottom-color:transparent; border-radius:30px 30px 0 0; display:flex; align-items:flex-end; justify-content:center; font-size:8px; color:#777; padding-bottom:1px; }
.si-gauge.g0 { border-color:#e6d9c3 #e6d9c3 transparent; }
.si-gauge.g1 { border-color:#bee5c8 #bee5c8 transparent; }
.si-gauge.g2 { border-color:#73c581 #73c581 transparent; }
.si-gauge.g3 { border-color:#f39f29 #68bf79 transparent; }
.si-gauge.g4 { border-color:#62c786 #62c786 transparent; }
.si-chart-row { position:absolute; left:28px; right:15px; bottom:16px; display:grid; grid-template-columns:1fr 1fr; gap:10px; }
.si-chart { height:50px; border:1px solid #e5e5e5; background-color:#fafafa; background-size:100% 10px; position:relative; overflow:hidden; }
.si-chart:before { content:""; position:absolute; left:4px; right:4px; bottom:0; height:60%; clip-path:polygon(0 90%, 18% 70%, 36% 72%, 54% 48%, 72% 60%, 100% 22%, 100% 100%, 0 100%); opacity:.45; }
.si-chart.green:before { background:#76c88d; }
.si-chart.red:before { background:#ef7e72; }

.si-feature-small { display:flex; flex-direction:column; }
.si-cover-art { height:112px; border-bottom:1px solid var(--si-border); position:relative; overflow:hidden; background:#fafafa; }
.si-cover-art.cron { background:linear-gradient(165deg,#f8f8f8,#f3f3f3); }
.si-cover-art.cron:before { content:""; position:absolute; width:220px; height:100px; background:white; border:1px solid #e4e4e4; transform:rotate(-9deg); right:-30px; top:-17px; box-shadow:0 2px 10px rgba(0,0,0,.04); }
.si-cover-art .bubble { position:absolute; z-index:2; border:1px solid #dedede; background:#fff; border-radius:11px; padding:2px 8px; font-size:7px; color:#707070; transform:rotate(-9deg); }
.si-cover-art .b1 { left:35px; top:30px; }.si-cover-art .b2 { left:120px; top:38px; background:#1f6d49; color:white; border-color:#1f6d49; }.si-cover-art .b3 { left:70px; top:50px; }.si-cover-art .b4 { left:150px; top:61px; }
.si-cover-art.queues { background:linear-gradient(160deg,#f7f7f7,#efefef); }
.si-cover-art.queues:before { content:""; position:absolute; width:260px; height:130px; background:white; border:1px solid #e2e2e2; transform:rotate(8deg); left:20px; top:-18px; box-shadow:0 2px 12px rgba(0,0,0,.04); }
.si-log-lines { position:absolute; z-index:2; left:62px; top:18px; transform:rotate(8deg); display:flex; flex-direction:column; gap:5px; }
.si-log-lines span { display:flex; align-items:center; gap:6px; font-size:7px; color:#6c6c6c; font-family:monospace; }
.si-log-lines i { width:6px; height:6px; background:#38c884; border-radius:50%; box-shadow:0 0 0 2px #dff6eb; }
.si-feature-bottom { padding:16px; display:flex; flex-direction:column; min-height:136px; }
.si-feature-bottom .si-feature-title { margin-top:10px; }
.si-feature-footer { display:flex; align-items:center; justify-content:space-between; color:var(--si-text-lighter); font-size:11px; gap:6px; }

/* Visitors.now-style segmented switch for the two automation categories */
.si-category-feature {
  grid-column: 2 / 4;
  min-height:248px;
  padding:16px;
  display:flex;
  flex-direction:column;
}
.si-category-switch-row {
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
  min-height:42px;
}
.si-category-current {
  display:flex;
  align-items:center;
  gap:9px;
  color:#5f5f5f;
  font-size:13px;
  font-weight:450;
  white-space:nowrap;
}
.si-category-current-dot {
  width:8px;
  height:8px;
  border-radius:50%;
  background:#31c766;
  flex:0 0 auto;
}
.si-category-switch {
  width:88px;
  height:42px;
  flex:0 0 88px;
  display:flex;
  align-items:center;
  padding:0;
  border:0;
  border-radius:999px;
  background:#f6f6f6;
  overflow:visible;
}
.si-category-switch button {
  appearance:none;
  width:44px;
  height:42px;
  flex:0 0 44px;
  display:grid;
  place-items:center;
  padding:0;
  border:0;
  border-radius:999px;
  background:transparent;
  color:#929292;
  cursor:pointer;
  transition:background .15s ease,color .15s ease,border-color .15s ease,box-shadow .15s ease;
}
.si-category-switch button:hover { color:#222; }
.si-category-switch button.is-active {
  background:#fff;
  color:#171717;
  border:1px solid #dddddd;
  box-shadow:0 1px 2px rgba(0,0,0,.08);
}
.si-category-content {
  flex:1;
  display:grid;
  grid-template-columns:minmax(0,1fr) minmax(220px,.9fr);
  gap:20px;
  align-items:stretch;
  padding-top:16px;
}
.si-category-copy { display:flex; flex-direction:column; min-width:0; }
.si-category-copy .si-feature-title { margin-top:10px; font-size:15px; }
.si-category-copy p { max-width:460px; margin:6px 0 0; font-size:12px; line-height:1.45; color:var(--si-text-light); }
.si-category-art {
  position:relative;
  min-height:150px;
  overflow:hidden;
  border:1px solid #e8e8e8;
  border-radius:10px;
  background:#fafafa;
}
.si-category-art.outreach:before,
.si-category-art.outreach:after {
  content:"";
  position:absolute;
  left:22px;
  right:22px;
  height:34px;
  border:1px solid #e8e8e8;
  border-radius:9px;
  background:#fff;
  box-shadow:0 1px 2px rgba(0,0,0,.03);
}
.si-category-art.outreach:before { top:28px; }
.si-category-art.outreach:after { top:76px; }
.si-category-art .flow-dot {
  position:absolute;
  width:8px;
  height:8px;
  border-radius:50%;
  background:#171717;
  left:36px;
  z-index:2;
}
.si-category-art .flow-dot.one { top:41px; }
.si-category-art .flow-dot.two { top:89px; background:#33c758; }
.si-category-art .flow-line {
  position:absolute;
  left:52px;
  height:6px;
  border-radius:999px;
  background:#e8e8e8;
  z-index:2;
}
.si-category-art .flow-line.a { top:42px; width:46%; }
.si-category-art .flow-line.b { top:90px; width:60%; }
.si-category-art.content:before {
  content:"";
  position:absolute;
  left:22px;
  right:22px;
  top:24px;
  bottom:24px;
  border:1px solid #e8e8e8;
  border-radius:10px;
  background:#fff;
}
.si-category-art .content-bar {
  position:absolute;
  z-index:2;
  left:40px;
  right:40px;
  height:7px;
  border-radius:999px;
  background:#e8e8e8;
}
.si-category-art .content-bar.c1 { top:47px; width:44%; }
.si-category-art .content-bar.c2 { top:68px; width:66%; }
.si-category-art .content-bar.c3 { top:89px; width:54%; }
.si-category-art .content-chip {
  position:absolute;
  z-index:2;
  left:40px;
  bottom:38px;
  height:20px;
  padding:0 8px;
  display:flex;
  align-items:center;
  border-radius:9999px;
  background:#f3f3f3;
  color:#6f6f6f;
  font-size:9px;
}

.si-catalog { padding-top:24px; }
.si-toolbar { display:flex; align-items:center; gap:8px; }
.si-search-wrap { width:216px; height:30px; border:1px solid var(--si-border-strong); border-radius:6px; display:flex; align-items:center; gap:7px; padding:0 9px; color:#777; background:#fff; }
.si-search-wrap input { border:0; outline:0; min-width:0; width:100%; background:transparent; color:#333; font-size:12px; }
.si-search-wrap input::placeholder { color:#8c8c8c; }
.si-filter { height:30px; padding:0 10px; display:flex; align-items:center; gap:10px; font-size:12px; }
.si-view-switch {
  margin-left:auto;
  width:max-content;
  height:32px;
  display:inline-flex;
  align-items:stretch;
  justify-content:center;
  gap:2px;
  padding:1px;
  overflow:visible;
  border:0;
  border-radius:999px;
  background:#00000008;
  box-shadow:none;
}
.si-view-switch button {
  width:32px;
  height:30px;
  flex:0 0 32px;
  padding:0;
  border:0;
  border-radius:999px;
  background:transparent;
  color:#999;
  display:grid;
  place-items:center;
  cursor:pointer;
  box-shadow:none;
  transition:color .15s, background .15s;
}
.si-view-switch button + button { border-left:0; }
.si-view-switch button.is-active {
  background:#fff;
  color:#181925;
  border:0;
  box-shadow:0px 1px 1px rgba(0,0,0,.08), 0px 0px 0px 1px rgba(0,0,0,.04);
}
.si-view-switch button:hover { color:#181925; }

.si-card-grid { margin-top:24px; display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }
.si-integration-card { min-height:150px; padding:16px; border:1px solid var(--si-border); border-radius:8px; background:#fff; box-shadow:0 1px 2px rgba(0,0,0,.05); display:flex; flex-direction:column; }
.si-card-topline { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; }
.si-installed { color:#169b61; background:#effaf5; border:1px solid #5fc99b; border-radius:999px; padding:1px 6px; font-size:9px; line-height:14px; letter-spacing:.06em; }
.si-status {
  display:inline-flex;
  align-items:center;
  justify-content:center;
  width:auto;
  min-width:0;
  flex:0 0 auto;
  height:16px;
  box-sizing:border-box;
  border:1px solid;
  border-radius:999px;
  padding:0 6px;
  font-size:9px;
  line-height:14px;
  letter-spacing:.06em;
  font-weight:500;
  white-space:nowrap;
}
.si-status.si-status--connected { color:#169b61; background:#effaf5; border-color:#5fc99b; }
.si-status.si-status--disconnected { color:#c43a3a; background:#fff1f1; border-color:#e98b8b; }
.si-card-title { margin-top:10px; font-size:13px; font-weight:500; }
.si-card-footer { display:flex; align-items:center; justify-content:space-between; gap:10px; margin-top:10px; color:var(--si-text-lighter); font-size:11px; }
.si-footer-pills { display:flex; align-items:center; gap:4px; }
.si-list-table {
  margin-top:24px;
  width:100%;
  border:1px solid var(--si-border);
  border-radius:8px;
  background:#fff;
  overflow:hidden;
  box-shadow:0 1px 2px rgba(0,0,0,.05);
}
.si-list-head,
.si-list-row {
  display:grid;
  grid-template-columns:minmax(0,1.9fr) 110px 125px 120px 122px;
  align-items:center;
}
.si-list-head {
  min-height:38px;
  border-bottom:1px solid var(--si-border);
  color:#777;
  font-family:"SFMono-Regular",Consolas,"Liberation Mono",Menlo,monospace;
  font-size:9px;
  letter-spacing:.12em;
  text-transform:uppercase;
}
.si-list-head > div { padding:0 12px; }
.si-list-head > div:first-child { padding-left:58px; }
.si-list-row {
  min-height:54px;
  border-bottom:1px solid var(--si-border);
  background:#fff;
}
.si-list-row:last-child { border-bottom:0; }
.si-list-row:hover { background:#fcfcfc; }
.si-list-cell { min-width:0; padding:8px 12px; color:#666; font-size:11px; }
.si-list-integration { display:flex; align-items:center; gap:12px; min-width:0; padding:8px 14px; }
.si-list-logo {
  width:30px;
  height:30px;
  flex:0 0 30px;
  border:1px solid var(--si-border);
  border-radius:6px;
  background:#fff;
  display:grid;
  place-items:center;
  overflow:hidden;
}
.si-list-logo img { width:100%; height:100%; object-fit:contain; padding:6px; }
.si-list-copy { min-width:0; }
.si-list-name-row { display:flex; align-items:center; gap:6px; min-width:0; }
.si-list-name { color:#1f1f1f; font-size:12px; font-weight:500; white-space:nowrap; }
.si-list-description { margin-top:1px; color:#555; font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.si-list-status { display:flex; justify-content:flex-end; padding-right:14px; }

@media (max-width: 1180px) {
  .si-top-right .si-feedback,
  .si-top-right .si-round:nth-last-of-type(3),
  .si-account { display:none; }
  .si-main-inner { padding-left:24px; padding-right:24px; }
  .si-feature-grid { grid-template-columns:1fr 1fr; }
  .si-feature-wide { grid-column:1 / -1; }
  .si-category-feature { grid-column:1 / -1; }
  .si-card-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .si-list-head, .si-list-row { grid-template-columns:minmax(0,1.6fr) 90px 100px 95px 112px; }
}

@media (max-width: 850px) {
  .si-shell-body { grid-template-columns:36px minmax(0,1fr); }
  .si-page-shell { grid-template-columns: 1fr; }
  .si-subsidebar { display:none; }
  .si-top-left .si-slash:nth-of-type(n+2), .si-production, .si-connect { display:none; }
  .si-search-top { width:34px; }
  .si-search-top span, .si-search-top kbd { display:none; }
  .si-feature-grid, .si-card-grid { grid-template-columns:1fr; }
  .si-feature-wide { grid-template-columns:1fr; }
  .si-category-content { grid-template-columns:1fr; }
  .si-category-art { min-height:130px; }
  .si-list-head { display:none; }
  .si-list-row { grid-template-columns:minmax(0,1fr) auto; }
  .si-list-row .si-list-cell:nth-child(2),
  .si-list-row .si-list-cell:nth-child(3),
  .si-list-row .si-list-cell:nth-child(4) { display:none; }
  .si-list-status { padding-right:12px; }
  .si-grafana-art { min-height:135px; border-left:0; border-top:1px solid var(--si-border); }
  .si-toolbar { flex-wrap:wrap; }
  .si-view-switch { margin-left:0; }
}


/* Layout fix: the old 52px global header is gone */
.si-page-shell { min-height:100vh; }
.si-subsidebar { padding-top:0; height:100vh; min-height:100vh; background:#f9f9fc; border-right-color:#e7e7ef; }
.si-subsidebar-title { height:52px; min-height:52px; background:#f9f9fc; border-bottom-color:#e7e7ef; color:#1f1f28; font-size:14px; font-weight:550; }
.si-subnav-item { min-height:32px; border-radius:6px; color:#636370; font-size:14px; }
.si-subnav-item:hover { background:#f0f0f5; color:#1f1f28; }
.si-subnav-item.is-selected { background:#e7e7ef; color:#1f1f28; font-weight:550; }
.si-subnav-label { font-family:inherit; font-size:11px; letter-spacing:.02em; color:#8e8e9c; font-weight:475; }
.si-mini-mark { border-color:#e7e7ef; border-radius:5px; }
.si-main { min-height:100vh; }
.si-main-inner { padding:0 32px 52px; }
.si-page-header { padding-top:28px; }

/* Plain tokens */
.si-app { color:#1f1f28; letter-spacing:normal; font-size:14px; font-feature-settings:"kern" 1; }
.si-page-header h1 { font-family:inherit; font-size:24px; font-weight:475; letter-spacing:-.01em; color:#1f1f28; }
.si-page-header p { color:#636370; font-size:14px; }
.si-featured-section h2 { font-size:16px; font-weight:550; color:#1f1f28; margin-bottom:12px; }
.si-feature, .si-integration-card, .si-list-table {
  border:0;
  border-radius:10px;
  box-shadow:0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14;
}
.si-feature:hover, .si-integration-card:hover { box-shadow:0px 0px 0px 1px #20272c24, 0px 1px 2px 0px #20272c1f; }
.si-feature-title, .si-card-title { font-size:14px; font-weight:550; color:#1f1f28; }
.si-feature p, .si-integration-card p { font-size:13px; line-height:1.45; color:#636370; }
.si-feature-built, .si-feature-footer, .si-card-footer { color:#8e8e9c; font-size:12px; }
.si-logo-box, .si-list-logo { border-color:#e7e7ef; border-radius:8px; }
.si-docs, .si-filter, .si-search-wrap {
  border:0;
  border-radius:6px;
  box-shadow:0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14;
  color:#1f1f28;
  font-size:13px;
}
.si-search-wrap input { font-size:13px; color:#1f1f28; }
.si-pill { border-color:#e0e0e9; color:#636370; font-size:10px; letter-spacing:.04em; border-radius:6px; height:18px; }
.si-status { border-radius:6px; height:20px; padding:0 7px; font-size:11px; letter-spacing:0; text-transform:none; font-weight:475; border:0; }
.si-status.si-status--connected { color:#008046; background:#e2f9e8; }
.si-status.si-status--disconnected { color:#636370; background:#f0f0f5; }
.si-list-head { color:#8e8e9c; font-family:inherit; letter-spacing:.02em; font-size:11px; text-transform:none; border-bottom-color:#e7e7ef; }
.si-list-row { border-bottom-color:#e7e7ef; }
.si-list-row:hover { background:#f9f9fc; }
.si-list-name { font-size:14px; font-weight:550; color:#1f1f28; }
.si-list-description, .si-list-cell { color:#636370; font-size:13px; }
.si-category-switch { background:#f0f0f5; }
`;

type IconName =
  | "home"
  | "table"
  | "terminal"
  | "database"
  | "lock"
  | "folder"
  | "circle"
  | "cursor"
  | "bulb"
  | "broadcast"
  | "list"
  | "grid"
  | "settings"
  | "book"
  | "plus"
  | "search"
  | "chevron"
  | "clock"
  | "layers"
  | "code"
  | "vault"
  | "external";

function Icon({ name, size = 16, strokeWidth = 1.7 }: { name: IconName; size?: number; strokeWidth?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };

  switch (name) {
    case "home":
      return <svg {...common}><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z" /></svg>;
    case "table":
      return <svg {...common}><rect x="3" y="4" width="18" height="16" rx="1.8" /><path d="M3 9h18M8 4v16" /></svg>;
    case "terminal":
      return <svg {...common}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m7 9 3 3-3 3m6 0h4" /></svg>;
    case "database":
      return <svg {...common}><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" /></svg>;
    case "lock":
      return <svg {...common}><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>;
    case "folder":
      return <svg {...common}><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5Z" /></svg>;
    case "circle":
      return <svg {...common}><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2" /></svg>;
    case "cursor":
      return <svg {...common}><path d="M5 3 19 12l-6 1.5L10 20Z" /></svg>;
    case "bulb":
      return <svg {...common}><path d="M9 18h6M10 22h4M8.5 15.5A7 7 0 1 1 15.5 15.5c-.9.7-1.5 1.4-1.5 2.5h-4c0-1.1-.6-1.8-1.5-2.5Z" /></svg>;
    case "broadcast":
      return <svg {...common}><circle cx="12" cy="12" r="2" /><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.5 5.5a9 9 0 0 0 0 13M18.5 5.5a9 9 0 0 1 0 13" /></svg>;
    case "list":
      return <svg {...common}><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6h.01M4 12h.01M4 18h.01" /></svg>;
    case "grid":
      return <svg {...common}><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></svg>;
    case "settings":
      return <svg {...common}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.86l.06.06-2.88 2.88-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21H9.5v-.1A1.7 1.7 0 0 0 8.4 19.3a1.7 1.7 0 0 0-1.86.34l-.06.06-2.88-2.88.06-.06A1.7 1.7 0 0 0 4 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H2.2V9.5h.1A1.7 1.7 0 0 0 3.9 8.4a1.7 1.7 0 0 0-.34-1.86L3.5 6.48 6.38 3.6l.06.06A1.7 1.7 0 0 0 8.3 4a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V2.2h4.1v.1A1.7 1.7 0 0 0 14.9 3.9a1.7 1.7 0 0 0 1.86-.34l.06-.06 2.88 2.88-.06.06A1.7 1.7 0 0 0 19.3 8.3a1.7 1.7 0 0 0 .6 1 1.7 1.7 0 0 0 1.1.4h.1v4.1H21A1.7 1.7 0 0 0 19.4 15Z" /></svg>;
    case "book":
      return <svg {...common}><path d="M3 4h7a3 3 0 0 1 3 3v13a3 3 0 0 0-3-3H3Z" /><path d="M21 4h-7a3 3 0 0 0-3 3v13a3 3 0 0 1 3-3h7Z" /></svg>;
    case "plus":
      return <svg {...common}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 12h8M12 8v8" /></svg>;
    case "search":
      return <svg {...common}><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>;
    case "chevron":
      return <svg {...common}><path d="m8 10 4 4 4-4" /></svg>;
    case "clock":
      return <svg {...common}><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3 2" /></svg>;
    case "layers":
      return <svg {...common}><path d="m12 3 9 5-9 5-9-5Z" /><path d="m3 12 9 5 9-5M3 16l9 5 9-5" /></svg>;
    case "code":
      return <svg {...common}><path d="m8 9-3 3 3 3m8-6 3 3-3 3m-3-9-2 12" /></svg>;
    case "vault":
      return <svg {...common}><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="12" cy="12" r="2" /><path d="m7.8 7.8 2.8 2.8m2.8 2.8 2.8 2.8m0-8.4-2.8 2.8m-2.8 2.8-2.8 2.8" /></svg>;
    case "external":
      return <svg {...common}><path d="M14 5h5v5M10 14 19 5M19 14v5H5V5h5" /></svg>;
  }
}

type IntegrationItem = {
  id: "reddit" | "linkedin" | "x";
  name: string;
  description: string;
  kind?: "code" | "vault";
  installed?: boolean;
  beta?: boolean;
  logo?: string;
  connected?: boolean;
  category?: string;
  type?: string;
};

type ConnectionResponse = {
  connected?: boolean;
  accountId?: string | null;
  username?: string | null;
  name?: string | null;
  status?: string | null;
};

const wrappers: IntegrationItem[] = [
  {
    id: "linkedin",
    name: "LinkedIn",
    description: "Automate prospect discovery, personalized outreach, follow-ups, and conversations on LinkedIn.",
    logo: "https://cdn.brandfetch.io/domain/linkedin.com/fallback/lettermark/theme/dark/h/64/w/64/icon?c=1bfwsmEH20zzEfSNTed",
    category: "Social",
    type: "Channel",
  },
  {
    id: "reddit",
    name: "Reddit",
    description: "Find relevant conversations, publish posts and comments, send DMs, and reach people already showing intent.",
    logo: "https://cdn.brandfetch.io/domain/reddit.com/fallback/lettermark/theme/dark/h/64/w/64/icon?c=1bfwsmEH20zzEfSNTed",
    category: "Social",
    type: "Channel",
  },
  {
    id: "x",
    name: "X",
    description: "Find relevant prospects, monitor conversations, and run outreach to people showing intent on X.",
    logo: "https://cdn.brandfetch.io/domain/x.com/fallback/lettermark/theme/dark/h/64/w/64/icon?c=1bfwsmEH20zzEfSNTed",
    category: "Social",
    type: "Channel",
  },
];

function MiniMark({ children }: { children: React.ReactNode }) {
  return <div className="si-mini-mark">{children}</div>;
}

function AppRail() {
  const icons: IconName[] = ["home", "table", "terminal", "database", "lock", "folder", "circle", "cursor"];
  return (
    <aside className="si-rail">
      <div className="si-rail-main">
        {icons.map((icon, i) => (
          <button key={icon} className={`si-rail-button ${i === 7 ? "is-active" : ""}`} aria-label={icon}>
            <Icon name={icon} size={16} />
          </button>
        ))}
        <div className="si-rail-separator" />
        <button className="si-rail-button" aria-label="tips"><Icon name="bulb" size={16} /></button>
        <button className="si-rail-button" aria-label="broadcast"><Icon name="broadcast" size={16} /></button>
        <button className="si-rail-button" aria-label="list"><Icon name="list" size={16} /></button>
        <button className="si-rail-button is-active green-ring" aria-label="integrations"><Icon name="grid" size={16} /></button>
        <button className="si-rail-button" aria-label="settings"><Icon name="settings" size={16} /></button>
      </div>
      <button className="si-rail-button si-rail-bottom" aria-label="sidebar"><Icon name="book" size={14} /></button>
    </aside>
  );
}

function GlobalTopbar() {
  return (
    <header className="si-topbar">
      <div className="si-top-left">
        <div className="si-brand-bolt" aria-hidden="true"><span /></div>
        <span className="si-slash">/</span>
        <div className="si-project-name">Blop</div>
        <span className="si-free-badge">FREE</span>
        <Icon name="chevron" size={12} />
        <span className="si-slash">/</span>
        <div className="si-cube">◇</div>
        <div className="si-account">elisabeth97bangoura@gmail.com&apos;s Pro...</div>
        <Icon name="chevron" size={12} />
        <span className="si-slash">/</span>
        <div className="si-branch">⌁</div>
        <div>main</div>
        <span className="si-production">PRODUCTION</span>
        <Icon name="chevron" size={12} />
        <button className="si-connect"><span className="si-plug">⌁</span> Connect</button>
      </div>
      <div className="si-top-right">
        <span className="si-feedback">Feedback</span>
        <button className="si-search-top"><Icon name="search" size={14} /><span>Search...</span><kbd>⌘K</kbd></button>
        <button className="si-round">?</button>
        <button className="si-round">♢</button>
        <button className="si-round">⌁</button>
        <button className="si-round green-diamond">◇</button>
        <button className="si-avatar">◉</button>
      </div>
    </header>
  );
}

function IntegrationSidebar() {
  return (
    <aside className="si-subsidebar">
      <div className="si-subsidebar-title">Integrations</div>
      <nav className="si-subnav">
        <Link href="/admin/integrations" className="si-subnav-item is-selected"><Icon name="grid" size={13} /><span>Explore all</span></Link>
        <div className="si-subnav-label">CHANNELS · 3</div>
        <Link href="/admin/integrations/linkedin" prefetch className="si-subnav-item"><MiniMark><img src="https://cdn.brandfetch.io/domain/linkedin.com/fallback/lettermark/theme/dark/h/32/w/32/icon?c=1bfwsmEH20zzEfSNTed" alt="" style={{width:12,height:12,objectFit:"contain"}} /></MiniMark><span>LinkedIn</span></Link>
        <Link href="/admin/integrations/reddit" prefetch className="si-subnav-item"><MiniMark><img src="https://cdn.brandfetch.io/domain/reddit.com/fallback/lettermark/theme/dark/h/32/w/32/icon?c=1bfwsmEH20zzEfSNTed" alt="" style={{width:12,height:12,objectFit:"contain"}} /></MiniMark><span>Reddit</span></Link>
        <Link href="/admin/integrations/x" prefetch className="si-subnav-item"><MiniMark><img src="https://cdn.brandfetch.io/domain/x.com/fallback/lettermark/theme/dark/h/32/w/32/icon?c=1bfwsmEH20zzEfSNTed" alt="" style={{width:12,height:12,objectFit:"contain"}} /></MiniMark><span>X</span></Link>
        <div className="si-subnav-label">RESOURCES</div>
        <a className="si-subnav-item"><Icon name="book" size={13} /><span>Integration docs</span><Icon name="external" size={10} /></a>
        <a className="si-subnav-item"><Icon name="plus" size={13} /><span>Request a platform</span><Icon name="external" size={10} /></a>
      </nav>
    </aside>
  );
}

function FeatureCard({ type }: { type: "grafana" | "cron" | "queues" }) {
  if (type === "grafana") {
    return (
      <article className="si-feature si-feature-wide">
        <div className="si-feature-copy">
          <div className="si-logo-box" aria-label="Bantico">
            <img className="si-bantico-logo" src="/Bantico_Logo.png" alt="Bantico" />
          </div>
          <div className="si-feature-title">Marketing automation infrastructure</div>
          <p>One place to connect your acquisition channels, discover prospects, automate outreach, and keep every conversation moving.</p>
          <div className="si-feature-built">Built by Bantico</div>
          <div className="si-card-spacer" />
          <div><span className="si-pill">♡ PARTNER</span></div>
        </div>
        <div className="si-grafana-art" aria-hidden="true">
          <div className="si-grafana-topline"><span /> <span /> <span /> <span /></div>
          <div className="si-gauge-row">
            {["2.50%", "0.50%", "46%", "83.0%", "68.5%"].map((x, i) => <div key={x} className={`si-gauge g${i}`}><b>{x}</b></div>)}
          </div>
          <div className="si-chart-row"><div className="si-chart green" /><div className="si-chart red" /></div>
        </div>
      </article>
    );
  }

  const cron = type === "cron";
  return (
    <article className="si-feature si-feature-small">
      <div className={`si-cover-art ${cron ? "cron" : "queues"}`} aria-hidden="true">
        {cron ? (
          <><span className="bubble b1">Every 30 seconds</span><span className="bubble b2">Every 5 minutes</span><span className="bubble b3">Every night at midnight</span><span className="bubble b4">Every Monday at 2AM</span></>
        ) : (
          <div className="si-log-lines">{[1,2,3,4,5].map(n => <span key={n}><i /> <b>DEC 05 18:01:{40+n}, {n%2 ? "ARCHIVED" : "AVAILABLE"}</b></span>)}</div>
        )}
      </div>
      <div className="si-feature-bottom">
        <div className="si-logo-box">{cron ? <Icon name="clock" size={18} /> : <Icon name="layers" size={18} />}</div>
        <div className="si-feature-title">{cron ? "Automated outreach" : "Content automation"}</div>
        <p>{cron ? "Run recurring prospecting, DMs, follow-ups, and lead discovery" : "Automate posts, comments, and engagement across connected platforms"}</p>
        <div className="si-card-spacer" />
        <div className="si-feature-footer"><span className="si-pill">AUTOMATION</span><span>Built by&nbsp; Bantico</span></div>
      </div>
    </article>
  );
}

function AutomationCategorySwitch() {
  const [category, setCategory] = useState<"outreach" | "content">("outreach");
  const outreach = category === "outreach";

  return (
    <article className="si-feature si-category-feature">
      <div className="si-category-switch-row">
        <div className="si-category-current">
          <span className="si-category-current-dot" />
          <span>{outreach ? "Automated outreach" : "Content automation"}</span>
        </div>

        <div className="si-category-switch" aria-label="Automation category">
          <button
            type="button"
            className={outreach ? "is-active" : ""}
            onClick={() => setCategory("outreach")}
            aria-label="Automated outreach"
            title="Automated outreach"
          >
            <Icon name="clock" size={18} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            className={!outreach ? "is-active" : ""}
            onClick={() => setCategory("content")}
            aria-label="Content automation"
            title="Content automation"
          >
            <Icon name="layers" size={18} strokeWidth={1.8} />
          </button>
        </div>
      </div>

      <div className="si-category-content">
        <div className="si-category-copy">
          <div className="si-logo-box">
            <Icon name={outreach ? "clock" : "layers"} size={18} />
          </div>
          <div className="si-feature-title">
            {outreach ? "Automated outreach" : "Content automation"}
          </div>
          <p>
            {outreach
              ? "Run recurring prospecting, DMs, follow-ups, lead discovery, and outreach automatically across connected channels."
              : "Automate posts, comments, publishing, and engagement across the platforms connected to Bantico."}
          </p>
          <div className="si-card-spacer" />
          <div className="si-feature-footer">
            <span className="si-pill">AUTOMATION</span>
            <span>Built by&nbsp; Bantico</span>
          </div>
        </div>

        <div className={`si-category-art ${outreach ? "outreach" : "content"}`} aria-hidden="true">
          {outreach ? (
            <>
              <span className="flow-dot one" />
              <span className="flow-dot two" />
              <span className="flow-line a" />
              <span className="flow-line b" />
            </>
          ) : (
            <>
              <span className="content-bar c1" />
              <span className="content-bar c2" />
              <span className="content-bar c3" />
              <span className="content-chip">Scheduled</span>
            </>
          )}
        </div>
      </div>
    </article>
  );
}

function IntegrationCard({ item }: { item: IntegrationItem }) {
  return (
    <Link href={`/admin/integrations/${item.id}`} prefetch className="si-integration-card">
      <div className="si-card-topline">
        <div className="si-logo-box small">
          {item.logo ? <img src={item.logo} alt="" /> : <Icon name={item.kind ?? "code"} size={18} />}
        </div>
        <span className={`si-status ${item.connected ? "si-status--connected" : "si-status--disconnected"}`}>
          {item.connected ? "Connected" : "Not connected"}
        </span>
      </div>
      <div className="si-card-title">{item.name}</div>
      <p>{item.description}</p>
      <div className="si-card-spacer" />
      <div className="si-card-footer">
        <div className="si-footer-pills"><span className="si-pill">OFFICIAL</span>{item.beta && <span className="si-pill beta">BETA</span>}</div>
        <span>Built by Bantico</span>
      </div>
    </Link>
  );
}

function IntegrationList({ items }: { items: IntegrationItem[] }) {
  return (
    <div className="si-list-table">
      <div className="si-list-head">
        <div>Integration</div>
        <div>Category</div>
        <div>Type</div>
        <div>Built by</div>
        <div />
      </div>
      {items.map((item) => (
        <Link href={`/admin/integrations/${item.id}`} prefetch className="si-list-row" key={item.name}>
          <div className="si-list-integration">
            <div className="si-list-logo">
              {item.logo ? <img src={item.logo} alt="" /> : <Icon name={item.kind ?? "code"} size={16} />}
            </div>
            <div className="si-list-copy">
              <div className="si-list-name-row">
                <span className="si-list-name">{item.name}</span>
                <span className="si-pill">OFFICIAL</span>
              </div>
              <div className="si-list-description">{item.description}</div>
            </div>
          </div>
          <div className="si-list-cell">{item.category ?? "Social"}</div>
          <div className="si-list-cell">{item.type ?? "Channel"}</div>
          <div className="si-list-cell">Bantico</div>
          <div className="si-list-cell si-list-status">
            <span className={`si-status ${item.connected ? "si-status--connected" : "si-status--disconnected"}`}>
              {item.connected ? "Connected" : "Not connected"}
            </span>
          </div>
        </Link>
      ))}
    </div>
  );
}

export default function Page() {
  const {
    user,
    organisationId,
    workspaceId,
    loading: workspaceLoading,
  } = useWorkspace();

  const [query, setQuery] = useState("");
  const [listMode, setListMode] = useState(false);
  const [connectionState, setConnectionState] = useState<
    Record<IntegrationItem["id"], boolean>
  >({
    linkedin: false,
    reddit: false,
    x: false,
  });

  useEffect(() => {
    if (
      workspaceLoading ||
      !user ||
      !organisationId ||
      !workspaceId
    ) {
      return;
    }

    let cancelled = false;

    async function loadIntegrationConnections() {
      const getLinkedInConnection = httpsCallable<
        { organisationId: string; workspaceId: string },
        ConnectionResponse
      >(
        functions,
        "getLinkedInAccountConnection",
      );

      const getRedditConnection = httpsCallable<
        { organisationId: string; workspaceId: string },
        ConnectionResponse
      >(
        functions,
        "getMyZernioRedditConnection",
      );

      const getXConnection = httpsCallable<
        { organisationId: string; workspaceId: string },
        ConnectionResponse
      >(
        functions,
        "getMyZernioXConnection",
      );

      const [linkedinResult, redditResult, xResult] =
        await Promise.allSettled([
          getLinkedInConnection({
            organisationId,
            workspaceId,
          }),
          getRedditConnection({
            organisationId,
            workspaceId,
          }),
          getXConnection({
            organisationId,
            workspaceId,
          }),
        ]);

      if (cancelled) return;

      setConnectionState({
        linkedin:
          linkedinResult.status === "fulfilled" &&
          linkedinResult.value.data.connected === true,
        reddit:
          redditResult.status === "fulfilled" &&
          redditResult.value.data.connected === true,
        x:
          xResult.status === "fulfilled" &&
          xResult.value.data.connected === true,
      });
    }

    void loadIntegrationConnections();

    return () => {
      cancelled = true;
    };
  }, [
    user,
    organisationId,
    workspaceId,
    workspaceLoading,
  ]);

  const integrationItems = useMemo(
    () =>
      wrappers.map((item) => ({
        ...item,
        connected:
          connectionState[item.id],
      })),
    [connectionState],
  );

  const filtered = useMemo(
    () =>
      integrationItems.filter((x) =>
        `${x.name} ${x.description}`
          .toLowerCase()
          .includes(query.toLowerCase()),
      ),
    [integrationItems, query],
  );

  return (
    <div className="si-app">
      <style>{STYLES}</style>
      <div className="si-page-shell">
        <IntegrationSidebar />
        <main className="si-main">
          <div className="si-main-inner">
          <section className="si-page-header">
            <div>
              <h1>Automate your marketing</h1>
              <p>Connect the platforms Bantico uses to find leads, publish content, start conversations, and automate outreach.</p>
            </div>
            <button className="si-docs"><Icon name="book" size={14} /><span>Docs</span></button>
          </section>

          <section className="si-featured-section">
            <h2>Marketing automation</h2>
            <div className="si-feature-grid">
              <FeatureCard type="grafana" />
              <FeatureCard type="cron" />
              <FeatureCard type="queues" />
            </div>
          </section>

          <section className="si-catalog">
            <div className="si-toolbar">
              <div className="si-search-wrap"><Icon name="search" size={15} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search integrations..." /></div>
              {['Channel: All','Automation: All','Status: All'].map(label => <button className="si-filter" key={label}>{label}<Icon name="chevron" size={13} /></button>)}
              <div className="si-view-switch"><button className={!listMode ? "is-active" : ""} onClick={() => setListMode(false)}><Icon name="grid" size={16} strokeWidth={1.8} /></button><button className={listMode ? "is-active" : ""} onClick={() => setListMode(true)}><Icon name="list" size={16} strokeWidth={1.8} /></button></div>
            </div>
            {listMode ? (
              <IntegrationList items={filtered} />
            ) : (
              <div className="si-card-grid">
                {filtered.map(item => <IntegrationCard key={item.name} item={item} />)}
              </div>
            )}
          </section>
          </div>
        </main>
      </div>
    </div>
  );
}