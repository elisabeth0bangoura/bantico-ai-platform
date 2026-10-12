"use client";

import React, { useEffect, useMemo, useState } from "react";

import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  type DocumentData,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import { getFunctions, httpsCallable } from "firebase/functions";


type WorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

const ORGANISATION_ID_STORAGE_KEYS = [
  "bantico.signup.organisationId",
  "banticoOrganisationId",
  "organisationId",
] as const;

const WORKSPACE_ID_STORAGE_KEYS = [
  "bantico.signup.workspaceId",
  "bantico:selectedWorkspaceId",
  "workspaceId",
] as const;

const ADMIN_MODE_KEY = "bantico:adminMode";
const ADMIN_ORGANISATION_ID_KEY = "bantico:adminOrganisationId";
const ADMIN_WORKSPACE_ID_KEY = "bantico:adminWorkspaceId";

const KNOWLEDGE_FUNCTION_REGION = "europe-west1";

function getKnowledgeAnalyzerUrl() {
  const configuredUrl =
    process.env.NEXT_PUBLIC_ANALYZE_KNOWLEDGE_URL?.trim();

  if (configuredUrl) {
    return configuredUrl;
  }

  const projectId =
    String(auth.app.options.projectId ?? "").trim();

  if (!projectId) {
    throw new Error(
      "Firebase project ID is missing. Set NEXT_PUBLIC_ANALYZE_KNOWLEDGE_URL or configure Firebase correctly.",
    );
  }

  return `https://${KNOWLEDGE_FUNCTION_REGION}-${projectId}.cloudfunctions.net/analyzeKnowledgeWebsite`;
}

function cleanId(value: unknown) {
  const id = String(value ?? "").trim();

  if (
    !id ||
    id === "null" ||
    id === "undefined" ||
    id === "[object Object]"
  ) {
    return "";
  }

  return id;
}

function readAdminCustomerWorkspaceContext(): WorkspaceContext | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const adminMode =
      window.sessionStorage.getItem(
        ADMIN_MODE_KEY,
      ) === "true";

    if (!adminMode) {
      return null;
    }

    const organisationId =
      cleanId(
        window.sessionStorage.getItem(
          ADMIN_ORGANISATION_ID_KEY,
        ),
      );

    const workspaceId =
      cleanId(
        window.sessionStorage.getItem(
          ADMIN_WORKSPACE_ID_KEY,
        ),
      );

    if (
      !organisationId ||
      !workspaceId
    ) {
      return null;
    }

    return {
      organisationId,
      workspaceId,
    };
  } catch {
    return null;
  }
}

function readStoredWorkspaceContext(): WorkspaceContext {
  if (typeof window === "undefined") {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  function readFirst(
    storage: Storage,
    keys: readonly string[],
  ) {
    for (const key of keys) {
      const value = cleanId(
        storage.getItem(key),
      );

      if (value) return value;
    }

    return "";
  }

  try {
    return {
      organisationId:
        readFirst(
          window.sessionStorage,
          ORGANISATION_ID_STORAGE_KEYS,
        ) ||
        readFirst(
          window.localStorage,
          ORGANISATION_ID_STORAGE_KEYS,
        ),
      workspaceId:
        readFirst(
          window.sessionStorage,
          WORKSPACE_ID_STORAGE_KEYS,
        ) ||
        readFirst(
          window.localStorage,
          WORKSPACE_ID_STORAGE_KEYS,
        ),
    };
  } catch {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }
}

function persistWorkspaceContext(
  context: WorkspaceContext,
) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      "bantico.signup.organisationId",
      context.organisationId,
    );
    window.sessionStorage.setItem(
      "bantico.signup.workspaceId",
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
    // Storage is only a convenience.
  }
}

function contextFromPeoplePath(
  path: string,
  data: DocumentData,
): WorkspaceContext | null {
  const parts = path.split("/");
  const organisationIndex =
    parts.indexOf("Organisation");
  const workspaceIndex =
    parts.indexOf("WorkSpace");

  const organisationId =
    cleanId(data.organisationId) ||
    (organisationIndex >= 0
      ? cleanId(
          parts[organisationIndex + 1],
        )
      : "");

  const workspaceId =
    cleanId(data.workspaceId) ||
    (workspaceIndex >= 0
      ? cleanId(
          parts[workspaceIndex + 1],
        )
      : "");

  if (!organisationId || !workspaceId) {
    return null;
  }

  return {
    organisationId,
    workspaceId,
  };
}

async function resolveWorkspaceContext(
  user: User,
): Promise<WorkspaceContext | null> {
  const adminCustomerContext =
    readAdminCustomerWorkspaceContext();

  const stored =
    readStoredWorkspaceContext();

  async function verify(
    context: WorkspaceContext,
    persist = true,
  ) {
    if (
      !context.organisationId ||
      !context.workspaceId
    ) {
      return null;
    }

    try {
      const workspaceSnapshot =
        await getDoc(
          doc(
            db,
            "Organisation",
            context.organisationId,
            "WorkSpace",
            context.workspaceId,
          ),
        );

      if (!workspaceSnapshot.exists()) {
        return null;
      }

      /*
       * Do not overwrite the admin's own normal workspace while she is
       * operating inside a selected customer base.
       */
      if (persist) {
        persistWorkspaceContext(context);
      }

      return context;
    } catch {
      return null;
    }
  }

  /*
   * Admin customer mode always wins, so Analyze sends the selected
   * customer's organisationId/workspaceId to the Firebase function.
   */
  if (adminCustomerContext) {
    return await verify(
      adminCustomerContext,
      false,
    );
  }

  const storedContext =
    await verify(stored);

  if (storedContext) {
    return storedContext;
  }

  // Owner fallback.
  try {
    const organisations =
      await getDocs(
        query(
          collection(
            db,
            "Organisation",
          ),
          where(
            "ownerUid",
            "==",
            user.uid,
          ),
          limit(5),
        ),
      );

    for (const organisationDocument of
      organisations.docs) {
      const organisationId =
        organisationDocument.id;

      const organisationData =
        organisationDocument.data() as DocumentData;

      const currentWorkspaceId =
        cleanId(
          organisationData.currentWorkspaceId,
        );

      if (currentWorkspaceId) {
        const current =
          await verify({
            organisationId,
            workspaceId:
              currentWorkspaceId,
          });

        if (current) return current;
      }

      const ownedWorkspaces =
        await getDocs(
          query(
            collection(
              db,
              "Organisation",
              organisationId,
              "WorkSpace",
            ),
            where(
              "ownerUid",
              "==",
              user.uid,
            ),
            limit(10),
          ),
        );

      for (const workspaceDocument of
        ownedWorkspaces.docs) {
        const current =
          await verify({
            organisationId,
            workspaceId:
              workspaceDocument.id,
          });

        if (current) return current;
      }
    }
  } catch (error) {
    console.warn(
      "Could not resolve owned workspace:",
      error,
    );
  }

  // Team-member fallback through canonical People.
  try {
    const people =
      await getDocs(
        query(
          collectionGroup(
            db,
            "People",
          ),
          where(
            "uid",
            "==",
            user.uid,
          ),
          limit(10),
        ),
      );

    for (const personDocument of
      people.docs) {
      const context =
        contextFromPeoplePath(
          personDocument.ref.path,
          personDocument.data(),
        );

      if (!context) continue;

      const verified =
        await verify(context);

      if (verified) {
        return verified;
      }
    }
  } catch (error) {
    console.warn(
      "Could not resolve workspace from People:",
      error,
    );
  }

  return null;
}

function normalizeStringArray(
  value: unknown,
): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return Array.from(
    new Set(
      value
        .map((item) =>
          String(item ?? "").trim(),
        )
        .filter(Boolean),
    ),
  );
}

type BusinessProfileForm = {
  offering: string;
  description: string;
  targetCustomers: string[];
  customerProblems: string[];
  buyingSignals: string[];
  targetDetails: string[];
  targetCountries: string[];
  targetLocations: string[];
  excludedIndustries: string[];
  companySizeMin: string;
  companySizeMax: string;
};

// These keys match the native Unipile Classic People Search fields already
// read by LinkedInLeadDiscovery.js from WorkSpace.linkedinDiscoveryFilters.
// Empty values intentionally leave the working LinkedIn search unrestricted.
type LinkedInClassicFiltersForm = {
  searchKeywords: string[];
  jobTitleKeywords: string;
  companyNameKeywords: string;
  industryIds: string[];
  currentCompanyIds: string[];
  profileLanguages: string[];
  /** Optional company-level HR exclusion, scoped to this customer workspace. */
  requireNoInternalHr: boolean;
};

const INITIAL_LINKEDIN_FILTERS: LinkedInClassicFiltersForm = {
  searchKeywords: [],
  jobTitleKeywords: "",
  companyNameKeywords: "",
  industryIds: [],
  currentCompanyIds: [],
  profileLanguages: [],
  requireNoInternalHr: false,
};

const DECISION_MAKER_TITLE_QUERY =
  'director OR manager OR owner OR CEO OR COO OR founder OR president OR administrator OR "vice president"';

function loadLinkedInClassicFilters(raw: unknown): LinkedInClassicFiltersForm {
  const value = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  return {
    searchKeywords: normalizeStringArray(value.searchKeywords).slice(0, 6),
    jobTitleKeywords: String(value.jobTitleKeywords ?? "").trim(),
    companyNameKeywords: String(value.companyNameKeywords ?? "").trim(),
    industryIds: normalizeStringArray(value.industryIds),
    currentCompanyIds: normalizeStringArray(value.currentCompanyIds),
    profileLanguages: normalizeStringArray(value.profileLanguages),
    requireNoInternalHr: value.requireNoInternalHr === true,
  };
}

const INITIAL_FORM: BusinessProfileForm = {
  offering: "",
  description: "",
  targetCustomers: [],
  customerProblems: [],
  buyingSignals: [],
  targetDetails: [],
  targetCountries: [],
  targetLocations: [],
  excludedIndustries: [],
  companySizeMin: "",
  companySizeMax: "",
};

function sizeToString(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? String(Math.floor(n)) : "";
}

function sizeToNumber(value: string) {
  const n = Number(String(value).replace(/[^0-9]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}


function FieldCard({
  title,
  description,
  footer,
  footerAction,
  children,
}: {
  title: string;
  description: string;
  footer: string;
  footerAction?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="w-full overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
      <div className="flex flex-col gap-1.5 px-4 py-4">
        <h2 className="text-[15px] font-medium leading-none text-black/85">
          {title}
        </h2>

        <p className="text-sm leading-[1.45] text-black/45">
          {description}
        </p>
      </div>

      <div className="px-4 pb-4">
        {children}
      </div>

      <div className="flex min-h-12 items-center justify-between gap-3 border-t border-black/[0.06] px-4 py-2">
        <p className="min-w-0 flex-1 text-xs text-black/40">
          {footer}
        </p>

        {footerAction ? (
          <div className="shrink-0">
            {footerAction}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function ClearAllKeywordsButton({
  disabled,
  onClick,
}: {
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label="Delete all keywords"
      title={
        disabled
          ? "No keywords to delete"
          : "Delete all keywords"
      }
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 w-8 items-center justify-center rounded-lg text-black/35 transition hover:bg-black/[0.05] hover:text-black/65 active:scale-[0.98] disabled:cursor-not-allowed disabled:text-black/15"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="h-4 w-4"
      >
        <path
          d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5M14 11v5"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

function TextArea({
  label,
  value,
  placeholder,
  onChange,
  rows = 4,
}: {
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  rows?: number;
}) {
  return (
    <label className="flex flex-col gap-2 text-sm font-medium text-black/75">
      {label}

      <textarea
        value={value}
        rows={rows}
        placeholder={placeholder}
        onChange={(event) =>
          onChange(event.target.value)
        }
        className="w-full resize-none rounded-lg bg-[#f5f5f5] px-4 py-3 text-sm font-medium leading-[1.5] text-black/80 outline-2 outline-transparent transition placeholder:text-black/30 hover:bg-[#f1f1f1] focus:outline-[#7A74FF]/45 focus:ring-2 focus:ring-[#7A74FF]/10"
      />
    </label>
  );
}


function TargetingTagsInput({
  value,
  onChange,
  placeholder = "Add keywords...",
}: {
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
}) {
  const [inputValue, setInputValue] =
    React.useState("");

  function normalizeTag(
    rawValue: string,
  ) {
    return rawValue
      .trim()
      .replace(/^,+|,+$/g, "")
      .replace(/\s+/g, " ");
  }

  function mergeTags(
    current: string[],
    rawTags: string[],
  ) {
    const next = [...current];
    const existing = new Set(
      current.map((item) =>
        item.toLowerCase(),
      ),
    );

    rawTags.forEach((rawTag) => {
      const tag =
        normalizeTag(rawTag);

      if (!tag) return;

      const key =
        tag.toLowerCase();

      if (existing.has(key)) {
        return;
      }

      existing.add(key);
      next.push(tag);
    });

    return next;
  }

  function addInputTags() {
    const parts =
      inputValue.split(",");

    const next = mergeTags(
      value,
      parts,
    );

    if (
      next.length !== value.length
    ) {
      onChange(next);
    }

    setInputValue("");
  }

  function removeTag(tag: string) {
    onChange(
      value.filter(
        (item) => item !== tag,
      ),
    );
  }


  function handleKeyDown(
    event: React.KeyboardEvent<HTMLInputElement>,
  ) {
    if (event.key === "Enter") {
      event.preventDefault();

      if (
        inputValue.trim()
      ) {
        addInputTags();
      }

      return;
    }

    if (
      event.key === "Backspace" &&
      !inputValue &&
      value.length > 0
    ) {
      onChange(
        value.slice(0, -1),
      );
    }
  }

  return (
    <div className="w-full">
      <div
        className="
          flex min-h-10 w-full flex-wrap items-center gap-2
          rounded-lg bg-[#f5f5f5] px-3 py-2
          outline-2 outline-transparent transition
          focus-within:outline-[#7A74FF]/45
          focus-within:ring-2 focus-within:ring-[#7A74FF]/10
        "
      >
          {value.map((tag) => (
          <span
            key={tag}
            className="
              inline-flex h-7 max-w-full items-center gap-1.5
              rounded-full bg-white px-2.5
              text-[12px] font-medium text-black/70
              shadow-[0_1px_2px_rgba(0,0,0,0.05),0_0_0_1px_rgba(0,0,0,0.05)]
            "
          >
            <span className="truncate">
              {tag}
            </span>

            <button
              type="button"
              aria-label={`Remove ${tag}`}
              onClick={() =>
                removeTag(tag)
              }
              className="
                flex h-4 w-4 shrink-0 items-center justify-center
                rounded-full text-black/30 transition
                hover:bg-black/[0.05] hover:text-black/60
              "
            >
              ×
            </button>
          </span>
        ))}

          <input
            type="text"
            value={inputValue}
            onChange={(event) => {
              const nextValue =
                event.target.value;

              /*
               * Every completed comma-separated value becomes
               * its own pill immediately.
               *
               * Example paste:
               * SaaS founders, Agencies, B2B companies, Freelancers
               *
               * => 4 separate pills.
               */
              if (
                nextValue.includes(",")
              ) {
                const parts =
                  nextValue.split(",");

                const completed =
                  parts.slice(0, -1);

                const remaining =
                  parts.at(-1) || "";

                const nextTags =
                  mergeTags(
                    value,
                    completed,
                  );

                if (
                  nextTags.length !==
                  value.length
                ) {
                  onChange(nextTags);
                }

                setInputValue(
                  remaining.replace(
                    /^\s+/,
                    "",
                  ),
                );

                return;
              }

              setInputValue(
                nextValue,
              );
            }}
            onKeyDown={
              handleKeyDown
            }
            onBlur={() => {
              if (
                inputValue.trim()
              ) {
                addInputTags();
              }
            }}
            placeholder={
              value.length === 0
                ? placeholder
                : "Add another..."
            }
            className="
              h-7 min-w-[120px] flex-1 bg-transparent
              px-1 text-sm font-medium text-black/75
              outline-none placeholder:text-black/30
            "
          />
      </div>

      <p className="mt-2 text-xs leading-[1.4] text-black/35">
        Separate multiple keywords with commas.
      </p>
    </div>
  );
}

export default function BusinessSettingsPage() {
  const [activeChannel, setActiveChannel] =
    useState<"linkedin" | "reddit" | "x">("linkedin");

  const [form, setForm] =
    useState<BusinessProfileForm>(
      INITIAL_FORM,
    );

  const [savedForm, setSavedForm] =
    useState<BusinessProfileForm>(
      INITIAL_FORM,
    );

  const [linkedinFilters, setLinkedinFilters] =
    useState<LinkedInClassicFiltersForm>(INITIAL_LINKEDIN_FILTERS);
  const [savedLinkedinFilters, setSavedLinkedinFilters] =
    useState<LinkedInClassicFiltersForm>(INITIAL_LINKEDIN_FILTERS);

  const [saving, setSaving] =
    useState(false);

  const [user, setUser] =
    useState<User | null>(null);

  const [
    workspaceContext,
    setWorkspaceContext,
  ] =
    useState<WorkspaceContext | null>(
      null,
    );

  const [loading, setLoading] =
    useState(true);

  const [error, setError] =
    useState("");

  const [saveMessage, setSaveMessage] =
    useState("");

  const [hrAuditBusy, setHrAuditBusy] = useState(false);
  const [hrAuditNotice, setHrAuditNotice] = useState("");

  const [websiteUrl, setWebsiteUrl] =
    useState("");

  const [analyzing, setAnalyzing] =
    useState(false);

  const [analysisMessage, setAnalysisMessage] =
    useState("");


  useEffect(() => {
    let cancelled = false;

    const unsubscribe =
      onAuthStateChanged(
        auth,
        (currentUser) => {
          setUser(currentUser);

          if (!currentUser) {
            setWorkspaceContext(null);
            setLoading(false);
            setError(
              "You must be signed in.",
            );
            return;
          }

          setLoading(true);
          setError("");

          void resolveWorkspaceContext(
            currentUser,
          )
            .then(
              async (context) => {
                if (cancelled) return;

                if (!context) {
                  setWorkspaceContext(
                    null,
                  );
                  setError(
                    "Could not resolve your workspace.",
                  );
                  return;
                }

                setWorkspaceContext(
                  context,
                );

                const workspaceSnapshot =
                  await getDoc(
                    doc(
                      db,
                      "Organisation",
                      context.organisationId,
                      "WorkSpace",
                      context.workspaceId,
                    ),
                  );

                if (
                  cancelled ||
                  !workspaceSnapshot.exists()
                ) {
                  return;
                }

                const workspace =
                  workspaceSnapshot.data() as DocumentData;

                const profile =
                  workspace.businessProfile &&
                  typeof workspace.businessProfile ===
                    "object"
                    ? workspace.businessProfile
                    : {};

                const loadedForm: BusinessProfileForm =
                  {
                    offering: String(
                      profile.offering ?? "",
                    ).trim(),
                    description: String(
                      profile.description ?? "",
                    ).trim(),
                    targetCustomers:
                      normalizeStringArray(
                        profile.targetCustomers,
                      ),
                    customerProblems:
                      normalizeStringArray(
                        profile.customerProblems,
                      ),
                    buyingSignals:
                      normalizeStringArray(
                        profile.buyingSignals,
                      ),
                    targetDetails:
                      normalizeStringArray(
                        profile.targetDetails,
                      ),
                    targetCountries:
                      normalizeStringArray(
                        profile.countries ??
                          profile.targetCountries,
                      ),
                    targetLocations:
                      normalizeStringArray(
                        profile.targetLocations,
                      ),
                    excludedIndustries:
                      normalizeStringArray(
                        profile.excludedIndustries,
                      ),
                    companySizeMin: sizeToString(
                      profile.companySizeMin,
                    ),
                    companySizeMax: sizeToString(
                      profile.companySizeMax,
                    ),
                  };

                setWebsiteUrl(
                  String(
                    profile.websiteUrl ?? "",
                  ).trim(),
                );

                setForm(loadedForm);
                setSavedForm(
                  loadedForm,
                );

                // Keep native LinkedIn filters independent from businessProfile:
                // the discovery backend already reads this exact workspace map.
                const loadedLinkedinFilters = loadLinkedInClassicFilters(
                  workspace.linkedinDiscoveryFilters,
                );
                setLinkedinFilters(loadedLinkedinFilters);
                setSavedLinkedinFilters(loadedLinkedinFilters);
              },
            )
            .catch((loadError) => {
              console.error(
                "Failed to load business profile:",
                loadError,
              );

              if (!cancelled) {
                setError(
                  "Could not load your business profile.",
                );
              }
            })
            .finally(() => {
              if (!cancelled) {
                setLoading(false);
              }
            });
        },
      );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const hasChanges = useMemo(
    () =>
      JSON.stringify(form) !== JSON.stringify(savedForm) ||
      JSON.stringify(linkedinFilters) !== JSON.stringify(savedLinkedinFilters),
    [form, savedForm, linkedinFilters, savedLinkedinFilters],
  );

  function updateField<
    K extends keyof BusinessProfileForm,
  >(
    key: K,
    value: BusinessProfileForm[K],
  ) {
    setForm((current) => ({
      ...current,
      [key]: value,
    }));
  }

  function updateLinkedinFilter<K extends keyof LinkedInClassicFiltersForm>(
    key: K,
    value: LinkedInClassicFiltersForm[K],
  ) {
    setLinkedinFilters((current) => ({ ...current, [key]: value }));
    if (key === "requireNoInternalHr") setHrAuditNotice("");
  }

  // Existing leads can be checked only on demand; future discovery uses the
  // saved workspace preference automatically and never affects other customers.
  async function runExistingLeadHrAudit() {
    if (!user || !workspaceContext || hrAuditBusy || saving || hasChanges ||
        !savedLinkedinFilters.requireNoInternalHr) return;
    if (!window.confirm(
      "Check existing unsent LinkedIn prospects for internal HR / People / Talent / Recruiting staff?\n\nThis can exclude companies with matching current HR staff. Unverifiable companies will be held. It never sends messages."
    )) return;
    setHrAuditBusy(true);
    setHrAuditNotice("");
    setError("");
    try {
      const fn = httpsCallable<
        { organisationId: string; workspaceId: string; confirm: boolean },
        { examined: number; excluded: number; noPublicHrFound: number; unknown: number;
          skipped: number; remainingNotExamined: number }
      >(getFunctions(auth.app, "europe-west3"), "auditLinkedInInternalHr", { timeout: 540000 });
      const { data } = await fn({
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        confirm: true,
      });
      setHrAuditNotice(
        `Checked ${data.examined} unsent prospects. ${data.excluded} excluded (HR found), ` +
        `${data.noPublicHrFound} with no public HR match, ${data.unknown} held for missing evidence.` +
        (data.remainingNotExamined ? ` ${data.remainingNotExamined} still pending.` : "")
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Company HR check failed.");
    } finally {
      setHrAuditBusy(false);
    }
  }

  async function handleAnalyzeWebsite() {
    if (analyzing) {
      return;
    }

    if (!user) {
      setError(
        "You must be signed in.",
      );
      return;
    }

    if (!workspaceContext) {
      setError(
        "Could not resolve your workspace.",
      );
      return;
    }

    const trimmedWebsiteUrl =
      websiteUrl.trim();

    if (!trimmedWebsiteUrl) {
      setError(
        "Enter a website to analyze.",
      );
      return;
    }

    setAnalyzing(true);
    setError("");
    setSaveMessage("");
    setAnalysisMessage("");

    try {
      const idToken =
        await user.getIdToken();

      const response = await fetch(
        getKnowledgeAnalyzerUrl(),
        {
          method: "POST",
          headers: {
            Authorization:
              `Bearer ${idToken}`,
            "Content-Type":
              "application/json",
          },
          body: JSON.stringify({
            websiteUrl:
              trimmedWebsiteUrl,
            organisationId:
              workspaceContext.organisationId,
            workspaceId:
              workspaceContext.workspaceId,
          }),
        },
      );

      const result =
        (await response.json().catch(() => ({}))) as {
          offering?: unknown;
          description?: unknown;
          targetCustomers?: unknown;
          customerProblems?: unknown;
          buyingSignals?: unknown;
          countries?: unknown;
          targetDetails?: unknown;
          error?: unknown;
          message?: unknown;
        };

      if (!response.ok) {
        const message =
          String(
            result.message ??
              result.error ??
              "Could not analyze this website.",
          ).trim();

        throw new Error(message);
      }

      const analyzedForm: BusinessProfileForm = {
        offering:
          String(
            result.offering ?? "",
          ).trim(),
        description:
          String(
            result.description ?? "",
          ).trim(),
        targetCustomers:
          normalizeStringArray(
            result.targetCustomers,
          ),
        customerProblems:
          normalizeStringArray(
            result.customerProblems,
          ),
        buyingSignals:
          normalizeStringArray(
            result.buyingSignals,
          ),
        targetCountries:
          normalizeStringArray(
            result.countries,
          ),
        targetDetails:
          normalizeStringArray(
            result.targetDetails,
          ),
        // The website analysis can't know these, so keep what was set.
        targetLocations: form.targetLocations,
        excludedIndustries: form.excludedIndustries,
        companySizeMin: form.companySizeMin,
        companySizeMax: form.companySizeMax,
      };

      // Re-save the manual targeting so the analysis can never drop it.
      await setDoc(
        doc(
          db,
          "Organisation",
          workspaceContext.organisationId,
          "WorkSpace",
          workspaceContext.workspaceId,
        ),
        {
          businessProfile: {
            targetLocations: form.targetLocations,
            excludedIndustries: form.excludedIndustries,
            companySizeMin: sizeToNumber(form.companySizeMin),
            companySizeMax: sizeToNumber(form.companySizeMax),
          },
        },
        { merge: true },
      );

      setForm(analyzedForm);

      // The Firebase function saves the analyzed profile already,
      // so the freshly analyzed values are also our saved state.
      setSavedForm(analyzedForm);
      setAnalysisMessage(
        "Website analyzed and Knowledge updated.",
      );

      window.setTimeout(() => {
        setAnalysisMessage("");
      }, 3000);
    } catch (analysisError) {
      console.error(
        "Failed to analyze website:",
        analysisError,
      );

      setError(
        analysisError instanceof Error
          ? analysisError.message
          : "Could not analyze this website. Please try again.",
      );
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleSave(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (!hasChanges || saving) {
      return;
    }

    if (!user) {
      setError(
        "You must be signed in.",
      );
      return;
    }

    if (!workspaceContext) {
      setError(
        "Could not resolve your workspace.",
      );
      return;
    }

    setSaving(true);
    setError("");
    setSaveMessage("");

    try {
      const nextForm: BusinessProfileForm =
        {
          offering:
            form.offering.trim(),
          description:
            form.description.trim(),
          targetCustomers:
            normalizeStringArray(
              form.targetCustomers,
            ),
          customerProblems:
            normalizeStringArray(
              form.customerProblems,
            ),
          buyingSignals:
            normalizeStringArray(
              form.buyingSignals,
            ),
          targetDetails:
            normalizeStringArray(
              form.targetDetails,
            ),
          targetCountries:
            normalizeStringArray(
              form.targetCountries,
            ),
          targetLocations:
            normalizeStringArray(
              form.targetLocations,
            ),
          excludedIndustries:
            normalizeStringArray(
              form.excludedIndustries,
            ),
          companySizeMin:
            sizeToString(form.companySizeMin),
          companySizeMax:
            sizeToString(form.companySizeMax),
        };

      // Unipile Classic accepts text title/company keywords, but industry
      // and current-company filters require numeric LinkedIn parameter IDs.
      const nextLinkedinFilters: LinkedInClassicFiltersForm = {
        searchKeywords: normalizeStringArray(linkedinFilters.searchKeywords),
        jobTitleKeywords: linkedinFilters.jobTitleKeywords.trim(),
        companyNameKeywords: linkedinFilters.companyNameKeywords.trim(),
        industryIds: normalizeStringArray(linkedinFilters.industryIds),
        currentCompanyIds: normalizeStringArray(linkedinFilters.currentCompanyIds),
        profileLanguages: normalizeStringArray(linkedinFilters.profileLanguages).map((x) => x.toLowerCase()),
        requireNoInternalHr: linkedinFilters.requireNoInternalHr === true,
      };
      if (nextLinkedinFilters.searchKeywords.length > 6) {
        throw new Error("LinkedIn supports up to six search phrases in this Bantico workflow.");
      }
      if (nextLinkedinFilters.industryIds.length > 15 ||
          nextLinkedinFilters.currentCompanyIds.length > 15 ||
          nextLinkedinFilters.profileLanguages.length > 5) {
        throw new Error("LinkedIn native filters allow up to 15 industry/company IDs and 5 profile languages here.");
      }
      if (nextLinkedinFilters.jobTitleKeywords.length > 150 ||
          nextLinkedinFilters.companyNameKeywords.length > 150) {
        throw new Error("LinkedIn title and company keyword filters must be 150 characters or fewer.");
      }
      if ([...nextLinkedinFilters.industryIds, ...nextLinkedinFilters.currentCompanyIds]
          .some((id) => !/^\d+$/.test(id))) {
        throw new Error("LinkedIn industry and company IDs must contain numbers only. Leave these fields empty if you don't have the IDs.");
      }
      if (nextLinkedinFilters.profileLanguages.some((code) => !/^[a-z]{2}$/.test(code))) {
        throw new Error("LinkedIn profile languages must be two-letter codes, such as en or de.");
      }

      const workspaceRef = doc(
        db,
        "Organisation",
        workspaceContext.organisationId,
        "WorkSpace",
        workspaceContext.workspaceId,
      );

      await setDoc(
        workspaceRef,
        {
          businessProfile: {
            ...nextForm,
            companySizeMin:
              sizeToNumber(nextForm.companySizeMin),
            companySizeMax:
              sizeToNumber(nextForm.companySizeMax),
            countries:
              nextForm.targetCountries,
            updatedAt:
              serverTimestamp(),
            updatedBy: user.uid,
          },
          // A merge preserves backend-only settings such as batchSize.
          // No LinkedIn searches are triggered when saving Knowledge.
          linkedinDiscoveryFilters: nextLinkedinFilters,
        },
        {
          merge: true,
        },
      );

      setForm(nextForm);
      setSavedForm(nextForm);
      setLinkedinFilters(nextLinkedinFilters);
      setSavedLinkedinFilters(nextLinkedinFilters);
      setSaveMessage("Saved");

      window.setTimeout(() => {
        setSaveMessage("");
      }, 1800);
    } catch (saveError) {
      console.error(
        "Failed to save business profile:",
        saveError,
      );

      setError(
        saveError instanceof Error
          ? saveError.message
          : "Could not save your business profile. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen w-full bg-[#fff] text-[#18181b]">
      <div className="w-full pt-20">
        <div className="flex w-full flex-col items-center justify-center gap-1 px-5">
          <h1 className="text-2xl font-medium tracking-tight text-[#18181b]">
            Business
          </h1>

          <p className="max-w-sm text-center text-sm text-black/45">
            Tell Bantico what you sell and who
            you want to reach
          </p>
        </div>

        <div className="mx-auto w-full max-w-[520px] px-5 pb-32 pt-12">
          <main className="flex w-full flex-col">
            {loading ? (
              <div className="text-center text-sm text-black/40">
                Loading business profile…
              </div>
            ) : (
              <form
                onSubmit={handleSave}
                className="flex w-full flex-col gap-6"
              >
              <FieldCard
                  title="Analyze website"
                  description="Enter a website and Bantico will fill your Knowledge automatically."
                  footer="You can still edit every field manually after the analysis."
                  footerAction={
                    <button
                      type="button"
                      onClick={handleAnalyzeWebsite}
                      disabled={
                        analyzing ||
                        !workspaceContext ||
                        !websiteUrl.trim()
                      }
                      className="inline-flex h-8 items-center justify-center rounded-full bg-black px-3 text-sm font-medium text-white shadow-[0_1px_1px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.05)] transition hover:bg-black/80 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-black/[0.08] disabled:text-black/30 disabled:shadow-none"
                    >
                      {analyzing
                        ? "Analyzing…"
                        : "Analyze"}
                    </button>
                  }
                >
                  <label className="flex flex-col gap-2 text-sm font-medium text-black/75">
                    Website

                    <input
                      type="url"
                      inputMode="url"
                      autoComplete="url"
                      value={websiteUrl}
                      disabled={analyzing}
                      placeholder="https://example.com"
                      onChange={(event) => {
                        setWebsiteUrl(
                          event.target.value,
                        );
                        setAnalysisMessage("");
                      }}
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter"
                        ) {
                          event.preventDefault();
                          void handleAnalyzeWebsite();
                        }
                      }}
                      className="h-10 w-full rounded-lg bg-[#f5f5f5] px-4 text-sm font-medium text-black/80 outline-2 outline-transparent transition placeholder:text-black/30 hover:bg-[#f1f1f1] focus:outline-[#7A74FF]/45 focus:ring-2 focus:ring-[#7A74FF]/10 disabled:cursor-wait disabled:opacity-60"
                    />
                  </label>

                  {analysisMessage ? (
                    <p className="mt-3 text-xs font-medium text-black/45">
                      {analysisMessage}
                    </p>
                  ) : null}
                </FieldCard>

              <FieldCard
                title="What you sell"
                description="Describe the product or service you want Bantico to help you sell."
                footer="Bantico uses this to understand what your business offers."
              >
                <TextArea
                  label="Product or service"
                  value={form.offering}
                  placeholder="Example: Bantico helps founders find and reach potential customers on Reddit."
                  onChange={(value) =>
                    updateField(
                      "offering",
                      value,
                    )
                  }
                />
              </FieldCard>

              <FieldCard
                title="About your business"
                description="Give Bantico enough context to understand your product, service or company."
                footer="Keep this focused on what makes your offer useful."
              >
                <TextArea
                  label="Description"
                  value={form.description}
                  placeholder="Explain what your product does, how it works, and what makes it useful."
                  onChange={(value) =>
                    updateField(
                      "description",
                      value,
                    )
                  }
                />
              </FieldCard>

              <FieldCard
                title="Countries"
                description="Optionally restrict lead discovery to specific countries."
                footer="Leave this empty to search globally. When countries are set, Bantico only keeps leads it can reasonably verify in those countries."
                footerAction={
                  <ClearAllKeywordsButton
                    disabled={form.targetCountries.length === 0}
                    onClick={() =>
                      updateField(
                        "targetCountries",
                        [],
                      )
                    }
                  />
                }
              >
                <TargetingTagsInput
                  value={form.targetCountries}
                  placeholder="Example: United States"
                  onChange={(value) =>
                    updateField(
                      "targetCountries",
                      value,
                    )
                  }
                />
              </FieldCard>

              <FieldCard
                title="Cities & regions"
                description="Narrow discovery to specific cities, states or regions inside your countries."
                footer="Leave empty to use the whole country. Regions like Northeast, New England or Tri-State are expanded to their states."
                footerAction={
                  <ClearAllKeywordsButton
                    disabled={form.targetLocations.length === 0}
                    onClick={() =>
                      updateField(
                        "targetLocations",
                        [],
                      )
                    }
                  />
                }
              >
                <TargetingTagsInput
                  value={form.targetLocations}
                  placeholder="Example: New York City, Westchester, New Jersey"
                  onChange={(value) =>
                    updateField(
                      "targetLocations",
                      value,
                    )
                  }
                />
              </FieldCard>

              <div className="flex flex-col gap-3" aria-label="Channel targeting">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[15px] font-medium text-black/85">Channel filters</h2>
                </div>
                <div
                  role="tablist"
                  aria-label="Channel filters"
                  className="grid grid-cols-3 gap-1 rounded-xl bg-[#f5f5f5] p-1"
                >
                  {([
                    { id: "linkedin", label: "LinkedIn" },
                    { id: "reddit", label: "Reddit" },
                    { id: "x", label: "X" },
                  ] as const).map((channel) => (
                    <button
                      key={channel.id}
                      type="button"
                      role="tab"
                      id={`channel-tab-${channel.id}`}
                      aria-controls="channel-filter-panel"
                      aria-selected={activeChannel === channel.id}
                      onClick={() => setActiveChannel(channel.id)}
                      className={`rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                        activeChannel === channel.id
                          ? "bg-white text-black shadow-[0_1px_3px_rgba(0,0,0,0.09)]"
                          : "text-black/45 hover:text-black/80"
                      }`}
                    >
                      {channel.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                role="tabpanel"
                id="channel-filter-panel"
                aria-labelledby={`channel-tab-${activeChannel}`}
                className="flex flex-col gap-6"
              >
                {activeChannel === "linkedin" ? (
                  <>
                    <p className="text-xs leading-relaxed text-black/45">
                      Native Unipile Classic LinkedIn search filters. The countries and regions
                      above are used for LinkedIn location targeting too. These settings only
                      affect future searches, not leads already found.
                    </p>
                    <FieldCard
                title="LinkedIn search filters"
                description="Use LinkedIn's native People Search filters through Unipile. Target job titles before leads are discovered, without AI qualification."
                footer="These filters apply to new LinkedIn searches only. Leave a field empty to keep the current search broad; changing filters restarts the search for that new filter set."
              >
                <div className="flex flex-col gap-5">
                  <label className="flex flex-col gap-2 text-sm font-medium text-black/75">
                    Job title keywords
                    <textarea
                      rows={3}
                      maxLength={150}
                      value={linkedinFilters.jobTitleKeywords}
                      placeholder={'director OR manager OR owner OR CEO OR "vice president"'}
                      onChange={(event) =>
                        updateLinkedinFilter("jobTitleKeywords", event.target.value)
                      }
                      className="w-full resize-y rounded-lg bg-[#f5f5f5] px-4 py-3 text-sm font-medium leading-[1.5] text-black/80 outline-2 outline-transparent transition placeholder:text-black/30 hover:bg-[#f1f1f1] focus:outline-[#7A74FF]/45 focus:ring-2 focus:ring-[#7A74FF]/10"
                    />
                    <span className="text-xs font-normal leading-[1.5] text-black/40">
                      Sent to Unipile as LinkedIn Classic advanced_keywords.title.
                      Use uppercase OR for alternative titles; don't enter a comma-separated list here.
                      This helps avoid non-decision-maker roles such as companions and food servers.
                    </span>
                  </label>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-black/40">
                      {linkedinFilters.jobTitleKeywords.length}/150 characters
                    </span>
                    <button
                      type="button"
                      onClick={() => updateLinkedinFilter("jobTitleKeywords", DECISION_MAKER_TITLE_QUERY)}
                      className="rounded-full border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-black/75 transition hover:bg-black/[0.04]"
                    >
                      Use decision-maker roles
                    </button>
                  </div>
                  <div className="h-px bg-black/[0.06]" />
                  <div className="flex flex-col gap-2">
                    <label className="text-sm font-medium text-black/75">
                      LinkedIn people search keywords
                    </label>
                    <TargetingTagsInput
                      value={linkedinFilters.searchKeywords}
                      placeholder="Example: assisted living, senior living, memory care"
                      onChange={(value) => updateLinkedinFilter("searchKeywords", value)}
                    />
                    <p className="text-xs leading-[1.5] text-black/40">
                      Optional. Up to six separate searches. If empty, LinkedIn discovery can fall back to
                      the shared Bantico customer keywords in the Reddit/X tabs. Set phrases
                      here to control the native LinkedIn searches directly.
                    </p>
                  </div>
                  <label className="flex flex-col gap-2 text-sm font-medium text-black/75">
                    Company name keywords
                    <input
                      type="text"
                      maxLength={150}
                      value={linkedinFilters.companyNameKeywords}
                      placeholder="Optional, e.g. senior living"
                      onChange={(event) => updateLinkedinFilter("companyNameKeywords", event.target.value)}
                      className="h-10 w-full rounded-lg bg-[#f5f5f5] px-4 text-sm font-medium text-black/80 outline-2 outline-transparent transition placeholder:text-black/30 hover:bg-[#f1f1f1] focus:outline-[#7A74FF]/45 focus:ring-2 focus:ring-[#7A74FF]/10"
                    />
                    <span className="text-xs font-normal text-black/40">
                      LinkedIn Classic advanced_keywords.company. This is an additional condition,
                      so leave it empty unless necessary.
                    </span>
                  </label>
                  <details className="rounded-xl border border-black/[0.07] bg-white p-3">
                    <summary className="cursor-pointer text-sm font-medium text-black/70">
                      Advanced native filters (optional)
                    </summary>
                    <div className="mt-4 flex flex-col gap-4">
                      <div className="flex flex-col gap-2">
                        <label className="text-sm font-medium text-black/75">Industry IDs</label>
                        <TargetingTagsInput
                          value={linkedinFilters.industryIds}
                          placeholder="LinkedIn industry IDs, e.g. 14"
                          onChange={(value) => updateLinkedinFilter("industryIds", value)}
                        />
                      </div>
                      <div className="flex flex-col gap-2">
                        <label className="text-sm font-medium text-black/75">Current company IDs</label>
                        <TargetingTagsInput
                          value={linkedinFilters.currentCompanyIds}
                          placeholder="Numeric LinkedIn company IDs"
                          onChange={(value) => updateLinkedinFilter("currentCompanyIds", value)}
                        />
                      </div>
                      <div className="flex flex-col gap-2">
                        <label className="text-sm font-medium text-black/75">Profile languages</label>
                        <TargetingTagsInput
                          value={linkedinFilters.profileLanguages}
                          placeholder="en, de"
                          onChange={(value) => updateLinkedinFilter("profileLanguages", value)}
                        />
                      </div>
                      <p className="text-xs leading-[1.5] text-black/40">
                        Industry and company filters need numeric LinkedIn IDs from Unipile's
                        Classic Search Parameters endpoint, not company names or industries in plain text.
                        Countries and cities above are already resolved to location IDs by Bantico.
                      </p>
                    </div>
                  </details>
                  <div className="rounded-xl border border-black/[0.07] bg-[#fafafa] px-4 py-3">
                    <label className="flex cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        checked={linkedinFilters.requireNoInternalHr}
                        onChange={(event) => updateLinkedinFilter("requireNoInternalHr", event.target.checked)}
                        className="mt-1 h-4 w-4 accent-black"
                      />
                      <span className="flex-1">
                        <span className="block text-sm font-medium text-black/80">
                          Exclude companies with internal HR staff
                        </span>
                        <span className="mt-1 block text-xs leading-[1.5] text-black/45">
                          Optional. Off by default. For this customer only, Bantico checks current HR, People,
                          Talent and Recruiting employees via Unipile before saving new LinkedIn leads.
                          An inconclusive search is held, not treated as proof that a company has no HR team.
                        </span>
                      </span>
                    </label>
                    {linkedinFilters.requireNoInternalHr ? (
                      <div className="mt-3 border-t border-black/[0.06] pt-3">
                        <div className="flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            disabled={hrAuditBusy || saving || hasChanges || !savedLinkedinFilters.requireNoInternalHr || !workspaceContext}
                            onClick={() => void runExistingLeadHrAudit()}
                            className="rounded-full bg-black px-3 py-2 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-35"
                          >
                            {hrAuditBusy ? "Checking companies…" : "Check existing unsent leads"}
                          </button>
                          {hasChanges || !savedLinkedinFilters.requireNoInternalHr ? (
                            <span className="text-xs text-black/45">Save your changes first.</span>
                          ) : null}
                        </div>
                        {hrAuditNotice ? <p className="mt-2 text-xs leading-relaxed text-black/55">{hrAuditNotice}</p> : null}
                      </div>
                    ) : null}
                  </div>
                </div>
              </FieldCard>

                  </>
                ) : (
                  <>
                    <p className="text-xs leading-relaxed text-black/45">
                      Bantico targeting for {activeChannel === "reddit" ? "Reddit" : "X"}.
                      Reddit and X currently share these saved Knowledge fields; changing them
                      in either tab changes the same Bantico targeting settings. No Unipile
                      filters are used for these channels.
                    </p>
                    <FieldCard
                title="Ideal customers"
                description="Add keywords that describe the people or companies you want Bantico to find."
                footer="These keywords help Bantico understand who is most likely to buy."
                footerAction={
                  <ClearAllKeywordsButton
                    disabled={form.targetCustomers.length === 0}
                    onClick={() =>
                      updateField(
                        "targetCustomers",
                        [],
                      )
                    }
                  />
                }
              >
                <div className="flex flex-col gap-2">
                  <label className="text-sm font-medium text-black/75">
                    Who are your customers?
                  </label>

                  <TargetingTagsInput
                    value={form.targetCustomers}
                    onChange={(value) =>
                      updateField(
                        "targetCustomers",
                        value,
                      )
                    }
                  />
                </div>
              </FieldCard>

                    <FieldCard
                title="Customer problems"
                description="Add the problems your ideal customers are already trying to solve."
                footer="Bantico uses these problems to identify relevant Reddit conversations."
                footerAction={
                  <ClearAllKeywordsButton
                    disabled={form.customerProblems.length === 0}
                    onClick={() =>
                      updateField(
                        "customerProblems",
                        [],
                      )
                    }
                  />
                }
              >
                <div className="flex flex-col gap-2">
                  <label className="text-sm font-medium text-black/75">
                    Problems they have
                  </label>

                  <TargetingTagsInput
                    value={form.customerProblems}
                    onChange={(value) =>
                      updateField(
                        "customerProblems",
                        value,
                      )
                    }
                  />
                </div>
              </FieldCard>

                    <FieldCard
                title="Buying signals"
                description="Add phrases or signals that suggest someone may need what you sell."
                footer="Bantico uses these signals when searching and scoring Reddit conversations."
                footerAction={
                  <ClearAllKeywordsButton
                    disabled={form.buyingSignals.length === 0}
                    onClick={() =>
                      updateField(
                        "buyingSignals",
                        [],
                      )
                    }
                  />
                }
              >
                <div className="flex flex-col gap-2">
                  <label className="text-sm font-medium text-black/75">
                    What should Bantico look for?
                  </label>

                  <TargetingTagsInput
                    value={form.buyingSignals}
                    onChange={(value) =>
                      updateField(
                        "buyingSignals",
                        value,
                      )
                    }
                  />
                </div>
              </FieldCard>

                    <FieldCard
                title="Company size"
                description="Only keep leads whose company has this many employees."
                footer="Leave empty for any size. Companies with unknown size are kept."
              >
                <div className="flex items-center gap-3">
                  <label className="flex flex-1 flex-col gap-2 text-sm font-medium text-black/75">
                    Min employees
                    <input
                      type="number"
                      min={1}
                      inputMode="numeric"
                      value={form.companySizeMin}
                      placeholder="5"
                      onChange={(event) =>
                        updateField(
                          "companySizeMin",
                          event.target.value,
                        )
                      }
                      className="h-10 w-full rounded-lg bg-[#f5f5f5] px-4 text-sm font-medium text-black/80 outline-2 outline-transparent transition placeholder:text-black/30 hover:bg-[#f1f1f1] focus:outline-[#7A74FF]/45 focus:ring-2 focus:ring-[#7A74FF]/10"
                    />
                  </label>

                  <label className="flex flex-1 flex-col gap-2 text-sm font-medium text-black/75">
                    Max employees
                    <input
                      type="number"
                      min={1}
                      inputMode="numeric"
                      value={form.companySizeMax}
                      placeholder="75"
                      onChange={(event) =>
                        updateField(
                          "companySizeMax",
                          event.target.value,
                        )
                      }
                      className="h-10 w-full rounded-lg bg-[#f5f5f5] px-4 text-sm font-medium text-black/80 outline-2 outline-transparent transition placeholder:text-black/30 hover:bg-[#f1f1f1] focus:outline-[#7A74FF]/45 focus:ring-2 focus:ring-[#7A74FF]/10"
                    />
                  </label>
                </div>
              </FieldCard>

                    <FieldCard
                title="Exclude industries"
                description="Industries and company types Bantico should never contact."
                footer="Checked against the lead's company, industry and headline. Common groups like Healthcare, Staffing or Construction include related terms."
                footerAction={
                  <ClearAllKeywordsButton
                    disabled={form.excludedIndustries.length === 0}
                    onClick={() =>
                      updateField(
                        "excludedIndustries",
                        [],
                      )
                    }
                  />
                }
              >
                <TargetingTagsInput
                  value={form.excludedIndustries}
                  placeholder="Example: Government, Healthcare, Staffing"
                  onChange={(value) =>
                    updateField(
                      "excludedIndustries",
                      value,
                    )
                  }
                />
              </FieldCard>

                    <FieldCard
                title="Targeting"
                description="Add keywords that describe the customers, industries, markets, or traits Bantico should focus on."
                footer="These keywords become reusable targeting context for every new flow."
                footerAction={
                  <ClearAllKeywordsButton
                    disabled={form.targetDetails.length === 0}
                    onClick={() =>
                      updateField(
                        "targetDetails",
                        [],
                      )
                    }
                  />
                }
              >
                <TargetingTagsInput
                  value={form.targetDetails}
                  onChange={(value) =>
                    updateField(
                      "targetDetails",
                      value,
                    )
                  }
                />
              </FieldCard>

                  </>
                )}
              </div>

              {error ? (
                <p className="text-sm font-medium text-[#b42318]">
                  {error}
                </p>
              ) : null}

              <div className="flex items-center justify-end gap-3">
                {saveMessage ? (
                  <span className="text-xs font-medium text-black/40">
                    {saveMessage}
                  </span>
                ) : null}

                <button
                  type="submit"
                  disabled={
                    !workspaceContext ||
                    !hasChanges ||
                    saving
                  }
                  className="inline-flex h-8 items-center justify-center rounded-full bg-black px-3 text-sm font-medium text-white shadow-[0_1px_1px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.05)] transition hover:bg-black/80 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-black/[0.08] disabled:text-black/30 disabled:shadow-none"
                >
                  {saving
                    ? "Saving…"
                    : "Save"}
                </button>
              </div>
            </form>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}