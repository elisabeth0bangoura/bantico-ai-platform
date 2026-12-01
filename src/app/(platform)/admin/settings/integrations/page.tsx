"use client";

/*
 * Integrations (Supabase layout): the LinkedIn account and the email
 * addresses outreach is sent from, for the customer base open in the header.
 * Email addresses come from winnrMailboxAssignment ("assigned"); we set them up.
 * Reddit and X are no longer offered here (their backend functions are untouched).
 */

import React, { useCallback, useEffect, useState } from "react";
import { Check, ExternalLink, LoaderCircle, Plus } from "lucide-react";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query as firestoreQuery,
  where,
} from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";

import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";
import { useWorkspace } from "@/app/(platform)/WorkspaceContext";

type WorkspaceIds = {
  organisationId: string;
  workspaceId: string;
};

type IntegrationId = "linkedin";

type PendingIntegrationConnect = WorkspaceIds & {
  integration: IntegrationId;
  startedAt: number;
};

type StartIntegrationResponse = {
  authUrl?: string;
};


type LinkedInConnectionResponse = {
  connected?: boolean;
  needsReconnect?: boolean;
  accountId?: string | null;
  name?: string | null;
  status?: string | null;
};


type DisconnectIntegrationResponse = {
  success?: boolean;
  connected?: boolean;
};

const FIREBASE_FUNCTIONS_REGION = "europe-west3";
const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";
const PENDING_CONNECT_KEY = "bantico:pending-integration-connect";
const PENDING_CONNECT_TTL_MS = 30 * 60 * 1000;


function cleanStoredId(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function persistWorkspaceIds(ids: WorkspaceIds) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_KEY,
      ids.organisationId,
    );
    window.sessionStorage.setItem(
      WORKSPACE_ID_KEY,
      ids.workspaceId,
    );

    window.localStorage.setItem(
      "banticoOrganisationId",
      ids.organisationId,
    );
    window.localStorage.setItem(
      "organisationId",
      ids.organisationId,
    );
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      ids.workspaceId,
    );
    window.localStorage.setItem(
      "workspaceId",
      ids.workspaceId,
    );
  } catch {
    // Storage should never block integrations.
  }
}

function readStoredWorkspaceIds(): WorkspaceIds {
  if (typeof window === "undefined") {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    organisationId =
      window.sessionStorage.getItem(ORGANISATION_ID_KEY)?.trim() ||
      window.localStorage.getItem("banticoOrganisationId")?.trim() ||
      window.localStorage.getItem("organisationId")?.trim() ||
      "";

    workspaceId =
      window.sessionStorage.getItem(WORKSPACE_ID_KEY)?.trim() ||
      window.localStorage.getItem("bantico:selectedWorkspaceId")?.trim() ||
      window.localStorage.getItem("workspaceId")?.trim() ||
      "";

    if (!organisationId || !workspaceId) {
      const rawDraft =
        window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          organisationId?: unknown;
          workspaceId?: unknown;
        };

        organisationId =
          organisationId ||
          cleanStoredId(draft.organisationId);

        workspaceId =
          workspaceId ||
          cleanStoredId(draft.workspaceId);
      }
    }
  } catch {
    // Ignore unavailable or malformed browser storage.
  }

  return {
    organisationId,
    workspaceId,
  };
}

async function resolveWorkspaceIds(
  uid: string,
): Promise<WorkspaceIds | null> {
  const stored = readStoredWorkspaceIds();

  if (stored.organisationId && stored.workspaceId) {
    try {
      const workspaceSnapshot = await getDoc(
        doc(
          db,
          "Organisation",
          stored.organisationId,
          "WorkSpace",
          stored.workspaceId,
        ),
      );

      if (workspaceSnapshot.exists()) {
        return stored;
      }
    } catch {
      // Continue to canonical fallbacks.
    }
  }

  try {
    const userSnapshot = await getDoc(
      doc(db, "users", uid),
    );

    if (userSnapshot.exists()) {
      const userData =
        userSnapshot.data() as Record<string, unknown>;

      const onboarding =
        userData.onboarding &&
        typeof userData.onboarding === "object"
          ? (userData.onboarding as Record<string, unknown>)
          : {};

      const organisationId =
        cleanStoredId(userData.organisationId) ||
        cleanStoredId(onboarding.organisationId);

      const workspaceId =
        cleanStoredId(userData.workspaceId) ||
        cleanStoredId(onboarding.workspaceId);

      if (organisationId && workspaceId) {
        const ids = {
          organisationId,
          workspaceId,
        };

        persistWorkspaceIds(ids);
        return ids;
      }
    }
  } catch {
    // Continue to membership/owner resolution.
  }

  for (const membershipCollection of [
    "workspaceMemberships",
    "WorkspaceMemberships",
  ]) {
    try {
      const membershipSnapshot = await getDocs(
        collection(
          db,
          "users",
          uid,
          membershipCollection,
        ),
      );

      for (const membershipDocument of membershipSnapshot.docs) {
        const data =
          membershipDocument.data() as Record<string, unknown>;

        const active =
          data.active !== false &&
          cleanStoredId(data.status).toLowerCase() !==
            "disabled";

        if (!active) continue;

        const organisationId =
          cleanStoredId(data.organisationId);

        const workspaceId =
          cleanStoredId(data.workspaceId) ||
          membershipDocument.id;

        if (organisationId && workspaceId) {
          const ids = {
            organisationId,
            workspaceId,
          };

          persistWorkspaceIds(ids);
          return ids;
        }
      }
    } catch {
      // Try the next supported membership shape.
    }
  }

  const organisations = await getDocs(
    firestoreQuery(
      collection(db, "Organisation"),
      where("ownerUid", "==", uid),
      limit(5),
    ),
  );

  const selectedWorkspaceHint =
    typeof window !== "undefined"
      ? (
          window.localStorage.getItem(
            "bantico:selectedWorkspaceId",
          ) ||
          window.localStorage.getItem("workspaceId") ||
          ""
        ).trim()
      : "";

  for (const organisationDocument of organisations.docs) {
    const organisationId = organisationDocument.id;

    const organisationData =
      organisationDocument.data() as Record<
        string,
        unknown
      >;

    const currentWorkspaceId =
      cleanStoredId(
        organisationData.currentWorkspaceId,
      );

    const candidateWorkspaceIds = Array.from(
      new Set(
        [
          selectedWorkspaceHint,
          currentWorkspaceId,
        ].filter(Boolean),
      ),
    );

    for (const workspaceId of candidateWorkspaceIds) {
      try {
        const workspaceSnapshot = await getDoc(
          doc(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
            workspaceId,
          ),
        );

        if (workspaceSnapshot.exists()) {
          const ids = {
            organisationId,
            workspaceId,
          };

          persistWorkspaceIds(ids);
          return ids;
        }
      } catch {
        // Continue to the owned-workspace query.
      }
    }

    const workspaces = await getDocs(
      firestoreQuery(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
        ),
        where("ownerUid", "==", uid),
        limit(5),
      ),
    );

    if (!workspaces.empty) {
      const ids = {
        organisationId,
        workspaceId: workspaces.docs[0].id,
      };

      persistWorkspaceIds(ids);
      return ids;
    }
  }

  return null;
}

function writePendingConnect(
  integration: IntegrationId,
  ids: WorkspaceIds,
) {
  if (typeof window === "undefined") return;

  const pending: PendingIntegrationConnect = {
    integration,
    organisationId: ids.organisationId,
    workspaceId: ids.workspaceId,
    startedAt: Date.now(),
  };

  try {
    window.sessionStorage.setItem(
      PENDING_CONNECT_KEY,
      JSON.stringify(pending),
    );
  } catch {
    // Pending state should never block OAuth.
  }
}

function readPendingConnect(): PendingIntegrationConnect | null {
  if (typeof window === "undefined") return null;

  try {
    const raw =
      window.sessionStorage.getItem(
        PENDING_CONNECT_KEY,
      );

    if (!raw) return null;

    const parsed =
      JSON.parse(raw) as Partial<PendingIntegrationConnect>;

    if (
      parsed.integration !== "linkedin" ||
      !cleanStoredId(parsed.organisationId) ||
      !cleanStoredId(parsed.workspaceId) ||
      typeof parsed.startedAt !== "number"
    ) {
      return null;
    }

    if (
      Date.now() - parsed.startedAt >
      PENDING_CONNECT_TTL_MS
    ) {
      window.sessionStorage.removeItem(
        PENDING_CONNECT_KEY,
      );
      return null;
    }

    return {
      integration: parsed.integration,
      organisationId:
        cleanStoredId(parsed.organisationId),
      workspaceId:
        cleanStoredId(parsed.workspaceId),
      startedAt: parsed.startedAt,
    };
  } catch {
    return null;
  }
}

function clearPendingConnect() {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.removeItem(
      PENDING_CONNECT_KEY,
    );
  } catch {
    // Ignore unavailable browser storage.
  }
}

function buildIntegrationReturnUrl() {
  if (typeof window === "undefined") return "";

  const url = new URL(window.location.href);

  return `${url.origin}${url.pathname}`;
}


function LinkedInIcon() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" width="22" height="22">
      <rect x="4" y="4" width="40" height="40" rx="7" fill="#0A66C2" />
      <path d="M15.4 20.1H10.8V35h4.6V20.1Zm.3-4.6c0-1.5-1.2-2.7-2.7-2.7s-2.7 1.2-2.7 2.7 1.2 2.7 2.7 2.7 2.7-1.2 2.7-2.7ZM23 20.1h-4.4V35H23v-7.4c0-2 .4-3.9 2.8-3.9 2.4 0 2.4 2.2 2.4 4V35h4.5v-8.2c0-4-0.9-7.1-5.6-7.1-2.2 0-3.7 1.2-4.3 2.3H23v-1.9Z" fill="white" />
    </svg>
  );
}

function GmailIcon() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" width="22" height="22">
      <path fill="#4285F4" d="M6 38h7V21L4 14v21a3 3 0 0 0 3 3Z" />
      <path fill="#34A853" d="M35 38h7a3 3 0 0 0 3-3V14l-10 7Z" />
      <path fill="#FBBC04" d="M35 10v11l10-7v-3c0-3.7-4.2-5.8-7.2-3.6Z" />
      <path fill="#EA4335" d="M13 21V10l11 8 11-8v11l-11 8Z" />
      <path fill="#C5221F" d="M4 11v3l9 7V10l-2.8-2.1C7.2 5.7 4 7.8 4 11Z" />
    </svg>
  );
}

type Mailbox = { id: string; email: string; status?: string; eligibleForSending?: boolean };

const CSS = `
.in-page{min-height:100%;background:#fff;color:#171717;font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased}
.in-page *{box-sizing:border-box}
.in-wrap{max-width:768px;margin:0 auto;padding:48px 24px 96px}
.in-h1{margin:0;font-size:24px;line-height:1.3;font-weight:400;letter-spacing:-.01em}
.in-sub{margin:4px 0 0;color:#707070}
.in-section{padding-top:48px;display:flex;flex-direction:column;gap:24px}
.in-head{display:flex;align-items:flex-start;gap:20px}
.in-logo{width:56px;height:56px;flex:none;display:flex;align-items:center;justify-content:center;border:1px solid #ececee;border-radius:8px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.04)}
.in-h2{margin:0;font-size:18px;line-height:1.3;font-weight:400}
.in-desc{margin:4px 0 0;color:#707070;font-size:14px}
.in-card{border:1px solid #ececee;border-radius:8px;background:#fff}
.in-row{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:16px 20px}
.in-label{font-size:14px;color:#171717;display:flex;align-items:center;gap:8px}
.in-note{font-size:13px;color:#8f8f8f}
.in-pill{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 8px;border-radius:999px;background:#e6f7ee;color:#1f7a52;font-size:11px;font-weight:500}
.in-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#171717;font:inherit;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.in-btn:hover:not(:disabled){background:#fafafa}
.in-btn:disabled{opacity:.5;cursor:default}
.in-btnPrimary{background:#b5a5f2;border-color:#a393ec}
.in-btnPrimary:hover:not(:disabled){background:#a897ec!important}
.in-row+.in-row{border-top:1px solid #ececee}
.in-pillWait{background:#fdf1df;color:#9a5f12}
.in-mono{font-family:"Source Code Pro",ui-monospace,Menlo,monospace;font-size:13px}
.in-dashed{display:flex;align-items:center;justify-content:center;gap:12px;height:80px;padding:0 24px;border:1px dashed #d4d4d8;border-radius:8px;color:#8f8f8f;font-size:13px}
.in-error{margin-top:24px;padding:10px 14px;border:1px solid #f6d2d2;border-radius:6px;background:#fff5f5;color:#a32929;font-size:13px}
.in-back{position:fixed;inset:0;z-index:140;background:rgba(255,255,255,.6);backdrop-filter:blur(2px)}
.in-modal{position:fixed;left:50%;top:14vh;transform:translateX(-50%);z-index:141;width:min(440px,calc(100vw - 32px));background:#fff;border:1px solid #ececee;border-radius:10px;box-shadow:0 20px 60px rgba(0,0,0,.12);overflow:hidden}
.in-modalBody{padding:20px}
.in-modalBody h3{margin:0;font-size:15px;font-weight:500}
.in-modalBody p{margin:4px 0 0;font-size:13px;color:#707070}
.in-modalFoot{display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid #ececee}
.in-danger{background:#fff;color:#c4373c;border-color:#f3c7c8}
.in-danger:hover:not(:disabled){background:#fff5f5!important}
.in-spin{animation:in-spin 1s linear infinite}
@keyframes in-spin{to{transform:rotate(360deg)}}
`;

export default function IntegrationsPage() {
  // The customer base open in the header (also when the team views a customer).
  const { organisationId: ctxOrg, workspaceId: ctxWs, loading: workspaceLoading } = useWorkspace();
  const ctxIds: WorkspaceIds | null = ctxOrg && ctxWs ? { organisationId: ctxOrg, workspaceId: ctxWs } : null;
  const ctxKey = ctxIds ? `${ctxIds.organisationId}/${ctxIds.workspaceId}` : "";
  const [currentUserId, setCurrentUserId] = useState<string | null>(auth.currentUser?.uid || null);
  const [authReady, setAuthReady] = useState(Boolean(auth.currentUser));
  const [workspaceIds, setWorkspaceIds] = useState<WorkspaceIds | null>(null);
  const [linkedinConnected, setLinkedinConnected] = useState(false);
  const [linkedinAccountName, setLinkedinAccountName] = useState("");
  // Saved account that LinkedIn logged out (Unipile "Disconnected").
  const [linkedinNeedsReconnect, setLinkedinNeedsReconnect] = useState(false);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mailboxes, setMailboxes] = useState<Mailbox[]>([]);
  const [mailboxesChecking, setMailboxesChecking] = useState(true);

  const markLinkedIn = useCallback((connected: boolean, name?: string | null) => {
    setLinkedinConnected(connected);
    setLinkedinAccountName(connected && name ? name.trim() : "");
  }, []);

  useEffect(() => onAuthStateChanged(auth, (user) => {
    setCurrentUserId(user?.uid || null);
    setAuthReady(true);
    if (!user) {
      setWorkspaceIds(null);
      markLinkedIn(false);
      setChecking(false);
      setError("Sign in to manage integrations.");
    }
  }, (e) => {
    setAuthReady(true);
    setChecking(false);
    setError(e.message || "Bantico could not read your sign-in state.");
  }), [markLinkedIn]);

  useEffect(() => {
    if (!authReady || workspaceLoading) return;
    if (!currentUserId) { setChecking(false); return; }
    let cancelled = false;
    (async () => {
      setChecking(true);
      setError(null);
      try {
        const ids = ctxIds || await resolveWorkspaceIds(currentUserId);
        if (!ids) throw new Error("Bantico could not find your workspace.");
        if (cancelled) return;
        setWorkspaceIds(ids);
        const fns = getFunctions(auth.app, FIREBASE_FUNCTIONS_REGION);
        // Email addresses we send from (independent of LinkedIn).
        setMailboxesChecking(true);
        httpsCallable<{ action: string; orgId: string; wsId: string }, { mailboxes?: Mailbox[] }>(fns, "winnrMailboxAssignment")(
          { action: "assigned", orgId: ids.organisationId, wsId: ids.workspaceId },
        ).then((r) => { if (!cancelled) setMailboxes(r.data?.mailboxes || []); })
          .catch(() => { if (!cancelled) setMailboxes([]); })
          .finally(() => { if (!cancelled) setMailboxesChecking(false); });
        const res = await httpsCallable<WorkspaceIds, LinkedInConnectionResponse>(fns, "getLinkedInAccountConnection")(ids);
        if (cancelled) return;
        const connected = res.data?.connected === true;
        markLinkedIn(connected, res.data?.name || null);
        setLinkedinNeedsReconnect(!connected && res.data?.needsReconnect === true);
        if (!connected && res.data?.needsReconnect === true && res.data?.name) setLinkedinAccountName(res.data.name.trim());
        const pending = readPendingConnect();
        if (pending && pending.organisationId === ids.organisationId && pending.workspaceId === ids.workspaceId && connected) {
          identifyMixpanelUser(currentUserId);
          trackMixpanel("Integration Connected", { userId: currentUserId, integration: "linkedin", source: "integrations", ...ids });
          clearPendingConnect();
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Couldn't check your LinkedIn connection.");
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, currentUserId, markLinkedIn, workspaceLoading, ctxKey]);

  async function readyIds() {
    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) throw new Error("You must be signed in to manage integrations.");
    if (ctxIds) return { userId: user.uid, ids: ctxIds };
    if (workspaceIds) return { userId: user.uid, ids: workspaceIds };
    const ids = await resolveWorkspaceIds(user.uid);
    if (!ids) throw new Error("Bantico could not find your workspace.");
    setWorkspaceIds(ids);
    return { userId: user.uid, ids };
  }

  async function connectLinkedIn() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const { ids } = await readyIds();
      const fns = getFunctions(auth.app, FIREBASE_FUNCTIONS_REGION);
      writePendingConnect("linkedin", ids);
      const res = await httpsCallable<WorkspaceIds & { returnUrl: string }, StartIntegrationResponse>(fns, "connectLinkedInAccount")({ ...ids, returnUrl: buildIntegrationReturnUrl() });
      const url = cleanStoredId(res.data?.authUrl);
      if (!url) throw new Error("LinkedIn did not return a sign-in link.");
      window.location.assign(url);
    } catch (e) {
      clearPendingConnect();
      setError(e instanceof Error ? e.message : "Could not connect LinkedIn.");
      setBusy(false);
    }
  }

  async function disconnectLinkedIn() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const { userId, ids } = await readyIds();
      const fns = getFunctions(auth.app, FIREBASE_FUNCTIONS_REGION);
      const res = await httpsCallable<WorkspaceIds, DisconnectIntegrationResponse>(fns, "disconnectLinkedInAccount")(ids);
      if (res.data?.success === false || res.data?.connected === true) throw new Error("LinkedIn did not confirm the disconnect.");
      markLinkedIn(false);
      setLinkedinNeedsReconnect(false);
      identifyMixpanelUser(userId);
      trackMixpanel("Integration Disconnected", { userId, integration: "linkedin", source: "integrations", ...ids });
      setConfirmDisconnect(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not disconnect LinkedIn.");
    } finally {
      setBusy(false);
    }
  }

  const disabled = checking || !authReady || !currentUserId || busy;

  return (
    <div className="in-page">
      <style>{CSS}</style>
      <div className="in-wrap">
        <h1 className="in-h1">Integrations</h1>
        <p className="in-sub">Connect the accounts we reach out from.</p>
        {error ? <div className="in-error" role="alert">{error}</div> : null}

        <section className="in-section">
          <div className="in-head">
            <div className="in-logo"><LinkedInIcon /></div>
            <div>
              <h2 className="in-h2">LinkedIn</h2>
              <p className="in-desc">We send connection requests and messages from this account, and answer replies in your name.</p>
            </div>
          </div>
          <div className="in-card">
            <div className="in-row">
              <div>
                <div className="in-label">
                  LinkedIn account
                  {linkedinConnected ? <span className="in-pill"><Check size={11} /> Connected</span> : null}
                </div>
                <div className="in-note">
                  {checking ? "Checking your connection…"
                    : linkedinConnected ? (linkedinAccountName ? `Connected as ${linkedinAccountName}.` : "Your LinkedIn account is connected.")
                    : linkedinNeedsReconnect ? `LinkedIn logged ${linkedinAccountName || "this account"} out. Reconnect to restart outreach.`
                    : "Connect the LinkedIn account outreach should come from."}
                </div>
              </div>
              {checking ? (
                <button type="button" className="in-btn" disabled><LoaderCircle size={13} className="in-spin" /> Checking…</button>
              ) : linkedinConnected ? (
                <button type="button" className="in-btn" disabled={disabled} onClick={() => setConfirmDisconnect(true)}>Disconnect</button>
              ) : (
                <button type="button" className="in-btn in-btnPrimary" disabled={disabled} onClick={() => void connectLinkedIn()}>
                  {busy ? <><LoaderCircle size={13} className="in-spin" /> Connecting…</> : <><Plus size={13} /> {linkedinNeedsReconnect ? "Reconnect LinkedIn" : "Connect LinkedIn"}</>}
                </button>
              )}
            </div>
          </div>
        </section>

        <section className="in-section">
          <div className="in-head">
            <div className="in-logo"><GmailIcon /></div>
            <div>
              <h2 className="in-h2">Gmail</h2>
              <p className="in-desc">The addresses we send email outreach and follow-ups from. We set them up and warm them up for you.</p>
            </div>
          </div>
          {mailboxesChecking ? (
            <div className="in-card"><div className="in-row"><div className="in-note">Checking your email addresses…</div><button type="button" className="in-btn" disabled><LoaderCircle size={13} className="in-spin" /> Checking…</button></div></div>
          ) : mailboxes.length ? (
            <div className="in-card">
              {mailboxes.map((m, index) => {
                const ready = m.eligibleForSending === true || ["ready", "active"].includes(String(m.status || "").toLowerCase());
                return (
                  <div className="in-row" key={m.id}>
                    <div className="in-label">
                      <span className="in-mono">Mailbox {index + 1}</span>
                      {ready ? <span className="in-pill"><Check size={11} /> Connected</span> : <span className="in-pill in-pillWait">Warming up</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="in-dashed">
              <span>No email addresses yet</span>
              <a className="in-btn" href="mailto:hello@bantico.com?subject=Email%20outreach%20addresses"><ExternalLink size={13} /> Ask us to set them up</a>
            </div>
          )}
        </section>
      </div>

      {confirmDisconnect ? (
        <>
          <div className="in-back" onMouseDown={() => !busy && setConfirmDisconnect(false)} />
          <div className="in-modal" role="dialog" aria-modal="true" aria-labelledby="in-disc-title">
            <div className="in-modalBody">
              <h3 id="in-disc-title">Disconnect LinkedIn?</h3>
              <p>Outreach from {linkedinAccountName || "this account"} stops right away. Unsent requests stay in the queue until you connect again.</p>
            </div>
            <div className="in-modalFoot">
              <button type="button" className="in-btn" style={{ height: 32, fontSize: 13 }} disabled={busy} onClick={() => setConfirmDisconnect(false)}>Cancel</button>
              <button type="button" className="in-btn in-danger" style={{ height: 32, fontSize: 13 }} disabled={busy} onClick={() => void disconnectLinkedIn()}>
                {busy ? <><LoaderCircle size={13} className="in-spin" /> Disconnecting…</> : "Disconnect"}
              </button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}