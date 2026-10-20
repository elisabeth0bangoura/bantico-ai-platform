"use client";

/*
 * Serus-style top bar for the platform.
 *
 * Rendered by PlatformLayoutClient as the first child of
 * <main data-platform-scroll>, sticky at the top. Right-aligned:
 * CTA pill, notifications bell, leads counter pill, avatar.
 */

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Bell, Sparkles, Users } from "lucide-react";
import {
  collection,
  getCountFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
} from "firebase/firestore";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "./WorkspaceContext";

function chatIsUnread(data: Record<string, unknown>) {
  const count = Number(data.unreadCount ?? data.unread_count ?? 0);
  if (Number.isFinite(count) && count > 0) return true;
  if (data.unread === true) return true;
  if (data.isRead === false || data.read === false) return true;
  return false;
}

function useUnreadChats(org?: string | null, ws?: string | null) {
  const [linkedin, setLinkedin] = useState(0);
  const [reddit, setReddit] = useState(0);

  useEffect(() => {
    if (!org || !ws) return;
    const watch = (name: string, set: (n: number) => void) =>
      onSnapshot(
        query(
          collection(db, "Organisation", org, "WorkSpace", ws, name),
          orderBy("lastMessageAt", "desc"),
          limit(100),
        ),
        (snap) => set(snap.docs.filter((d) => chatIsUnread(d.data())).length),
        () => set(0),
      );
    const a = watch("linkedinChats", setLinkedin);
    const b = watch("redditChats", setReddit);
    return () => {
      a();
      b();
    };
  }, [org, ws]);

  return linkedin + reddit;
}

function useLeadCount(org?: string | null, ws?: string | null) {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (!org || !ws) return;
    let cancelled = false;
    getCountFromServer(collection(db, "Organisation", org, "WorkSpace", ws, "Leads"))
      .then((snap) => !cancelled && setCount(snap.data().count))
      .catch(() => !cancelled && setCount(null));
    return () => {
      cancelled = true;
    };
  }, [org, ws]);
  return count;
}

function compact(n: number) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

const PH_CSS = `
.ph-bar{position:sticky;top:0;z-index:40;display:flex;align-items:center;justify-content:flex-end;gap:8px;height:64px;padding:12px 24px;background:#fff;pointer-events:none}
.ph-bar > *{pointer-events:auto}
.ph-bar :where(a),.ph-bar :where(button){color:inherit;text-decoration:none;font:inherit;background:none;border:0;cursor:pointer}
.ph-cta{display:inline-flex;align-items:center;gap:6px;height:40px;padding:0 16px 0 14px;border-radius:999px;background:#171717 !important;color:#fff !important;font-size:15px;font-weight:500;letter-spacing:-0.28px;box-shadow:0 1px 2px #0000001f,inset 0 1px 0 #ffffff1f;transition:background .15s}
.ph-cta:hover{background:#2a2a2a !important}
.ph-cta svg{width:16px;height:16px}
.ph-icon{position:relative;display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:999px;color:#171717;transition:background .15s}
.ph-icon:hover{background:#0000000a !important}
.ph-icon svg{width:20px;height:20px}
.ph-badge{position:absolute;top:5px;right:4px;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:#e5484d;color:#fff;font-size:12px;font-weight:500;line-height:18px;text-align:center;font-variant-numeric:tabular-nums;box-shadow:0 0 0 2px #fff}
.ph-pill{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:999px;background:#fff !important;color:#171717 !important;font-size:14px;font-weight:500;letter-spacing:-0.2px;font-variant-numeric:tabular-nums;box-shadow:0 0 0 1px #00000014,0 1px 2px #0000000a}
.ph-pill:hover{background:#fafafa !important}
.ph-pill svg{width:15px;height:15px;color:#666}
.ph-avatar{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;margin-left:4px;border-radius:999px;overflow:hidden;background:#7c5cff;color:#fff !important;font-size:14px;font-weight:600}
.ph-avatar img{width:100%;height:100%;object-fit:cover}
@media (max-width:767px){.ph-bar{display:none}}
`;

export default function PlatformHeader() {
  const { user, organisationId, workspaceId } = useWorkspace();
  const unread = useUnreadChats(organisationId, workspaceId);
  const leads = useLeadCount(organisationId, workspaceId);

  const name = user?.displayName || user?.email || "";
  const initial = (name.trim()[0] || "B").toUpperCase();
  const photo = user?.photoURL || "";

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: PH_CSS }} />
      <header className="ph-bar" aria-label="Workspace header">
        <Link href="/admin/agents" className="ph-cta">
          <Sparkles strokeWidth={2} aria-hidden="true" />
          Create agent
        </Link>

        <Link
          href="/admin/connections"
          className="ph-icon"
          aria-label={unread ? `${unread} unread conversations` : "Inbox"}
        >
          <Bell strokeWidth={1.75} aria-hidden="true" />
          {unread > 0 ? <span className="ph-badge">{unread > 99 ? "99+" : unread}</span> : null}
        </Link>

        <Link href="/admin/view-leads" className="ph-pill" title="Leads in this workspace">
          <Users strokeWidth={2} aria-hidden="true" />
          {leads === null ? "–" : compact(leads)}
        </Link>

        <Link href="/admin/settings/account" className="ph-avatar" aria-label="Account settings">
          {photo ? <img src={photo} alt="" referrerPolicy="no-referrer" /> : initial}
        </Link>
      </header>
    </>
  );
}
