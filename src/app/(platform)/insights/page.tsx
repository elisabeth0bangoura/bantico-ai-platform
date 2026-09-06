"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Charts from "./Charts";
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

const visitorsCss = `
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

  --default-font-family: "OpenRunde","Open Runde","Inter",sans-serif;
  --default-mono-font-family: SF Mono,Menlo,"OpenRunde","Open Runde",sans-serif;

  --background: #fff;
  --background-subtle: #fafafa;

  --bg-1: #fff;
  --bg-2: #f5f5f5;
  --bg-3: #f0f0f0;
  --bg-4: #e8e8e8;

  --fg-1: #b3b3b3;
  --fg-2: #999;
  --fg-3: #666;
  --fg-4: #181925;

  --bg-a1: #00000008;
  --bg-a2: #0000000d;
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

  --red-1: #fff3f0;
  --red-2: #ffe2db;
  --red-3: #ffd5cc;
  --red-4: #ff2f00;

  --green-1: #effbf2;
  --green-2: #c2efcd;
  --green-3: #71da8b;
  --green-4: #33c758;

  --amber-1: #fff8eb;
  --amber-2: #ffeac2;
  --amber-3: #ffc65c;
  --amber-4: #ffa600;

  --purple-1: #f1f1fe;
  --purple-2: #dad9fc;
  --purple-3: #b5b3f9;
  --purple-4: #918df6;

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

  --shadow-1: 0px 1px 1px #00000014,0px 0px 0px 1px #0000000d;
  --shadow-2: 0px 1px 3px #00000014,0px 0px 0px 1px #00000005;
  --shadow-3: 0px 1px 3px #0000000f,0px 8px 16px #0000000f,0px 0px 0px 1px #00000005;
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
`;

const Chevron = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16" style={{ color: "var(--fg-2)", marginLeft: -2 }}>
    <path d="M4 9.5L8 13.5L12 9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M4 6.5L8 2.5L12 6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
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

function mapLead(
  id: string,
  data: Record<string, unknown>,
): InsightLead {
  return {
    id,
    username:
      normalizeRedditUsername(
        data.redditUsername ||
        data.username ||
        data.displayName,
      ),
    avatarUrl:
      readRealRedditAvatar(data) ||
      undefined,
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
    sentAtMs:
      toMillis(data.outreachSentAt),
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
}:{
  metrics: MetricItem[];
}) {
  return (
    <div className="metrics">
      {metrics.map(
        ({
          label,
          value,
          delta,
          dot,
          tone,
        }) => (
          <div
            className="metric"
            key={label}
          >
            <div>
              <div className="metric-label-row">
                <h6 className="metric-label">
                  {label}
                </h6>

                {dot ? (
                  <span
                    className={`dot dot-${dot}`}
                  />
                ) : null}
              </div>

              <div className="metric-value">
                {value}
              </div>
            </div>

            <span
              className={`delta delta-${tone}`}
            >
              {delta}
            </span>
          </div>
        ),
      )}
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

export default function BanticoInsights() {
  const [period, setPeriod] =
    useState("Today");
  const [periodOpen, setPeriodOpen] =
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

          void resolveWorkspaceContext(
            user,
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
  }, []);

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

      chats.forEach((chat) => {
        map.set(
          chat.username.toLowerCase(),
          chat,
        );
      });

      return map;
    }, [chats]);


  const enrichedLeads =
    useMemo(
      () =>
        leads.map((lead) => {
          const relationshipStage =
            relationshipStages[
              lead.username.toLowerCase()
            ];

          const chat =
            chatsByUsername.get(
              lead.username.toLowerCase(),
            );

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
            const username =
              lead.username.toLowerCase();

            const messages =
              messagesByUsername[
                username
              ] || [];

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

            const chat =
              chatsByUsername.get(
                username,
              );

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
        messagesByUsername,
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
      const replyRate =
        percentage(
          current.replies.length,
          current.outreach.length,
        );

      const previousReplyRate =
        percentage(
          previous.replies.length,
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
            <div className="v-container">
              <div className="top-controls">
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
                    className="pill-button"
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
                    {period}{" "}
                    <Chevron/>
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
              </div>
            </div>

            <div className="v-container">
              <Metrics
                metrics={
                  metricItems
                }
              />
            </div>

            {/* Original chart UI; data range now follows the selected period. */}
            <Charts
              key={period}
              timeline={chartTimeline}
              rangeStartMs={range.start}
              rangeEndMs={range.end}
              rangeLabel={period}
            />

            <div className="v-container">
              <div className="cards">
                <ActiveCampaignsCard
                  campaigns={
                    campaigns
                  }
                  leads={
                    leads
                  }
                />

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

                <InterestedLeadsCard
                  rows={flowRows}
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

                <LatestRepliesCard
                  body={
                    bestOpener.body
                  }
                  rate={
                    bestOpener.rate
                  }
                  campaignName={
                    bestOpener.campaignName
                  }
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
