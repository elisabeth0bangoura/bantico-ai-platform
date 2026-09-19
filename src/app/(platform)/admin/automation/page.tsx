"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { User } from "lucide-react";
import {
  collection,
  doc,
  getDocs,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

type IconProps = React.SVGProps<SVGSVGElement>;
type MenuState = { index: number; x: number; y: number } | null;
type RangeState = { start: number; end: number };

const styles = String.raw`
:root {
  --supa-app-header-offset: 44px;
  --supa-text: #1c1c1c;
  --supa-muted: #656565;
  --supa-faint: #8b8b8b;
  --supa-border: #e5e5e5;
  --supa-border-strong: #d8d8d8;
  --supa-panel: #ffffff;
  --supa-active: #f1f1f1;
  --supa-grid: #efefef;
}

* { box-sizing: border-box; }

.supa-page-shell {
  width: 100%;
  min-height: 100vh;
  padding-top: var(--supa-app-header-offset);
  display: flex;
  background: #fff;
  color: var(--supa-text);
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-size: 13px;
}

.supa-sidebar {
  width: 260px;
  flex: 0 0 260px;
  min-height: calc(100vh - var(--supa-app-header-offset));
  border-right: 1px solid var(--supa-border);
  background: #fff;
}

.supa-sidebar-title {
  height: 58px;
  display: flex;
  align-items: center;
  padding: 0 24px;
  border-bottom: 1px solid var(--supa-border);
  font-size: 14px;
  font-weight: 500;
}

.supa-sidebar-scroll { padding: 7px 0 20px; }
.supa-sidebar-section { padding: 13px 12px 14px; }
.supa-section-label {
  padding: 0 12px 8px;
  color: #717171;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  font-size: 11px;
  letter-spacing: .02em;
}

.supa-nav-list { display: flex; flex-direction: column; gap: 1px; }
.supa-nav-item {
  width: 100%;
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #4f4f4f;
  text-align: left;
  font: inherit;
  cursor: pointer;
}
.supa-nav-item:hover { background: #f7f7f7; color: #202020; }
.supa-nav-item.is-active { background: var(--supa-active); color: #1f1f1f; font-weight: 600; }

.supa-nav-item.is-activity-active {
  position: relative;
  padding-left: 28px;
  color: #2e9f6b;
  font-weight: 600;
}

.supa-nav-item.is-activity-active::before {
  content: "";
  position: absolute;
  left: 12px;
  top: 50%;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #3ecf8e;
  transform: translateY(-50%);
}

.supa-nav-item.is-activity-active:hover {
  color: #23865a;
  background: #f7fbf9;
}

.supa-divider { height: 1px; background: var(--supa-border); }

.supa-custom-reports { padding: 17px 12px; }
.supa-empty-report {
  margin: 2px 4px 0;
  border: 1px solid #dedede;
  border-radius: 7px;
  padding: 16px 12px;
  text-align: center;
  background: #fff;
}
.supa-empty-title { font-size: 12px; color: #555; margin-bottom: 3px; }
.supa-empty-copy { font-size: 12px; line-height: 1.45; color: #777; }
.supa-new-report {
  margin-top: 12px;
  height: 28px;
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--supa-border-strong);
  border-radius: 6px;
  background: #fff;
  color: #333;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.supa-main { flex: 1; min-width: 0; background: #fff; }
.supa-content { width: min(1160px, calc(100% - 64px)); margin: 0 auto; padding: 18px 0 60px; }
.supa-page-head { display: flex; justify-content: space-between; align-items: center; }
.supa-page-head h1 { margin: 0; font-size: 21px; line-height: 1.25; font-weight: 500; letter-spacing: -0.02em; }

.supa-source-picker { display: flex; height: 28px; }
.supa-source-label,
.supa-source-button {
  height: 28px;
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--supa-border-strong);
  background: #fff;
  color: #3e3e3e;
  font: inherit;
  font-size: 12px;
}
.supa-source-label { padding: 0 11px; color: #6f6f6f; border-radius: 7px 0 0 7px; border-right: 0; }
.supa-source-button { gap: 8px; padding: 0 10px; border-radius: 0 7px 7px 0; cursor: pointer; }

.supa-toolbar-row { height: 77px; display: flex; align-items: flex-end; justify-content: flex-end; padding-bottom: 14px; }
.supa-toolbar { display: flex; align-items: center; gap: 7px; }
.supa-small-button {
  height: 28px;
  min-width: 28px;
  padding: 0 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid var(--supa-border-strong);
  border-radius: 6px;
  background: #fff;
  color: #555;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.supa-small-button:hover,
.supa-source-button:hover,
.supa-new-report:hover { background: #f8f8f8; }
.supa-range { margin-left: 5px; color: #777; font-size: 12px; white-space: nowrap; }
.supa-clock { font-size: 16px; line-height: 1; transform: translateY(-.5px); }

.supa-card-stack { display: flex; flex-direction: column; gap: 16px; }
.supa-chart-card {
  position: relative;
  min-height: 270px;
  padding: 20px 14px 15px;
  border: 1px solid #ebebeb;
  border-radius: 7px;
  background: var(--supa-panel);
  box-shadow: 0 1px 2px 0 rgba(0,0,0,.05);
}
.supa-chart-header { min-height: 69px; display: flex; justify-content: space-between; align-items: flex-start; }
.supa-chart-title-row { display: flex; align-items: center; gap: 5px; }
.supa-chart-title-row h3 { margin: 0; color: #666; font-size: 13px; line-height: 1.2; font-weight: 450; }
.supa-info-button {
  width: 22px;
  height: 22px;
  padding: 2px;
  display: grid;
  place-items: center;
  border: 0;
  background: transparent;
  color: #777;
  cursor: pointer;
}
.supa-info-button svg { width: 14px; height: 14px; }
.supa-chart-value { margin-top: 5px; font-size: 20px; line-height: 1; font-weight: 450; letter-spacing: -0.02em; color: #111; }
.supa-chart-subvalue { margin-top: 5px; min-height: 14px; color: #666; font-size: 11px; line-height: 1; }

.supa-chart-area {
  position: relative;
  height: 120px;
  margin-top: 1px;
  overflow: visible;
  cursor: crosshair;
  user-select: none;
}
.supa-y-labels { position: absolute; inset: 0 auto 0 0; display: flex; flex-direction: column; justify-content: space-between; padding-bottom: 2px; color: #727272; font-size: 11px; text-align: right; pointer-events: none; }
.supa-y-labels span { transform: translateY(-50%); padding-right: 8px; white-space: nowrap; }
.supa-y-labels span:last-child { transform: translateY(45%); }
.supa-grid { position: absolute; top: 0; right: 0; bottom: 0; border-left: 1px solid var(--supa-grid); border-right: 1px solid var(--supa-grid); pointer-events: none; }
.supa-grid i { position: absolute; left: 0; right: 0; height: 1px; background: var(--supa-grid); }

.supa-bars { position: absolute; top: 0; right: 7px; bottom: 0; display: flex; align-items: stretch; gap: 3px; pointer-events: none; }
.supa-stack { flex: 1 1 0; min-width: 4px; height: 100%; display: flex; flex-direction: column-reverse; overflow: hidden; border-radius: 1px 1px 0 0; }
.supa-stack span { width: 100%; display: block; }
.supa-stack .used { background: #3ecf8e; }
.supa-stack .cache { background: #d97706; }
.supa-stack .free { background: #0f8b63; }
.supa-stack .swap { background: #e9b84c; }

.supa-timeline { margin: 9px 8px 0 80px; display: flex; justify-content: space-between; color: #777; font-size: 11px; }
.supa-legend { min-height: 30px; margin-top: 6px; display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 15px; color: #777; font-size: 11px; }
.supa-legend-item { display: inline-flex; align-items: center; gap: 5px; }
.supa-dot-key { width: 6px; height: 6px; border-radius: 50%; }
.supa-dashed-key { width: 12px; height: 0; border-top: 2px dashed #777; }

.supa-commitment-area { height: 108px; }
.supa-commit-limit { position: absolute; top: 3px; right: 8px; border-top: 2px dashed #777; z-index: 4; pointer-events: none; }
.supa-single-bars { align-items: flex-end; gap: 3px; }
.supa-commit-bar { flex: 1 1 0; min-width: 4px; background: #3ecf8e; border-radius: 1px 1px 0 0; }

.supa-cpu-card { min-height: 260px; }
.supa-cpu-area { height: 130px; }
.supa-cpu-bars { align-items: flex-end; gap: 3px; }
.supa-cpu-bar { flex: 1 1 0; min-width: 4px; background: #edc35e; border-radius: 1px 1px 0 0; }

.supa-hover-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: #858585;
  z-index: 15;
  pointer-events: none;
}
.supa-hover-line::before {
  content: "";
  position: absolute;
  top: -3px;
  left: 50%;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #666;
  transform: translate(-50%, -50%);
}

.supa-tooltip {
  position: absolute;
  top: 4px;
  z-index: 30;
  width: 238px;
  padding: 11px 12px 10px;
  border: 1px solid #e5e5e5;
  border-radius: 7px;
  background: rgba(255,255,255,.98);
  box-shadow: 0 8px 24px rgba(0,0,0,.12);
  color: #4f4f4f;
  font-size: 11px;
  line-height: 1.45;
  pointer-events: none;
}
.supa-tooltip.is-right { transform: translateX(calc(-100% - 10px)); }
.supa-tooltip.is-left { transform: translateX(10px); }
.supa-tooltip-zone { color: #666; margin-bottom: 4px; }
.supa-tooltip-time { color: #222; font-weight: 600; margin-bottom: 7px; }
.supa-tooltip-row { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 6px; min-height: 18px; }
.supa-tooltip-row .supa-tooltip-name { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.supa-tooltip-row strong { color: #2b2b2b; font-weight: 600; white-space: nowrap; }
.supa-tooltip-row .pct { color: #666; font-weight: 400; }
.supa-tooltip-separator { height: 1px; background: #ededed; margin: 7px 0 6px; }
.supa-tooltip-total-label { color: #666; }
.supa-tooltip-total { margin-top: 1px; color: #222; font-size: 14px; font-weight: 600; }

.supa-menu {
  position: absolute;
  z-index: 60;
  width: 210px;
  padding: 4px;
  border: 1px solid #dedede;
  border-radius: 7px;
  background: #fff;
  box-shadow: 0 12px 28px rgba(0,0,0,.14);
  color: #555;
  transform: translate(-50%, 8px);
}
.supa-menu-time {
  padding: 7px 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  color: #666;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  font-size: 11px;
  white-space: nowrap;
}
.supa-menu-separator { height: 1px; margin: 0 -4px 4px; background: #ececec; }
.supa-menu-item {
  width: 100%;
  min-height: 31px;
  padding: 6px 8px;
  display: flex;
  align-items: center;
  gap: 8px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #4d4d4d;
  text-align: left;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.supa-menu-item:hover,
.supa-menu-item:focus-visible { background: #f3f3f3; outline: none; }
.supa-menu-item svg { width: 13px; height: 13px; color: #777; flex: 0 0 auto; }
.supa-zoom-badge {
  position: absolute;
  right: 48px;
  top: 20px;
  z-index: 20;
  height: 28px;
  padding: 0 9px;
  border: 1px solid var(--supa-border-strong);
  border-radius: 6px;
  background: #fff;
  color: #555;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.supa-zoom-badge:hover { background: #f8f8f8; }
.supa-toast {
  position: absolute;
  right: 14px;
  bottom: 12px;
  z-index: 70;
  padding: 7px 10px;
  border: 1px solid #dedede;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 8px 20px rgba(0,0,0,.12);
  color: #555;
  font-size: 11px;
}


.supa-people-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.supa-people-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 28px;
}
.supa-people-section-title {
  color: #222;
  font-size: 14px;
  font-weight: 500;
}
.supa-people-section-count {
  color: #777;
  font-size: 11px;
}
.supa-people-list {
  width: 100%;
  overflow: hidden;
  border: 1px solid #ebebeb;
  border-radius: 7px;
  background: #fff;
  box-shadow: 0 1px 2px 0 rgba(0,0,0,.05);
}
.supa-people-head,
.supa-person-row {
  display: grid;
  grid-template-columns: minmax(220px, 1.45fr) minmax(150px, 1fr) 120px 105px 100px;
  align-items: center;
  gap: 16px;
}
.supa-people-head {
  min-height: 38px;
  padding: 0 14px;
  border-bottom: 1px solid #ededed;
  background: #fafafa;
  color: #7a7a7a;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  font-size: 9px;
  font-weight: 600;
  letter-spacing: .07em;
  text-transform: uppercase;
}
.supa-person-row {
  width: 100%;
  min-height: 50px;
  padding: 0 14px;
  border: 0;
  border-bottom: 1px solid #f0f0f0;
  background: #fff;
  color: #555;
  text-align: left;
  font: inherit;
}
.supa-person-row:last-child { border-bottom: 0; }
.supa-person-row:hover { background: #fafafa; }
.supa-person-primary {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 9px;
}
.supa-person-avatar,
.supa-person-avatar-fallback {
  width: 26px;
  height: 26px;
  flex: 0 0 26px;
  border-radius: 999px;
}
.supa-person-avatar {
  object-fit: cover;
  background: #f2f2f2;
  box-shadow: 0 0 0 1px rgba(0,0,0,.07);
}
.supa-person-avatar-fallback {
  display: grid;
  place-items: center;
  background: transparent;
  color: #8a8a8a;
  border: 1px solid #dedede;
  box-shadow: none;
}
.supa-person-avatar-fallback svg {
  width: 14px;
  height: 14px;
  stroke-width: 1.6;
}
.supa-person-copy { min-width: 0; }
.supa-person-name {
  overflow: hidden;
  color: #222;
  font-size: 12px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.supa-person-username {
  margin-top: 1px;
  overflow: hidden;
  color: #888;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.supa-person-cell {
  min-width: 0;
  overflow: hidden;
  color: #666;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.supa-person-status {
  display: inline-flex;
  width: fit-content;
  align-items: center;
  gap: 5px;
  color: #666;
  font-size: 11px;
  white-space: nowrap;
}
.supa-person-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #a0a0a0;
}
.supa-person-status.is-positive { color: #23865a; }
.supa-person-status.is-positive .supa-person-status-dot { background: #3ecf8e; }
.supa-person-status.is-failed { color: #b64d43; }
.supa-person-status.is-failed .supa-person-status-dot { background: #d96c62; }
.supa-person-time {
  color: #777;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  font-size: 10px;
  text-align: right;
  white-space: nowrap;
}
.supa-people-empty {
  padding: 48px 20px;
  color: #777;
  font-size: 12px;
  text-align: center;
}
@media (max-width: 1000px) {
  .supa-people-head,
  .supa-person-row {
    grid-template-columns: minmax(200px, 1.4fr) minmax(130px, 1fr) 110px 90px;
  }
  .supa-person-time { display: none; }
}
@media (max-width: 760px) {
  .supa-people-head,
  .supa-person-row {
    grid-template-columns: minmax(170px, 1fr) 100px 86px;
    gap: 10px;
  }
  .supa-people-head > :nth-child(2),
  .supa-person-row > :nth-child(2) { display: none; }
  .supa-person-time { display: none; }
}

.supa-icon-xs { width: 12px; height: 12px; }
.supa-icon-sm { width: 14px; height: 14px; flex: 0 0 auto; }

@media (max-width: 980px) {
  .supa-sidebar { width: 220px; flex-basis: 220px; }
  .supa-content { width: calc(100% - 36px); }
  .supa-range { display: none; }
  .supa-bars { gap: 2px; }
}

@media (max-width: 760px) {
  .supa-sidebar { display: none; }
  .supa-content { width: calc(100% - 24px); padding-top: 18px; }
  .supa-toolbar-row { height: 66px; }
  .supa-chart-card { padding-left: 10px; padding-right: 10px; }
  .supa-source-label { display: none; }
  .supa-source-button { border-radius: 7px; }
  .supa-y-labels { font-size: 10px; }
  .supa-timeline { margin-left: 74px; }
  .supa-tooltip { width: 208px; }
}
`;

function Icon({ children, ...props }: IconProps & { children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      {children}
    </svg>
  );
}

const BookIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z" />
    <path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z" />
  </Icon>
);

const RefreshIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M20 6v5h-5" />
    <path d="M4 18v-5h5" />
    <path d="M6.1 8A7 7 0 0 1 18.6 6L20 11" />
    <path d="M17.9 16A7 7 0 0 1 5.4 18L4 13" />
  </Icon>
);

const SettingsIcon = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21H10.4v-.1A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3v-3.2h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3h3.2v.1A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.4 9c.17.38.38.72.6 1 .27.25.64.39 1 .4h.1v3.2H21a1.7 1.7 0 0 0-1.6 1.4Z" />
  </Icon>
);

const ActivityIcon = (props: IconProps) => (
  <Icon {...props}><path d="M3 12h4l2.2-7 4.1 14 2.2-7H21" /></Icon>
);
const InfoIcon = (props: IconProps) => (
  <Icon {...props}><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" /></Icon>
);
const ChevronDownIcon = (props: IconProps) => (
  <Icon {...props}><path d="m7 10 5 5 5-5" /></Icon>
);
const PlusIcon = (props: IconProps) => (
  <Icon {...props}><path d="M12 5v14M5 12h14" /></Icon>
);
const SearchIcon = (props: IconProps) => (
  <Icon {...props}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.7-3.7" /></Icon>
);
const ListIcon = (props: IconProps) => (
  <Icon {...props}><path d="M8 6h13M8 12h13M8 18h13" /><path d="M3 6h.01M3 12h.01M3 18h.01" /></Icon>
);
const ArrowRightIcon = (props: IconProps) => (
  <Icon {...props}><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></Icon>
);

type AutomationPlatform = "Reddit" | "LinkedIn";
type PlatformKey = "reddit" | "linkedin";

type WorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

type AutomationStatus =
  | "queued"
  | "running"
  | "sent"
  | "accepted"
  | "replied"
  | "interested"
  | "failed"
  | "skipped"
  | "not_started";

type AutomationRecord = {
  id: string;
  platform: PlatformKey;
  campaignId: string;
  campaignName: string;
  leadId: string;
  name: string;
  username: string;
  avatarUrl: string;
  profileUrl: string;
  action: string;
  status: AutomationStatus;
  rawStatus: string;
  atMs: number;
};

type ActivitySample = {
  timestamp: number;
  sent: number;
  replies: number;
  interested: number;
  failed: number;
};

const CHART_BUCKET_COUNT = 62;
const CHART_RANGE_MS =
  7 * 24 * 60 * 60 * 1000;

function cleanText(value: unknown): string {
  return String(value ?? "").trim();
}

function cleanId(value: unknown): string {
  const valueText = cleanText(value);

  if (
    !valueText ||
    valueText === "null" ||
    valueText === "undefined" ||
    valueText === "[object Object]"
  ) {
    return "";
  }

  return valueText;
}

function normalizePlatform(
  value: unknown,
): PlatformKey {
  return cleanText(value)
    .toLowerCase()
    .includes("linkedin")
      ? "linkedin"
      : "reddit";
}

function toMillis(value: unknown): number {
  if (
    value &&
    typeof value === "object" &&
    "toMillis" in value &&
    typeof (
      value as {
        toMillis?: unknown;
      }
    ).toMillis === "function"
  ) {
    try {
      return (
        value as {
          toMillis: () => number;
        }
      ).toMillis();
    } catch {
      return 0;
    }
  }

  if (
    typeof value === "number" &&
    Number.isFinite(value)
  ) {
    return value;
  }

  if (typeof value === "string") {
    const parsed =
      Date.parse(value);

    return Number.isFinite(parsed)
      ? parsed
      : 0;
  }

  return 0;
}

function firstTimestamp(
  ...values: unknown[]
) {
  for (const value of values) {
    const timestamp =
      toMillis(value);

    if (timestamp > 0) {
      return timestamp;
    }
  }

  return 0;
}

function normalizeRedditUsername(
  value: unknown,
) {
  return cleanText(value)
    .replace(
      /^https?:\/\/(?:www\.)?reddit\.com\/user\//i,
      "",
    )
    .replace(/^\/?u\//i, "")
    .replace(/^@/, "")
    .replace(/\/+$/, "")
    .trim();
}

function normalizeAvatarUrl(
  value: unknown,
) {
  const avatar = cleanText(value)
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&")
    .trim();

  if (!avatar) {
    return "";
  }

  if (avatar.startsWith("//")) {
    return `https:${avatar}`;
  }

  if (/^http:\/\//i.test(avatar)) {
    return avatar.replace(
      /^http:\/\//i,
      "https://",
    );
  }

  return avatar;
}

function nestedText(
  data: Record<string, unknown>,
  path: string[],
) {
  let current: unknown = data;

  for (const key of path) {
    if (
      !current ||
      typeof current !== "object"
    ) {
      return "";
    }

    current = (
      current as Record<string, unknown>
    )[key];
  }

  return cleanText(current);
}

function getAvatar(
  data: Record<string, unknown>,
) {
  const paths: string[][] = [
    ["participantPicture"],
    ["participantAvatar"],
    ["participantAvatarUrl"],
    ["participantImage"],
    ["participantImageUrl"],
    ["participantPhoto"],
    ["participantPhotoUrl"],
    ["participantProfilePicture"],
    ["participant_picture"],
    ["participant_avatar"],
    ["participant_avatar_url"],

    ["avatar"],
    ["avatarUrl"],
    ["avatar_url"],
    ["profileImage"],
    ["profileImageUrl"],
    ["profilePicture"],
    ["profilePictureUrl"],
    ["picture"],
    ["pictureUrl"],
    ["photo"],
    ["photoUrl"],
    ["image"],
    ["imageUrl"],

    ["linkedinAvatar"],
    ["linkedinAvatarUrl"],
    ["linkedinProfilePicture"],
    ["linkedinProfilePictureUrl"],
    ["linkedinPhoto"],
    ["linkedinPhotoUrl"],
    ["linkedinImage"],
    ["linkedinImageUrl"],

    ["redditAvatar"],
    ["redditAvatarUrl"],
    ["iconImg"],
    ["icon_img"],
    ["snoovatarImg"],
    ["snoovatar_img"],

    ["participant", "picture"],
    ["participant", "avatar"],
    ["participant", "avatarUrl"],
    ["participant", "imageUrl"],
    ["participant", "profilePicture"],

    ["user", "avatar"],
    ["user", "avatarUrl"],
    ["user", "picture"],
    ["user", "profilePicture"],
    ["profile", "avatar"],
    ["profile", "avatarUrl"],
    ["profile", "picture"],
    ["profile", "profilePicture"],
  ];

  for (const path of paths) {
    const avatar =
      normalizeAvatarUrl(
        nestedText(data, path),
      );

    if (avatar) {
      return avatar;
    }
  }

  return "";
}

function getUsername(
  platform: PlatformKey,
  data: Record<string, unknown>,
) {
  if (platform === "linkedin") {
    return (
      cleanText(
        data.linkedinPublicIdentifier,
      ) ||
      cleanText(
        data.publicIdentifier,
      ) ||
      cleanText(data.linkedinId)
    );
  }

  return normalizeRedditUsername(
    data.redditUsername ||
    data.username ||
    data.participantUsername,
  );
}

function getName(
  platform: PlatformKey,
  data: Record<string, unknown>,
) {
  if (platform === "linkedin") {
    return (
      cleanText(data.fullName) ||
      cleanText(data.name) ||
      cleanText(data.linkedinName) ||
      cleanText(data.displayName) ||
      cleanText(data.participantName) ||
      cleanText(data.title) ||
      "LinkedIn prospect"
    );
  }

  const username =
    normalizeRedditUsername(
      data.redditUsername ||
      data.username ||
      data.participantUsername ||
      data.name,
    );

  return username
    ? `u/${username}`
    : "Reddit prospect";
}

function getProfileUrl(
  platform: PlatformKey,
  data: Record<string, unknown>,
  username: string,
) {
  const explicit =
    cleanText(data.profileUrl) ||
    cleanText(
      data.linkedinProfileUrl,
    ) ||
    cleanText(
      data.redditProfileUrl,
    );

  if (explicit) {
    return explicit;
  }

  if (
    platform === "linkedin" &&
    username
  ) {
    return `https://www.linkedin.com/in/${encodeURIComponent(
      username,
    )}`;
  }

  if (
    platform === "reddit" &&
    username
  ) {
    return `https://www.reddit.com/user/${encodeURIComponent(
      username,
    )}`;
  }

  return "";
}

function normalizeStatus(
  value: unknown,
): AutomationStatus {
  const status =
    cleanText(value)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");

  if (
    status.includes("interested") ||
    status.includes("qualified") ||
    status.includes("positive") ||
    status.includes("meeting") ||
    status.includes("booked")
  ) {
    return "interested";
  }

  if (
    status.includes("replied") ||
    status.includes("reply_received") ||
    status.includes("responded")
  ) {
    return "replied";
  }

  if (
    status.includes("accepted") ||
    status.includes(
      "connection_accepted",
    )
  ) {
    return "accepted";
  }

  if (
    status.includes(
      "connection_requested",
    ) ||
    status.includes(
      "connection_request_sent",
    ) ||
    status.includes("invite_sent") ||
    status.includes(
      "invitation_sent",
    ) ||
    status === "sent" ||
    status.includes("message_sent") ||
    status.includes("posted")
  ) {
    return "sent";
  }

  if (
    status.includes("fail") ||
    status.includes("error") ||
    status.includes("blocked") ||
    status.includes("rejected")
  ) {
    return "failed";
  }

  if (status.includes("skip")) {
    return "skipped";
  }

  if (
    status.includes("running") ||
    status.includes("sending") ||
    status.includes("processing") ||
    status.includes("in_progress")
  ) {
    return "running";
  }

  if (
    status.includes("queued") ||
    status.includes("pending")
  ) {
    return "queued";
  }

  return "not_started";
}

function getAction(
  platform: PlatformKey,
  status: string,
  data: Record<string, unknown>,
) {
  const explicit =
    cleanText(data.action) ||
    cleanText(data.actionType) ||
    cleanText(data.type);

  if (explicit) {
    return explicit
      .replace(/_/g, " ")
      .replace(
        /\b\w/g,
        (character) =>
          character.toUpperCase(),
      );
  }

  const normalized =
    status.toLowerCase();

  if (
    normalized.includes(
      "connection",
    ) ||
    normalized.includes("invite")
  ) {
    return "Connection request";
  }

  return platform === "linkedin"
    ? "Message"
    : "DM";
}

function campaignPlatform(
  campaign: Record<string, unknown>,
): PlatformKey {
  return normalizePlatform(
    campaign.sourcePlatform ||
    campaign.platform ||
    campaign.source,
  );
}

function mapCampaignLead(
  campaignId: string,
  campaignName: string,
  platform: PlatformKey,
  leadDocument:
    QueryDocumentSnapshot<DocumentData>,
  outreachData?:
    Record<string, unknown>,
): AutomationRecord {
  const lead =
    leadDocument.data() as Record<
      string,
      unknown
    >;

  const combined = {
    ...lead,
    ...(outreachData || {}),
  };

  const rawStatus =
    cleanText(
      outreachData?.status,
    ) ||
    cleanText(
      lead.outreachStatus,
    ) ||
    cleanText(
      lead.status,
    ) ||
    "not_started";

  const status =
    normalizeStatus(rawStatus);

  const username =
    getUsername(
      platform,
      combined,
    );

  return {
    id:
      `${campaignId}:${leadDocument.id}`,
    platform,
    campaignId,
    campaignName,
    leadId:
      cleanId(
        outreachData?.leadId,
      ) ||
      leadDocument.id,
    name:
      getName(
        platform,
        combined,
      ),
    username,
    avatarUrl:
      getAvatar(combined),
    profileUrl:
      getProfileUrl(
        platform,
        combined,
        username,
      ),
    action:
      getAction(
        platform,
        rawStatus,
        combined,
      ),
    status,
    rawStatus,
    atMs:
      firstTimestamp(
        outreachData?.requestedAt,
        outreachData?.sentAt,
        outreachData?.outreachSentAt,
        outreachData?.updatedAt,
        lead.outreachSentAt,
        lead.everContactedAt,
        lead.requestedAt,
        lead.sentAt,
        lead.updatedAt,
        lead.createdAt,
      ),
  };
}

async function loadCampaignRecords(
  context: WorkspaceContext,
): Promise<AutomationRecord[]> {
  const workspaceRef =
    doc(
      db,
      "Organisation",
      context.organisationId,
      "WorkSpace",
      context.workspaceId,
    );

  const campaignsSnapshot =
    await getDocs(
      collection(
        workspaceRef,
        "Campaigns",
      ),
    );

  const groups =
    await Promise.all(
      campaignsSnapshot.docs.map(
        async (
          campaignDocument,
        ) => {
          const campaign =
            campaignDocument.data() as Record<
              string,
              unknown
            >;

          const platform =
            campaignPlatform(
              campaign,
            );

          const campaignName =
            cleanText(
              campaign.name,
            ) ||
            cleanText(
              campaign.title,
            ) ||
            "Campaign";

          const [
            leadsSnapshot,
            outreachSnapshot,
          ] =
            await Promise.all([
              getDocs(
                collection(
                  campaignDocument.ref,
                  "Leads",
                ),
              ),
              getDocs(
                collection(
                  campaignDocument.ref,
                  "Outreach",
                ),
              ),
            ]);

          const outreachByLeadId =
            new Map<
              string,
              Record<string, unknown>
            >();

          outreachSnapshot.docs.forEach(
            (
              outreachDocument,
            ) => {
              const data =
                outreachDocument.data() as Record<
                  string,
                  unknown
                >;

              const leadId =
                cleanId(
                  data.leadId,
                ) ||
                outreachDocument.id;

              outreachByLeadId.set(
                leadId,
                data,
              );
            },
          );

          return leadsSnapshot.docs.map(
            (
              leadDocument,
            ) =>
              mapCampaignLead(
                campaignDocument.id,
                campaignName,
                platform,
                leadDocument,
                outreachByLeadId.get(
                  leadDocument.id,
                ),
              ),
          );
        },
      ),
    );

  return groups.flat();
}

function recordIsExecuted(
  record: AutomationRecord,
) {
  return [
    "sent",
    "accepted",
    "replied",
    "interested",
  ].includes(
    record.status,
  );
}

function buildActivitySamples(
  records: AutomationRecord[],
  now = Date.now(),
): ActivitySample[] {
  const start =
    now -
    CHART_RANGE_MS;

  const bucketSize =
    CHART_RANGE_MS /
    CHART_BUCKET_COUNT;

  const result =
    Array.from(
      {
        length:
          CHART_BUCKET_COUNT,
      },
      (
        _,
        index,
      ): ActivitySample => ({
        timestamp:
          start +
          (
            index +
            0.5
          ) *
            bucketSize,
        sent: 0,
        replies: 0,
        interested: 0,
        failed: 0,
      }),
    );

  for (const record of records) {
    if (
      !record.atMs ||
      record.atMs < start ||
      record.atMs > now
    ) {
      continue;
    }

    const index =
      Math.min(
        CHART_BUCKET_COUNT - 1,
        Math.max(
          0,
          Math.floor(
            (
              record.atMs -
              start
            ) /
              bucketSize,
          ),
        ),
      );

    const bucket =
      result[index];

    if (
      recordIsExecuted(
        record,
      )
    ) {
      bucket.sent += 1;
    }

    if (
      record.status ===
        "replied" ||
      record.status ===
        "interested"
    ) {
      bucket.replies += 1;
    }

    if (
      record.status ===
      "interested"
    ) {
      bucket.interested += 1;
    }

    if (
      record.status ===
      "failed"
    ) {
      bucket.failed += 1;
    }
  }

  return result;
}

function formatChartLongTime(
  timestamp: number,
) {
  return new Intl.DateTimeFormat(
    undefined,
    {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    },
  ).format(
    new Date(timestamp),
  );
}

function formatChartMenuTime(
  timestamp: number,
) {
  return new Intl.DateTimeFormat(
    undefined,
    {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    },
  ).format(
    new Date(timestamp),
  );
}

const platformItems: AutomationPlatform[] = ["Reddit", "LinkedIn"];
const generalItems = ["Overview"];
const redditActivityItems = ["Messages", "Comments", "Posts"];
const linkedinActivityItems = ["Messages", "Connections", "Comments", "Posts"];

function timeParts(index: number) {
  const now =
    Date.now();

  const bucketSize =
    CHART_RANGE_MS /
    CHART_BUCKET_COUNT;

  const timestamp =
    now -
    CHART_RANGE_MS +
    (
      index +
      0.5
    ) *
      bucketSize;

  const nextTimestamp =
    Math.min(
      now,
      timestamp +
        bucketSize,
    );

  return {
    long:
      formatChartLongTime(
        timestamp,
      ),
    tooltip:
      formatChartLongTime(
        timestamp,
      ),
    short:
      formatChartMenuTime(
        timestamp,
      ),
    menu:
      formatChartMenuTime(
        timestamp,
      ),
    nextMenu:
      formatChartMenuTime(
        nextTimestamp,
      ),
  };
}


function SmallButton({
  children,
  ariaLabel,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  ariaLabel?: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      className="supa-small-button"
      aria-label={ariaLabel}
      type="button"
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

function Sidebar({
  platform,
  onPlatformChange,
  activeCategory,
  onCategoryChange,
}: {
  platform: AutomationPlatform;
  onPlatformChange: (platform: AutomationPlatform) => void;
  activeCategory: string;
  onCategoryChange: (category: string) => void;
}) {
  const activityItems =
    platform === "LinkedIn"
      ? linkedinActivityItems
      : redditActivityItems;

  return (
    <aside className="supa-sidebar">
      <div className="supa-sidebar-title">Automations</div>

      <div className="supa-sidebar-scroll">
        <SidebarSection
          title="PLATFORMS"
          items={platformItems}
          active={platform}
          onSelect={(item) => {
            onPlatformChange(
              item as AutomationPlatform,
            );
            onCategoryChange(
              "Overview",
            );
          }}
        />

        <div className="supa-divider" />

        <SidebarSection
          title="GENERAL"
          items={generalItems}
          active={
            activeCategory === "Overview"
              ? "Overview"
              : undefined
          }
          onSelect={
            onCategoryChange
          }
        />

        <div className="supa-divider" />

        <SidebarSection
          title="ACTIVITY"
          items={activityItems}
          activityActive={
            activeCategory
          }
          onSelect={
            onCategoryChange
          }
        />

        <div className="supa-divider" />

        <div className="supa-custom-reports">
          <div className="supa-section-label">
            EXECUTION
          </div>

          <div className="supa-empty-report">
            <div className="supa-empty-title">
              Execution log
            </div>

            <div className="supa-empty-copy">
              See the people and actions
              <br />
              Bantico handled on
              <br />
              {platform}
            </div>

            <button
              className="supa-new-report"
              type="button"
            >
              <PlusIcon className="supa-icon-sm" />
              View activity
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}

function SidebarSection({
  title,
  items,
  active,
  activityActive,
  onSelect,
}: {
  title: string;
  items: readonly string[];
  active?: string;
  activityActive?: string;
  onSelect?: (item: string) => void;
}) {
  return (
    <section className="supa-sidebar-section">
      <div className="supa-section-label">
        {title}
      </div>

      <div className="supa-nav-list">
        {items.map((item) => (
          <button
            key={item}
            className={`supa-nav-item ${
              item === active
                ? "is-active"
                : ""
            } ${
              item === activityActive
                ? "is-activity-active"
                : ""
            }`}
            type="button"
            onClick={() =>
              onSelect?.(item)
            }
          >
            {item}
          </button>
        ))}
      </div>
    </section>
  );
}

function SourcePicker({
  platform,
  onPlatformChange,
}: {
  platform: AutomationPlatform;
  onPlatformChange: (platform: AutomationPlatform) => void;
}) {
  return (
    <div className="supa-source-picker">
      <span className="supa-source-label">
        Platform
      </span>

      <button
        className="supa-source-button"
        type="button"
        onClick={() =>
          onPlatformChange(
            platform === "Reddit"
              ? "LinkedIn"
              : "Reddit",
          )
        }
      >
        {platform}
        <ChevronDownIcon className="supa-icon-xs" />
      </button>
    </div>
  );
}

function ChartHeader({ title, value, timestamp }: { title: string; value: string; timestamp?: string | null }) {
  return (
    <div className="supa-chart-header">
      <div>
        <div className="supa-chart-title-row">
          <h3>{title}</h3>
          <button className="supa-info-button" type="button" aria-label={`${title} info`}><InfoIcon /></button>
        </div>
        <div className="supa-chart-value">{value}</div>
        <div className="supa-chart-subvalue">{timestamp || ""}</div>
      </div>
      <SmallButton ariaLabel="Chart display options"><ActivityIcon className="supa-icon-sm" /></SmallButton>
    </div>
  );
}

function Grid({ left, ticks }: { left: number; ticks: string[] }) {
  return (
    <>
      <div className="supa-y-labels" style={{ width: left }}>{ticks.map((t) => <span key={t}>{t}</span>)}</div>
      <div className="supa-grid" style={{ left }}>{ticks.map((_, i) => <i key={i} style={{ top: `${(i / (ticks.length - 1)) * 100}%` }} />)}</div>
    </>
  );
}

function useInteractivePlot(total: number, plotLeft: number, plotRight = 7) {
  const ref = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState<RangeState>({ start: 0, end: total - 1 });
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState(0);
  const [hoverRight, setHoverRight] = useState(false);
  const [menu, setMenu] = useState<MenuState>(null);

  const visibleCount = range.end - range.start + 1;
  const indexFromEvent = (event: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const usable = Math.max(1, rect.width - plotLeft - plotRight);
    if (x < plotLeft || x > rect.width - plotRight) return null;
    const local = Math.min(visibleCount - 1, Math.max(0, Math.floor(((x - plotLeft) / usable) * visibleCount)));
    return { index: range.start + local, x, width: rect.width };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const hit = indexFromEvent(event);
    if (!hit) { setHoverIndex(null); return; }
    setHoverIndex(hit.index);
    setHoverX(hit.x);
    setHoverRight(hit.x > hit.width * 0.68);
  };

  const onPointerLeave = () => setHoverIndex(null);

  const onClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const hit = indexFromEvent(event);
    if (!hit) return;
    const rect = ref.current?.getBoundingClientRect();
    const y = rect ? Math.min(rect.height - 18, Math.max(8, event.clientY - rect.top)) : 20;
    setMenu({ index: hit.index, x: hit.x, y });
  };

  const zoomIn = (index: number) => {
    const currentCount = range.end - range.start + 1;
    const nextCount = Math.max(8, Math.floor(currentCount / 2));
    let start = index - Math.floor(nextCount / 2);
    start = Math.max(0, Math.min(total - nextCount, start));
    setRange({ start, end: start + nextCount - 1 });
    setMenu(null);
    setHoverIndex(null);
  };

  const resetZoom = () => {
    setRange({ start: 0, end: total - 1 });
    setMenu(null);
    setHoverIndex(null);
  };

  return { ref, range, hoverIndex, hoverX, hoverRight, menu, setMenu, onPointerMove, onPointerLeave, onClick, zoomIn, resetZoom };
}

function ChartMenu({ menu, onClose, onZoom, onOpenLogs }: { menu: NonNullable<MenuState>; onClose: () => void; onZoom: () => void; onOpenLogs: () => void }) {
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const from = timeParts(menu.index).menu;
  const to = timeParts(menu.index).nextMenu;
  return (
    <div ref={menuRef} className="supa-menu" style={{ left: menu.x, top: menu.y }} role="menu" onPointerDown={(e) => e.stopPropagation()}>
      <div className="supa-menu-time"><span>{from}</span><ArrowRightIcon className="supa-icon-xs" /><span>{to}</span></div>
      <div className="supa-menu-separator" />
      <button className="supa-menu-item" type="button" role="menuitem" onClick={onZoom}><SearchIcon /><span>Zoom in</span></button>
      <button className="supa-menu-item" type="button" role="menuitem" onClick={onOpenLogs}><ListIcon /><span>View activity</span></button>
    </div>
  );
}

function HoverLineAndTooltip({ x, right, children }: { x: number; right: boolean; children: React.ReactNode }) {
  return (
    <>
      <div className="supa-hover-line" style={{ left: x }} />
      <div className={`supa-tooltip ${right ? "is-right" : "is-left"}`} style={{ left: x }}>{children}</div>
    </>
  );
}

function metricTicks(
  maxValue: number,
  suffix = "",
) {
  const max =
    Math.max(
      1,
      Math.ceil(maxValue),
    );

  return [
    `${max}${suffix}`,
    `${Math.ceil(
      max * 0.75,
    )}${suffix}`,
    `${Math.ceil(
      max * 0.5,
    )}${suffix}`,
    `${Math.ceil(
      max * 0.25,
    )}${suffix}`,
    `0${suffix}`,
  ];
}

function OutreachActivityChart({
  samples,
  total,
  platform,
}: {
  samples: ActivitySample[];
  total: number;
  platform: AutomationPlatform;
}) {
  const p =
    useInteractivePlot(
      samples.length,
      80,
    );

  const visible =
    useMemo(
      () =>
        samples.slice(
          p.range.start,
          p.range.end +
            1,
        ),
      [
        samples,
        p.range,
      ],
    );

  const hovered =
    p.hoverIndex == null
      ? null
      : samples[
          p.hoverIndex
        ];

  const scale =
    Math.max(
      1,
      ...samples.map(
        (sample) =>
          Math.max(
            0,
            sample.sent -
              sample.replies,
          ) +
          Math.max(
            0,
            sample.replies -
              sample.interested,
          ) +
          sample.interested +
          sample.failed,
      ),
    );

  const [
    toast,
    setToast,
  ] =
    useState(false);

  const openActivity =
    () => {
      if (!p.menu) {
        return;
      }

      window.dispatchEvent(
        new CustomEvent(
          "bantico:open-automation-activity",
          {
            detail: {
              platform:
                platform.toLowerCase(),
              from:
                timeParts(
                  p.menu.index,
                ).menu,
              to:
                timeParts(
                  p.menu.index,
                ).nextMenu,
            },
          },
        ),
      );

      p.setMenu(null);
      setToast(true);

      window.setTimeout(
        () =>
          setToast(false),
        1800,
      );
    };

  return (
    <div className="supa-chart-card">
      <ChartHeader
        title="Outreach activity"
        value={String(total)}
        timestamp={
          p.hoverIndex ==
          null
            ? null
            : timeParts(
                p.hoverIndex,
              ).long
        }
      />

      {p.range.start !==
        0 ||
      p.range.end !==
        samples.length -
          1 ? (
        <button
          className="supa-zoom-badge"
          type="button"
          onClick={
            p.resetZoom
          }
        >
          Reset zoom
        </button>
      ) : null}

      <div
        ref={p.ref}
        className="supa-chart-area supa-memory-area"
        onPointerMove={
          p.onPointerMove
        }
        onPointerLeave={
          p.onPointerLeave
        }
        onClick={
          p.onClick
        }
      >
        <Grid
          left={74}
          ticks={
            metricTicks(
              scale,
            )
          }
        />

        <div
          className="supa-bars"
          style={{
            left: 80,
          }}
        >
          {visible.map(
            (
              sample,
              index,
            ) => {
              const sentOnly =
                Math.max(
                  0,
                  sample.sent -
                    sample.replies,
                );

              const replyOnly =
                Math.max(
                  0,
                  sample.replies -
                    sample.interested,
                );

              return (
                <div
                  className="supa-stack"
                  key={
                    p.range
                      .start +
                    index
                  }
                >
                  <span
                    className="used"
                    style={{
                      height: `${
                        (
                          sentOnly /
                          scale
                        ) *
                        100
                      }%`,
                    }}
                  />

                  <span
                    className="cache"
                    style={{
                      height: `${
                        (
                          replyOnly /
                          scale
                        ) *
                        100
                      }%`,
                    }}
                  />

                  <span
                    className="free"
                    style={{
                      height: `${
                        (
                          sample.interested /
                          scale
                        ) *
                        100
                      }%`,
                    }}
                  />

                  <span
                    className="swap"
                    style={{
                      height: `${
                        (
                          sample.failed /
                          scale
                        ) *
                        100
                      }%`,
                    }}
                  />
                </div>
              );
            },
          )}
        </div>

        {hovered &&
        p.hoverIndex !=
          null ? (
          <HoverLineAndTooltip
            x={p.hoverX}
            right={
              p.hoverRight
            }
          >
            <div className="supa-tooltip-zone">
              {platform}
            </div>

            <div className="supa-tooltip-time">
              {
                timeParts(
                  p.hoverIndex,
                ).tooltip
              }
            </div>

            <TooltipMetric
              color="#E9B84C"
              label="Failed"
              value={String(
                hovered.failed,
              )}
            />

            <TooltipMetric
              color="#0F8B63"
              label="Interested"
              value={String(
                hovered.interested,
              )}
            />

            <TooltipMetric
              color="#D97706"
              label="Replies"
              value={String(
                hovered.replies,
              )}
            />

            <TooltipMetric
              color="#3ECF8E"
              label="Sent"
              value={String(
                hovered.sent,
              )}
            />

            <div className="supa-tooltip-separator" />

            <div className="supa-tooltip-total-label">
              Total actions
            </div>

            <div className="supa-tooltip-total">
              {
                hovered.sent +
                hovered.failed
              }
            </div>
          </HoverLineAndTooltip>
        ) : null}

        {p.menu ? (
          <ChartMenu
            menu={p.menu}
            onClose={() =>
              p.setMenu(
                null,
              )
            }
            onZoom={() =>
              p.zoomIn(
                p.menu!
                  .index,
              )
            }
            onOpenLogs={
              openActivity
            }
          />
        ) : null}
      </div>

      <Timeline
        start={
          p.range.start
        }
        end={
          p.range.end
        }
      />

      <Legend
        items={[
          [
            "#3ECF8E",
            "Sent",
          ],
          [
            "#D97706",
            "Replies",
          ],
          [
            "#0F8B63",
            "Interested",
          ],
          [
            "#E9B84C",
            "Failed",
          ],
        ]}
      />

      {toast ? (
        <div className="supa-toast">
          Activity range selected
        </div>
      ) : null}
    </div>
  );
}

function RepliesChart({
  samples,
  totalReplies,
  totalSent,
  platform,
}: {
  samples: ActivitySample[];
  totalReplies: number;
  totalSent: number;
  platform: AutomationPlatform;
}) {
  const p =
    useInteractivePlot(
      samples.length,
      80,
    );

  const visible =
    useMemo(
      () =>
        samples.slice(
          p.range.start,
          p.range.end +
            1,
        ),
      [
        samples,
        p.range,
      ],
    );

  const hovered =
    p.hoverIndex == null
      ? null
      : samples[
          p.hoverIndex
        ];

  const scale =
    Math.max(
      1,
      ...samples.map(
        (sample) =>
          Math.max(
            sample.sent,
            sample.replies,
          ),
      ),
    );

  const sentPeak =
    Math.max(
      0,
      ...samples.map(
        (sample) =>
          sample.sent,
      ),
    );

  const [
    toast,
    setToast,
  ] =
    useState(false);

  const openActivity =
    () => {
      if (!p.menu) {
        return;
      }

      window.dispatchEvent(
        new CustomEvent(
          "bantico:open-automation-activity",
          {
            detail: {
              platform:
                platform.toLowerCase(),
              type:
                "replies",
              from:
                timeParts(
                  p.menu.index,
                ).menu,
              to:
                timeParts(
                  p.menu.index,
                ).nextMenu,
            },
          },
        ),
      );

      p.setMenu(null);
      setToast(true);

      window.setTimeout(
        () =>
          setToast(false),
        1800,
      );
    };

  const sentLineTop =
    sentPeak <= 0
      ? 100
      : Math.max(
          0,
          Math.min(
            100,
            100 -
              (
                sentPeak /
                scale
              ) *
                100,
          ),
        );

  return (
    <div className="supa-chart-card">
      <ChartHeader
        title="Replies"
        value={String(
          totalReplies,
        )}
        timestamp={
          p.hoverIndex ==
          null
            ? null
            : timeParts(
                p.hoverIndex,
              ).long
        }
      />

      {p.range.start !==
        0 ||
      p.range.end !==
        samples.length -
          1 ? (
        <button
          className="supa-zoom-badge"
          type="button"
          onClick={
            p.resetZoom
          }
        >
          Reset zoom
        </button>
      ) : null}

      <div
        ref={p.ref}
        className="supa-chart-area supa-commitment-area"
        onPointerMove={
          p.onPointerMove
        }
        onPointerLeave={
          p.onPointerLeave
        }
        onClick={
          p.onClick
        }
      >
        <Grid
          left={74}
          ticks={
            metricTicks(
              scale,
            )
          }
        />

        <div
          className="supa-commit-limit"
          style={{
            left: 80,
            top: `${sentLineTop}%`,
          }}
        />

        <div
          className="supa-bars supa-single-bars"
          style={{
            left: 80,
          }}
        >
          {visible.map(
            (
              sample,
              index,
            ) => (
              <div
                className="supa-commit-bar"
                key={
                  p.range
                    .start +
                  index
                }
                style={{
                  height: `${
                    (
                      sample.replies /
                      scale
                    ) *
                    100
                  }%`,
                }}
              />
            ),
          )}
        </div>

        {hovered &&
        p.hoverIndex !=
          null ? (
          <HoverLineAndTooltip
            x={p.hoverX}
            right={
              p.hoverRight
            }
          >
            <div className="supa-tooltip-zone">
              {platform}
            </div>

            <div className="supa-tooltip-time">
              {
                timeParts(
                  p.hoverIndex,
                ).tooltip
              }
            </div>

            <TooltipMetric
              dashed
              label="Outreach sent"
              value={String(
                hovered.sent,
              )}
            />

            <TooltipMetric
              color="#3ECF8E"
              label="Replies"
              value={String(
                hovered.replies,
              )}
            />

            <div className="supa-tooltip-separator" />

            <div className="supa-tooltip-total-label">
              Replies
            </div>

            <div className="supa-tooltip-total">
              {
                hovered.replies
              }
            </div>
          </HoverLineAndTooltip>
        ) : null}

        {p.menu ? (
          <ChartMenu
            menu={p.menu}
            onClose={() =>
              p.setMenu(
                null,
              )
            }
            onZoom={() =>
              p.zoomIn(
                p.menu!
                  .index,
              )
            }
            onOpenLogs={
              openActivity
            }
          />
        ) : null}
      </div>

      <Timeline
        start={
          p.range.start
        }
        end={
          p.range.end
        }
      />

      <Legend
        items={[
          [
            "dashed",
            `Outreach sent (${totalSent})`,
          ],
          [
            "#3ECF8E",
            "Replies",
          ],
        ]}
      />

      {toast ? (
        <div className="supa-toast">
          Activity range selected
        </div>
      ) : null}
    </div>
  );
}

function FailureRateChart({
  samples,
  failureRate,
  platform,
}: {
  samples: ActivitySample[];
  failureRate: number;
  platform: AutomationPlatform;
}) {
  const rates =
    useMemo(
      () =>
        samples.map(
          (sample) => {
            const attempts =
              sample.sent +
              sample.failed;

            return attempts >
              0
              ? (
                  sample.failed /
                  attempts
                ) *
                  100
              : 0;
          },
        ),
      [samples],
    );

  const p =
    useInteractivePlot(
      rates.length,
      66,
    );

  const visible =
    useMemo(
      () =>
        rates.slice(
          p.range.start,
          p.range.end +
            1,
        ),
      [
        rates,
        p.range,
      ],
    );

  const value =
    p.hoverIndex == null
      ? null
      : rates[
          p.hoverIndex
        ];

  const [
    toast,
    setToast,
  ] =
    useState(false);

  const openActivity =
    () => {
      if (!p.menu) {
        return;
      }

      window.dispatchEvent(
        new CustomEvent(
          "bantico:open-automation-activity",
          {
            detail: {
              platform:
                platform.toLowerCase(),
              type:
                "failed",
              from:
                timeParts(
                  p.menu.index,
                ).menu,
              to:
                timeParts(
                  p.menu.index,
                ).nextMenu,
            },
          },
        ),
      );

      p.setMenu(null);
      setToast(true);

      window.setTimeout(
        () =>
          setToast(false),
        1800,
      );
    };

  return (
    <div className="supa-chart-card supa-cpu-card">
      <ChartHeader
        title="Failure rate"
        value={`${failureRate.toFixed(
          1,
        )}%`}
        timestamp={
          p.hoverIndex ==
          null
            ? null
            : timeParts(
                p.hoverIndex,
              ).long
        }
      />

      {p.range.start !==
        0 ||
      p.range.end !==
        rates.length -
          1 ? (
        <button
          className="supa-zoom-badge"
          type="button"
          onClick={
            p.resetZoom
          }
        >
          Reset zoom
        </button>
      ) : null}

      <div
        ref={p.ref}
        className="supa-chart-area supa-cpu-area"
        onPointerMove={
          p.onPointerMove
        }
        onPointerLeave={
          p.onPointerLeave
        }
        onClick={
          p.onClick
        }
      >
        <Grid
          left={60}
          ticks={[
            "100%",
            "75%",
            "50%",
            "25%",
            "0%",
          ]}
        />

        <div
          className="supa-bars supa-cpu-bars"
          style={{
            left: 66,
          }}
        >
          {visible.map(
            (
              rate,
              index,
            ) => (
              <div
                className="supa-cpu-bar"
                key={
                  p.range
                    .start +
                  index
                }
                style={{
                  height: `${Math.max(
                    0,
                    Math.min(
                      100,
                      rate,
                    ),
                  )}%`,
                }}
              />
            ),
          )}
        </div>

        {value != null &&
        p.hoverIndex !=
          null ? (
          <HoverLineAndTooltip
            x={p.hoverX}
            right={
              p.hoverRight
            }
          >
            <div className="supa-tooltip-zone">
              {platform}
            </div>

            <div className="supa-tooltip-time">
              {
                timeParts(
                  p.hoverIndex,
                ).tooltip
              }
            </div>

            <TooltipMetric
              color="#EDC35E"
              label="Failure rate"
              value={`${value.toFixed(
                1,
              )}%`}
            />
          </HoverLineAndTooltip>
        ) : null}

        {p.menu ? (
          <ChartMenu
            menu={p.menu}
            onClose={() =>
              p.setMenu(
                null,
              )
            }
            onZoom={() =>
              p.zoomIn(
                p.menu!
                  .index,
              )
            }
            onOpenLogs={
              openActivity
            }
          />
        ) : null}
      </div>

      <Timeline
        start={
          p.range.start
        }
        end={
          p.range.end
        }
        left={66}
      />

      {toast ? (
        <div className="supa-toast">
          Activity range selected
        </div>
      ) : null}
    </div>
  );
}



function automationRecordMatchesCategory(
  record: AutomationRecord,
  category: string,
) {
  const value = `${record.action} ${record.rawStatus}`
    .toLowerCase()
    .replace(/[_-]+/g, " ");

  if (category === "Messages") {
    return (
      value.includes("message") ||
      /(^|\s)dm($|\s)/.test(value) ||
      value.includes("direct message")
    );
  }

  if (category === "Connections") {
    return (
      value.includes("connection") ||
      value.includes("connect request") ||
      value.includes("invite") ||
      value.includes("invitation")
    );
  }

  if (category === "Comments") {
    return value.includes("comment");
  }

  if (category === "Posts") {
    return value.includes("post");
  }

  return false;
}

function automationStatusLabel(status: AutomationStatus) {
  return status
    .replace(/_/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function automationStatusClass(status: AutomationStatus) {
  if (["accepted", "replied", "interested", "sent"].includes(status)) {
    return "is-positive";
  }

  if (status === "failed") {
    return "is-failed";
  }

  return "";
}

function formatAutomationTime(atMs: number) {
  if (!atMs) return "—";

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(atMs));
}

function getRedditFallbackAvatar(
  username: string,
) {
  let hash = 0;

  for (const character of username) {
    hash =
      (hash * 31 +
        character.charCodeAt(0)) >>>
      0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function PersonAvatar({
  src,
  name,
  username,
  platform,
}: {
  src: string;
  name: string;
  username: string;
  platform: AutomationPlatform;
}) {
  const [
    imageFailed,
    setImageFailed,
  ] = useState(false);

  const [
    fallbackFailed,
    setFallbackFailed,
  ] = useState(false);

  const redditUsername =
    String(username || name || "")
      .replace(/^\/?u\//i, "")
      .trim();

  const redditFallback =
    platform === "Reddit" &&
    redditUsername
      ? getRedditFallbackAvatar(
          redditUsername,
        )
      : "";

  if (
    platform === "Reddit" &&
    (!src || imageFailed) &&
    redditFallback &&
    !fallbackFailed
  ) {
    return (
      <img
        className="supa-person-avatar"
        src={redditFallback}
        alt={`${name} Reddit profile`}
        referrerPolicy="no-referrer"
        onError={() =>
          setFallbackFailed(true)
        }
      />
    );
  }

  if (!src || imageFailed) {
    return (
      <span
        className="supa-person-avatar-fallback"
        aria-label={`${name} has no profile image`}
      >
        <User aria-hidden="true" />
      </span>
    );
  }

  return (
    <img
      className="supa-person-avatar"
      src={src}
      alt={`${name} profile`}
      referrerPolicy="no-referrer"
      onError={() =>
        setImageFailed(true)
      }
    />
  );
}

function AutomationPeopleList({
  records,
  category,
  platform,
}: {
  records: AutomationRecord[];
  category: string;
  platform: AutomationPlatform;
}) {
  return (
    <section className="supa-people-section">
      <div className="supa-people-section-head">
        <div className="supa-people-section-title">{category}</div>
        <div className="supa-people-section-count">
          {records.length} {records.length === 1 ? "person" : "people"}
        </div>
      </div>

      <div className="supa-people-list">
        <div className="supa-people-head" aria-hidden="true">
          <span>Person</span>
          <span>Campaign</span>
          <span>Action</span>
          <span>Status</span>
          <span style={{ textAlign: "right" }}>Activity</span>
        </div>

        {records.length === 0 ? (
          <div className="supa-people-empty">
            No {category.toLowerCase()} activity found for {platform} in the last 7 days.
          </div>
        ) : (
          records.map((record) => {
            const primaryName = record.name || record.username || "Unknown person";
            const secondaryName = record.username
              ? platform === "Reddit"
                ? record.username.startsWith("u/")
                  ? record.username
                  : `u/${record.username}`
                : record.username
              : "";
            const row = (
              <>
                <div className="supa-person-primary">
                  <PersonAvatar
                    src={record.avatarUrl}
                    name={primaryName}
                    username={record.username}
                    platform={platform}
                  />

                  <div className="supa-person-copy">
                    <div className="supa-person-name">{primaryName}</div>
                    {secondaryName && secondaryName !== primaryName ? (
                      <div className="supa-person-username">{secondaryName}</div>
                    ) : null}
                  </div>
                </div>

                <div className="supa-person-cell" title={record.campaignName}>
                  {record.campaignName || "Campaign"}
                </div>

                <div className="supa-person-cell" title={record.action}>
                  {record.action || category.slice(0, -1)}
                </div>

                <div className={`supa-person-status ${automationStatusClass(record.status)}`}>
                  <span className="supa-person-status-dot" />
                  <span>{automationStatusLabel(record.status)}</span>
                </div>

                <div className="supa-person-time">{formatAutomationTime(record.atMs)}</div>
              </>
            );

            if (record.profileUrl) {
              return (
                <a
                  key={record.id}
                  className="supa-person-row"
                  href={record.profileUrl}
                  target="_blank"
                  rel="noreferrer"
                  title={`Open ${primaryName}`}
                >
                  {row}
                </a>
              );
            }

            return (
              <div key={record.id} className="supa-person-row">
                {row}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

function TooltipMetric({ color, dashed, label, value, pct }: { color?: string; dashed?: boolean; label: string; value: string; pct?: string }) {
  return (
    <div className="supa-tooltip-row">
      {dashed ? <span className="supa-dashed-key" /> : <span className="supa-dot-key" style={{ background: color }} />}
      <span className="supa-tooltip-name">{label}</span>
      <strong>{value}{pct ? <> <span className="pct">{pct}</span></> : null}</strong>
    </div>
  );
}

function Timeline({ start, end, left = 80 }: { start: number; end: number; left?: number }) {
  return (
    <div className="supa-timeline" style={{ marginLeft: left }}>
      <span>{timeParts(start).long}</span>
      <span>{timeParts(end).long}</span>
    </div>
  );
}

function Legend({ items }: { items: [string, string][] }) {
  return (
    <div className="supa-legend">
      {items.map(([color, label]) => (
        <div key={label} className="supa-legend-item">
          {color === "dashed" ? <span className="supa-dashed-key" /> : <span className="supa-dot-key" style={{ background: color }} />}
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

export default function SupabaseDatabaseUI() {
  const {
    user,
    loading:
      workspaceLoading,
    organisationId,
    workspaceId,
  } =
    useWorkspace();

  const [
    platform,
    setPlatform,
  ] =
    useState<AutomationPlatform>(
      "Reddit",
    );

  const [
    activeCategory,
    setActiveCategory,
  ] =
    useState<string>(
      "Overview",
    );

  const [
    records,
    setRecords,
  ] =
    useState<
      AutomationRecord[]
    >([]);

  const [
    loading,
    setLoading,
  ] =
    useState(true);

  const [
    error,
    setError,
  ] =
    useState("");

  const workspaceContext =
    useMemo<
      WorkspaceContext | null
    >(
      () => {
        const nextOrganisationId =
          cleanId(
            organisationId,
          );

        const nextWorkspaceId =
          cleanId(
            workspaceId,
          );

        if (
          !nextOrganisationId ||
          !nextWorkspaceId
        ) {
          return null;
        }

        return {
          organisationId:
            nextOrganisationId,
          workspaceId:
            nextWorkspaceId,
        };
      },
      [
        organisationId,
        workspaceId,
      ],
    );

  const loadData =
    useCallback(
      async () => {
        if (
          !workspaceContext ||
          !user
        ) {
          return;
        }

        try {
          setError("");

          const nextRecords =
            await loadCampaignRecords(
              workspaceContext,
            );

          setRecords(
            nextRecords,
          );
        } catch (
          loadError
        ) {
          console.error(
            "[Bantico Automations] Could not load real campaign activity:",
            loadError,
          );

          setError(
            loadError instanceof
              Error
              ? loadError.message
              : "Automation data could not be loaded.",
          );
        } finally {
          setLoading(false);
        }
      },
      [
        user,
        workspaceContext,
      ],
    );

  useEffect(() => {
    if (
      workspaceLoading
    ) {
      setLoading(true);
      return;
    }

    if (
      !user ||
      !workspaceContext
    ) {
      setLoading(false);
      return;
    }

    setLoading(true);
    void loadData();

    const intervalId =
      window.setInterval(
        () => {
          if (
            document.visibilityState ===
            "visible"
          ) {
            void loadData();
          }
        },
        30_000,
      );

    return () =>
      window.clearInterval(
        intervalId,
      );
  }, [
    loadData,
    user?.uid,
    workspaceLoading,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  const platformKey:
    PlatformKey =
    platform ===
    "LinkedIn"
      ? "linkedin"
      : "reddit";

  const now =
    Date.now();

  const rangeStart =
    now -
    CHART_RANGE_MS;

  const platformRecords =
    useMemo(
      () =>
        records.filter(
          (record) =>
            record.platform ===
              platformKey &&
            record.atMs >=
              rangeStart &&
            record.atMs <=
              now,
        ),
      [
        records,
        platformKey,
        rangeStart,
        now,
      ],
    );

  const executed =
    platformRecords.filter(
      recordIsExecuted,
    );

  const totalSent =
    executed.length;

  const totalReplies =
    platformRecords.filter(
      (record) =>
        record.status ===
          "replied" ||
        record.status ===
          "interested",
    ).length;

  const totalInterested =
    platformRecords.filter(
      (record) =>
        record.status ===
        "interested",
    ).length;

  const totalFailed =
    platformRecords.filter(
      (record) =>
        record.status ===
        "failed",
    ).length;

  const attempts =
    totalSent +
    totalFailed;

  const failureRate =
    attempts > 0
      ? (
          totalFailed /
          attempts
        ) *
        100
      : 0;

  const samples =
    useMemo(
      () =>
        buildActivitySamples(
          platformRecords,
        ),
      [platformRecords],
    );

  const categoryRecords =
    useMemo(
      () => {
        if (activeCategory === "Overview") {
          return [];
        }

        return platformRecords
          .filter((record) =>
            automationRecordMatchesCategory(
              record,
              activeCategory,
            ),
          )
          .sort((first, second) =>
            second.atMs - first.atMs,
          );
      },
      [
        activeCategory,
        platformRecords,
      ],
    );

  const rangeStartText =
    formatChartLongTime(
      now -
        CHART_RANGE_MS,
    );

  const rangeEndText =
    formatChartLongTime(
      now,
    );

  const handlePlatformChange =
    (
      nextPlatform:
        AutomationPlatform,
    ) => {
      setPlatform(
        nextPlatform,
      );
      setActiveCategory(
        "Overview",
      );
    };

  return (
    <>
      <style>{styles}</style>

      <div className="supa-page-shell">
        <Sidebar
          platform={platform}
          onPlatformChange={
            handlePlatformChange
          }
          activeCategory={
            activeCategory
          }
          onCategoryChange={
            setActiveCategory
          }
        />

        <main className="supa-main">
          <div className="supa-content">
            <div className="supa-page-head">
              <h1>{platform}</h1>

              <SourcePicker
                platform={platform}
                onPlatformChange={
                  handlePlatformChange
                }
              />
            </div>

            <div className="supa-toolbar-row">
              <div className="supa-toolbar">
                <SmallButton>
                  <BookIcon className="supa-icon-sm" />
                  <span>
                    Activity
                  </span>
                </SmallButton>

                <SmallButton
                  ariaLabel="Refresh report"
                  onClick={() =>
                    void loadData()
                  }
                  disabled={
                    loading
                  }
                >
                  <RefreshIcon className="supa-icon-sm" />
                </SmallButton>

                <SmallButton ariaLabel="Settings">
                  <SettingsIcon className="supa-icon-sm" />
                </SmallButton>

                <SmallButton>
                  <span className="supa-clock">
                    ◷
                  </span>
                  <span>
                    Last 7 days
                  </span>
                </SmallButton>

                <span className="supa-range">
                  {rangeStartText}
                  &nbsp;&nbsp;→&nbsp;&nbsp;
                  {rangeEndText}
                </span>
              </div>
            </div>

            {error ? (
              <div
                style={{
                  marginBottom:
                    12,
                  color:
                    "#b43f32",
                  fontSize:
                    12,
                }}
              >
                {error}
              </div>
            ) : null}

            {activeCategory === "Overview" ? (
              <>
                <div className="supa-card-stack">
                  <OutreachActivityChart
                    samples={samples}
                    total={totalSent}
                    platform={platform}
                  />

                  <RepliesChart
                    samples={samples}
                    totalReplies={totalReplies}
                    totalSent={totalSent}
                    platform={platform}
                  />

                  <FailureRateChart
                    samples={samples}
                    failureRate={failureRate}
                    platform={platform}
                  />
                </div>

                <div
                  style={{
                    marginTop: 14,
                    color: "#777",
                    fontSize: 11,
                  }}
                >
                  {totalSent} sent · {totalReplies} replies · {totalInterested} interested · {totalFailed} failed
                </div>
              </>
            ) : (
              <AutomationPeopleList
                records={categoryRecords}
                category={activeCategory}
                platform={platform}
              />
            )}
          </div>
        </main>
      </div>
    </>
  );
}
