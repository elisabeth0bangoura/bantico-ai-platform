"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Check, ChevronRight, EllipsisVertical, Mail, Plus, Search } from "lucide-react";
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
  const [editingBase, setEditingBase] = useState<CustomerBaseWithInvite | null>(
    null,
  );
  const [sendingInviteId, setSendingInviteId] = useState("");
  const [inviteNotice, setInviteNotice] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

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
        const organisationsSnapshot = await getDocs(
          collection(db, "Organisation"),
        );
        const nextBases: CustomerBaseWithInvite[] = [];

        for (const organisationDocument of organisationsSnapshot.docs) {
          const organisationId = organisationDocument.id;
          const organisationData = organisationDocument.data() as Record<
            string,
            unknown
          >;

          const workspacesSnapshot = await getDocs(
            collection(db, "Organisation", organisationId, "WorkSpace"),
          );

          for (const workspaceDocument of workspacesSnapshot.docs) {
            const workspaceId = workspaceDocument.id;

            const workspaceData = workspaceDocument.data() as Record<
              string,
              unknown
            >;

            const hasConnectedIntegration =
              organisationId === INTERNAL_ADMIN_ORGANISATION_ID &&
              workspaceId === INTERNAL_ADMIN_WORKSPACE_ID
                ? true
                : await hasConnectedWorkspaceIntegration(
                    organisationId,
                    workspaceId,
                  );

            nextBases.push({
              id: `${organisationId}:${workspaceId}`,
              organisationId,
              workspaceId,
              companyName: getCompanyName(
                workspaceData,
                organisationData,
                workspaceId,
              ),
              ownerEmail:
                organisationId === INTERNAL_ADMIN_ORGANISATION_ID &&
                workspaceId === INTERNAL_ADMIN_WORKSPACE_ID
                  ? INTERNAL_INVITE_TEST_EMAIL
                  : getOwnerEmail(
                      workspaceData,
                      organisationData,
                    ),
              country: getCountry(workspaceData, organisationData),
              logoUrl:
                readNestedLogo(workspaceData) || readNestedLogo(organisationData),
              status:
                organisationId === INTERNAL_ADMIN_ORGANISATION_ID &&
                workspaceId === INTERNAL_ADMIN_WORKSPACE_ID
                  ? "active"
                  : resolveBaseStatus(
                      workspaceData,
                      hasConnectedIntegration,
                    ),
              inviteStatus:
                organisationId === INTERNAL_ADMIN_ORGANISATION_ID &&
                workspaceId === INTERNAL_ADMIN_WORKSPACE_ID
                  ? "not_sent"
                  : resolveInviteStatus(
                      workspaceData,
                      organisationData,
                    ),
            });
          }
        }

        nextBases.sort((first, second) =>
          first.companyName.localeCompare(second.companyName),
        );

        if (!cancelled) setBases(nextBases);
      } catch (error) {
        console.error("Could not load customer bases:", error);
        if (!cancelled) {
          setBases([]);
          setLoadError(
            error instanceof Error
              ? error.message
              : "Could not load customer bases.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadBases();

    return () => {
      cancelled = true;
    };
  }, [isInternalAdmin]);

  const filteredBases = useMemo(() => {
    const value = query.trim().toLowerCase();
    if (!value) return bases;

    return bases.filter(
      (base) =>
        base.companyName.toLowerCase().includes(value) ||
        base.ownerEmail.toLowerCase().includes(value) ||
        countryLabel(base.country).toLowerCase().includes(value),
    );
  }, [bases, query]);

  function isBanticoInviteTestBase(
    base: CustomerBase,
  ) {
    return (
      base.organisationId ===
        INTERNAL_ADMIN_ORGANISATION_ID &&
      base.workspaceId ===
        INTERNAL_ADMIN_WORKSPACE_ID
    );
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

  async function sendCustomerInvite(
    base: CustomerBaseWithInvite,
  ) {
    if (
      sendingInviteId ||
      base.ownerEmail === "No email set"
    ) {
      return;
    }

    setSendingInviteId(base.id);
    setInviteNotice(null);

    try {
      const functions =
        getFunctions(
          auth.app,
          "europe-west3",
        );

      const sendInvite =
        httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
            testOnly?: boolean;
          },
          {
            success?: boolean;
            inviteStatus?: string;
            email?: string;
          }
        >(
          functions,
          "sendCustomerBaseInviteEmail",
        );

      const testOnly =
        isBanticoInviteTestBase(
          base,
        );

      await sendInvite({
        organisationId:
          base.organisationId,
        workspaceId:
          base.workspaceId,
        testOnly,
      });

      if (!testOnly) {
        setBases((current) =>
          current.map((item) =>
            item.id === base.id
              ? {
                  ...item,
                  inviteStatus:
                    base.inviteStatus === "claimed"
                      ? "claimed"
                      : "sent",
                }
              : item,
          ),
        );
      }

      setInviteNotice({
        type:
          "success",
        message:
          testOnly
            ? `Real test invitation sent to ${INTERNAL_INVITE_TEST_EMAIL}. No workspace ownership was changed.`
            : `Invitation sent to ${base.ownerEmail}.`,
      });
    } catch (error) {
      console.error(
        "Could not send customer invitation:",
        error,
      );

      setInviteNotice({
        type:
          "error",
        message:
          getCallableErrorMessage(
            error,
          ),
      });
    } finally {
      setSendingInviteId("");
    }
  }

  function handleUpdatedBase(base: CustomerBase) {
    setBases((current) =>
      current.map((item) =>
        item.id === base.id
          ? {
              ...item,
              ...base,
            }
          : item,
      ),
    );
  }

  function handleCreatedBase(base: CustomerBase) {
    const baseWithInvite:
      CustomerBaseWithInvite = {
        ...base,
        inviteStatus:
          "not_sent",
      };

    setBases((current) => {
      const withoutDuplicate = current.filter((item) => item.id !== base.id);
      return [...withoutDuplicate, baseWithInvite].sort((first, second) =>
        first.companyName.localeCompare(second.companyName),
      );
    });
  }

  if (!isInternalAdmin) {
    return (
      <main className="customer-bases-page">
        <div className="customer-bases-container">
          <h1>Customer bases</h1>
          <p className="access-copy">
            This page is only available to Bantico internal admins.
          </p>
        </div>
        <style jsx>{styles}</style>
      </main>
    );
  }

  return (
    <>
      <main className="customer-bases-page">
        <div className="customer-bases-container">
          <header className="page-header">
            <div className="page-heading">
              <h1>Customer bases</h1>
              <p>Manage and access all customer workspaces from one place.</p>
            </div>

            <button
              type="button"
              className="create-base-button"
              onClick={() => {
                setEditingBase(null);
                setCreateOpen(true);
              }}
            >
              <Plus size={14} strokeWidth={1.8} />
              <span>Create base</span>
            </button>
          </header>

          <div className="toolbar">
            <div className="search-wrapper">
              <span className="search-icon-slot" aria-hidden="true">
                <Search size={14} strokeWidth={1.7} />
              </span>
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search customer bases..."
              />
            </div>

            <span className="base-count">
              {loading
                ? "Loading..."
                : `${filteredBases.length} ${
                    filteredBases.length === 1 ? "base" : "bases"
                  }`}
            </span>
          </div>

          {loadError ? <div className="error-banner">{loadError}</div> : null}

          {inviteNotice ? (
            <div
              className={`invite-banner invite-banner-${inviteNotice.type}`}
            >
              {inviteNotice.message}
            </div>
          ) : null}

          {loading ? (
            <div className="empty-state">
              <div className="empty-icon">
                <Building2 size={19} strokeWidth={1.5} />
              </div>
              <h2>Loading customer bases</h2>
              <p>Reading customer workspaces from Firebase.</p>
            </div>
          ) : filteredBases.length > 0 ? (
            <div className="bases-grid">
              {filteredBases.map((base) => {
                const flagCode = countryCodeForFlag(base.country);
                const flagLabel = countryLabel(base.country);

                return (
                  <article
                    key={base.id}
                    className="base-card"
                  >
                    <div className="base-card-header">
                      <div className="company-logo">
                        {base.logoUrl ? (
                          <img
                            src={base.logoUrl}
                            alt={`${base.companyName} logo`}
                          />
                        ) : (
                          <Building2 size={17} strokeWidth={1.5} />
                        )}
                      </div>

                      <div className="base-card-side">
                        <span
                          className="country-flag"
                          title={flagLabel}
                          aria-label={flagLabel}
                        >
                          <CircleFlag
                            countryCode={flagCode}
                            height={22}
                            width={22}
                          />
                        </span>
                        <StatusBadge status={base.status} />
                      </div>
                    </div>

                    <div className="base-information">
                      <h2>{base.companyName}</h2>
                      <p>{base.ownerEmail}</p>
                    </div>

                    <div className="base-footer">
                      <div className="country-copy">{flagLabel}</div>

                      <div className="base-actions">
                        <button
                          type="button"
                          className={[
                            "invite-customer-button",
                            "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          disabled={
                            sendingInviteId === base.id ||
                            base.ownerEmail === "No email set"
                          }
                          onClick={() => {
                            void sendCustomerInvite(base);
                          }}
                        >
                          <Mail size={13} strokeWidth={1.8} />

                          <span>
                            {sendingInviteId === base.id
                              ? isBanticoInviteTestBase(base)
                                ? "Sending test..."
                                : "Sending..."
                              : isBanticoInviteTestBase(base)
                                ? "Send test invite"
                                : base.inviteStatus === "claimed"
                                  ? "Resend email"
                                  : base.inviteStatus === "sent"
                                    ? "Resend invite"
                                    : "Send invite"}
                          </span>
                        </button>

                        <button
                          type="button"
                          className="open-base"
                          onClick={() => openBase(base)}
                        >
                          <span>Open</span>
                          <ChevronRight size={14} strokeWidth={1.7} />
                        </button>

                        <button
                          type="button"
                          className="edit-base-button"
                          aria-label={`Edit ${base.companyName}`}
                          title="Edit base"
                          onClick={() => {
                            setEditingBase(base);
                            setCreateOpen(true);
                          }}
                        >
                          <EllipsisVertical size={15} strokeWidth={1.7} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="empty-state">
              <div className="empty-icon">
                <Building2 size={19} strokeWidth={1.5} />
              </div>
              <h2>No customer bases found</h2>
              <p>Create your first customer base or try another search.</p>
            </div>
          )}
        </div>
      </main>

      <CreateCustomerBasePanel
        open={createOpen}
        editBase={editingBase}
        onClose={() => {
          setCreateOpen(false);
          setEditingBase(null);
        }}
        onCreated={handleCreatedBase}
        onUpdated={handleUpdatedBase}
      />

      <style jsx>{styles}</style>
    </>
  );
}

function StatusBadge({ status }: { status: CustomerBaseStatus }) {
  const labels: Record<CustomerBaseStatus, string> = {
    active: "Active",
    setup: "Needs setup",
    attention: "Needs attention",
  };

  return <div className={`status-badge status-${status}`}>{labels[status]}</div>;
}

const styles = `
  .customer-bases-page {
    --b-background: #ffffff;
    --b-bg-2: #f5f5f5;
    --b-fg-2: #999999;
    --b-fg-3: #666666;
    --b-fg-4: #181925;
    width: 100%;
    min-height: 100%;
    background: var(--b-background);
    color: var(--b-fg-3);
    font-family: "OpenRunde", "Open Runde", "Inter", sans-serif;
    letter-spacing: -0.02em;
    box-sizing: border-box;
  }

  .customer-bases-container {
    width: 100%;
    max-width: none;
    margin: 0;
    padding: 58px 28px 120px;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
  }

  .page-header {
    width: 100%;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 24px;
    margin-bottom: 42px;
  }

  .page-heading { min-width: 0; }

  .page-header h1,
  .customer-bases-container > h1 {
    margin: 0;
    color: var(--b-fg-4);
    font-size: 30px;
    line-height: 38px;
    font-weight: 500;
    letter-spacing: -0.04em;
  }

  .page-header p,
  .access-copy {
    margin: 4px 0 0;
    color: var(--b-fg-2);
    font-size: 14px;
    line-height: 20px;
    font-weight: 400;
  }

  .create-base-button {
    height: 34px;
    padding: 0 13px;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    border: 0;
    border-radius: 999px;
    background: #ffffff;
    color: var(--b-fg-4);
    box-shadow: 0 1px 1px rgba(0,0,0,.08), 0 0 0 1px rgba(0,0,0,.05);
    font: inherit;
    font-size: 13px;
    line-height: 20px;
    font-weight: 500;
    cursor: pointer;
    transition: box-shadow .15s ease, transform .15s ease;
  }

  .create-base-button:hover {
    box-shadow: 0 1px 1px rgba(0,0,0,.12), 0 0 0 1px rgba(0,0,0,.1);
  }

  .create-base-button:active { transform: scale(.98); }

  .toolbar {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 18px;
  }

  .search-wrapper {
    position: relative;
    width: 310px;
    max-width: 100%;
  }

  .search-icon-slot {
    position: absolute;
    z-index: 2;
    left: 10px;
    top: 50%;
    width: 14px;
    height: 14px;
    display: flex;
    align-items: center;
    justify-content: center;
    transform: translateY(-50%);
    color: var(--b-fg-2);
    pointer-events: none;
  }

  .search-wrapper input {
    width: 100%;
    height: 32px;
    padding: 0 11px 0 32px;
    border: 0;
    border-radius: 7px;
    outline: none;
    background: #fff;
    color: var(--b-fg-4);
    box-shadow: 0 1px 1px rgba(0,0,0,.05), 0 0 0 1px rgba(0,0,0,.08);
    font: inherit;
    font-size: 13px;
    line-height: 20px;
    box-sizing: border-box;
  }

  .search-wrapper input::placeholder { color: var(--b-fg-2); }

  .base-count {
    color: var(--b-fg-2);
    font-size: 14px;
    line-height: 20px;
    font-weight: 500;
    white-space: nowrap;
  }

  .error-banner {
    margin-bottom: 14px;
    border-radius: 7px;
    background: #fff3f0;
    color: #b42318;
    padding: 8px 10px;
    font-size: 12px;
    line-height: 17px;
  }

  .invite-banner {
    margin-bottom: 14px;
    border-radius: 7px;
    padding: 8px 10px;
    font-size: 12px;
    line-height: 17px;
  }

  .invite-banner-success {
    background: #effbf2;
    color: #238b45;
  }

  .invite-banner-error {
    background: #fff3f0;
    color: #b42318;
  }

  .bases-grid {
    width: 100%;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 14px;
  }

  .base-card {
    width: 100%;
    min-width: 0;
    min-height: 185px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    border: 0;
    border-radius: 10px;
    background: #fff;
    color: inherit;
    box-shadow: 0 1px 2px rgba(0,0,0,.06), 0 0 0 1px rgba(0,0,0,.08);
    font: inherit;
    text-align: left;
    box-sizing: border-box;
    transition: box-shadow .15s ease, transform .15s ease;
  }

  .base-card:hover {
    box-shadow: 0 2px 4px rgba(0,0,0,.07), 0 0 0 1px rgba(0,0,0,.12);
  }

  .base-card-header {
    width: 100%;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
  }

  .company-logo {
    width: 32px;
    height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 32px;
    overflow: hidden;
    border-radius: 7px;
    background: var(--b-bg-2);
    color: var(--b-fg-3);
    box-shadow: 0 0 0 1px rgba(0,0,0,.08);
  }

  .company-logo img {
    width: 100%;
    height: 100%;
    display: block;
    object-fit: cover;
  }

  .base-card-side {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 9px;
    flex-shrink: 0;
  }

  .country-flag {
    width: 30px;
    height: 30px;
    flex: 0 0 30px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 999px;
    background: #fff;
    overflow: hidden;
    box-shadow: 0 1px 2px rgba(0,0,0,.02), 0 0 0 1px rgba(24,25,37,.09);
  }

  .status-badge {
    height: 20px;
    min-width: 20px;
    width: fit-content;
    flex-shrink: 0;
    padding: 0 8px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 5px;
    white-space: nowrap;
    font-size: 12px;
    line-height: 16px;
    font-weight: 500;
  }

  .status-active { background: #effbf2; color: #33c758; }
  .status-setup { background: #fff8eb; color: #ffa600; }
  .status-attention { background: #fff3f0; color: #ff2f00; }

  .base-information {
    margin-top: 20px;
    min-width: 0;
  }

  .base-information h2 {
    margin: 0;
    color: var(--b-fg-4);
    font-size: 16px;
    line-height: 20px;
    font-weight: 500;
    letter-spacing: -.02em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .base-information p {
    margin: 4px 0 0;
    color: var(--b-fg-2);
    font-size: 14px;
    line-height: 20px;
    font-weight: 400;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .base-footer {
    margin-top: auto;
    padding-top: 22px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
  }

  .country-copy {
    min-width: 0;
    color: var(--b-fg-2);
    font-size: 12px;
    line-height: 16px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .base-actions {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 7px;
  }

  .invite-customer-button,
  .open-base {
    height: 28px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    border: 0;
    border-radius: 6px;
    font: inherit;
    font-size: 12px;
    line-height: 16px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
  }

  .invite-customer-button {
    padding: 0 9px;
    background: #f2f3f5;
    color: #4f5662;
  }

  .invite-customer-button:hover:not(:disabled) {
    background: #e9eaed;
  }

  .invite-customer-button:disabled {
    cursor: default;
    opacity: .6;
  }

  .invite-customer-button-claimed {
    background: #effbf2;
    color: #238b45;
    opacity: 1 !important;
  }

  .open-base {
    padding: 0 7px 0 9px;
    background: transparent;
    color: var(--b-fg-3);
  }

  .open-base:hover {
    background: #f5f5f5;
  }

  .edit-base-button {
    width: 28px;
    height: 28px;
    flex: 0 0 28px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--b-fg-2);
    font: inherit;
    cursor: pointer;
  }

  .edit-base-button:hover {
    background: #f5f5f5;
    color: var(--b-fg-3);
  }

  .empty-state {
    width: 100%;
    min-height: 280px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    border-radius: 12px;
    background: #fff;
    box-shadow: 0 1px 2px rgba(0,0,0,.04), 0 0 0 1px rgba(0,0,0,.07);
    text-align: center;
  }

  .empty-icon {
    width: 38px;
    height: 38px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 10px;
    background: var(--b-bg-2);
    color: var(--b-fg-3);
  }

  .empty-state h2 {
    margin: 13px 0 0;
    color: var(--b-fg-4);
    font-size: 16px;
    line-height: 20px;
    font-weight: 500;
  }

  .empty-state p {
    margin: 4px 0 0;
    color: var(--b-fg-2);
    font-size: 14px;
    line-height: 20px;
  }

  @media (min-width: 1700px) {
    .bases-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  }

  @media (max-width: 1050px) {
    .bases-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }

  @media (max-width: 720px) {
    .customer-bases-container { padding: 42px 18px 80px; }
    .page-header { flex-direction: column; margin-bottom: 32px; }
    .toolbar { align-items: flex-start; flex-direction: column; }
    .search-wrapper { width: 100%; }
    .bases-grid { grid-template-columns: 1fr; }
    .base-footer { gap: 12px; }
  }

  /* Uber-style (matches Dashboard / Leads / Inbox / Insights / Integrations) */
  .customer-bases-page { color: #000; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; letter-spacing: normal; }
  .customer-bases-container { max-width: 1200px; margin: 0 auto; padding: 40px 40px 120px; }
  .page-header { align-items: flex-end; margin-bottom: 32px; }
  .page-header h1, .customer-bases-container > h1 { font-size: 34px; line-height: 1.15; font-weight: 700; letter-spacing: -.02em; color: #000; }
  .page-header p, .access-copy { margin-top: 8px; color: #5e5e5e; font-size: 15px; }
  .create-base-button { height: 38px; padding: 0 18px; background: #000; color: #fff; box-shadow: none; font-size: 14px; font-weight: 600; }
  .create-base-button:hover { background: #222; box-shadow: none; }
  .toolbar { margin-bottom: 20px; }
  .search-wrapper { width: 320px; }
  .search-icon-slot { left: 14px; color: #5e5e5e; }
  .search-wrapper input { height: 38px; padding: 0 14px 0 38px; border-radius: 999px; background: #f3f3f3; box-shadow: none; color: #000; font-size: 14px; }
  .search-wrapper input::placeholder { color: #8a8a8a; }
  .base-count { color: #5e5e5e; font-weight: 600; }
  .error-banner, .invite-banner { border-radius: 12px; padding: 12px 16px; font-size: 14px; }
  .error-banner, .invite-banner-error { background: #f6f6f6; color: #000; }
  .invite-banner-success { background: #e9f8ef; color: #1f8a4c; }
  .bases-grid { gap: 20px; }
  .base-card { min-height: 200px; padding: 22px; border: 1px solid #eee; border-radius: 16px; box-shadow: none; }
  .base-card:hover { box-shadow: none; border-color: #ddd; }
  .company-logo { width: 44px; height: 44px; flex-basis: 44px; border-radius: 12px; background: #f3f3f3; box-shadow: none; color: #000; }
  .country-flag { box-shadow: 0 0 0 1px #eee; }
  .status-badge { height: 26px; padding: 0 12px; border-radius: 999px; font-size: 12px; font-weight: 600; }
  .status-active { background: #e9f8ef; color: #1f8a4c; }
  .status-setup { background: #f3f3f3; color: #5e5e5e; }
  .status-attention { background: #fff1f0; color: #c4320a; }
  .base-information { margin-top: 18px; }
  .base-information h2 { font-size: 18px; line-height: 24px; font-weight: 700; color: #000; letter-spacing: -.01em; }
  .base-information p { color: #5e5e5e; font-size: 14px; }
  .base-footer { padding-top: 24px; gap: 12px; }
  .country-copy { display: none; }
  .base-actions { gap: 6px; }
  .invite-customer-button, .open-base { height: 34px; border-radius: 999px; font-size: 13px; font-weight: 600; }
  .invite-customer-button { padding: 0 12px; background: #f3f3f3; color: #000; }
  .invite-customer-button:hover:not(:disabled) { background: #e8e8e8; }
  .open-base { padding: 0 10px 0 14px; background: #000; color: #fff; }
  .open-base:hover { background: #222; }
  .edit-base-button { width: 34px; height: 34px; flex-basis: 34px; border-radius: 999px; color: #5e5e5e; }
  .edit-base-button:hover { background: #f3f3f3; color: #000; }
  .empty-state { border: 1px solid #eee; border-radius: 16px; box-shadow: none; }
  .empty-icon { width: 44px; height: 44px; border-radius: 12px; background: #f3f3f3; color: #000; }
  .empty-state h2 { font-size: 18px; font-weight: 700; color: #000; }
  .empty-state p { color: #5e5e5e; }
  @media (max-width: 720px) {
    .customer-bases-container { padding: 24px 16px 80px; }
    .search-wrapper { width: 100%; }
  }
`;