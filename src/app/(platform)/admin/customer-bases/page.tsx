"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, ChevronRight, EllipsisVertical, Mail, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { CircleFlag } from "react-circle-flags";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";

import { auth, db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import CreateCustomerBasePanel, {
  type CustomerBase,
  type CustomerBaseStatus,
} from "./CreateCustomerBasePanel";

type CustomerInviteStatus =
  | "not_sent"
  | "sent"
  | "claimed"
  | "send_failed" ;

type CustomerBaseWithInvite =
  CustomerBase & {
    inviteStatus:
      CustomerInviteStatus;
  };

function readRecord(
  value: unknown,
): Record<string, unknown> {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  )
    ? value as Record<string, unknown>
    : {};
}

function getCallableErrorMessage(
  error: unknown,
) {
  if (
    !error ||
    typeof error !== "object"
  ) {
    return "Could not send the customer invitation.";
  }

  const source =
    error as {
      message?: unknown;
      code?: unknown;
      details?: unknown;
    };

  const rawMessage =
    typeof source.message === "string"
      ? source.message.trim()
      : "";

  const code =
    typeof source.code === "string"
      ? source.code.trim()
      : "";

  const details =
    source.details &&
    typeof source.details === "object" &&
    !Array.isArray(
      source.details,
    )
      ? source.details as Record<
          string,
          unknown
        >
      : {};

  const detailMessage =
    typeof details.originalError ===
      "string"
      ? details.originalError.trim()
      : "";

  const cleanedMessage =
    rawMessage
      .replace(
        /^Firebase:\s*/i,
        "",
      )
      .replace(
        /\s*\(functions\/[a-z-]+\)\.?$/i,
        "",
      )
      .trim();

  if (
    cleanedMessage &&
    cleanedMessage.toLowerCase() !==
      "internal"
  ) {
    return cleanedMessage;
  }

  if (detailMessage) {
    return detailMessage;
  }

  if (code) {
    return code;
  }

  return "Could not send the customer invitation.";
}

function resolveInviteStatus(
  workspaceData: Record<string, unknown>,
  organisationData: Record<string, unknown>,
): CustomerInviteStatus {
  const workspaceOnboarding =
    readRecord(
      workspaceData.customerOnboarding,
    );

  const organisationOnboarding =
    readRecord(
      organisationData.customerOnboarding,
    );

  const ownerUid =
    cleanString(
      workspaceData.ownerUid,
    ) ||
    cleanString(
      organisationData.ownerUid,
    );

  const awaitingOwnerClaim =
    workspaceOnboarding.awaitingOwnerClaim ??
    organisationOnboarding.awaitingOwnerClaim;

  if (
    ownerUid &&
    awaitingOwnerClaim === false
  ) {
    return "claimed";
  }

  const raw =
    (
      cleanString(
        workspaceOnboarding.inviteStatus,
      ) ||
      cleanString(
        organisationOnboarding.inviteStatus,
      )
    ).toLowerCase();

  if (raw === "claimed") {
    return "claimed";
  }

  if (raw === "sent") {
    return "sent";
  }

  if (raw === "send_failed") {
    return "send_failed";
  }

  return "not_sent";
}

const INTERNAL_ADMIN_ORGANISATION_ID = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_ADMIN_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";
const INTERNAL_INVITE_TEST_EMAIL = "ebang087@gmail.com";

function cleanString(value: unknown) {
  return String(value ?? "").trim();
}

function readNestedLogo(data: Record<string, unknown>) {
  const logo =
    data.logo && typeof data.logo === "object" && !Array.isArray(data.logo)
      ? (data.logo as Record<string, unknown>)
      : null;

  return (
    cleanString(data.logoUrl) ||
    cleanString(logo?.url) ||
    cleanString(data.profileImageUrl) ||
    cleanString(data.imageUrl) ||
    null
  );
}

function resolveBaseStatus(
  data: Record<string, unknown>,
  hasConnectedIntegration = false,
): CustomerBaseStatus {
  const raw = cleanString(data.status).toLowerCase();

  if (
    raw === "attention" ||
    raw === "at_risk" ||
    raw === "at-risk" ||
    raw === "needs_attention"
  ) {
    return "attention";
  }

  /*
   * Once the customer has connected at least one acquisition account,
   * the workspace is operational from the admin/customer-base point of view.
   * Do not leave it stuck on "Needs setup" just because an older workspace
   * status/profileConfigured flag was never updated by onboarding.
   */
  if (hasConnectedIntegration) {
    return "active";
  }

  if (
    raw === "setup" ||
    raw === "needs_setup" ||
    raw === "needs-setup" ||
    raw === "pending" ||
    raw === "onboarding" ||
    raw === "awaiting_customer_connection" ||
    data.profileConfigured === false ||
    data.configured === false
  ) {
    return "setup";
  }

  return "active";
}

function countryCodeForFlag(country?: string | null) {
  const value = cleanString(country);
  if (!value) return "us";
  if (/^[a-z]{2}$/i.test(value)) return value.toLowerCase();

  const normalized = value
    .toLowerCase()
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const countryCodes: Record<string, string> = {
    germany: "de",
    deutschland: "de",
    "united states": "us",
    "united states of america": "us",
    usa: "us",
    us: "us",
    america: "us",
    "united kingdom": "gb",
    uk: "gb",
    england: "gb",
    britain: "gb",
    "great britain": "gb",
    france: "fr",
    italy: "it",
    spain: "es",
    ireland: "ie",
    netherlands: "nl",
    belgium: "be",
    switzerland: "ch",
    austria: "at",
    sweden: "se",
    norway: "no",
    denmark: "dk",
    finland: "fi",
    poland: "pl",
    portugal: "pt",
    canada: "ca",
    australia: "au",
    india: "in",
    japan: "jp",
    china: "cn",
    singapore: "sg",
    singapur: "sg",
    brazil: "br",
    mexico: "mx",
    "south africa": "za",
    "united arab emirates": "ae",
    uae: "ae",
    nigeria: "ng",
    ghana: "gh",
    kenya: "ke",
    guinea: "gn",
    mali: "ml",
    egypt: "eg",
  };

  return countryCodes[normalized] ?? "us";
}

function countryLabel(country?: string | null) {
  return cleanString(country) || "United States";
}

function getCompanyName(
  workspaceData: Record<string, unknown>,
  organisationData: Record<string, unknown>,
  workspaceId: string,
) {
  return (
    cleanString(workspaceData.companyName) ||
    cleanString(workspaceData.businessName) ||
    cleanString(workspaceData.name) ||
    cleanString(organisationData.companyName) ||
    cleanString(organisationData.businessName) ||
    cleanString(organisationData.name) ||
    workspaceId
  );
}

function getOwnerEmail(
  workspaceData: Record<string, unknown>,
  organisationData: Record<string, unknown>,
) {
  return (
    cleanString(workspaceData.ownerEmail) ||
    cleanString(workspaceData.pendingOwnerEmail) ||
    cleanString(workspaceData.adminEmail) ||
    cleanString(workspaceData.email) ||
    cleanString(organisationData.ownerEmail) ||
    cleanString(organisationData.pendingOwnerEmail) ||
    cleanString(organisationData.adminEmail) ||
    cleanString(organisationData.email) ||
    "No email set"
  );
}

function getCountry(
  workspaceData: Record<string, unknown>,
  organisationData: Record<string, unknown>,
) {
  return (
    cleanString(workspaceData.country) ||
    cleanString(workspaceData.countryCode) ||
    cleanString(workspaceData.headquartersCountry) ||
    cleanString(organisationData.country) ||
    cleanString(organisationData.countryCode) ||
    "United States"
  );
}

async function hasConnectedWorkspaceIntegration(
  organisationId: string,
  workspaceId: string,
) {
  const [redditSnapshot, linkedinSnapshot] =
    await Promise.all([
      getDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
          "integrations",
          "reddit",
        ),
      ),
      getDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
          "integrations",
          "linkedin",
        ),
      ),
    ]);

  const redditData =
    redditSnapshot.exists()
      ? redditSnapshot.data() as Record<string, unknown>
      : {};

  const linkedinData =
    linkedinSnapshot.exists()
      ? linkedinSnapshot.data() as Record<string, unknown>
      : {};

  const redditConnected =
    redditData.connected === true ||
    cleanString(redditData.connectionStatus).toLowerCase() === "connected";

  const linkedinConnected =
    linkedinData.connected === true ||
    ["ok", "connected", "running"].includes(
      cleanString(linkedinData.status).toLowerCase(),
    );

  return redditConnected || linkedinConnected;
}

export default function CustomerBasesPage() {
  const router = useRouter();
  const { isInternalAdmin, enterCustomerBase } = useWorkspace();

  const [query, setQuery] = useState("");
  const [bases, setBases] = useState<CustomerBaseWithInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [editingBase, setEditingBase] = useState<CustomerBaseWithInvite | null>(null);
  const [sendingInviteId, setSendingInviteId] = useState("");
  const [notice, setNotice] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [menuId, setMenuId] = useState("");
  const [deleteBase, setDeleteBase] = useState<CustomerBaseWithInvite | null>(null);

  useEffect(() => {
    let cancelled = false;

    if (!isInternalAdmin) {
      setLoading(false);
      setBases([]);
      return;
    }

    const loadBases = async () => {
      setLoading(true);
      setLoadError("");

      try {
        const organisationsSnapshot = await getDocs(collection(db, "Organisation"));
        const nextBases: CustomerBaseWithInvite[] = [];

        for (const organisationDocument of organisationsSnapshot.docs) {
          const organisationId = organisationDocument.id;
          const organisationData = organisationDocument.data() as Record<string, unknown>;
          const workspacesSnapshot = await getDocs(collection(db, "Organisation", organisationId, "WorkSpace"));

          for (const workspaceDocument of workspacesSnapshot.docs) {
            const workspaceId = workspaceDocument.id;
            const workspaceData = workspaceDocument.data() as Record<string, unknown>;
            if (workspaceData.deleting === true) continue;
            const internal = organisationId === INTERNAL_ADMIN_ORGANISATION_ID && workspaceId === INTERNAL_ADMIN_WORKSPACE_ID;
            const hasConnectedIntegration = internal
              ? true
              : await hasConnectedWorkspaceIntegration(organisationId, workspaceId);

            nextBases.push({
              id: `${organisationId}:${workspaceId}`,
              organisationId,
              workspaceId,
              companyName: getCompanyName(workspaceData, organisationData, workspaceId),
              ownerEmail: internal ? INTERNAL_INVITE_TEST_EMAIL : getOwnerEmail(workspaceData, organisationData),
              country: getCountry(workspaceData, organisationData),
              logoUrl: readNestedLogo(workspaceData) || readNestedLogo(organisationData),
              status: internal ? "active" : resolveBaseStatus(workspaceData, hasConnectedIntegration),
              inviteStatus: internal ? "not_sent" : resolveInviteStatus(workspaceData, organisationData),
            });
          }
        }

        nextBases.sort((first, second) => first.companyName.localeCompare(second.companyName));
        if (!cancelled) setBases(nextBases);
      } catch (error) {
        console.error("Could not load customer bases:", error);
        if (!cancelled) {
          setBases([]);
          setLoadError(error instanceof Error ? error.message : "Could not load customer bases.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadBases();
    return () => { cancelled = true; };
  }, [isInternalAdmin]);

  // Close the ⋯ menu on outside click / Escape.
  useEffect(() => {
    if (!menuId) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest(".cb-menuWrap")) setMenuId("");
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setMenuId(""); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuId]);

  const filteredBases = useMemo(() => {
    const value = query.trim().toLowerCase();
    if (!value) return bases;
    return bases.filter((base) =>
      base.companyName.toLowerCase().includes(value) ||
      base.ownerEmail.toLowerCase().includes(value) ||
      countryLabel(base.country).toLowerCase().includes(value));
  }, [bases, query]);

  const counts = useMemo(() => ({
    active: bases.filter((b) => b.status === "active").length,
    setup: bases.filter((b) => b.status !== "active").length,
  }), [bases]);

  function isInternalBase(base: CustomerBase) {
    return base.organisationId === INTERNAL_ADMIN_ORGANISATION_ID && base.workspaceId === INTERNAL_ADMIN_WORKSPACE_ID;
  }

  function openBase(base: CustomerBase) {
    const entered = enterCustomerBase({
      organisationId: base.organisationId,
      workspaceId: base.workspaceId,
      companyName: base.companyName,
    });
    if (!entered) return;
    router.push("/admin/dashboard");
  }

  async function sendCustomerInvite(base: CustomerBaseWithInvite) {
    if (sendingInviteId || base.ownerEmail === "No email set") return;
    setSendingInviteId(base.id);
    setNotice(null);
    try {
      const functions = getFunctions(auth.app, "europe-west3");
      const sendInvite = httpsCallable<
        { organisationId: string; workspaceId: string; testOnly?: boolean },
        { success?: boolean; inviteStatus?: string; email?: string }
      >(functions, "sendCustomerBaseInviteEmail");
      const testOnly = isInternalBase(base);
      await sendInvite({ organisationId: base.organisationId, workspaceId: base.workspaceId, testOnly });
      if (!testOnly) {
        setBases((current) => current.map((item) => item.id === base.id
          ? { ...item, inviteStatus: base.inviteStatus === "claimed" ? "claimed" : "sent" }
          : item));
      }
      setNotice({
        type: "success",
        message: testOnly
          ? `Test invite sent to ${INTERNAL_INVITE_TEST_EMAIL}. Nothing was changed on the workspace.`
          : `Invite sent to ${base.ownerEmail}.`,
      });
    } catch (error) {
      console.error("Could not send customer invitation:", error);
      setNotice({ type: "error", message: getCallableErrorMessage(error) });
    } finally {
      setSendingInviteId("");
    }
  }

  function handleUpdatedBase(base: CustomerBase) {
    setBases((current) => current.map((item) => item.id === base.id ? { ...item, ...base } : item));
  }

  function handleCreatedBase(base: CustomerBase) {
    const withInvite: CustomerBaseWithInvite = { ...base, inviteStatus: "not_sent" };
    setBases((current) => [...current.filter((item) => item.id !== base.id), withInvite]
      .sort((first, second) => first.companyName.localeCompare(second.companyName)));
  }

  function handleDeleted(base: CustomerBase) {
    setBases((current) => current.filter((item) => item.id !== base.id));
    setDeleteBase(null);
    setNotice({ type: "success", message: `${base.companyName} was deleted.` });
  }

  if (!isInternalAdmin) {
    return (
      <main className="cb-page">
        <div className="cb-head"><div><h1>Customer bases</h1><p>Only Bantico admins can see this page.</p></div></div>
        <style jsx global>{styles}</style>
      </main>
    );
  }

  return (
    <>
      <main className="cb-page">
        <header className="cb-head">
          <div>
            <h1>Customer bases</h1>
            <p>Every customer workspace in one place.</p>
          </div>
          <button type="button" className="cb-btn cb-primary" onClick={() => { setEditingBase(null); setCreateOpen(true); }}>
            <Plus size={14} strokeWidth={2} />
            Create base
          </button>
        </header>

        <div className="cb-toolbar">
          <label className="cb-search">
            <Search size={14} strokeWidth={1.8} />
            <input type="text" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by name, email or country" />
          </label>
          <div className="cb-meta">
            {loading ? "Loading…" : (
              <>
                <span>{filteredBases.length} {filteredBases.length === 1 ? "base" : "bases"}</span>
                <span className="cb-dot" />
                <span>{counts.active} active</span>
                <span className="cb-dot" />
                <span>{counts.setup} need setup</span>
              </>
            )}
          </div>
        </div>

        {loadError ? <div className="cb-alert cb-alertError">{loadError}</div> : null}
        {notice ? (
          <div className={`cb-alert ${notice.type === "success" ? "cb-alertOk" : "cb-alertError"}`} role="status">
            <span>{notice.message}</span>
            <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)}><X size={13} /></button>
          </div>
        ) : null}

        {loading ? (
          <div className="cb-empty">
            <Building2 size={18} strokeWidth={1.5} />
            <h2>Loading customer bases</h2>
          </div>
        ) : filteredBases.length > 0 ? (
          <div className="cb-grid">
            {filteredBases.map((base) => {
              const internal = isInternalBase(base);
              const noEmail = base.ownerEmail === "No email set";
              return (
                <article key={base.id} className="cb-card">
                  <div className="cb-cardTop">
                    <div className="cb-logo">
                      {base.logoUrl ? <img src={base.logoUrl} alt="" /> : <Building2 size={15} strokeWidth={1.6} />}
                    </div>
                    <div className="cb-name">
                      <h2 title={base.companyName}>{base.companyName}</h2>
                      <p title={base.ownerEmail}>{base.ownerEmail}</p>
                    </div>
                    <div className="cb-menuWrap">
                      <button type="button" className="cb-iconBtn" aria-label={`More for ${base.companyName}`}
                        aria-expanded={menuId === base.id} onClick={() => setMenuId(menuId === base.id ? "" : base.id)}>
                        <EllipsisVertical size={14} strokeWidth={1.8} />
                      </button>
                      {menuId === base.id ? (
                        <div className="cb-menu" role="menu">
                          <button type="button" role="menuitem" onClick={() => { setMenuId(""); setEditingBase(base); setCreateOpen(true); }}>
                            <Pencil size={13} /> Edit base
                          </button>
                          {!internal ? (
                            <button type="button" role="menuitem" className="cb-danger" onClick={() => { setMenuId(""); setDeleteBase(base); }}>
                              <Trash2 size={13} /> Delete customer base
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="cb-tags">
                    <StatusBadge status={base.status} />
                    <InviteBadge status={base.inviteStatus} internal={internal} />
                    <span className="cb-country" title={countryLabel(base.country)}>
                      <CircleFlag countryCode={countryCodeForFlag(base.country)} height={14} width={14} />
                      {countryLabel(base.country)}
                    </span>
                  </div>

                  <div className="cb-actions">
                    <button type="button" className="cb-btn" disabled={sendingInviteId === base.id || noEmail}
                      onClick={() => void sendCustomerInvite(base)}>
                      <Mail size={13} strokeWidth={1.8} />
                      {sendingInviteId === base.id ? "Sending…"
                        : internal ? "Send test invite"
                          : base.inviteStatus === "not_sent" || base.inviteStatus === "send_failed" ? "Send invite" : "Resend invite"}
                    </button>
                    <button type="button" className="cb-btn" onClick={() => openBase(base)}>
                      Open <ChevronRight size={13} strokeWidth={1.8} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="cb-empty">
            <Building2 size={18} strokeWidth={1.5} />
            <h2>No customer bases found</h2>
            <p>Create a base or try another search.</p>
          </div>
        )}
      </main>

      <CreateCustomerBasePanel
        open={createOpen}
        editBase={editingBase}
        onClose={() => { setCreateOpen(false); setEditingBase(null); }}
        onCreated={handleCreatedBase}
        onUpdated={handleUpdatedBase}
      />

      {deleteBase ? (
        <DeleteBaseModal base={deleteBase} onClose={() => setDeleteBase(null)} onDeleted={handleDeleted} />
      ) : null}

      <style jsx global>{styles}</style>
    </>
  );
}

function DeleteBaseModal({
  base,
  onClose,
  onDeleted,
}: {
  base: CustomerBase;
  onClose: () => void;
  onDeleted: (base: CustomerBase) => void;
}) {
  const [typed, setTyped] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const ready = typed.trim() === "DELETE";

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !deleting) onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [deleting, onClose]);

  async function confirmDelete() {
    if (!ready || deleting) return;
    setDeleting(true);
    setError("");
    try {
      const functions = getFunctions(auth.app, "europe-west3");
      const remove = httpsCallable<
        { organisationId: string; workspaceId: string; confirm: string },
        { success?: boolean; organisationDeleted?: boolean }
      >(functions, "deleteCustomerBase");
      await remove({ organisationId: base.organisationId, workspaceId: base.workspaceId, confirm: "DELETE" });
      onDeleted(base);
    } catch (cause) {
      setError(getCallableErrorMessage(cause).replace("Could not send the customer invitation.", "Couldn't delete this base. Try again."));
      setDeleting(false);
    }
  }

  return (
    <div className="cb-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !deleting) onClose(); }}>
      <div className="cb-modal" role="dialog" aria-modal="true" aria-labelledby="cb-delete-title">
        <div className="cb-modalHead">
          <h3 id="cb-delete-title">Delete {base.companyName}?</h3>
          <button type="button" className="cb-iconBtn" aria-label="Close" disabled={deleting} onClick={onClose}><X size={14} /></button>
        </div>
        <div className="cb-modalBody">
          <p>
            This permanently deletes the workspace and everything in it: leads, conversations, campaigns,
            connected accounts and the playbook. Outreach stops right away. This can&apos;t be undone.
          </p>
          <p className="cb-muted">Their login and any Stripe subscription are not touched. Cancel the subscription in Stripe if needed.</p>
          <label className="cb-label" htmlFor="cb-delete-input">Type <code>DELETE</code> to confirm</label>
          <input id="cb-delete-input" ref={inputRef} className="cb-input" value={typed} disabled={deleting}
            autoComplete="off" spellCheck={false} placeholder="DELETE"
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") void confirmDelete(); }} />
          {error ? <div className="cb-alert cb-alertError">{error}</div> : null}
        </div>
        <div className="cb-modalFoot">
          <button type="button" className="cb-btn" disabled={deleting} onClick={onClose}>Cancel</button>
          <button type="button" className="cb-btn cb-btnDanger" disabled={!ready || deleting} onClick={() => void confirmDelete()}>
            <Trash2 size={13} />
            {deleting ? "Deleting…" : "Delete customer base"}
          </button>
        </div>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: CustomerBaseStatus }) {
  const labels: Record<CustomerBaseStatus, string> = {
    active: "Active",
    setup: "Needs setup",
    attention: "Needs attention",
  };
  return <span className={`cb-pill cb-pill-${status}`}>{labels[status]}</span>;
}

function InviteBadge({ status, internal }: { status: CustomerInviteStatus; internal: boolean }) {
  if (internal) return <span className="cb-pill cb-pill-muted">Internal</span>;
  const labels: Record<CustomerInviteStatus, string> = {
    not_sent: "Not invited",
    sent: "Invited",
    claimed: "Joined",
    send_failed: "Invite failed",
  };
  const tone = status === "claimed" ? "active" : status === "send_failed" ? "attention" : "muted";
  return <span className={`cb-pill cb-pill-${tone}`}>{labels[status]}</span>;
}

const styles = `
  .cb-page {
    width: 100%; min-height: 100%; box-sizing: border-box;
    padding: 28px 40px 96px; background: #fff; color: #171717;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
    font-size: 13px; line-height: 20px;
  }
  .cb-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 20px; }
  .cb-head h1 { margin: 0; font-size: 22px; line-height: 28px; font-weight: 500; letter-spacing: -0.01em; color: #171717; }
  .cb-head p { margin: 4px 0 0; color: #707070; font-size: 13px; }

  .cb-btn {
    height: 28px; padding: 0 10px; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    border: 1px solid #dfdfdf; border-radius: 6px; background: #fff; color: #171717;
    box-shadow: 0 1px 2px rgba(0,0,0,.04); font: inherit; font-size: 12.5px; font-weight: 500;
    white-space: nowrap; cursor: pointer; transition: background .12s ease, border-color .12s ease;
  }
  .cb-btn:hover:not(:disabled) { background: #fafafa; border-color: #cfcfcf; }
  .cb-btn:disabled { opacity: .5; cursor: default; }
  .cb-primary { background: #b5a5f2; border-color: #a593ea; color: #171717; }
  .cb-primary:hover:not(:disabled) { background: #a996ee; border-color: #9a86e6; }
  .cb-btnDanger { background: #e5484d; border-color: #dc3e42; color: #fff; }
  .cb-btnDanger:hover:not(:disabled) { background: #dc3e42; border-color: #ce2c31; }

  .cb-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 14px; }
  .cb-search {
    position: relative; width: 320px; max-width: 100%; height: 30px; display: flex; align-items: center; gap: 8px;
    padding: 0 10px; border: 1px solid #dfdfdf; border-radius: 6px; background: #fff; color: #8f8f8f; box-sizing: border-box;
  }
  .cb-search:focus-within { border-color: #b5a5f2; }
  .cb-search input { flex: 1; min-width: 0; border: 0; outline: none; background: transparent; color: #171717; font: inherit; font-size: 13px; }
  .cb-search input::placeholder { color: #8f8f8f; }
  .cb-meta { display: flex; align-items: center; gap: 8px; color: #707070; font-size: 12.5px; white-space: nowrap; }
  .cb-dot { width: 3px; height: 3px; border-radius: 50%; background: #c7c7c7; }

  .cb-alert {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    margin-bottom: 14px; padding: 8px 12px; border: 1px solid #ededed; border-radius: 6px; font-size: 12.5px;
  }
  .cb-alert button { border: 0; background: transparent; color: inherit; cursor: pointer; display: inline-flex; padding: 2px; }
  .cb-alertOk { background: #fff; border-color: #bfe8d3; color: #18794e; }
  .cb-alertError { background: #fff; border-color: #f3c8c8; color: #ce2c31; }

  .cb-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
  .cb-card {
    min-width: 0; display: flex; flex-direction: column; gap: 14px; padding: 14px;
    border: 1px solid #ededed; border-radius: 8px; background: #fff; box-sizing: border-box;
    transition: border-color .12s ease;
  }
  .cb-card:hover { border-color: #dcdcdc; }
  .cb-cardTop { display: flex; align-items: flex-start; gap: 10px; min-width: 0; }
  .cb-logo {
    width: 32px; height: 32px; flex: 0 0 32px; display: flex; align-items: center; justify-content: center;
    overflow: hidden; border: 1px solid #ededed; border-radius: 6px; background: #fff; color: #707070;
  }
  .cb-logo img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .cb-name { flex: 1; min-width: 0; }
  .cb-name h2 { margin: 0; font-size: 14px; line-height: 20px; font-weight: 500; color: #171717; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cb-name p { margin: 1px 0 0; font-size: 12.5px; color: #707070; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .cb-menuWrap { position: relative; flex-shrink: 0; }
  .cb-iconBtn {
    width: 26px; height: 26px; display: inline-flex; align-items: center; justify-content: center;
    border: 0; border-radius: 6px; background: transparent; color: #8f8f8f; cursor: pointer;
  }
  .cb-iconBtn:hover:not(:disabled) { background: #f4f4f4; color: #171717; }
  .cb-menu {
    position: absolute; right: 0; top: 30px; z-index: 50; min-width: 196px; padding: 4px;
    border: 1px solid #e4e4e4; border-radius: 8px; background: #fff; box-shadow: 0 8px 24px rgba(0,0,0,.08);
  }
  .cb-menu button {
    width: 100%; height: 30px; display: flex; align-items: center; gap: 8px; padding: 0 8px;
    border: 0; border-radius: 5px; background: transparent; color: #171717; font: inherit; font-size: 12.5px; text-align: left; cursor: pointer;
  }
  .cb-menu button:hover { background: #f6f6f6; }
  .cb-menu .cb-danger { color: #ce2c31; }
  .cb-menu .cb-danger:hover { background: #fdf2f2; }

  .cb-tags { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .cb-pill { height: 20px; padding: 0 7px; display: inline-flex; align-items: center; border-radius: 5px; font-size: 11.5px; font-weight: 500; white-space: nowrap; }
  .cb-pill-active { background: #e6f7ee; color: #18794e; }
  .cb-pill-setup { background: #fff4e0; color: #ad5700; }
  .cb-pill-attention { background: #fdecec; color: #ce2c31; }
  .cb-pill-muted { background: #f2f2f2; color: #6f6f6f; }
  .cb-country { display: inline-flex; align-items: center; gap: 5px; color: #707070; font-size: 12px; margin-left: 2px; }

  .cb-actions { display: flex; gap: 6px; margin-top: auto; }
  .cb-actions .cb-btn { flex: 1; }

  .cb-empty {
    min-height: 220px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
    border: 1px solid #ededed; border-radius: 8px; color: #707070; text-align: center;
  }
  .cb-empty h2 { margin: 4px 0 0; font-size: 14px; font-weight: 500; color: #171717; }
  .cb-empty p { margin: 0; font-size: 12.5px; }

  .cb-overlay { position: fixed; inset: 0; z-index: 100050; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(0,0,0,.24); }
  .cb-modal { width: 440px; max-width: 100%; border: 1px solid #e4e4e4; border-radius: 10px; background: #fff; box-shadow: 0 16px 48px rgba(0,0,0,.14); color: #171717; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; font-size: 13px; line-height: 20px; }
  .cb-modalHead { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 16px; border-bottom: 1px solid #ededed; }
  .cb-modalHead h3 { margin: 0; font-size: 14px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cb-modalBody { display: flex; flex-direction: column; gap: 10px; padding: 16px; }
  .cb-modalBody p { margin: 0; color: #4d4d4d; }
  .cb-modalBody .cb-alert { margin: 0; }
  .cb-muted { color: #8f8f8f !important; font-size: 12.5px; }
  .cb-label { margin-top: 4px; font-size: 12.5px; font-weight: 500; color: #171717; }
  .cb-label code { padding: 1px 5px; border: 1px solid #ededed; border-radius: 4px; background: #fafafa; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; }
  .cb-input { height: 32px; padding: 0 10px; border: 1px solid #dfdfdf; border-radius: 6px; outline: none; background: #fff; color: #171717; font: inherit; font-size: 13px; box-sizing: border-box; }
  .cb-input:focus { border-color: #e5484d; }
  .cb-modalFoot { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 16px; border-top: 1px solid #ededed; }

  @media (max-width: 1400px) { .cb-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  @media (max-width: 1050px) { .cb-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 720px) {
    .cb-page { padding: 20px 16px 80px; }
    .cb-head, .cb-toolbar { flex-direction: column; align-items: flex-start; }
    .cb-search { width: 100%; }
    .cb-grid { grid-template-columns: 1fr; }
  }
`;