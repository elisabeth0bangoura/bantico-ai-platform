"use client";

import React, { useEffect, useMemo, useState } from "react";

import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  collectionGroup,
  deleteField,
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

import { getFunctions, httpsCallable } from "firebase/functions";

import { auth, db } from "@/lib/firebaseClient";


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
// A LinkedIn industry exactly as Unipile returns it (numeric ID + real name).
type UnipileIndustry = { id: string; name: string; legacy?: boolean };

type LinkedInClassicFiltersForm = {
  searchKeywords: string[];
  /** Job titles; saved as jobTitleList and as the OR query LinkedIn needs. */
  jobTitles: string[];
  companyNameKeywords: string;
  /** Company industries picked from Unipile (never typed IDs). */
  industries: UnipileIndustry[];
  currentCompanyIds: string[];
  profileLanguages: string[];
  /** Optional company-level HR exclusion, scoped to this customer workspace. */
  requireNoInternalHr: boolean;
};

const INITIAL_LINKEDIN_FILTERS: LinkedInClassicFiltersForm = {
  searchKeywords: [],
  jobTitles: [],
  companyNameKeywords: "",
  industries: [],
  currentCompanyIds: [],
  profileLanguages: [],
  requireNoInternalHr: false,
};

const DECISION_MAKER_TITLES = [
  "Owner", "Founder", "CEO", "President", "Managing Director", "General Manager", "Director", "Vice President",
];
const TITLE_QUERY_MAX = 150;

/** "Owner", "Managing Director" -> Owner OR "Managing Director" (max 150 chars). */
function titlesToQuery(titles: string[]) {
  let query = "";
  let used = 0;
  for (const title of titles) {
    const clean = title.replace(/"/g, "").trim();
    if (!clean) continue;
    const part = /\s/.test(clean) ? `"${clean}"` : clean;
    const next = query ? `${query} OR ${part}` : part;
    if (next.length > TITLE_QUERY_MAX) break;
    query = next;
    used += 1;
  }
  return { query, used };
}

/** Older saved OR query -> separate titles. */
function queryToTitles(query: string) {
  return normalizeStringArray(
    query.split(/\s+OR\s+|,/i).map((part) => part.replace(/[()"]/g, "").trim()),
  );
}

function loadLinkedInClassicFilters(raw: unknown): LinkedInClassicFiltersForm {
  const value = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const titleList = normalizeStringArray(value.jobTitleList);
  const ids = normalizeStringArray(value.targetIndustryIds).length
    ? normalizeStringArray(value.targetIndustryIds)
    : normalizeStringArray(value.industryIds);
  const names = normalizeStringArray(value.targetIndustryNames);
  // IDs saved without their names (typed by hand earlier) can't be shown
  // safely; they are flagged so they get reselected from Unipile.
  const industries: UnipileIndustry[] = ids.map((id, index) =>
    names.length === ids.length && names[index]
      ? { id, name: names[index] }
      : { id, name: `Unknown industry (ID ${id})`, legacy: true });
  return {
    searchKeywords: normalizeStringArray(value.searchKeywords).slice(0, 6),
    jobTitles: titleList.length ? titleList : queryToTitles(String(value.jobTitleKeywords ?? "")),
    companyNameKeywords: String(value.companyNameKeywords ?? "").trim(),
    industries,
    currentCompanyIds: normalizeStringArray(value.currentCompanyIds),
    profileLanguages: normalizeStringArray(value.profileLanguages),
    requireNoInternalHr: value.requireNoInternalHr === true,
  };
}

async function fetchUnipileIndustries(
  context: WorkspaceContext,
  keywords: string,
): Promise<UnipileIndustry[]> {
  const fn = httpsCallable<
    { organisationId: string; workspaceId: string; operation: string; keywords: string },
    { industries?: UnipileIndustry[] }
  >(getFunctions(db.app, "europe-west3"), "discoverLinkedInLeads");
  const result = await fn({
    organisationId: context.organisationId,
    workspaceId: context.workspaceId,
    operation: "list_unipile_company_industries",
    keywords,
  });
  if (!Array.isArray(result.data?.industries)) {
    throw new Error("LinkedIn did not return industries.");
  }
  return result.data.industries.filter(
    (item) => item && /^\d+$/.test(String(item.id)) && Boolean(item.name),
  );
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
    <section className="w-full overflow-hidden rounded-[8px] border border-[#ececee] bg-white">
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
        className="w-full resize-none rounded-[6px] border border-[#dfdfdf] bg-white px-4 py-3 text-sm font-medium leading-[1.5] text-black/80 outline-2 outline-transparent transition placeholder:text-black/30 focus:border-[#b5a5f2] focus:outline-none focus:ring-2 focus:ring-[#b5a5f2]/30"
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
          rounded-[6px] border border-[#dfdfdf] bg-white px-3 py-2
          outline-2 outline-transparent transition
          focus-within:border-[#b5a5f2]
          focus-within:ring-2 focus-within:ring-[#b5a5f2]/30
        "
      >
          {value.map((tag) => (
          <span
            key={tag}
            className="
              inline-flex h-7 max-w-full items-center gap-1.5
              rounded-[5px] bg-[#f2f2f2] px-2
              text-[12px] font-medium text-black/70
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

/**
 * LinkedIn industries straight from the connected account's Unipile search
 * parameters. Only real LinkedIn names can be picked, so a typo can't
 * silently turn into a filter that matches nobody.
 */
function UnipileIndustryPicker({
  context,
  value,
  onChange,
  placeholder,
  tone = "include",
}: {
  context: WorkspaceContext | null;
  value: UnipileIndustry[];
  onChange: (value: UnipileIndustry[]) => void;
  placeholder: string;
  tone?: "include" | "exclude";
}) {
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<UnipileIndustry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!context || !open) return;
    let current = true;
    const term = search.trim();
    setLoading(true);
    setError("");
    const timer = window.setTimeout(async () => {
      try {
        const items = await fetchUnipileIndustries(context, term);
        if (!current) return;
        const q = term.toLowerCase();
        const unique = new Map(items.map((item) => [item.id, item]));
        setOptions(
          [...unique.values()]
            .filter((item) => !q || item.name.toLowerCase().includes(q))
            .sort((a, b) => {
              const rank = (n: string) => (n.toLowerCase() === q ? 0 : n.toLowerCase().startsWith(q) ? 1 : 2);
              return rank(a.name) - rank(b.name) || a.name.localeCompare(b.name);
            })
            .slice(0, 60),
        );
      } catch (loadError) {
        if (current) {
          setOptions([]);
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load LinkedIn industries.",
          );
        }
      } finally {
        if (current) setLoading(false);
      }
    }, term ? 250 : 0);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [context, search, open]);

  const selected = new Set(value.map((item) => item.name.toLowerCase()));
  const toggle = (item: UnipileIndustry) => {
    const key = item.name.toLowerCase();
    onChange(
      selected.has(key)
        ? value.filter((entry) => entry.name.toLowerCase() !== key)
        : [...value, { id: item.id, name: item.name }],
    );
  };

  return (
    <div className="flex flex-col gap-2">
      {value.length ? (
        <div className="flex flex-wrap gap-2">
          {value.map((item) => (
            <span
              key={`${item.id}-${item.name}`}
              className={`inline-flex h-7 max-w-full items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium shadow-[0_1px_2px_rgba(0,0,0,0.05),0_0_0_1px_rgba(0,0,0,0.05)] ${
                item.legacy
                  ? "bg-[#fff4e5] text-[#9a5b00]"
                  : tone === "exclude"
                    ? "bg-white text-[#b42318]"
                    : "bg-white text-black/70"
              }`}
            >
              <span className="truncate">{item.name}</span>
              <button
                type="button"
                aria-label={`Remove ${item.name}`}
                onClick={() => onChange(value.filter((entry) => entry !== item))}
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-black/30 transition hover:bg-black/[0.05] hover:text-black/60"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <input
        type="text"
        value={search}
        disabled={!context}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          setSearch(event.target.value);
          setOpen(true);
        }}
        className="h-10 w-full rounded-[6px] border border-[#dfdfdf] bg-white px-4 text-sm font-medium text-black/80 outline-2 outline-transparent transition placeholder:text-black/30 focus:border-[#b5a5f2] focus:outline-none focus:ring-2 focus:ring-[#b5a5f2]/30 disabled:opacity-60"
      />

      {open ? (
        <div className="max-h-56 overflow-y-auto rounded-lg bg-white shadow-[0_1px_3px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)]">
          {error ? (
            <p className="px-3 py-3 text-xs font-medium text-[#b42318]">{error}</p>
          ) : loading && !options.length ? (
            <p className="px-3 py-3 text-xs text-black/40">Loading LinkedIn industries…</p>
          ) : !options.length ? (
            <p className="px-3 py-3 text-xs text-black/40">
              {search.trim()
                ? "No LinkedIn industry has this name. Try part of the name."
                : "Type to search LinkedIn industries."}
            </p>
          ) : (
            options.map((option) => {
              const checked = selected.has(option.name.toLowerCase());
              return (
                <button
                  key={option.id}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  onClick={() => toggle(option)}
                  className={`flex w-full items-center gap-2.5 border-b border-black/[0.04] px-3 py-2 text-left text-[13px] text-black/80 transition last:border-b-0 hover:bg-black/[0.03] ${
                    checked ? "bg-black/[0.04]" : ""
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] text-white ${
                      checked ? "border-[#3ecf8e] bg-[#3ecf8e]" : "border-black/20 bg-white"
                    }`}
                  >
                    {checked ? "✓" : ""}
                  </span>
                  <span className="flex-1">{option.name}</span>
                </button>
              );
            })
          )}
        </div>
      ) : null}

      {open ? (
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setSearch("");
          }}
          className="self-start text-xs font-medium text-black/45 transition hover:text-black/75"
        >
          Done
        </button>
      ) : null}
    </div>
  );
}

export default function BusinessSettingsPage() {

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


  const [websiteUrl, setWebsiteUrl] =
    useState("");
  const [savedWebsiteUrl, setSavedWebsiteUrl] =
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

                const loadedWebsite =
                  String(profile.websiteUrl ?? "").trim() ||
                  String(workspace.companyWebsite ?? "").trim();
                setWebsiteUrl(loadedWebsite);
                setSavedWebsiteUrl(loadedWebsite);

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
      JSON.stringify(linkedinFilters) !== JSON.stringify(savedLinkedinFilters) ||
      websiteUrl.trim() !== savedWebsiteUrl.trim(),
    [form, savedForm, linkedinFilters, savedLinkedinFilters, websiteUrl, savedWebsiteUrl],
  );

  // Combinations that usually return no LinkedIn matches, shown before saving.
  const targetingWarnings = useMemo(() => {
    const warnings: string[] = [];
    const f = linkedinFilters;
    if (f.industries.some((item) => item.legacy)) {
      warnings.push("Some industries were saved as IDs without a name. Remove them and pick them again from the list.");
    }
    if (f.companyNameKeywords.trim() && f.industries.length) {
      warnings.push("Company keyword and industries must BOTH match. Together they often find almost nobody. Use one of them.");
    }
    if (f.searchKeywords.length && f.industries.length && f.jobTitles.length) {
      warnings.push("Search keywords, job titles and industries all have to match at the same time. If searches come back empty, remove the search keywords first.");
    }
    const excluded = new Set(form.excludedIndustries.map((name) => name.toLowerCase()));
    const clash = f.industries.find((item) => excluded.has(item.name.toLowerCase()));
    if (clash) warnings.push(`"${clash.name}" is both targeted and excluded.`);
    const { used } = titlesToQuery(f.jobTitles);
    if (f.jobTitles.length > used) {
      warnings.push(`LinkedIn's title filter fits ${used} of ${f.jobTitles.length} titles in one search. All titles are still searched one by one, so this only makes runs slower.`);
    }
    return warnings;
  }, [linkedinFilters, form.excludedIndustries]);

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
            websiteUrl: trimmedWebsiteUrl,
          },
          // Knowledge is the only source. Keep the old copies in sync so no
          // stale company (e.g. from an earlier analysis) shows up anywhere else.
          companyWebsite: trimmedWebsiteUrl,
          offering: deleteField(),
        },
        { merge: true },
      );
      setSavedWebsiteUrl(trimmedWebsiteUrl);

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
        jobTitles: normalizeStringArray(linkedinFilters.jobTitles).slice(0, 20),
        companyNameKeywords: linkedinFilters.companyNameKeywords.trim(),
        industries: linkedinFilters.industries.filter((item) => !item.legacy),
        currentCompanyIds: normalizeStringArray(linkedinFilters.currentCompanyIds),
        profileLanguages: normalizeStringArray(linkedinFilters.profileLanguages).map((x) => x.toLowerCase()),
        requireNoInternalHr: linkedinFilters.requireNoInternalHr === true,
      };
      if (linkedinFilters.industries.some((item) => item.legacy)) {
        throw new Error("Some industries were saved as IDs without a name. Remove them and pick the industries again from the list.");
      }
      const excludedKeys = new Set(form.excludedIndustries.map((name) => name.toLowerCase()));
      const clash = nextLinkedinFilters.industries.find((item) => excludedKeys.has(item.name.toLowerCase()));
      if (clash) {
        throw new Error(`"${clash.name}" is both a target industry and an excluded industry. Remove it from one of them.`);
      }
      if (nextLinkedinFilters.searchKeywords.length > 6) {
        throw new Error("LinkedIn supports up to six search phrases in this Bantico workflow.");
      }
      if (nextLinkedinFilters.industries.length > 15 ||
          nextLinkedinFilters.currentCompanyIds.length > 15 ||
          nextLinkedinFilters.profileLanguages.length > 5) {
        throw new Error("LinkedIn native filters allow up to 15 industries/companies and 5 profile languages here.");
      }
      if (nextLinkedinFilters.companyNameKeywords.length > 150) {
        throw new Error("The company keyword filter must be 150 characters or fewer.");
      }
      if (nextLinkedinFilters.currentCompanyIds.some((id) => !/^\d+$/.test(id))) {
        throw new Error("LinkedIn company IDs must contain numbers only. Leave this field empty if you don't have the IDs.");
      }
      const titleQuery = titlesToQuery(nextLinkedinFilters.jobTitles);
      const industryIds = nextLinkedinFilters.industries.map((item) => item.id);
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
            websiteUrl: websiteUrl.trim(),
            updatedAt:
              serverTimestamp(),
            updatedBy: user.uid,
          },
          // Knowledge is the only source: same website everywhere, old copy removed.
          ...(websiteUrl.trim() ? { companyWebsite: websiteUrl.trim() } : {}),
          offering: deleteField(),
          // A merge preserves backend-only settings such as batchSize.
          // No LinkedIn searches are triggered when saving Knowledge.
          // Same field names the discovery backend and the agents use.
          linkedinDiscoveryFilters: {
            searchKeywords: nextLinkedinFilters.searchKeywords,
            jobTitleList: nextLinkedinFilters.jobTitles,
            jobTitleKeywords: titleQuery.query,
            companyNameKeywords: nextLinkedinFilters.companyNameKeywords,
            industryIds,
            targetIndustryIds: industryIds,
            targetIndustryNames: nextLinkedinFilters.industries.map((item) => item.name),
            currentCompanyIds: nextLinkedinFilters.currentCompanyIds,
            profileLanguages: nextLinkedinFilters.profileLanguages,
            requireNoInternalHr: nextLinkedinFilters.requireNoInternalHr,
          },
        },
        {
          merge: true,
        },
      );

      setForm(nextForm);
      setSavedForm(nextForm);
      setSavedWebsiteUrl(websiteUrl.trim());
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
                      className="inline-flex h-8 items-center justify-center rounded-[6px] border border-[#a593ea] bg-[#b5a5f2] px-3 text-[13px] font-medium text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#a996ee] disabled:cursor-not-allowed disabled:opacity-50"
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
                      className="h-10 w-full rounded-[6px] border border-[#dfdfdf] bg-white px-4 text-sm font-medium text-black/80 outline-2 outline-transparent transition placeholder:text-black/30 focus:border-[#b5a5f2] focus:outline-none focus:ring-2 focus:ring-[#b5a5f2]/30 disabled:cursor-wait disabled:opacity-60"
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
                  placeholder="Example: Bantico finds and reaches potential customers for you on LinkedIn and email."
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

              <div className="flex flex-col gap-1 pt-2">
                <h2 className="text-[15px] font-medium text-black/85">LinkedIn search</h2>
                <p className="text-xs leading-relaxed text-black/45">
                  Who Bantico searches for on LinkedIn. The countries and regions above are used
                  too. Changes only affect future searches, not leads already found.
                </p>
              </div>

              <div className="flex flex-col gap-6">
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
                  <div className="flex flex-col gap-2">
                    <label className="text-sm font-medium text-black/75">
                      Company industries
                    </label>
                    <UnipileIndustryPicker
                      context={workspaceContext}
                      value={linkedinFilters.industries}
                      placeholder="Search LinkedIn industries, e.g. Marketing Services"
                      onChange={(value) => updateLinkedinFilter("industries", value)}
                    />
                    <p className="text-xs leading-[1.5] text-black/40">
                      Names come straight from LinkedIn, so the filter always matches real companies.
                      Leave empty to search every industry.
                    </p>
                  </div>
                  <div className="h-px bg-black/[0.06]" />
                  <div className="flex flex-col gap-2">
                    <label className="text-sm font-medium text-black/75">
                      Job titles
                    </label>
                    <TargetingTagsInput
                      value={linkedinFilters.jobTitles}
                      placeholder="Owner, Founder, Marketing Director"
                      onChange={(value) => updateLinkedinFilter("jobTitles", value)}
                    />
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs text-black/40">
                        Each title is searched on LinkedIn on its own.
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          updateLinkedinFilter(
                            "jobTitles",
                            normalizeStringArray([...linkedinFilters.jobTitles, ...DECISION_MAKER_TITLES]),
                          )
                        }
                        className="rounded-[6px] border border-[#dfdfdf] bg-white px-2.5 py-1 text-xs font-medium text-black/75 transition hover:bg-[#fafafa]"
                      >
                        Add decision-maker roles
                      </button>
                    </div>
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
                      Optional, up to six. Each phrase is one extra LinkedIn search and must also
                      match the titles and industries above. Usually leave this empty.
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
                      className="h-10 w-full rounded-[6px] border border-[#dfdfdf] bg-white px-4 text-sm font-medium text-black/80 outline-2 outline-transparent transition placeholder:text-black/30 focus:border-[#b5a5f2] focus:outline-none focus:ring-2 focus:ring-[#b5a5f2]/30"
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
                        Company filters need numeric LinkedIn company IDs. Industries are picked
                        above. Countries and cities are already resolved to LinkedIn location IDs by Bantico.
                      </p>
                    </div>
                  </details>
                  <div className="rounded-[8px] border border-[#ececee] bg-white px-4 py-3">
                    <label className="flex cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        checked={linkedinFilters.requireNoInternalHr}
                        onChange={(event) => updateLinkedinFilter("requireNoInternalHr", event.target.checked)}
                        className="mt-1 h-4 w-4 accent-[#3ecf8e]"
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
                  </div>
                </div>
              </FieldCard>

                    {targetingWarnings.length ? (
                      <div role="status" className="flex flex-col gap-1.5 rounded-xl bg-[#fff4e5] px-4 py-3">
                        {targetingWarnings.map((warning) => (
                          <p key={warning} className="text-xs font-medium leading-[1.5] text-[#9a5b00]">
                            {warning}
                          </p>
                        ))}
                      </div>
                    ) : null}

              </div>

              <div className="flex flex-col gap-1 pt-2">
                <h2 className="text-[15px] font-medium text-black/85">Who you want to reach</h2>
                <p className="text-xs leading-relaxed text-black/45">
                  Used to suggest which audiences to test next and to keep the wrong companies out.
                </p>
              </div>

              <div className="flex flex-col gap-6">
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
                footer="Bantico uses these problems to suggest audiences and write messages."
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
                footer="Bantico uses these signals to suggest audiences that are likely to need what you sell."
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
                footer="Empty means any size. Companies with unknown size are always kept."
                footerAction={
                  <button
                    type="button"
                    disabled={!form.companySizeMin && !form.companySizeMax}
                    onClick={() => {
                      updateField("companySizeMin", "");
                      updateField("companySizeMax", "");
                    }}
                    className="rounded-[6px] border border-[#dfdfdf] bg-white px-2.5 py-1 text-xs font-medium text-black/75 transition hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:text-black/25"
                  >
                    Any size
                  </button>
                }
              >
                <div className="flex items-center gap-3">
                  <label className="flex flex-1 flex-col gap-2 text-sm font-medium text-black/75">
                    Min employees
                    <input
                      type="number"
                      min={1}
                      inputMode="numeric"
                      value={form.companySizeMin}
                      placeholder="Any"
                      onChange={(event) =>
                        updateField(
                          "companySizeMin",
                          // 0 means no limit, so show it as empty ("Any").
                          sizeToString(event.target.value),
                        )
                      }
                      className="h-10 w-full rounded-[6px] border border-[#dfdfdf] bg-white px-4 text-sm font-medium text-black/80 outline-2 outline-transparent transition placeholder:text-black/30 focus:border-[#b5a5f2] focus:outline-none focus:ring-2 focus:ring-[#b5a5f2]/30"
                    />
                  </label>

                  <label className="flex flex-1 flex-col gap-2 text-sm font-medium text-black/75">
                    Max employees
                    <input
                      type="number"
                      min={1}
                      inputMode="numeric"
                      value={form.companySizeMax}
                      placeholder="Any"
                      onChange={(event) =>
                        updateField(
                          "companySizeMax",
                          // 0 means no limit, so show it as empty ("Any").
                          sizeToString(event.target.value),
                        )
                      }
                      className="h-10 w-full rounded-[6px] border border-[#dfdfdf] bg-white px-4 text-sm font-medium text-black/80 outline-2 outline-transparent transition placeholder:text-black/30 focus:border-[#b5a5f2] focus:outline-none focus:ring-2 focus:ring-[#b5a5f2]/30"
                    />
                  </label>
                </div>
              </FieldCard>

                    <FieldCard
                title="Exclude industries"
                description="Industries and company types Bantico should never contact."
                footer="Pick exact LinkedIn industry names. Leads whose company is in one of these industries are never contacted."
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
                <UnipileIndustryPicker
                  context={workspaceContext}
                  tone="exclude"
                  value={form.excludedIndustries.map((name) => ({ id: "", name }))}
                  placeholder="Search LinkedIn industries to exclude"
                  onChange={(value) =>
                    updateField(
                      "excludedIndustries",
                      normalizeStringArray(value.map((item) => item.name)),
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
                  className="inline-flex h-8 items-center justify-center rounded-[6px] border border-[#a593ea] bg-[#b5a5f2] px-3 text-[13px] font-medium text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#a996ee] disabled:cursor-not-allowed disabled:opacity-50"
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