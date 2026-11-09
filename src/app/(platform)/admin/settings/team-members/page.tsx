"use client";

/*
 * Settings → Team members (Supabase "Team" layout).
 * Always the customer base open in the header (useWorkspace), so the Bantico
 * team inside e.g. Lory sees and manages Lory's people, and a customer sees
 * their own. Data:
 *   Organisation/{o}/WorkSpace/{w}/People/{uid}        members
 *   Organisation/{o}/WorkSpace/{w}/TeamInvites/{id}    pending invites
 * Invites are created and resent by /api/team/invite (unchanged).
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { collection, deleteDoc, doc, onSnapshot, type DocumentData } from "firebase/firestore";
import { Check, ChevronDown, Copy, Loader2, MoreHorizontal, Search, UserPlus, X } from "lucide-react";

import { auth, db } from "@/lib/firebaseClient";
import { useWorkspace } from "@/app/(platform)/WorkspaceContext";

type Role = "owner" | "admin" | "member" | "client";
type Row = {
  id: string;
  kind: "member" | "invite";
  uid: string;
  name: string;
  email: string;
  role: Role;
  createdMs: number;
  path: string;
  inviteUrl?: string;
  inviteToken?: string;
};

const INVITE_URL = "/api/team/invite";
const ROLE_LABEL: Record<Role, string> = { owner: "Owner", admin: "Admin", member: "Member", client: "Viewer" };
const INVITE_ROLES: { value: Exclude<Role, "owner">; label: string; text: string }[] = [
  { value: "admin", label: "Admin", text: "Everything, including billing and the team." },
  { value: "member", label: "Member", text: "Orders, conversations and settings." },
  { value: "client", label: "Viewer", text: "Can look, can't change anything." },
];

const str = (v: unknown) => String(v ?? "").trim();
const email = (v: unknown) => str(v).toLowerCase();
const ms = (v: unknown) => {
  const t = v as { toMillis?: () => number; seconds?: number } | null;
  if (t && typeof t.toMillis === "function") return t.toMillis();
  if (t && typeof t.seconds === "number") return t.seconds * 1000;
  return 0;
};
const roleOf = (d: DocumentData): Role => {
  if (d.isOwner === true || str(d.role).toLowerCase() === "owner") return "owner";
  const r = str(d.role).toLowerCase();
  if (r === "admin") return "admin";
  if (r === "client" || r === "read_only" || r === "viewer") return "client";
  return "member";
};
const enabled = (d: DocumentData) => !["inactive", "disabled", "removed", "deleted"].includes(str(d.status).toLowerCase());
const token = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/* ------------------------------ Small pieces ------------------------------ */

function Avatar({ text }: { text: string }) {
  return <span className="tm-avatar">{(text || "?").trim().charAt(0).toUpperCase()}</span>;
}

function RowMenu({ items }: { items: { label: string; danger?: boolean; onClick: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  if (!items.length) return null;
  return (
    <div className="tm-menuWrap" ref={ref}>
      <button type="button" className="tm-icon" aria-label="More" onClick={() => setOpen(!open)}><MoreHorizontal size={15} /></button>
      {open ? (
        <div className="tm-menu" role="menu">
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" className={`tm-menuItem${it.danger ? " tm-danger" : ""}`} onClick={() => { setOpen(false); it.onClick(); }}>{it.label}</button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------ Page ------------------------------ */

function TeamMembersPage() {
  const { organisationId, workspaceId, isInternalAdmin, user, loading } = useWorkspace();
  const uid = user?.uid || auth.currentUser?.uid || "";
  const base = organisationId && workspaceId ? ["Organisation", organisationId, "WorkSpace", workspaceId] as const : null;

  const [members, setMembers] = useState<Row[]>([]);
  const [invites, setInvites] = useState<Row[]>([]);
  const [ready, setReady] = useState(false);
  const [q, setQ] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | Role>("all");
  const [roleMenu, setRoleMenu] = useState(false);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [confirm, setConfirm] = useState<Row | null>(null);

  // Invite modal
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [inviteRole, setInviteRole] = useState<Exclude<Role, "owner">>("member");
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (loading || !base) return;
    setReady(false);
    const offPeople = onSnapshot(collection(db, ...base, "People"), (snap) => {
      setMembers(snap.docs.map((d) => {
        const data = d.data();
        if (!enabled(data)) return null;
        const mail = email(data.email || data.gmailEmail || data.invitedEmail);
        const name = str(data.fullName) || [str(data.firstName), str(data.lastName)].filter(Boolean).join(" ") || str(data.name) || mail || d.id;
        return { id: d.id, kind: "member", uid: str(data.uid) || d.id, name, email: mail, role: roleOf(data), createdMs: ms(data.createdAt) || ms(data.joinedAt), path: d.ref.path } as Row;
      }).filter(Boolean) as Row[]);
      setReady(true);
    }, () => { setMembers([]); setReady(true); });
    const offInvites = onSnapshot(collection(db, ...base, "TeamInvites"), (snap) => {
      setInvites(snap.docs.map((d) => {
        const data = d.data();
        if (["active", "accepted", "revoked", "deleted"].includes(str(data.status || "pending").toLowerCase())) return null;
        const mail = email(data.email || data.invitedEmail);
        return { id: d.id, kind: "invite", uid: "", name: str(data.fullName || data.name) || mail, email: mail, role: roleOf(data), createdMs: ms(data.createdAt) || ms(data.invitedAt), path: d.ref.path, inviteUrl: str(data.inviteUrl), inviteToken: str(data.inviteToken) } as Row;
      }).filter(Boolean) as Row[]);
    }, () => setInvites([]));
    return () => { offPeople(); offInvites(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organisationId, workspaceId, loading]);

  const me = members.find((m) => m.uid === uid || m.id === uid);
  const canManage = isInternalAdmin || me?.role === "owner" || me?.role === "admin";

  const rows = useMemo(() => {
    const all = [...[...members].sort((a, b) => (a.role === "owner" ? -1 : b.role === "owner" ? 1 : a.name.localeCompare(b.name))), ...[...invites].sort((a, b) => b.createdMs - a.createdMs)];
    const t = q.trim().toLowerCase();
    return all.filter((r) => (roleFilter === "all" || r.role === roleFilter) && (!t || r.name.toLowerCase().includes(t) || r.email.includes(t)));
  }, [members, invites, q, roleFilter]);

  const flash = (text: string) => { setToast(text); window.setTimeout(() => setToast(""), 3000); };

  async function sendInvite(payload: { email: string; name: string; role: string; inviteToken: string }) {
    const idToken = await auth.currentUser?.getIdToken(true);
    if (!idToken || !base) throw new Error("Please sign in again.");
    const res = await fetch(INVITE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({
        organisationId, workspaceId,
        fullName: payload.name, name: payload.name,
        email: payload.email, invitedEmail: payload.email,
        role: payload.role, status: "pending",
        accessScope: "all_projects", projectIds: [],
        invitedBy: uid, inviteToken: payload.inviteToken,
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || body?.message || "Couldn't send the invite.");
    return str(body?.inviteUrl);
  }

  async function submitInvite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (inviting) return;
    const mail = email(inviteEmail);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) { setInviteError("Enter a valid email address."); return; }
    if (members.some((m) => m.email === mail)) { setInviteError("This person is already on the team."); return; }
    setInviting(true);
    setInviteError("");
    try {
      const name = inviteName.trim() || mail.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
      const link = await sendInvite({ email: mail, name, role: inviteRole, inviteToken: token() });
      setInviteLink(link);
      setInviteEmail("");
      setInviteName("");
      flash(`Invite sent to ${mail}`);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : "Couldn't send the invite.");
    } finally {
      setInviting(false);
    }
  }

  async function resend(r: Row) {
    setBusyId(r.id); setError("");
    try { await sendInvite({ email: r.email, name: r.name, role: r.role, inviteToken: r.inviteToken || token() }); flash(`Invite resent to ${r.email}`); }
    catch (err) { setError(err instanceof Error ? err.message : "Couldn't resend."); }
    finally { setBusyId(""); }
  }

  async function removeRow(r: Row) {
    setBusyId(r.id); setError("");
    try { await deleteDoc(doc(db, r.path)); flash(r.kind === "invite" ? "Invite revoked" : `${r.name} removed`); setConfirm(null); }
    catch { setError(r.kind === "invite" ? "Couldn't revoke the invite." : "Couldn't remove this person."); }
    finally { setBusyId(""); }
  }

  const memberCount = members.length;
  const inviteCount = invites.length;

  return (
    <div className="tm-page">
      <style>{CSS}</style>
      <div className="tm-wrap">
        <h1 className="tm-h1">Team</h1>
        <p className="tm-sub">Who can open this customer base.</p>

        <div className="tm-bar">
          <div className="tm-search">
            <Search size={14} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter members" />
          </div>
          <div className="tm-menuWrap">
            <button type="button" className="tm-btn tm-dashed" onClick={() => setRoleMenu(!roleMenu)}>
              {roleFilter === "all" ? "Roles" : ROLE_LABEL[roleFilter]} <ChevronDown size={13} />
            </button>
            {roleMenu ? (
              <div className="tm-menu tm-menuLeft" role="menu" onMouseLeave={() => setRoleMenu(false)}>
                {(["all", "owner", "admin", "member", "client"] as const).map((r) => (
                  <button key={r} type="button" className="tm-menuItem" onClick={() => { setRoleFilter(r); setRoleMenu(false); }}>
                    <span style={{ width: 14, display: "inline-flex" }}>{roleFilter === r ? <Check size={13} /> : null}</span>
                    {r === "all" ? "All roles" : ROLE_LABEL[r]}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div style={{ flex: 1 }} />
          {canManage ? (
            <button type="button" className="tm-btn tm-primary" onClick={() => { setInviteOpen(true); setInviteError(""); setInviteLink(""); setCopied(false); }}>
              <UserPlus size={14} /> Invite members
            </button>
          ) : null}
        </div>

        {error ? <div className="tm-error" role="alert">{error}</div> : null}

        <div className="tm-card">
          <table className="tm-table">
            <thead>
              <tr><th>Member</th><th>Status</th><th>Role</th><th style={{ width: 60 }} /></tr>
            </thead>
            <tbody>
              {!ready ? (
                <tr><td colSpan={4} className="tm-empty"><Loader2 size={14} className="tm-spin" /> Loading…</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={4} className="tm-empty">No one matches.</td></tr>
              ) : rows.map((r) => {
                const isMe = r.kind === "member" && (r.uid === uid || r.id === uid);
                const items = !canManage || r.role === "owner" ? [] : r.kind === "invite"
                  ? [
                      { label: "Resend invite", onClick: () => void resend(r) },
                      ...(r.inviteUrl ? [{ label: "Copy invite link", onClick: () => { void navigator.clipboard.writeText(r.inviteUrl || ""); flash("Invite link copied"); } }] : []),
                      { label: "Revoke invite", danger: true, onClick: () => setConfirm(r) },
                    ]
                  : isMe ? [] : [{ label: "Remove from team", danger: true, onClick: () => setConfirm(r) }];
                return (
                  <tr key={r.path}>
                    <td>
                      <div className="tm-member">
                        <Avatar text={r.name || r.email} />
                        <div className="tm-memberText">
                          <div className="tm-name">
                            {r.kind === "invite" ? r.email : r.name}
                            {isMe ? <span className="tm-you">You</span> : null}
                          </div>
                          {r.kind === "member" && r.email && r.email !== r.name ? <div className="tm-mail">{r.email}</div> : null}
                        </div>
                      </div>
                    </td>
                    <td>{r.kind === "invite" ? <span className="tm-pill tm-pillWait">Invited</span> : <span className="tm-pill">Active</span>}</td>
                    <td>{ROLE_LABEL[r.role]}</td>
                    <td className="tm-right">{busyId === r.id ? <Loader2 size={14} className="tm-spin" /> : <RowMenu items={items} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="tm-foot">
            {memberCount} member{memberCount === 1 ? "" : "s"}{inviteCount ? ` · ${inviteCount} invite${inviteCount === 1 ? "" : "s"} pending` : ""}
          </div>
        </div>
      </div>

      {/* Invite (same look as ⌘K) */}
      {inviteOpen ? (
        <>
          <div className="tm-back" onMouseDown={() => !inviting && setInviteOpen(false)} />
          <form className="tm-modal" role="dialog" aria-modal="true" aria-labelledby="tm-inv-title" onSubmit={(e) => void submitInvite(e)}>
            <div className="tm-modalBody">
              <div className="tm-modalHead">
                <h3 id="tm-inv-title">Invite to the team</h3>
                <button type="button" className="tm-icon" aria-label="Close" onClick={() => setInviteOpen(false)}><X size={14} /></button>
              </div>
              <p className="tm-modalText">They get an email with a link to join this customer base.</p>
              <label className="tm-field"><span>Email</span>
                <input className="tm-input" type="email" autoFocus value={inviteEmail} onChange={(e) => { setInviteEmail(e.target.value); setInviteError(""); }} placeholder="name@company.com" />
              </label>
              <label className="tm-field"><span>Name <em>(optional)</em></span>
                <input className="tm-input" value={inviteName} onChange={(e) => setInviteName(e.target.value)} placeholder="Their name" />
              </label>
              <div className="tm-field"><span>Role</span>
                <div className="tm-roles">
                  {INVITE_ROLES.map((r) => (
                    <button key={r.value} type="button" className="tm-role" data-on={inviteRole === r.value || undefined} onClick={() => setInviteRole(r.value)}>
                      <span className="tm-radio">{inviteRole === r.value ? <span /> : null}</span>
                      <span><b>{r.label}</b><small>{r.text}</small></span>
                    </button>
                  ))}
                </div>
              </div>
              {inviteError ? <div className="tm-error" role="alert">{inviteError}</div> : null}
              {inviteLink ? (
                <div className="tm-link">
                  <span>{inviteLink}</span>
                  <button type="button" className="tm-btn" onClick={() => { void navigator.clipboard.writeText(inviteLink); setCopied(true); }}>{copied ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy link</>}</button>
                </div>
              ) : null}
            </div>
            <div className="tm-modalFoot">
              <button type="button" className="tm-btn tm-btnLg" disabled={inviting} onClick={() => setInviteOpen(false)}>{inviteLink ? "Done" : "Cancel"}</button>
              <button type="submit" className="tm-btn tm-btnLg tm-primary" disabled={inviting || !inviteEmail.trim()}>
                {inviting ? <><Loader2 size={13} className="tm-spin" /> Sending…</> : "Send invite"}
              </button>
            </div>
          </form>
        </>
      ) : null}

      {/* Confirm remove / revoke */}
      {confirm ? (
        <>
          <div className="tm-back" onMouseDown={() => !busyId && setConfirm(null)} />
          <div className="tm-modal" role="dialog" aria-modal="true">
            <div className="tm-modalBody">
              <h3>{confirm.kind === "invite" ? "Revoke this invite?" : `Remove ${confirm.name}?`}</h3>
              <p className="tm-modalText">{confirm.kind === "invite" ? `${confirm.email} won't be able to join with the link anymore.` : "They lose access to this customer base right away."}</p>
            </div>
            <div className="tm-modalFoot">
              <button type="button" className="tm-btn tm-btnLg" disabled={Boolean(busyId)} onClick={() => setConfirm(null)}>Cancel</button>
              <button type="button" className="tm-btn tm-btnLg tm-dangerBtn" disabled={Boolean(busyId)} onClick={() => void removeRow(confirm)}>
                {busyId ? <Loader2 size={13} className="tm-spin" /> : null}{confirm.kind === "invite" ? "Revoke" : "Remove"}
              </button>
            </div>
          </div>
        </>
      ) : null}

      {toast ? <div className="tm-toast" role="status"><Check size={13} /> {toast}</div> : null}
    </div>
  );
}

export default function TeamClient() {
  return <TeamMembersPage />;
}

const CSS = `
.tm-page{min-height:100%;background:#fff;color:#171717;font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased}
.tm-page *{box-sizing:border-box}
.tm-wrap{padding:48px 40px 96px}
.tm-h1{margin:0;font-size:24px;line-height:1.3;font-weight:400;letter-spacing:-.01em}
.tm-sub{margin:4px 0 0;color:#707070}
.tm-bar{display:flex;align-items:center;gap:8px;margin:24px 0 16px;flex-wrap:wrap}
.tm-search{position:relative;width:240px}
.tm-search svg{position:absolute;left:10px;top:50%;transform:translateY(-50%);color:#8f8f8f}
.tm-search input{width:100%;height:30px;padding:0 10px 0 32px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;font:inherit;font-size:13px;color:#171717;outline:none}
.tm-search input:focus{border-color:#b5a5f2;box-shadow:0 0 0 3px rgba(181,165,242,.25)}
.tm-btn{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#171717;font:inherit;font-size:13px;font-weight:500;cursor:pointer;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.tm-btn:hover:not(:disabled){background:#fafafa}
.tm-btn:disabled{opacity:.5;cursor:default}
.tm-btnLg{height:32px;padding:0 12px}
.tm-dashed{border-style:dashed;box-shadow:none}
.tm-primary{background:#b5a5f2;border-color:#a393ec}
.tm-primary:hover:not(:disabled){background:#a897ec}
.tm-dangerBtn{color:#c4373c;border-color:#f3c7c8}
.tm-dangerBtn:hover:not(:disabled){background:#fff5f5}
.tm-error{margin:0 0 12px;padding:10px 14px;border:1px solid #f6d2d2;border-radius:6px;background:#fff5f5;color:#a32929;font-size:13px}
.tm-card{border:1px solid #ececee;border-radius:8px;background:#fff}
.tm-table{width:100%;border-collapse:collapse}
.tm-table th{height:44px;padding:0 20px;text-align:left;font-family:"Source Code Pro",ui-monospace,Menlo,monospace;font-size:12px;font-weight:400;letter-spacing:.06em;text-transform:uppercase;color:#707070;border-bottom:1px solid #ececee}
.tm-table td{height:64px;padding:0 20px;border-bottom:1px solid #ececee;font-size:14px}
.tm-right{text-align:right}
.tm-empty{text-align:center;color:#8f8f8f;height:80px!important}
.tm-empty svg{vertical-align:-2px;margin-right:6px}
.tm-member{display:flex;align-items:center;gap:14px;min-width:0}
.tm-avatar{width:34px;height:34px;flex:none;display:inline-flex;align-items:center;justify-content:center;border:1px solid #e4e4e7;border-radius:999px;font-size:13px;color:#525252;background:#fff}
.tm-memberText{min-width:0}
.tm-name{display:flex;align-items:center;gap:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tm-mail{font-size:13px;color:#8f8f8f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tm-you{display:inline-flex;align-items:center;height:18px;padding:0 6px;border:1px solid #e4e4e7;border-radius:999px;font-size:10px;font-weight:500;letter-spacing:.06em;text-transform:uppercase;color:#525252}
.tm-pill{display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:999px;background:#e6f7ee;color:#1f7a52;font-size:12px;font-weight:500}
.tm-pillWait{background:#fdf1df;color:#9a5f12}
.tm-foot{padding:14px 20px;font-size:14px;color:#525252}
.tm-icon{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:#707070;cursor:pointer}
.tm-icon:hover{background:#f4f4f5;color:#171717}
.tm-menuWrap{position:relative;display:inline-block}
.tm-menu{position:absolute;right:0;top:calc(100% + 4px);z-index:30;min-width:180px;padding:4px;background:#fff;border:1px solid #ececee;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.08);text-align:left}
.tm-menuLeft{left:0;right:auto}
.tm-menuItem{display:flex;align-items:center;gap:6px;width:100%;height:32px;padding:0 8px;border:0;border-radius:6px;background:transparent;font:inherit;font-size:13px;color:#3f3f46;cursor:pointer;text-align:left}
.tm-menuItem:hover{background:#f7f7f8;color:#171717}
.tm-danger{color:#c4373c}
.tm-back{position:fixed;inset:0;z-index:140;background:rgba(255,255,255,.6);backdrop-filter:blur(2px)}
.tm-modal{position:fixed;left:50%;top:14vh;transform:translateX(-50%);z-index:141;width:min(480px,calc(100vw - 32px));background:#fff;border:1px solid #ececee;border-radius:10px;box-shadow:0 20px 60px rgba(0,0,0,.12);overflow:hidden}
.tm-modalBody{padding:20px}
.tm-modalBody h3{margin:0;font-size:15px;font-weight:500}
.tm-modalHead{display:flex;align-items:center;justify-content:space-between}
.tm-modalText{margin:4px 0 16px;font-size:13px;color:#707070}
.tm-modalFoot{display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid #ececee}
.tm-field{display:block;margin-bottom:14px}
.tm-field>span{display:block;margin-bottom:6px;font-size:13px;color:#525252}
.tm-field em{font-style:normal;color:#a1a1aa}
.tm-input{display:block;width:100%;height:36px;padding:0 12px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;font:inherit;font-size:14px;color:#171717;outline:none}
.tm-input:focus{border-color:#b5a5f2;box-shadow:0 0 0 3px rgba(181,165,242,.25)}
.tm-roles{border:1px solid #ececee;border-radius:6px;overflow:hidden}
.tm-role{display:flex;align-items:flex-start;gap:10px;width:100%;padding:10px 12px;border:0;border-top:1px solid #ececee;background:#fff;font:inherit;text-align:left;cursor:pointer}
.tm-role:first-child{border-top:0}
.tm-role:hover{background:#fafafa}
.tm-role b{display:block;font-size:13px;font-weight:500}
.tm-role small{display:block;font-size:12px;color:#8f8f8f}
.tm-radio{flex:none;width:14px;height:14px;margin-top:3px;border:1px solid #d4d4d8;border-radius:50%;display:grid;place-items:center}
.tm-radio span{width:8px;height:8px;border-radius:50%;background:#171717}
.tm-link{display:flex;align-items:center;gap:8px;padding:8px 8px 8px 12px;border:1px solid #ececee;border-radius:6px;font-family:"Source Code Pro",ui-monospace,Menlo,monospace;font-size:12px}
.tm-link span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tm-toast{position:fixed;right:24px;bottom:24px;z-index:150;display:flex;align-items:center;gap:8px;height:38px;padding:0 14px;background:#fff;border:1px solid #ececee;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.08);font-size:13px;color:#3f3f46}
.tm-spin{animation:tm-spin 1s linear infinite}
@keyframes tm-spin{to{transform:rotate(360deg)}}
@media(max-width:760px){.tm-wrap{padding:24px 16px 80px}.tm-search{width:100%}}
`;