"use client";



import React, { useEffect, useMemo, useRef, useState } from "react";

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



/* Uber-style (matches Dashboard / Leads / Inbox / Insights) */

.si-app { color:#000; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }

.si-subsidebar, .si-subsidebar-title { background:#fff; border-color:#eee; }

.si-subsidebar-title { height:60px; min-height:60px; font-size:16px; font-weight:700; color:#000; padding:0 20px; }

.si-subnav { padding:12px; gap:4px; }

.si-subnav-item { min-height:38px; border-radius:999px; padding:0 12px; color:#5e5e5e; font-weight:500; }

.si-subnav-item:hover { background:#f3f3f3; color:#000; }

.si-subnav-item.is-selected { background:#f3f3f3; color:#000; font-weight:600; }

.si-subnav-item.is-selected svg { color:#000; }

.si-subnav-label { color:#8a8a8a; font-size:12px; font-weight:600; letter-spacing:0; text-transform:none; padding:16px 12px 6px; }

.si-mini-mark { border-color:#eee; border-radius:6px; }



.si-main-inner { max-width:1200px; margin:0 auto; padding:40px 40px 120px; }

.si-page-header { padding-top:0; align-items:flex-end; }

.si-page-header h1 { font-size:34px; line-height:1.15; font-weight:700; letter-spacing:-.02em; color:#000; }

.si-page-header p { margin-top:8px; color:#5e5e5e; font-size:15px; max-width:620px; }

.si-docs { height:38px; padding:0 16px; border-radius:999px; background:#f3f3f3; box-shadow:none; border:0; color:#000; font-weight:600; font-size:14px; }

.si-docs:hover { background:#e8e8e8; }



.si-featured-section, .si-catalog { padding-top:40px; }

.si-featured-section h2 { font-size:22px; font-weight:700; color:#000; margin-bottom:16px; letter-spacing:-.01em; }



.si-feature, .si-integration-card, .si-list-table {

  border:1px solid #eee;

  border-radius:16px;

  box-shadow:none;

  background:#fff;

}

.si-feature:hover, .si-integration-card:hover { box-shadow:none; border-color:#ddd; }

.si-feature-grid, .si-card-grid { gap:20px; }

.si-feature-copy, .si-feature-bottom, .si-integration-card, .si-category-feature { padding:22px; }

.si-feature-title, .si-card-title { font-size:16px; font-weight:700; color:#000; margin-top:14px; }

.si-feature p, .si-integration-card p, .si-category-copy p { font-size:14px; line-height:1.5; color:#5e5e5e; }

.si-feature-built, .si-feature-footer, .si-card-footer { color:#8a8a8a; font-size:13px; }

.si-logo-box, .si-list-logo { border:0; background:#f3f3f3; border-radius:12px; width:44px; height:44px; }

.si-list-logo { width:36px; height:36px; flex-basis:36px; border-radius:10px; }

.si-logo-box img { padding:10px; }



.si-pill, .si-pill.beta { height:24px; padding:0 10px; border:0; border-radius:999px; background:#f3f3f3; color:#000; font-size:11px; font-weight:600; letter-spacing:.02em; }

.si-status { height:26px; padding:0 12px; border:0; border-radius:999px; font-size:12px; font-weight:600; }

.si-status.si-status--connected { background:#e9f8ef; color:#1f8a4c; }

.si-status.si-status--disconnected { background:#f3f3f3; color:#5e5e5e; }



.si-grafana-art, .si-cover-art, .si-category-art { background:#f6f6f6; border-color:#eee; }

.si-chart.green:before, .si-category-art .flow-dot.two, .si-category-current-dot { background:#6DCC93; }

.si-log-lines i { background:#6DCC93; box-shadow:0 0 0 2px #e9f8ef; }

.si-category-current { color:#000; font-weight:600; font-size:14px; }

.si-category-switch { background:#f3f3f3; }

.si-cover-art .b2 { background:#000; border-color:#000; color:#fff; }

.si-category-switch button.is-active { background:#fff; color:#000; border:0; box-shadow:0 1px 2px rgba(0,0,0,.08); }



.si-toolbar { gap:10px; flex-wrap:wrap; }

.si-search-wrap { width:260px; height:38px; border:0; box-shadow:none; border-radius:999px; background:#f3f3f3; padding:0 14px; color:#5e5e5e; }

.si-search-wrap input { font-size:14px; color:#000; }

.si-filter { height:38px; padding:0 14px; border:0; box-shadow:none; border-radius:999px; background:#f3f3f3; color:#000; font-weight:600; font-size:14px; cursor:pointer; }

.si-filter:hover { background:#e8e8e8; }

.si-view-switch { height:38px; padding:3px; background:#f3f3f3; }

.si-view-switch button { height:32px; width:36px; flex-basis:36px; color:#5e5e5e; }

.si-view-switch button.is-active { background:#fff; color:#000; box-shadow:0 1px 2px rgba(0,0,0,.08); }



.si-list-head { min-height:48px; color:#8a8a8a; font-size:13px; font-weight:600; border-bottom-color:#eee; letter-spacing:0; }

.si-list-row { min-height:68px; border-bottom-color:#eee; }

.si-list-row:hover { background:#fafafa; }

.si-list-name { font-size:15px; font-weight:700; color:#000; }

.si-list-description, .si-list-cell { color:#5e5e5e; font-size:14px; }





/* Filter dropdowns */

.si-dd { position:relative; }

.si-filter { user-select:none; }

.si-filter.is-open { background:#e8e8e8; }

.si-filter svg { transition:transform .15s ease; }

.si-filter[aria-expanded="true"] svg { transform:rotate(180deg); }

.si-dd-menu { position:absolute; top:calc(100% + 8px); left:0; z-index:30; min-width:220px; padding:8px; background:#fff; border:1px solid #eee; border-radius:12px; box-shadow:0 8px 28px rgba(0,0,0,.08); display:flex; flex-direction:column; gap:0; animation:siMenuIn .14s ease-out; }

.si-dd-label { padding:6px 8px 4px; color:#8a8a8a; font-size:14px; font-weight:500; }

.si-dd-item { height:36px; padding:6px 8px; border:0; border-radius:6px; background:transparent; display:flex; align-items:center; justify-content:space-between; gap:12px; font-size:15px; font-weight:500; color:#000; cursor:pointer; text-align:left; white-space:nowrap; }

.si-dd-item:hover { background:#f6f6f6; }

.si-dd-dot { width:8px; height:8px; border-radius:999px; background:#B5A5F2; flex:0 0 auto; }

@keyframes siMenuIn { from { opacity:0; transform:translateY(-6px) scale(.97); } to { opacity:1; transform:none; } }

.si-empty { margin-top:24px; padding:40px 24px; border:1px solid #eee; border-radius:16px; display:flex; flex-direction:column; align-items:center; gap:14px; color:#5e5e5e; font-size:14px; }



/* Bantico feature art (geometric) */

.bx-core, .bx-step { transform-box: fill-box; transform-origin: center; }

.bx-spin-slow, .bx-spin-rev { transform-box: view-box; transform-origin: 160px 150px; }

.bx-spin-slow { animation: bxSpin 60s linear infinite; }

.bx-spin-rev { animation: bxSpin 40s linear infinite reverse; }

.bx-core { animation: bxBreath 2.8s ease-in-out infinite; }

.bx-march { animation: bxDash 1.6s linear infinite; }

.bx-scan { transform-box: view-box; animation: bxScan 8s ease-in-out infinite; }

.bx-step { animation: bxStep 4s ease-in-out infinite; }

.bx-step.s2 { animation-delay: .8s; }

@keyframes bxSpin { to { transform: rotate(360deg); } }

@keyframes bxBreath { 0%,100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.5); opacity: .6; } }

@keyframes bxDash { to { stroke-dashoffset: -24; } }

@keyframes bxScan { 0%,100% { transform: translate(-40px, 0); } 50% { transform: translate(40px, 0); } }

@keyframes bxStep { 0%,20% { fill: #f6f6f6; } 30%,80% { fill: #1a1a1a; } 90%,100% { fill: #f6f6f6; } }

@media (prefers-reduced-motion: reduce) { .bx-spin-slow, .bx-spin-rev, .bx-core, .bx-march, .bx-scan, .bx-step { animation: none; } }

.bx-geo-wide { border-left:1px solid #eee; min-height:240px; }

.bx-geo-wide svg { position:absolute; inset:0; width:100%; height:100%; }

.bx-geo { padding:0 !important; }

.bx-geo svg { width:100%; height:100%; display:block; }

.bx-art { position:relative; overflow:hidden; background:#f6f6f6; }

.bx-dot { width:7px; height:7px; border-radius:50%; background:#6DCC93; display:inline-block; flex:0 0 auto; }

.bx-funnel { padding:22px 22px 22px 18px; display:flex; flex-direction:column; gap:18px; border-left:1px solid #eee; }

.bx-live { align-self:flex-start; display:inline-flex; align-items:center; gap:7px; height:28px; padding:0 12px; border-radius:999px; background:#fff; border:1px solid #eee; font-size:12px; font-weight:600; color:#000; }

.bx-funnel-rows { display:flex; flex-direction:column; gap:12px; background:#fff; border:1px solid #eee; border-radius:12px; padding:16px; }

.bx-funnel-row { display:grid; grid-template-columns:104px minmax(0,1fr) 32px; align-items:center; gap:10px; }

.bx-funnel-label { font-size:12px; color:#5e5e5e; white-space:nowrap; }

.bx-funnel-track { height:10px; border-radius:999px; background:#f1f1f1; overflow:hidden; }

.bx-funnel-fill { display:block; height:100%; border-radius:999px; background:#6DCC93; }

.bx-funnel-value { font-size:13px; font-weight:700; color:#000; text-align:right; }

.bx-cover { height:132px; border-bottom:1px solid #eee; padding:14px 16px; }

.bx-leads { display:flex; flex-direction:column; gap:6px; }

.bx-lead { display:flex; align-items:center; gap:8px; background:#fff; border:1px solid #eee; border-radius:10px; padding:5px 8px; }

.bx-avatar { width:22px; height:22px; border-radius:50%; background:#000; color:#fff; font-size:8px; font-weight:700; display:grid; place-items:center; flex:0 0 auto; }

.bx-lead-copy { display:flex; flex-direction:column; min-width:0; flex:1; line-height:1.15; }

.bx-lead-copy b { font-size:10px; color:#000; }

.bx-lead-copy small { font-size:9px; color:#8a8a8a; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }

.bx-tag { font-size:9px; font-weight:600; color:#1f8a4c; background:#e9f8ef; border-radius:999px; padding:2px 7px; white-space:nowrap; }

.bx-thread { display:flex; flex-direction:column; gap:6px; }

.bx-sys { align-self:center; font-size:9px; color:#8a8a8a; background:#fff; border:1px solid #eee; border-radius:999px; padding:2px 8px; }

.bx-msg { max-width:82%; font-size:10px; line-height:1.3; padding:6px 9px; border-radius:12px; }

.bx-msg.out { align-self:flex-end; background:#000; color:#fff; border-bottom-right-radius:4px; }

.bx-msg.in { align-self:flex-start; background:#fff; color:#000; border:1px solid #eee; border-bottom-left-radius:4px; }

.bx-replied { position:absolute; right:14px; bottom:12px; display:inline-flex; align-items:center; gap:5px; font-size:9px; font-weight:600; color:#1f8a4c; }

@media (max-width: 850px) { .bx-funnel { border-left:0; border-top:1px solid #eee; } }



@media (max-width: 850px) {

  .si-main-inner { padding:24px 16px 80px; }

  .si-page-header { flex-direction:column; align-items:flex-start; }

  .si-search-wrap { width:100%; }

}

/* Supabase-style compact cards and controls. Original animations and artwork remain unchanged. */
.si-feature-grid { gap: 12px; }
.si-feature { min-height:248px; border:1px solid #e6e6e6; border-radius:8px; box-shadow:0 1px 2px rgba(0,0,0,.035); }
.si-feature:hover { border-color:#cfcfcf; box-shadow:0 1px 2px rgba(0,0,0,.035); }
.si-feature-copy, .si-feature-bottom { padding:16px; }
.si-feature-bottom { min-height:136px; }
.si-feature-title { font-size:13px; font-weight:600; margin-top:10px; }
.si-feature p { font-size:12px; line-height:1.35; }
.si-feature-built, .si-feature-footer { font-size:11px; }
.si-feature .si-pill { border:1px solid #dedede; background:#fff; color:#666; height:17px; border-radius:999px; font-size:9px; padding:0 6px; }
.si-catalog { padding-top:24px; }
.si-toolbar { gap:8px; align-items:center; }
.si-search-wrap { width:215px; height:30px; padding:0 9px; background:#fff; border:1px solid #e1e1e1; box-shadow:none; border-radius:6px; color:#777; }
.si-search-wrap:focus-within { border-color:#b3b3b3; box-shadow:0 0 0 2px rgba(0,0,0,.04); }
.si-search-wrap input { font-size:12px; }
.si-filter { height:30px; padding:0 10px; gap:8px; background:#fff; border:1px solid #e1e1e1; box-shadow:none; border-radius:6px; color:#222; font-size:12px; font-weight:500; }
.si-filter:hover, .si-filter.is-open { background:#f9f9f9; }
.si-dd-menu { top:calc(100% + 5px); min-width:190px; padding:6px; border-radius:8px; border:1px solid #e5e5e5; box-shadow:0 8px 24px #00000013; }
.si-dd-label { padding:5px 7px; font-size:11px; }
.si-dd-item { min-height:30px; height:auto; font-size:12px; padding:7px 8px; }
.si-view-switch { margin-left:auto; width:auto; height:30px; padding:1px; gap:0; background:#fff; border:1px solid #e1e1e1; border-radius:6px; box-shadow:none; overflow:hidden; }
.si-view-switch button { width:29px; height:26px; flex:0 0 29px; border-radius:4px; color:#777; }
.si-view-switch button.is-active { background:#f1f1f1; color:#222; box-shadow:none; }
.si-view-switch button:hover { background:#f8f8f8; }
.si-view-switch button.is-active:hover { background:#f1f1f1; }
.si-card-grid { margin-top:18px; gap:12px; }
.si-integration-card { min-height:150px; padding:15px; border:1px solid #e6e6e6; border-radius:8px; box-shadow:0 1px 2px rgba(0,0,0,.03); }
.si-integration-card:hover { border-color:#cfcfcf; box-shadow:0 1px 2px rgba(0,0,0,.03); }
.si-card-topline { min-height:34px; }
.si-logo-box.small { width:34px; height:34px; border:1px solid #eee; border-radius:6px; background:#fff; }
.si-logo-box.small img { padding:6px; }
.si-card-title { margin-top:10px; font-size:12px; font-weight:600; }
.si-integration-card p { margin-top:4px; font-size:12px; line-height:1.38; color:#555; }
.si-card-footer { margin-top:auto; padding-top:12px; font-size:11px; }
.si-card-footer .si-pill { height:16px; padding:0 6px; border:1px solid #dedede; border-radius:999px; background:#fff; color:#666; font-size:9px; }
.si-status { height:17px; padding:0 7px; font-size:10px; font-weight:500; border-radius:999px; }
.si-status.si-status--connected { background:#effaf5; border:1px solid #70cfa1; color:#168454; }
.si-status.si-status--disconnected { background:#fafafa; border:1px solid #e3e3e3; color:#666; }
.si-list-table { margin-top:18px; border:1px solid #e6e6e6; border-radius:8px; box-shadow:0 1px 2px rgba(0,0,0,.03); }
.si-list-head { min-height:38px; }
.si-list-row { min-height:56px; }
@media (max-width:1180px) { .si-feature-grid { grid-template-columns:1fr 1fr; } .si-feature-wide { grid-column:1/-1; } .si-card-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media (max-width:850px) { .si-feature-grid, .si-card-grid { grid-template-columns:1fr; } .si-feature-wide { grid-template-columns:1fr; } .si-view-switch { margin-left:0; } .si-search-wrap { width:100%; } }


/* Full-width Supabase-inspired page alignment and card surfaces */
.si-main-inner {
  width: 100%;
  max-width: none;
  margin: 0;
  padding: 40px 36px 120px;
}
.si-feature,
.si-integration-card,
.si-list-table {
  background: #ffffff;
  border: 1px solid #e4e4e4;
  border-radius: 8px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.055);
}
.si-feature:hover,
.si-integration-card:hover {
  border-color: #cfcfcf;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.065);
}
.si-feature .si-logo-box,
.si-integration-card .si-logo-box.small,
.si-list-logo {
  background: #ffffff;
  border: 1px solid #e7e7e7;
  border-radius: 7px;
}
@media (max-width: 850px) {
  .si-main-inner { padding: 24px 16px 80px; }
}

/* Compact, full-bleed logo tiles; sidebar layout and animation styles remain intact. */
.si-integration-card .si-logo-box.small {
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  padding: 0;
  border: 1px solid #e7e7e7;
  border-radius: 7px;
  overflow: hidden;
  background: #fff;
}
.si-list-row .si-list-logo {
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  padding: 0;
  border: 1px solid #e7e7e7;
  border-radius: 7px;
  overflow: hidden;
  background: #fff;
}
.si-integration-card .si-logo-box.small img,
.si-list-row .si-list-logo img {
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  margin: 0;
  object-fit: cover;
  object-position: center;
  border-radius: inherit;
}
.si-mini-mark {
  overflow: hidden;
  flex: 0 0 18px;
}
.si-mini-mark img {
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  object-fit: cover;
}
.si-integration-card .si-logo-box.small img[src*="clay.com"],
.si-list-row .si-list-logo img[src*="clay.com"],
.si-mini-mark img[src*="clay.com"] {
  transform: scale(1.18);
}


/* Supabase reference: sidebar treatment and page-wide typography only.
   Animation, featured artwork, integration tiles, logos and handlers are unchanged. */
.si-app {
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
  font-size: 13px;
  line-height: 1.4;
  letter-spacing: 0;
  color: #171717;
}

/* Supabase-style integrations subnavigation. Does not affect Bantico's app rail. */
.si-subsidebar,
.si-subsidebar-title {
  background: #fff;
  border-color: #e7e7e7;
}
.si-subsidebar-title {
  height: 42px;
  min-height: 42px;
  padding: 0 20px;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  color: #222;
}
.si-subnav {
  padding: 14px 12px;
  gap: 2px;
  overflow-y: auto;
}
.si-subnav-item {
  min-height: 28px;
  padding: 4px 12px;
  gap: 8px;
  border-radius: 4px;
  font-size: 13px;
  line-height: 20px;
  font-weight: 400;
  color: #5f5f5f;
}
.si-subnav-item:hover {
  background: #f6f6f6;
  color: #222;
}
.si-subnav-item.is-selected,
.si-subnav-item.is-selected:hover {
  background: #f6f6f6;
  color: #222;
  font-weight: 500;
}
.si-subnav-label {
  padding: 16px 12px 5px;
  font-family: "Source Code Pro", "SFMono-Regular", Consolas, Menlo, monospace;
  font-size: 10px;
  font-weight: 450;
  line-height: 16px;
  letter-spacing: .07em;
  text-transform: uppercase;
  color: #888;
}
.si-mini-mark {
  width: 18px;
  height: 18px;
  flex: 0 0 18px;
  border: 1px solid #e7e7e7;
  border-radius: 3px;
  background: #fff;
}
.si-subnav-item > svg {
  flex: 0 0 auto;
}
.si-subnav-item > svg:last-child:not(:first-child) {
  margin-left: auto;
  color: #888;
}

/* Supabase page typography; retain full-width sizing and existing card UI. */
.si-page-header h1 {
  font-family: inherit;
  font-size: 22px;
  font-weight: 500;
  line-height: 1.25;
  letter-spacing: -.025em;
  color: #171717;
}
.si-page-header p {
  margin-top: 4px;
  max-width: 720px;
  color: #5f5f5f;
  font-size: 13px;
  font-weight: 400;
  line-height: 1.45;
}
.si-featured-section h2 {
  margin-bottom: 9px;
  color: #222;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  letter-spacing: 0;
}
.si-feature-title,
.si-card-title {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.3;
  letter-spacing: 0;
  color: #252525;
}
.si-feature p,
.si-integration-card p,
.si-category-copy p {
  font-size: 12px;
  font-weight: 400;
  line-height: 1.4;
  color: #5f5f5f;
}
.si-feature-built,
.si-feature-footer,
.si-card-footer {
  font-size: 11px;
  font-weight: 400;
  color: #888;
}
.si-docs,
.si-filter,
.si-search-wrap,
.si-search-wrap input {
  font-size: 12px;
  font-weight: 400;
}
.si-docs {
  height: 27px;
  padding: 0 10px;
  border: 1px solid #e6e6e6;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 1px 2px #00000008;
}
.si-search-wrap input { line-height: 1.4; }
.si-dd-label { font-size: 11px; }
.si-dd-item { font-size: 12px; }
.si-card-footer .si-pill,
.si-feature .si-pill { font-size: 9px; }
.si-list-name { font-size: 13px; font-weight: 500; }
.si-list-description,
.si-list-cell { font-size: 12px; font-weight: 400; }
.si-list-head { font-size: 10px; font-weight: 500; }
.si-empty { font-size: 12px; }


/* Logo polish: one consistent 34px tile, no nested badges, consistent optical scale. */
.si-integration-card .si-logo-box.small,
.si-list-row .si-list-logo {
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  border: 1px solid #e7e7e7;
  border-radius: 7px;
  background: #fff;
  padding: 0;
  overflow: hidden;
  box-shadow: none;
}
.si-integration-card .si-logo-box.small img,
.si-list-row .si-list-logo img {
  display: block;
  width: calc(100% - 4px);
  height: calc(100% - 4px);
  margin: 2px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  object-fit: contain;
  object-position: center;
  transform: none;
}
/* Monochrome ChatGPT mark gets its own optical padding. */
.si-integration-card [data-brand="chatgpt"] img,
.si-list-row [data-brand="chatgpt"] img { width: 24px; height: 24px; margin: 5px; }
/* Clay's artwork contains more native whitespace than other marks. */
.si-integration-card .si-logo-box.small[data-brand="clay"] img,
.si-list-row .si-list-logo[data-brand="clay"] img { transform: scale(1.12); }
/* Same logos, sized for the already-existing 18px sidebar tiles. */
.si-mini-mark { overflow: hidden; }
.si-mini-mark img {
  display: block;
  width: calc(100% - 2px);
  height: calc(100% - 2px);
  margin: 1px;
  padding: 0;
  border: 0;
  border-radius: 2px;
  object-fit: contain;
  object-position: center;
  transform: none;
}
.si-mini-mark[data-brand="chatgpt"] img { width: 14px; height: 14px; margin: 1px; }
.si-mini-mark[data-brand="clay"] img { transform: scale(1.12); }


/* Shared Supabase-style sidebar treatment from Integration detail. */
.si-app .si-subsidebar { padding-top: 0; background:#fff; border-right:1px solid #e7e7e7; }
.si-app .si-subsidebar-title { height:42px; min-height:42px; padding:0 20px; background:#fff; border-color:#e7e7e7; font-size:13px; line-height:20px; font-weight:500; color:#222; }
.si-app .si-subnav { padding:14px 12px; display:flex; flex-direction:column; gap:2px; overflow-y:auto; scrollbar-gutter:stable; }
.si-app .si-subnav-item { width:100%; min-height:28px; display:flex; align-items:center; gap:8px; padding:4px 12px; border:0; border-radius:4px; background:transparent; font-size:13px; line-height:20px; font-weight:400; color:#5f5f5f; text-align:left; cursor:pointer; flex-shrink:0; transition:none; }
.si-app .si-subnav-item:hover { background:#f6f6f6; color:#222; }
.si-app .si-subnav-item.is-selected, .si-app .si-subnav-item.is-selected:hover { background:#f6f6f6; color:#222; font-weight:500; }
.si-app .si-subnav-item:focus-visible { outline:2px solid #b5a5f2; outline-offset:0; }
.si-app .si-subnav-item > span:nth-child(2) { min-width:0; flex:1; }
.si-app .si-subnav-item > svg { flex:0 0 auto; }
.si-app .si-subnav-label { padding:16px 12px 5px; font-family:"Source Code Pro","SFMono-Regular",Consolas,Menlo,monospace; font-size:10px; font-weight:450; line-height:16px; letter-spacing:.07em; text-transform:uppercase; color:#888; }
.si-app .si-subnav-count { margin-left:auto; color:#919191; font-size:11px; font-weight:400; font-variant-numeric:tabular-nums; }
.si-app .si-subnav-item.is-selected .si-subnav-count { color:#616161; }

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

  | "external"
  | "brain";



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

    case "brain":
return <svg {...common}><path d="M12 18V5a3.3 3.3 0 0 0-6.3-1.1A4 4 0 0 0 3.8 11a4.5 4.5 0 0 0 3.7 7.9A3.5 3.5 0 0 0 12 18Zm0 0V5a3.3 3.3 0 0 1 6.3-1.1A4 4 0 0 1 20.2 11a4.5 4.5 0 0 1-3.7 7.9A3.5 3.5 0 0 1 12 18Z"/><path d="M7 8c1.5 0 2.5 1 2.5 2.5M17 8c-1.5 0-2.5 1-2.5 2.5M7.5 15c1.8 0 2.5-1 2.5-2M16.5 15c-1.8 0-2.5-1-2.5-2"/></svg>;

    case "external":

return <svg {...common}><path d="M14 5h5v5M10 14 19 5M19 14v5H5V5h5" /></svg>;

  }

}



type AutomationId = "discovery" | "outreach" | "followups" | "replies" | "content";



const AUTOMATION_LABELS: Record<AutomationId, string> = {

  discovery: "Lead discovery",

  outreach: "Outreach",

  followups: "Follow-ups",

  replies: "Reply monitoring",

  content: "Posts & comments",

};



type IntegrationItem = {
  id: string;
  name: string;
  description: string;
  kind?: "code" | "vault";
  installed?: boolean;
  beta?: boolean;
  logo?: string;
  connected?: boolean;
  category?: string;
  automations?: AutomationId[];
  type?: string;
  source?: string;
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
    id: "linkedin", name: "LinkedIn",
    description: "Bantico finds decision-makers, sends connection requests and first messages, and follows up on LinkedIn.",
    logo: "https://cdn.brandfetch.io/domain/linkedin.com/fallback/lettermark/theme/dark/h/128/w/128/icon?c=1bfwsmEH20zzEfSNTed",
    category: "Channels", type: "Channel", source: "LinkedIn",
    automations: ["discovery", "outreach", "followups", "replies"],
  },
  {
    id: "sales-navigator", name: "Sales Navigator",
    description: "Research and select prospects with LinkedIn Sales Navigator.",
    logo: "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20rx%3D%229%22%20fill%3D%22%230A66C2%22%2F%3E%3Cpath%20d%3D%22m15.8%2047.8%209.9-18.3%209.7%205.8Z%22%20fill%3D%22%238ED7F4%22%2F%3E%3Cpath%20d%3D%22m21.5%2036.8%205-10.2a9.8%209.8%200%200%201%204.1-4.1l17.1-9.4a2.3%202.3%200%200%201%203.1%203.1l-9.4%2017.1a9.8%209.8%200%200%201-4.1%204.1l-10.2%205a5.8%205.8%200%200%201-5.6-5.6Z%22%20fill%3D%22%23fff%22%2F%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2232%22%20r%3D%226%22%20fill%3D%22%230A66C2%22%2F%3E%3C%2Fsvg%3E",
    category: "Prospecting", type: "Sales tool", source: "LinkedIn",
    automations: ["discovery"],
  },
  {
    id: "clay", name: "Clay",
    description: "Bring enriched prospect and company data into your outreach workflow.",
    logo: "https://cdn.brandfetch.io/domain/clay.com/fallback/lettermark/theme/light/h/128/w/128/icon?c=1bfwsmEH20zzEfSNTed",
    category: "Prospecting", type: "Sales tool", source: "Clay",
    automations: ["discovery"],
  },
  {
    id: "apollo", name: "Apollo",
    description: "Use prospect lists and contact data from Apollo.",
    logo: "https://cdn.brandfetch.io/domain/apollo.io/fallback/lettermark/theme/light/h/128/w/128/icon?c=1bfwsmEH20zzEfSNTed",
    category: "Prospecting", type: "Sales tool", source: "Apollo",
    automations: ["discovery"],
  },
  {
    id: "lusha", name: "Lusha",
    description: "Work with contact and company information from Lusha.",
    logo: "https://cdn.brandfetch.io/domain/lusha.com/fallback/lettermark/theme/light/h/128/w/128/icon?c=1bfwsmEH20zzEfSNTed",
    category: "Prospecting", type: "Sales tool", source: "Lusha",
    automations: ["discovery"],
  },
  {
    id: "claude", name: "Claude",
    description: "Use Claude in your lead research and drafting workflows.",
    logo: "https://cdn.brandfetch.io/domain/claude.ai/fallback/lettermark/theme/light/h/128/w/128/icon?c=1bfwsmEH20zzEfSNTed",
    category: "AI", type: "AI assistant", source: "Anthropic",
    automations: ["discovery", "outreach"],
  },
  {
    id: "chatgpt", name: "ChatGPT",
    description: "Use ChatGPT in your lead research and drafting workflows.",
    logo: "https://cdn.simpleicons.org/openai/111111",
    category: "AI", type: "AI assistant", source: "OpenAI",
    automations: ["discovery", "outreach"],
  },
  {
    id: "google-sheets", name: "Google Sheets",
    description: "Import and organize prospect lists from Google Sheets.",
    logo: "https://cdn.simpleicons.org/googlesheets/34A853",
    category: "Spreadsheets", type: "Spreadsheet", source: "Google",
    automations: ["discovery"],
  },
];


// Keep these purpose-based filters aligned with the Integrations detail page.
// A provider may be shown in more than one category.
type SidebarCategory = "all" | "lead-discovery" | "enrichment" | "ai-research" | "imports" | "outreach";
const INTEGRATION_SIDEBAR_FILTERS: Array<{
  id: Exclude<SidebarCategory, "all">;
  label: string;
  icon: IconName;
  integrationIds: readonly string[];
}> = [
  { id: "lead-discovery", label: "Lead discovery", icon: "search", integrationIds: ["sales-navigator", "apollo", "clay", "lusha"] },
  { id: "enrichment", label: "Data enrichment", icon: "database", integrationIds: ["clay", "apollo", "lusha"] },
  { id: "ai-research", label: "AI research", icon: "brain", integrationIds: ["claude", "chatgpt"] },
  { id: "imports", label: "Lists & imports", icon: "table", integrationIds: ["google-sheets", "sales-navigator", "clay", "apollo", "lusha"] },
  { id: "outreach", label: "Outreach", icon: "broadcast", integrationIds: ["linkedin"] },
];

function MiniMark({ children, brand }: { children: React.ReactNode; brand?: string }) {

return <div className="si-mini-mark" data-brand={brand}>{children}</div>;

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

        <div className="si-account">elisabeth97bangoura@gmail.com's Pro...</div>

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



function IntegrationSidebar({ category, onCategoryChange }: {
  category: SidebarCategory;
  onCategoryChange: (category: SidebarCategory) => void;
}) {
  return (
    <aside className="si-subsidebar" aria-label="Integration categories">
      <div className="si-subsidebar-title">Integrations</div>
      <nav className="si-subnav" aria-label="Filter integrations by purpose">
        <button type="button"
          className={`si-subnav-item${category === "all" ? " is-selected" : ""}`}
          aria-pressed={category === "all"}
          onClick={() => onCategoryChange("all")}>
          <Icon name="grid" size={13} />
          <span>Explore all</span>
          <span className="si-subnav-count">{wrappers.length}</span>
        </button>
        <div className="si-subnav-label">CATEGORIES</div>
        {INTEGRATION_SIDEBAR_FILTERS.map((filter) => (
          <button key={filter.id} type="button"
            className={`si-subnav-item${category === filter.id ? " is-selected" : ""}`}
            aria-pressed={category === filter.id}
            onClick={() => onCategoryChange(filter.id)}>
            <Icon name={filter.icon} size={13} />
            <span>{filter.label}</span>
            <span className="si-subnav-count">{filter.integrationIds.length}</span>
          </button>
        ))}
        <div className="si-subnav-label">RESOURCES</div>
        <a className="si-subnav-item"><Icon name="book" size={13} /><span>Integration docs</span><Icon name="external" size={10} /></a>
        <a className="si-subnav-item"><Icon name="plus" size={13} /><span>Request a platform</span><Icon name="external" size={10} /></a>
      </nav>
    </aside>
  );
}


function FeatureCard({ type }: { type: "grafana" | "cron" | "queues" }) {

  if (type === "grafana") {

const funnel = [

      { label: "Leads found", value: 140, pct: 100 },

      { label: "Requests sent", value: 66, pct: 64 },

      { label: "Accepted", value: 28, pct: 40 },

      { label: "Replies", value: 12, pct: 24 },

      { label: "Meetings booked", value: 4, pct: 12 },

    ];

return (

      <article className="si-feature si-feature-wide">

        <div className="si-feature-copy">

          <div className="si-logo-box" aria-label="Bantico">

            <img className="si-bantico-logo" src="/Bantico_Logo.png" alt="Bantico" />

          </div>

          <div className="si-feature-title">Outbound on demand</div>

          <p>Customer-acquisition infrastructure that runs outbound end to end. Turn it on, and conversations with your target market start showing up.</p>

          <div className="si-feature-built">Built by Bantico</div>

          <div className="si-card-spacer" />

          <div><span className="si-pill">CORE</span></div>

        </div>

        <div className="bx-art bx-geo-wide" aria-hidden="true">

          <svg viewBox="0 0 320 300" preserveAspectRatio="xMidYMid meet" fill="none" strokeLinecap="round">

            <circle cx="160" cy="150" r="118" stroke="#8a8a8a" strokeWidth="1" strokeDasharray="1 4" />

            <circle cx="160" cy="150" r="78" stroke="#bdbdbd" strokeWidth="1" />

            <circle cx="160" cy="150" r="38" stroke="#1a1a1a" strokeWidth="1" strokeDasharray="1 4" />

            <g className="bx-spin-slow">

              <line x1="160" y1="32" x2="160" y2="138" stroke="#1a1a1a" strokeWidth="0.8" />

              <line x1="58" y1="209" x2="150" y2="156" stroke="#bdbdbd" strokeWidth="0.8" />

              <line x1="262" y1="209" x2="170" y2="156" stroke="#bdbdbd" strokeWidth="0.8" />

              <circle cx="160" cy="32" r="8" stroke="#1a1a1a" strokeWidth="1" fill="#f6f6f6" />

              <circle cx="58" cy="209" r="8" stroke="#1a1a1a" strokeWidth="1" fill="#f6f6f6" />

              <circle cx="262" cy="209" r="8" stroke="#1a1a1a" strokeWidth="1" fill="#f6f6f6" />

            </g>

            <g className="bx-spin-rev">

              <circle cx="238" cy="150" r="5" stroke="#1a1a1a" strokeWidth="1" fill="#f6f6f6" />

              <circle cx="82" cy="150" r="5" stroke="#1a1a1a" strokeWidth="1" fill="#f6f6f6" />

            </g>

            <circle cx="160" cy="150" r="12" stroke="#1a1a1a" strokeWidth="1" fill="#f6f6f6" />

            <circle cx="160" cy="150" r="3.5" fill="#6DCC93" className="bx-core" />

          </svg>

        </div>

      </article>

    );

  }



const discovery = type === "cron";

return (

    <article className="si-feature si-feature-small">

      <div className="bx-art bx-cover bx-geo" aria-hidden="true">

        {discovery ? (

          <svg viewBox="0 0 280 132" preserveAspectRatio="xMidYMid meet" fill="none" strokeLinecap="round">

            {Array.from({ length: 5 }).map((_, r) =>

              Array.from({ length: 13 }).map((__, c) => (

                <circle key={`g${r}${c}`} cx={20 + c * 20} cy={22 + r * 22} r={1.2} fill="#9a9a9a" />

              )),

            )}

            <circle cx="160" cy="66" r="9" stroke="#1a1a1a" strokeWidth="1" fill="#f6f6f6" />

            <circle cx="160" cy="66" r="3" fill="#6DCC93" />

            <circle cx="100" cy="44" r="6" stroke="#1a1a1a" strokeWidth="1" fill="#f6f6f6" />

            <circle cx="200" cy="88" r="6" stroke="#1a1a1a" strokeWidth="1" fill="#f6f6f6" />

            <g className="bx-scan">

              <circle cx="140" cy="66" r="48" stroke="#1a1a1a" strokeWidth="1" strokeDasharray="1 4" />

              <line x1="92" y1="66" x2="188" y2="66" stroke="#8a8a8a" strokeWidth="0.8" strokeDasharray="1 4" />

              <line x1="140" y1="18" x2="140" y2="114" stroke="#8a8a8a" strokeWidth="0.8" strokeDasharray="1 4" />

            </g>

          </svg>

        ) : (

          <svg viewBox="0 0 280 132" preserveAspectRatio="xMidYMid meet" fill="none" strokeLinecap="round">

            <path d="M40 92 C 90 20, 140 20, 160 66 S 220 112, 244 52" stroke="#bdbdbd" strokeWidth="1" />

            <path d="M40 92 C 90 20, 140 20, 160 66 S 220 112, 244 52" stroke="#1a1a1a" strokeWidth="1" strokeDasharray="1 5" className="bx-march" />

            <ellipse cx="140" cy="66" rx="118" ry="50" stroke="#8a8a8a" strokeWidth="0.8" strokeDasharray="1 4" />

            <circle cx="40" cy="92" r="7" stroke="#1a1a1a" strokeWidth="1" fill="#f6f6f6" />

            <circle cx="104" cy="40" r="7" stroke="#1a1a1a" strokeWidth="1" fill="#f6f6f6" className="bx-step s1" />

            <circle cx="160" cy="66" r="7" stroke="#1a1a1a" strokeWidth="1" fill="#f6f6f6" className="bx-step s2" />

            <circle cx="244" cy="52" r="16" stroke="#1a1a1a" strokeWidth="1" fill="#f6f6f6" />

            <circle cx="244" cy="52" r="4" fill="#6DCC93" className="bx-core" />

          </svg>

        )}

      </div>

      <div className="si-feature-bottom">

        <div className="si-logo-box">{discovery ? <Icon name="search" size={18} /> : <Icon name="clock" size={18} />}</div>

        <div className="si-feature-title">{discovery ? "Lead discovery" : "Automated outreach"}</div>

        <p>{discovery ? "Finds decision-makers in your target market who were active in the last 30 days" : "Connection requests, first messages, and follow-ups sent for you every day"}</p>

        <div className="si-card-spacer" />

        <div className="si-feature-footer"><span className="si-pill">AUTOMATION</span><span>Built by  Bantico</span></div>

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

            <span>Built by  Bantico</span>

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



function FilterDropdown({

  label,

  value,

  options,

  onChange,

}: {

  label: string;

  value: string;

  options: { value: string; label: string }[];

  onChange: (value: string) => void;

}) {

const [open, setOpen] = useState(false);

const ref = useRef<HTMLDivElement | null>(null);



  useEffect(() => {

    if (!open) return;

    function onDown(event: MouseEvent) {

      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);

    }

    function onKey(event: KeyboardEvent) {

      if (event.key === "Escape") setOpen(false);

    }

    document.addEventListener("mousedown", onDown);

    document.addEventListener("keydown", onKey);

return () => {

      document.removeEventListener("mousedown", onDown);

      document.removeEventListener("keydown", onKey);

    };

  }, [open]);



const current = options.find((o) => o.value === value)?.label ?? "All";



return (

    <div className="si-dd" ref={ref}>

      <button

        type="button"

        className={`si-filter ${open || value !== "all" ? "is-open" : ""}`}

        aria-haspopup="listbox"

        aria-expanded={open}

        onClick={() => setOpen((v) => !v)}

      >

        <span>{label}: {current}</span>

        <Icon name="chevron" size={13} />

      </button>

      {open ? (

        <div className="si-dd-menu" role="listbox">

          <div className="si-dd-label">Filter by {label.toLowerCase()}</div>

          {options.map((option) => (

            <button

              type="button"

              role="option"

              aria-selected={option.value === value}

              key={option.value}

              className={`si-dd-item ${option.value === value ? "is-selected" : ""}`}

              onClick={() => {

                onChange(option.value);

                setOpen(false);

              }}

            >

              <span>{option.label}</span>

              {option.value === value ? <span className="si-dd-dot" /> : null}

            </button>

          ))}

        </div>

      ) : null}

    </div>

  );

}




function catalogLogoFallback(event: React.SyntheticEvent<HTMLImageElement, Event>, id: string) {
  const fallback = id === "sales-navigator"
    ? "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20rx%3D%229%22%20fill%3D%22white%22%2F%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2232%22%20r%3D%2229%22%20fill%3D%22%232077BD%22%2F%3E%3Cpath%20d%3D%22M15%2048.4%2025.1%2029.7%2035.1%2035.4Z%22%20fill%3D%22%238FD8F7%22%2F%3E%3Cpath%20d%3D%22m21.5%2036.8%205-10.2a9.8%209.8%200%200%201%204.1-4.1l17.1-9.4a2.3%202.3%200%200%201%203.1%203.1l-9.4%2017.1a9.8%209.8%200%200%201-4.1%204.1l-10.2%205a5.8%205.8%200%200%201-5.6-5.6Z%22%20fill%3D%22white%22%2F%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2232%22%20r%3D%226%22%20fill%3D%22%230875AD%22%2F%3E%3C%2Fsvg%3E"
    : id === "chatgpt"
      ? "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%3E%3Cpath%20fill%3D%22%23111111%22%20d%3D%22M9.205%208.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357%201.356-.523%202.117-.523%202.854%200%204.662%202.212%204.662%204.566%200%20.167%200%20.357-.024.547l-4.71-2.759a.797.797%200%2000-.856%200l-5.97%203.473zm10.609%208.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473%201.95-1.118a.433.433%200%2001.476%200l4.543%202.617c1.309.76%202.189%202.378%202.189%203.948%200%201.808-1.07%203.473-2.76%204.163zM7.802%2012.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545%201.95-4.472%204.591-4.472%201%200%201.927.333%202.712.928L8.23%205.067c-.285.166-.428.404-.428.737v6.898zM12%2015.128l-2.795-1.57v-3.33L12%208.658l2.795%201.57v3.33L12%2015.128zm1.796%207.23c-1%200-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974%201.142c.167.095.238.238.238.428v5.233c0%202.545-1.974%204.472-4.614%204.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482%204.482%200%20014.21%206.327v5.423c0%20.333.143.571.428.738l5.947%203.449-1.95%201.118a.432.432%200%2001-.476%200zm-.262%203.9c-2.688%200-4.662-2.021-4.662-4.519%200-.19.024-.38.047-.57l4.686%202.71c.286.167.571.167.856%200l5.97-3.448v2.26c0%20.19-.07.333-.237.428l-4.543%202.616c-.619.357-1.356.523-2.117.523zm5.899%202.83a5.947%205.947%200%20005.827-4.756C22.287%2018.339%2024%2015.84%2024%2013.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498%200-3.401-2.759-5.947-5.946-5.947-.642%200-1.26.095-1.88.31A5.962%205.962%200%200010.205%200a5.947%205.947%200%2000-5.827%204.757C1.713%205.447%200%207.945%200%2010.49c0%201.666.713%203.283%201.998%204.448-.119.5-.19%201-.19%201.499%200%203.401%202.759%205.946%205.946%205.946.642%200%201.26-.095%201.88-.309a5.96%205.96%200%20004.162%201.713z%22%2F%3E%3C%2Fsvg%3E"
      : id === "claude"
        ? "https://cdn.simpleicons.org/claude/D97757"
        : undefined;
  if (fallback && event.currentTarget.src !== fallback) {
    event.currentTarget.onerror = null;
    event.currentTarget.src = fallback;
  }
}

function IntegrationCard({ item }: { item: IntegrationItem }) {

return (

    <Link href={`/admin/integrations/${item.id}`} prefetch className="si-integration-card">

      <div className="si-card-topline">

        <div className="si-logo-box small" data-brand={item.id}>

          {item.logo ? <img src={item.logo} alt="" onError={(event) => catalogLogoFallback(event, item.id)} /> : <Icon name={item.kind ?? "code"} size={18} />}

        </div>

        {typeof item.connected === "boolean" && (
          <span className={`si-status ${item.connected ? "si-status--connected" : "si-status--disconnected"}`}>
            {item.connected ? "Connected" : "Not connected"}
          </span>
        )}

      </div>

      <div className="si-card-title">{item.name}</div>

      <p>{item.description}</p>

      <div className="si-card-spacer" />

      <div className="si-card-footer">

        <div className="si-footer-pills"><span className="si-pill">OFFICIAL</span>{item.beta && <span className="si-pill beta">BETA</span>}</div>

        <span>Built by {item.source ?? "Bantico"}</span>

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

            <div className="si-list-logo" data-brand={item.id}>

              {item.logo ? <img src={item.logo} alt="" onError={(event) => catalogLogoFallback(event, item.id)} /> : <Icon name={item.kind ?? "code"} size={16} />}

            </div>

            <div className="si-list-copy">

              <div className="si-list-name-row">

                <span className="si-list-name">{item.name}</span>

                <span className="si-pill">OFFICIAL</span>

              </div>

              <div className="si-list-description">{item.description}</div>

            </div>

          </div>

          <div className="si-list-cell">{item.category ?? "Other"}</div>

          <div className="si-list-cell">{item.type ?? "Other"}</div>

          <div className="si-list-cell">{item.source ?? "Bantico"}</div>

          <div className="si-list-cell si-list-status">

            {typeof item.connected === "boolean" && (
              <span className={`si-status ${item.connected ? "si-status--connected" : "si-status--disconnected"}`}>
                {item.connected ? "Connected" : "Not connected"}
              </span>
            )}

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

const [channelFilter, setChannelFilter] = useState("all");

const [sidebarCategory, setSidebarCategory] = useState<SidebarCategory>("all");

const [automationFilter, setAutomationFilter] = useState("all");

const [statusFilter, setStatusFilter] = useState("all");

const [connectionState, setConnectionState] = useState<Record<string, boolean | undefined>>({ linkedin: undefined });

  useEffect(() => {
    if (workspaceLoading || !user || !organisationId || !workspaceId) return;
    let cancelled = false;
    const getLinkedInConnection = httpsCallable<
      { organisationId: string; workspaceId: string }, ConnectionResponse
    >(functions, "getLinkedInAccountConnection");
    void getLinkedInConnection({ organisationId, workspaceId })
      .then(result => { if (!cancelled) setConnectionState({ linkedin: result.data.connected === true }); })
      .catch(() => { if (!cancelled) setConnectionState({ linkedin: undefined }); });
    return () => { cancelled = true; };
  }, [user, organisationId, workspaceId, workspaceLoading]);

  const integrationItems = useMemo(() => wrappers.map(item => ({
    ...item,
    connected: item.id === "linkedin" ? connectionState.linkedin : undefined,
  })), [connectionState]);

const filtered = useMemo(

    () =>

      integrationItems.filter(

        (x) =>

          `${x.name} ${x.description}`.toLowerCase().includes(query.toLowerCase()) &&

          (sidebarCategory === "all" || INTEGRATION_SIDEBAR_FILTERS.some((f) => f.id === sidebarCategory && f.integrationIds.includes(x.id))) &&

          (channelFilter === "all" || x.category === channelFilter) &&

          (automationFilter === "all" || (x.automations ?? []).includes(automationFilter as AutomationId)) &&

          (statusFilter === "all" || (typeof x.connected === "boolean" && (statusFilter === "connected" ? x.connected : !x.connected))),

      ),

    [integrationItems, query, sidebarCategory, channelFilter, automationFilter, statusFilter],

  );



return (

    <div className="si-app">

      <style>{STYLES}</style>

      <div className="si-page-shell">

        <IntegrationSidebar category={sidebarCategory} onCategoryChange={(next) => {
          setSidebarCategory(next);
          // Sidebar purpose categories span multiple providers' existing toolbar categories.
          setChannelFilter("all");
        }} />

        <main className="si-main">

          <div className="si-main-inner">

          <section className="si-page-header">

            <div>

              <h1>Outbound on demand</h1>

              <p>Connect your channels and Bantico runs outbound for you: finds the right people, reaches out, follows up, and brings replies to your inbox.</p>

            </div>

            <button className="si-docs"><Icon name="book" size={14} /><span>Docs</span></button>

          </section>



          <section className="si-featured-section">

            <h2>How it works</h2>

            <div className="si-feature-grid">

              <FeatureCard type="grafana" />

              <FeatureCard type="cron" />

              <FeatureCard type="queues" />

            </div>

          </section>



          <section className="si-catalog">

            <div className="si-toolbar">

              <div className="si-search-wrap"><Icon name="search" size={15} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search integrations..." /></div>

              <FilterDropdown

                label="Category"

                value={channelFilter}

                onChange={setChannelFilter}

                options={[{ value: "all", label: "All" }, ...Array.from(new Set(wrappers.map((w) => w.category ?? "Other"))).map((category) => ({ value: category, label: category }))]}

              />

              <FilterDropdown

                label="Automation"

                value={automationFilter}

                onChange={setAutomationFilter}

                options={[

                  { value: "all", label: "All" },

...(Object.keys(AUTOMATION_LABELS) as AutomationId[]).map((id) => ({ value: id, label: AUTOMATION_LABELS[id] })),

                ]}

              />

              <FilterDropdown

                label="Status"

                value={statusFilter}

                onChange={setStatusFilter}

                options={[

                  { value: "all", label: "All" },

                  { value: "connected", label: "Connected" },

                  { value: "disconnected", label: "Not connected" },

                ]}

              />

              <div className="si-view-switch" role="group" aria-label="Integration view"><button type="button" aria-label="Grid view" aria-pressed={!listMode} className={!listMode ? "is-active" : ""} onClick={() => setListMode(false)}><Icon name="grid" size={16} strokeWidth={1.8} /></button><button type="button" aria-label="List view" aria-pressed={listMode} className={listMode ? "is-active" : ""} onClick={() => setListMode(true)}><Icon name="list" size={16} strokeWidth={1.8} /></button></div>

            </div>

            {filtered.length === 0 ? (

              <div className="si-empty">

                <span>No integrations match these filters.</span>

                <button

                  type="button"

                  className="si-filter"

                  onClick={() => {

                    setQuery("");

                    setSidebarCategory("all");

                    setChannelFilter("all");

                    setAutomationFilter("all");

                    setStatusFilter("all");

                  }}

                >

                  Clear filters

                </button>

              </div>

            ) : listMode ? (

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