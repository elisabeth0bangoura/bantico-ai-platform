"use client";

import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  Check,
  ChevronDown,
  Copy,
} from "lucide-react";

import {
  onAuthStateChanged,
  updateProfile,
  type User,
} from "firebase/auth";

import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  updateDoc,
  type DocumentReference,
} from "firebase/firestore";

import {
  auth,
  db,
} from "@/lib/firebaseClient";

import { useWorkspace } from "@/app/(platform)/WorkspaceContext";

type ProfileForm = {
  firstName: string;
  lastName: string;
  email: string;
  language: string;
  timezone: string;
};

type SelectOption = {
  value: string;
  label: string;
};

const TIMEZONES: SelectOption[] = [
  {
    value: "Europe/Berlin",
    label: "(UTC+01) Central European Time (Germany)",
  },
  {
    value: "Europe/London",
    label: "(UTC+00) Greenwich Mean Time (London)",
  },
  {
    value: "America/New_York",
    label: "(UTC-05) Eastern Time (New York)",
  },
  {
    value: "America/Chicago",
    label: "(UTC-06) Central Time (Chicago)",
  },
  {
    value: "America/Los_Angeles",
    label: "(UTC-08) Pacific Time (Los Angeles)",
  },
];

const INITIAL_FORM: ProfileForm = {
  firstName: "",
  lastName: "",
  email: "",
  language: "en-US",
  timezone: "Europe/Berlin",
};

function cleanId(value: unknown) {
  const raw = String(
    value ?? "",
  ).trim();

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

const ADMIN_MODE_KEY = "bantico:adminMode";
const ADMIN_ORGANISATION_ID_KEY = "bantico:adminOrganisationId";
const ADMIN_WORKSPACE_ID_KEY = "bantico:adminWorkspaceId";

function isAdminCustomerMode() {
  if (typeof window === "undefined") {
    return false;
  }

  return (
    window.sessionStorage.getItem(
      ADMIN_MODE_KEY,
    ) === "true" &&
    Boolean(
      cleanId(
        window.sessionStorage.getItem(
          ADMIN_ORGANISATION_ID_KEY,
        ),
      ),
    ) &&
    Boolean(
      cleanId(
        window.sessionStorage.getItem(
          ADMIN_WORKSPACE_ID_KEY,
        ),
      ),
    )
  );
}

function getActiveWorkspaceIds() {
  if (
    typeof window ===
    "undefined"
  ) {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  /*
   * Internal admin viewing a customer base:
   * use that selected customer's workspace, never Elisabeth's home workspace.
   */
  if (isAdminCustomerMode()) {
    return {
      organisationId:
        cleanId(
          window.sessionStorage.getItem(
            ADMIN_ORGANISATION_ID_KEY,
          ),
        ),

      workspaceId:
        cleanId(
          window.sessionStorage.getItem(
            ADMIN_WORKSPACE_ID_KEY,
          ),
        ),
    };
  }

  return {
    organisationId:
      cleanId(
        window.sessionStorage.getItem(
          "bantico.signup.organisationId",
        ),
      ) ||
      cleanId(
        window.localStorage.getItem(
          "banticoOrganisationId",
        ),
      ) ||
      cleanId(
        window.localStorage.getItem(
          "organisationId",
        ),
      ),

    workspaceId:
      cleanId(
        window.sessionStorage.getItem(
          "bantico.signup.workspaceId",
        ),
      ) ||
      cleanId(
        window.localStorage.getItem(
          "bantico:selectedWorkspaceId",
        ),
      ) ||
      cleanId(
        window.localStorage.getItem(
          "workspaceId",
        ),
      ),
  };
}

function normalizeRole(value: unknown) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

async function resolveProfileTarget({
  user,
  organisationId,
  workspaceId,
}: {
  user: User;
  organisationId: string;
  workspaceId: string;
}) {
  /*
   * Normal customer mode: show the signed-in user's own profile.
   */
  if (!isAdminCustomerMode()) {
    const ref = doc(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
      "People",
      user.uid,
    );

    const snapshot =
      await getDoc(ref);

    if (!snapshot.exists()) {
      return null;
    }

    return {
      ref,
      person: snapshot.data(),
      adminCustomerProfile: false,
    };
  }

  /*
   * Admin customer mode: show the owner of the selected customer base.
   */
  const workspaceRef = doc(
    db,
    "Organisation",
    organisationId,
    "WorkSpace",
    workspaceId,
  );

  const workspaceSnapshot =
    await getDoc(workspaceRef);

  const workspace =
    workspaceSnapshot.exists()
      ? workspaceSnapshot.data()
      : {};

  const onboarding =
    workspace.customerOnboarding &&
    typeof workspace.customerOnboarding ===
      "object"
      ? (
          workspace.customerOnboarding as Record<
            string,
            unknown
          >
        )
      : {};

  const ownerUidCandidates =
    Array.from(
      new Set(
        [
          cleanId(workspace.ownerUid),
          cleanId(
            workspace.pendingOwnerUid,
          ),
          cleanId(
            onboarding.invitedUserUid,
          ),
          cleanId(
            onboarding.pendingOwnerUid,
          ),
        ].filter(Boolean),
      ),
    );

  /*
   * Prefer the exact owner UID stored on the workspace/onboarding record.
   */
  for (
    const ownerUid of
    ownerUidCandidates
  ) {
    const ref = doc(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
      "People",
      ownerUid,
    );

    const snapshot =
      await getDoc(ref);

    if (snapshot.exists()) {
      return {
        ref,
        person: snapshot.data(),
        adminCustomerProfile: true,
      };
    }
  }

  /*
   * Fallback for older customer bases: find the owner inside People.
   */
  const peopleSnapshot =
    await getDocs(
      collection(
        db,
        "Organisation",
        organisationId,
        "WorkSpace",
        workspaceId,
        "People",
      ),
    );

  const ownerDocument =
    peopleSnapshot.docs.find(
      (personDocument) => {
        const person =
          personDocument.data();

        return (
          person.isOwner === true ||
          normalizeRole(
            person.role,
          ) === "owner"
        );
      },
    );

  if (!ownerDocument) {
    return null;
  }

  return {
    ref: ownerDocument.ref,
    person:
      ownerDocument.data(),
    adminCustomerProfile: true,
  };
}

/* Supabase-style pieces: white card with a thin border, label left, field right. */
const INPUT =
  "h-[34px] w-full rounded-md border border-[#e4e4e7] bg-white px-3 text-[13px] text-[#18181b] outline-none transition-colors placeholder:text-[#a1a1aa] hover:border-[#d4d4d8] focus:border-[#b5a5f2] focus:ring-2 focus:ring-[#b5a5f2]/25";
const INPUT_READONLY =
  "h-[34px] w-full rounded-md border border-[#ececee] bg-[#fafafa] px-3 text-[13px] text-[#71717a] outline-none cursor-default";
const BTN =
  "inline-flex h-[26px] items-center justify-center gap-1.5 rounded-md border border-[#e4e4e7] bg-white px-2.5 text-[12px] font-medium text-[#18181b] shadow-[0_1px_2px_rgba(0,0,0,0.05)] transition-colors hover:bg-[#fafafa] disabled:pointer-events-none disabled:opacity-50";
const BTN_PRIMARY =
  "inline-flex h-[26px] items-center justify-center rounded-md bg-[#b5a5f2] px-2.5 text-[12px] font-medium text-[#1a1530] shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-colors hover:bg-[#a897ec] disabled:pointer-events-none disabled:opacity-50";

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4 pt-10">
      <h2 className="text-[15px] font-medium text-[#18181b]">
        {title}
      </h2>
      <div className="overflow-visible rounded-lg border border-[#ececee] bg-white">
        {children}
      </div>
    </section>
  );
}

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 border-b border-[#f0f0f2] px-5 py-4 md:flex-row md:items-start md:justify-between md:gap-6">
      <div className="flex min-w-0 flex-col gap-0.5 pt-[7px]">
        <span className="text-[13px] text-[#18181b]">
          {label}
        </span>
        {hint ? (
          <span className="text-[12px] text-[#8a8a91]">
            {hint}
          </span>
        ) : null}
      </div>
      <div className="w-full shrink-0 md:w-1/2 xl:w-2/5">
        {children}
      </div>
    </div>
  );
}

function CardFooter({
  dirty,
  busy,
  onCancel,
}: {
  dirty: boolean;
  busy: boolean;
  onCancel: () => void;
}) {
  return (
    <div className="flex items-center justify-end gap-2 px-5 py-3">
      <button
        type="button"
        onClick={onCancel}
        disabled={!dirty || busy}
        className={BTN}
      >
        Cancel
      </button>
      <button
        type="submit"
        disabled={!dirty || busy}
        className={BTN_PRIMARY}
      >
        {busy ? "Saving…" : "Save"}
      </button>
    </div>
  );
}

function TimezoneSelect({
  value,
  options,
  onChange,
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const selected =
    options.find((option) => option.value === value) ||
    { value, label: value };

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label="Timezone"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className={`${INPUT} flex items-center justify-between text-left`}
      >
        <span className="min-w-0 flex-1 truncate">
          {selected.label}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`ml-3 h-[14px] w-[14px] shrink-0 text-[#a1a1aa] transition-transform ${open ? "rotate-180" : ""}`}
          strokeWidth={1.8}
        />
      </button>

      {open ? (
        <div
          role="listbox"
          aria-label="Timezone"
          className="absolute left-0 right-0 top-[38px] z-[120] overflow-hidden rounded-md border border-[#ececee] bg-white p-1 shadow-[0_10px_30px_rgba(0,0,0,0.08)]"
        >
          {options.map((option) => {
            const active = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
                className={`flex h-8 w-full items-center gap-2 rounded px-2 text-left text-[13px] transition-colors ${active ? "bg-[#f4f4f5] text-[#18181b]" : "text-[#3f3f46] hover:bg-[#fafafa]"}`}
              >
                <span className="min-w-0 flex-1 truncate">
                  {option.label}
                </span>
                {active ? (
                  <Check className="h-[13px] w-[13px] shrink-0 text-[#18181b]" strokeWidth={2} />
                ) : (
                  <span className="h-[13px] w-[13px] shrink-0" />
                )}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export default function ProfileSettingsPage() {
  const workspace = useWorkspace() as {
    organisationId?: string;
    workspaceId?: string;
    loading?: boolean;
  };
  const ctxOrganisationId = cleanId(workspace?.organisationId);
  const ctxWorkspaceId = cleanId(workspace?.workspaceId);
  const workspaceLoading = Boolean(workspace?.loading);

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [personRef, setPersonRef] = useState<DocumentReference | null>(null);
  const [loading, setLoading] = useState(true);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [form, setForm] = useState<ProfileForm>(INITIAL_FORM);
  const [savedForm, setSavedForm] = useState<ProfileForm>(INITIAL_FORM);
  const [saving, setSaving] = useState<"" | "profile" | "preferences">("");
  const [copied, setCopied] = useState(false);
  const [editingAdminCustomerProfile, setEditingAdminCustomerProfile] = useState(false);

  useEffect(() => {
    if (workspaceLoading) return;
    let cancelled = false;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      setSaveError(null);

      if (!user) {
        setPersonRef(null);
        setEditingAdminCustomerProfile(false);
        setForm(INITIAL_FORM);
        setSavedForm(INITIAL_FORM);
        setLoading(false);
        return;
      }

      // The open customer base comes from the workspace context; browser storage is only a fallback.
      const stored = getActiveWorkspaceIds();
      const organisationId = ctxOrganisationId || stored.organisationId;
      const workspaceId = ctxWorkspaceId || stored.workspaceId;

      if (!organisationId || !workspaceId) {
        setPersonRef(null);
        setEditingAdminCustomerProfile(false);
        setSaveError("Active workspace could not be resolved.");
        setLoading(false);
        return;
      }

      setLoading(true);

      try {
        const target = await resolveProfileTarget({ user, organisationId, workspaceId });
        if (cancelled) return;

        if (!target) {
          setPersonRef(null);
          setEditingAdminCustomerProfile(isAdminCustomerMode());
          setSaveError(
            isAdminCustomerMode()
              ? "The customer owner profile could not be found."
              : "Your workspace profile could not be found.",
          );
          setLoading(false);
          return;
        }

        const person = target.person;
        const nextForm: ProfileForm = {
          firstName: String(person.firstName || "").trim(),
          lastName: String(person.lastName || "").trim(),
          email: String(person.email || (target.adminCustomerProfile ? "" : user.email) || "").trim(),
          language: String(person.language || "en-US").trim(),
          timezone: String(person.timezone || "Europe/Berlin").trim(),
        };

        setPersonRef(target.ref);
        setEditingAdminCustomerProfile(target.adminCustomerProfile);
        setForm(nextForm);
        setSavedForm(nextForm);
      } catch (error) {
        console.error("Failed to load workspace profile:", error);
        if (!cancelled) {
          setPersonRef(null);
          setEditingAdminCustomerProfile(isAdminCustomerMode());
          setSaveError(
            isAdminCustomerMode()
              ? "The customer profile could not be loaded."
              : "Your profile could not be loaded.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [ctxOrganisationId, ctxWorkspaceId, workspaceLoading]);

  const profileDirty = useMemo(
    () => form.firstName !== savedForm.firstName || form.lastName !== savedForm.lastName,
    [form, savedForm],
  );
  const preferencesDirty = useMemo(
    () => form.timezone !== savedForm.timezone || form.language !== savedForm.language,
    [form, savedForm],
  );

  function updateField<K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function resetProfile() {
    setForm((current) => ({ ...current, firstName: savedForm.firstName, lastName: savedForm.lastName }));
    setSaveError(null);
  }

  function resetPreferences() {
    setForm((current) => ({ ...current, timezone: savedForm.timezone, language: savedForm.language }));
    setSaveError(null);
  }

  async function save(section: "profile" | "preferences", event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const dirty = section === "profile" ? profileDirty : preferencesDirty;
    if (!dirty || saving || loading) return;

    if (!currentUser || !personRef) {
      setSaveError("Your workspace profile could not be found.");
      return;
    }

    const firstName = (section === "profile" ? form.firstName : savedForm.firstName).trim();
    const lastName = (section === "profile" ? form.lastName : savedForm.lastName).trim();

    if (section === "profile" && !firstName) {
      setSaveError("First name is required.");
      return;
    }

    const fullName = [firstName, lastName].filter(Boolean).join(" ");

    setSaving(section);
    setSaveError(null);

    try {
      if (section === "profile") {
        await updateDoc(personRef, {
          firstName,
          lastName,
          fullName,
          name: fullName,
          updatedAt: serverTimestamp(),
        });

        /*
         * In admin customer mode we are editing the customer's People document,
         * not the signed-in Bantico admin's Firebase Auth profile.
         */
        if (!editingAdminCustomerProfile) {
          await updateProfile(currentUser, { displayName: fullName });
        }

        setForm((current) => ({ ...current, firstName, lastName }));
        setSavedForm((current) => ({ ...current, firstName, lastName }));
      } else {
        await updateDoc(personRef, {
          language: form.language,
          timezone: form.timezone,
          updatedAt: serverTimestamp(),
        });
        setSavedForm((current) => ({ ...current, language: form.language, timezone: form.timezone }));
      }
    } catch (error) {
      console.error("Failed to update current profile:", error);
      setSaveError(error instanceof Error ? error.message : "Your profile could not be updated.");
    } finally {
      setSaving("");
    }
  }

  async function copyEmail() {
    if (!form.email) return;
    try {
      await navigator.clipboard.writeText(form.email);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: nothing to do */
    }
  }

  const busy = loading || workspaceLoading;

  return (
    <div className="min-h-screen w-full bg-white text-[#18181b]">
      <div className="w-full px-6 pb-24 pt-12 xl:px-10">
        <div className="flex flex-col gap-1">
          <h1 className="text-[22px] font-medium tracking-[-0.01em]">
            Account settings
          </h1>
          <p className="text-[14px] text-[#71717a]">
            {editingAdminCustomerProfile
              ? "Name, email and timezone of this customer base's owner"
              : "Your name, email and timezone"}
          </p>
        </div>

        {saveError ? (
          <div className="mt-6 rounded-lg border border-[#fecdca] bg-[#fef3f2] px-4 py-3 text-[13px] text-[#b42318]">
            {saveError}
          </div>
        ) : null}

        <form onSubmit={(event) => save("profile", event)}>
          <Section title="Profile">
            <Row label="First name">
              <input
                type="text"
                value={form.firstName}
                onChange={(event) => updateField("firstName", event.target.value)}
                placeholder={busy ? "Loading…" : "First name"}
                disabled={busy}
                className={INPUT}
              />
            </Row>
            <Row label="Last name">
              <input
                type="text"
                value={form.lastName}
                onChange={(event) => updateField("lastName", event.target.value)}
                placeholder={busy ? "Loading…" : "Last name"}
                disabled={busy}
                className={INPUT}
              />
            </Row>
            <Row label="Email" hint="Email can't be changed here.">
              <div className="relative">
                <input
                  type="email"
                  value={form.email}
                  readOnly
                  placeholder={busy ? "Loading…" : "Email"}
                  className={`${INPUT_READONLY} pr-20`}
                />
                <button
                  type="button"
                  onClick={copyEmail}
                  disabled={!form.email}
                  className={`${BTN} absolute right-1 top-1 h-6 px-2`}
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5 text-[#a1a1aa]" />}
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </Row>
            <CardFooter dirty={profileDirty} busy={saving === "profile"} onCancel={resetProfile} />
          </Section>
        </form>

        <form onSubmit={(event) => save("preferences", event)}>
          <Section title="Preferences">
            <Row label="Language" hint="More languages are coming later.">
              <input type="text" value="English (US)" readOnly aria-label="Language" className={INPUT_READONLY} />
            </Row>
            <Row label="Timezone" hint="Used for activity, sending times and scheduled actions.">
              <TimezoneSelect
                value={form.timezone}
                options={TIMEZONES}
                onChange={(value) => updateField("timezone", value)}
              />
            </Row>
            <CardFooter dirty={preferencesDirty} busy={saving === "preferences"} onCancel={resetPreferences} />
          </Section>
        </form>
      </div>
    </div>
  );
}