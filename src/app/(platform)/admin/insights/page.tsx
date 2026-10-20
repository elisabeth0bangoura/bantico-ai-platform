"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

const REDDIT_SYNC_URL =
  process.env.NEXT_PUBLIC_REDDIT_SYNC_URL ||
  "https://syncredditchatsfromzernio-d75swaux4a-ew.a.run.app";

const INSIGHTS_SYNC_INTERVAL_MS =
  5_000;

/**
 * Visitors-style Bantico dashboard page.
 *
 * Insights intentionally reuses the exact Dashboard card system,
 * while keeping the existing chart and adapting its labels to Bantico outcomes.
 */

const visitorsCss = `@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400..600&display=swap");

:root {
  --font-mono: SF Mono,Menlo,"OpenRunde","Open Runde",sans-serif;
  --color-blue-500: oklch(62.3% .214 259.815);
  --color-gray-600: oklch(44.6% .03 256.802);
  --color-gray-700: oklch(37.3% .034 259.733);
  --color-black: #000;
  --color-white: #fff;
  --spacing: .25rem;
  --container-xs: 20rem;
  --container-sm: 24rem;
  --container-md: 28rem;
  --container-lg: 32rem;
  --container-xl: 36rem;
  --container-3xl: 48rem;
  --container-5xl: 64rem;

  --text-xs: .75rem;
  --text-sm: .875rem;
  --text-base: 1rem;
  --text-lg: 1.125rem;
  --text-xl: 1.25rem;
  --text-2xl: 1.5rem;
  --text-3xl: 1.875rem;
  --text-4xl: 2.25rem;
  --text-5xl: 3rem;
  --text-6xl: 3.75rem;
  --text-9xl: 8rem;

  --font-weight-normal: 400;
  --font-weight-medium: 500;
  --font-weight-semibold: 600;
  --font-weight-extrabold: 800;

  --tracking-tighter: -.05em;
  --tracking-normal: 0em;
  --tracking-widest: .1em;

  --leading-snug: 1.375;
  --leading-relaxed: 1.625;

  --radius-1: .125rem;
  --radius-2: .25rem;
  --radius-3: .375rem;
  --radius-4: .5rem;
  --radius-5: .75rem;
  --radius-6: 1rem;
  --radius-2xl: 1rem;
  --radius-3xl: 1.5rem;
  --radius-4xl: 2rem;

  --ease-out: cubic-bezier(0,0,.2,1);
  --ease-in-out: cubic-bezier(.4,0,.2,1);

  --blur-sm: 8px;
  --blur-md: 12px;
  --blur-lg: 16px;
  --blur-xl: 24px;
  --blur-2xl: 40px;

  --default-transition-duration: .15s;
  --default-transition-timing-function: cubic-bezier(.4,0,.2,1);

  --default-font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --default-mono-font-family: SF Mono,Menlo,"OpenRunde","Open Runde",sans-serif;

  --background: #fff;
  --background-subtle: #f9f9fc;

  --bg-1: #fff;
  --bg-2: #f0f0f5;
  --bg-3: #e7e7ef;
  --bg-4: #e0e0e9;

  --fg-1: #adadb7;
  --fg-2: #8e8e9c;
  --fg-3: #636370;
  --fg-4: #1f1f28;

  --bg-a1: rgba(31,31,40,.04);
  --bg-a2: rgba(31,31,40,.07);
  --bg-a3: #00000014;
  --bg-a4: #0000001f;

  --fg-a1: #0000004d;
  --fg-a2: #0006;
  --fg-a3: #0009;
  --fg-a4: #181925e0;

  --gray-1: #f7f7f7;
  --gray-2: #e0e0e0;
  --gray-3: #ccc;
  --gray-4: #b3b3b3;
  --gray-a1: #00000008;
  --gray-a2: #0000001a;
  --gray-a3: #0003;
  --gray-a4: #0000004d;

  --blue-1: #f0fbff;
  --blue-2: #c2f1ff;
  --blue-3: #4cd5ff;
  --blue-4: #00c4ff;

  --red-1: #ffebe9;
  --red-2: #ffe2db;
  --red-3: #ffd5cc;
  --red-4: #d1282d;

  --green-1: #e2f9e8;
  --green-2: #c2efcd;
  --green-3: #71da8b;
  --green-4: #008046;

  --amber-1: #fff8eb;
  --amber-2: #ffeac2;
  --amber-3: #ffc65c;
  --amber-4: #ffa600;

  --purple-1: #f1f1fe;
  --purple-2: #dad9fc;
  --purple-3: #b5b3f9;
  --purple-4: #5c67f4;

  --sky-1: #ebf2ff;
  --sky-2: #bed5fe;
  --sky-3: #689ffd;
  --sky-4: #2c78fc;

  --yellow-1: #fffdeb;
  --yellow-2: #fff6b3;
  --yellow-3: #ffec5c;
  --yellow-4: #f5d90a;

  --pink-1: #fff0f9;
  --pink-2: #ffc2e9;
  --pink-3: #f075c3;
  --pink-4: #d6409f;

  --orange-1: #fff6f0;
  --orange-2: #ffdac2;
  --orange-3: #ffa366;
  --orange-4: #f76808;

  --blue-a1: #00c4ff14;
  --blue-a2: #00c4ff29;
  --blue-a3: #00c4ff66;
  --blue-a4: #00c4ff;

  --red-a1: #ff2f0014;
  --red-a2: #ff2f0029;
  --red-a3: #ff2f0066;
  --red-a4: #ff2f00;

  --green-a1: #33c75814;
  --green-a2: #33c75829;
  --green-a3: #33c75866;
  --green-a4: #33c758;

  --amber-a1: #ffa60014;
  --amber-a2: #ffa60029;
  --amber-a3: #ffa60066;
  --amber-a4: #ffa600;

  --purple-a1: #918df614;
  --purple-a2: #918df629;
  --purple-a3: #918df666;
  --purple-a4: #918df6;

  --sky-a1: #2c78fc14;
  --sky-a2: #2c78fc29;
  --sky-a3: #2c78fc66;
  --sky-a4: #2c78fc;

  --yellow-a1: #f5d90a14;
  --yellow-a2: #f5d90a29;
  --yellow-a3: #f5d90a66;
  --yellow-a4: #f5d90a;

  --pink-a1: #d6409f14;
  --pink-a2: #d6409f29;
  --pink-a3: #d6409f66;
  --pink-a4: #d6409f;

  --orange-a1: #f7680814;
  --orange-a2: #f7680829;
  --orange-a3: #f7680866;
  --orange-a4: #f76808;

  --shadow-1: 0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14;
  --shadow-2: 0px 1px 3px #00000014,0px 0px 0px 1px #00000005;
  --shadow-3: 0px 1px 2px 0px #20272c3d, 0px 2px 6px 2px #20272c14, 0px 2px 8px 0px #20272c14;
  --shadow-4: 0px 3px 12px #0000000f,0px 4px 16px #0000000f,0px 0px 0px 1px #00000008;
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

html,
body {
  margin: 0;
  min-height: 100%;
  background: var(--background);
  color: var(--fg-3);
  font-family: var(--default-font-family, ui-sans-serif, system-ui, sans-serif);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

button,
input,
select,
textarea {
  font: inherit;
}

button {
  border: 0;
}

a {
  color: inherit;
  text-decoration: none;
}

img,
svg {
  display: block;
}

.v-page {
  min-height: 100dvh;
  width: 100%;
  overflow-x: hidden;
  background: var(--background);
  color: var(--fg-3);
  font-family: var(--default-font-family, ui-sans-serif, system-ui, sans-serif);
  letter-spacing: -.02em;
  cursor: default;
}

.v-root {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 100dvh;
  flex-direction: column;
}

.v-header {
  position: fixed;
  z-index: 50;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  flex-direction: column;
}

.v-header-blur {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: -16px;
  pointer-events: none;
  background: color-mix(in srgb, var(--background) 1%, transparent);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  mask: linear-gradient(to top, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 50%);
  -webkit-mask: linear-gradient(to top, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 50%);
}

.v-header-gradient {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 32px;
  pointer-events: none;
  background: linear-gradient(to bottom, var(--background), transparent);
}

.v-container {
  width: 100%;
  max-width: var(--container-3xl);
  margin-inline: auto;
  padding-inline: 20px;
}

.v-header-inner {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 6px;
  padding-bottom: 6px;
}

.v-header-left,
.v-header-right {
  display: flex;
  align-items: center;
  gap: 12px;
}

.logo {
  width: 32px;
  height: 32px;
  color: var(--fg-4);
  flex-shrink: 0;
}

.logo:hover {
  opacity: .8;
}

.workspace-button {
  display: flex;
  height: 32px;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 10px 0 4px;
  border-radius: 999px;
  background: transparent;
  color: var(--fg-4);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all .15s var(--ease-out);
}

.workspace-button:hover {
  background: color-mix(in srgb, var(--bg-a2) 70%, transparent);
}

.workspace-favicon {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  background: var(--bg-2);
  box-shadow: 0 0 0 1px rgba(0,0,0,.10);
  display: flex;
  align-items: center;
  justify-content: center;
}

.workspace-favicon-inner {
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: #181925;
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 8px;
  font-weight: 600;
}

.avatar {
  width: 30px;
  height: 30px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-4);
  color: var(--fg-2);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}

.v-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 24px;
  width: 100%;
  padding-top: 58px;
  padding-bottom: 48px;
}

.top-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.period-filter-wrap {
  position: relative;
}

.period-menu {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 80;
  width: 220px;
  min-width: 128px;
  overflow: hidden;
  border-radius: 12px;
  background: var(--background);
  color: var(--fg-2);
  box-shadow: var(--shadow-3);
  transform-origin: top right;
  animation: periodMenuIn .15s var(--ease-out);
}

@keyframes periodMenuIn {
  from {
    opacity: 0;
    transform: translateY(-8px) scale(.95);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.period-menu-group {
  padding: 5px;
}

.period-menu-label {
  padding: 6px 8px 4px;
  color: var(--fg-2);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
}

.period-menu-item {
  width: 100%;
  min-height: 32px;
  padding: 6px 8px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  gap: 8px;
  background: transparent;
  color: var(--fg-4);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
  text-align: left;
  cursor: default;
  transition: background .12s var(--ease-out);
}

.period-menu-item:hover {
  background: var(--bg-a1);
}

.period-menu-item-inner {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.period-menu-selected-dot {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 999px;
  background: var(--purple-4);
}

.period-menu-separator {
  height: 1px;
  background: var(--bg-3);
}

.pill-button,
.round-button {
  background: var(--background);
  color: var(--fg-4);
  box-shadow: 0px 1px 1px rgba(0,0,0,.08), 0px 0px 0px 1px rgba(0,0,0,.05);
  transition: all .15s;
  cursor: pointer;
}

.pill-button:hover,
.round-button:hover {
  box-shadow: 0px 1px 1px rgba(0,0,0,.12), 0px 0px 0px 1px rgba(0,0,0,.10);
}

.pill-button {
  height: 32px;
  border-radius: 999px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 500;
}

.round-button {
  width: 30px;
  height: 30px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--fg-2);
}

.metrics {
  display: flex;
  width: 100%;
  align-items: flex-start;
  gap: 32px;
  overflow-x: auto;
  scrollbar-width: none;
}

.metrics::-webkit-scrollbar { display: none; }

.metric {
  min-width: 64px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.metric-label-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.metric-label {
  margin: 0;
  color: var(--fg-2);
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
}

.dot-purple { background: var(--purple-4); }
.dot-green { background: var(--green-4); }
.dot-gray { background: var(--gray-2); }

.metric-value {
  color: var(--fg-4);
  font-size: 14px;
  line-height: 16px;
  font-weight: 500;
}

.delta {
  width: fit-content;
  height: 16px;
  padding: 0 4px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  font-size: 11px;
  font-weight: 500;
}

.delta-positive {
  background: var(--green-1);
  color: var(--green-4);
}

.delta-neutral {
  background: var(--bg-a1);
  color: var(--fg-2);
}

.delta-negative {
  background: var(--red-1);
  color: var(--red-4);
}

.cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0,1fr));
  gap: 24px;
}

.card {
  width: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 16px;
  background: var(--background);
  box-shadow: var(--shadow-2);
}

.card-header {
  padding: 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.card-title {
  width: 100%;
  color: var(--fg-4);
  font-size: 16px;
  line-height: 1;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 4px;
}

.card-title-muted {
  color: var(--fg-2);
}

.mini-action {
  height: 24px;
  padding: 0 4px 0 8px;
  border-radius: 999px;
  background: var(--bg-a1);
  color: var(--fg-3);
  font-size: 12px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  white-space: nowrap;
  cursor: pointer;
}

.mini-action:hover {
  background: var(--bg-a2);
}

.realtime-content {
  min-height: 80px;
  height: 80px;
  display: flex;
  align-items: flex-end;
  padding: 0 16px 0;
}

.realtime-bar-slot {
  height: 100%;
  flex: 1;
  padding: 0 1px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}

.realtime-bar {
  width: 100%;
  border-radius: 999px;
  flex-shrink: 0;
}

.realtime-bar.hot {
  height: 72px;
  background: color-mix(in srgb, var(--purple-4) 100%, transparent);
}

.realtime-bar.cold {
  height: 9.66667px;
  background: color-mix(in srgb, var(--sky-2) 30%, transparent);
}

.score-content {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 0 16px 16px;
}

.score-ring {
  position: relative;
  width: 64px;
  height: 64px;
  flex-shrink: 0;
}

.score-ring svg {
  width: 64px;
  height: 64px;
}

.score-number {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--fg-4);
  font-size: 18px;
  font-weight: 500;
}

.score-copy h5 {
  margin: 0;
  color: var(--fg-4);
  font-size: 16px;
  font-weight: 500;
}

.score-copy p {
  margin: 2px 0 0;
  color: var(--fg-2);
  font-size: 14px;
  line-height: 18px;
  max-width: 256px;
}

.stat-card-content {
  padding: 0 16px 16px;
  display: flex;
  align-items: flex-end;
  position: relative;
  min-height: 46px;
}

.visitors-stat-header-badge {
  height: 20px;
  min-width: 20px;
  width: fit-content;
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  background: var(--green-1);
  color: var(--green-4);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
}

.visitors-revenue-content {
  padding: 0 16px 16px;
  display: flex;
  align-items: flex-end;
  gap: 16px;
  position: relative;
  min-height: 58px;
}

.visitors-revenue-value {
  width: 50%;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  color: var(--fg-4);
  font-size: 24px;
  line-height: 32px;
  font-weight: 500;
}

.visitors-sparkline {
  width: 50%;
  height: 40px;
  position: absolute;
  right: 16px;
  bottom: 16px;
}

.visitors-sales-content {
  padding: 0 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.visitors-sales-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.visitors-sales-value {
  display: inline-flex;
  align-items: center;
  color: var(--fg-4);
  font-size: 24px;
  line-height: 32px;
  font-weight: 500;
}

.visitors-sales-copy {
  width: 50%;
  margin-top: -8px;
  color: var(--fg-2);
  font-size: 14px;
  line-height: 18px;
  text-align: right;
  text-wrap: balance;
}

.big-stat {
  color: var(--fg-4);
  font-size: 24px;
  line-height: 32px;
  font-weight: 500;
}

.badge {
  height: 20px;
  min-width: 20px;
  width: fit-content;
  flex-shrink: 0;
  padding: 0 8px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  white-space: nowrap;
  background: var(--bg-a1);
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
}

.header-badge-button {
  height: 20px;
  min-width: 20px;
  width: fit-content;
  flex-shrink: 0;
  padding: 0 8px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  white-space: nowrap;
  background: var(--bg-a1);
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  cursor: pointer;
  transition: background .15s var(--ease-out), color .15s var(--ease-out);
}

.header-badge-button:hover {
  background: var(--bg-a2);
  color: var(--fg-3);
}

.stat-side-copy {
  margin-left: auto;
  width: 50%;
  color: var(--fg-2);
  font-size: 14px;
  line-height: 18px;
  text-align: right;
  text-wrap: balance;
}

.latest-replies-badge {
  height: 20px;
  min-width: 20px;
  width: fit-content;
  padding: 0 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border-radius: 5px;
  background: var(--green-1);
  color: var(--green-4);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  white-space: nowrap;
}


.best-opener-card {
  grid-column: 1 / -1;
  width: 100%;
  height: 320px;
}

.best-opener-header {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.best-opener-content {
  padding: 0 8px 4px;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.best-opener-center {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: center;
  justify-content: center;
  flex: 1;
  text-align: center;
}

.best-opener-icon {
  width: 40px;
  height: 32px;
  flex-shrink: 0;
  border-radius: 999px;
  border: 1px solid var(--bg-3);
  color: var(--fg-1);
  display: flex;
  align-items: center;
  justify-content: center;
}

.best-opener-quote {
  max-width: 320px;
  color: var(--fg-4);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
  text-wrap: balance;
}

.best-opener-meta {
  color: var(--fg-1);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
}

.best-opener-rate {
  height: 20px;
  min-width: 20px;
  padding: 0 6px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--green-1);
  color: var(--green-4);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
}

.latest-replies-content {
  padding: 0 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.latest-replies-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.latest-replies-value {
  display: inline-flex;
  align-items: center;
  color: var(--fg-4);
  font-size: 24px;
  line-height: 32px;
  font-weight: 500;
}

.latest-replies-copy {
  width: 50%;
  margin-top: -8px;
  color: var(--fg-2);
  font-size: 14px;
  line-height: 18px;
  text-align: right;
  text-wrap: balance;
}

.action-content {
  padding: 0 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.action-row,
.reply-preview {
  min-height: 36px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--bg-a1);
}

.campaign-list {
  padding: 0 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.campaign-progress-row {
  position: relative;
  height: 36px;
  min-height: 36px;
  display: flex;
  align-items: center;
  overflow: hidden;
  border-radius: 8px;
}

.campaign-progress-bg {
  position: absolute;
  inset: 0 auto 0 0;
  height: 36px;
  border-radius: 8px;
  background: var(--bg-a2);
}

.campaign-progress-inner {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 36px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 14px;
}

.campaign-audience-stack {
  display: flex;
  align-items: center;
  flex-shrink: 0;
}

.campaign-audience-avatar {
  width: 16.5px;
  height: 16.5px;
  border-radius: 999px;
  object-fit: cover;
  background: var(--bg-3);
  box-shadow: 0 0 0 1px var(--background);
}

.campaign-audience-avatar + .campaign-audience-avatar {
  margin-left: -6px;
}

.action-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--green-4);
  flex-shrink: 0;
}

.action-copy,
.reply-preview-copy {
  min-width: 0;
  flex: 1;
  color: var(--fg-4);
  font-size: 13px;
  line-height: 17px;
}

.action-count {
  color: var(--fg-2);
  font-size: 12px;
  flex-shrink: 0;
}

.reply-preview {
  align-items: flex-start;
}

.reply-avatar {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-3);
  color: var(--fg-3);
  font-size: 10px;
  font-weight: 600;
  flex-shrink: 0;
}

.reply-preview-copy strong {
  display: block;
  font-weight: 500;
  margin-bottom: 2px;
}

.reply-preview-copy span {
  color: var(--fg-2);
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lead-list,
.reply-list {
  padding: 0 8px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.reddit-profile-list {
  padding: 0 8px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.reddit-profile-row {
  min-height: 40px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 8px;
  transition: background .15s var(--ease-out);
}

.reddit-profile-row:hover {
  background: var(--bg-a1);
}

.reddit-profile-avatar {
  width: 16.5px;
  height: 16.5px;
  border-radius: 999px;
  object-fit: cover;
  flex-shrink: 0;
  background: var(--bg-3);
}

.reddit-profile-main {
  min-width: 0;
  flex: 1;
}

.reddit-profile-name {
  color: var(--fg-4);
  font-size: 13px;
  line-height: 17px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reddit-profile-meta {
  margin-top: 2px;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reddit-profile-side {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.lead-item,
.reply-item {
  min-height: 54px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 10px;
  transition: background .15s var(--ease-out);
}

.lead-item:hover,
.reply-item:hover {
  background: var(--bg-a1);
}

.lead-avatar,
.reply-item-avatar {
  width: 30px;
  height: 30px;
  border-radius: 999px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-3);
  color: var(--fg-3);
  font-size: 11px;
  font-weight: 600;
}

.lead-main,
.reply-item-main {
  min-width: 0;
  flex: 1;
}

.lead-name,
.reply-item-name {
  color: var(--fg-4);
  font-size: 13px;
  line-height: 17px;
  font-weight: 500;
}

.lead-meta,
.reply-item-copy {
  margin-top: 2px;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.intent-pill {
  flex-shrink: 0;
  height: 20px;
  padding: 0 7px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  background: var(--green-1);
  color: var(--green-4);
  font-size: 11px;
  font-weight: 500;
}

.intent-pill.neutral {
  background: var(--bg-a1);
  color: var(--fg-2);
}

.intent-pill.purple {
  background: var(--purple-a1);
  color: var(--purple-4);
}

.section-summary {
  padding: 0 16px 12px;
  color: var(--fg-2);
  font-size: 13px;
  line-height: 17px;
}

.spark {
  position: absolute;
  right: 16px;
  bottom: 16px;
  width: 50%;
  height: 40px;
}

.list-card {
  height: 320px;
}

.tabs {
  display: flex;
  align-items: center;
  gap: 12px;
}

.tabs button {
  padding: 0;
  background: transparent;
  color: var(--fg-2);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}

.tabs button.active,
.tabs button:hover {
  color: var(--fg-4);
}

.list-content {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  padding: 0 8px 4px;
  mask-image: linear-gradient(to bottom,black,black calc(100% - 3rem),transparent);
  -webkit-mask-image: linear-gradient(to bottom,black,black calc(100% - 3rem),transparent);
}

.row {
  position: relative;
  height: 40px;
  display: flex;
  align-items: center;
  overflow: hidden;
  cursor: pointer;
}

.row-bg {
  position: absolute;
  inset: 2px auto 2px 0;
  border-radius: 8px;
  background: var(--bg-a2);
}

.row-inner {
  position: relative;
  z-index: 1;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 14px;
}

.row-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--fg-2);
  font-size: 12px;
}

.row-name {
  min-width: 0;
  flex: 1;
  color: var(--fg-4);
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row:hover .row-name {
  text-decoration: underline;
}

.row-count {
  color: var(--fg-3);
  font-size: 14px;
  flex-shrink: 0;
}

.empty-card-content {
  height: 100%;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  align-items: center;
  justify-content: center;
}

.empty-icon {
  width: 40px;
  height: 32px;
  border-radius: 999px;
  border: 1px solid var(--bg-3);
  color: var(--fg-1);
  display: flex;
  align-items: center;
  justify-content: center;
}

.empty-text {
  color: var(--fg-1);
  font-size: 14px;
  font-weight: 500;
}



.pipeline-card-content {
  position: relative;
  min-height: 190px;
  padding: 0 16px 0;
  display: flex;
  flex-direction: column;
}

.pipeline-card-copy {
  position: relative;
  z-index: 2;
}

.pipeline-card-chart {
  width: 100%;
  min-height: 64px;
  height: 82px;
  margin-top: auto;
  display: flex;
  align-items: flex-end;
}

.pipeline-bars {
  width: 100%;
  height: 100%;
  min-height: 64px;
  display: flex;
  align-items: flex-end;
}

.pipeline-bar-slot {
  position: relative;
  flex: 1;
  height: 100%;
  overflow: hidden;
  padding: 0 1px;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  cursor: pointer;
}

.pipeline-bar {
  width: 100%;
  flex-shrink: 0;
  border-radius: 999px;
  transition:
    height .3s var(--ease-out),
    background .15s var(--ease-out);
}

/* Visitors-style "empty / no value" baseline */
.pipeline-bar.empty {
  height: 9.66667px;
  background: color-mix(in srgb, var(--green-2) 30%, transparent);
}

/* Real pipeline activity */
.pipeline-bar.active {
  background: var(--green-4);
}

.pipeline-bar-slot:hover .pipeline-bar.active {
  background: color-mix(in srgb, var(--green-4) 82%, black 0%);
}

.pipeline-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(24,25,37,.18);
}

.pipeline-modal {
  position: relative;
  width: 100%;
  max-width: 320px;
  overflow: hidden;
  border-radius: 20px;
  background: var(--background);
  box-shadow: var(--shadow-4);
}

.pipeline-modal-close {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 2;
  width: 30px;
  height: 30px;
  padding: 0;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-a1);
  color: var(--fg-2);
  cursor: pointer;
  transition: background .15s var(--ease-out), color .15s var(--ease-out);
}

.pipeline-modal-close:hover {
  background: var(--bg-a2);
  color: var(--fg-4);
}

.pipeline-modal-header {
  padding: 24px 24px 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
}

.pipeline-modal-subtitle {
  height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-a1);
  color: var(--fg-2);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
}

.pipeline-modal-title {
  margin: 0;
  color: var(--fg-4);
  font-size: 20px;
  line-height: 24px;
  font-weight: 500;
  text-align: center;
  text-wrap: balance;
}

.pipeline-modal-copy {
  max-width: 288px;
  margin: 0;
  color: var(--fg-3);
  font-size: 14px;
  line-height: 20px;
  text-align: center;
  text-wrap: balance;
}

.pipeline-modal-main {
  width: 100%;
  padding: 20px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.pipeline-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pipeline-field-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.pipeline-field-label {
  color: var(--fg-4);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
}

.pipeline-field-hint {
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
}

.pipeline-input-wrap {
  height: 44px;
  display: flex;
  align-items: center;
  overflow: hidden;
  border-radius: 12px;
  background: var(--bg-a1);
  box-shadow: inset 0 0 0 1px var(--bg-a1);
}

.pipeline-currency {
  padding-left: 14px;
  color: var(--fg-4);
  font-size: 18px;
  line-height: 24px;
  font-weight: 500;
}

.pipeline-input {
  width: 100%;
  height: 44px;
  padding: 0 14px 0 5px;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--fg-4);
  font-size: 18px;
  line-height: 24px;
  font-weight: 500;
}

.pipeline-input::placeholder {
  color: var(--fg-1);
}

.pipeline-formula {
  padding: 12px;
  border-radius: 12px;
  background: var(--bg-a1);
  color: var(--fg-3);
  font-size: 12px;
  line-height: 17px;
  text-align: center;
  text-wrap: balance;
}

.pipeline-formula strong {
  color: var(--fg-4);
  font-weight: 500;
}

.pipeline-example {
  margin: 0;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 17px;
  text-align: center;
  text-wrap: balance;
}

.pipeline-modal-actions {
  padding: 0 24px 24px;
}

.pipeline-primary-button {
  width: 100%;
  height: 44px;
  padding: 0 20px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--purple-4);
  color: #fff;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: opacity .15s var(--ease-out), transform .15s var(--ease-out);
}

.pipeline-primary-button:hover:not(:disabled) {
  opacity: .9;
}

.pipeline-primary-button:active:not(:disabled) {
  transform: scale(.99);
}

.pipeline-primary-button:disabled {
  background: var(--purple-2);
  color: #fff;
  cursor: not-allowed;
}

.bottom-wrap {
  position: fixed;
  z-index: 50;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  padding: 0 20px 16px;
  max-width: 100%;
}

.bottom-shell {
  width: 254.305px;
  height: 42px;
  min-height: 42px;
  overflow: hidden;
  border-radius: 20px;
  background: #14141f;
  box-shadow: var(--shadow-3);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}

.bottom-nav {
  height: 42px;
  padding: 4px;
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 4px;
}

.nav-item {
  position: relative;
  min-width: 36px;
  min-height: 36px;
  padding: 0 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #9192a1;
}

.nav-item.active {
  color: #eaeaeb;
}

.nav-item.live {
  color: #9580ff;
}

.nav-pill {
  position: absolute;
  inset: 0;
  border-radius: 999px;
  background: #333447;
}

.nav-content {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 4px;
}

@media (min-width: 768px) {
  .v-header-gradient {
    display: none;
  }
}

@media (max-width: 767px) {
  .cards {
    grid-template-columns: 1fr;
  }
}


/* ============================================================
 * Plain "Reporting" layout
 * ============================================================ */

.v-page { letter-spacing: normal; font-feature-settings: "kern" 1; background: #fff; }
.v-root { min-height: 100dvh; }
.v-main { padding: 0 0 48px; gap: 0; }

.pl-header {
  min-height: 72px;
  padding: 16px 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  border-bottom: 1px solid #e7e7ef;
}

.pl-title {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  color: #1f1f28;
  font-size: 24px;
  line-height: 32px;
  font-weight: 475;
  letter-spacing: -.01em;
}

.pl-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pl-control {
  height: 32px;
  padding: 0 10px 0 12px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: #fff;
  color: #1f1f28;
  font-size: 14px;
  line-height: 20px;
  font-weight: 475;
  cursor: pointer;
  box-shadow: 0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14;
  transition: background .15s ease-in-out;
}

.pl-control:hover { background: #f9f9fc; }
.pl-control-label { color: #1f1f28; font-weight: 550; }
.pl-control-value { color: #636370; font-weight: 400; }
.pl-control svg { color: #8e8e9c; }

.period-menu {
  border-radius: 10px;
  box-shadow: 0px 1px 2px 0px #20272c3d, 0px 2px 6px 2px #20272c14, 0px 2px 8px 0px #20272c14;
}
.period-menu-label { color: #8e8e9c; font-size: 12px; font-weight: 475; }
.period-menu-item { color: #1f1f28; font-weight: 400; }
.period-menu-item:hover { background: #f0f0f5; }
.period-menu-selected-dot { background: #5c67f4; }
.period-menu-separator { background: #e7e7ef; }

.pl-section {
  padding: 28px 28px 8px;
}

.pl-section + .pl-section { border-top: 1px solid #e7e7ef; margin-top: 28px; }

.pl-section-title {
  margin: 0 0 22px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #1f1f28;
  font-size: 16px;
  line-height: 24px;
  font-weight: 550;
}

.pl-section-title svg { color: #8e8e9c; }

/* Overview tiles */
.pl-tiles {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 28px 32px;
}

.pl-tile { min-width: 0; }

.pl-tile-label {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #636370;
  font-size: 13px;
  line-height: 18px;
  font-weight: 475;
}

.pl-tile-label svg { color: #adadb7; flex-shrink: 0; }

.pl-tile-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  margin-left: auto;
}

.pl-tile-dot.dot-purple { background: #6DCC93; }
.pl-tile-dot.dot-green { background: #00ab5f; }
.pl-tile-dot.dot-gray { background: #cdcddb; }

.pl-tile-value-row {
  margin-top: 10px;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
}

.pl-tile-value {
  color: #1f1f28;
  font-size: 28px;
  line-height: 34px;
  font-weight: 400;
  letter-spacing: -.01em;
}

.pl-tile-suffix {
  color: #636370;
  font-size: 14px;
  line-height: 20px;
}

.pl-tile .delta {
  height: 20px;
  padding: 0 6px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 475;
  align-self: center;
}

.delta-positive { background: #e2f9e8; color: #008046; }
.delta-neutral { background: #f0f0f5; color: #636370; }
.delta-negative { background: #ffebe9; color: #d1282d; }

/* Cards become flat Plain report blocks */
.v-container { max-width: none; padding-inline: 28px; }
.pl-section .v-container { padding-inline: 0; }

.cards {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 36px 48px;
}

.card {
  border-radius: 10px;
  background: #fff;
  box-shadow: 0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14;
}

.card-header { padding: 16px 18px 12px; }

.card-title {
  color: #1f1f28;
  font-size: 14px;
  line-height: 20px;
  font-weight: 550;
}

.card-title-muted { color: #636370; font-weight: 400; }

.badge,
.header-badge-button {
  height: 22px;
  padding: 0 8px;
  border-radius: 6px;
  background: #f0f0f5;
  color: #636370;
  font-weight: 475;
}

.mini-action {
  height: 26px;
  padding: 0 6px 0 10px;
  border-radius: 6px;
  background: #fff;
  color: #1f1f28;
  font-weight: 475;
  box-shadow: 0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14;
}

.mini-action:hover { background: #f9f9fc; }

.big-stat,
.visitors-sales-value,
.latest-replies-value,
.visitors-revenue-value {
  color: #1f1f28;
  font-size: 28px;
  line-height: 34px;
  font-weight: 400;
}

.visitors-sales-copy,
.stat-side-copy,
.latest-replies-copy { color: #636370; }

.visitors-stat-header-badge,
.intent-pill,
.best-opener-rate,
.latest-replies-badge {
  background: #e2f9e8;
  color: #008046;
  border-radius: 6px;
  font-weight: 475;
}

.campaign-progress-bg { background: #eef2ff; }
.action-copy { color: #1f1f28; font-size: 14px; }
.reddit-profile-row:hover { background: #f9f9fc; }
.reddit-profile-name { color: #1f1f28; font-size: 14px; font-weight: 475; }
.reddit-profile-meta { color: #636370; }

.best-opener-card { height: auto; min-height: 260px; }
.best-opener-quote { color: #1f1f28; font-size: 15px; line-height: 22px; font-weight: 400; max-width: 520px; }
.best-opener-meta { color: #8e8e9c; font-weight: 400; }
.best-opener-icon,
.empty-icon { border-color: #e7e7ef; color: #adadb7; }
.empty-text { color: #8e8e9c; font-weight: 400; }

@media (max-width: 767px) {
  .pl-header { padding: 14px 16px; flex-wrap: wrap; }
  .pl-section { padding: 22px 16px 4px; }
  .v-container { padding-inline: 16px; }
  .cards { grid-template-columns: 1fr; }
}


/* ============================================================
 * Plain report charts
 * ============================================================ */
.pl-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 40px 36px;
}

.pl-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 44px 48px;
}

.pl-report { min-width: 0; }

.pl-report-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pl-report-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #636370;
  font-size: 14px;
  line-height: 20px;
  font-weight: 475;
}

.pl-report-label svg { color: #adadb7; }

.pl-report-value-row {
  margin-top: 8px;
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.pl-report-value {
  color: #1f1f28;
  font-size: 28px;
  line-height: 34px;
  font-weight: 400;
}

.pl-report-suffix {
  color: #636370;
  font-size: 15px;
  line-height: 20px;
}

.pl-chart {
  position: relative;
  margin-top: 18px;
  user-select: none;
}

.pl-chart svg { display: block; width: 100%; overflow: visible; }

.pl-chart-empty {
  position: absolute;
  left: 0;
  right: 0;
  top: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: #636370;
  font-size: 14px;
  line-height: 20px;
  pointer-events: none;
}

.pl-chart-empty svg { width: 18px; height: 18px; color: #8e8e9c; }

.pl-chart-ticks {
  position: relative;
  height: 22px;
  margin-top: 8px;
  color: #636370;
  font-size: 13px;
  line-height: 18px;
}

.pl-chart-tick {
  position: absolute;
  top: 0;
  transform: translateX(-50%);
  white-space: nowrap;
}

.pl-chart-tooltip {
  position: absolute;
  z-index: 5;
  top: -6px;
  transform: translate(-50%, -100%);
  padding: 6px 9px;
  border-radius: 8px;
  background: #1f1f28;
  color: #fff;
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: 0px 1px 2px 0px #20272c3d, 0px 2px 6px 2px #20272c14;
}

.pl-chart-tooltip strong { font-weight: 550; }

/* Heatmap */
.pl-heat-legend {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #636370;
  font-size: 12px;
}

.pl-heat-legend i {
  width: 12px;
  height: 12px;
  border-radius: 3px;
  display: inline-block;
}

.pl-heat {
  margin-top: 18px;
  display: grid;
  grid-template-columns: repeat(24, minmax(0, 1fr)) 40px;
  gap: 4px;
  align-items: center;
}

.pl-heat-cell {
  aspect-ratio: 1 / 1;
  border-radius: 4px;
  box-shadow: inset 0 0 0 1px #e7e7ef;
}

.pl-heat-day {
  padding-left: 8px;
  color: #636370;
  font-size: 13px;
}

.pl-heat-hours {
  grid-column: 1 / span 24;
  display: flex;
  justify-content: space-between;
  color: #8e8e9c;
  font-size: 12px;
  margin-top: 4px;
}

@media (max-width: 1100px) {
  .pl-grid-3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (max-width: 767px) {
  .pl-grid-3, .pl-grid-2 { grid-template-columns: 1fr; }
}

/* ============================================================
 * Same look as Dashboard / Activity / Leads: centered column,
 * heavy black headings, grey pills, divided sections.
 * Charts keep the Bantico brand green (#6DCC93).
 * ============================================================ */
.v-page { color:#111; }
.v-main { max-width:1200px; margin:0 auto; padding:24px 40px 80px; }
.pl-header { min-height:auto; padding:16px 0 28px; border-bottom:0; align-items:flex-end; flex-wrap:wrap; }
.pl-title { color:#000; font-size:34px; line-height:40px; font-weight:700; letter-spacing:-.03em; }
.pl-title svg { display:none; }
.pl-control {
  height:40px;
  padding:0 16px;
  border-radius:999px;
  background:#f3f3f3;
  box-shadow:none;
  font-size:14px;
}
.pl-control:hover { background:#e8e8e8; }
.pl-control-label { color:#000; font-weight:600; }
.pl-control-value { color:#5e5e5e; }
.pl-control svg { color:#000; }
.period-menu { border-radius:12px; box-shadow:0 8px 28px rgba(0,0,0,.12); }
.period-menu-item { border-radius:8px; min-height:38px; color:#000; }
.period-menu-item:hover { background:#f3f3f3; }
.period-menu-selected-dot { background:#6DCC93; }

.pl-section { padding:36px 0 8px; }
.pl-section + .pl-section { margin-top:28px; border-top:1px solid #eeeeee; }
.pl-section-title { margin:0 0 24px; color:#000; font-size:22px; line-height:28px; font-weight:700; letter-spacing:-.02em; }
.pl-section-title svg { display:none; }

/* Number tiles in a grey summary box, like Activity's Summary */
.pl-grid-3 { padding:0; border-radius:0; background:transparent; gap:20px; }
.pl-grid-2 { gap:20px; }
.pl-grid-3 > .pl-report, .pl-grid-2 > .pl-report { background:#fff; border:1px solid #eee; border-radius:16px; padding:22px 22px 18px; }
.pl-report-value { font-size:34px; line-height:40px; font-weight:700; color:#000; }
.pl-report-label { font-weight:600; color:#000; font-size:15px; }
.pl-chart { margin-top:22px; }
.pl-chart-tick { font-size:12px; color:#8a8a8a; }
.pl-tile-label, .pl-report-label { color:#5e5e5e; font-size:14px; font-weight:500; }
.pl-tile-value, .pl-report-value { color:#000; font-size:30px; line-height:36px; font-weight:700; letter-spacing:-.02em; }
.pl-tile-suffix, .pl-report-suffix { color:#5e5e5e; }
.delta, .pl-tile .delta { border-radius:999px; padding:0 8px; font-weight:600; }
.delta-positive { background:#ecf8f1; color:#087a4b; }
.delta-neutral { background:#f1f1f1; color:#5f5f5f; }

/* Report blocks and cards: white, thin border, no heavy shadow */
.pl-report,
.card {
  border-radius:14px;
  background:#fff;
  box-shadow:none;
  border:1px solid #eeeeee;
}
.card-title { color:#000; font-size:16px; font-weight:700; }
.card-title-muted { color:#5e5e5e; font-weight:500; }
.badge, .header-badge-button, .visitors-stat-header-badge, .latest-replies-badge, .intent-pill, .best-opener-rate {
  border-radius:999px;
  padding:0 10px;
  font-weight:600;
}
.badge, .header-badge-button { background:#f3f3f3; color:#000; }
.mini-action { border-radius:999px; background:#f3f3f3; box-shadow:none; color:#000; font-weight:600; }
.mini-action:hover { background:#e8e8e8; }
.big-stat, .visitors-sales-value, .latest-replies-value, .visitors-revenue-value { color:#000; font-weight:700; }
.v-container { padding-inline:0; }
.cards { gap:24px; }

/* Brand color everywhere a chart or accent used purple */
.pl-tile-dot.dot-purple, .dot-purple { background:#6DCC93; }
.realtime-bar.hot { background:#6DCC93; }
.pipeline-bar.active { background:#6DCC93; }
.pipeline-primary-button { background:#000; border-radius:8px; }
.pipeline-primary-button:disabled { background:#cfcfcf; }
.intent-pill.purple { background:#ecf8f1; color:#087a4b; }

@media (max-width:767px) {
  .v-main { padding:16px 16px 60px; }
  .pl-title { font-size:28px; line-height:34px; }
}

/* ============================================================
 * Serus UI (same as Dashboard, Agents, Ask AI):
 * Geist, #fafafa canvas, white 32px cards with soft shadow,
 * brand purple charts, pill controls.
 * ============================================================ */
.v-page{background:#fafafa!important;color:#171717;font-family:"Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif!important;letter-spacing:normal;-webkit-font-smoothing:antialiased;}
.v-root{min-height:auto;}
.v-main{max-width:1280px;margin:0 auto;padding:24px 16px 80px;}
.pl-header{padding:8px 0 24px;border:0;align-items:center;}
.pl-title{color:#171717;font-size:28px;line-height:34px;font-weight:550;letter-spacing:-.5px;}
.pl-control{height:40px;padding:0 16px;border-radius:999px;background:#fff;color:#171717;box-shadow:0 1px 2px #0000000a,0 3px 6px -2px #0000000a;font-size:14px;}
.pl-control:hover{background:#f2f2f2;}
.pl-control-label{color:#171717;font-weight:500;}
.pl-control-value{color:#8f8f8f;font-weight:400;}
.pl-control svg{color:#8f8f8f;}
.period-menu{border-radius:16px;padding:4px;background:#fff;box-shadow:0 4px 6px -1px #0000001a,0 2px 4px -2px #0000001a,0 0 0 1px #1717171a;}
.period-menu-label{color:#8f8f8f;font-size:12px;font-weight:400;}
.period-menu-item{border-radius:12px;min-height:40px;color:#171717;font-weight:400;}
.period-menu-item:hover{background:#f2f2f2;}
.period-menu-selected-dot{background:#8b7bd2;}
.period-menu-separator{background:#f2f2f2;}

.pl-section{padding:24px 0 0;}
.pl-section + .pl-section{margin-top:16px;border-top:0;}
.pl-section-title{margin:0 0 14px;padding-left:4px;color:#171717;font-size:18px;line-height:24px;font-weight:550;letter-spacing:-.3px;}

.pl-grid-3,.pl-grid-2{gap:16px;}
.pl-grid-3 > .pl-report,.pl-grid-2 > .pl-report,.pl-report,.card{
  background:#fff;border:0!important;border-radius:32px;padding:20px 20px 16px;
  box-shadow:0 2px 2px #0000000a,0 8px 8px -8px #0000000a;
}
.card{padding:0;overflow:hidden;}
.card-header{padding:20px 20px 12px;}
.pl-report-label,.pl-tile-label{color:#666;font-size:14px;font-weight:500;}
.pl-report-label svg,.pl-tile-label svg{color:#c9c9c9;}
.pl-report-value,.pl-tile-value,.big-stat,.visitors-sales-value,.latest-replies-value,.visitors-revenue-value{
  color:#171717;font-size:32px;line-height:38px;font-weight:550;letter-spacing:-.8px;font-variant-numeric:tabular-nums;
}
.pl-report-suffix,.pl-tile-suffix{color:#8f8f8f;font-size:14px;}
.delta,.pl-tile .delta{height:22px;border-radius:999px;padding:0 8px;font-size:12px;font-weight:500;}
.delta-positive{background:#f6f2ff;color:#5e52ac;}
.delta-neutral{background:#f2f2f2;color:#666;}
.delta-negative{background:#fff0f0;color:#cb2a2f;}
.pl-chart{margin-top:20px;}
.pl-chart-tick{font-size:11px;color:#a8a8a8;}
.pl-chart-tooltip{top:-8px;padding:3px 8px;border-radius:6px;background:#fff;color:#171717;font-family:"Geist Mono",ui-monospace,Menlo,monospace;font-size:11px;font-weight:500;box-shadow:0 4px 12px rgba(15,23,42,.08),0 0 0 1px #0000000d;}
.pl-chart-tooltip strong{font-weight:600;}
.pl-chart-empty{color:#8f8f8f;}
.pl-heat-cell{border-radius:6px;box-shadow:none;}
.pl-heat-day,.pl-heat-legend{color:#8f8f8f;}
.pl-heat-hours{color:#a8a8a8;}

.card-title{color:#171717;font-size:16px;font-weight:550;}
.card-title-muted{color:#8f8f8f;font-weight:400;}
.badge,.header-badge-button,.mini-action{height:26px;border-radius:999px;padding:0 10px;background:#f2f2f2;color:#171717;box-shadow:none;font-weight:500;}
.mini-action:hover,.header-badge-button:hover{background:#ebebeb;}
.visitors-stat-header-badge,.latest-replies-badge,.intent-pill,.best-opener-rate,.intent-pill.purple{border-radius:999px;background:#f6f2ff;color:#5e52ac;font-weight:500;}
.intent-pill.neutral{background:#f2f2f2;color:#666;}
.lead-item,.reply-item,.reddit-profile-row{border-radius:16px;}
.lead-item:hover,.reply-item:hover,.reddit-profile-row:hover,.row:hover .row-bg{background:#f5f5f5;}
.lead-avatar,.reply-item-avatar,.reply-avatar{background:#f2f2f2;color:#666;}
.lead-name,.reply-item-name,.reddit-profile-name{color:#171717;font-weight:500;}
.lead-meta,.reply-item-copy,.reddit-profile-meta,.section-summary{color:#8f8f8f;}
.row-bg,.campaign-progress-bg{background:#f6f2ff;border-radius:12px;}
.row-name{color:#171717;}
.row-count{color:#8f8f8f;}
.pl-tile-dot.dot-purple,.dot-purple,.realtime-bar.hot,.pipeline-bar.active{background:#b8a4f8;}
.pipeline-bar.empty,.realtime-bar.cold{background:#f2f2f2;}
.pipeline-bar-slot:hover .pipeline-bar.active{background:#8b7bd2;}
.pipeline-modal{border-radius:32px;}
.pipeline-primary-button{background:#171717;border-radius:999px;}
.pipeline-primary-button:disabled{background:#d9d9d9;}
.empty-text{color:#8f8f8f;}
.cards{gap:16px;}
@media (max-width:767px){.v-main{padding:12px 12px 60px;}.pl-title{font-size:24px;line-height:30px;}.pl-report{border-radius:24px;}}

`;

const Chevron = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16" style={{ color: "var(--fg-2)", marginLeft: -2 }}>
    <path d="M4 9.5L8 13.5L12 9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M4 6.5L8 2.5L12 6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const InfoIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 16v-4M12 8h.01" />
  </svg>
);

const CaretDown = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m6 9 6 6 6-6" />
  </svg>
);

const InsightsIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true" style={{ color: "#636370" }}>
    <path d="M5 20V10M12 20V4M19 20v-7" />
  </svg>
);

const ArrowRight = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path d="M6 12L10 8L6 4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const Logo = () => (
  <svg className="logo" viewBox="0 0 32 32" fill="none">
    <path d="M16 3C27 3 31 10 31 16C31 22 27 29 16 29C5 29 1 22 1 16C1 10 5 3 16 3ZM15 9C11.134 9 8 12.134 8 16C8 19.866 11.134 23 15 23H17C20.866 23 24 19.866 24 16C24 12.134 20.866 9 17 9H15Z" fill="currentColor"/>
  </svg>
);

function Header() {
  return (
    <header className="v-header">
      <div className="v-header-blur"/>
      <div className="v-header-gradient"/>
      <div className="v-container v-header-inner">
        <div className="v-header-left">
          <a href="/dashboard"><Logo /></a>
          <button className="workspace-button">
            <span className="workspace-favicon">
           
            </span>
            <span>Bantico</span>
            <Chevron />
          </button>
        </div>

      </div>
    </header>
  );
}

const DashboardIcon = () => (
  <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
    <path d="M15 14H1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M15 10C10.5 10 12.5313 2 8 2C3.5 2 5.5 10 1 10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const PeopleIcon = () => (
  <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
    <path d="M8 15c3.866 0 7-3.134 7-7S11.866 1 8 1 1 4.134 1 8s3.134 7 7 7Z" stroke="currentColor" strokeWidth="1.5"/>
    <path d="M5.29 9.4c.31 1.21 1.41 2.1 2.71 2.1s2.4-.89 2.71-2.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
    <circle cx="5.55" cy="6.25" r="1.05" fill="currentColor"/>
    <circle cx="10.45" cy="6.25" r="1.05" fill="currentColor"/>
  </svg>
);

const PerformanceIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 16 16">
    <path d="M10.2703 6.48649L8.19668 10.4609M14.0541 10.8378H1.94595M12.9497 3.05026C10.2161.316581 5.78393.316581 3.05026 3.05026.316581 5.78391.316581 10.2161 3.05026 12.9497 5.78391 15.6834 10.2161 15.6834 12.9497 12.9497 15.6834 10.2161 15.6834 5.78393 12.9497 3.05026Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const FunnelIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 16 16">
    <path d="M1 15s1.5-2 3-2h4s2.5-2.5 4-2.5H15M4 13V3H8V13M4 3C2.5 3 1 1 1 1M8 3s2.5 2.5 4 2.5H15M12 5.5v5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const SettingsIcon = () => (
  <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
    <path d="M8 1c.437 0 .846.219 1.088.582l.432.648c.349.524.986.777 1.599.635l.533-.123c.45-.104.921.031 1.248.358.327.327.462.798.358 1.248l-.123.533c-.142.613.111 1.25.635 1.599l.648.432C14.781 7.154 15 7.563 15 8c0 .437-.219.846-.582 1.088l-.648.432c-.524.349-.777.986-.635 1.599l.123.533c.104.45-.031.921-.358 1.248-.327.327-.798.462-1.248.358l-.533-.123c-.613-.142-1.25.111-1.599.635l-.432.648C8.846 14.781 8.437 15 8 15c-.437 0-.846-.219-1.088-.582l-.432-.648c-.349-.524-.986-.777-1.599-.635l-.533.123c-.45.104-.921-.031-1.248-.358-.327-.327-.462-.798-.358-1.248l.123-.533c.142-.613-.111-1.25-.635-1.599l-.648-.432C1.219 8.846 1 8.437 1 8c0-.437.219-.846.582-1.088l.648-.432c.524-.349.777-.986.635-1.599l-.123-.533c-.104-.45.031-.921.358-1.248.327-.327.798-.462 1.248-.358l.533.123c.613.142 1.25-.111 1.599-.635l.432-.648C7.154 1.219 7.563 1 8 1Z" stroke="currentColor" strokeWidth="1.5"/>
    <circle cx="8" cy="8" r="2.081" stroke="currentColor" strokeWidth="1.5"/>
  </svg>
);

const GlobeIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 16 16">
    <path d="M8 15c3.866 0 7-3.134 7-7s-3.134-7-7-7M8 15c-3.866 0-7-3.134-7-7s3.134-7 7-7M8 15c-1.776 0-3.216-3.134-3.216-7S6.224 1 8 1M8 15c1.776 0 3.216-3.134 3.216-7S9.776 1 8 1M14.811 8H1.189" stroke="currentColor" strokeWidth="1.5"/>
  </svg>
);

function BottomNav() {
  const nav = [
    { icon: <DashboardIcon/>, active: true },
    { icon: <PeopleIcon/> },
    { icon: <PerformanceIcon/> },
    { icon: <FunnelIcon/> },
    { icon: <SettingsIcon/> },
    { icon: <GlobeIcon/>, live: true, count: "0" },
  ];

  return (
    <div className="bottom-wrap">
      <div className="bottom-shell">
        <nav className="bottom-nav">
          {nav.map((item, i) => (
            <a className={`nav-item ${item.active ? "active" : ""} ${item.live ? "live" : ""}`} href="#" key={i}>
              {item.active && <span className="nav-pill"/>}
              <span className="nav-content">
                {item.icon}
                {item.count && <span>{item.count}</span>}
              </span>
            </a>
          ))}
        </nav>
      </div>
    </div>
  );
}


type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

type InsightLead = {
  id: string;
  username: string;
  avatarUrl?: string;
  campaignId?: string;
  signal: string;
  whyTheyMatch: string;
  matchScore: number;
  outreachStatus: string;
  stage: string;
  foundAtMs: number;
  sentAtMs: number;
  updatedAtMs: number;
  // Multiple LinkedIn identities can refer to the same person/conversation.
  linkedinIdentityKeys?: string[];
};

type InsightCampaign = {
  id: string;
  name: string;
  status: string;
  active: boolean;
  leadsFound: number;
  dmsSent: number;
  replies: number;
  interested: number;
  meetings: number;
  automationFlowId?: string;
  automationFlowName?: string;
  openerMessageBody?: string;
};

type InsightMessage = {
  id: string;
  direction: "incoming" | "outgoing";
  text: string;
  createdAtMs: number;
};

type InsightChat = {
  id: string;
  username: string;
  avatarUrl?: string;
  intent: string;
  updatedAtMs: number;
  linkedinIdentityKeys?: string[];
};

type InsightPayment = {
  id: string;
  provider: string;
  status: string;
  amount: number;
  currency: string;
  paidAtMs: number;
};

type MetricItem = {
  label: string;
  value: string;
  delta: string;
  dot: string;
  tone: "positive" | "neutral" | "negative";
};

const ORGANISATION_ID_SESSION_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_SESSION_KEY = "bantico.signup.workspaceId";

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function readNumber(value: unknown) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  return 0;
}

function readMoneyNumber(value: unknown) {
  if (
    typeof value === "number" &&
    Number.isFinite(value)
  ) {
    return value;
  }

  if (
    typeof value === "string" &&
    value.trim()
  ) {
    const parsed =
      Number(
        value.replace(
          /[,$€£\s]/g,
          "",
        ),
      );

    return Number.isFinite(parsed)
      ? parsed
      : 0;
  }

  return 0;
}

function normalizePaymentAmount(
  data: Record<string, unknown>,
) {
  const major =
    readMoneyNumber(
      data.amountMajor ??
      data.amount_major ??
      data.revenue ??
      data.value,
    );

  if (major > 0) {
    return major;
  }

  const minor =
    readMoneyNumber(
      data.amountTotal ??
      data.amount_total ??
      data.amountReceived ??
      data.amount_received ??
      data.amountPaid ??
      data.amount_paid ??
      data.totalAmount ??
      data.total_amount,
    );

  if (minor > 0) {
    return minor / 100;
  }

  const raw =
    readMoneyNumber(
      data.amount,
    );

  if (
    raw > 0 &&
    (
      data.amountInCents === true ||
      data.amount_in_cents === true ||
      data.minorUnits === true ||
      data.minor_units === true
    )
  ) {
    return raw / 100;
  }

  return raw;
}

function isSuccessfulPaymentStatus(
  value: unknown,
) {
  const status =
    readString(value)
      .toLowerCase();

  return [
    "paid",
    "succeeded",
    "success",
    "completed",
    "complete",
    "captured",
    "settled",
  ].some(
    (candidate) =>
      status === candidate ||
      status.includes(
        candidate,
      ),
  );
}

function formatRevenue(
  amount: number,
  currency = "USD",
) {
  try {
    return new Intl.NumberFormat(
      "en-US",
      {
        style: "currency",
        currency:
          (currency || "USD")
            .toUpperCase(),
        maximumFractionDigits:
          Number.isInteger(amount)
            ? 0
            : 2,
      },
    ).format(amount);
  } catch {
    return `$${amount.toFixed(
      Number.isInteger(amount)
        ? 0
        : 2,
    )}`;
  }
}

function cleanWorkspaceId(value: unknown) {
  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
}

function normalizeRedditUsername(value: unknown) {
  return readString(value)
    .replace(/^https?:\/\/(?:www\.)?reddit\.com\/user\//i, "")
    .replace(/^\/?u\//i, "")
    .replace(/^@/, "")
    .replace(/\/+$/, "")
    .trim();
}

function normalizeAvatarUrl(value: unknown) {
  const raw = readString(value)
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&");

  if (!raw) return "";
  if (raw.startsWith("//")) return `https:${raw}`;
  if (/^http:\/\//i.test(raw)) {
    return raw.replace(/^http:\/\//i, "https://");
  }

  return raw;
}

function readRealRedditAvatar(
  data: Record<string, unknown>,
) {
  const candidates = [
    data.avatarUrl,
    data.avatar,
    data.profileImage,
    data.profileImageUrl,
    data.profilePicture,
    data.profilePictureUrl,
    data.participantPicture,
    data.iconImg,
    data.icon_img,
    data.snoovatarImg,
    data.snoovatar_img,
  ];

  for (const candidate of candidates) {
    const avatar =
      normalizeAvatarUrl(candidate);

    if (avatar) {
      return avatar;
    }
  }

  return "";
}

function toMillis(value: unknown): number {
  if (!value) return 0;

  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === "string") {
    const numeric = Number(value);

    if (Number.isFinite(numeric) && value.trim()) {
      return numeric < 10_000_000_000 ? numeric * 1000 : numeric;
    }

    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "object") {
    const timestamp = value as {
      seconds?: number;
      _seconds?: number;
      toMillis?: () => number;
      toDate?: () => Date;
    };

    if (typeof timestamp.toMillis === "function") {
      return timestamp.toMillis();
    }

    if (typeof timestamp.toDate === "function") {
      return timestamp.toDate().getTime();
    }

    const seconds = timestamp.seconds ?? timestamp._seconds;

    if (typeof seconds === "number") {
      return seconds * 1000;
    }
  }

  return 0;
}

function persistWorkspaceContext(
  context: BanticoWorkspaceContext,
) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_SESSION_KEY,
      context.organisationId,
    );
    window.sessionStorage.setItem(
      WORKSPACE_ID_SESSION_KEY,
      context.workspaceId,
    );
    window.localStorage.setItem(
      "banticoOrganisationId",
      context.organisationId,
    );
    window.localStorage.setItem(
      "organisationId",
      context.organisationId,
    );
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      context.workspaceId,
    );
    window.localStorage.setItem(
      "workspaceId",
      context.workspaceId,
    );
  } catch {
    // Storage should never block Insights.
  }
}

function readStoredWorkspaceContext(): BanticoWorkspaceContext {
  if (typeof window === "undefined") {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    const params =
      new URLSearchParams(window.location.search);

    organisationId =
      cleanWorkspaceId(params.get("organisationId")) ||
      cleanWorkspaceId(params.get("organizationId")) ||
      cleanWorkspaceId(
        window.sessionStorage.getItem(
          ORGANISATION_ID_SESSION_KEY,
        ),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem(
          "banticoOrganisationId",
        ),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem(
          "organisationId",
        ),
      );

    workspaceId =
      cleanWorkspaceId(params.get("workspaceId")) ||
      cleanWorkspaceId(params.get("workSpaceId")) ||
      cleanWorkspaceId(
        window.sessionStorage.getItem(
          WORKSPACE_ID_SESSION_KEY,
        ),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem(
          "bantico:selectedWorkspaceId",
        ),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem(
          "workspaceId",
        ),
      );
  } catch {
    // Ignore malformed browser storage.
  }

  return {
    organisationId,
    workspaceId,
  };
}

async function resolveWorkspaceContext(
  user: User,
): Promise<BanticoWorkspaceContext> {
  const stored = readStoredWorkspaceContext();

  if (
    stored.organisationId &&
    stored.workspaceId
  ) {
    const snapshot =
      await getDoc(
        doc(
          db,
          "Organisation",
          stored.organisationId,
          "WorkSpace",
          stored.workspaceId,
        ),
      );

    if (snapshot.exists()) {
      persistWorkspaceContext(stored);
      return stored;
    }
  }

  const organisations =
    await getDocs(
      query(
        collection(db, "Organisation"),
        where("ownerUid", "==", user.uid),
        limit(5),
      ),
    );

  for (
    const organisationDocument
    of organisations.docs
  ) {
    const organisationId =
      organisationDocument.id;

    const organisationData =
      organisationDocument.data() as Record<
        string,
        unknown
      >;

    const currentWorkspaceId =
      cleanWorkspaceId(
        organisationData.currentWorkspaceId,
      );

    if (currentWorkspaceId) {
      const snapshot =
        await getDoc(
          doc(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
            currentWorkspaceId,
          ),
        );

      if (snapshot.exists()) {
        const context = {
          organisationId,
          workspaceId: currentWorkspaceId,
        };

        persistWorkspaceContext(context);
        return context;
      }
    }

    const workspaces =
      await getDocs(
        query(
          collection(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
          ),
          where("ownerUid", "==", user.uid),
          limit(5),
        ),
      );

    if (!workspaces.empty) {
      const context = {
        organisationId,
        workspaceId:
          workspaces.docs[0].id,
      };

      persistWorkspaceContext(context);
      return context;
    }
  }

  throw new Error(
    "Your Bantico Organisation/WorkSpace could not be resolved.",
  );
}

function workspaceCollection(
  context: BanticoWorkspaceContext,
  name: string,
) {
  return collection(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
    name,
  );
}

function normalizeLeadStage(
  data: Record<string, unknown>,
) {
  const outreachStatus =
    readString(data.outreachStatus).toLowerCase();

  if (
    outreachStatus.includes("meeting") ||
    outreachStatus.includes("booked")
  ) {
    return "meeting";
  }

  if (
    outreachStatus.includes("interested") ||
    outreachStatus.includes("qualified") ||
    outreachStatus.includes("positive")
  ) {
    return "interested";
  }

  if (
    outreachStatus.includes("replied") ||
    outreachStatus.includes("reply")
  ) {
    return "replied";
  }

  if (outreachStatus === "sent") return "sent";
  if (outreachStatus === "sending") return "sending";

  const stage =
    (
      readString(data.stage) ||
      readString(data.relationshipStage)
    ).toLowerCase();

  if (
    stage.includes("meeting") ||
    stage.includes("booked")
  ) {
    return "meeting";
  }

  if (
    stage.includes("interested") ||
    stage.includes("qualified") ||
    stage.includes("positive")
  ) {
    return "interested";
  }

  if (
    stage.includes("replied") ||
    stage.includes("reply")
  ) {
    return "replied";
  }

  return "not_sent";
}

/*
 * A LinkedIn lead and its synced chat may use different identifiers:
 * provider ID, public handle, or a saved conversation ID. Index all the
 * stable identifiers rather than assuming that one provider ID matches.
 */
function linkedInIdentityKeys(data: Record<string, unknown>, chatDocId = "") {
  const platform = readString(data.platform || data.source).toLowerCase();
  const looksLinkedIn = platform === "linkedin" || Boolean(
    data.linkedinId || data.linkedinProviderId || data.linkedinPublicIdentifier ||
    data.linkedinProfileUrl || data.linkedinChatDocumentId || chatDocId
  );
  if (!looksLinkedIn) return [] as string[];

  const keys = new Set<string>();
  const add = (prefix: string, value: unknown) => {
    const id = readString(value).toLowerCase().trim();
    if (id) keys.add(`${prefix}:${id}`);
  };

  [
    data.linkedinId, data.linkedinProviderId, data.providerId, data.provider_id,
    data.participantId, data.publicIdentifier, data.linkedinPublicIdentifier,
    data.participantUsername,
  ].forEach((id) => add("li", id));

  [
    data.linkedinChatDocumentId, data.linkedinConversationDocumentId,
    data.banticoLinkedinConversationId, chatDocId,
  ].forEach((id) => add("lidoc", id));

  [
    data.unipileChatId, data.unipileConversationId,
    data.linkedinConversationId, data.chatId,
  ].forEach((id) => add("lichat", id));

  [data.linkedinProfileUrl, data.profileUrl, data.linkedinUrl].forEach((url) => {
    const match = readString(url).match(/linkedin\.com\/in\/([^/?#]+)/i);
    if (match) add("li", decodeURIComponent(match[1]));
  });

  return Array.from(keys);
}

function linkedInLeadKey(data: Record<string, unknown>) {
  return linkedInIdentityKeys(data).find((key) => key.startsWith("li:")) || "";
}

function insightLeadIdentityKeys(lead: InsightLead): string[] {
  return Array.from(new Set([
    lead.username.toLowerCase(),
    ...(lead.linkedinIdentityKeys || []),
  ]));
}

function mapLead(
  id: string,
  data: Record<string, unknown>,
): InsightLead {
  return {
    id,
    username:
      normalizeRedditUsername(
        data.redditUsername ||
        data.username,
      ) ||
      linkedInLeadKey(data) ||
      normalizeRedditUsername(data.displayName),
    avatarUrl:
      readRealRedditAvatar(data) ||
      undefined,
    linkedinIdentityKeys: linkedInIdentityKeys(data),
    campaignId:
      readString(data.campaignId) ||
      undefined,
    signal:
      readString(data.signal),
    whyTheyMatch:
      readString(data.whyTheyMatch),
    matchScore:
      readNumber(data.matchScore),
    outreachStatus:
      readString(data.outreachStatus)
        .toLowerCase() ||
      "not_started",
    stage:
      normalizeLeadStage(data),
    foundAtMs:
      toMillis(data.lastFoundAt) ||
      toMillis(data.createdAt) ||
      toMillis(data.updatedAt),
    sentAtMs: (() => {
      // Use the first real contact, not the latest manually sent follow-up.
      // Otherwise a reply to an accepted connection note gets discarded.
      const timestamps = [
        data.outreachSentAt,
        data.linkedinInviteSentAt,
        data.manualConnectionRequestSentAt,
        data.linkedinFirstMessageSentAt,
        data.postAcceptanceMessageSentAt,
      ].map(toMillis).filter((ms) => ms > 0);
      return timestamps.length ? Math.min(...timestamps) : 0;
    })(),
    updatedAtMs:
      toMillis(data.updatedAt) ||
      toMillis(data.lastFoundAt) ||
      toMillis(data.createdAt),
  };
}

function mapCampaign(
  id: string,
  data: Record<string, unknown>,
): InsightCampaign {
  const nestedOpener =
    data.openerMessage &&
    typeof data.openerMessage === "object"
      ? data.openerMessage as Record<string, unknown>
      : {};

  return {
    id,
    name:
      readString(data.name) ||
      readString(data.campaignName) ||
      "Untitled campaign",
    status:
      readString(data.status).toLowerCase(),
    active:
      data.active === true ||
      readString(data.status).toLowerCase() === "active" ||
      readString(data.status).toLowerCase() === "running" ||
      readString(data.status).toLowerCase() === "live",
    leadsFound:
      readNumber(
        data.leadsFound ??
        data.leads
      ),
    dmsSent:
      readNumber(
        data.dmsSent ??
        data.sent
      ),
    replies:
      readNumber(data.replies),
    interested:
      readNumber(
        data.interested ??
        data.positiveReplies
      ),
    meetings:
      readNumber(data.meetings),
    automationFlowId:
      readString(data.automationFlowId) ||
      undefined,
    automationFlowName:
      readString(data.automationFlowName) ||
      undefined,
    openerMessageBody:
      readString(data.openerMessageBody) ||
      readString(nestedOpener.body) ||
      undefined,
  };
}

function mapChat(
  id: string,
  data: Record<string, unknown>,
): InsightChat {
  return {
    id,
    username:
      normalizeRedditUsername(
        data.participantUsername ||
        data.redditUsername ||
        data.username ||
        data.participantName,
      ),
    avatarUrl:
      readRealRedditAvatar(data) ||
      undefined,
    intent:
      (
        readString(data.intent) ||
        readString(data.intentLabel) ||
        readString(data.replyIntent) ||
        readString(data.classification) ||
        readString(data.status)
      ).toLowerCase(),
    updatedAtMs:
      toMillis(data.lastMessageAt) ||
      toMillis(data.updatedAt) ||
      toMillis(data.syncedAt) ||
      toMillis(data.createdAt),
  };
}

function mapMessage(
  id: string,
  data: Record<string, unknown>,
): InsightMessage | null {
  const text =
    readString(data.message) ||
    readString(data.text) ||
    readString(data.body) ||
    readString(data.content);

  if (!text) return null;

  const direction =
    readString(data.direction).toLowerCase();

  const outgoing =
    direction === "outgoing" ||
    direction === "sent" ||
    direction === "outbound" ||
    data.isSender === true ||
    data.isIncoming === false ||
    data.incoming === false ||
    data.isMine === true ||
    data.fromMe === true;

  return {
    id,
    direction:
      outgoing ? "outgoing" : "incoming",
    text,
    createdAtMs:
      toMillis(data.sentAt) ||
      toMillis(data.createdAt) ||
      toMillis(data.timestamp) ||
      toMillis(data.updatedAt),
  };
}


function classifyIncomingReplyInterest(
  messages: InsightMessage[],
): "interested" | "negative" | "neutral" {
  const replyText = messages
    .filter(
      (message) =>
        message.direction === "incoming",
    )
    .map((message) => message.text)
    .join("\n")
    .toLowerCase()
    .replace(/[’‘]/g, "'");

  if (!replyText) {
    return "neutral";
  }

  /*
   * Explicit rejection / disqualification wins.
   * This prevents text such as "not interested" from matching
   * the positive word "interested".
   */
  const negative = [
    /\bno thanks\b/,
    /\bnot interested\b/,
    /\bdon't need\b/,
    /\bdo not need\b/,
    /\bnot looking\b/,
    /\bstop messaging\b/,
    /\bleave me alone\b/,
    /\b(stopped|closed|shut down|ended)\b.{0,40}\b(business|store|company|brand)\b/,
    /\b(business|store|company|brand)\b.{0,40}\b(stopped|closed|shut down|ended)\b/,
    /\b(looking|trying)\b.{0,24}\b(job|work)\b/,
    /\b(debt|debts|bankrupt|bankruptcy)\b/,
  ].some((pattern) =>
    pattern.test(replyText),
  );

  if (negative) {
    return "negative";
  }

  const interested = [
    /\byes sure\b/,
    /\b(interested|sounds good|sure|definitely)\b/,
    /\b(yes|yeah|yep)\b/,
    /\bdepends\b/,
    /\btell me more\b/,
    /\bwhat kind of help\b/,
    /\bwhat are you proposing\b/,
    /\bwhat do you offer\b/,
    /\bhow (does|would) (it|this) work\b/,
    /\bhow can you help\b/,
    /\b(price|pricing|how much|cost|demo|meeting|book a call)\b/,
    /\b(i'd|i would) (like|try|be interested|be willing)\b/,
  ].some((pattern) =>
    pattern.test(replyText),
  );

  return interested
    ? "interested"
    : "neutral";
}


function mapPayment(
  id: string,
  data: Record<string, unknown>,
): InsightPayment | null {
  const status =
    readString(
      data.status ??
      data.paymentStatus ??
      data.payment_status,
    ).toLowerCase();

  if (
    !isSuccessfulPaymentStatus(
      status,
    )
  ) {
    return null;
  }

  const amount =
    normalizePaymentAmount(
      data,
    );

  const paidAtMs =
    toMillis(
      data.paidAt ??
      data.paid_at ??
      data.succeededAt ??
      data.succeeded_at ??
      data.completedAt ??
      data.completed_at ??
      data.createdAt ??
      data.created_at ??
      data.timestamp ??
      data.updatedAt,
    );

  if (
    amount <= 0 ||
    paidAtMs <= 0
  ) {
    return null;
  }

  return {
    id,
    provider:
      readString(
        data.provider ??
        data.paymentProvider ??
        data.payment_provider,
      ).toLowerCase() ||
      "payment",
    status,
    amount,
    currency:
      readString(
        data.currency,
      ).toUpperCase() ||
      "USD",
    paidAtMs,
  };
}

function getPeriodRange(period: string) {
  const now = new Date();
  const end = now.getTime();

  if (period === "All time") {
    return {
      start: 0,
      end,
      previousStart: 0,
      previousEnd: 0,
    };
  }

  const startOfDay =
    new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    );

  let start = startOfDay.getTime();

  if (period === "Yesterday") {
    const yesterdayStart =
      startOfDay.getTime() -
      24 * 60 * 60 * 1000;

    return {
      start: yesterdayStart,
      end: startOfDay.getTime(),
      previousStart:
        yesterdayStart -
        24 * 60 * 60 * 1000,
      previousEnd: yesterdayStart,
    };
  }

  if (period === "This week") {
    const offset =
      (startOfDay.getDay() + 6) % 7;

    start =
      startOfDay.getTime() -
      offset * 24 * 60 * 60 * 1000;
  } else if (period === "This month") {
    start =
      new Date(
        now.getFullYear(),
        now.getMonth(),
        1,
      ).getTime();
  } else if (period === "This year") {
    start =
      new Date(
        now.getFullYear(),
        0,
        1,
      ).getTime();
  } else if (period === "7 days") {
    start =
      end -
      7 * 24 * 60 * 60 * 1000;
  } else if (period === "30 days") {
    start =
      end -
      30 * 24 * 60 * 60 * 1000;
  } else if (period === "6 months") {
    const date = new Date(now);
    date.setMonth(date.getMonth() - 6);
    start = date.getTime();
  } else if (period === "12 months") {
    const date = new Date(now);
    date.setFullYear(date.getFullYear() - 1);
    start = date.getTime();
  }

  const duration =
    Math.max(1, end - start);

  return {
    start,
    end,
    previousStart:
      Math.max(0, start - duration),
    previousEnd: start,
  };
}

function isInRange(
  timestamp: number,
  start: number,
  end: number,
) {
  return (
    timestamp > 0 &&
    timestamp >= start &&
    timestamp < end
  );
}

function percentage(
  numerator: number,
  denominator: number,
) {
  if (denominator <= 0) return 0;
  return (numerator / denominator) * 100;
}

function formatPercent(value: number) {
  if (!Number.isFinite(value)) return "0%";

  const rounded =
    Math.round(value * 10) / 10;

  return `${rounded}%`;
}

function formatDelta(
  current: number,
  previous: number,
) {
  if (previous <= 0) {
    if (current <= 0) {
      return {
        text: "0%",
        tone: "neutral" as const,
      };
    }

    return {
      text: "New",
      tone: "positive" as const,
    };
  }

  const change =
    ((current - previous) / previous) * 100;

  const rounded =
    Math.round(change);

  return {
    text:
      change > 0
        ? `+${rounded}%`
        : `${rounded}%`,
    tone:
      change > 0
        ? ("positive" as const)
        : change < 0
          ? ("negative" as const)
          : ("neutral" as const),
  };
}

function shorten(
  value: string,
  max = 56,
) {
  const clean =
    value.replace(/\s+/g, " ").trim();

  if (clean.length <= max) return clean;

  return `${clean.slice(0, max - 1)}…`;
}

function Card({
  children,
  className = "",
}:{
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`card ${className}`}>
      {children}
    </div>
  );
}

function Metrics({
  metrics,
  suffix,
}:{
  metrics: MetricItem[];
  suffix: string;
}) {
  return (
    <div className="pl-tiles">
      {metrics.map(({ label, value, delta, dot, tone }) => (
        <div className="pl-tile" key={label}>
          <div className="pl-tile-label">
            <span>{label}</span>
            <InfoIcon />
            {dot ? <span className={`pl-tile-dot dot-${dot}`} aria-hidden="true" /> : null}
          </div>

          <div className="pl-tile-value-row">
            <span className="pl-tile-value">{value}</span>
            <span className="pl-tile-suffix">{suffix}</span>
            {delta ? <span className={`delta delta-${tone}`}>{delta}</span> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

function CampaignAudienceStack({
  people,
}:{
  people:{
    username:string;
    avatarUrl?:string;
  }[];
}) {
  const visible = people
    .filter((person) => person.username)
    .slice(0, 3);

  return (
    <span
      className="campaign-audience-stack"
      aria-label={`${people.length} target profiles`}
    >
      {visible.map((person, index) => (
        <img
          key={person.username}
          className="campaign-audience-avatar"
          src={
            person.avatarUrl ||
            `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${index % 8}.png`
          }
          alt={`u/${person.username}`}
          title={`u/${person.username}`}
          referrerPolicy="no-referrer"
          loading="lazy"
          decoding="async"
        />
      ))}
    </span>
  );
}

function ActiveCampaignsCard({
  campaigns,
  leads,
}:{
  campaigns: InsightCampaign[];
  leads: InsightLead[];
}) {
  const activeCampaigns =
    campaigns.filter(
      (campaign) =>
        campaign.active,
    );

  return (
    <Card>
      <div className="card-header">
        <div className="card-title">
          <span>
            <span>{activeCampaigns.length}</span>{" "}
            {activeCampaigns.length === 1
              ? "campaign"
              : "campaigns"}
          </span>
          <span className="card-title-muted">
            running now
          </span>
        </div>

        <Link
          href="/campaigns"
          className="mini-action"
        >
          View campaigns <ArrowRight/>
        </Link>
      </div>

      <div className="campaign-list">
        {activeCampaigns.length === 0 ? (
          <div
            style={{
              padding: "8px 14px 16px",
              color: "var(--fg-2)",
              fontSize: "13px",
            }}
          >
            No campaigns are running.
          </div>
        ) : (
          activeCampaigns
            .slice(0, 3)
            .map((campaign) => {
              const campaignLeads =
                leads
                  .filter(
                    (lead) =>
                      lead.campaignId ===
                      campaign.id,
                  )
                  .map((lead) => ({
                    username:
                      lead.username,
                    avatarUrl:
                      lead.avatarUrl,
                  }));

              const progress =
                campaign.leadsFound > 0
                  ? Math.max(
                      1,
                      Math.min(
                        100,
                        (
                          campaign.dmsSent /
                          campaign.leadsFound
                        ) * 100,
                      ),
                    )
                  : 1;

              return (
                <Link
                  href="/campaigns"
                  className="campaign-progress-row"
                  key={campaign.id}
                >
                  <span
                    className="campaign-progress-bg"
                    style={{
                      width: `${progress}%`,
                    }}
                    aria-hidden="true"
                  />

                  <span className="campaign-progress-inner">
                    <CampaignAudienceStack
                      people={campaignLeads}
                    />

                    <span className="action-copy">
                      {campaign.name}
                    </span>

                    <span className="intent-pill">
                      Running
                    </span>
                  </span>
                </Link>
              );
            })
        )}
      </div>
    </Card>
  );
}

function PerformanceStatCard({
  title,
  value,
  detail,
  period = "Last 7 days",
}:{
  title:string;
  value:string;
  detail:string;
  period?:string;
}) {
  return (
    <Card>
      <div className="card-header">
        <div className="card-title">
          {title}
        </div>
        <span className="badge">
          {period}
        </span>
      </div>

      <div className="stat-card-content">
        <div>
          <div className="big-stat">
            {value}
          </div>

          <div
            style={{
              marginTop: "4px",
              color: "var(--fg-2)",
              fontSize: "13px",
              lineHeight: "17px",
            }}
          >
            {detail}
          </div>
        </div>
      </div>
    </Card>
  );
}

function InterestedLeadsCard({
  rows,
  period,
}:{
  rows: {
    name: string;
    leads: number;
    replies: number;
    rate: number;
  }[];
  period: string;
}) {
  return (
    <Card>
      <div className="card-header">
        <div className="card-title">
          Top flows
        </div>
        <span className="badge">
          {period}
        </span>
      </div>

      <div className="reddit-profile-list">
        {rows.length ? (
          rows.slice(0, 4).map(
            (flow) => (
              <div
                className="reddit-profile-row"
                key={flow.name}
              >
                <div className="reddit-profile-main">
                  <div className="reddit-profile-name">
                    {flow.name}
                  </div>

                  <div className="reddit-profile-meta">
                    {flow.leads} leads ·{" "}
                    {flow.replies} replies
                  </div>
                </div>

                <div className="reddit-profile-side">
                  <span className="intent-pill">
                    {formatPercent(
                      flow.rate,
                    )} RR
                  </span>
                </div>
              </div>
            ),
          )
        ) : (
          <div
            style={{
              padding: "8px 10px 16px",
              color: "var(--fg-2)",
              fontSize: "13px",
            }}
          >
            No flow performance yet.
          </div>
        )}
      </div>
    </Card>
  );
}

function ActiveConversationsCard({
  replies,
  interested,
}:{
  replies: number;
  interested: number;
}) {
  const rate =
    percentage(
      interested,
      replies,
    );

  return (
    <Card>
      <div className="card-header">
        <div className="card-title">
          Replies → Interested
        </div>

        <span className="visitors-stat-header-badge">
          {formatPercent(rate)} CR
        </span>
      </div>

      <div className="visitors-sales-content">
        <div className="visitors-sales-row">
          <span className="visitors-sales-value">
            {formatPercent(rate)}
          </span>

          <span className="visitors-sales-copy">
            {interested} of {replies} replies became interested
          </span>
        </div>
      </div>
    </Card>
  );
}

function LatestRepliesCard({
  body,
  rate,
  campaignName,
}:{
  body: string;
  rate: number;
  campaignName: string;
}) {
  return (
    <Card className="best-opener-card full">
      <div className="best-opener-header">
        <div className="card-title">
          Best-performing opener
        </div>
      </div>

      <div className="best-opener-content">
        <div className="best-opener-center">
          <div
            className="best-opener-icon"
            aria-hidden="true"
          >
            <svg
              width="20"
              height="20"
              fill="none"
              viewBox="0 0 16 16"
            >
              <path
                d="M7.18034 1V2.15881M11.5505 2.81027L10.7311 3.62967M3.62959 10.7311L2.81018 11.5505M2.15881 7.18034H1M3.62959 3.62959L2.81018 2.81018M9.60341 14.7519L6.71743 7.21634C6.59792 6.90423 6.90423 6.59792 7.21634 6.71743L14.7519 9.60341C15.0512 9.71806 15.0887 10.1265 14.8151 10.2937L12.0883 11.9601C12.036 11.992 11.992 12.036 11.9601 12.0883L10.2937 14.8151C10.1265 15.0887 9.71806 15.0512 9.60341 14.7519Z"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>

          <div className="best-opener-quote">
            {body ||
              "No outreach opener has performance data yet."}
          </div>

          {body ? (
            <span className="best-opener-rate">
              {formatPercent(rate)} RR
            </span>
          ) : null}

          <div className="best-opener-meta">
            {campaignName
              ? `Used in ${campaignName}`
              : "Performance appears after replies"}
          </div>
        </div>
      </div>
    </Card>
  );
}

type ChartGranularity = "Hourly" | "Daily" | "Weekly" | "Monthly";

type ChartBucket = {
  startMs: number;
  endMs: number;
  value: number;
};

const DAY_MS = 86_400_000;

function startOfLocalDay(ms: number) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function buildBuckets(
  timestamps: number[],
  startMs: number,
  endMs: number,
  granularity: ChartGranularity,
): ChartBucket[] {
  const buckets: ChartBucket[] = [];
  let cursor =
    granularity === "Hourly"
      ? Math.floor(startMs / 3_600_000) * 3_600_000
      : granularity === "Monthly"
        ? new Date(new Date(startMs).getFullYear(), new Date(startMs).getMonth(), 1).getTime()
        : startOfLocalDay(startMs);

  if (granularity === "Weekly") {
    const day = (new Date(cursor).getDay() + 6) % 7; // Monday start
    cursor -= day * DAY_MS;
  }

  let guard = 0;
  while (cursor < endMs && guard < 400) {
    const next =
      granularity === "Hourly"
        ? cursor + 3_600_000
        : granularity === "Daily"
          ? startOfLocalDay(cursor + DAY_MS + 3_600_000)
          : granularity === "Weekly"
            ? startOfLocalDay(cursor + 7 * DAY_MS + 3_600_000)
            : new Date(new Date(cursor).getFullYear(), new Date(cursor).getMonth() + 1, 1).getTime();
    buckets.push({ startMs: cursor, endMs: next, value: 0 });
    cursor = next;
    guard += 1;
  }

  timestamps.forEach((ms) => {
    if (!ms) return;
    const bucket = buckets.find((b) => ms >= b.startMs && ms < b.endMs);
    if (bucket) bucket.value += 1;
  });

  return buckets;
}

function bucketLabel(ms: number, granularity: ChartGranularity) {
  const date = new Date(ms);
  if (granularity === "Hourly") {
    return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
  }
  if (granularity === "Monthly") {
    return new Intl.DateTimeFormat(undefined, { month: "short", year: "2-digit" }).format(date);
  }
  if (startOfLocalDay(ms) === startOfLocalDay(Date.now())) return "Today";
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(date);
}

const GhostIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 20V10a7 7 0 0 1 14 0v10l-2.3-1.6L14.3 20 12 18.4 9.7 20l-2.4-1.6Z" />
    <path d="M9.5 10.5h.01M14.5 10.5h.01" />
  </svg>
);

function PlainChart({
  buckets,
  granularity,
  height = 210,
}: {
  buckets: ChartBucket[];
  granularity: ChartGranularity;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(0, ...buckets.map((b) => b.value));
  const empty = max === 0;
  const n = Math.max(1, buckets.length);
  const tickCount = Math.min(n, 4);
  const tickIndexes = Array.from({ length: tickCount }, (_, i) =>
    tickCount === 1 ? 0 : Math.round(((n - 1) * (i + 0.5)) / tickCount),
  );
  if (n > 1 && !tickIndexes.includes(n - 1)) tickIndexes[tickIndexes.length - 1] = n - 1;

  const slot = 100 / n;
  const barWidth = Math.max(0.6, slot * (n > 40 ? 0.72 : 0.78));

  return (
    <div className="pl-chart" onMouseLeave={() => setHover(null)}>
      <svg
        viewBox={`0 0 100 ${height}`}
        preserveAspectRatio="none"
        style={{ height }}
        role="img"
        aria-label="Chart"
      >
        {tickIndexes.map((index) => {
          const x = slot * index + slot / 2;
          return (
            <line
              key={`grid-${index}`}
              x1={x}
              x2={x}
              y1={0}
              y2={height}
              stroke="#f2f2f2"
              strokeWidth={1}
              strokeDasharray="3 4"
              vectorEffect="non-scaling-stroke"
            />
          );
        })}

        <line
          x1={0}
          x2={100}
          y1={height - 0.5}
          y2={height - 0.5}
          stroke={empty ? "#e1d8fd" : "#ebebeb"}
          strokeWidth={empty ? 2 : 1}
          vectorEffect="non-scaling-stroke"
        />

        {!empty
          ? buckets.map((bucket, index) => {
              const h = bucket.value === 0 ? 0 : Math.max(3, (bucket.value / max) * (height - 12));
              const x = slot * index + slot / 2 - barWidth / 2;
              return (
                <g key={bucket.startMs}>
                  <rect
                    x={slot * index}
                    y={0}
                    width={slot}
                    height={height}
                    fill="transparent"
                    onMouseEnter={() => setHover(index)}
                  />
                  <rect
                    x={x}
                    y={height - 4}
                    width={barWidth}
                    height={4}
                    rx={Math.min(barWidth / 2, 0.5)}
                    ry={2}
                    fill={hover === index ? "#e1d8fd" : "#f2f2f2"}
                    style={{ pointerEvents: "none" }}
                  />
                  {h > 0 ? (
                    <rect
                      x={x}
                      y={height - h}
                      width={barWidth}
                      height={h}
                      rx={Math.min(barWidth / 2, 0.5)}
                      ry={4}
                      fill={hover === index ? "#8b7bd2" : "#b8a4f8"}
                      style={{ transition: "fill .15s ease-in-out", pointerEvents: "none" }}
                    />
                  ) : null}
                </g>
              );
            })
          : null}
      </svg>

      {empty ? (
        <div className="pl-chart-empty">
          <GhostIcon />
          No data
        </div>
      ) : null}

      {hover !== null && buckets[hover] ? (
        <div
          className="pl-chart-tooltip"
          style={{ left: `${slot * hover + slot / 2}%` }}
        >
          {bucketLabel(buckets[hover].startMs, granularity)} · <strong>{buckets[hover].value}</strong>
        </div>
      ) : null}

      <div className="pl-chart-ticks" aria-hidden="true">
        {tickIndexes.map((index) =>
          buckets[index] ? (
            <span
              key={`tick-${index}`}
              className="pl-chart-tick"
              style={{ left: `${slot * index + slot / 2}%` }}
            >
              {bucketLabel(buckets[index].startMs, granularity)}
            </span>
          ) : null,
        )}
      </div>
    </div>
  );
}

function PlainReport({
  label,
  hint,
  value,
  suffix,
  delta,
  tone,
  children,
}: {
  label: string;
  hint: string;
  value: string;
  suffix: string;
  delta?: string;
  tone?: "positive" | "neutral" | "negative";
  children: React.ReactNode;
}) {
  return (
    <div className="pl-report">
      <div className="pl-report-head">
        <span className="pl-report-label" title={hint}>
          {label}
          <InfoIcon />
        </span>
        {delta ? <span className={`delta delta-${tone || "neutral"}`}>{delta}</span> : null}
      </div>
      <div className="pl-report-value-row">
        <span className="pl-report-value">{value}</span>
        <span className="pl-report-suffix">{suffix}</span>
      </div>
      {children}
    </div>
  );
}

const HEAT_COLORS = ["#f2f2f2", "#f6f2ff", "#e1d8fd", "#cdbefa", "#b8a4f8", "#8b7bd2"];
const HEAT_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function PlainHeatmap({ timestamps }: { timestamps: number[] }) {
  const grid = HEAT_DAYS.map(() => Array.from({ length: 24 }, () => 0));
  timestamps.forEach((ms) => {
    if (!ms) return;
    const d = new Date(ms);
    grid[(d.getDay() + 6) % 7][d.getHours()] += 1;
  });
  const max = Math.max(0, ...grid.flat());

  return (
    <div className="pl-heat" role="img" aria-label="Reply volume by time and day">
      {grid.map((row, dayIndex) => (
        <React.Fragment key={HEAT_DAYS[dayIndex]}>
          {row.map((count, hour) => {
            const level = max === 0 || count === 0 ? 0 : Math.min(5, Math.ceil((count / max) * 5));
            return (
              <span
                key={hour}
                className="pl-heat-cell"
                style={{ background: HEAT_COLORS[level] }}
                title={`${HEAT_DAYS[dayIndex]} ${String(hour).padStart(2, "0")}:00 · ${count}`}
              />
            );
          })}
          <span className="pl-heat-day">{HEAT_DAYS[dayIndex]}</span>
        </React.Fragment>
      ))}
      <div className="pl-heat-hours" aria-hidden="true">
        <span>00:00</span>
        <span>06:00</span>
        <span>12:00</span>
        <span>18:00</span>
        <span>23:00</span>
      </div>
    </div>
  );
}

export default function BanticoInsights() {
  const [period, setPeriod] =
    useState("30 days");
  const [periodOpen, setPeriodOpen] =
    useState(false);
  const [granularity, setGranularity] =
    useState<ChartGranularity>("Daily");
  const [granularityOpen, setGranularityOpen] =
    useState(false);

  const [
    workspaceContext,
    setWorkspaceContext,
  ] = useState<
    BanticoWorkspaceContext | null
  >(null);

  const [leads, setLeads] =
    useState<InsightLead[]>([]);

  const [campaigns, setCampaigns] =
    useState<InsightCampaign[]>([]);

  const [chats, setChats] =
    useState<InsightChat[]>([]);

  const [linkedinChats, setLinkedinChats] =
    useState<InsightChat[]>([]);

  const [linkedinMessagesByKey, setLinkedinMessagesByKey] =
    useState<Record<string, InsightMessage[]>>({});

  const workspaceFromApp = useWorkspace();

  const [payments, setPayments] =
    useState<InsightPayment[]>([]);

  const [
    messagesByUsername,
    setMessagesByUsername,
  ] = useState<
    Record<string, InsightMessage[]>
  >({});

  const [
    relationshipStages,
    setRelationshipStages,
  ] = useState<
    Record<string, string>
  >({});

  const periodGroups = [
    [
      "Today",
      "Yesterday",
      "This week",
      "This month",
      "This year",
    ],
    [
      "7 days",
      "30 days",
      "6 months",
      "12 months",
    ],
    ["All time"],
  ];

  useEffect(() => {
    let cancelled = false;

    const unsubscribe =
      onAuthStateChanged(
        auth,
        (user) => {
          if (!user) {
            setWorkspaceContext(null);
            setLeads([]);
            setCampaigns([]);
            setChats([]);
            setPayments([]);
            setMessagesByUsername({});
            setRelationshipStages({});
            return;
          }

          const appOrganisationId = cleanWorkspaceId(
            workspaceFromApp?.organisationId,
          );
          const appWorkspaceId = cleanWorkspaceId(
            workspaceFromApp?.workspaceId,
          );

          /* Use the workspace selected in the app (e.g. an admin viewing a customer base). */
          void (
            appOrganisationId && appWorkspaceId
              ? Promise.resolve({
                  organisationId: appOrganisationId,
                  workspaceId: appWorkspaceId,
                })
              : resolveWorkspaceContext(user)
          )
            .then((context) => {
              if (cancelled) return;
              setWorkspaceContext(
                context,
              );
            })
            .catch((error) => {
              if (cancelled) return;

              console.error(
                "Could not resolve Insights workspace:",
                error,
              );
            });
        },
      );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [workspaceFromApp?.organisationId, workspaceFromApp?.workspaceId]);

  /*
   * Firestore is realtime, but Reddit replies must first be pulled from
   * Zernio. While Insights is visible, sync every 5 seconds and let the
   * Firestore onSnapshot listeners below update the metrics immediately.
   */
  useEffect(() => {
    if (
      !workspaceContext ||
      !REDDIT_SYNC_URL
    ) {
      return;
    }

    let disposed = false;
    let syncInFlight = false;

    const runSync = async () => {
      if (
        disposed ||
        syncInFlight ||
        document.visibilityState ===
          "hidden"
      ) {
        return;
      }

      const user =
        auth.currentUser;

      if (!user) {
        return;
      }

      syncInFlight = true;

      try {
        const token =
          await user.getIdToken();

        await fetch(
          REDDIT_SYNC_URL,
          {
            method: "POST",
            headers: {
              "Content-Type":
                "application/json",
              Authorization:
                `Bearer ${token}`,
            },
            body: JSON.stringify({
              organisationId:
                workspaceContext.organisationId,
              workspaceId:
                workspaceContext.workspaceId,
            }),
          },
        );
      } catch (error) {
        console.debug(
          "[Bantico Insights] Reddit sync failed/skipped:",
          error,
        );
      } finally {
        syncInFlight = false;
      }
    };

    void runSync();

    const intervalId =
      window.setInterval(
        () => {
          void runSync();
        },
        INSIGHTS_SYNC_INTERVAL_MS,
      );

    const handleFocus = () => {
      void runSync();
    };

    const handleOnline = () => {
      void runSync();
    };

    const handleVisibilityChange =
      () => {
        if (
          document.visibilityState ===
            "visible"
        ) {
          void runSync();
        }
      };

    window.addEventListener(
      "focus",
      handleFocus,
    );

    window.addEventListener(
      "online",
      handleOnline,
    );

    document.addEventListener(
      "visibilitychange",
      handleVisibilityChange,
    );

    return () => {
      disposed = true;

      window.clearInterval(
        intervalId,
      );

      window.removeEventListener(
        "focus",
        handleFocus,
      );

      window.removeEventListener(
        "online",
        handleOnline,
      );

      document.removeEventListener(
        "visibilitychange",
        handleVisibilityChange,
      );
    };
  }, [
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!workspaceContext) return;

    const unsubscribeLeads =
      onSnapshot(
        workspaceCollection(
          workspaceContext,
          "Leads",
        ),
        (snapshot) => {
          setLeads(
            snapshot.docs
              .map((document) =>
                mapLead(
                  document.id,
                  document.data() as Record<
                    string,
                    unknown
                  >,
                ),
              )
              .filter((lead) =>
                Boolean(lead.username),
              ),
          );
        },
        (error) => {
          console.error(
            "Could not load Insights Leads:",
            error,
          );
        },
      );

    const unsubscribeCampaigns =
      onSnapshot(
        workspaceCollection(
          workspaceContext,
          "Campaigns",
        ),
        (snapshot) => {
          setCampaigns(
            snapshot.docs.map(
              (document) =>
                mapCampaign(
                  document.id,
                  document.data() as Record<
                    string,
                    unknown
                  >,
                ),
            ),
          );
        },
        (error) => {
          console.error(
            "Could not load Insights Campaigns:",
            error,
          );
        },
      );

    const unsubscribePayments =
      onSnapshot(
        workspaceCollection(
          workspaceContext,
          "Payments",
        ),
        (snapshot) => {
          const nextPayments =
            snapshot.docs
              .map((document) =>
                mapPayment(
                  document.id,
                  document.data() as Record<
                    string,
                    unknown
                  >,
                ),
              )
              .filter(
                (
                  payment,
                ): payment is InsightPayment =>
                  payment !== null,
              )
              .sort(
                (
                  first,
                  second,
                ) =>
                  first.paidAtMs -
                  second.paidAtMs,
              );

          setPayments(
            nextPayments,
          );
        },
        (error) => {
          console.debug(
            "Could not load Insights Payments yet:",
            error,
          );
          setPayments([]);
        },
      );

    const unsubscribeRelationships =
      onSnapshot(
        workspaceCollection(
          workspaceContext,
          "relationships",
        ),
        (snapshot) => {
          const next:
            Record<
              string,
              string
            > = {};

          snapshot.docs.forEach(
            (document) => {
              const data =
                document.data() as Record<
                  string,
                  unknown
                >;

              const username =
                normalizeRedditUsername(
                  data.redditUsername ||
                  data.username ||
                  (
                    readString(
                      data.personKey,
                    )
                      .toLowerCase()
                      .startsWith(
                        "reddit:",
                      )
                      ? readString(
                          data.personKey,
                        ).slice(
                          "reddit:".length,
                        )
                      : ""
                  ),
                ).toLowerCase();

              const stage =
                readString(
                  data.stage,
                ).toLowerCase();

              if (
                username &&
                stage
              ) {
                next[username] =
                  stage;
              }
            },
          );

          setRelationshipStages(
            next,
          );
        },
      );

    const messageUnsubscribes =
      new Map<
        string,
        () => void
      >();

    /*
     * Some Zernio sync history can produce multiple redditChats docs for
     * the same Reddit username. Insights must merge ALL of those messages
     * before classifying replies / interested intent.
     */
    const sourceMessages =
      new Map<
        string,
        InsightMessage[]
      >();

    const sourceUsername =
      new Map<
        string,
        string
      >();

    const clearMessages = () => {
      messageUnsubscribes.forEach(
        (unsubscribe) =>
          unsubscribe(),
      );

      messageUnsubscribes.clear();
      sourceMessages.clear();
      sourceUsername.clear();
    };

    const mergeUsernameMessages = (
      username: string,
    ) => {
      const merged =
        Array.from(
          sourceUsername.entries(),
        )
          .filter(
            ([, value]) =>
              value === username,
          )
          .flatMap(
            ([chatId]) =>
              sourceMessages.get(
                chatId,
              ) || [],
          )
          .sort(
            (
              first,
              second,
            ) =>
              first.createdAtMs -
              second.createdAtMs,
          );

      const seen =
        new Set<string>();

      const deduped =
        merged.filter(
          (message) => {
            const key =
              [
                message.direction,
                message.createdAtMs,
                message.text.trim(),
              ].join("|");

            if (
              seen.has(key)
            ) {
              return false;
            }

            seen.add(key);
            return true;
          },
        );

      setMessagesByUsername(
        (current) => ({
          ...current,
          [username]:
            deduped,
        }),
      );
    };

    const unsubscribeChats =
      onSnapshot(
        workspaceCollection(
          workspaceContext,
          "redditChats",
        ),
        (snapshot) => {
          clearMessages();

          const chatByUsername =
            new Map<
              string,
              InsightChat
            >();

          snapshot.docs.forEach(
            (chatDocument) => {
              const chat =
                mapChat(
                  chatDocument.id,
                  chatDocument.data() as Record<
                    string,
                    unknown
                  >,
                );

              if (!chat.username) {
                return;
              }

              const username =
                normalizeRedditUsername(
                  chat.username,
                ).toLowerCase();

              if (!username) {
                return;
              }

              sourceUsername.set(
                chatDocument.id,
                username,
              );

              const existing =
                chatByUsername.get(
                  username,
                );

              if (
                !existing ||
                chat.updatedAtMs >
                  existing.updatedAtMs
              ) {
                chatByUsername.set(
                  username,
                  {
                    ...chat,
                    username,
                  },
                );
              }
            },
          );

          setChats(
            Array.from(
              chatByUsername.values(),
            ),
          );

          snapshot.docs.forEach(
            (chatDocument) => {
              const username =
                sourceUsername.get(
                  chatDocument.id,
                );

              if (!username) {
                return;
              }

              const unsubscribe =
                onSnapshot(
                  collection(
                    chatDocument.ref,
                    "messages",
                  ),
                  (
                    messagesSnapshot,
                  ) => {
                    const messages =
                      messagesSnapshot.docs
                        .map(
                          (
                            messageDocument,
                          ) =>
                            mapMessage(
                              messageDocument.id,
                              messageDocument.data() as Record<
                                string,
                                unknown
                              >,
                            ),
                        )
                        .filter(
                          (
                            message,
                          ): message is InsightMessage =>
                            message !== null,
                        )
                        .sort(
                          (
                            first,
                            second,
                          ) =>
                            first.createdAtMs -
                            second.createdAtMs,
                        );

                    sourceMessages.set(
                      chatDocument.id,
                      messages,
                    );

                    mergeUsernameMessages(
                      username,
                    );
                  },
                  (error) => {
                    console.debug(
                      `Could not load Insights messages for ${chatDocument.id}:`,
                      error,
                    );

                    sourceMessages.set(
                      chatDocument.id,
                      [],
                    );

                    mergeUsernameMessages(
                      username,
                    );
                  },
                );

              messageUnsubscribes.set(
                chatDocument.id,
                unsubscribe,
              );
            },
          );
        },
        (error) => {
          console.error(
            "Could not load Insights redditChats:",
            error,
          );

          clearMessages();
          setChats([]);
          setMessagesByUsername({});
        },
      );

    return () => {
      unsubscribeLeads();
      unsubscribeCampaigns();
      unsubscribePayments();
      unsubscribeRelationships();
      unsubscribeChats();
      clearMessages();
    };
  }, [workspaceContext]);

  /* LinkedIn conversations: keep the actual reply messages live in Insights. */
  useEffect(() => {
    if (!workspaceContext) {
      setLinkedinChats([]);
      setLinkedinMessagesByKey({});
      return;
    }

    let disposed = false;
    const chatSubscriptions = new Map<string, () => void>();
    const chatMetadata = new Map<string, InsightChat>();
    const messagesByChat = new Map<string, InsightMessage[]>();

    const updateView = () => {
      if (disposed) return;
      const chatsList = Array.from(chatMetadata.values());
      const messagesMap: Record<string, InsightMessage[]> = {};
      const keysToMessages = new Map<string, InsightMessage[]>();

      chatsList.forEach((chat) => {
        const messages = messagesByChat.get(chat.id) || [];
        [chat.username, ...(chat.linkedinIdentityKeys || [])].forEach((key) => {
          if (!key) return;
          const existing = keysToMessages.get(key) || [];
          keysToMessages.set(key, [...existing, ...messages]);
        });
      });

      keysToMessages.forEach((messages, key) => {
        const seen = new Set<string>();
        messagesMap[key] = messages
          .sort((a, b) => a.createdAtMs - b.createdAtMs)
          .filter((message) => {
            const identity = [message.direction, message.createdAtMs, message.text].join("|");
            if (seen.has(identity)) return false;
            seen.add(identity);
            return true;
          });
      });

      setLinkedinChats(chatsList);
      setLinkedinMessagesByKey(messagesMap);
    };

    // Listen to all workspace LinkedIn chats, not the first 150 in
    // Firestore's unspecified ordering. Individual message listeners ensure
    // newly synced replies appear without a full page reload.
    const unsubscribeChats = onSnapshot(
      workspaceCollection(workspaceContext, "linkedinChats"),
      (snapshot) => {
        const liveIds = new Set(snapshot.docs.map((doc) => doc.id));
        chatSubscriptions.forEach((stop, id) => {
          if (liveIds.has(id)) return;
          stop();
          chatSubscriptions.delete(id);
          chatMetadata.delete(id);
          messagesByChat.delete(id);
        });

        snapshot.docs.forEach((chatDoc) => {
          const data = chatDoc.data() as Record<string, unknown>;
          const aliases = linkedInIdentityKeys(data, chatDoc.id);
          const primaryKey = aliases.find((key) => key.startsWith("li:")) ||
            `lidoc:${chatDoc.id.toLowerCase()}`;

          chatMetadata.set(chatDoc.id, {
            id: chatDoc.id,
            username: primaryKey,
            linkedinIdentityKeys: aliases,
            avatarUrl: normalizeAvatarUrl(data.participantPicture) || undefined,
            intent: readString(data.intent || data.status).toLowerCase(),
            updatedAtMs:
              toMillis(data.lastMessageAt) ||
              toMillis(data.updatedAt) ||
              toMillis(data.syncedAt),
          });

          if (chatSubscriptions.has(chatDoc.id)) return;
          const stop = onSnapshot(
            collection(chatDoc.ref, "messages"),
            (messagesSnapshot) => {
              messagesByChat.set(
                chatDoc.id,
                messagesSnapshot.docs
                  .map((messageDoc) => mapMessage(
                    messageDoc.id,
                    messageDoc.data() as Record<string, unknown>,
                  ))
                  .filter((message): message is InsightMessage => message !== null)
                  .sort((a, b) => a.createdAtMs - b.createdAtMs),
              );
              updateView();
            },
            (error) => {
              console.error(`Could not load Insights LinkedIn messages for ${chatDoc.id}:`, error);
              messagesByChat.set(chatDoc.id, []);
              updateView();
            },
          );
          chatSubscriptions.set(chatDoc.id, stop);
        });
        updateView();
      },
      (error) => {
        console.error("Could not load Insights LinkedIn chats:", error);
      },
    );

    return () => {
      disposed = true;
      unsubscribeChats();
      chatSubscriptions.forEach((stop) => stop());
      chatSubscriptions.clear();
    };
  }, [workspaceContext]);

  const allMessagesByUsername = useMemo(
    () => ({ ...messagesByUsername, ...linkedinMessagesByKey }),
    [messagesByUsername, linkedinMessagesByKey],
  );

  const range =
    useMemo(
      () =>
        getPeriodRange(period),
      [period],
    );

  /*
   * Keep the chart synchronized with the Insights period selector.
   * range.start / range.end carry the exact selected period; chartTimeline
   * is only used for the chart's existing tooltip/rendering language.
   */
  const chartTimeline =
    useMemo(() => {
      switch (period) {
        case "Today":
        case "Yesterday":
          return "today" as const;

        case "This week":
        case "7 days":
          return "7 days" as const;

        case "This month":
        case "30 days":
          return "30 days" as const;

        case "This year":
        case "6 months":
        case "12 months":
          return "12 months" as const;

        case "All time":
          return "64 months" as const;

        default:
          return "today" as const;
      }
    }, [period]);

  const chatsByUsername =
    useMemo(() => {
      const map =
        new Map<
          string,
          InsightChat
        >();

      [...chats, ...linkedinChats].forEach((chat) => {
        [chat.username, ...(chat.linkedinIdentityKeys || [])].forEach((key) => {
          if (key) map.set(key.toLowerCase(), chat);
        });
      });

      return map;
    }, [chats, linkedinChats]);


  const enrichedLeads =
    useMemo(
      () =>
        leads.map((lead) => {
          const relationshipStage =
            relationshipStages[
              lead.username.toLowerCase()
            ];

          const chat = insightLeadIdentityKeys(lead)
            .map((key) => chatsByUsername.get(key))
            .find((value) => Boolean(value));

          const leadWithAvatar =
            lead.avatarUrl
              ? lead
              : chat?.avatarUrl
                ? {
                    ...lead,
                    avatarUrl:
                      chat.avatarUrl,
                  }
                : lead;

          if (
            !relationshipStage
          ) {
            return leadWithAvatar;
          }

          const rank:
            Record<
              string,
              number
            > = {
              not_sent: 0,
              sending: 1,
              sent: 2,
              replied: 3,
              interested: 4,
              qualified: 4,
              meeting: 5,
              booked: 5,
            };

          if (
            (
              rank[
                relationshipStage
              ] ?? 0
            ) >
            (
              rank[lead.stage] ??
              0
            )
          ) {
            return {
              ...leadWithAvatar,
              stage:
                relationshipStage ===
                "qualified"
                  ? "interested"
                  : relationshipStage,
            };
          }

          return leadWithAvatar;
        }),
      [
        leads,
        relationshipStages,
        chatsByUsername,
      ],
    );

  const events =
    useMemo(
      () =>
        enrichedLeads.map(
          (lead) => {
            const keys = insightLeadIdentityKeys(lead);
            const messages = Array.from(new Map(
              keys.flatMap((key) => allMessagesByUsername[key] || [])
                .map((message) => [
                  [message.direction, message.createdAtMs, message.text].join("|"),
                  message,
                ] as const),
            ).values()).sort((a, b) => a.createdAtMs - b.createdAtMs);

            const replyMessages =
              messages.filter(
                (message) =>
                  message.direction ===
                    "incoming" &&
                  (
                    !lead.sentAtMs ||
                    message.createdAtMs >=
                      lead.sentAtMs
                  ),
              );

            const firstReply =
              replyMessages[0];

            const chat = keys
              .map((key) => chatsByUsername.get(key))
              .find((value) => Boolean(value));

            const intent =
              chat?.intent || "";

            const replyInterest =
              classifyIncomingReplyInterest(
                replyMessages,
              );

            const explicitlyNegative =
              replyInterest ===
                "negative" ||
              intent.includes(
                "not_interested",
              ) ||
              intent.includes(
                "not interested",
              ) ||
              intent.includes(
                "disqualified",
              ) ||
              intent.includes(
                "closed_business",
              ) ||
              intent.includes(
                "business_closed",
              );

            const replied =
              Boolean(firstReply) ||
              lead.stage ===
                "replied" ||
              lead.stage ===
                "interested" ||
              lead.stage ===
                "meeting";

            const interested =
              !explicitlyNegative &&
              (
                lead.stage ===
                  "interested" ||
                lead.stage ===
                  "meeting" ||
                intent.includes(
                  "interested",
                ) ||
                intent.includes(
                  "positive",
                ) ||
                intent.includes(
                  "qualified",
                ) ||
                intent.includes(
                  "pricing",
                ) ||
                intent.includes(
                  "demo",
                ) ||
                replyInterest ===
                  "interested"
              );

            const meeting =
              !explicitlyNegative &&
              (
                lead.stage ===
                  "meeting" ||
                intent.includes(
                  "meeting",
                ) ||
                intent.includes(
                  "booked",
                )
              );

            return {
              ...lead,
              replied,
              interested,
              meeting,
              replyAtMs:
                firstReply
                  ?.createdAtMs ||
                (
                  replied
                    ? lead.updatedAtMs
                    : 0
                ),
              interestedAtMs:
                interested
                  ? (
                      firstReply
                        ?.createdAtMs ||
                      chat?.updatedAtMs ||
                      lead.updatedAtMs ||
                      0
                    )
                  : 0,
              meetingAtMs:
                meeting
                  ? (
                      firstReply
                        ?.createdAtMs ||
                      chat?.updatedAtMs ||
                      lead.updatedAtMs ||
                      0
                    )
                  : 0,
            };
          },
        ),
      [
        enrichedLeads,
        allMessagesByUsername,
        chatsByUsername,
      ],
    );

  const current =
    useMemo(() => {
      return {
        leads:
          events.filter(
            (lead) =>
              isInRange(
                lead.foundAtMs,
                range.start,
                range.end,
              ),
          ),
        outreach:
          events.filter(
            (lead) =>
              isInRange(
                lead.sentAtMs,
                range.start,
                range.end,
              ),
          ),
        replies:
          events.filter(
            (lead) =>
              lead.replied &&
              isInRange(
                lead.replyAtMs,
                range.start,
                range.end,
              ),
          ),
        interested:
          events.filter(
            (lead) =>
              lead.interested &&
              isInRange(
                lead.interestedAtMs,
                range.start,
                range.end,
              ),
          ),
        meetings:
          events.filter(
            (lead) =>
              lead.meeting &&
              isInRange(
                lead.meetingAtMs,
                range.start,
                range.end,
              ),
          ),
      };
    }, [events, range]);

  const previous =
    useMemo(() => {
      if (
        range.previousStart ===
          0 &&
        range.previousEnd === 0
      ) {
        return {
          leads: [] as typeof events,
          outreach: [] as typeof events,
          replies: [] as typeof events,
          interested: [] as typeof events,
          meetings: [] as typeof events,
        };
      }

      return {
        leads:
          events.filter(
            (lead) =>
              isInRange(
                lead.foundAtMs,
                range.previousStart,
                range.previousEnd,
              ),
          ),
        outreach:
          events.filter(
            (lead) =>
              isInRange(
                lead.sentAtMs,
                range.previousStart,
                range.previousEnd,
              ),
          ),
        replies:
          events.filter(
            (lead) =>
              lead.replied &&
              isInRange(
                lead.replyAtMs,
                range.previousStart,
                range.previousEnd,
              ),
          ),
        interested:
          events.filter(
            (lead) =>
              lead.interested &&
              isInRange(
                lead.interestedAtMs,
                range.previousStart,
                range.previousEnd,
              ),
          ),
        meetings:
          events.filter(
            (lead) =>
              lead.meeting &&
              isInRange(
                lead.meetingAtMs,
                range.previousStart,
                range.previousEnd,
              ),
          ),
      };
    }, [events, range]);

  const metricItems =
    useMemo<
      MetricItem[]
    >(() => {
      const replyRate = percentage(
        current.outreach.filter((lead) =>
          lead.replied && lead.replyAtMs > 0 && lead.replyAtMs < range.end
        ).length,
        current.outreach.length,
      );

      const previousReplyRate = percentage(
        previous.outreach.filter((lead) =>
          lead.replied && lead.replyAtMs > 0 && lead.replyAtMs < range.previousEnd
        ).length,
        previous.outreach.length,
      );

      const leadDelta =
        formatDelta(
          current.leads.length,
          previous.leads.length,
        );

      const outreachDelta =
        formatDelta(
          current.outreach.length,
          previous.outreach.length,
        );

      const replyDelta =
        formatDelta(
          current.replies.length,
          previous.replies.length,
        );

      const interestedDelta =
        formatDelta(
          current.interested.length,
          previous.interested.length,
        );

      const currentPayments =
        payments.filter(
          (payment) =>
            isInRange(
              payment.paidAtMs,
              range.start,
              range.end,
            ),
        );

      const previousPayments =
        payments.filter(
          (payment) =>
            isInRange(
              payment.paidAtMs,
              range.previousStart,
              range.previousEnd,
            ),
        );

      const currentRevenue =
        currentPayments.reduce(
          (
            total,
            payment,
          ) =>
            total +
            payment.amount,
          0,
        );

      const previousRevenue =
        previousPayments.reduce(
          (
            total,
            payment,
          ) =>
            total +
            payment.amount,
          0,
        );

      const revenueCurrency =
        currentPayments[0]
          ?.currency ||
        previousPayments[0]
          ?.currency ||
        "USD";

      const revenueDelta =
        formatDelta(
          currentRevenue,
          previousRevenue,
        );

      const rateDifference =
        replyRate -
        previousReplyRate;

      return [
        {
          label: "Leads found",
          value:
            String(
              current.leads.length,
            ),
          delta:
            leadDelta.text,
          dot: "purple",
          tone:
            leadDelta.tone,
        },
        {
          label: "Outreach",
          value:
            String(
              current.outreach.length,
            ),
          delta:
            outreachDelta.text,
          dot: "green",
          tone:
            outreachDelta.tone,
        },
        {
          label: "Replies",
          value:
            String(
              current.replies.length,
            ),
          delta:
            replyDelta.text,
          dot: "gray",
          tone:
            replyDelta.tone,
        },
        {
          label: "Interested",
          value:
            String(
              current.interested.length,
            ),
          delta:
            interestedDelta.text,
          dot: "green",
          tone:
            interestedDelta.tone,
        },
        {
          label: "Revenue",
          value:
            formatRevenue(
              currentRevenue,
              revenueCurrency,
            ),
          delta:
            revenueDelta.text,
          dot: "green",
          tone:
            revenueDelta.tone,
        },
        {
          label: "Reply rate",
          value:
            formatPercent(
              replyRate,
            ),
          delta:
            range.previousStart ===
              0 &&
            range.previousEnd === 0
              ? "—"
              : (
                  rateDifference >
                  0
                    ? `+${formatPercent(
                        rateDifference,
                      )}`
                    : formatPercent(
                        rateDifference,
                      )
                ),
          dot: "",
          tone:
            rateDifference > 0
              ? "positive"
              : rateDifference < 0
                ? "negative"
                : "neutral",
        },
      ];
    }, [
      current,
      previous,
      range,
      payments,
    ]);

  const lowerCardsRange =
    useMemo(
      () => {
        const end = Date.now();
        return {
          start:
            end -
            7 * 24 * 60 * 60 * 1000,
          end,
        };
      },
      [],
    );

  const lowerCardsStats =
    useMemo(
      () => ({
        leads:
          events.filter((lead) =>
            isInRange(
              lead.foundAtMs,
              lowerCardsRange.start,
              lowerCardsRange.end,
            ),
          ),
        outreach:
          events.filter((lead) =>
            isInRange(
              lead.sentAtMs,
              lowerCardsRange.start,
              lowerCardsRange.end,
            ),
          ),
        replies:
          events.filter(
            (lead) =>
              lead.replied &&
              isInRange(
                lead.replyAtMs,
                lowerCardsRange.start,
                lowerCardsRange.end,
              ),
          ),
        interested:
          events.filter(
            (lead) =>
              lead.interested &&
              isInRange(
                lead.interestedAtMs,
                lowerCardsRange.start,
                lowerCardsRange.end,
              ),
          ),
        meetings:
          events.filter(
            (lead) =>
              lead.meeting &&
              isInRange(
                lead.meetingAtMs,
                lowerCardsRange.start,
                lowerCardsRange.end,
              ),
          ),
      }),
      [
        events,
        lowerCardsRange,
      ],
    );

  const buyingSignal =
    useMemo(() => {
      const groups =
        new Map<
          string,
          typeof events
        >();

      lowerCardsStats.leads.forEach(
        (lead) => {
          const label =
            lead.signal ||
            lead.whyTheyMatch ||
            "Buying-intent signal";

          const existing =
            groups.get(label) || [];

          existing.push(
            lead,
          );

          groups.set(
            label,
            existing,
          );
        },
      );

      const top =
        Array.from(
          groups.entries(),
        )
          .sort(
            (
              first,
              second,
            ) =>
              second[1].length -
              first[1].length,
          )[0];

      if (!top) {
        return {
          value: "0 leads",
          detail:
            "No buying signals found in this period.",
        };
      }

      const [
        label,
        matchingLeads,
      ] = top;

      const replies =
        matchingLeads.filter(
          (lead) =>
            lead.replied,
        ).length;

      return {
        value:
          `${matchingLeads.length} ${
            matchingLeads.length ===
            1
              ? "lead"
              : "leads"
          }`,
        detail:
          `${shorten(
            label,
          )} · ${formatPercent(
            percentage(
              replies,
              matchingLeads.length,
            ),
          )} reply rate`,
      };
    }, [lowerCardsStats.leads]);

  const flowRows =
    useMemo(() => {
      const rows =
        new Map<
          string,
          {
            name: string;
            leads: number;
            outreach: number;
            replies: number;
            rate: number;
          }
        >();

      campaigns.forEach(
        (campaign) => {
          const campaignLeads =
            events.filter(
              (lead) =>
                lead.campaignId ===
                  campaign.id &&
                (
                  isInRange(
                    lead.foundAtMs,
                    lowerCardsRange.start,
                    lowerCardsRange.end,
                  ) ||
                  isInRange(
                    lead.sentAtMs,
                    lowerCardsRange.start,
                    lowerCardsRange.end,
                  ) ||
                  isInRange(
                    lead.replyAtMs,
                    lowerCardsRange.start,
                    lowerCardsRange.end,
                  )
                ),
            );

          if (
            !campaignLeads.length
          ) {
            return;
          }

          const key =
            campaign.automationFlowId ||
            campaign.automationFlowName ||
            campaign.id;

          const existing =
            rows.get(key) || {
              name:
                campaign.automationFlowName ||
                campaign.name,
              leads: 0,
              outreach: 0,
              replies: 0,
              rate: 0,
            };

          existing.leads +=
            campaignLeads.length;

          existing.outreach +=
            campaignLeads.filter(
              (lead) =>
                lead.sentAtMs > 0,
            ).length;

          existing.replies +=
            campaignLeads.filter(
              (lead) =>
                lead.replied,
            ).length;

          existing.rate =
            percentage(
              existing.replies,
              existing.outreach,
            );

          rows.set(
            key,
            existing,
          );
        },
      );

      return Array.from(
        rows.values(),
      ).sort(
        (
          first,
          second,
        ) =>
          second.rate -
            first.rate ||
          second.replies -
            first.replies ||
          second.leads -
            first.leads,
      );
    }, [
      campaigns,
      events,
      lowerCardsRange,
    ]);

  const bestOpener =
    useMemo(() => {
      const candidates =
        campaigns
          .map(
            (campaign) => {
              const sentLeads =
                events.filter(
                  (lead) =>
                    lead.campaignId ===
                      campaign.id &&
                    isInRange(
                      lead.sentAtMs,
                      lowerCardsRange.start,
                      lowerCardsRange.end,
                    ),
                );

              const replies =
                sentLeads.filter(
                  (lead) =>
                    lead.replied,
                ).length;

              return {
                campaign,
                sent:
                  sentLeads.length,
                replies,
                rate:
                  percentage(
                    replies,
                    sentLeads.length,
                  ),
              };
            },
          )
          .filter(
            (item) =>
              item.sent > 0 &&
              Boolean(
                item.campaign
                  .openerMessageBody,
              ),
          )
          .sort(
            (
              first,
              second,
            ) =>
              second.rate -
                first.rate ||
              second.replies -
                first.replies ||
              second.sent -
                first.sent,
          );

      const best =
        candidates[0];

      return best
        ? {
            body:
              best.campaign
                .openerMessageBody ||
              "",
            rate:
              best.rate,
            campaignName:
              best.campaign.name,
          }
        : {
            body: "",
            rate: 0,
            campaignName: "",
          };
    }, [
      campaigns,
      events,
      lowerCardsRange,
    ]);

  /* Chart window: the selected period; "All time" starts at the first event. */
  const chartStartMs =
    range.start ||
    Math.min(
      Date.now() - 30 * DAY_MS,
      ...events
        .map((event) => event.foundAtMs || event.sentAtMs || 0)
        .filter((value) => value > 0),
    );
  const chartEndMs = Math.min(range.end || Date.now(), Date.now() + 60_000);
  const spanDays = (chartEndMs - chartStartMs) / DAY_MS;
  const effectiveGranularity: ChartGranularity =
    spanDays <= 2
      ? "Hourly"
      : granularity === "Hourly"
        ? "Daily"
        : granularity === "Daily" && spanDays > 120
          ? "Weekly"
          : granularity;

  const perLabel =
    effectiveGranularity === "Hourly"
      ? "per hour"
      : effectiveGranularity === "Daily"
        ? "per day"
        : effectiveGranularity === "Weekly"
          ? "per week"
          : "per month";

  const reportBuckets = {
    leads: buildBuckets(current.leads.map((e) => e.foundAtMs), chartStartMs, chartEndMs, effectiveGranularity),
    outreach: buildBuckets(current.outreach.map((e) => e.sentAtMs), chartStartMs, chartEndMs, effectiveGranularity),
    replies: buildBuckets(current.replies.map((e) => e.replyAtMs), chartStartMs, chartEndMs, effectiveGranularity),
    interested: buildBuckets(current.interested.map((e) => e.interestedAtMs), chartStartMs, chartEndMs, effectiveGranularity),
    meetings: buildBuckets(current.meetings.map((e) => e.meetingAtMs), chartStartMs, chartEndMs, effectiveGranularity),
  };

  // Cohort rate: unique contacted leads who have replied by period end.
  // The daily replies chart continues to use the actual reply dates.
  const contactedWhoReplied = current.outreach.filter((lead) =>
    lead.replied && lead.replyAtMs > 0 && lead.replyAtMs < range.end
  ).length;
  const replyRateNow = percentage(contactedWhoReplied, current.outreach.length);
  const deltaFor = (now: number, before: number) => {
    const d = formatDelta(now, before);
    return { text: d.text, tone: d.tone };
  };
  const periodSuffix =
    period === "All time"
      ? "all time"
      : /^\d/.test(period)
        ? `last ${period}`
        : period.toLowerCase();

  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html:
            visitorsCss,
        }}
      />

      <div className="v-page">
        <div className="v-root">
          <div className="v-main">
            <header className="pl-header">
              <h1 className="pl-title">
                <InsightsIcon />
                Insights
              </h1>

              <div className="pl-controls">
                <div
                  className="period-filter-wrap"
                  onBlur={(event) => {
                    if (
                      !event.currentTarget.contains(
                        event.relatedTarget as Node | null,
                      )
                    ) {
                      setPeriodOpen(
                        false,
                      );
                    }
                  }}
                >
                  <button
                    className="pl-control"
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={
                      periodOpen
                    }
                    onClick={() =>
                      setPeriodOpen(
                        (open) =>
                          !open,
                      )
                    }
                  >
                    <span className="pl-control-label">Timeframe</span>
                    <span className="pl-control-value">{period}</span>
                    <CaretDown />
                  </button>

                  {periodOpen ? (
                    <div
                      className="period-menu"
                      role="menu"
                      aria-label="Period"
                    >
                      {periodGroups.map(
                        (
                          group,
                          groupIndex,
                        ) => (
                          <React.Fragment
                            key={
                              groupIndex
                            }
                          >
                            <div
                              className="period-menu-group"
                              role="group"
                            >
                              {groupIndex ===
                              0 ? (
                                <div className="period-menu-label">
                                  Period
                                </div>
                              ) : null}

                              {group.map(
                                (
                                  option,
                                ) => (
                                  <button
                                    key={
                                      option
                                    }
                                    type="button"
                                    className="period-menu-item"
                                    role="menuitem"
                                    onClick={() => {
                                      setPeriod(
                                        option,
                                      );
                                      setPeriodOpen(
                                        false,
                                      );
                                    }}
                                  >
                                    <span className="period-menu-item-inner">
                                      <span>
                                        {
                                          option
                                        }
                                      </span>

                                      {period ===
                                      option ? (
                                        <span
                                          className="period-menu-selected-dot"
                                          aria-hidden="true"
                                        />
                                      ) : null}
                                    </span>
                                  </button>
                                ),
                              )}
                            </div>

                            {groupIndex <
                            periodGroups.length -
                              1 ? (
                              <div
                                className="period-menu-separator"
                                aria-hidden="true"
                              />
                            ) : null}
                          </React.Fragment>
                        ),
                      )}
                    </div>
                  ) : null}
                </div>

                <div
                  className="period-filter-wrap"
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setGranularityOpen(false);
                    }
                  }}
                >
                  <button
                    className="pl-control"
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={granularityOpen}
                    onClick={() => setGranularityOpen((open) => !open)}
                  >
                    <span className="pl-control-label">Granularity</span>
                    <span className="pl-control-value">{effectiveGranularity}</span>
                    <CaretDown />
                  </button>

                  {granularityOpen ? (
                    <div className="period-menu" role="menu" aria-label="Granularity" style={{ width: 180 }}>
                      <div className="period-menu-group" role="group">
                        <div className="period-menu-label">Granularity</div>
                        {(["Daily", "Weekly", "Monthly"] as ChartGranularity[]).map((option) => (
                          <button
                            key={option}
                            type="button"
                            className="period-menu-item"
                            role="menuitem"
                            onClick={() => {
                              setGranularity(option);
                              setGranularityOpen(false);
                            }}
                          >
                            <span className="period-menu-item-inner">
                              <span>{option}</span>
                              {effectiveGranularity === option ? (
                                <span className="period-menu-selected-dot" aria-hidden="true" />
                              ) : null}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </header>

            <section className="pl-section">
              <h2 className="pl-section-title">
                Overview <CaretDown />
              </h2>

              <div className="pl-grid-3">
                <PlainReport
                  label="Leads found"
                  hint="New people we found who match your ideal customer"
                  value={String(current.leads.length)}
                  suffix={periodSuffix}
                  delta={deltaFor(current.leads.length, previous.leads.length).text}
                  tone={deltaFor(current.leads.length, previous.leads.length).tone}
                >
                  <PlainChart buckets={reportBuckets.leads} granularity={effectiveGranularity} />
                </PlainReport>

                <PlainReport
                  label="Messages sent"
                  hint="First messages we sent to leads for you"
                  value={String(current.outreach.length)}
                  suffix={periodSuffix}
                  delta={deltaFor(current.outreach.length, previous.outreach.length).text}
                  tone={deltaFor(current.outreach.length, previous.outreach.length).tone}
                >
                  <PlainChart buckets={reportBuckets.outreach} granularity={effectiveGranularity} />
                </PlainReport>

                <PlainReport
                  label="Reply rate"
                  hint="Share of contacted leads who replied"
                  value={current.outreach.length ? formatPercent(replyRateNow) : "N/A"}
                  suffix={periodSuffix}
                  delta={deltaFor(current.replies.length, previous.replies.length).text}
                  tone={deltaFor(current.replies.length, previous.replies.length).tone}
                >
                  <PlainChart buckets={reportBuckets.replies} granularity={effectiveGranularity} />
                </PlainReport>
              </div>
            </section>

            <section className="pl-section">
              <h2 className="pl-section-title">
                Pipeline <CaretDown />
              </h2>

              <div className="pl-grid-2">
                <PlainReport
                  label={`Replies ${perLabel}`}
                  hint="Leads who replied to our messages"
                  value={String(current.replies.length)}
                  suffix="total"
                >
                  <PlainChart buckets={reportBuckets.replies} granularity={effectiveGranularity} height={220} />
                </PlainReport>

                <PlainReport
                  label={`Interested leads ${perLabel}`}
                  hint="Replies that showed real interest"
                  value={String(current.interested.length)}
                  suffix="total"
                >
                  <PlainChart buckets={reportBuckets.interested} granularity={effectiveGranularity} height={220} />
                </PlainReport>

                <PlainReport
                  label={`Meetings booked ${perLabel}`}
                  hint="Calls or meetings booked with leads"
                  value={String(current.meetings.length)}
                  suffix="total"
                >
                  <PlainChart buckets={reportBuckets.meetings} granularity={effectiveGranularity} height={220} />
                </PlainReport>

                <div className="pl-report">
                  <div className="pl-report-head">
                    <span className="pl-report-label" title="When leads reply to us, by weekday and hour">
                      Reply volume by time and day
                      <InfoIcon />
                    </span>
                    <span className="pl-heat-legend" aria-hidden="true">
                      Lower
                      {HEAT_COLORS.slice(1).map((color) => (
                        <i key={color} style={{ background: color }} />
                      ))}
                      Higher
                    </span>
                  </div>
                  <PlainHeatmap timestamps={current.replies.map((e) => e.replyAtMs)} />
                </div>
              </div>
            </section>

            <section className="pl-section">
              <h2 className="pl-section-title">
                Leads &amp; replies <CaretDown />
              </h2>
            <div className="v-container">
              <div className="cards">
                <PerformanceStatCard
                  title="Buying signals"
                  value={
                    buyingSignal.value
                  }
                  detail={
                    buyingSignal.detail
                  }
                  period="Last 7 days"
                />

                <ActiveConversationsCard
                  replies={
                    lowerCardsStats.replies.length
                  }
                  interested={
                    lowerCardsStats.interested.length
                  }
                />

              </div>
            </div>
            </section>
          </div>
        </div>
      </div>
    </>
  );
}