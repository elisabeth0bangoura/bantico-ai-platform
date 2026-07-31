"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Loader2, X } from "lucide-react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  onSnapshot,
  type DocumentData,
} from "firebase/firestore";
import { useParams, useSearchParams } from "next/navigation";

import { auth, db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";

const CONNECT_SLACK_URL =
  process.env.NEXT_PUBLIC_CONNECT_SLACK_URL ||
  "https://connectslack-snzoakuexq-ey.a.run.app";

const SLACK_CLIENT_ID =
  process.env.NEXT_PUBLIC_SLACK_CLIENT_ID ||
  "11113577406272.11085336651906";

// ─── Types ────────────────────────────────────────────────────────────────────

type IntegrationsSettingsSectionProps = {
  selectedProjectId?: string;
  ownerUidForReads?: string | null;
  businessId?: string | null;
  workspaceId?: string | null;
};

type ProjectRow = {
  id: string;
  projectId?: string;
  name?: string;
  projectName?: string;
  domainHost?: string;
  domain?: string;
  websiteUrl?: string;
  business_domain_link?: string;
  active?: boolean;
  archived?: boolean;
  deleted?: boolean;
  status?: string;
  projectToken?: string;
  workspaceToken?: string;
  trackingToken?: string;
};

type BanticoScopeLike = {
  ownerUidForReads?: string | null;
  ownerUid?: string | null;
  businessId?: string | null;
  workspaceId?: string | null;
  selectedWorkspaceId?: string | null;
  currentWorkspaceId?: string | null;
  activeWorkspaceId?: string | null;
  ownerBusinessId?: string | null;
  activeBusinessId?: string | null;
  selectedBusinessId?: string | null;
  panelUserId?: string | null;
  userId?: string | null;
  uid?: string | null;
  business?: { id?: string | null; businessId?: string | null } | null;
  workspace?: { id?: string | null; businessId?: string | null; ownerUidForReads?: string | null } | null;
  selectedWorkspace?: { id?: string | null; businessId?: string | null; ownerUidForReads?: string | null } | null;
  currentWorkspace?: { id?: string | null; businessId?: string | null; ownerUidForReads?: string | null } | null;
  activeWorkspace?: { id?: string | null; businessId?: string | null; ownerUidForReads?: string | null } | null;
  projectIdForReads?: string | null;
  panelProjectId?: string | null;
  selectedProjectId?: string | null;
  currentProjectId?: string | null;
  activeProjectId?: string | null;
  projectId?: string | null;
  selectedProject?: { id?: string | null; projectId?: string | null } | null;
  currentProject?: { id?: string | null; projectId?: string | null } | null;
  activeProject?: { id?: string | null; projectId?: string | null } | null;
  project?: { id?: string | null; projectId?: string | null } | null;
} | null | undefined;

type SlackStatus = {
  connected: boolean;
  webhookUrl: string;
  channelName: string;
  channelId: string;
  teamName: string;
  teamId: string;
};

type GmailStatus = {
  connected: boolean;
  email: string;
};

const EMPTY_SLACK_STATUS: SlackStatus = { connected: false, webhookUrl: "", channelName: "", channelId: "", teamName: "", teamId: "" };
const EMPTY_GMAIL_STATUS: GmailStatus = { connected: false, email: "" };

const PROJECT_STORAGE_KEYS = ["bantico:selectedProjectId", "selectedProjectId", "projectId", "projectIdForReads"];
const PROJECT_CHANGE_EVENTS = ["bantico:project-changed", "bantico:selected-project-change", "bantico:selectedProjectChanged"];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function clsx(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function cleanString(value: unknown): string {
  const clean = String(value ?? "").trim();
  if (!clean || clean === "null" || clean === "undefined" || clean === "[object Object]") return "";
  return clean;
}

function cleanProjectId(value: unknown): string {
  if (Array.isArray(value)) return cleanProjectId(value[0]);
  if (value && typeof value === "object") {
    const r = value as Record<string, unknown>;
    return cleanProjectId(r.projectIdForReads) || cleanProjectId(r.projectId) || cleanProjectId(r.selectedProjectId) || cleanProjectId(r.currentProjectId) || cleanProjectId(r.activeProjectId) || cleanProjectId(r.defaultProjectId) || cleanProjectId(r.id) || "";
  }
  return cleanString(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function normalizeOptionalString(value: unknown): string | null {
  const str = cleanString(value);
  return str.length ? str : null;
}

function firstString(records: Array<Record<string, unknown>>, keys: string[]) {
  for (const record of records) {
    for (const key of keys) {
      const value = normalizeOptionalString(record[key]);
      if (value) return value;
    }
  }
  return "";
}

function routeParamToString(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return cleanString(value[0]);
  return cleanString(value);
}

function readSearchParam(searchParams: ReturnType<typeof useSearchParams>, keys: string[]) {
  for (const key of keys) {
    const value = cleanString(searchParams.get(key));
    if (value) return value;
  }
  return "";
}

function getOwnerUidForReadsFromScope(scope: BanticoScopeLike) {
  return cleanString(scope?.ownerUidForReads || scope?.ownerUid || scope?.businessId || scope?.workspaceId || scope?.selectedWorkspaceId || scope?.currentWorkspaceId || scope?.activeWorkspaceId || scope?.ownerBusinessId || scope?.activeBusinessId || scope?.selectedBusinessId || scope?.workspace?.ownerUidForReads || scope?.selectedWorkspace?.ownerUidForReads || scope?.currentWorkspace?.ownerUidForReads || scope?.activeWorkspace?.ownerUidForReads || scope?.workspace?.businessId || scope?.selectedWorkspace?.businessId || scope?.currentWorkspace?.businessId || scope?.activeWorkspace?.businessId || scope?.business?.businessId || scope?.business?.id || scope?.workspace?.id || scope?.panelUserId || scope?.userId || scope?.uid || "");
}

function getWorkspaceIdFromScope(scope: BanticoScopeLike) {
  return cleanString(scope?.workspaceId || scope?.selectedWorkspaceId || scope?.currentWorkspaceId || scope?.activeWorkspaceId || scope?.workspace?.id || scope?.selectedWorkspace?.id || scope?.currentWorkspace?.id || scope?.activeWorkspace?.id || scope?.businessId || scope?.ownerUidForReads || "");
}

function getProjectIdFromScope(scope: BanticoScopeLike) {
  return cleanProjectId(scope?.projectIdForReads || scope?.panelProjectId || scope?.selectedProjectId || scope?.currentProjectId || scope?.activeProjectId || scope?.projectId || scope?.selectedProject?.id || scope?.selectedProject?.projectId || scope?.currentProject?.id || scope?.currentProject?.projectId || scope?.activeProject?.id || scope?.activeProject?.projectId || scope?.project?.id || scope?.project?.projectId || "");
}

function getStoredProjectId(ownerUidForReads?: string | null) {
  if (typeof window === "undefined") return "";
  const owner = cleanString(ownerUidForReads);
  const keys = owner ? [`bantico:${owner}:selectedProjectId`, ...PROJECT_STORAGE_KEYS] : PROJECT_STORAGE_KEYS;
  for (const key of keys) {
    try { const value = cleanProjectId(window.localStorage.getItem(key)); if (value) return value; } catch {}
  }
  return "";
}

function persistSelectedProject(projectId: string, ownerUidForReads?: string | null) {
  if (typeof window === "undefined") return;
  const cleanProject = cleanProjectId(projectId);
  const cleanOwner = cleanString(ownerUidForReads);
  if (!cleanProject) return;
  let changed = false;
  for (const key of PROJECT_STORAGE_KEYS) {
    if (window.localStorage.getItem(key) !== cleanProject) { window.localStorage.setItem(key, cleanProject); changed = true; }
  }
  if (cleanOwner) {
    const scopedKey = `bantico:${cleanOwner}:selectedProjectId`;
    if (window.localStorage.getItem(scopedKey) !== cleanProject) { window.localStorage.setItem(scopedKey, cleanProject); changed = true; }
  }
  if (!changed) return;
  for (const eventName of PROJECT_CHANGE_EVENTS) {
    window.dispatchEvent(new CustomEvent(eventName, { detail: { projectId: cleanProject, ownerUidForReads: cleanOwner } }));
  }
}

function getProjectCanonicalId(project: ProjectRow) {
  return cleanProjectId(project.projectId) || cleanProjectId(project.id);
}

function storeSelectedProject(project: ProjectRow, ownerUidForReads?: string | null) {
  if (typeof window === "undefined") return;
  const projectId = getProjectCanonicalId(project);
  const projectName = project.projectName || project.name || "";
  const projectDomain = project.domainHost || project.domain || project.websiteUrl || project.business_domain_link || "";
  persistSelectedProject(projectId, ownerUidForReads);
  if (projectName) window.localStorage.setItem("bantico:selectedProjectName", projectName);
  if (projectDomain) window.localStorage.setItem("bantico:selectedProjectDomain", projectDomain);
}

function isActiveProject(project: ProjectRow) {
  const status = cleanString(project.status).toLowerCase();
  return project.active !== false && project.archived !== true && project.deleted !== true && status !== "archived" && status !== "deleted";
}

function resolveOwnerUidFromInputs(params: { ownerUidForReads?: string | null; businessId?: string | null; workspaceId?: string | null; searchParams: ReturnType<typeof useSearchParams>; routeParams: Record<string, string | string[] | undefined>; scope: BanticoScopeLike; currentUser: User | null; }) {
  const { ownerUidForReads, businessId, workspaceId, searchParams, routeParams, scope, currentUser } = params;
  return cleanString(ownerUidForReads) || cleanString(businessId) || cleanString(workspaceId) || readSearchParam(searchParams, ["ownerUidForReads", "ownerUid", "businessId", "business_id", "workspaceId", "workspace_id", "bid", "wid"]) || routeParamToString(routeParams.ownerUidForReads) || routeParamToString(routeParams.ownerUid) || routeParamToString(routeParams.businessId) || routeParamToString(routeParams.workspaceId) || getOwnerUidForReadsFromScope(scope) || cleanString(currentUser?.uid) || "";
}

function resolveWorkspaceIdFromInputs(params: { workspaceId?: string | null; businessId?: string | null; ownerUidForReads: string; searchParams: ReturnType<typeof useSearchParams>; routeParams: Record<string, string | string[] | undefined>; scope: BanticoScopeLike; }) {
  const { workspaceId, businessId, ownerUidForReads, searchParams, routeParams, scope } = params;
  return cleanString(workspaceId) || cleanString(businessId) || readSearchParam(searchParams, ["workspaceId", "workspace", "workspace_id", "wid"]) || routeParamToString(routeParams.workspaceId) || routeParamToString(routeParams.workspace) || getWorkspaceIdFromScope(scope) || ownerUidForReads;
}

function resolveProjectIdFromInputs(params: { selectedProjectId?: string; searchParams: ReturnType<typeof useSearchParams>; routeParams: Record<string, string | string[] | undefined>; scope: BanticoScopeLike; ownerUidForReads: string; }) {
  const { selectedProjectId, searchParams, routeParams, scope, ownerUidForReads } = params;
  return cleanProjectId(selectedProjectId) || cleanProjectId(readSearchParam(searchParams, ["projectIdForReads", "projectId", "project", "pid", "project_id", "activeProjectId", "selectedProjectId", "currentProjectId"])) || cleanProjectId(routeParamToString(routeParams.projectId)) || cleanProjectId(routeParamToString(routeParams.project)) || cleanProjectId(routeParamToString(routeParams.pid)) || cleanProjectId(routeParamToString(routeParams.id)) || getProjectIdFromScope(scope) || getStoredProjectId(ownerUidForReads) || "";
}

function getProjectToken(projectData: Record<string, unknown>) {
  return firstString([projectData], ["projectToken", "workspaceToken", "trackingToken"]) || "";
}

function getWebhookFromSlackRecord(record: Record<string, unknown>) {
  const incomingWebhook = asRecord(record.incomingWebhook);
  return firstString([record, incomingWebhook], ["slackWebhookUrl", "webhookUrl", "incomingWebhookUrl", "url"]);
}

function parseSlackStatusFromRecord(record: Record<string, unknown>): SlackStatus {
  const webhookUrl = getWebhookFromSlackRecord(record);
  const status = cleanString(record.status).toLowerCase();
  return {
    connected: Boolean(record.connected === true || record.slackConnected === true || status === "connected" || record.authType || record.connectedAt || webhookUrl),
    webhookUrl,
    channelName: firstString([record], ["slackChannelName", "channelName", "channel"]),
    channelId: firstString([record], ["slackChannelId", "channelId"]),
    teamName: firstString([record], ["slackTeamName", "teamName"]),
    teamId: firstString([record], ["slackTeamId", "teamId"]),
  };
}

function parseSlackStatusFromAny(data: Record<string, unknown>): SlackStatus {
  const integrations = asRecord(data.integrations);
  const slackFromIntegrations = asRecord(integrations.slack);
  const fromIntegrations = parseSlackStatusFromRecord(slackFromIntegrations);
  if (fromIntegrations.connected) return fromIntegrations;
  return parseSlackStatusFromRecord(data);
}

function parseGmailStatusFromAny(data: Record<string, unknown>): GmailStatus {
  const integrations = asRecord(data.integrations);
  const gmail = asRecord(integrations.gmail);
  // Only mark connected if we actually have a refresh or access token from OAuth
  const connected = Boolean(gmail.refreshToken || gmail.accessToken || data.gmailConnected === true);
  const email = firstString([gmail], ["email", "gmailEmail", "gmailAddress"]);
  return { connected, email };
}

function encodeSlackState(value: Record<string, unknown>) {
  const json = JSON.stringify(value);
  try { return btoa(unescape(encodeURIComponent(json))); } catch { return btoa(json); }
}

// ─── UI Components ─────────────────────────────────────────────────────────────

function IntegrationLogo({ src, alt, size = 46 }: { src: string; alt: string; size?: number }) {
  return (
    <div className="relative shrink-0 overflow-hidden rounded-full border border-black/[0.06] bg-white" style={{ width: size, height: size }}>
      <img src={src} alt={alt} className="h-full w-full object-contain" />
    </div>
  );
}

function SoftButton({ children, onClick, disabled = false, className = "" }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; className?: string; }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={clsx("inline-flex h-10 w-full items-center justify-center rounded-full bg-[#F7F7F7] px-4 text-sm font-medium text-[#111111] transition hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto", className)}>
      {children}
    </button>
  );
}

function SectionCard({ title, description, children, footer }: { title: string; description?: string; children?: React.ReactNode; footer?: React.ReactNode; }) {
  return (
    <div className="w-full overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-sm">
      <div className="px-4 py-5 sm:px-6">
        <h3 className="text-[15px] font-semibold tracking-[-0.02em] text-[#121212]">{title}</h3>
        {description ? <p className="mt-1 max-w-full text-[13px] leading-5 text-black/40 sm:max-w-[560px]">{description}</p> : null}
        {children ? <div className="mt-4">{children}</div> : null}
      </div>
      {footer ? (
        <div className="flex flex-col items-stretch gap-3 border-t border-black/[0.05] px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          {footer}
        </div>
      ) : null}
    </div>
  );
}

function ReadonlyField({ value }: { value: string }) {
  return (
    <div className="flex min-h-[52px] w-full items-center break-all rounded-2xl bg-[#f6f6f7] px-4 py-3 text-[13px] leading-5 text-black/58 shadow-inner shadow-black/[0.02] sm:text-[14px]">
      {value}
    </div>
  );
}

function ModalShell({ onClose, children, maxWidth = "max-w-[560px]" }: { onClose: () => void; children: React.ReactNode; maxWidth?: string; }) {
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => { setMounted(true); return () => setMounted(false); }, []);
  if (!mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-[9999999]">
      <div className="absolute inset-0 bg-black/15 backdrop-blur-[2px]" />
      <div className="absolute inset-0 overflow-y-auto" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="flex min-h-[100dvh] w-full items-center justify-center px-3 py-4 sm:px-4 sm:py-8">
          <div className={clsx("relative max-h-[calc(100dvh-32px)] w-full overflow-y-auto rounded-[24px] bg-white p-5 shadow-[0_30px_80px_rgba(15,23,42,0.18)] sm:rounded-[28px] sm:p-8", maxWidth)}>
            <button type="button" onClick={onClose} className="absolute right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/[0.035] text-black/45 transition hover:bg-black/[0.06] hover:text-black/60 sm:right-5 sm:top-5">
              <X className="h-4 w-4" />
            </button>
            {children}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

function SlackHelpModal({ onClose }: { onClose: () => void }) {
  return (
    <ModalShell onClose={onClose} maxWidth="max-w-[520px]">
      <div className="pr-8 text-center sm:pr-0">
        <div className="mb-3 flex justify-center">
          <div className="rounded-full bg-[#F7F7F7] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#949494] sm:text-[11px]">Slack connected</div>
        </div>
        <h3 className="text-[20px] font-semibold tracking-[-0.04em] text-[#111111] sm:text-[22px]">Slack is connected</h3>
        <p className="mx-auto mt-2 max-w-[420px] text-[13px] leading-5 text-black/45">Bantico will send Slack alerts when targeted leads visit your site.</p>
      </div>
      <div className="mt-6 flex justify-center">
        <SoftButton onClick={onClose}>Close</SoftButton>
      </div>
    </ModalShell>
  );
}

function GmailHelpModal({ onClose, email }: { onClose: () => void; email: string }) {
  return (
    <ModalShell onClose={onClose} maxWidth="max-w-[520px]">
      <div className="pr-8 text-center sm:pr-0">
        <div className="mb-3 flex justify-center">
          <div className="rounded-full bg-[#F7F7F7] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#949494] sm:text-[11px]">Gmail connected</div>
        </div>
        <h3 className="text-[20px] font-semibold tracking-[-0.04em] text-[#111111] sm:text-[22px]">Gmail is connected</h3>
        <p className="mx-auto mt-2 max-w-[420px] text-[13px] leading-5 text-black/45">
          Bantico will send follow-up emails from <span className="font-medium text-black/70">{email}</span> when you approve a lead notification.
        </p>
      </div>
      <div className="mt-6 flex justify-center">
        <SoftButton onClick={onClose}>Close</SoftButton>
      </div>
    </ModalShell>
  );
}

// ─── Main Component ────────────────────────────────────────────────────────────

export default function IntegrationsSettingsSection({
  selectedProjectId,
  ownerUidForReads: ownerUidForReadsProp,
  businessId: businessIdProp,
  workspaceId: workspaceIdProp,
}: IntegrationsSettingsSectionProps) {
  const searchParams = useSearchParams();
  const routeParams = useParams() as Record<string, string | string[] | undefined>;
  const banticoScope = useBanticoScope() as BanticoScopeLike;

  const [currentUser, setCurrentUser] = useState<User | null>(auth.currentUser ?? null);
  const [authReady, setAuthReady] = useState(false);

  const [projectSelectionReady, setProjectSelectionReady] = useState(false);
  const [projectDataReady, setProjectDataReady] = useState(false);
  const [resolvedProjectId, setResolvedProjectId] = useState("");
  const [projectToken, setProjectToken] = useState("");

  const [rootSlackStatus, setRootSlackStatus] = useState<SlackStatus>(EMPTY_SLACK_STATUS);
  const [projectSlackStatus, setProjectSlackStatus] = useState<SlackStatus>(EMPTY_SLACK_STATUS);
  const [gmailStatus, setGmailStatus] = useState<GmailStatus>(EMPTY_GMAIL_STATUS);

  const [slackError, setSlackError] = useState("");
  const [gmailError, setGmailError] = useState("");
  const [slackHelpOpen, setSlackHelpOpen] = useState(false);
  const [gmailHelpOpen, setGmailHelpOpen] = useState(false);
  const [slackConnecting, setSlackConnecting] = useState(false);
  const [gmailConnecting, setGmailConnecting] = useState(false);

  const urlSlackConnected = searchParams.get("slack") === "connected";
  const urlSlackChannel = cleanString(searchParams.get("channel"));
  const urlSlackTeam = cleanString(searchParams.get("team"));
  const urlGmailConnected = searchParams.get("gmail") === "connected";

  const ownerUidForReads = useMemo(() => resolveOwnerUidFromInputs({ ownerUidForReads: ownerUidForReadsProp, businessId: businessIdProp, workspaceId: workspaceIdProp, searchParams, routeParams, scope: banticoScope, currentUser }), [ownerUidForReadsProp, businessIdProp, workspaceIdProp, searchParams, routeParams, banticoScope, currentUser]);

  const workspaceId = useMemo(() => resolveWorkspaceIdFromInputs({ workspaceId: workspaceIdProp, businessId: businessIdProp, ownerUidForReads, searchParams, routeParams, scope: banticoScope }), [workspaceIdProp, businessIdProp, ownerUidForReads, searchParams, routeParams, banticoScope]);

  const preferredProjectId = useMemo(() => resolveProjectIdFromInputs({ selectedProjectId, searchParams, routeParams, scope: banticoScope, ownerUidForReads }), [selectedProjectId, searchParams, routeParams, banticoScope, ownerUidForReads]);

  const slackStatus: SlackStatus = projectSlackStatus.connected ? projectSlackStatus : rootSlackStatus.connected ? rootSlackStatus : urlSlackConnected ? { connected: true, webhookUrl: "", channelName: urlSlackChannel, channelId: "", teamName: urlSlackTeam, teamId: "" } : EMPTY_SLACK_STATUS;

  const resolvedGmailStatus: GmailStatus = gmailStatus.connected ? gmailStatus : urlGmailConnected ? { connected: true, email: cleanString(searchParams.get("email")) } : EMPTY_GMAIL_STATUS;

  const projectReady = projectSelectionReady && projectDataReady;

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => { setCurrentUser(user ?? null); setAuthReady(true); });
    return () => unsubscribe();
  }, []);

  // Project resolution
  useEffect(() => {
    setProjectSelectionReady(false);
    setResolvedProjectId("");
    if (!authReady) return;
    const readOwnerUid = ownerUidForReads || currentUser?.uid || "";
    if (!readOwnerUid) { setProjectSelectionReady(true); return; }
    const projectsRef = collection(db, "businesses", readOwnerUid, "Projects");
    const unsubscribe = onSnapshot(projectsRef, (snapshot) => {
      const projects = snapshot.docs.map((d) => ({ id: d.id, ...(d.data() as DocumentData) }) as ProjectRow).filter(isActiveProject);
      const wantedProject = preferredProjectId ? projects.find((p) => { const id = getProjectCanonicalId(p); return id === preferredProjectId || p.id === preferredProjectId; }) : null;
      if (wantedProject) { storeSelectedProject(wantedProject, readOwnerUid); setResolvedProjectId(getProjectCanonicalId(wantedProject)); setProjectSelectionReady(true); return; }
      if (preferredProjectId) { persistSelectedProject(preferredProjectId, readOwnerUid); setResolvedProjectId(preferredProjectId); setProjectSelectionReady(true); return; }
      const storedId = getStoredProjectId(readOwnerUid);
      const storedProject = storedId ? projects.find((p) => { const id = getProjectCanonicalId(p); return id === storedId || p.id === storedId; }) : null;
      if (storedProject) { storeSelectedProject(storedProject, readOwnerUid); setResolvedProjectId(getProjectCanonicalId(storedProject)); setProjectSelectionReady(true); return; }
      if (projects.length === 1) { storeSelectedProject(projects[0], readOwnerUid); setResolvedProjectId(getProjectCanonicalId(projects[0])); setProjectSelectionReady(true); return; }
      setResolvedProjectId(""); setProjectSelectionReady(true);
    }, (error) => { console.error("Failed to resolve project:", error); setResolvedProjectId(preferredProjectId || ""); setProjectSelectionReady(true); });
    return () => unsubscribe();
  }, [authReady, currentUser?.uid, ownerUidForReads, preferredProjectId]);

  // Project token
  useEffect(() => {
    setProjectDataReady(false); setProjectToken("");
    const readOwnerUid = ownerUidForReads || currentUser?.uid || "";
    if (!readOwnerUid || !resolvedProjectId || !projectSelectionReady) { setProjectDataReady(true); return; }
    const projectRef = doc(db, "businesses", readOwnerUid, "Projects", resolvedProjectId);
    const unsubscribe = onSnapshot(projectRef, (snapshot) => {
      if (!snapshot.exists()) { setProjectToken(""); setProjectDataReady(true); return; }
      setProjectToken(getProjectToken(snapshot.data() as Record<string, unknown>));
      setProjectDataReady(true);
    }, () => setProjectDataReady(true));
    return () => unsubscribe();
  }, [currentUser?.uid, ownerUidForReads, projectSelectionReady, resolvedProjectId]);

  // Root Slack status
  useEffect(() => {
    const readOwnerUid = ownerUidForReads || currentUser?.uid || "";
    if (!readOwnerUid) { setRootSlackStatus(EMPTY_SLACK_STATUS); return; }
    const unsubscribe = onSnapshot(doc(db, "businesses", readOwnerUid), (snapshot) => {
      if (!snapshot.exists()) { setRootSlackStatus(EMPTY_SLACK_STATUS); return; }
      setRootSlackStatus(parseSlackStatusFromAny(snapshot.data() as Record<string, unknown>));
    }, () => setRootSlackStatus(EMPTY_SLACK_STATUS));
    return () => unsubscribe();
  }, [ownerUidForReads, currentUser?.uid]);

  // Project Slack status
  useEffect(() => {
    const readOwnerUid = ownerUidForReads || currentUser?.uid || "";
    if (!readOwnerUid || !resolvedProjectId) { setProjectSlackStatus(EMPTY_SLACK_STATUS); return; }
    const unsubscribe = onSnapshot(doc(db, "businesses", readOwnerUid, "Projects", resolvedProjectId, "integrations", "slack"), (snapshot) => {
      if (!snapshot.exists()) { setProjectSlackStatus(EMPTY_SLACK_STATUS); return; }
      setProjectSlackStatus(parseSlackStatusFromRecord(snapshot.data() as Record<string, unknown>));
    }, () => setProjectSlackStatus(EMPTY_SLACK_STATUS));
    return () => unsubscribe();
  }, [ownerUidForReads, currentUser?.uid, resolvedProjectId]);

  // Gmail status
  useEffect(() => {
    const readOwnerUid = ownerUidForReads || currentUser?.uid || "";
    if (!readOwnerUid) { setGmailStatus(EMPTY_GMAIL_STATUS); return; }
    const unsubscribe = onSnapshot(doc(db, "businesses", readOwnerUid), (snapshot) => {
      if (!snapshot.exists()) { setGmailStatus(EMPTY_GMAIL_STATUS); return; }
      setGmailStatus(parseGmailStatusFromAny(snapshot.data() as Record<string, unknown>));
    }, () => setGmailStatus(EMPTY_GMAIL_STATUS));
    return () => unsubscribe();
  }, [ownerUidForReads, currentUser?.uid]);

  React.useEffect(() => {
    if (!slackHelpOpen && !gmailHelpOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [slackHelpOpen, gmailHelpOpen]);

  async function handleCopy(value: string) {
    if (!value) return;
    try { await navigator.clipboard.writeText(value); } catch {}
  }

  function handleConnectSlack() {
    setSlackError("");
    if (slackStatus.connected) { setSlackHelpOpen(true); return; }
    const uid = ownerUidForReads || currentUser?.uid || "";
    const projectId = resolvedProjectId || preferredProjectId || "";
    const safeWorkspaceId = workspaceId || uid;
    if (!uid) { setSlackError("No workspace selected. Open Settings from your workspace first."); return; }
    if (!projectId) { setSlackError("No project selected. Open Settings from a project first."); return; }
    const returnTo = typeof window !== "undefined" ? window.location.href : "https://app.bantico.com/settings";
    const state = encodeSlackState({ ownerUidForReads: uid, ownerUid: uid, businessId: uid, workspaceId: safeWorkspaceId, projectId, projectIdForReads: projectId, returnTo });
    const slackOAuthUrl = `https://slack.com/oauth/v2/authorize?client_id=${encodeURIComponent(SLACK_CLIENT_ID)}&scope=${encodeURIComponent("incoming-webhook")}&redirect_uri=${encodeURIComponent(CONNECT_SLACK_URL)}&state=${encodeURIComponent(state)}`;
    setSlackConnecting(true);
    window.location.href = slackOAuthUrl;
  }

  function handleConnectGmail() {
    setGmailError("");
    if (resolvedGmailStatus.connected) { setGmailHelpOpen(true); return; }
    const uid = ownerUidForReads || currentUser?.uid || "";
    if (!uid) { setGmailError("No workspace selected."); return; }
    setGmailConnecting(true);
    window.location.href = `/api/gmail/install?uid=${uid}`;
  }

  return (
    <div className="flex flex-col gap-4">
      <SectionCard
        title="Notification integrations"
        description="Get notified in real time when leads from your campaigns visit your website."
      >
        <div className="flex flex-col gap-3">
          {/* Slack */}
          <div className="flex w-full flex-col gap-4 rounded-2xl border border-black/[0.06] bg-white px-4 py-4">
            <div className="flex min-w-0 items-start gap-3 sm:gap-4">
              <IntegrationLogo src="/slack2.jpeg" alt="Slack logo" size={46} />
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h4 className="min-w-0 text-[15px] font-semibold tracking-[-0.02em] text-[#121212]">Slack</h4>
                  {slackStatus.connected ? <span className="rounded-full bg-[#ecfff2] px-2.5 py-1 text-[11px] font-medium text-[#109c52]">Connected</span> : null}
                  {!projectReady ? <span className="rounded-full bg-[#F7F7F7] px-2.5 py-1 text-[11px] font-medium text-[#949494]">Loading</span> : null}
                </div>
                <p className="mt-1 max-w-full text-[13px] leading-5 text-black/45">Get notified in real time via Slack the moment a targeted lead visits your site.</p>
                {slackStatus.connected && (slackStatus.channelName || slackStatus.teamName) ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] leading-5 text-black/45">
                    {slackStatus.teamName ? <span>{slackStatus.teamName}</span> : null}
                    {slackStatus.channelName ? <span>• {slackStatus.channelName}</span> : null}
                  </div>
                ) : null}
                {slackError ? <p className="mt-2 text-[12px] font-medium leading-5 text-[#D93025]">{slackError}</p> : null}
              </div>
            </div>
            <div className="flex w-full items-center sm:justify-start">
              <SoftButton onClick={handleConnectSlack} className="sm:min-w-[92px]" disabled={!projectReady || slackConnecting}>
                <span className="inline-flex items-center gap-2">
                  {slackConnecting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {slackStatus.connected ? "Connected" : slackConnecting ? "Connecting..." : "Connect"}
                </span>
              </SoftButton>
            </div>
          </div>

          {/* Gmail */}
          <div className="flex w-full flex-col gap-4 rounded-2xl border border-black/[0.06] bg-white px-4 py-4">
            <div className="flex min-w-0 items-start gap-3 sm:gap-4">
              <IntegrationLogo src="/Gmail2.jpeg" alt="Gmail logo" size={46} />
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h4 className="min-w-0 text-[15px] font-semibold tracking-[-0.02em] text-[#121212]">Gmail</h4>
                  {resolvedGmailStatus.connected ? <span className="rounded-full bg-[#ecfff2] px-2.5 py-1 text-[11px] font-medium text-[#109c52]">Connected</span> : null}
                </div>
                <p className="mt-1 max-w-full text-[13px] leading-5 text-black/45">
                  Approve a follow-up email directly from your Bantico notification. Bantico sends it from your Gmail.
                </p>
                {resolvedGmailStatus.connected && resolvedGmailStatus.email ? (
                  <p className="mt-2 text-[12px] leading-5 text-black/45">{resolvedGmailStatus.email}</p>
                ) : null}
                {gmailError ? <p className="mt-2 text-[12px] font-medium leading-5 text-[#D93025]">{gmailError}</p> : null}
              </div>
            </div>
            <div className="flex w-full items-center sm:justify-start">
              <SoftButton onClick={handleConnectGmail} className="sm:min-w-[92px]" disabled={gmailConnecting}>
                <span className="inline-flex items-center gap-2">
                  {gmailConnecting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {resolvedGmailStatus.connected ? "Connected" : gmailConnecting ? "Connecting..." : "Connect"}
                </span>
              </SoftButton>
            </div>
          </div>
        </div>
      </SectionCard>

      <SectionCard
        title="Workspace token"
        description="Used to identify your Bantico project when sending events from your site or app."
        footer={
          <>
            <span className="text-[13px] leading-5 text-black/35">Used to identify your project</span>
            <SoftButton disabled={!projectToken} onClick={() => handleCopy(projectToken)}>
              <span className="inline-flex items-center gap-2"><Copy className="h-4 w-4" />Copy</span>
            </SoftButton>
          </>
        }
      >
        <ReadonlyField value={!projectReady ? "Loading project token…" : projectToken || (resolvedProjectId ? "No project token found" : "No project selected")} />
      </SectionCard>

      {slackHelpOpen ? <SlackHelpModal onClose={() => setSlackHelpOpen(false)} /> : null}
      {gmailHelpOpen ? <GmailHelpModal onClose={() => setGmailHelpOpen(false)} email={resolvedGmailStatus.email} /> : null}
    </div>
  );
}