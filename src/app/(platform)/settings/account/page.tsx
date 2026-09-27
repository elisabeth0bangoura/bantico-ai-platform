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

function WhiteCardSelect({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
}) {
  const [open, setOpen] =
    useState(false);

  const rootRef =
    useRef<HTMLDivElement | null>(
      null,
    );

  const selected =
    options.find(
      (option) =>
        option.value === value,
    ) || options[0];

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(
      event: PointerEvent,
    ) {
      const target =
        event.target;

      if (
        target instanceof Node &&
        !rootRef.current?.contains(
          target,
        )
      ) {
        setOpen(false);
      }
    }

    function handleKeyDown(
      event: KeyboardEvent,
    ) {
      if (
        event.key === "Escape"
      ) {
        setOpen(false);
      }
    }

    window.addEventListener(
      "pointerdown",
      handlePointerDown,
    );

    window.addEventListener(
      "keydown",
      handleKeyDown,
    );

    return () => {
      window.removeEventListener(
        "pointerdown",
        handlePointerDown,
      );

      window.removeEventListener(
        "keydown",
        handleKeyDown,
      );
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="relative"
    >
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() =>
          setOpen(
            (current) => !current,
          )
        }
        className={[
          "flex h-8 w-full items-center justify-between rounded-md border-[0.5px] px-3 text-left text-[12px] font-[500] outline-none transition",
          open
            ? "border-[#7A74FF]/45 bg-white ring-1 ring-[#7A74FF]/10"
            : "border-black/[0.08] bg-transparent hover:border-black/[0.14] hover:bg-black/[0.015]",
        ].join(" ")}
      >
        <span className="min-w-0 flex-1 truncate text-black/75">
          {selected?.label || ""}
        </span>

        <ChevronDown
          aria-hidden="true"
          className={[
            "ml-3 h-[14px] w-[14px] shrink-0 text-black/45 transition-transform duration-150",
            open
              ? "rotate-180"
              : "",
          ].join(" ")}
          strokeWidth={1.8}
        />
      </button>

      {open ? (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className="absolute left-0 right-0 top-[36px] z-[120] overflow-hidden rounded-[8px] border border-black/[0.09] bg-white p-[4px] shadow-[0_10px_30px_rgba(0,0,0,0.10),0_2px_8px_rgba(0,0,0,0.05)]"
        >
          {options.map(
            (option) => {
              const active =
                option.value ===
                value;

              return (
                <button
                  key={
                    option.value
                  }
                  type="button"
                  role="option"
                  aria-selected={
                    active
                  }
                  onClick={() => {
                    onChange(
                      option.value,
                    );
                    setOpen(false);
                  }}
                  className={[
                    "flex min-h-[32px] w-full items-center gap-2 rounded-[5px] px-[8px] py-[7px] text-left text-[12px] font-[450] transition-colors",
                    active
                      ? "bg-black/[0.045] text-black/85"
                      : "text-black/70 hover:bg-black/[0.035]",
                  ].join(
                    " ",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {
                      option.label
                    }
                  </span>

                  {active ? (
                    <Check
                      className="h-[13px] w-[13px] shrink-0 text-[#6F6AFF]"
                      strokeWidth={
                        2
                      }
                    />
                  ) : (
                    <span className="h-[13px] w-[13px] shrink-0" />
                  )}
                </button>
              );
            },
          )}
        </div>
      ) : null}
    </div>
  );
}

export default function ProfileSettingsPage() {
  const [
    currentUser,
    setCurrentUser,
  ] =
    useState<User | null>(
      null,
    );

  const [
    personRef,
    setPersonRef,
  ] =
    useState<DocumentReference | null>(
      null,
    );

  const [
    loading,
    setLoading,
  ] =
    useState(true);

  const [
    saveError,
    setSaveError,
  ] =
    useState<string | null>(
      null,
    );

  const [form, setForm] =
    useState<ProfileForm>(
      INITIAL_FORM,
    );

  const [
    savedForm,
    setSavedForm,
  ] =
    useState<ProfileForm>(
      INITIAL_FORM,
    );

  const [saving, setSaving] =
    useState(false);

  const [
    editingAdminCustomerProfile,
    setEditingAdminCustomerProfile,
  ] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const unsubscribe =
      onAuthStateChanged(
        auth,
        async (user) => {
          setCurrentUser(user);
          setSaveError(null);

          if (!user) {
            setPersonRef(null);
            setEditingAdminCustomerProfile(
              false,
            );
            setForm(INITIAL_FORM);
            setSavedForm(
              INITIAL_FORM,
            );
            setLoading(false);
            return;
          }

          const {
            organisationId,
            workspaceId,
          } =
            getActiveWorkspaceIds();

          if (
            !organisationId ||
            !workspaceId
          ) {
            setPersonRef(null);
            setEditingAdminCustomerProfile(
              false,
            );
            setSaveError(
              "Active workspace could not be resolved.",
            );
            setLoading(false);
            return;
          }

          setLoading(true);

          try {
            const target =
              await resolveProfileTarget({
                user,
                organisationId,
                workspaceId,
              });

            if (cancelled) {
              return;
            }

            if (!target) {
              setPersonRef(null);
              setEditingAdminCustomerProfile(
                isAdminCustomerMode(),
              );
              setSaveError(
                isAdminCustomerMode()
                  ? "The customer owner profile could not be found."
                  : "Your workspace profile could not be found.",
              );
              setLoading(false);
              return;
            }

            const person =
              target.person;

            const nextForm:
              ProfileForm = {
              firstName:
                String(
                  person.firstName ||
                    "",
                ).trim(),

              lastName:
                String(
                  person.lastName ||
                    "",
                ).trim(),

              email:
                String(
                  person.email ||
                    (
                      target.adminCustomerProfile
                        ? ""
                        : user.email
                    ) ||
                    "",
                ).trim(),

              language:
                String(
                  person.language ||
                    "en-US",
                ).trim(),

              timezone:
                String(
                  person.timezone ||
                    "Europe/Berlin",
                ).trim(),
            };

            setPersonRef(
              target.ref,
            );
            setEditingAdminCustomerProfile(
              target.adminCustomerProfile,
            );
            setForm(nextForm);
            setSavedForm(
              nextForm,
            );
          } catch (error) {
            console.error(
              "Failed to load workspace profile:",
              error,
            );

            if (!cancelled) {
              setPersonRef(null);
              setEditingAdminCustomerProfile(
                isAdminCustomerMode(),
              );
              setSaveError(
                isAdminCustomerMode()
                  ? "The customer profile could not be loaded."
                  : "Your profile could not be loaded.",
              );
            }
          } finally {
            if (!cancelled) {
              setLoading(false);
            }
          }
        },
      );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const hasChanges = useMemo(
    () =>
      JSON.stringify(form) !==
      JSON.stringify(savedForm),
    [form, savedForm],
  );

  function updateField<
    K extends keyof ProfileForm,
  >(
    key: K,
    value: ProfileForm[K],
  ) {
    setForm((current) => ({
      ...current,
      [key]: value,
    }));
  }

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (
      !hasChanges ||
      saving ||
      loading
    ) {
      return;
    }

    if (
      !currentUser ||
      !personRef
    ) {
      setSaveError(
        "Your workspace profile could not be found.",
      );
      return;
    }

    const firstName =
      form.firstName.trim();

    const lastName =
      form.lastName.trim();

    if (!firstName) {
      setSaveError(
        "First name is required.",
      );
      return;
    }

    const fullName =
      [firstName, lastName]
        .filter(Boolean)
        .join(" ");

    setSaving(true);
    setSaveError(null);

    try {
      await updateDoc(
        personRef,
        {
          firstName,
          lastName,
          fullName,
          name:
            fullName,
          language:
            form.language,
          timezone:
            form.timezone,
          updatedAt:
            serverTimestamp(),
        },
      );

      /*
       * In admin customer mode we are editing the customer's People document,
       * not the signed-in Bantico admin's Firebase Auth profile.
       */
      if (
        !editingAdminCustomerProfile
      ) {
        await updateProfile(
          currentUser,
          {
            displayName:
              fullName,
          },
        );
      }

      const nextForm = {
        ...form,
        firstName,
        lastName,
      };

      setForm(nextForm);
      setSavedForm(
        nextForm,
      );
    } catch (error) {
      console.error(
        "Failed to update current profile:",
        error,
      );

      setSaveError(
        error instanceof Error
          ? error.message
          : "Your profile could not be updated.",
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
            Settings
          </h1>
          <p className="max-w-sm text-center text-sm text-black/45">
            {editingAdminCustomerProfile
              ? "Manage this customer base owner settings"
              : "Manage your account settings"}
          </p>
        </div>

        <div className="mx-auto w-full max-w-[520px] px-5 pb-32 pt-12">
          <main className="flex w-full flex-col">
            <form onSubmit={handleSubmit} className="flex w-full flex-col gap-6">
              <section className="w-full overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
                <div className="flex flex-col gap-1.5 px-4 py-4">
                  <h2 className="text-[15px] font-medium leading-none text-black/85">
                    Name
                  </h2>
                  <p className="text-sm text-black/45">
                    This is your name as it will be displayed on Bantico.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 px-4 pb-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-2 text-sm font-medium text-black/75">
                    First name
                    <input
                      type="text"
                      value={form.firstName}
                      onChange={(event) =>
                        updateField("firstName", event.target.value)
                      }
                      placeholder="First name"
                      className="h-10 w-full rounded-lg bg-[#f5f5f5] px-4 text-sm font-medium text-black/80 outline-2 outline-transparent transition placeholder:text-black/30 hover:bg-[#f1f1f1] focus:outline-[#7A74FF]/45 focus:ring-2 focus:ring-[#7A74FF]/10"
                    />
                  </label>

                  <label className="flex flex-col gap-2 text-sm font-medium text-black/75">
                    Last name
                    <input
                      type="text"
                      value={form.lastName}
                      onChange={(event) =>
                        updateField("lastName", event.target.value)
                      }
                      placeholder="Last name"
                      className="h-10 w-full rounded-lg bg-[#f5f5f5] px-4 text-sm font-medium text-black/80 outline-2 outline-transparent transition placeholder:text-black/30 hover:bg-[#f1f1f1] focus:outline-[#7A74FF]/45 focus:ring-2 focus:ring-[#7A74FF]/10"
                    />
                  </label>
                </div>

                <div className="flex min-h-12 items-center justify-between border-t border-black/[0.06] px-4 py-2">
                  <p className="text-xs text-black/40">
                    Your public profile name.
                  </p>
                  <button
                    type="submit"
                    disabled={!hasChanges || saving || loading}
                    className="inline-flex h-8 items-center justify-center rounded-full bg-black px-3 text-sm font-medium text-white shadow-[0_1px_1px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.05)] transition hover:bg-black/80 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-black/[0.08] disabled:text-black/30 disabled:shadow-none"
                  >
                    {saving ? "Saving…" : loading ? "Loading…" : "Save"}
                  </button>
                </div>
              </section>

              <section className="w-full overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
                <div className="flex flex-col gap-1.5 px-4 py-4">
                  <h2 className="text-[15px] font-medium leading-none text-black/85">
                    Email
                  </h2>
                  <p className="text-sm text-black/45">
                    The email address associated with your Bantico account.
                  </p>
                </div>

                <div className="px-4 pb-4">
                  <label className="flex flex-col gap-2 text-sm font-medium text-black/75">
                    Email address
                    <input
                      type="email"
                      value={form.email}
                      disabled
                      placeholder="Email"
                      className="h-10 w-full cursor-not-allowed rounded-lg bg-[#f5f5f5] px-4 text-sm font-medium text-black/40 outline-none"
                    />
                  </label>
                </div>

                <div className="flex min-h-12 items-center border-t border-black/[0.06] px-4 py-2">
                  <p className="text-xs text-black/40">
                    Email cannot be changed here.
                  </p>
                </div>
              </section>

              <section className="w-full overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
                <div className="flex flex-col gap-1.5 px-4 py-4">
                  <h2 className="text-[15px] font-medium leading-none text-black/85">
                    Language
                  </h2>
                  <p className="text-sm text-black/45">
                    Choose the language Bantico uses for your account.
                  </p>
                </div>

                <div className="px-4 pb-4">
                  <label className="flex flex-col gap-2 text-sm font-medium text-black/75">
                    Language
                    <input
                      type="text"
                      value="English (US)"
                      disabled
                      aria-label="Language"
                      className="h-10 w-full cursor-not-allowed rounded-lg bg-[#f5f5f5] px-4 text-sm font-medium text-black/40 outline-none"
                    />
                  </label>
                </div>

                <div className="flex min-h-12 items-center border-t border-black/[0.06] px-4 py-2">
                  <p className="text-xs text-black/40">
                    More languages are coming later.
                  </p>
                </div>
              </section>

              <section className="w-full overflow-visible rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
                <div className="flex flex-col gap-1.5 px-4 py-4">
                  <h2 className="text-[15px] font-medium leading-none text-black/85">
                    Timezone
                  </h2>
                  <p className="text-sm text-black/45">
                    Used for activity, automations and scheduled actions.
                  </p>
                </div>

                <div className="px-4 pb-4">
                  <label className="mb-2 block text-sm font-medium text-black/75">
                    Timezone
                  </label>
                  <WhiteCardSelect
                    value={form.timezone}
                    options={TIMEZONES}
                    ariaLabel="Timezone"
                    onChange={(value) => updateField("timezone", value)}
                  />
                </div>

                <div className="flex min-h-12 items-center justify-between border-t border-black/[0.06] px-4 py-2">
                  <p className="text-xs text-black/40">
                    Times in Bantico will use this timezone.
                  </p>
                  <button
                    type="submit"
                    disabled={!hasChanges || saving || loading}
                    className="inline-flex h-8 items-center justify-center rounded-full bg-black px-3 text-sm font-medium text-white shadow-[0_1px_1px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.05)] transition hover:bg-black/80 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-black/[0.08] disabled:text-black/30 disabled:shadow-none"
                  >
                    {saving ? "Saving…" : loading ? "Loading…" : "Save"}
                  </button>
                </div>
              </section>

              {saveError ? (
                <p className="px-1 text-xs font-medium text-[#b42318]">
                  {saveError}
                </p>
              ) : null}
            </form>
          </main>
        </div>
      </div>
    </div>

  );
}
